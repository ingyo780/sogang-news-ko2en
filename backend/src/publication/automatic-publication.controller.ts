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
import { ConfigService } from '@nestjs/config';
import {
  assertSettingsOrigin,
  sessionToken,
} from '../translation/translation-session.http.js';
import { AutomaticPublicationService } from './automatic-publication.service.js';
import { CreateAutomaticPublicationDto } from './dto/create-automatic-publication.dto.js';

@Controller('automatic-publications')
export class AutomaticPublicationController {
  constructor(
    private readonly automatic: AutomaticPublicationService,
    private readonly config: ConfigService,
  ) {}

  @Post()
  @HttpCode(202)
  create(
    @Body() input: CreateAutomaticPublicationDto,
    @Req() request: Request,
  ) {
    assertSettingsOrigin(request, this.config);
    return this.automatic.create(input, sessionToken(request));
  }

  @Post(':id/resume')
  @HttpCode(202)
  resume(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Req() request: Request,
  ) {
    assertSettingsOrigin(request, this.config);
    return this.automatic.resume(id, sessionToken(request));
  }

  @Post(':id/cancel')
  @HttpCode(200)
  cancel(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Req() request: Request,
  ) {
    assertSettingsOrigin(request, this.config);
    return this.automatic.cancel(id);
  }

  @Get(':id')
  get(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.automatic.get(id);
  }
}
