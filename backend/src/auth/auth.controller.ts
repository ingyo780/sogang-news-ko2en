import {
  Body,
  Controller,
  Get,
  HttpCode,
  Patch,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Response } from 'express';
import { AuthService } from './auth.service.js';
import { LoginDto, UpdateAccountDto } from './auth.dto.js';
import {
  clearAuthCookie,
  currentActor,
  Public,
  readAuthToken,
  setAuthCookie,
} from './auth.http.js';
import type { AuthRequest } from './auth.http.js';
import { PrismaService } from '../prisma/prisma.service.js';

@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
  ) {}
  @Public()
  @Post('login')
  @HttpCode(200)
  async login(
    @Body() input: LoginDto,
    @Req() request: AuthRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    const legacy = request.headers.cookie
      ?.split(';')
      .map((part) => part.trim())
      .find((part) => part.startsWith('sogang_translation_session='))
      ?.slice('sogang_translation_session='.length);
    const result = await this.auth.login(
      input.username,
      input.password,
      readAuthToken(request),
      legacy,
    );
    response.clearCookie('sogang_translation_session', {
      path: '/api',
      httpOnly: true,
      sameSite: 'strict',
      secure: this.config.get<string>('NODE_ENV') === 'production',
    });
    setAuthCookie(response, result.token, this.config);
    return { user: result.user };
  }
  @Get('me')
  me(@Req() request: AuthRequest) {
    return { user: currentActor(request) };
  }
  @Post('logout')
  @HttpCode(200)
  async logout(
    @Req() request: AuthRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.auth.logout(request);
    clearAuthCookie(response, this.config);
    return result;
  }
  @Patch('account')
  async update(
    @Body() input: UpdateAccountDto,
    @Req() request: AuthRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.auth.updateAccount(currentActor(request), input);
    setAuthCookie(response, result.token, this.config);
    return { user: result.user };
  }
  @Get('activity')
  activity(@Req() request: AuthRequest) {
    return this.prisma.auditLog.findMany({
      where: { accountId: currentActor(request).id },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 100,
    });
  }
  @Get('usage')
  usage(@Req() request: AuthRequest) {
    return this.prisma.translationUsage.findMany({
      where: { accountId: currentActor(request).id },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 100,
    });
  }
}
