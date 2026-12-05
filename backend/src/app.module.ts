import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_FILTER } from '@nestjs/core';
import { fileURLToPath } from 'node:url';
import { createObserveModule } from '@nestjs/observe';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { validateEnvironment } from './config/env.validation.js';
import { ApiExceptionFilter } from './common/filters/api-exception.filter.js';
import { ArticlesModule } from './articles/articles.module.js';
import { HealthModule } from './health/health.module.js';
import { CollectionModule } from './collection/collection.module.js';
import { PublicationModule } from './publication/publication.module.js';
import { TranslationModule } from './translation/translation.module.js';
import { ReviewModule } from './review/review.module.js';
import { AuthModule } from './auth/auth.module.js';

export const { ObserveModule, ObserveInstrument } = createObserveModule();

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: fileURLToPath(new URL('../.env', import.meta.url)),
      validate: validateEnvironment,
    }),
    // Distributed tracing, auto-correlated logs, request/job metrics, error
    // telemetry, alarms, and more — out of the box. Sign up at https://observe.nestjs.com,
    // then run `npx @nestjs/observe link` to write your key pair into .env.
    ObserveModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const appKey = config.get<string>('OBSERVE_APP_KEY') ?? '';
        const appSecret = config.get<string>('OBSERVE_APP_SECRET') ?? '';
        return {
          enabled: Boolean(appKey && appSecret),
          appKey,
          appSecret,
          serviceId: 'backend',
        };
      },
    }),
    AuthModule,
    ArticlesModule,
    HealthModule,
    CollectionModule,
    PublicationModule,
    TranslationModule,
    ReviewModule,
  ],
  controllers: [AppController],
  providers: [
    AppService,
    { provide: APP_FILTER, useClass: ApiExceptionFilter },
  ],
})
export class AppModule {}
