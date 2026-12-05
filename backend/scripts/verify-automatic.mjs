import { loginAdministrator } from './admin-session.mjs';
// Real HTTP + isolated PostgreSQL + in-memory LLM and WordPress providers.
// No paid API requests, real publishing, or changes to development articles.
import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from 'dotenv';
import pg from 'pg';

const root = fileURLToPath(new URL('../', import.meta.url));
config({ path: path.join(root, '.env'), quiet: true });
const originalUrl = process.env.DATABASE_URL;
const url = new URL(originalUrl);
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(url.hostname));
const name = `automatic_verify_${randomUUID().replaceAll('-', '')}`;
assert.match(name, /^automatic_verify_[0-9a-f]{32}$/);
url.pathname = `/${name}`;
const storageRoot = path.join(root, 'work', name);
const admin = new pg.Client({ connectionString: originalUrl });
let app,
  client,
  created = false;
await admin.connect();
const fingerprint = async () =>
  createHash('sha256')
    .update(
      JSON.stringify(
        (
          await admin.query(
            'SELECT to_jsonb(a) AS row FROM "Article" a ORDER BY "id"',
          )
        ).rows,
      ),
    )
    .digest('hex');
const before = await fingerprint();
try {
  await admin.query(`CREATE DATABASE "${name}"`);
  created = true;
  Object.assign(process.env, {
    DATABASE_URL: url.toString(),
    STORAGE_ROOT: storageRoot,
    OPENAI_API_KEY: '',
    PUBLISHING_ENABLED: 'true',
    WP_BASE_URL: 'http://127.0.0.1:18080',
    WP_USERNAME: 'fixture',
    WP_APP_PASSWORD: 'fixture',
    OBSERVE_APP_KEY: '',
    OBSERVE_APP_SECRET: '',
  });
  const migration = spawnSync(
    process.execPath,
    ['node_modules/prisma/build/index.js', 'migrate', 'deploy'],
    { cwd: root, env: process.env, encoding: 'utf8', windowsHide: true },
  );
  assert.equal(migration.status, 0, 'Isolated DB migration failed');
  client = new pg.Client({ connectionString: url.toString() });
  await client.connect();
  const { Test } = await import('@nestjs/testing');
  const { ValidationPipe, BadGatewayException } =
    await import('@nestjs/common');
  const { AppModule } = await import('../dist/app.module.js');
  const { LlmClient } = await import('../dist/translation/llm.client.js');
  const { TranslationSettingsService } =
    await import('../dist/translation/translation-settings.service.js');
  const { WordPressClient, WordPressError } =
    await import('../dist/publication/wordpress.client.js');
  const { AutomaticPublicationService } =
    await import('../dist/publication/automatic-publication.service.js');
  const { PublicationService } =
    await import('../dist/publication/publication.service.js');
  let llmCalls = 0;
  const posts = new Map();
  const draftCalls = new Map();
  let uncertainArticle;
  const llm = {
    assertConfigured() {},
    async translate(items) {
      llmCalls++;
      if (items.some((item) => item.textKo === '번역 실패'))
        throw new BadGatewayException({
          code: 'LLM_FIXTURE_FAILED',
          message: 'Fixture failure',
        });
      return items.map((item) => ({
        id: item.id,
        textEn: `Translated ${item.textKo}`,
        entities: [],
        issues: [
          {
            category: 'meaning',
            source: item.textKo,
            translation: `Translated ${item.textKo}`,
            reason: 'Fixture unresolved review',
          },
        ],
      }));
    },
  };
  const wordpress = {
    baseUrl: 'http://127.0.0.1:18080',
    async getCategoryId() {
      return 7;
    },
    async createDraft(articleId) {
      draftCalls.set(articleId, (draftCalls.get(articleId) ?? 0) + 1);
      if (articleId === uncertainArticle)
        throw new WordPressError(
          'WORDPRESS_CONNECTION_FAILED',
          'Fixture lost response',
          true,
        );
      const post = {
        id: posts.size + 1,
        link: `https://example.invalid/${articleId}`,
        status: 'draft',
      };
      posts.set(post.id, post);
      return post;
    },
    async updatePost(id, fields) {
      const post = { ...posts.get(id), ...fields };
      posts.set(id, post);
      return post;
    },
  };
  const module = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(TranslationSettingsService)
    .useValue({
      resolve: async () => ({
        credentialId: '11111111-1111-4111-8111-111111111111',
        provider: 'openai',
        model: 'fixture-model',
        apiKey: 'fixture-key',
      }),
      forJob: async () => ({
        credentialId: '11111111-1111-4111-8111-111111111111',
        provider: 'openai',
        model: 'fixture-model',
        apiKey: 'fixture-key',
      }),
    })
    .overrideProvider(LlmClient)
    .useValue(llm)
    .overrideProvider(WordPressClient)
    .useValue(wordpress)
    .compile();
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
  app.useBodyParser('json', { limit: '1mb' });
  await app.listen(0, '127.0.0.1');
  const origin = await app.getUrl();
  const automatic = app.get(AutomaticPublicationService);
  const publication = app.get(PublicationService);
  const cookie = await loginAdministrator(origin);
  async function api(route, method = 'GET', body) {
    const response = await fetch(`${origin}/api/${route}`, {
      method,
      headers: {
        Cookie: cookie,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body
        ? {
            body: JSON.stringify(body),
          }
        : {}),
    });
    return { status: response.status, body: await response.json() };
  }
  async function article(title, translated = false) {
    const result = await api('articles', 'POST', {
      sourceUrl: `https://www.sogang.ac.kr/ko/detail/${Math.floor(Math.random() * 100000000)}`,
      category: 'NEWS',
      sourceBoardId: '143',
      publishedAt: '2026-11-20T00:00:00Z',
      contentBlocks: [
        {
          id: 'title',
          type: 'title',
          textKo: title,
          textEn: translated ? 'Saved English' : null,
        },
      ],
      images: [],
    });
    assert.equal(result.status, 201);
    if (translated)
      await client.query(
        'UPDATE "Article" SET "status"=\'NEEDS_CONFIRMATION\', "reviewIssues"=$2::jsonb WHERE "id"=$1',
        [
          result.body.id,
          JSON.stringify([
            {
              id: randomUUID(),
              key: 'text:title',
              reason: 'Unresolved original check',
              resolved: false,
            },
          ]),
        ],
      );
    return result.body.id;
  }
  async function settle(id) {
    for (let index = 0; index < 60; index++) {
      await automatic.tick();
      await publication.tick();
      await automatic.tick();
      const response = await api(`automatic-publications/${id}`);
      assert.equal(response.status, 200);
      if (response.body.completed) return response.body;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error('Automatic batch did not finish');
  }
  assert.equal(
    (
      await api('automatic-publications', 'POST', {
        requestId: randomUUID(),
        articleIds: [],
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await api('automatic-publications', 'POST', {
        requestId: randomUUID(),
        articleIds: null,
      })
    ).status,
    400,
  );
  assert.equal(
    (await api(`automatic-publications/${randomUUID()}`)).status,
    404,
  );
  const fresh = await article('새 기사');
  const failed = await article('번역 실패');
  const cached = await article('기존 번역', true);
  assert.equal((await api(`articles/${cached}/publish`, 'POST')).status, 409);
  const request = {
    requestId: randomUUID(),
    articleIds: [fresh, failed, cached],
  };
  assert.equal(
    (await api('automatic-publications', 'POST', request)).status,
    202,
  );
  assert.equal(
    (await api('automatic-publications', 'POST', request)).status,
    202,
  );
  assert.equal(
    (
      await api('automatic-publications', 'POST', {
        ...request,
        articleIds: [cached],
      })
    ).status,
    409,
  );
  assert.equal(
    (
      await api('automatic-publications', 'POST', {
        requestId: randomUUID(),
        articleIds: [fresh],
      })
    ).status,
    409,
  );
  const finished = await settle(request.requestId);
  assert.deepEqual(
    finished.items.map((item) => item.state),
    ['PUBLISHED', 'FAILED', 'PUBLISHED'],
  );
  assert.equal(llmCalls, 2);
  assert.equal(draftCalls.get(fresh), 1);
  assert.equal(draftCalls.get(cached), 1);
  assert.equal(draftCalls.has(failed), false);
  const saved = (await api(`articles/${fresh}`)).body;
  assert.equal(saved.reviewedAt, null);
  assert.equal(saved.reviewedVersion, null);
  assert.equal(saved.reviewIssues[0].resolved, false);
  assert.equal(
    (await api(`articles/${fresh}/publication`)).body.reviewMode,
    'SKIPPED',
  );
  assert.equal(
    (await api('automatic-publications', 'POST', request)).body.completed,
    true,
  );
  assert.equal(llmCalls, 2);
  uncertainArticle = await article('결과 불명확', true);
  const uncertain = { requestId: randomUUID(), articleIds: [uncertainArticle] };
  assert.equal(
    (await api('automatic-publications', 'POST', uncertain)).status,
    202,
  );
  assert.equal((await settle(uncertain.requestId)).items[0].state, 'UNKNOWN');
  const retryUnknown = {
    requestId: randomUUID(),
    articleIds: [uncertainArticle],
  };
  assert.equal(
    (await api('automatic-publications', 'POST', retryUnknown)).status,
    202,
  );
  assert.equal(
    (await settle(retryUnknown.requestId)).items[0].state,
    'UNKNOWN',
  );
  assert.equal(draftCalls.get(uncertainArticle), 1);
  const resume = { requestId: randomUUID(), articleIds: [fresh] };
  await api('automatic-publications', 'POST', resume);
  await client.query(
    'UPDATE "AutomaticPublicationItem" SET "state"=\'RUNNING\', "owner"=$2, "leaseUntil"=now()-interval \'1 minute\' WHERE "batchId"=$1',
    [resume.requestId, randomUUID()],
  );
  assert.equal((await settle(resume.requestId)).items[0].state, 'PUBLISHED');
  assert.equal(draftCalls.get(fresh), 1);
  console.log(
    JSON.stringify({
      success: true,
      checks: [
        'HTTP request validation and missing jobs',
        'idempotent scheduling and concurrent article exclusion',
        'translation then publication with unresolved checks retained',
        'existing translation reuse and per-article failure isolation',
        'explicit SKIPPED record without forged approval',
        'unknown result recovery without duplicate posts',
        'expired worker recovery using the existing publication',
      ],
    }),
  );
} finally {
  await app?.close();
  await client?.end();
  if (created) await admin.query(`DROP DATABASE "${name}" WITH (FORCE)`);
  assert.equal(await fingerprint(), before, 'Development articles changed');
  await admin.end();
  const checked = path.relative(path.join(root, 'work'), storageRoot);
  assert.ok(checked && !checked.startsWith('..') && !path.isAbsolute(checked));
  await fs.rm(storageRoot, { recursive: true, force: true });
}
