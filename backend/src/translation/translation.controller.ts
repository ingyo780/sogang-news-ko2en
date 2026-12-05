import { currentActor } from '../auth/auth.http.js';
import {
  Body,
  Controller,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
} from '@nestjs/common';
import type { Request } from 'express';
import { TranslationSettingsService } from './translation-settings.service.js';
import { TranslationService } from './translation.service.js';
import { TranslateArticleDto } from './dto/translate-article.dto.js';

@Controller('articles/:id')
export class TranslationController {
  constructor(
    private readonly translation: TranslationService,
    private readonly settings: TranslationSettingsService,
  ) {}

  // POST /api/articles/:id/translate
  @Post('translate')
  @HttpCode(200)
  async translate(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() input: TranslateArticleDto,
    @Req() request: Request,
  ) {
    const context = await this.settings.resolve(
      currentActor(request).id,
      input.translationCredentialId,
      input.translationModel,
    );
    return this.translation.translateArticle(id, input, context);
  }
}
