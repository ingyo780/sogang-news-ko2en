import type { ReviewEntity } from '../articles/article.types.js';
import {
  applyEntityChanges,
  matchingOrgUnitMentions,
  nameSpans,
} from '../review/entity-operations.js';
import { buildTranslationReview } from '../review/review-metadata.js';
import type {
  GlossaryEntry,
  TranslatedEntity,
  TranslatedItem,
  TranslationItem,
} from './llm.client.js';
import {
  academicOrganization,
  matchesPreviousEntity,
  officialOrganization,
} from './organization-names.js';
import { ORG_UNITS } from './org-units.js';

const keyOf = (id: string) => (id.startsWith('image:') ? id : `text:${id}`);
type NameSpan = ReturnType<typeof nameSpans>[number];
const overlaps = (a: NameSpan, b: NameSpan) =>
  a.start < b.end && b.start < a.end;

// Exact glossary spellings do not need an entity record from the model.
function restoreOfficialMentions(
  items: TranslatedItem[],
  sourceById: ReadonlyMap<string, string>,
  glossary: GlossaryEntry[],
) {
  const keys = new Map<string, string>();
  for (const item of items)
    for (const entity of item.entities ?? [])
      if (entity.canonicalSource)
        keys.set(entity.canonicalSource, entity.entityKey);

  const names = new Map(glossary.map(({ ko, en }) => [ko, en]));
  for (const item of items) {
    const textKo = sourceById.get(item.id) ?? '';
    const matched = matchingOrgUnitMentions(textKo, ORG_UNITS);
    const entities = (item.entities ??= []);
    for (const unit of new Set(matched.map((match) => match.unit))) {
      const translation = names.get(unit.ko);
      if (!translation) continue;
      const sources = matched.filter((match) => match.unit === unit);
      const spans = nameSpans(item.textEn, translation);
      const linked = entities.flatMap((entity) => {
        const span = nameSpans(item.textEn, entity.translation)[
          entity.occurrence
        ];
        return span ? [{ entity, span }] : [];
      });
      const variants = linked.filter(
        ({ entity, span }) =>
          entity.canonicalSource === unit.ko &&
          !spans.some((name) => overlaps(span, name)),
      );
      // Do not infer partial, overlapping or shared names. The normal review
      // checks handle missing names, and explicit model records handle aliases.
      if (
        spans.length + variants.length !== sources.length ||
        matched.some(
          ({ unit: other }) =>
            other !== unit &&
            nameSpans(names.get(other.ko) ?? other.en, translation).length > 0,
        )
      )
        continue;
      for (const [occurrence, span] of spans.entries()) {
        if (linked.some((other) => overlaps(span, other.span))) continue;
        entities.push({
          entityKey: keys.get(unit.ko) ?? `official:${unit.ko}`,
          kind: 'organization',
          source: textKo.slice(
            sources[occurrence].start,
            sources[occurrence].end,
          ),
          canonicalSource: unit.ko,
          translation,
          occurrence,
          role: 'name',
          reason: '',
        });
      }
    }
  }
}

