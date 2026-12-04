import {
  BadGatewayException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import OpenAI from 'openai';

// 번역할 조각 하나 (제목, 부제, 문단, 사진 설명)
export interface TranslationItem {
  id: string;
  textKo: string;
}

export interface TranslatedItem {
  id: string;
  textEn: string;
  issues: string[]; // [확인 필요] 이유. 없으면 빈 배열
}

// 용어 목록 한 줄
export interface GlossaryEntry {
  ko: string;
  en: string;
}

// 모델에게 주는 번역 규칙
const INSTRUCTIONS = [
  'You translate Sogang University news articles from Korean into natural English for international readers.',
  'Translate every item and return it with the same id.',
  'Write plain text only. Do not use HTML or Markdown.',
  'Keep line breaks where the Korean text has them.',
  'Keep names, numbers, dates and titles accurate. Do not add or leave out information.',
  'The input may include a glossary of official English names of Sogang University units. When one of these Korean names appears, use the given English name exactly.',
  'In issues, list each organization name, job title or person name in the item whose official English form you cannot confirm from the glossary or the source text. Still translate it as best you can.',
  'Write each issue as one short Korean sentence that quotes the Korean expression and the English you used, and says why it needs checking.',
  'Do not list names that appear in the glossary. Use an empty array when nothing needs checking.',
].join('\n');

// 답을 반드시 { items: [{ id, textEn, issues }] } 모양의 JSON으로 받기 위한 스키마
const RESULT_SCHEMA = {
  type: 'object',
  properties: {
    items: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          textEn: { type: 'string' },
          issues: { type: 'array', items: { type: 'string' } },
        },
        required: ['id', 'textEn', 'issues'],
        additionalProperties: false,
      },
    },
  },
  required: ['items'],
  additionalProperties: false,
};

// 문자열만 들어 있는 배열인지 확인
const isStringArray = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((entry) => typeof entry === 'string');

// OpenAI를 부르는 곳은 이 파일 하나뿐이다.
@Injectable()
export class LlmClient {
  private readonly client: OpenAI | null;
  private readonly model: string;

  constructor(config: ConfigService) {
    const apiKey = config.getOrThrow<string>('OPENAI_API_KEY');
    this.client = apiKey
      ? new OpenAI({ apiKey, timeout: 180000, maxRetries: 0 })
      : null;
    this.model = config.getOrThrow<string>('OPENAI_MODEL');
  }

  configuration() {
    return { configured: this.client !== null, model: this.model };
  }

  assertConfigured() {
    if (!this.client) {
      throw new ServiceUnavailableException({
        code: 'TRANSLATION_NOT_CONFIGURED',
        message: 'OPENAI_API_KEY가 설정되지 않아 번역할 수 없습니다.',
      });
    }
  }

  async translate(
    items: TranslationItem[],
    glossary: GlossaryEntry[] = [],
    instructions = '',
  ): Promise<TranslatedItem[]> {
    this.assertConfigured();
    if (items.length === 0) return [];

    const outputText = await this.request(
      this.client!,
      items,
      glossary,
      instructions,
    );
    return this.parse(items, outputText);
  }

  private async request(
    client: OpenAI,
    items: TranslationItem[],
    glossary: GlossaryEntry[],
    instructions: string,
  ): Promise<string> {
    try {
      const response = await client.responses.create({
        model: this.model,
        instructions: instructions
          ? `${INSTRUCTIONS}\nApply the following editor guidance while preserving the source facts, item IDs and required output format:\n${instructions}`
          : INSTRUCTIONS,
        input: JSON.stringify({ glossary, items }),
        text: {
          format: {
            type: 'json_schema',
            name: 'article_translation',
            schema: RESULT_SCHEMA,
            strict: true,
          },
        },
      });
      if (response.status === 'completed') return response.output_text;
    } catch (error) {
      if (!(error instanceof OpenAI.APIError)) throw error;
      throw new BadGatewayException({
        code: 'TRANSLATION_API_FAILED',
        message: `OpenAI 요청이 실패했습니다. (${error.status ?? '연결 오류'})`,
      });
    }
    throw new BadGatewayException({
      code: 'TRANSLATION_INCOMPLETE',
      message: 'OpenAI 응답이 끝까지 오지 않았습니다.',
    });
  }

  private parse(
    items: TranslationItem[],
    outputText: string,
  ): TranslatedItem[] {
    let result: unknown;
    try {
      result = JSON.parse(outputText);
    } catch {
      throw new BadGatewayException({
        code: 'TRANSLATION_INVALID_RESPONSE',
        message: 'OpenAI 응답을 해석할 수 없습니다.',
      });
    }

    // 보낸 조각이 하나도 빠짐없이 번역돼 돌아왔는지 확인
    const invalid = () =>
      new BadGatewayException({
        code: 'TRANSLATION_INVALID_RESPONSE',
        message: 'OpenAI 번역 항목의 형식 또는 ID가 올바르지 않습니다.',
      });
    if (
      !result ||
      typeof result !== 'object' ||
      !('items' in result) ||
      !Array.isArray(result.items)
    )
      throw invalid();
    const expected = new Set(items.map((item) => item.id));
    const translated = new Map<string, string>();
    const issues = new Map<string, string[]>();
    for (const item of result.items as unknown[]) {
      if (
        !item ||
        typeof item !== 'object' ||
        !('id' in item) ||
        !('textEn' in item) ||
        !('issues' in item) ||
        typeof item.id !== 'string' ||
        typeof item.textEn !== 'string' ||
        !isStringArray(item.issues) ||
        !expected.has(item.id) ||
        translated.has(item.id)
      )
        throw invalid();
      translated.set(item.id, item.textEn.trim());
      issues.set(
        item.id,
        item.issues.map((issue) => issue.trim()).filter((issue) => issue),
      );
    }
    const missing = items.filter((item) => !translated.get(item.id));
    if (missing.length > 0) {
      throw new BadGatewayException({
        code: 'TRANSLATION_INCOMPLETE',
        message: `번역되지 않은 항목이 있습니다: ${missing.map((item) => item.id).join(', ')}`,
      });
    }
    return items.map((item) => ({
      id: item.id,
      textEn: translated.get(item.id) ?? '',
      issues: issues.get(item.id) ?? [],
    }));
  }
}
