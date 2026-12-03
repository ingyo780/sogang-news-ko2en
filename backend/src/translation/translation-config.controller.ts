import { Controller, Get } from '@nestjs/common';
import { LlmClient } from './llm.client.js';

@Controller('translation')
export class TranslationConfigController {
  constructor(private readonly llm: LlmClient) {}

  @Get('config')
  configuration() {
    return this.llm.configuration();
  }
}
