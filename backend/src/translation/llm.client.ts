import {
  BadGatewayException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import OpenAI from 'openai';
import type { ReviewEntity } from '../articles/article.types.js';
import { nameSpans } from '../review/entity-operations.js';

// 번역할 조각 하나 (제목, 부제, 문단, 사진 설명)
export interface TranslationItem {
  id: string;
  textKo: string;
}

export interface TranslatedItem {
  id: string;
  textEn: string;
  issues: (string | TranslationIssue)[];
  entities?: TranslatedEntity[];
}

export interface TranslationIssue {
  category: 'number' | 'meaning' | 'ambiguity';
  source: string;
  translation: string;
  reason: string;
}
export interface TranslatedEntity {
  entityKey: string;
  kind: ReviewEntity['kind'];
  source: string;
  translation: string;
  occurrence: number;
  role: 'name' | 'alias';
  reason: string;
  // Set by the server only after resolving a source spelling to the glossary.
  canonicalSource?: string | null;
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
  'Resolve unambiguous campus abbreviations and department/major suffix variants to the same glossary organization (for example 컴공 and 컴퓨터공학과). Do not mistake ordinary subject words such as 화학 정보 for an organization. Never invent an official name for an ambiguous or unrelated institution.',
  'In entities, register EVERY occurrence of organizations, people, named titles and named terms, including names confirmed by the glossary or source. The translation must be the exact English name substring in textEn, excluding surrounding titles and possessive endings. source must quote the exact corresponding Korean expression in this item.',
  'Use one article-wide entityKey for the SAME real person or organization, including aliases. Distinguish different people sharing a name and different organizations sharing words. Reuse entityKey from previousEntities when applicable. Do not merge people merely because their name strings match.',
  'Use exactly one consistent English full-name spelling for each entityKey throughout the title, all paragraphs and all captions. Prefer a previously confirmed canonicalEn, then the official glossary spelling. Keep intentional English acronyms and surnames as aliases, separate from the full name.',
  'occurrence is the zero-based index among whole-name occurrences of that exact translation substring in this item. Register each occurrence once. Prefer the longest named phrase; never register overlapping names.',
  'role is name for the complete name and alias for intentional acronyms, surnames or shortened forms. Preserve valid aliases rather than treating them as inconsistent full names.',
  'For an entity with an unconfirmed official English spelling, put a short Korean checking reason in reason ONLY at its first appearance in the entire article. Quote source and translation and explain the concrete uncertainty. All later occurrences have an empty reason. Confirmed glossary or source spellings have an empty reason.',
  'In issues, flag only specific non-name uncertainties: number for source/translation number, date or unit discrepancies; meaning for suspected omitted or added facts, attribution, negation or award level; ambiguity for source ambiguity or an unexplained abbreviation. Each issue has category, source, translation and a concrete Korean reason.',
  'Never repeat entity spelling warnings in issues. Never flag stylistic preferences, common words, or unsupported generic warnings. Do not invent facts or claim an external official spelling was verified. Use empty arrays when nothing qualifies.',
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
          issues: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                category: {
                  type: 'string',
                  enum: ['number', 'meaning', 'ambiguity'],
                },
                source: { type: 'string' },
                translation: { type: 'string' },
                reason: { type: 'string' },
              },
              required: ['category', 'source', 'translation', 'reason'],
              additionalProperties: false,
            },
          },
          entities: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                entityKey: { type: 'string' },
                kind: {
                  type: 'string',
                  enum: ['organization', 'person', 'title', 'term'],
                },
                source: { type: 'string' },
                translation: { type: 'string' },
                occurrence: { type: 'integer', minimum: 0 },
                role: { type: 'string', enum: ['name', 'alias'] },
                reason: { type: 'string' },
              },
              required: [
                'entityKey',
                'kind',
                'source',
                'translation',
                'occurrence',
                'role',
                'reason',
              ],
              additionalProperties: false,
            },
          },
        },
        required: ['id', 'textEn', 'issues', 'entities'],
        additionalProperties: false,
      },
    },
  },
  required: ['items'],
  additionalProperties: false,
};

