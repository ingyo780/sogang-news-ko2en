import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { AutomaticPublicationService } from './automatic-publication.service.js';
import { CreateAutomaticPublicationDto } from './dto/create-automatic-publication.dto.js';

@Controller('automatic-publications')
export class AutomaticPublicationController {
  constructor(private readonly automatic: AutomaticPublicationService) {}

  @Post()
  @HttpCode(202)
  create(@Body() input: CreateAutomaticPublicationDto) {
    return this.automatic.create(input);
  }

  @Get(':id')
  get(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.automatic.get(id);
  }
}
