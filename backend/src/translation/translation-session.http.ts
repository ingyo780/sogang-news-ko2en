import { ForbiddenException } from '@nestjs/common';
import type { Request, Response } from 'express';
import type { ConfigService } from '@nestjs/config';

export const sessionCookie = 'sogang_translation_session';
export function sessionToken(request: Request): string | undefined {
  const cookie = request.headers.cookie
    ?.split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${sessionCookie}=`))
    ?.slice(sessionCookie.length + 1);
  return cookie && /^[a-f0-9]{64}$/.test(cookie) ? cookie : undefined;
}
export function assertSettingsOrigin(request: Request, config: ConfigService) {
  const origin = request.headers.origin;
  const allowed = [
    config.get<string>('FRONTEND_ORIGIN'),
    config.get<string>('PUBLIC_BASE_URL'),
  ];
  if (
    (origin && !allowed.includes(origin)) ||
    request.headers['sec-fetch-site'] === 'cross-site'
  )
    throw new ForbiddenException({
      code: 'TRANSLATION_ORIGIN_FORBIDDEN',
      message: '허용되지 않은 화면에서 번역 설정을 변경할 수 없습니다.',
    });
}
export function setSessionCookie(
  response: Response,
  token: string,
  config: ConfigService,
) {
  response.cookie(sessionCookie, token, {
    httpOnly: true,
    sameSite: 'strict',
    secure: config.get<string>('NODE_ENV') === 'production',
    maxAge: 7 * 86400000,
    path: '/api',
  });
  response.setHeader('Cache-Control', 'no-store');
}
