import {
  Body,
  Controller,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { TranslationService } from './translation.service.js';
import { TranslateArticleDto } from './dto/translate-article.dto.js';

@Controller('articles/:id')
export class TranslationController {
  constructor(private readonly translation: TranslationService) {}

  // POST /api/articles/:id/translate
  @Post('translate')
  @HttpCode(200)
  translate(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() input: TranslateArticleDto,
  ) {
    return this.translation.translateArticle(id, input);
  }
}
