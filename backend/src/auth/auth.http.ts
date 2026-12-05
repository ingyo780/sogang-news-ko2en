import {
  ForbiddenException,
  SetMetadata,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import type { ConfigService } from '@nestjs/config';

export const Public = () => SetMetadata('auth:public', true);
export const authCookie = 'sogang_admin_session';
export const sessionLifetime = 12 * 60 * 60 * 1000;
export const adminAccountId = '00000000-0000-4000-8000-000000000001';
export interface Actor {
  id: string;
  username: string;
}
export type AuthRequest = Request & { actor?: Actor; authTokenHash?: string };

export function currentActor(request: Request): Actor {
  const actor = (request as AuthRequest).actor;
  if (!actor)
    throw new UnauthorizedException({
      code: 'AUTH_REQUIRED',
      message: '관리자 로그인이 필요합니다.',
    });
  return actor;
}
export function readAuthToken(request: Request): string | undefined {
  const value = request.headers.cookie
    ?.split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${authCookie}=`))
    ?.slice(authCookie.length + 1);
  return value && /^[a-f0-9]{64}$/.test(value) ? value : undefined;
}
export function assertRequestOrigin(request: Request, config: ConfigService) {
  const allowed = [
    config.get<string>('FRONTEND_ORIGIN'),
    config.get<string>('PUBLIC_BASE_URL'),
  ];
  if (
    (request.headers.origin && !allowed.includes(request.headers.origin)) ||
    request.headers['sec-fetch-site'] === 'cross-site'
  ) {
    throw new ForbiddenException({
      code: 'AUTH_ORIGIN_FORBIDDEN',
      message: '허용되지 않은 사이트의 요청입니다.',
    });
  }
}
function cookieOptions(config: ConfigService) {
  return {
    httpOnly: true,
    sameSite: 'strict' as const,
    secure: config.get<string>('NODE_ENV') === 'production',
    path: '/',
  };
}
export function setAuthCookie(
  response: Response,
  token: string,
  config: ConfigService,
) {
  response.cookie(authCookie, token, {
    ...cookieOptions(config),
    maxAge: sessionLifetime,
  });
  response.setHeader('Cache-Control', 'no-store');
}
export function clearAuthCookie(response: Response, config: ConfigService) {
  response.clearCookie(authCookie, cookieOptions(config));
}
