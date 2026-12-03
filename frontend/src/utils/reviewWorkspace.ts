import type { Article } from "../types";
import type { ReviewEdits } from "../api/articles";

export interface ReviewDraft {
  texts: Record<string, string>;
  captions: Record<string, string>;
  checks: string[];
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
    checks: [
      "APPROVED",
      "PUBLISHING",
      "PUBLISHED",
      "UPLOAD_FAILED",
      "UPLOAD_UNKNOWN",
    ].includes(article.status)
      ? reviewItems(article).map((item) => item.key)
      : article.reviewChecks || [],
  };
}

export function draftArticle(article: Article, draft: ReviewDraft): Article {
  return {
    ...article,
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
    reviewChecks: draft.checks,
  };
}

export function isDraftDirty(article: Article, draft: ReviewDraft): boolean {
  const edits = reviewEdits(article, draft);
  return (
    !!edits.blocks.length ||
    !!edits.captions.length ||
    [...draft.checks].sort().join("|") !==
      [...(article.reviewChecks || [])].sort().join("|")
  );
}
