import test from "node:test";
import assert from "node:assert/strict";
import {
  applyDraftChange,
  createDraft,
  draftReviewErrors,
  isDraftDirty,
  reviewEdits,
} from "../src/utils/reviewWorkspace.ts";

function fixture() {
  const id = "22222222-2222-4222-8222-222222222222";
  return {
    contentBlocks: [
      { id: "title", type: "title", textKo: "홍길동", textEn: "Hong wins" },
      {
        id: "body",
        type: "paragraph",
        textKo: "홍길동과 홍길동",
        textEn: "Hong met Hong.",
      },
      { type: "image", imageId: "photo" },
    ],
    images: [
      { id: "photo", captionKo: "홍길동 사진", captionEn: "Hong at work." },
    ],
    reviewEntities: [
      {
        id,
        identity: "hong",
        kind: "person",
        source: "홍길동",
        canonicalEn: null,
        confirmed: false,
        occurrences: [
          { key: "text:title", start: 0, end: 4, text: "Hong", role: "name" },
          { key: "text:body", start: 0, end: 4, text: "Hong", role: "name" },
          { key: "text:body", start: 9, end: 13, text: "Hong", role: "name" },
          { key: "image:photo", start: 0, end: 4, text: "Hong", role: "name" },
        ],
      },
    ],
    reviewIssues: [
      {
        id,
        key: "text:title",
        keys: ["text:title", "text:body", "image:photo"],
        entityId: id,
        source: "홍길동",
        reason: "공식 영문명 확인",
        resolved: true,
      },
    ],
  };
}

test("one name edit updates all locations, reopens its review and produces an authoritative entity edit", () => {
  const article = fixture();
  const draft = createDraft(article);
  const next = applyDraftChange(article, draft, {
    entityId: article.reviewEntities[0].id,
    textEn: "Gildong Hong",
  });
  assert.equal(next.texts.title, "Gildong Hong wins");
  assert.equal(next.texts.body, "Gildong Hong met Gildong Hong.");
  assert.equal(next.captions.photo, "Gildong Hong at work.");
  assert.deepEqual(next.resolved, []);
  assert.deepEqual(draftReviewErrors(article, next), []);
  assert.equal(isDraftDirty(article, next), true);
  assert.deepEqual(reviewEdits(article, next).entityEdits, [
    { id: article.reviewEntities[0].id, textEn: "Gildong Hong" },
  ]);
  assert.equal(draft.texts.title, "Hong wins");
});

test("a direct paragraph edit uses the same global name update path", () => {
  const article = fixture();
  const next = applyDraftChange(article, createDraft(article), {
    key: "text:title",
    value: "Gildong Hong wins",
  });
  assert.equal(next.texts.body, "Gildong Hong met Gildong Hong.");
  assert.equal(next.captions.photo, "Gildong Hong at work.");
});

test("ordinary edits invalidate only linked review items and preserve undo snapshots", () => {
  const article = fixture();
  article.reviewIssues.push({
    id: "other",
    key: "image:photo",
    reason: "캡션 의미 확인",
    resolved: true,
  });
  const draft = createDraft(article);
  const next = applyDraftChange(article, draft, {
    key: "text:title",
    value: "News: Hong wins",
  });
  assert.deepEqual(next.resolved, ["other"]);
  assert.equal(draft.resolved.length, 2);
  assert.equal(next.entities[0].occurrences[0].start, 6);
});
