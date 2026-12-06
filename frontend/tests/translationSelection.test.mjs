import test from "node:test";
import assert from "node:assert/strict";
import {
  readTranslationSelection,
  saveTranslationSelection,
  mapConcurrent,
  readTranslationSettings,
  translationWorkArticles,
} from "../src/utils/translationSelection.ts";
import { parseWorkspace } from "../src/utils/collectionWorkspace.ts";
import { completeCollectionResults } from "../src/api/articles.ts";
import { sortPublishedArticles } from "../src/utils/articleStatus.ts";

test("a publication submitted elsewhere leaves the translation work list", () => {
  const articles = [
    { id: "remaining", status: "APPROVED" },
    { id: "accepted", status: "PUBLISHING" },
    { id: "completed", status: "PUBLISHED" },
    { id: "retry", status: "UPLOAD_FAILED" },
    { id: "check", status: "UPLOAD_UNKNOWN" },
  ];
  assert.deepEqual(translationWorkArticles(articles, false), [articles[0]]);
  assert.deepEqual(translationWorkArticles([articles[3]], true), [articles[3]]);
});

test("published articles can use completion time or original date", () => {
  const articles = [
    { id: "new-source", publishedAt: "2026-12-05", updatedAt: "2026-12-07" },
    { id: "new-upload", publishedAt: "2026-11-20", updatedAt: "2026-12-06" },
    { id: "missing-date", publishedAt: null, updatedAt: "2026-12-01" },
  ];
  const jobs = {
    "new-source": { completedAt: "2026-12-05T02:00:00Z" },
    "new-upload": { completedAt: "2026-12-06T02:00:00Z" },
  };
  assert.deepEqual(sortPublishedArticles(articles, jobs, "latest"), [
    articles[1],
    articles[0],
    articles[2],
  ]);
  assert.deepEqual(sortPublishedArticles(articles, jobs, "source"), articles);
});

test("translation handoff pins only the credential reference and model", () => {
  const original = globalThis.sessionStorage;
  const data = new Map();
  globalThis.sessionStorage = {
    setItem: (key, value) => data.set(key, value),
    getItem: (key) => data.get(key) ?? null,
  };
  try {
    const snapshot = {
      translationCredentialId: "11111111-1111-4111-8111-111111111111",
      translationModel: "gpt-6.2-sol",
    };
    const selection = saveTranslationSelection(
      ["22222222-2222-4222-8222-222222222222"],
      snapshot,
    );
    assert.deepEqual(
      readTranslationSettings(new URLSearchParams({ selection })),
      snapshot,
    );
    assert.deepEqual(
      readTranslationSettings(
        new URLSearchParams({
          credential: snapshot.translationCredentialId,
          model: snapshot.translationModel,
        }),
      ),
      snapshot,
    );
    assert.deepEqual(
      readTranslationSettings(
        new URLSearchParams({ credential: "wrong", model: "gpt-6.2-sol" }),
      ),
      {},
    );
    assert.ok([...data.values()].every((value) => !value.includes("apiKey")));
  } finally {
    globalThis.sessionStorage = original;
  }
});

test("all pages of a completed collection are handed to the workspace", async () => {
  const original = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (url) => {
    requests.push(String(url));
    const cursor = new URL(String(url), "http://localhost").searchParams.get(
      "after",
    );
    return new Response(
      JSON.stringify({
        id: "batch",
        items: cursor === "100" ? [{ sourceId: "101" }] : [{ sourceId: "102" }],
        nextCursor: cursor === "100" ? "101" : null,
      }),
    );
  };
  try {
    const result = await completeCollectionResults({
      id: "batch",
      items: [{ sourceId: "100" }],
      nextCursor: "100",
    });
    assert.deepEqual(
      result.items.map((item) => item.sourceId),
      ["100", "101", "102"],
    );
    assert.equal(result.nextCursor, null);
    assert.equal(requests.length, 2);
  } finally {
    globalThis.fetch = original;
  }
});

test("all 250 collected articles survive workspace persistence and the translation handoff", () => {
  const ids = Array.from(
    { length: 250 },
    (_, index) =>
      `${String(index).padStart(8, "0")}-1111-4111-8111-111111111111`,
  );
  const original = globalThis.sessionStorage;
  const data = new Map();
  globalThis.sessionStorage = {
    setItem: (key, value) => data.set(key, value),
    getItem: (key) => data.get(key) ?? null,
  };
  try {
    assert.deepEqual(
      parseWorkspace(JSON.stringify({ ids, selectedIds: ids })).ids,
      ids,
    );
    const selection = saveTranslationSelection([...ids, ids[0]]);
    assert.deepEqual(
      readTranslationSelection(new URLSearchParams({ selection })),
      ids,
    );
    assert.deepEqual(
      readTranslationSelection(new URLSearchParams({ ids: ids.join(",") })),
      ids,
    );
  } finally {
    globalThis.sessionStorage = original;
  }
});
test("loading many articles bounds concurrency while preserving order and individual failures", async () => {
  let active = 0;
  let maximum = 0;
  const result = await mapConcurrent(
    Array.from({ length: 30 }, (_, i) => i),
    async (value) => {
      active++;
      maximum = Math.max(maximum, active);
      await new Promise((resolve) => setImmediate(resolve));
      active--;
      if (value === 11) throw new Error("missing");
      return value;
    },
    4,
  );
  assert.equal(maximum, 4);
  assert.equal(result[11].status, "rejected");
  assert.deepEqual(
    result
      .filter((item) => item.status === "fulfilled")
      .map((item) => item.value),
    Array.from({ length: 30 }, (_, i) => i).filter((i) => i !== 11),
  );
});
