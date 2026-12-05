import type { Request } from 'express';
import { currentActor } from '../auth/auth.http.js';
import {
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
} from '@nestjs/common';
import { PublicationService } from './publication.service.js';

@Controller('articles/:id')
export class PublicationController {
  constructor(private readonly publication: PublicationService) {}

  @Post('publish')
  @HttpCode(202)
  start(@Param('id', new ParseUUIDPipe()) id: string, @Req() request: Request) {
    return this.publication.start(id, { actor: currentActor(request) });
  }

  @Get('publication')
  get(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.publication.get(id);
  }

  @Post('publication/reconcile')
  @HttpCode(202)
  reconcile(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.publication.reconcile(id);
  }
}
