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
import { ConfigService } from '@nestjs/config';
import { TranslationSettingsService } from './translation-settings.service.js';
import {
  assertSettingsOrigin,
  sessionToken,
} from './translation-session.http.js';
import { TranslationService } from './translation.service.js';
import { TranslateArticleDto } from './dto/translate-article.dto.js';

@Controller('articles/:id')
export class TranslationController {
  constructor(
    private readonly translation: TranslationService,
    private readonly settings: TranslationSettingsService,
    private readonly config: ConfigService,
  ) {}

  // POST /api/articles/:id/translate
  @Post('translate')
  @HttpCode(200)
  async translate(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() input: TranslateArticleDto,
    @Req() request: Request,
  ) {
    assertSettingsOrigin(request, this.config);
    const context = await this.settings.resolve(
      sessionToken(request),
      input.translationCredentialId,
      input.translationModel,
    );
    return this.translation.translateArticle(id, input, context);
  }
}
