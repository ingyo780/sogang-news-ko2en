import test from "node:test";
import assert from "node:assert/strict";
import {
  getTranslationConfiguration,
  translationSnapshot,
  isTranslationConnectionError,
} from "../src/api/articles.ts";

test("an outdated backend response produces a restart message rather than crashing the settings UI", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () =>
    new Response(JSON.stringify({ configured: true, model: "old-model" }));
  try {
    await assert.rejects(
      getTranslationConfiguration(),
      (error) => error.code === "TRANSLATION_SETTINGS_UNAVAILABLE",
    );
  } finally {
    globalThis.fetch = original;
  }
});
test("only active settings are included in a translation snapshot", () => {
  assert.deepEqual(translationSnapshot(null), {});
  assert.deepEqual(
    translationSnapshot({
      configured: false,
      credentialId: "fixture",
      model: "model",
    }),
    {},
  );
  assert.deepEqual(
    translationSnapshot({
      configured: true,
      credentialId: "fixture",
      model: "model",
    }),
    { translationCredentialId: "fixture", translationModel: "model" },
  );
  assert.equal(isTranslationConnectionError("TRANSLATION_INVALID_KEY"), true);
  assert.equal(isTranslationConnectionError("TRANSLATION_RATE_LIMITED"), false);
});
