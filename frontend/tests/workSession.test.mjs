import test from "node:test";
import assert from "node:assert/strict";
import {
  replacedWorkspace,
  unfinishedWorkspace,
} from "../src/utils/collectionWorkspace.ts";
import {
  endSession,
  isSessionStarted,
  markSessionStarted,
} from "../src/utils/sessionState.ts";
import {
  readTranslationSelection,
  saveTranslationSelection,
  withLastTranslationSelection,
} from "../src/utils/translationSelection.ts";

const id = (n) => `${String(n).repeat(8)}-1111-4111-8111-111111111111`;

function fakeStorage() {
  const data = new Map();
  return {
    data,
    get length() {
      return data.size;
    },
    key: (index) => [...data.keys()][index] ?? null,
    setItem: (key, value) => data.set(key, String(value)),
    getItem: (key) => data.get(key) ?? null,
    removeItem: (key) => data.delete(key),
  };
}

test("restore offer keeps only articles whose translation started but are not yet reviewed", () => {
  const ids = [1, 2, 3, 4, 5, 6, 7].map(id);
  const last = {
    ids,
    selectedIds: [ids[1], ids[3], ids[6]],
    origins: { [ids[1]]: "extracted" },
  };
  const offer = unfinishedWorkspace(last, {
    [ids[0]]: "COLLECTED",
    [ids[1]]: "TRANSLATING",
    [ids[2]]: "TRANSLATION_FAILED",
    [ids[3]]: "IN_REVIEW",
    [ids[4]]: "APPROVED",
    [ids[5]]: "PUBLISHED",
    // ids[6]: deleted article (no status)
  });
  assert.deepEqual(offer, {
    ids: [ids[1], ids[2], ids[3]],
    selectedIds: [ids[1], ids[3]],
    origins: {
      [ids[1]]: "extracted",
      [ids[2]]: "database",
      [ids[3]]: "database",
    },
  });
  assert.deepEqual(
    unfinishedWorkspace(last, {
      [ids[0]]: "NEEDS_CONFIRMATION",
      [ids[1]]: "REJECTED",
    }).ids,
    [ids[0], ids[1]],
  );
});

test("period collection replaces the working list with only that period's articles", () => {
  const value = replacedWorkspace([
    { id: id(1), collectionOrigin: "extracted" },
    { id: id(2), collectionOrigin: "database" },
    { id: id(1), collectionOrigin: "extracted" },
  ]);
  assert.deepEqual(value, {
    ids: [id(1), id(2)],
    selectedIds: [id(1), id(2)],
    origins: { [id(1)]: "extracted", [id(2)]: "database" },
  });
  assert.deepEqual(replacedWorkspace([]).ids, []);
});

test("menu entry shows this session's last started selection, and logout clears the session", () => {
  const original = globalThis.sessionStorage;
  const storage = fakeStorage();
  globalThis.sessionStorage = storage;
  try {
    assert.equal(isSessionStarted(), false);
    markSessionStarted();
    assert.equal(isSessionStarted(), true);

    const empty = new URLSearchParams();
    assert.equal(withLastTranslationSelection(empty), empty);
    assert.deepEqual(readTranslationSelection(empty), []);

    saveTranslationSelection([id(1), id(2)]);
    assert.deepEqual(
      readTranslationSelection(withLastTranslationSelection(empty)),
      [id(1), id(2)],
    );
    // 기사를 지정해 열면 그 기사를 그대로 사용한다.
    const explicit = new URLSearchParams({ ids: id(3) });
    assert.equal(withLastTranslationSelection(explicit), explicit);

    storage.setItem("unrelated.key", "keep");
    endSession();
    assert.equal(isSessionStarted(), false);
    assert.deepEqual(
      readTranslationSelection(withLastTranslationSelection(empty)),
      [],
    );
    assert.deepEqual([...storage.data.keys()], ["unrelated.key"]);
  } finally {
    globalThis.sessionStorage = original;
  }
});
