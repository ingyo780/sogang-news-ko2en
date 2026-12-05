import test from "node:test";
import assert from "node:assert/strict";
import { parseWorkspace } from "../src/utils/collectionWorkspace.ts";
import { getErrorGuide } from "../src/utils/errorGuides.ts";
import { ApiError, asApiError } from "../src/utils/apiError.ts";
import { getArticle } from "../src/api/articles.ts";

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
