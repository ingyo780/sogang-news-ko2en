import test from "node:test";
import assert from "node:assert/strict";
import { filterCategory } from "../src/utils/articleCategory.ts";
import { getErrorGuide } from "../src/utils/errorGuides.ts";
import { confirmPublish } from "../src/utils/confirmPublish.ts";
test("all categories preserve every article, including unclassified legacy rows", () => {
  const articles = [
    { id: "a", category: "NEWS" },
    { id: "b", category: "PEOPLE" },
    { id: "c", category: "RESEARCH" },
    { id: "d", category: "UNKNOWN" },
  ];
  assert.deepEqual(filterCategory(articles, "ALL"), articles);
  assert.deepEqual(
    filterCategory(articles, "RESEARCH").map((row) => row.id),
    ["c"],
  );
  assert.deepEqual(
    filterCategory(articles, "UNKNOWN").map((row) => row.id),
    ["d"],
  );
});
test("publishing confirmation shows category counts and missing mappings lead to the appropriate recovery", () => {
  const previous = globalThis.window;
  let message = "";
  globalThis.window = {
    confirm: (value) => {
      message = value;
      return true;
    },
  };
  try {
    assert.equal(
      confirmPublish(["A", "B", "C"], ["서강 뉴스", "서강 뉴스", "연구 성과"]),
      true,
    );
    assert.match(message, /서강 뉴스 2건/);
    assert.match(message, /연구 성과 1건/);
  } finally {
    globalThis.window = previous;
  }
  assert.equal(
    getErrorGuide("ARTICLE_CATEGORY_MISSING", "publication").action,
    "category",
  );
  assert.equal(
    getErrorGuide("WORDPRESS_CATEGORY_MISMATCH", "publication").action,
    "publication",
  );
});