// 문자열만 들어 있는 배열인지 확인
const isIssueArray = (value: unknown): value is (string | TranslationIssue)[] =>
  Array.isArray(value) &&
  value.every((entry: unknown) => {
    if (typeof entry === 'string') return true; // previously stored/model fixtures
    if (!entry || typeof entry !== 'object') return false;
    const issue = entry as Record<string, unknown>;
    return (
      ['number', 'meaning', 'ambiguity'].includes(String(issue.category)) &&
      ['source', 'translation', 'reason'].every(
        (key) => typeof issue[key] === 'string',
      )
    );
  });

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
    previousEntities: ReviewEntity[] = [],
  ): Promise<TranslatedItem[]> {
    this.assertConfigured();
    if (items.length === 0) return [];

    const outputText = await this.request(
      this.client!,
      items,
      glossary,
      instructions,
      previousEntities,
    );
    return this.parse(items, outputText);
  }

  private async request(
    client: OpenAI,
    items: TranslationItem[],
    glossary: GlossaryEntry[],
    instructions: string,
    previousEntities: ReviewEntity[],
  ): Promise<string> {
    try {
      const response = await client.responses.create({
        model: this.model,
        instructions: instructions
          ? `${INSTRUCTIONS}\nApply the following editor guidance while preserving the source facts, item IDs and required output format:\n${instructions}`
          : INSTRUCTIONS,
        input: JSON.stringify({
          glossary,
          items,
          previousEntities: previousEntities.map((entity) => ({
            entityKey: entity.identity,
            kind: entity.kind,
            source: entity.source,
            canonicalEn: entity.canonicalEn,
            occurrences: entity.occurrences.map((occurrence) => ({
              key: occurrence.key,
              text: occurrence.text,
              role: occurrence.role,
            })),
          })),
        }),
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
    const issues = new Map<string, (string | TranslationIssue)[]>();
    const entities = new Map<string, TranslatedEntity[]>();
    for (const item of result.items as unknown[]) {
      if (
        !item ||
        typeof item !== 'object' ||
        !('id' in item) ||
        !('textEn' in item) ||
        !('issues' in item) ||
        !('entities' in item) ||
        typeof item.id !== 'string' ||
        typeof item.textEn !== 'string' ||
        !isIssueArray(item.issues) ||
        !expected.has(item.id) ||
        translated.has(item.id)
      )
        throw invalid();
      translated.set(item.id, item.textEn.trim());
      issues.set(
        item.id,
        item.issues
          .map((issue) => (typeof issue === 'string' ? issue.trim() : issue))
          .filter((issue) => typeof issue !== 'string' || issue),
      );
      if ('entities' in item) {
        if (!Array.isArray(item.entities)) throw invalid();
        const spans: { start: number; end: number }[] = [];
        for (const raw of item.entities as unknown[]) {
          if (!raw || typeof raw !== 'object') throw invalid();
          const entity = raw as Record<string, unknown>;
          if (
            !['entityKey', 'source', 'translation', 'reason'].every(
              (key) => typeof entity[key] === 'string',
            ) ||
            !String(entity.entityKey).trim() ||
            !String(entity.source).trim() ||
            !String(entity.translation).trim() ||
            !['organization', 'person', 'title', 'term'].includes(
              String(entity.kind),
            ) ||
            !['name', 'alias'].includes(String(entity.role)) ||
            !Number.isInteger(entity.occurrence) ||
            Number(entity.occurrence) < 0 ||
            !items
              .find((source) => source.id === item.id)!
              .textKo.includes(String(entity.source))
          )
            throw invalid();
          const span = nameSpans(
            item.textEn.trim(),
            String(entity.translation),
          )[Number(entity.occurrence)];
          if (
            !span ||
            spans.some(
              (other) => span.start < other.end && span.end > other.start,
            )
          )
            throw invalid();
          spans.push(span);
        }
        entities.set(
          item.id,
          (item.entities as TranslatedEntity[]).map((entity) => ({
            entityKey: entity.entityKey,
            kind: entity.kind,
            source: entity.source,
            translation: entity.translation,
            occurrence: entity.occurrence,
            role: entity.role,
            reason: entity.reason,
          })),
        );
      }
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
      ...(entities.has(item.id) ? { entities: entities.get(item.id)! } : {}),
    }));
  }
}
