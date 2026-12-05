import type { Article, ReviewEntity } from "../types";
import type { ReviewEdits } from "../api/articles";
import {
  applyEntityChanges,
  entityReviewErrors,
  entityReviewChecks,
} from "../../../backend/src/review/entity-operations.ts";
import { publicationReviewChecks } from "../../../backend/src/review/review-checks.ts";
import type { ReviewCheck } from "../../../backend/src/review/review-checks.ts";

export interface ReviewDraft {
  texts: Record<string, string>;
  captions: Record<string, string>;
  resolved: string[]; // 확인 완료한 확인 필요 항목 ID
  entities: ReviewEntity[];
}

// 확인 필요 항목 중 아직 확인 완료하지 않은 것
export function pendingIssues(article: Article, draft: ReviewDraft) {
  return article.reviewIssues.filter(
    (issue) => !draft.resolved.includes(issue.id),
  );
}

export function articleTitle(article: Article): string {
  return (
    article.contentBlocks
      .flatMap((block) => (block.type === "title" ? [block.textKo] : []))
      .join(" ") || "제목 없는 기사"
  );
}

export function reviewItems(article: Article) {
  let paragraph = 0;
  const seen = new Set<string>();
  return article.contentBlocks.flatMap((block) => {
    if (block.type === "image") {
      const image = article.images.find((item) => item.id === block.imageId);
      const key = `image:${block.imageId}`;
      if (!image || seen.has(key)) return [];
      seen.add(key);
      return [
        {
          key,
          label: "이미지·캡션",
          ko: image.captionKo || "이미지 확인",
          en: image.captionEn || "",
          missing: !!image.captionKo?.trim() && !image.captionEn?.trim(),
        },
      ];
    }
    const key = `text:${block.id}`;
    return [
      {
        key,
        label:
          block.type === "title"
            ? "제목"
            : block.type === "subtitle"
              ? "부제"
              : `문단 ${++paragraph}`,
        ko: block.textKo,
        en: block.textEn || "",
        missing: !block.textEn?.trim(),
      },
    ];
  });
}

export function createDraft(article: Article): ReviewDraft {
  return {
    texts: Object.fromEntries(
      article.contentBlocks.flatMap((block) =>
        block.type === "image" ? [] : [[block.id, block.textEn || ""]],
      ),
    ),
    captions: Object.fromEntries(
      article.images.map((image) => [image.id, image.captionEn || ""]),
    ),
    resolved: article.reviewIssues
      .filter((issue) => issue.resolved)
      .map((issue) => issue.id),
    entities: structuredClone(article.reviewEntities ?? []),
  };
}

export function draftArticle(article: Article, draft: ReviewDraft): Article {
  return {
    ...article,
    reviewEntities: draft.entities,
    reviewIssues: article.reviewIssues.map((issue) => ({
      ...issue,
      resolved: draft.resolved.includes(issue.id),
    })),
    contentBlocks: article.contentBlocks.map((block) =>
      block.type === "image"
        ? block
        : { ...block, textEn: draft.texts[block.id] || null },
    ),
    images: article.images.map((image) => ({
      ...image,
      captionEn: draft.captions[image.id] || null,
    })),
  };
}

export function reviewEdits(article: Article, draft: ReviewDraft): ReviewEdits {
  return {
    blocks: article.contentBlocks.flatMap((block) =>
      block.type === "image" || draft.texts[block.id] === (block.textEn || "")
        ? []
        : [{ id: block.id, textEn: draft.texts[block.id] }],
    ),
    captions: article.images.flatMap((image) =>
      draft.captions[image.id] === (image.captionEn || "")
        ? []
        : [{ imageId: image.id, captionEn: draft.captions[image.id] }],
    ),
    resolvedIssues: draft.resolved,
    entityEdits: draft.entities.flatMap((entity) =>
      entity.canonicalEn &&
      entity.canonicalEn !==
        article.reviewEntities?.find((old) => old.id === entity.id)?.canonicalEn
        ? [{ id: entity.id, textEn: entity.canonicalEn }]
        : [],
    ),
  };
}