// Normalize only linked name spans. Sentence text, possessives, honorifics and
// intentional aliases remain outside the replacement range.
export function consistentTranslationNames(
  original: TranslatedItem[],
  sources: TranslationItem[],
  glossary: GlossaryEntry[],
  previous: ReviewEntity[],
): TranslatedItem[] {
  const prepared = structuredClone(original);
  const sourceById = new Map(sources.map((item) => [item.id, item.textKo]));
  for (const item of prepared) {
    for (const mention of item.entities ?? []) {
      delete mention.canonicalSource;
      const unit =
        mention.kind === 'organization'
          ? officialOrganization(mention.source, sourceById.get(item.id) ?? '')
          : undefined;
      if (!unit) {
        if (officialOrganization(mention.source))
          mention.canonicalSource = null;
        continue;
      }
      mention.canonicalSource = unit.ko;
      if (
        glossary.some(
          (entry) => entry.ko === unit.ko && entry.en === mention.translation,
        )
      )
        mention.role = 'name';
      if (!academicOrganization(unit) || mention.role !== 'name') continue;
      const span = nameSpans(item.textEn, mention.translation)[
        mention.occurrence
      ];
      const preferred =
        previous.find(
          (entity) =>
            entity.identity === mention.entityKey &&
            entity.confirmed &&
            matchesPreviousEntity(entity, mention),
        )?.canonicalEn ?? glossary.find((entry) => entry.ko === unit.ko)?.en;
      const fullPreferred =
        preferred &&
        /^(?:Department|Dept\.|School|Division|Program|Major)\s+of\s+|\s+(?:Department|Program|Major)$/iu.test(
          preferred,
        );
      if (fullPreferred) {
        // A model may mark only the subject word inside an existing department
        // phrase. Include that wrapper when the confirmed name includes it.
        if (
          span &&
          !/^(?:Department|Dept\.|School|Division|Program|Major)\s+of\s+/iu.test(
            mention.translation,
          )
        ) {
          const outer =
            /(?:Department|Dept\.|School|Division|Program|Major)\s+of\s+$/iu.exec(
              item.textEn.slice(0, span.start),
            );
          if (outer) {
            const name = outer[0] + mention.translation;
            const occurrence = nameSpans(item.textEn, name).findIndex(
              (candidate) => candidate.start === span.start - outer[0].length,
            );
            if (occurrence >= 0) {
              mention.translation = name;
              mention.occurrence = occurrence;
            }
          }
        }
        continue;
      }
      const prefix =
        /^(?:Department|Dept\.|School|Division|Program|Major)\s+of\s+/iu.exec(
          mention.translation,
        )?.[0] ?? '';
      const name = mention.translation
        .slice(prefix.length)
        .replace(/\s+(?:Department|Program|Major)$/iu, '');
      if (!span || !name || name === mention.translation) continue;
      const occurrence = nameSpans(item.textEn, name).findIndex(
        (candidate) => candidate.start === span.start + prefix.length,
      );
      if (occurrence < 0) continue;
      mention.translation = name;
      mention.occurrence = occurrence;
    }
  }
  restoreOfficialMentions(prepared, sourceById, glossary);
  const segments = prepared.map((item) => ({
    key: keyOf(item.id),
    ko: sourceById.get(item.id) ?? '',
    en: item.textEn,
  }));
  const initial = buildTranslationReview(
    prepared,
    glossary,
    [],
    previous,
    [],
    segments,
  );
  const changes: { id: string; textEn: string }[] = [];
  for (const entity of initial.entities) {
    let names = entity.occurrences.filter(
      (occurrence) => occurrence.role === 'name',
    );
    // A Korean department abbreviation still needs a full English name at
    // least once, even if the model returned only English acronym aliases.
    if (
      !names.length &&
      entity.kind === 'organization' &&
      entity.canonicalEn &&
      entity.occurrences.length
    ) {
      entity.occurrences[0].role = 'name';
      names = [entity.occurrences[0]];
    }
    const spelling = entity.canonicalEn ?? names[0]?.text;
    if (spelling && names.length)
      changes.push({ id: entity.id, textEn: spelling });
  }
  const normalized = applyEntityChanges(
    segments,
    segments,
    initial.entities,
    changes,
  );
  const texts = new Map(
    normalized.segments.map((segment) => [segment.key, segment.en]),
  );
  const mentions = new Map<string, TranslatedEntity[]>();
  for (const entity of normalized.entities) {
    const originalMentions = prepared.flatMap((item) =>
      (item.entities ?? [])
        .filter((mention) => mention.entityKey === entity.identity)
        .map((mention) => ({ id: item.id, mention })),
    );
    const official =
      entity.kind === 'organization' &&
      originalMentions.some((entry) => !!entry.mention.canonicalSource);
    const oldNames = [
      ...new Set(
        originalMentions
          .filter((entry) => entry.mention.role === 'name')
          .map((entry) => entry.mention.translation),
      ),
    ];
    let reason = official
      ? ''
      : [
          ...new Set(
            originalMentions
              .map((entry) => entry.mention.reason.trim())
              .filter(Boolean),
          ),
        ].join('\n');
    const canonical = entity.occurrences.find(
      (occurrence) => occurrence.role === 'name',
    )?.text;
    if (canonical) {
      // Only quoted old spellings are rewritten in the checking explanation.
      for (const name of oldNames.filter((name) => name !== canonical)) {
        for (const [open, close] of [
          ['"', '"'],
          ['‘', '’'],
          ['“', '”'],
          ["'", "'"],
        ])
          reason = reason.replaceAll(
            `${open}${name}${close}`,
            `${open}${canonical}${close}`,
          );
      }
    }
    let reasonUsed = false;
    for (const occurrence of entity.occurrences) {
      const originalMention = originalMentions.find(
        (entry) => keyOf(entry.id) === occurrence.key,
      )?.mention;
      const text = texts.get(occurrence.key)!;
      const index = nameSpans(text, occurrence.text).findIndex(
        (span) =>
          span.start === occurrence.start && span.end === occurrence.end,
      );
      if (index < 0)
        throw new Error('통일된 명칭의 번역 위치를 확인하지 못했습니다.');
      const list = mentions.get(occurrence.key) ?? [];
      list.push({
        entityKey: entity.identity,
        kind: entity.kind,
        source: originalMention?.source ?? entity.source,
        ...(official
          ? { canonicalSource: entity.source }
          : originalMention?.canonicalSource === null
            ? { canonicalSource: null }
            : {}),
        translation: occurrence.text,
        occurrence: index,
        role: occurrence.role,
        reason: reasonUsed ? '' : reason,
      });
      reasonUsed = true;
      mentions.set(occurrence.key, list);
    }
  }
  return prepared.map((item) => ({
    ...item,
    textEn: texts.get(keyOf(item.id))!,
    entities: mentions.get(keyOf(item.id)) ?? [],
  }));
}
