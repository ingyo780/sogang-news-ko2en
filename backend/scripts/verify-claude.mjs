import { loginAdministrator } from './admin-session.mjs';
// Real app HTTP + isolated PostgreSQL + local Anthropic-shaped HTTP server.
// No real API keys, outbound provider requests, or WordPress publication.
import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from 'dotenv';
import pg from 'pg';

const root = fileURLToPath(new URL('../', import.meta.url));
config({ path: path.join(root, '.env'), quiet: true });
const originalUrl = process.env.DATABASE_URL;
const databaseUrl = new URL(originalUrl);
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(databaseUrl.hostname));
const name = `claude_verify_${randomUUID().replaceAll('-', '')}`;
assert.match(name, /^claude_verify_[0-9a-f]{32}$/);
databaseUrl.pathname = `/${name}`;
const storageRoot = path.join(root, 'work', name);
const fixtureKey = 'fixture-anthropic-private-key';
const models = ['claude-sonnet-5-5', 'claude-opus-5-5', 'claude-haiku-5-5'];
const texts = {
  title: [
    '서강대학교, 국제 학생 교류 행사 개최',
    'Sogang University Holds an International Student Exchange Event',
  ],
  subtitle: ['국제 학생 30명 참여', '30 International Students Take Part'],
  body: [
    '서강대학교는 국제 학생 30명을 초청했다.\n학생들은 캠퍼스를 둘러봤다.',
    'Sogang University invited 30 international students.\nThe students toured the campus.',
  ],
  person: ['담당자는 김서강 교수다.', 'Professor Kim Seo-gang is in charge.'],
  'image:photo': [
    '국제 학생들이 교류 행사에 참여하고 있다.',
    'International students take part in the exchange event.',
  ],
};
const wireIds = new Map(
  Object.keys(texts).map((id, index) => [
    `${id.startsWith('image:') ? 'image:' : 'i'}${index + 1}`,
    id,
  ]),
);
const entity = (key, kind, source, translation) => ({
  entityKey: key,
  kind,
  source,
  translation,
  occurrence: 0,
  role: 'name',
  reason: '',
});
const nativeFetch = globalThis.fetch;
let app,
  client,
  mock,
  created = false,
  mode = 'success',
  modeCalls = 0,
  catalogFailure = false;
let providerRequests = 0,
  messageRequests = 0,
  externalRequests = 0;
