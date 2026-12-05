import test from "node:test";
import assert from "node:assert/strict";
import { request } from "../src/api/request.ts";
import { ApiError, isServerUnavailable } from "../src/utils/apiError.ts";
import { getErrorGuide } from "../src/utils/errorGuides.ts";
import {
  authRetryDelay,
  classifyAuthFailure,
  serverWaitLimit,
} from "../src/auth/authFailure.ts";

async function failure(response) {
  const original = globalThis.fetch;
  globalThis.fetch = async () => response;
  try {
    await request("/api/auth/me");
  } catch (error) {
    return error;
  } finally {
    globalThis.fetch = original;
  }
  assert.fail("request should reject");
}

test("an empty gateway response while the backend starts is reported as an unavailable server", async () => {
  for (const status of [502, 503, 504]) {
    const error = await failure(new Response(null, { status }));
    assert.ok(error instanceof ApiError);
    assert.equal(error.code, "SERVER_UNAVAILABLE");
    assert.equal(error.status, status);
    assert.match(error.message, /서버에 연결할 수 없습니다/);
  }
  const html = await failure(
    new Response("<html>Bad Gateway</html>", { status: 502 }),
  );
  assert.equal(html.code, "SERVER_UNAVAILABLE");
});

test("backend JSON errors keep their own codes and other empty failures stay generic", async () => {
  const database = await failure(
    Response.json(
      { code: "DATABASE_UNAVAILABLE", message: "DB 연결 실패" },
      { status: 503 },
    ),
  );
  assert.equal(database.code, "DATABASE_UNAVAILABLE");
  assert.equal(database.message, "DB 연결 실패");
  const internal = await failure(new Response(null, { status: 500 }));
  assert.equal(internal.code, "HTTP_ERROR");
});

test("unavailable servers share the network failure recovery guide in every context", () => {
  for (const context of [
    "collection",
    "history",
    "translation",
    "review",
    "publication",
  ])
    assert.deepEqual(
      getErrorGuide("SERVER_UNAVAILABLE", context),
      getErrorGuide("NETWORK_ERROR", context),
    );
  assert.equal(isServerUnavailable(new ApiError("SERVER_UNAVAILABLE", "")), true);
  assert.equal(isServerUnavailable(new ApiError("NETWORK_ERROR", "")), true);
  assert.equal(isServerUnavailable(new ApiError("HTTP_ERROR", "", 500)), false);
});

test("the login check waits for a starting server, keeps a signed-in screen and follows real expiry", () => {
  const starting = new ApiError("SERVER_UNAVAILABLE", "", 502);
  const expired = new ApiError("AUTH_REQUIRED", "", 401);
  const database = new ApiError("DATABASE_UNAVAILABLE", "", 503);
  assert.equal(classifyAuthFailure(starting, false, 0), "wait");
  assert.equal(
    classifyAuthFailure(starting, false, serverWaitLimit - 1),
    "wait",
  );
  assert.equal(classifyAuthFailure(starting, false, serverWaitLimit), "error");
  assert.equal(classifyAuthFailure(database, false, 0), "error");
  assert.equal(classifyAuthFailure(starting, true, 0), "keep");
  assert.equal(classifyAuthFailure(database, true, 0), "keep");
  assert.equal(classifyAuthFailure(expired, true, 0), "signed-out");
  assert.equal(classifyAuthFailure(expired, false, 0), "signed-out");
  assert.deepEqual(
    [0, 1, 2, 3, 4, 10].map(authRetryDelay),
    [1000, 2000, 3000, 4000, 5000, 5000],
  );
});
