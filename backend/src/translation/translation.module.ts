import { Module } from '@nestjs/common';
import { ArticlesModule } from '../articles/articles.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { LlmClient } from './llm.client.js';
import { TranslationController } from './translation.controller.js';
import { TranslationService } from './translation.service.js';
import { TranslationConfigController } from './translation-config.controller.js';

@Module({
  imports: [ArticlesModule, PrismaModule],
  controllers: [TranslationController, TranslationConfigController],
  providers: [TranslationService, LlmClient],
  exports: [TranslationService],
})
export class TranslationModule {}
