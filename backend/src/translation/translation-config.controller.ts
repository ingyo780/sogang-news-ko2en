import { currentActor } from '../auth/auth.http.js';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseEnumPipe,
  Patch,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { TranslationSettingsService } from './translation-settings.service.js';
import {
  ApplyTranslationSettingsDto,
  ConnectTranslationDto,
} from './dto/translation-settings.dto.js';
import type { TranslationProvider } from './translation-provider.js';

@Controller('translation')
export class TranslationConfigController {
  constructor(private readonly settings: TranslationSettingsService) {}

  @Get('config')
  configuration(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    return this.settings.configuration(currentActor(request).id);
  }

  @Post('credentials')
  @HttpCode(200)
  async connect(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() input: ConnectTranslationDto,
  ) {
    const result = await this.settings.connect(
      currentActor(request).id,
      input.provider,
      input.apiKey,
    );
    response.setHeader('Cache-Control', 'no-store');
    return result;
  }

  @Patch('config')
  apply(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() input: ApplyTranslationSettingsDto,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    return this.settings.apply(
      currentActor(request).id,
      input.credentialId,
      input.model,
    );
  }

  @Delete('credentials/:provider')
  disconnect(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param(
      'provider',
      new ParseEnumPipe({
        openai: 'openai',
        gemini: 'gemini',
        claude: 'claude',
      }),
    )
    provider: TranslationProvider,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    return this.settings.disconnect(currentActor(request).id, provider);
  }
}
