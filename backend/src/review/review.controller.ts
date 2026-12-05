import type { Request } from 'express';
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
import { ApproveArticleDto } from './dto/approve-article.dto.js';
import { ReviewService } from './review.service.js';

@Controller('articles/:id')
export class ReviewController {
  constructor(private readonly review: ReviewService) {}

  @Post('approve')
  @HttpCode(200)
  approve(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() input: ApproveArticleDto,
    @Req() request: Request,
  ) {
    return this.review.approve(id, input, currentActor(request));
  }

  @Post('draft')
  @HttpCode(200)
  saveDraft(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() input: ApproveArticleDto,
  ) {
    return this.review.saveDraft(id, input);
  }
}
