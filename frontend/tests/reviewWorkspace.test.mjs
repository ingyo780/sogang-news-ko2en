import test from "node:test";
import assert from "node:assert/strict";
import {
  applyDraftChange,
  createDraft,
  draftReviewErrors,
  isDraftDirty,
  reviewEdits,
  draftReviewChecks,
  reviewProgress,
  completionDraft,
} from "../src/utils/reviewWorkspace.ts";

function fixture() {
  const id = "22222222-2222-4222-8222-222222222222";
  return {
    id: "11111111-1111-4111-8111-111111111111",
    sourceUrl: "https://www.sogang.ac.kr/ko/detail/1",
    category: "NEWS",
    publishedAt: "2026-12-01T00:00:00Z",
    status: "IN_REVIEW",
    contentVersion: 1,
    reviewedVersion: null,
    reviewedAt: null,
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
      {
        id: "photo",
        url: "/uploads/articles/11111111-1111-4111-8111-111111111111/photo.png",
        captionKo: "홍길동 사진",
        captionEn: "Hong at work.",
      },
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

test("all checked issues remain incomplete until the server approves this version", () => {
  const article = fixture();
  const draft = completionDraft(article, createDraft(article));
  const progress = reviewProgress(article, draft);
  assert.equal(progress.failures.length, 0);
  assert.equal(progress.resolved, progress.total - 1);
  assert.equal(progress.approved, false);
  const approved = {
    ...article,
    status: "APPROVED",
    reviewedVersion: 1,
    reviewedAt: "2026-12-02T00:00:00Z",
  };
  assert.equal(reviewProgress(approved, draft).approved, true);
  assert.equal(reviewProgress(approved, draft).resolved, progress.total);
  assert.equal(
    reviewProgress({ ...approved, reviewedVersion: 0 }, draft).approved,
    false,
  );
  const unresolved = {
    ...approved,
    reviewIssues: approved.reviewIssues.map((issue) => ({
      ...issue,
      resolved: false,
    })),
  };
  assert.equal(
    reviewProgress(unresolved, createDraft(unresolved)).approved,
    false,
  );
});

test("checking all never hides name mismatches or marks the source draft as complete", () => {
  const article = fixture();
  article.reviewIssues[0].resolved = false;
  article.reviewEntities[0].canonicalEn = "Gildong Hong";
  const draft = createDraft(article);
  const candidate = completionDraft(article, draft);
  assert.deepEqual(draft.resolved, []);
  const checks = draftReviewChecks(article, candidate);
  assert.ok(
    checks.some(
      (check) =>
        check.issueId === article.reviewIssues[0].id && check.action === "name",
    ),
  );
  assert.equal(reviewProgress(article, candidate).resolved, 2);
});

test("metadata, missing text and captions, links and image paths are visible in the same checklist", () => {
  const article = fixture();
  article.category = "UNKNOWN";
  article.publishedAt = null;
  const draft = createDraft(article);
  draft.texts.title = "";
  draft.captions.photo = "";
  article.images[0].url = "/uploads/other.png";
  const failures = draftReviewChecks(article, draft).filter(
    (check) => !check.resolved,
  );
  assert.deepEqual(
    failures.map((check) => check.id),
    [
      "category",
      "source-date",
      "translation:title",
      "caption:photo",
      "image-path:photo",
    ],
  );
  assert.equal(
    reviewProgress(article, completionDraft(article, draft)).approved,
    false,
  );
});

test("server image failures prevent full completion and do not affect another article", () => {
  const article = fixture();
  const draft = createDraft(article);
  const approved = {
    ...article,
    status: "APPROVED",
    reviewedVersion: 1,
    reviewedAt: "2026-12-02T00:00:00Z",
  };
  const checks = [
    ...draftReviewChecks(approved, draft),
    { id: "image-file:photo", resolved: false },
  ];
  assert.equal(reviewProgress(approved, draft, checks).approved, false);
  assert.equal(reviewProgress(approved, draft).approved, true);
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
