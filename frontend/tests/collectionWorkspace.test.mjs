import test from "node:test";
import assert from "node:assert/strict";
import { parseWorkspace } from "../src/utils/collectionWorkspace.ts";
import { getErrorGuide } from "../src/utils/errorGuides.ts";
import { ApiError, asApiError } from "../src/utils/apiError.ts";
import {
  collectArticle,
  controlCollectionBatch,
  getArticle,
  isTranslationConnectionError,
  shouldStopTranslationBatch,
} from "../src/api/articles.ts";

test("collection only sends the text-only option after confirmation", async () => {
  const original = globalThis.fetch;
  const bodies = [];
  globalThis.fetch = async (_url, options) => {
    bodies.push(JSON.parse(options.body));
    return Response.json({
      id: "article",
      contentBlocks: [],
      images: [],
      collectionOrigin: "extracted",
    });
  };
  try {
    const url = "https://www.sogang.ac.kr/ko/detail/1";
    await collectArticle(url);
    await collectArticle(url, true);
    await controlCollectionBatch("batch", "retry", { textOnly: true });
    assert.deepEqual(bodies, [{ url }, { url, textOnly: true }, { textOnly: true }]);
  } finally {
    globalThis.fetch = original;
  }
});

test("temporary provider outages use a service recovery guide rather than a key or quota warning", () => {
  const guide = getErrorGuide("TRANSLATION_SERVICE_UNAVAILABLE", "translation");
  assert.match(guide.title, /일시적/);
  assert.match(guide.instruction, /잠시 후/);
  assert.doesNotMatch(guide.instruction, /잔액|할당량|API 키/);
  assert.equal(guide.action, "refresh");
});

test("daily Gemini limits stop a translation batch and explain model selection or quota reset", () => {
  const guide = getErrorGuide(
    "TRANSLATION_DAILY_QUOTA_EXCEEDED",
    "translation",
  );
  assert.match(guide.title, /일일/);
  assert.match(guide.instruction, /초기화/);
  assert.match(guide.instruction, /다른 지원 모델/);
  assert.equal(
    isTranslationConnectionError("TRANSLATION_DAILY_QUOTA_EXCEEDED"),
    true,
  );
  assert.equal(isTranslationConnectionError("TRANSLATION_RATE_LIMITED"), false);
  assert.equal(
    shouldStopTranslationBatch("TRANSLATION_DAILY_QUOTA_EXCEEDED"),
    true,
  );
  assert.equal(
    shouldStopTranslationBatch("TRANSLATION_SERVICE_UNAVAILABLE"),
    true,
  );
  assert.equal(shouldStopTranslationBatch("TRANSLATION_RATE_LIMITED"), true);
  assert.equal(
    shouldStopTranslationBatch("TRANSLATION_INVALID_RESPONSE"),
    false,
  );
});

test("translation response validation keeps diagnostic codes and points to model output recovery", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () =>
    new Response(
      JSON.stringify({
        code: "TRANSLATION_INVALID_RESPONSE",
        message: "Gemini 명칭 정보 검증 실패",
        validationReason: "ENTITY_SPAN_OVERLAP",
      }),
      { status: 502 },
    );
  try {
    await assert.rejects(
      getArticle("article"),
      (error) =>
        error instanceof ApiError &&
        error.validationReason === "ENTITY_SPAN_OVERLAP" &&
        error.message.includes("Gemini"),
    );
    const guide = getErrorGuide("TRANSLATION_INVALID_RESPONSE", "translation");
    assert.match(guide.title, /응답 검증/);
    assert.doesNotMatch(guide.instruction, /관리자|사용량|잔액/);
    assert.equal(guide.action, "refresh");
    assert.equal(
      new ApiError(
        "TRANSLATION_INVALID_RESPONSE",
        "failure",
        502,
        [],
        "raw response text",
      ).validationReason,
      undefined,
    );
  } finally {
    globalThis.fetch = original;
  }
});

test("working list restores only valid unique IDs and valid selection without relying on stale article content", () => {
  const id = "11111111-1111-4111-8111-111111111111";
  const value = parseWorkspace(
    JSON.stringify({
      ids: [id, id, "invalid"],
      selectedIds: [id, "missing"],
      origins: { [id]: "extracted" },
      articles: [{ status: "OLD" }],
    }),
  );
  assert.deepEqual(value, {
    ids: [id],
    selectedIds: [id],
    origins: { [id]: "extracted" },
  });
  assert.deepEqual(parseWorkspace("{broken"), {
    ids: [],
    selectedIds: [],
    origins: {},
  });
});
test("unknown publication result and network failures lead to status checks rather than reposting", () => {
  assert.equal(
    getErrorGuide("NETWORK_ERROR", "publication").action,
    "publication",
  );
  assert.equal(
    getErrorGuide("WORDPRESS_CONNECTION_FAILED", "publication").action,
    "publication",
  );
  assert.equal(
    getErrorGuide("RESPONSE_INVALID", "publication").action,
    "publication",
  );
  assert.match(
    getErrorGuide("WORDPRESS_DATE_MISMATCH", "publication").instruction,
    /대조·수정/,
  );
  assert.equal(getErrorGuide("NETWORK_ERROR", "review").action, "refresh");
  assert.equal(
    getErrorGuide("COLLECTION_SAVE_UNKNOWN", "collection").action,
    "retry",
  );
});
test("specific date and review problems retain their codes and point to the right recovery", () => {
  const error = new ApiError(
    "SOURCE_PUBLICATION_DATE_MISSING",
    "원문 날짜 없음",
    409,
  );
  assert.equal(asApiError(error), error);
  assert.equal(getErrorGuide(error.code, "publication").action, "source-date");
  assert.equal(
    getErrorGuide("REVIEW_ENTITY_INCONSISTENT", "review").action,
    "review",
  );
});

test("API errors preserve server error codes and distinguish lost network responses", async () => {
  const original = globalThis.fetch;
  const check = {
    id: "source-date",
    code: "SOURCE_PUBLICATION_DATE_MISSING",
    key: "metadata:date",
    label: "원문 게시일",
    message: "원문 게시일 없음",
    resolved: false,
    action: "date",
  };
  try {
    globalThis.fetch = async () =>
      new Response(
        JSON.stringify({
          code: "SOURCE_PUBLICATION_DATE_MISSING",
          message: "원문 게시일 없음",
          checks: [check, null, { invalid: true }],
        }),
        { status: 409 },
      );
    await assert.rejects(
      () => getArticle("article"),
      (error) =>
        error instanceof ApiError &&
        error.code === "SOURCE_PUBLICATION_DATE_MISSING" &&
        error.status === 409 &&
        JSON.stringify(error.checks) === JSON.stringify([check]),
    );
    globalThis.fetch = async () => {
      throw new TypeError("Disconnected");
    };
    await assert.rejects(
      () => getArticle("article"),
      (error) => error instanceof ApiError && error.code === "NETWORK_ERROR",
    );
  } finally {
    globalThis.fetch = original;
  }
});
