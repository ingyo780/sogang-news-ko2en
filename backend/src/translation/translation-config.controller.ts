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
import { ConfigService } from '@nestjs/config';
import type { Request, Response } from 'express';
import { TranslationSettingsService } from './translation-settings.service.js';
import {
  ApplyTranslationSettingsDto,
  ConnectTranslationDto,
} from './dto/translation-settings.dto.js';
import {
  assertSettingsOrigin,
  sessionToken,
  setSessionCookie,
} from './translation-session.http.js';
import type { TranslationProvider } from './translation-provider.js';

@Controller('translation')
export class TranslationConfigController {
  constructor(
    private readonly settings: TranslationSettingsService,
    private readonly config: ConfigService,
  ) {}

  @Get('config')
  configuration(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    return this.settings.configuration(sessionToken(request));
  }

  @Post('credentials')
  @HttpCode(200)
  async connect(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() input: ConnectTranslationDto,
  ) {
    assertSettingsOrigin(request, this.config);
    const result = await this.settings.connect(
      sessionToken(request),
      input.provider,
      input.apiKey,
    );
    setSessionCookie(response, result.token, this.config);
    return result.config;
  }

  @Patch('config')
  apply(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() input: ApplyTranslationSettingsDto,
  ) {
    assertSettingsOrigin(request, this.config);
    response.setHeader('Cache-Control', 'no-store');
    return this.settings.apply(
      sessionToken(request),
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
    assertSettingsOrigin(request, this.config);
    response.setHeader('Cache-Control', 'no-store');
    return this.settings.disconnect(sessionToken(request), provider);
  }
}
