import {
  ConflictException,
  HttpException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, randomBytes } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service.js';
import { adminAccountId, readAuthToken, sessionLifetime } from './auth.http.js';
import type { Actor, AuthRequest } from './auth.http.js';
import type { UpdateAccountDto } from './auth.dto.js';
import { hashPassword, verifyPassword } from './password.js';
import { recordActivity } from './audit.js';

const digest = (token: string) =>
  createHash('sha256').update(token).digest('hex');
const actorOf = (account: Actor): Actor => ({
  id: account.id,
  username: account.username,
});
const invalidLogin = () =>
  new UnauthorizedException({
    code: 'AUTH_INVALID_CREDENTIALS',
    message: '아이디 또는 비밀번호가 올바르지 않습니다.',
  });

@Injectable()
export class AuthService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  async onModuleInit() {
    // Bootstrap once. Restarting or changing bootstrap env vars never resets an existing account.
    if (
      await this.prisma.adminAccount.findUnique({
        where: { id: adminAccountId },
      })
    )
      return;
    await this.prisma.adminAccount.upsert({
      where: { id: adminAccountId },
      update: {},
      create: {
        id: adminAccountId,
        username: this.config.getOrThrow<string>('ADMIN_INITIAL_ID'),
        passwordHash: await hashPassword(
          this.config.getOrThrow<string>('ADMIN_INITIAL_PASSWORD'),
        ),
      },
    });
  }

  async authenticate(request: AuthRequest): Promise<Actor> {
    const token = readAuthToken(request);
    const session = token
      ? await this.prisma.adminSession.findUnique({
          where: { tokenHash: digest(token) },
          include: { account: true },
        })
      : null;
    if (
      !session ||
      session.expiresAt <= new Date() ||
      session.credentialVersion !== session.account.credentialVersion
    ) {
      throw new UnauthorizedException({
        code: 'AUTH_REQUIRED',
        message: '관리자 로그인이 필요합니다. 다시 로그인해 주세요.',
      });
    }
    request.actor = actorOf(session.account);
    request.authTokenHash = session.tokenHash;
    return request.actor;
  }

  async login(
    username: string,
    password: string,
    previousToken?: string,
    legacyTranslationToken?: string,
  ) {
    // A database-backed account-wide window also covers unknown usernames and multiple processes.
    const now = new Date();
    await this.prisma.adminAccount.updateMany({
      where: {
        id: adminAccountId,
        loginWindowStartedAt: { lte: new Date(now.getTime() - 15 * 60 * 1000) },
      },
      data: { loginAttempts: 0, loginWindowStartedAt: now },
    });
    const account = await this.prisma.adminAccount.update({
      where: { id: adminAccountId },
      data: { loginAttempts: { increment: 1 } },
    });
    if (account.loginAttempts > 20)
      throw new HttpException(
        {
          code: 'AUTH_RATE_LIMITED',
          message: '로그인 시도가 너무 많습니다. 15분 후 다시 시도해 주세요.',
        },
        429,
      );
    const validPassword = await verifyPassword(password, account.passwordHash);
    if (!validPassword || username !== account.username) throw invalidLogin();
    const token = randomBytes(32).toString('hex');
    await this.prisma.$transaction(async (tx) => {
      // Serialize session issuance with credential changes to avoid a stale-password login race.
      const current = await tx.adminAccount.updateMany({
        where: { id: account.id, credentialVersion: account.credentialVersion },
        data: { updatedAt: now },
      });
      if (!current.count) throw invalidLogin();
      await tx.adminSession.deleteMany({
        where: {
          OR: [
            { expiresAt: { lte: now } },
            ...(previousToken ? [{ tokenHash: digest(previousToken) }] : []),
          ],
        },
      });
      await tx.adminSession.create({
        data: {
          tokenHash: digest(token),
          accountId: account.id,
          credentialVersion: account.credentialVersion,
          expiresAt: new Date(now.getTime() + sessionLifetime),
        },
      });
      // Adopt only a still-valid workspace proved by this browser's old cookie,
      // and only while the administrator has no account workspace yet. Ciphertext
      // keeps its original AAD/id, so existing keys and queued jobs remain usable.
      if (
        legacyTranslationToken &&
        /^[a-f0-9]{64}$/.test(legacyTranslationToken)
      ) {
        const workspace = await tx.translationSession.findUnique({
          where: { accountId: account.id },
        });
        if (!workspace) {
          const legacyId = digest(legacyTranslationToken);
          const adopted = await tx.translationSession.updateMany({
            where: { id: legacyId, accountId: null, expiresAt: { gt: now } },
            data: { accountId: account.id, expiresAt: null },
          });
          if (adopted.count) {
            await tx.translationCredential.updateMany({
              where: {
                sessionId: legacyId,
                expiresAt: { gt: now },
                encryptedKey: { not: '' },
              },
              data: { expiresAt: null },
            });
            await tx.automaticPublicationBatch.updateMany({
              where: { sessionId: legacyId, accountId: null },
              data: { accountId: account.id },
            });
          }
        }
      }
      await recordActivity(tx, actorOf(account), 'LOGIN');
    });
    return { token, user: actorOf(account) };
  }

  async logout(request: AuthRequest) {
    await this.prisma.$transaction(async (tx) => {
      await tx.adminSession.deleteMany({
        where: { tokenHash: request.authTokenHash! },
      });
      await recordActivity(tx, request.actor, 'LOGOUT');
    });
    return { ok: true };
  }

  async updateAccount(actor: Actor, input: UpdateAccountDto) {
    const account = await this.prisma.adminAccount.findUniqueOrThrow({
      where: { id: actor.id },
    });
    if (!(await verifyPassword(input.currentPassword, account.passwordHash)))
      throw invalidLogin();
    const passwordHash = input.newPassword
      ? await hashPassword(input.newPassword)
      : account.passwordHash;
    const token = randomBytes(32).toString('hex');
    const user = { id: actor.id, username: input.username };
    await this.prisma.$transaction(async (tx) => {
      const updated = await tx.adminAccount.updateMany({
        where: { id: actor.id, credentialVersion: account.credentialVersion },
        data: {
          username: input.username,
          passwordHash,
          credentialVersion: { increment: 1 },
        },
      });
      if (!updated.count)
        throw new ConflictException({
          code: 'AUTH_ACCOUNT_CHANGED',
          message: '계정 정보가 변경되었습니다. 다시 로그인해 주세요.',
        });
      await tx.adminSession.deleteMany({ where: { accountId: actor.id } });
      await tx.adminSession.create({
        data: {
          tokenHash: digest(token),
          accountId: actor.id,
          credentialVersion: account.credentialVersion + 1,
          expiresAt: new Date(Date.now() + sessionLifetime),
        },
      });
      await recordActivity(tx, actor, 'ACCOUNT_UPDATED', actor.id, {
        username: input.username,
        passwordChanged: !!input.newPassword,
      });
    });
    return { token, user };
  }
}