let simulatedTimeout;
const contractFailures = [];
const report = {
  mock: true,
  paidApiRequests: 0,
  success: false,
  checks: [],
  translations: [],
  errors: [],
};
const admin = new pg.Client({ connectionString: originalUrl });
await admin.connect();
const fingerprint = async () => {
  const result = await Promise.all(
    ['Article', 'ArticleImage'].map((table) =>
      admin.query(`SELECT to_jsonb(a) AS row FROM "${table}" a ORDER BY "id"`),
    ),
  );
  return createHash('sha256')
    .update(JSON.stringify(result.map((r) => r.rows)))
    .digest('hex');
};
const before = await fingerprint();
try {
  await admin.query(`CREATE DATABASE "${name}"`);
  created = true;
  Object.assign(process.env, {
    NODE_ENV: 'test',
    DATABASE_URL: databaseUrl.toString(),
    STORAGE_ROOT: storageRoot,
    OPENAI_API_KEY: '',
    GEMINI_API_KEY: '',
    GOOGLE_API_KEY: '',
    ANTHROPIC_API_KEY: '',
    CLAUDE_API_KEY: '',
    PUBLISHING_ENABLED: 'false',
    OBSERVE_APP_KEY: '',
    OBSERVE_APP_SECRET: '',
  });
  const migration = spawnSync(
    process.execPath,
    ['node_modules/prisma/build/index.js', 'migrate', 'deploy'],
    { cwd: root, env: process.env, encoding: 'utf8', windowsHide: true },
  );
  assert.equal(migration.status, 0, 'Isolated database migration failed');
  client = new pg.Client({ connectionString: databaseUrl.toString() });
  await client.connect();
  mock = createServer(async (request, response) => {
    const send = (status, body) => {
      response.writeHead(status, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify(body));
    };
    try {
      // Anthropic API keys are sent in x-api-key, never as a Bearer token.
      assert.equal(request.headers['x-api-key'], fixtureKey);
      assert.equal(request.headers.authorization, undefined);
      assert.equal(request.headers['anthropic-version'], '2026-10-21');
      const url = new URL(request.url, 'http://fixture.invalid');
      if (url.pathname === '/v1/models') {
        assert.equal(request.method, 'GET');
        if (catalogFailure)
          return send(401, {
            error: {
              type: 'authentication_error',
              message: `${fixtureKey}: private-upstream-detail`,
            },
          });
        if (url.searchParams.has('after_id')) {
          assert.equal(url.searchParams.get('after_id'), 'fixture-last');
          return send(200, {
            data: models
              .slice(1)
              .map((id) => ({ id, type: 'model', display_name: id })),
            has_more: false,
          });
        }
        return send(200, {
          data: [{ id: 'unsupported-model' }, { id: models[0] }],
          has_more: true,
          last_id: 'fixture-last',
        });
      }
      assert.equal(url.pathname, '/v1/messages');
      assert.equal(request.method, 'POST');
      assert.equal(request.headers['content-type'], 'application/json');
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      assert.ok(models.includes(body.model));
      assert.ok(Number.isInteger(body.max_tokens) && body.max_tokens > 0);
      assert.equal(typeof body.system, 'string');
      assert.equal(body.messages[0].role, 'user');
      assert.equal(body.output_config.format.type, 'json_schema');
      assert.equal(
        body.output_config.format.schema.additionalProperties,
        false,
      );
      assert.ok(
        !JSON.stringify(body.output_config.format.schema).includes('"minimum"'),
      );
      const payload = JSON.parse(body.messages[0].content);
      const expectedSize =
        mode === 'truncated' && modeCalls === 1
          ? Math.ceil(wireIds.size / 2)
          : wireIds.size;
      assert.equal(payload.items.length, expectedSize);
      for (const item of payload.items)
        assert.equal(item.textKo, texts[wireIds.get(item.id)]?.[0]);
      modeCalls++;
      messageRequests++;
      if (mode === 'timeout') {
        // Abort only after the mock has received the request, so a busy machine
        // cannot turn this into a connection-failure test by missing a 50ms timer.
        setTimeout(
          () =>
            simulatedTimeout.abort(
              new DOMException('Simulated deadline', 'TimeoutError'),
            ),
          5,
        );
        return;
      }
      if (mode.startsWith('http:')) {
        const [, status, type] = mode.split(':');
        return send(Number(status), {
          type: 'error',
          error: {
            type: type.includes('spend_limit') ? 'rate_limit_error' : type,
            ...(type.includes('spend_limit')
              ? { details: { error_code: type } }
              : {}),
            message: `${fixtureKey}: private-upstream-detail`,
          },
        });
      }
      const items = payload.items.map((item) => {
        const originalId = wireIds.get(item.id);
        return {
          id: item.id,
          textEn: texts[originalId][1],
          issues: [],
          entities: ['title', 'body'].includes(originalId)
            ? [
                entity(
                  'sogang',
                  'organization',
                  '서강대학교',
                  'Sogang University',
                ),
              ]
            : originalId === 'person'
              ? [entity('kim', 'person', '김서강', 'Kim Seo-gang')]
              : [],
        };
      });
      if (
        mode === 'overlap-always' ||
        (mode === 'overlap-once' && modeCalls === 1)
      )
        items[0].entities.push({ ...items[0].entities[0] });
      if (mode === 'overlap-once' && modeCalls === 2)
        assert.equal(payload.responseCorrection.reason, 'ENTITY_SPAN_OVERLAP');
      if (mode === 'source-mismatch')
        items[0].entities[0].source = '원문에 없는 명칭';
      if (mode === 'unknown-id') items[0].id = 'unknown-item';
      if (mode === 'missing-item') items.pop();
      if (mode === 'empty-envelope') return send(200, null);
      const output = JSON.stringify({ items });
      return send(200, {
        id: 'msg_fixture',
        type: 'message',
        role: 'assistant',
        model: body.model,
        stop_reason:
          mode === 'truncated'
            ? 'max_tokens'
            : mode === 'refusal'
              ? 'refusal'
              : 'end_turn',
        content: [
          {
            type: 'thinking',
            thinking: 'Do not include this block in the translation.',
          },
          {
            type: 'text',
            text:
              mode === 'invalid-json' ? '{invalid-json' : output.slice(0, 20),
          },
          ...(mode === 'invalid-json'
            ? []
            : [{ type: 'text', text: output.slice(20) }]),
        ],
        usage: { input_tokens: 100, output_tokens: 200 },
      });
    } catch {
      contractFailures.push('Anthropic request contract mismatch');
      send(400, {
        error: {
          type: 'invalid_request_error',
          message: 'Fixture request contract mismatch',
        },
      });
    }
  });
  await new Promise((resolve) => mock.listen(0, '127.0.0.1', resolve));
  const mockOrigin = `http://127.0.0.1:${mock.address().port}`;
  globalThis.fetch = async (input, options) => {
    const url = new URL(
      typeof input === 'string' || input instanceof URL ? input : input.url,
    );
    if (url.origin === 'https://api.anthropic.com') {
      providerRequests++;
      assert.ok(['/v1/models', '/v1/messages'].includes(url.pathname));
      assert.ok(!url.toString().includes(fixtureKey));
      if (mode === 'disconnect' && url.pathname === '/v1/messages')
        throw new TypeError('private-upstream-detail');
      let localOptions = options;
      if (mode === 'timeout' && url.pathname === '/v1/messages') {
        simulatedTimeout = new AbortController();
        localOptions = {
          ...options,
          signal: AbortSignal.any([options.signal, simulatedTimeout.signal]),
        };
      }
      return nativeFetch(
        `${mockOrigin}${url.pathname}${url.search}`,
        localOptions,
      );
    }
    if (url.hostname !== '127.0.0.1') {
      externalRequests++;
      throw new Error('External network is disabled for Claude verification');
    }
    return nativeFetch(input, options);
  };
  const { Test } = await import('@nestjs/testing');
  const { ValidationPipe } = await import('@nestjs/common');
  const { AppModule } = await import('../dist/app.module.js');
  const module = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();
  app = module.createNestApplication();
  app.useLogger(false);
  app.setGlobalPrefix('api');
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      forbidUnknownValues: true,
    }),
  );
  await app.listen(0, '127.0.0.1');
  const origin = await app.getUrl();
  function browser() {
    const session = loginAdministrator(origin);
    let cookie = '';
    return async (route, method = 'GET', body) => {
      cookie ||= await session;
      const response = await fetch(`${origin}/api/${route}`, {
        method,
        headers: {
          'Content-Type': 'application/json',
          ...(cookie ? { Cookie: cookie } : {}),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(10000),
      });
      const setCookie = response.headers.get('set-cookie');
      if (setCookie) cookie = setCookie.split(';')[0];
      const value = await response.json();
      assert.ok(
        !JSON.stringify(value).includes(fixtureKey),
        'Fixture credential leaked to the browser',
      );
      assert.ok(
        !JSON.stringify(value).includes('private-upstream-detail'),
        'Upstream detail leaked to the browser',
      );
      return { status: response.status, body: value };
    };
  }
  const api = browser();
  const connection = await api('translation/credentials', 'POST', {
    provider: 'claude',
    apiKey: fixtureKey,
  });
  assert.equal(connection.status, 200);
  const configured = connection.body.providers.find(
    (provider) => provider.id === 'claude',
  );
  assert.deepEqual(
    configured.models.map((m) => m.id),
    models,
  );
  const encrypted = (
    await client.query('SELECT "encryptedKey" FROM "TranslationCredential"')
  ).rows;
  assert.equal(encrypted.length, 1);
  assert.ok(!encrypted[0].encryptedKey.includes(fixtureKey));
  const other = browser();
  assert.equal(
    (
      await other('translation/config', 'PATCH', {
        credentialId: configured.credentialId,
        model: models[0],
      })
    ).status,
    200,
  );
  report.checks.push(
    'native Claude auth/version headers and paginated model catalog',
    'encrypted credential and account settings shared across devices',
  );
  let counter = 1;
  async function article() {
    const id = randomUUID();
    const blocks = Object.entries(texts)
      .filter(([key]) => !key.startsWith('image:'))
      .map(([key, [textKo]]) => ({
        id: key,
        type: key === 'title' || key === 'subtitle' ? key : 'paragraph',
        textKo,
        textEn: null,
        ...(key === 'body' ? { href: 'https://www.sogang.ac.kr/' } : {}),
      }));
    blocks.push(
      { type: 'image', imageId: 'photo' },
      { type: 'image', imageId: 'no-caption' },
    );
    await client.query(
      'INSERT INTO "Article" (id, "sourceUrl", category, "contentBlocks", "publishedAt", "updatedAt") VALUES ($1,$2,\'NEWS\',$3,\'2026-11-01T00:00:00Z\',now())',
      [
        id,
        `https://www.sogang.ac.kr/ko/detail/900000${counter++}`,
        JSON.stringify(blocks),
      ],
    );
    for (const imageId of ['photo', 'no-caption'])
      await client.query(
        'INSERT INTO "ArticleImage" (id,"articleId","sourceUrl",url,"captionKo",position) VALUES ($1,$2,$3,$4,$5,$6)',
        [
          imageId,
          id,
          `https://example.invalid/${imageId}.png`,
          `/uploads/fixture/${imageId}.png`,
          imageId === 'photo' ? texts['image:photo'][0] : null,
          imageId === 'photo' ? 0 : 1,
        ],
      );
    return (await api(`articles/${id}`)).body;
  }
  const selection = (model) => ({
    translationCredentialId: configured.credentialId,
    translationModel: model,
  });
  async function translate(source, model = models[0]) {
    return api(`articles/${source.id}/translate`, 'POST', {
      ...selection(model),
      expectedUpdatedAt: source.updatedAt,
    });
  }
  async function verifySaved(source, reply, model) {
    assert.equal(reply.status, 200, reply.body.code);
    const saved = (await api(`articles/${source.id}`)).body;
    assert.deepEqual(saved, reply.body);
    assert.equal(saved.translationProvider, 'claude');
    assert.equal(saved.translationModel, model);
    assert.ok(saved.translatedAt);
    assert.ok(['IN_REVIEW', 'NEEDS_CONFIRMATION'].includes(saved.status));
    for (const block of saved.contentBlocks)
      if (block.type !== 'image')
        assert.equal(block.textEn, texts[block.id][1]);
    assert.equal(
      saved.images.find((image) => image.id === 'photo').captionEn,
      texts['image:photo'][1],
    );
    assert.equal(
      saved.images.find((image) => image.id === 'no-caption').captionEn,
      null,
    );
    assert.deepEqual(
      saved.contentBlocks.map(({ textEn, ...block }) => block),
      source.contentBlocks.map(({ textEn, ...block }) => block),
    );
    assert.deepEqual(
      saved.images.map(({ captionEn, ...image }) => image),
      source.images.map(({ captionEn, ...image }) => image),
    );
    assert.equal(saved.sourceUrl, source.sourceUrl);
    assert.equal(saved.publishedAt, source.publishedAt);
    assert.equal(saved.publishedUrl, null);
    assert.ok(
      saved.reviewEntities.some((entity) => entity.source === '서강대학교'),
    );
    return saved;
  }
  let baseline;
  for (const model of models) {
    assert.equal(
      (
        await api('translation/config', 'PATCH', {
          credentialId: configured.credentialId,
          model,
        })
      ).status,
      200,
    );
    const source = await article();
    baseline = await verifySaved(source, await translate(source, model), model);
    report.translations.push({
      model,
      success: true,
      textBlocks: 4,
      captions: 1,
    });
  }
  report.checks.push(
    'Sonnet/Opus/Haiku selection, title/subtitle/body/caption persistence',
    'text-block aggregation, thinking-block exclusion, schema adaptation',
    'source order, links, images, publication date and line breaks preserved',
  );
  mode = 'overlap-once';
  modeCalls = 0;
  const repaired = await verifySaved(
    baseline,
    await translate(baseline),
    models[0],
  );
  assert.equal(modeCalls, 2);
  baseline = repaired;
  report.checks.push(
    'entity overlap corrected once and revalidated before saving',
  );
  for (const [scenario, expectedCode, attempts, reason] of [
    [
      'overlap-always',
      'TRANSLATION_INVALID_RESPONSE',
      2,
      'ENTITY_SPAN_OVERLAP',
    ],
    [
      'source-mismatch',
      'TRANSLATION_INVALID_RESPONSE',
      2,
      'ENTITY_SOURCE_MISMATCH',
    ],
    ['unknown-id', 'TRANSLATION_INVALID_RESPONSE', 2, 'UNKNOWN_ITEM_ID'],
    ['invalid-json', 'TRANSLATION_INVALID_RESPONSE', 2, 'INVALID_JSON'],
    ['missing-item', 'TRANSLATION_INCOMPLETE', 2],
    ['truncated', 'TRANSLATION_INCOMPLETE', 2],
    ['refusal', 'TRANSLATION_INCOMPLETE', 1],
    ['empty-envelope', 'TRANSLATION_INCOMPLETE', 1],
    ['http:401:authentication_error', 'TRANSLATION_INVALID_KEY', 1],
    ['http:403:permission_error', 'TRANSLATION_PERMISSION_DENIED', 1],
    ['http:404:not_found_error', 'TRANSLATION_MODEL_UNAVAILABLE', 1],
    ['http:429:rate_limit_error', 'TRANSLATION_RATE_LIMITED', 1],
    ['http:429:contract_spend_limit_reached', 'TRANSLATION_QUOTA_EXCEEDED', 1],
    ['http:429:enforced_spend_limit_reached', 'TRANSLATION_QUOTA_EXCEEDED', 1],
    ['http:529:overloaded_error', 'TRANSLATION_SERVICE_UNAVAILABLE', 1],
    ['http:503:api_error', 'TRANSLATION_SERVICE_UNAVAILABLE', 1],
    ['http:500:timeout_error', 'TRANSLATION_TIMEOUT', 1],
    ['http:504:timeout_error', 'TRANSLATION_TIMEOUT', 1],
    ['timeout', 'TRANSLATION_TIMEOUT', 1],
    ['disconnect', 'TRANSLATION_API_FAILED', 0],
  ]) {
    mode = scenario;
    modeCalls = 0;
    const beforeAttempts = providerRequests;
    const source = (await api(`articles/${baseline.id}`)).body;
    const reply = await translate(source);
    assert.equal(reply.status, 502, `${scenario}: unexpected HTTP status`);
    assert.equal(reply.body.code, expectedCode, scenario);
    if (reason) assert.equal(reply.body.validationReason, reason, scenario);
    assert.equal(modeCalls, attempts, `${scenario}: unexpected retry count`);
    assert.equal(
      providerRequests - beforeAttempts,
      scenario === 'disconnect' ? 1 : attempts,
      `${scenario}: unexpected provider attempts`,
    );
    const saved = (await api(`articles/${baseline.id}`)).body;
    assert.equal(saved.status, 'TRANSLATION_FAILED');
    assert.deepEqual(
      saved.contentBlocks,
      source.contentBlocks,
      `${scenario}: previous text changed`,
    );
    assert.deepEqual(
      saved.images,
      source.images,
      `${scenario}: previous captions changed`,
    );
    report.errors.push({
      scenario,
      code: expectedCode,
      attempts: providerRequests - beforeAttempts,
      receivedByMockServer: modeCalls,
      preservedPreviousTranslation: true,
    });
  }
  mode = 'success';
  catalogFailure = true;
  const rejected = browser();
  const failedConnection = await rejected('translation/credentials', 'POST', {
    provider: 'claude',
    apiKey: fixtureKey,
  });
  assert.equal(failedConnection.body.code, 'TRANSLATION_INVALID_KEY');
  assert.equal(
    (await rejected('translation/config')).body.credentialId,
    configured.credentialId,
  );
  catalogFailure = false;
  await api('translation/credentials/claude', 'DELETE');
  const retained = (await api(`articles/${baseline.id}`)).body;
  assert.equal(retained.translationProvider, 'claude');
  assert.equal(retained.translationModel, models[0]);
  assert.equal(
    (await translate(retained)).body.code,
    'TRANSLATION_CREDENTIAL_EXPIRED',
  );
  assert.deepEqual(contractFailures, []);
  assert.equal(externalRequests, 0);
  report.checks.push(
    'malformed, incomplete and refused responses never overwrite prior translations',
    'auth/permission/model/rate/budget/overload/timeout/connection errors classified',
    'failed key connection and disconnect preserve account settings and saved translations',
    'no external API requests or WordPress publication',
  );
  report.success = true;
} finally {
  await app?.close();
  globalThis.fetch = nativeFetch;
  if (mock) {
    mock.closeAllConnections();
    await new Promise((resolve) => mock.close(resolve));
  }
  await client?.end();
  if (created) await admin.query(`DROP DATABASE "${name}" WITH (FORCE)`);
  const unchanged = (await fingerprint()) === before;
  report.checks.push(
    unchanged
      ? 'development articles and images unchanged'
      : 'DEVELOPMENT DATA CHANGED',
  );
  await admin.end();
  const relative = path.relative(path.join(root, 'work'), storageRoot);
  assert.ok(
    relative && !relative.startsWith('..') && !path.isAbsolute(relative),
  );
  await fs.rm(storageRoot, { recursive: true, force: true });
  Object.assign(report, {
    providerRequests,
    messageRequests,
    externalRequests,
    contractFailures,
    checkedAt: new Date().toISOString(),
  });
  await fs.mkdir(path.join(root, 'work'), { recursive: true });
  await fs.writeFile(
    path.join(root, 'work', 'claude-verification.json'),
    JSON.stringify(report, null, 2),
  );
  assert.ok(unchanged, 'Development articles or images changed');
}
console.log(JSON.stringify(report));
