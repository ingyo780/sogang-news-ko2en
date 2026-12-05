import test from "node:test";
import assert from "node:assert/strict";
import { login, getCurrentUser } from "../src/api/auth.ts";
import { invalidateAuthenticationRequests } from "../src/api/request.ts";

test("login sends credentials in a same-origin POST body and returns only the public account", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    assert.equal(url, "/api/auth/login");
    assert.equal(options.credentials, "same-origin");
    assert.equal(options.method, "POST");
    assert.deepEqual(JSON.parse(options.body), {
      username: "fixture_admin",
      password: "fixture-password",
    });
    return Response.json({
      user: { id: "fixture-id", username: "fixture_admin" },
    });
  };
  try {
    assert.deepEqual(await login("fixture_admin", "fixture-password"), {
      user: { id: "fixture-id", username: "fixture_admin" },
    });
  } finally {
    globalThis.fetch = original;
  }
});

test("a delayed rejection from an old session does not invalidate a newer login", async () => {
  const originalFetch = globalThis.fetch;
  const originalWindow = globalThis.window;
  const events = new EventTarget();
  globalThis.window = events;
  let expired = 0;
  events.addEventListener("sogang:auth-required", () => expired++);
  let finish;
  globalThis.fetch = () =>
    new Promise((resolve) => {
      finish = resolve;
    });
  try {
    const pending = getCurrentUser();
    const rejection = assert.rejects(
      pending,
      (error) => error.code === "AUTH_REQUIRED",
    );
    invalidateAuthenticationRequests();
    finish(
      Response.json(
        { code: "AUTH_REQUIRED", message: "old session expired" },
        { status: 401 },
      ),
    );
    await rejection;
    assert.equal(expired, 0);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalWindow === undefined) delete globalThis.window;
    else globalThis.window = originalWindow;
  }
});

test("an expired server session clears client authentication; a wrong password preserves login form state", async () => {
  const originalFetch = globalThis.fetch;
  const originalWindow = globalThis.window;
  const events = new EventTarget();
  globalThis.window = events;
  let expired = 0;
  events.addEventListener("sogang:auth-required", () => expired++);
  try {
    globalThis.fetch = async () =>
      Response.json(
        { code: "AUTH_INVALID_CREDENTIALS", message: "잘못된 비밀번호" },
        { status: 401 },
      );
    await assert.rejects(
      login("fixture", "wrong"),
      (error) => error.code === "AUTH_INVALID_CREDENTIALS",
    );
    assert.equal(expired, 0);
    globalThis.fetch = async () =>
      Response.json(
        { code: "AUTH_REQUIRED", message: "다시 로그인" },
        { status: 401 },
      );
    await assert.rejects(
      getCurrentUser(),
      (error) => error.code === "AUTH_REQUIRED",
    );
    assert.equal(expired, 1);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalWindow === undefined) delete globalThis.window;
    else globalThis.window = originalWindow;
  }
});
