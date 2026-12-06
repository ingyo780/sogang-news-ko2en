import { Body, Controller, Post, Res } from '@nestjs/common';
import type { Response } from 'express';
import { CollectionService } from './collection.service.js';
import { CollectArticleDto } from './dto/collect-article.dto.js';

@Controller('articles')
export class CollectionController {
  constructor(private readonly collection: CollectionService) {}

  @Post('collect')
  async collect(
    @Body() input: CollectArticleDto,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.collection.collect(input.url, input.textOnly);
    response.status(result.created ? 201 : 200);
    return {
      ...result.article,
      collectionOrigin: result.created ? 'extracted' : 'database',
    };
  }
}
