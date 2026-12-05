import { currentActor } from '../auth/auth.http.js';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
} from '@nestjs/common';
import type { Request } from 'express';
import { AutomaticPublicationService } from './automatic-publication.service.js';
import { CreateAutomaticPublicationDto } from './dto/create-automatic-publication.dto.js';

@Controller('automatic-publications')
export class AutomaticPublicationController {
  constructor(private readonly automatic: AutomaticPublicationService) {}

  @Post()
  @HttpCode(202)
  create(
    @Body() input: CreateAutomaticPublicationDto,
    @Req() request: Request,
  ) {
    return this.automatic.create(
      input,
      currentActor(request).id,
      currentActor(request),
    );
  }

  @Post(':id/resume')
  @HttpCode(202)
  resume(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Req() request: Request,
  ) {
    return this.automatic.resume(
      id,
      currentActor(request).id,
      currentActor(request),
    );
  }

  @Post(':id/cancel')
  @HttpCode(200)
  cancel(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Req() request: Request,
  ) {
    return this.automatic.cancel(id, currentActor(request));
  }

  @Get()
  list(@Req() request: Request) {
    return this.automatic.list(currentActor(request).id);
  }

  @Get(':id')
  get(@Param('id', new ParseUUIDPipe()) id: string, @Req() request: Request) {
    return this.automatic.get(id, currentActor(request).id);
  }
}
