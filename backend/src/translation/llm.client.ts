import {
  BadGatewayException,
  HttpException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  TranslationProviders,
  providerLabels,
} from './translation-provider.js';
import type { TranslationContext } from './translation-provider.js';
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
  'Translate Sogang University news from Korean into natural English for international readers. Keep names, numbers, dates and titles accurate. Preserve every fact and source line break; add or omit nothing.',
  'Return compact JSON matching the supplied schema, with plain textEn and no HTML or Markdown. Translate each entry in items exactly once. Copy its id verbatim (including any image: prefix); never use an entityKey, a reference-only item ID or an invented ID as an item id.',
  'Use articleContext and completedItems only as references; return only requested items. Resolve caption and paragraph references using the full article. Reuse completedItems entity keys and full-name spellings for the same real entities.',
  'Use glossary English names exactly. Map unambiguous campus abbreviations and department/major suffix variants (e.g. 컴공/컴퓨터공학과) to the same organization. Distinguish ordinary subject words (e.g. 화학 정보), unrelated institutions and ambiguous names; never invent official names.',
  'Omit entity records for Sogang units rendered with their exact full glossary spelling: the server records those mentions. Still translate those names in textEn. Report their English aliases or variant renderings, and all other organizations, people, named titles and named terms. For each reported occurrence, source must quote the exact Korean expression in this item; translation must be the exact English name substring, excluding surrounding titles and possessives.',
  'Use one short article-wide entityKey per real entity, including aliases. Reuse previousEntities keys for the same entity only; assign unused short keys such as e1, e2 to new entities. Keep different people with the same name and organizations sharing words distinct.',
  'Use one consistent English full-name spelling per entityKey across title, paragraphs and captions: confirmed canonicalEn first, then glossary spelling. Determine role from the English translation: a complete English name is name even if its Korean source is abbreviated; alias is only an intentional English acronym, surname or shortened form.',
  'occurrence is the zero-based whole-name occurrence index of translation in this item. Register each occurrence once, prefer the longest named phrase, and never overlap entity spans.',
  'For an unconfirmed official spelling, use one short Korean sentence in reason at its first article-wide appearance, stating the concrete uncertainty. The source and translation fields already carry the names; do not repeat them in reason. Use an empty reason for later occurrences and glossary/source-confirmed names.',
  'In issues, flag only concrete non-name uncertainties: number for source/translation number, date or unit discrepancies; meaning for suspected omitted/added facts, attribution, negation or award level; ambiguity for source ambiguity or unexplained abbreviations. Each issue needs category, source, translation and a concrete Korean reason.',
  'Do not duplicate entity spelling warnings in issues or flag style, common words or unsupported generic concerns. Do not invent facts or claim external verification. Use empty arrays when nothing qualifies.',
  'If responseCorrection is provided, return all requested items again. For item ID errors start from items. If previousResponse is supplied, correct it while preserving accurate translations and checking each entity source, translation and zero-based occurrence.',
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

function resultSchema(items: TranslationItem[], gemini: boolean) {
  // Keep very large article schemas within provider grammar limits. The parser
  // still validates every ID even when the schema cannot enumerate them.
  if (!gemini && items.length > 64) return RESULT_SCHEMA;
  const array = RESULT_SCHEMA.properties.items;
  return {
    ...RESULT_SCHEMA,
    properties: {
      items: {
        ...array,
        ...(gemini ? { minItems: items.length, maxItems: items.length } : {}),
        items: {
          ...array.items,
          properties: {
            ...array.items.properties,
            id: { type: 'string', enum: items.map((item) => item.id) },
          },
        },
      },
    },
  };
}

const idErrors = new Set(['UNKNOWN_ITEM_ID', 'DUPLICATE_ITEM_ID']);
const reviewKey = (id: string) => (id.startsWith('image:') ? id : `text:${id}`);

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

// Every provider's response passes the same article and entity validation.
@Injectable()
export class LlmClient {
  private readonly logger = new Logger(LlmClient.name);
  constructor(private readonly providers: TranslationProviders) {}

  assertConfigured(context?: TranslationContext) {
    if (!context?.apiKey) {
      throw new ServiceUnavailableException({
        code: 'TRANSLATION_NOT_CONFIGURED',
        message: '기사 수집 화면에서 API 키와 번역 모델을 연결해 주세요.',
      });
    }
  }

