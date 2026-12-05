import { HttpException } from '@nestjs/common';
import type { RequestHandler } from 'express';
import type { AuthService } from './auth.service.js';

// Static files bypass Nest guards. Install this before useStaticAssets().
export function protectUploads(auth: AuthService): RequestHandler {
  return async (request, response, next) => {
    response.setHeader('Cache-Control', 'no-store');
    try {
      await auth.authenticate(request);
      next();
    } catch (error) {
      const status = error instanceof HttpException ? error.getStatus() : 503;
      response
        .status(status)
        .json(
          error instanceof HttpException
            ? error.getResponse()
            : {
                code: 'AUTH_UNAVAILABLE',
                message:
                  '로그인 상태를 확인할 수 없습니다. 잠시 후 다시 시도해 주세요.',
              },
        );
    }
  };
}
