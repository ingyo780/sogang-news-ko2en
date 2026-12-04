import { ORG_UNITS } from './org-units.js';
import {
  matchingOrgUnits,
  ORG_UNIT_ALIASES,
  isOtherUniversity,
} from '../review/entity-operations.js';
import type { GlossaryEntry } from './llm.client.js';

const normalize = (text: string) => text.replace(/[\s.·∙・‧]/g, '');

export function officialOrganization(
  source: string,
  context?: string,
): GlossaryEntry | undefined {
  const name = normalize(source);
  if (context !== undefined) {
    const offset = context.indexOf(source);
    if (offset >= 0 && isOtherUniversity(context.slice(0, offset)))
      return undefined;
  }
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
  if (
    !unit ||
    (context !== undefined && !matchingOrgUnits(context, [unit]).length)
  )
    return undefined;
  return unit;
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
