import {
  BadRequestException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { PrismaService } from '../prisma/prisma.service.js';
import { storagePaths } from '../collection/storage.paths.js';
import {
  TranslationProviders,
  providerLabels,
  translationProviders,
} from './translation-provider.js';
import type {
  TranslationContext,
  TranslationModel,
  TranslationProvider,
} from './translation-provider.js';

const DAY = 86400000;
export const translationSessionId = (token?: string) =>
  token && /^[a-f0-9]{64}$/.test(token)
    ? createHash('sha256').update(token).digest('hex')
    : null;
export function credentialsRequired(): never {
  throw new ServiceUnavailableException({
    code: 'TRANSLATION_NOT_CONFIGURED',
    message:
      '기사 수집 화면에서 번역 서비스를 선택하고 API 키와 모델을 연결해 주세요.',
  });
}

@Injectable()
export class TranslationSettingsService
  implements OnModuleInit, OnModuleDestroy
{
  private keyPromise?: Promise<Buffer>;
  private cleanupTimer?: ReturnType<typeof setInterval>;
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly providers: TranslationProviders,
  ) {}

  onModuleInit() {
    this.cleanupTimer = setInterval(() => {
      void this.prisma.translationCredential
        .updateMany({
          where: { expiresAt: { lte: new Date() }, encryptedKey: { not: '' } },
          data: { encryptedKey: '' },
        })
        .catch(() => undefined);
    }, 600000);
    this.cleanupTimer.unref();
  }
  onModuleDestroy() {
    if (this.cleanupTimer) clearInterval(this.cleanupTimer);
  }

  private key() {
    // Cache only a key that loaded. A failure (an unreadable storage volume,
    // say) is retried on the next request instead of failing until restart.
    this.keyPromise ??= this.loadKey().catch((error: unknown) => {
      this.keyPromise = undefined;
      throw error;
    });
    return this.keyPromise;
  }
  private async loadKey(): Promise<Buffer> {
    const configured = this.config.get<string>('TRANSLATION_ENCRYPTION_KEY');
    if (configured) {
      const key = Buffer.from(configured, 'base64');
      if (key.length !== 32)
        throw new Error(
          'TRANSLATION_ENCRYPTION_KEY must be a base64-encoded 32-byte key.',
        );
      return key;
    }
    const root = join(storagePaths(this.config).root, '.secrets');
    await mkdir(root, { recursive: true, mode: 0o700 });
    const path = join(root, 'translation.key');
    try {
      await writeFile(path, randomBytes(32), { flag: 'wx', mode: 0o600 });
    } catch (error) {
      if (!(
        error instanceof Error &&
        'code' in error &&
        error.code === 'EEXIST'
      ))
        throw error;
    }
    const key = await readFile(path);
    if (key.length !== 32)
      throw new Error('Invalid translation encryption key.');
    return key;
  }
  private async encrypt(value: string, sessionId: string, provider: string) {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', await this.key(), iv);
    cipher.setAAD(Buffer.from(`${sessionId}:${provider}`));
    const data = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64');
  }
  private async decrypt(value: string, sessionId: string, provider: string) {
    try {
      const bytes = Buffer.from(value, 'base64');
      const cipher = createDecipheriv(
        'aes-256-gcm',
        await this.key(),
        bytes.subarray(0, 12),
      );
      cipher.setAuthTag(bytes.subarray(12, 28));
      cipher.setAAD(Buffer.from(`${sessionId}:${provider}`));
      return Buffer.concat([
        cipher.update(bytes.subarray(28)),
        cipher.final(),
      ]).toString('utf8');
    } catch {
      return credentialsRequired();
    }
  }

  async configuration(token?: string) {
    const id = translationSessionId(token);
    const session = id
      ? await this.prisma.translationSession.findUnique({
          where: { id },
          include: {
            credentials: {
              where: {
                expiresAt: { gt: new Date() },
                encryptedKey: { not: '' },
              },
              orderBy: { createdAt: 'desc' },
            },
          },
        })
      : null;
    const credentials =
      session && session.expiresAt > new Date() ? session.credentials : [];
    const active = credentials.find(
      (entry) => entry.id === session?.activeCredentialId,
    );
    return {
      configured: !!active && !!session?.activeModel,
      provider: active?.provider ?? null,
      model: active ? (session?.activeModel ?? '') : '',
      credentialId: active?.id ?? null,
      expiresAt: active?.expiresAt.toISOString() ?? null,
      providers: translationProviders.map((provider) => {
        const entry = credentials.find((item) => item.provider === provider);
        return {
          id: provider,
          label: providerLabels[provider],
          connected: !!entry,
          credentialId: entry?.id ?? null,
          models: (entry?.models ?? []) as unknown as TranslationModel[],
          expiresAt: entry?.expiresAt.toISOString() ?? null,
        };
      }),
    };
  }

  async connect(
    token: string | undefined,
    provider: TranslationProvider,
    apiKey: string,
  ) {
    const models = await this.providers.listModels(provider, apiKey);
    const existing = translationSessionId(token);
    const nextToken = existing ? token! : randomBytes(32).toString('hex');
    const id = translationSessionId(nextToken)!;
    const encryptedKey = await this.encrypt(apiKey, id, provider);
    await this.prisma.$transaction(async (tx) => {
      await tx.translationSession.upsert({
        where: { id },
        create: { id, expiresAt: new Date(Date.now() + 7 * DAY) },
        update: { expiresAt: new Date(Date.now() + 7 * DAY) },
      });
      await tx.translationCredential.create({
        data: {
          sessionId: id,
          provider,
          encryptedKey,
          models:
            models as unknown as import('../generated/prisma/client.js').Prisma.InputJsonValue,
          expiresAt: new Date(Date.now() + DAY),
        },
      });
    });
    return { token: nextToken, config: await this.configuration(nextToken) };
  }

  async resolve(
    token?: string,
    credentialId?: string,
    model?: string,
  ): Promise<TranslationContext> {
    const sessionId = translationSessionId(token);
    if (!sessionId) return credentialsRequired();
    const session = await this.prisma.translationSession.findUnique({
      where: { id: sessionId },
    });
    if (!session || session.expiresAt <= new Date())
      return credentialsRequired();
    if (!!credentialId !== !!model)
      throw new BadRequestException({
        code: 'TRANSLATION_SELECTION_INVALID',
        message: '번역 키와 모델을 함께 선택해 주세요.',
      });
    return this.forJob(
      credentialId ?? session.activeCredentialId,
      model ?? session.activeModel,
      sessionId,
    );
  }

  async forJob(
    credentialId: string | null,
    model: string | null,
    sessionId?: string,
  ): Promise<TranslationContext> {
    if (!credentialId || !model) return credentialsRequired();
    const entry = await this.prisma.translationCredential.findUnique({
      where: { id: credentialId },
      include: { session: true },
    });
    if (!entry || (sessionId && entry.sessionId !== sessionId))
      return credentialsRequired();
    if (
      entry.expiresAt <= new Date() ||
      entry.session.expiresAt <= new Date() ||
      !entry.encryptedKey
    )
      throw new ServiceUnavailableException({
        code: 'TRANSLATION_CREDENTIAL_EXPIRED',
        message:
          '번역 API 연결이 만료되었거나 해제되었습니다. 키를 다시 연결해 주세요.',
      });
    if (
      !Array.isArray(entry.models) ||
      !entry.models.some(
        (item) =>
          item && typeof item === 'object' && 'id' in item && item.id === model,
      )
    )
      throw new BadRequestException({
        code: 'TRANSLATION_MODEL_UNAVAILABLE',
        message: '연결한 API 키에서 사용할 수 있는 지원 모델을 선택해 주세요.',
      });
    if (!translationProviders.includes(entry.provider as TranslationProvider))
      return credentialsRequired();
    return {
      credentialId,
      provider: entry.provider as TranslationProvider,
      model,
      apiKey: await this.decrypt(
        entry.encryptedKey,
        entry.sessionId,
        entry.provider,
      ),
    };
  }

  async apply(token: string | undefined, credentialId: string, model: string) {
    await this.resolve(token, credentialId, model);
    await this.prisma.translationSession.update({
      where: { id: translationSessionId(token)! },
      data: { activeCredentialId: credentialId, activeModel: model },
    });
    return this.configuration(token);
  }

  async disconnect(token: string | undefined, provider: TranslationProvider) {
    const sessionId = translationSessionId(token);
    if (sessionId)
      await this.prisma.translationCredential.updateMany({
        where: { sessionId, provider },
        data: { encryptedKey: '', expiresAt: new Date() },
      });
    return this.configuration(token);
  }
}