  async translate(
    items: TranslationItem[],
    glossary: GlossaryEntry[] = [],
    instructions = '',
    previousEntities: ReviewEntity[] = [],
    context?: TranslationContext,
  ): Promise<TranslatedItem[]> {
    this.assertConfigured(context);
    if (items.length === 0) return [];

    const wireItems = items.map(({ id, textKo }, index) => ({
      id: `${id.startsWith('image:') ? 'image:' : 'i'}${index + 1}`,
      textKo,
    }));
    const originalIds = new Map(
      wireItems.map((item, index) => [item.id, items[index].id]),
    );
    const wireKeys = new Map(
      items.map((item, index) => [
        reviewKey(item.id),
        reviewKey(wireItems[index].id),
      ]),
    );
    const previous = previousEntities.map((entity) => ({
      ...entity,
      occurrences: entity.occurrences.flatMap((occurrence) => {
        const key = wireKeys.get(occurrence.key);
        return key ? [{ ...occurrence, key }] : [];
      }),
    }));

    // Dense entity metadata can make even a short article a large generation.
    // Gemini receives bounded groups, while every group retains the full source
    // context and previously validated names. Persistence remains all-or-nothing.
    const batches: TranslationItem[][] = [];
    for (const item of wireItems) {
      const last = batches.at(-1);
      if (
        !last ||
        (context!.provider === 'gemini' &&
          (last.length >= 6 ||
            last.reduce((sum, value) => sum + value.textKo.length, 0) +
              item.textKo.length >
              1800))
      )
        batches.push([item]);
      else last.push(item);
    }
    const completed: TranslatedItem[] = [];
    let correctionsRemaining = 1;
    for (const batch of batches) {
      const reference =
        batches.length > 1
          ? { articleContext: wireItems, completedItems: completed }
          : undefined;
      let outputText = await this.request(
        context!,
        batch,
        glossary,
        instructions,
        previous,
        reference,
      );
      let translated: TranslatedItem[];
      try {
        translated = this.parse(batch, outputText, context!);
      } catch (error) {
        const details =
          error instanceof HttpException ? error.getResponse() : null;
        const reason =
          details &&
          typeof details === 'object' &&
          'validationReason' in details
            ? String(details.validationReason)
            : 'MISSING_TRANSLATION';
        if (
          correctionsRemaining === 0 ||
          !details ||
          typeof details !== 'object' ||
          !('code' in details) ||
          !['TRANSLATION_INVALID_RESPONSE', 'TRANSLATION_INCOMPLETE'].includes(
            String(details.code),
          ) ||
          (context!.provider !== 'gemini' &&
            !reason.startsWith('ENTITY_') &&
            !idErrors.has(reason) &&
            reason !== 'MISSING_TRANSLATION')
        )
          throw error;
        correctionsRemaining--;
        this.logger.warn(
          `Requesting response correction: provider=${context!.provider} model=${context!.model} reason=${reason}`,
        );
        outputText = await this.request(
          context!,
          batch,
          glossary,
          instructions,
          previous,
          {
            ...reference,
            responseCorrection: {
              reason,
              ...(idErrors.has(reason) || reason === 'MISSING_TRANSLATION'
                ? {}
                : { previousResponse: outputText }),
            },
          },
        );
        // A second invalid answer is an explicit failure, never silently stripped
        // of review entities or stored as a successful partial translation.
        translated = this.parse(batch, outputText, context!);
      }
      completed.push(...translated);
    }
    return completed.map((item) => ({
      ...item,
      id: originalIds.get(item.id)!,
    }));
  }

  private async request(
    context: TranslationContext,
    items: TranslationItem[],
    glossary: GlossaryEntry[],
    instructions: string,
    previousEntities: ReviewEntity[],
    reference?: {
      articleContext?: TranslationItem[];
      completedItems?: TranslatedItem[];
      responseCorrection?: { reason: string; previousResponse?: string };
    },
  ): Promise<string> {
    return this.providers.request(
      context,
      instructions
        ? `${INSTRUCTIONS}\nApply the following editor guidance while preserving the source facts, item IDs and required output format:\n${instructions}`
        : INSTRUCTIONS,
      JSON.stringify({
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
        ...(reference?.articleContext
          ? { articleContext: reference.articleContext }
          : {}),
        ...(reference?.completedItems
          ? {
              completedItems: reference.completedItems.map((item) => ({
                id: item.id,
                textEn: item.textEn,
                entities: item.entities,
              })),
            }
          : {}),
        ...(reference?.responseCorrection
          ? { responseCorrection: reference.responseCorrection }
          : {}),
      }),
      resultSchema(items, context.provider === 'gemini'),
    );
  }

