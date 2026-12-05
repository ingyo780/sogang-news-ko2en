import { Catch, HttpException, HttpStatus, Logger } from '@nestjs/common';
import type { ArgumentsHost, ExceptionFilter } from '@nestjs/common';
import type { Response } from 'express';
import { Prisma } from '../../generated/prisma/client.js';
import { readReviewChecks } from '../../review/review-checks.js';
import type { ReviewCheck } from '../../review/review-checks.js';

@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(ApiExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost) {
    const response = host.switchToHttp().getResponse<Response>();
    let statusCode = HttpStatus.INTERNAL_SERVER_ERROR;
    let code = 'INTERNAL_SERVER_ERROR';
    let message: string | string[] = '요청 처리 중 오류가 발생했습니다.';
    let checks: ReviewCheck[] = [];
    let validationReason: string | undefined;

    if (exception instanceof HttpException) {
      statusCode = exception.getStatus();
      code = HttpStatus[statusCode] ?? 'HTTP_ERROR';
      const body = exception.getResponse();
      if (typeof body === 'string') message = body;
      else {
        const details = body as {
          code?: string;
          message?: string | string[];
          checks?: unknown;
          validationReason?: unknown;
        };
        code = details.code ?? code;
        message = details.message ?? message;
        checks = readReviewChecks(details.checks);
        if (
          code === 'TRANSLATION_INVALID_RESPONSE' &&
          typeof details.validationReason === 'string' &&
          /^[A-Z_]{1,64}$/.test(details.validationReason)
        )
          validationReason = details.validationReason;
      }
    } else if (
      exception instanceof Prisma.PrismaClientKnownRequestError &&
      ['P1001', 'P1002', 'P1008', 'P1017', 'P2024', 'P2037'].includes(
        exception.code,
      )
    ) {
      statusCode = HttpStatus.SERVICE_UNAVAILABLE;
      code = 'DATABASE_UNAVAILABLE';
      message = 'DB에 연결할 수 없습니다. 잠시 후 다시 시도해 주세요.';
    } else if (exception instanceof Prisma.PrismaClientInitializationError) {
      statusCode = HttpStatus.SERVICE_UNAVAILABLE;
      code = 'DATABASE_UNAVAILABLE';
      message = 'DB에 연결할 수 없습니다. 잠시 후 다시 시도해 주세요.';
    }

    if (statusCode >= 500) {
      this.logger.error(`Request failed: ${code}`);
    }
    response.status(statusCode).json({
      statusCode,
      code,
      message,
      ...(checks.length ? { checks } : {}),
      ...(validationReason ? { validationReason } : {}),
    });
  }
}
