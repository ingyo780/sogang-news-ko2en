import { ORG_UNITS } from './org-units.js';
import {
  matchingOrgUnits,
  matchingOrgUnitMentions,
  ORG_UNIT_ALIASES,
} from '../review/entity-operations.js';
import type { ReviewEntity } from '../articles/article.types.js';
import type { GlossaryEntry, TranslatedEntity } from './llm.client.js';

const normalize = (text: string) => text.replace(/[\s.·∙・‧]/g, '');

export function officialOrganization(
  source: string,
  context?: string,
): GlossaryEntry | undefined {
  const name = normalize(source);
  const alias = ORG_UNIT_ALIASES[name];
  const unit = ORG_UNITS.find((candidate) => {
    const official = normalize(candidate.ko);
    return (
      official === name ||
      official === alias ||
      (academicOrganization(candidate) &&
        ['학과', '학부', '전공', '과', '부'].some(
          (suffix) => name === official + suffix,
        ))
    );
  });
  if (!unit || context === undefined) return unit;
  const spans = matchingOrgUnitMentions(context, [unit]);
  const first = context.indexOf(source);
  if (first < 0) return undefined;
  // The same surface name may refer to Sogang in one place and another
  // university in another. A model record without a source offset cannot disambiguate it.
  for (
    let offset = first;
    offset >= 0;
    offset = context.indexOf(source, offset + source.length)
  ) {
    if (
      !spans.some(
        (span) => span.start <= offset && span.end >= offset + source.length,
      )
    )
      return undefined;
  }
  return unit;
}

export function matchesPreviousEntity(
  previous: ReviewEntity,
  mention: TranslatedEntity,
) {
  if (previous.kind !== mention.kind) return false;
  if (mention.canonicalSource) {
    if (previous.officialSource)
      return previous.officialSource === mention.canonicalSource;
    // Older review entries may have no chart marker. Without occurrence data,
    // match only a chart alias. With occurrence data use the stored chart marker.
    return (
      previous.occurrences.length === 0 &&
      officialOrganization(previous.source)?.ko === mention.canonicalSource
    );
  }
  return (
    !(mention.canonicalSource === null && previous.officialSource) &&
    normalize(previous.source) === normalize(mention.source)
  );
}

export function organizationGlossary(texts: string[]): GlossaryEntry[] {
  const found = new Set(
    texts.flatMap((text) =>
      matchingOrgUnits(text, ORG_UNITS).map((unit) => unit.ko),
    ),
  );
  return ORG_UNITS.filter((unit) => found.has(unit.ko)).flatMap((unit) => [
    { ...unit },
    ...Object.entries(ORG_UNIT_ALIASES)
      .filter(
        ([alias, target]) =>
          target === unit.ko &&
          texts.some(
            (text) =>
              matchingOrgUnits(text, [unit]).length &&
              new RegExp(
                `(?:^|[^\\p{L}\\p{N}])${alias}(?=$|[^\\p{L}\\p{N}]|[은는이가을를의와과도만])`,
                'u',
              ).test(text),
          ),
      )
      .map(([ko]) => ({ ko, en: unit.en })),
  ]);
}

export const academicOrganization = (unit: GlossaryEntry) =>
  /(?:학|문화|어문|테크놀로지|엔터테인먼트)$/.test(normalize(unit.ko));