  private parse(
    items: TranslationItem[],
    outputText: string,
    context: TranslationContext,
  ): TranslatedItem[] {
    const label = providerLabels[context.provider];
    const descriptions: Record<string, string> = {
      INVALID_JSON: '번역 응답을 읽지 못해',
      UNKNOWN_ITEM_ID: '번역 항목을 기사의 문단·사진 설명과 연결하지 못해',
      DUPLICATE_ITEM_ID: '하나의 문단·사진 설명에 중복된 번역 항목이 반환되어',
      ENTITY_ARRAY_INVALID: '명칭 정보의 형식을 확인하지 못해',
      ENTITY_SHAPE_INVALID: '명칭 정보의 필수 값이나 형식을 확인하지 못해',
      ENTITY_SOURCE_MISMATCH: '명칭 정보의 원문 표현을 기사에서 찾지 못해',
      ENTITY_OCCURRENCE_MISMATCH:
        '명칭 정보의 영문 표현 또는 등장 위치를 번역문에서 확인하지 못해',
      ENTITY_SPAN_OVERLAP: '여러 명칭이 같은 번역 구간에 겹쳐 연결되어',
    };
    const invalid = (
      reason: string,
      itemIndex?: number,
      entityIndex?: number,
    ) => {
      // Log only provider/model and fixed validation codes, never raw output,
      // article text, request headers or credentials.
      this.logger.warn(
        `Translation response rejected: provider=${context.provider} model=${context.model} reason=${reason} itemIndex=${itemIndex ?? '-'} entityIndex=${entityIndex ?? '-'}`,
      );
      return new BadGatewayException({
        code: 'TRANSLATION_INVALID_RESPONSE',
        validationReason: reason,
        message: `${label} ${descriptions[reason] ?? '번역 응답 형식을 확인하지 못해'} 결과를 저장하지 못했습니다.`,
      });
    };
    let result: unknown;
    try {
      result = JSON.parse(outputText);
    } catch {
      throw invalid('INVALID_JSON');
    }

    // 보낸 조각이 하나도 빠짐없이 번역돼 돌아왔는지 확인
    if (
      !result ||
      typeof result !== 'object' ||
      !('items' in result) ||
      !Array.isArray(result.items)
    )
      throw invalid('INVALID_ITEMS');
    const expected = new Set(items.map((item) => item.id));
    const translated = new Map<string, string>();
    const issues = new Map<string, (string | TranslationIssue)[]>();
    const entities = new Map<string, TranslatedEntity[]>();
    for (const [itemIndex, item] of (result.items as unknown[]).entries()) {
      if (
        !item ||
        typeof item !== 'object' ||
        !('id' in item) ||
        !('textEn' in item) ||
        !('issues' in item) ||
        !('entities' in item) ||
        typeof item.id !== 'string' ||
        typeof item.textEn !== 'string' ||
        !isIssueArray(item.issues)
      )
        throw invalid('INVALID_ITEM', itemIndex);
      if (!expected.has(item.id)) throw invalid('UNKNOWN_ITEM_ID', itemIndex);
      if (translated.has(item.id))
        throw invalid('DUPLICATE_ITEM_ID', itemIndex);
      translated.set(item.id, item.textEn.trim());
      issues.set(
        item.id,
        item.issues
          .map((issue) => (typeof issue === 'string' ? issue.trim() : issue))
          .filter((issue) => typeof issue !== 'string' || issue),
      );
      if ('entities' in item) {
        if (!Array.isArray(item.entities))
          throw invalid('ENTITY_ARRAY_INVALID', itemIndex);
        const spans: { start: number; end: number }[] = [];
        for (const [entityIndex, raw] of (
          item.entities as unknown[]
        ).entries()) {
          if (!raw || typeof raw !== 'object')
            throw invalid('ENTITY_SHAPE_INVALID', itemIndex, entityIndex);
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
            Number(entity.occurrence) < 0
          )
            throw invalid('ENTITY_SHAPE_INVALID', itemIndex, entityIndex);
          if (
            !items
              .find((source) => source.id === item.id)!
              .textKo.includes(String(entity.source))
          )
            throw invalid('ENTITY_SOURCE_MISMATCH', itemIndex, entityIndex);
          const span = nameSpans(
            item.textEn.trim(),
            String(entity.translation),
          )[Number(entity.occurrence)];
          if (!span)
            throw invalid('ENTITY_OCCURRENCE_MISMATCH', itemIndex, entityIndex);
          if (
            spans.some(
              (other) => span.start < other.end && span.end > other.start,
            )
          )
            throw invalid('ENTITY_SPAN_OVERLAP', itemIndex, entityIndex);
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
        message: `${label} 응답에 번역되지 않은 항목이 ${missing.length}개 있어 결과를 저장하지 못했습니다.`,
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