export function isDraftDirty(article: Article, draft: ReviewDraft): boolean {
  const edits = reviewEdits(article, draft);
  return (
    !!edits.blocks.length ||
    !!edits.captions.length ||
    !!edits.entityEdits?.length ||
    [...draft.resolved].sort().join("|") !==
      createDraft(article).resolved.sort().join("|")
  );
}

export function applyDraftChange(
  article: Article,
  draft: ReviewDraft,
  edit: { key?: string; value?: string; entityId?: string; textEn?: string },
): ReviewDraft {
  const before = reviewItems(draftArticle(article, draft)).map((item) => ({
    key: item.key,
    ko: item.ko,
    en: item.en,
  }));
  const after = before.map((segment) =>
    segment.key === edit.key ? { ...segment, en: edit.value ?? "" } : segment,
  );
  const result = applyEntityChanges(
    before,
    after,
    draft.entities,
    edit.entityId ? [{ id: edit.entityId, textEn: edit.textEn ?? "" }] : [],
  );
  const changedKeys = new Set(
    result.segments
      .filter(
        (segment) =>
          before.find((old) => old.key === segment.key)?.en !== segment.en,
      )
      .map((segment) => segment.key),
  );
  return {
    ...draft,
    texts: Object.fromEntries(
      result.segments
        .filter((segment) => segment.key.startsWith("text:"))
        .map((segment) => [segment.key.slice(5), segment.en]),
    ),
    captions: {
      ...draft.captions,
      ...Object.fromEntries(
        result.segments
          .filter((segment) => segment.key.startsWith("image:"))
          .map((segment) => [segment.key.slice(6), segment.en]),
      ),
    },
    entities: result.entities,
    resolved: draft.resolved.filter(
      (id) =>
        !article.reviewIssues.some(
          (issue) =>
            issue.id === id &&
            (issue.keys ?? [issue.key]).some((key) => changedKeys.has(key)),
        ),
    ),
  };
}

export function draftReviewErrors(article: Article, draft: ReviewDraft) {
  return entityReviewErrors(
    reviewItems(draftArticle(article, draft)).map((item) => ({
      key: item.key,
      ko: item.ko,
      en: item.en,
    })),
    draft.entities,
    article.reviewIssues,
  );
}

export function draftReviewChecks(
  article: Article,
  draft: ReviewDraft,
): ReviewCheck[] {
  const working = draftArticle(article, draft);
  return [
    ...publicationReviewChecks(working),
    ...entityReviewChecks(
      reviewItems(working),
      draft.entities,
      working.reviewIssues,
    ),
  ];
}

export function reviewProgress(
  article: Article,
  draft: ReviewDraft,
  checks = draftReviewChecks(article, draft),
) {
  const failures = checks.filter((check) => !check.resolved);
  const independent = checks.filter(
    (check) =>
      !article.reviewIssues.some((issue) => issue.id === check.issueId),
  );
  const approved =
    [
      "APPROVED",
      "PUBLISHING",
      "PUBLISHED",
      "UPLOAD_FAILED",
      "UPLOAD_UNKNOWN",
    ].includes(article.status) &&
    article.reviewedVersion === article.contentVersion &&
    !!article.reviewedAt &&
    article.reviewIssues.every((issue) => draft.resolved.includes(issue.id)) &&
    !isDraftDirty(article, draft) &&
    !failures.length;
  return {
    approved,
    failures,
    total: article.reviewIssues.length + independent.length + 1,
    resolved:
      article.reviewIssues.filter(
        (issue) =>
          draft.resolved.includes(issue.id) &&
          !failures.some((check) => check.issueId === issue.id),
      ).length +
      independent.filter((check) => check.resolved).length +
      (approved ? 1 : 0),
  };
}

// Completion never changes the visible confirmations until approval succeeds.
export function completionDraft(
  article: Article,
  draft: ReviewDraft,
): ReviewDraft {
  return { ...draft, resolved: article.reviewIssues.map((issue) => issue.id) };
}
