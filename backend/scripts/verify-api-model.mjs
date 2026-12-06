import { loginAdministrator } from './admin-session.mjs';
// Isolated PostgreSQL + real HTTP. --live makes exactly one paid translation
// request each to OpenAI and Gemini, using backend/.env. No WordPress publishing.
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
const live = process.argv.includes('--live');
const liveKeys = {
  openai: process.env.OPENAI_API_KEY,
  gemini: process.env.GEMINI_API_KEY ?? process.env.GOOGLE_API_KEY,
};
const originalUrl = process.env.DATABASE_URL;
const url = new URL(originalUrl);
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(url.hostname));
const name = `api_model_verify_${randomUUID().replaceAll('-', '')}`;
assert.match(name, /^api_model_verify_[0-9a-f]{32}$/);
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
const report = { live, checks: [], translations: [] };
try {
  await admin.query(`CREATE DATABASE "${name}"`);
  created = true;
  Object.assign(process.env, {
    NODE_ENV: 'test',
    DATABASE_URL: url.toString(),
    STORAGE_ROOT: storageRoot,
    OPENAI_API_KEY: '',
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
  client = new pg.Client({ connectionString: url.toString() });
  await client.connect();
  const { Test } = await import('@nestjs/testing');
  const { ValidationPipe, ServiceUnavailableException } =
    await import('@nestjs/common');
  const { AppModule } = await import('../dist/app.module.js');
  const { TranslationProviders } =
    await import('../dist/translation/translation-provider.js');
  const { PublicationService } =
    await import('../dist/publication/publication.service.js');
  const { AutomaticPublicationService } =
    await import('../dist/publication/automatic-publication.service.js');
  const realProviders = new TranslationProviders();
  let credentialFailure = false;
  const calls = [];
  const providers = {
    async listModels(provider, key) {
      if (live && provider !== 'claude' && key === liveKeys[provider])
        return realProviders.listModels(provider, key);
      return [
        {
          id:
            provider === 'openai'
              ? 'gpt-6.2-sol'
              : provider === 'gemini'
                ? 'gemini-4-hydrogen'
                : 'claude-sonnet-5-5',
          label: 'Fixture model',
        },
      ];
    },
    async request(context, instructions, input, schema) {
      calls.push({ provider: context.provider, model: context.model });
      if (credentialFailure)
        throw new ServiceUnavailableException({
          code: 'TRANSLATION_INVALID_KEY',
          message: 'Fixture revoked key',
        });
      if (live && context.apiKey === liveKeys[context.provider])
        return realProviders.request(context, instructions, input, schema);
      return JSON.stringify({
        items: JSON.parse(input).items.map((item) => ({
          id: item.id,
          textEn: `Translated ${item.textKo}`,
          issues: [],
          entities: [],
        })),
      });
    },
  };
  const publication = {
    assertEnabled() {},
    start: async () => ({ state: 'QUEUED' }),
  };
  async function start() {
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(TranslationProviders)
      .useValue(providers)
      .overrideProvider(PublicationService)
      .useValue(publication)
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
    await app.listen(0, '127.0.0.1');
    return app.getUrl();
  }
  let origin = await start();
  function browser() {
    const session = loginAdministrator(origin);
    let cookie = '';
    return async (route, method = 'GET', body, headers = {}) => {
      cookie ||= await session;
      const response = await fetch(`${origin}/api/${route}`, {
        method,
        headers: {
          'Content-Type': 'application/json',
          ...(cookie ? { Cookie: cookie } : {}),
          ...headers,
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      const setCookie = response.headers.get('set-cookie');
      if (setCookie) {
        assert.match(setCookie, /HttpOnly/i);
        assert.match(setCookie, /SameSite=Strict/i);
        cookie = setCookie.split(';')[0];
      }
      return {
        status: response.status,
        body: await response.json(),
        headers: response.headers,
      };
    };
  }
  const a = browser(),
    b = browser();
  const configured = () => a('translation/config');
  const connect = async (api, provider, key = 'fixture-private-api-key') => {
    const reply = await api('translation/credentials', 'POST', {
      provider,
      apiKey: key,
    });
    assert.equal(
      reply.status,
      200,
      `${provider} connection failed: ${reply.body.code}`,
    );
    assert.ok(!JSON.stringify(reply.body).includes(key));
    const connection = reply.body.providers.find(
      (item) => item.id === provider,
    );
    assert.ok(connection.models.length);
    const preferred =
      provider === 'openai'
        ? 'gpt-6.2-sol'
        : provider === 'gemini'
          ? 'gemini-4-hydrogen'
          : 'claude-sonnet-5-5';
    const model =
      connection.models.find((item) => item.id === preferred)?.id ??
      connection.models[0].id;
    const applied = await api('translation/config', 'PATCH', {
      credentialId: connection.credentialId,
      model,
    });
    assert.equal(applied.status, 200);
    return applied.body;
  };
  const selection = (config) => ({
    translationCredentialId: config.credentialId,
    translationModel: config.model,
  });
  async function article() {
    const id = randomUUID();
    const blocks = [
      {
        id: 'title',
        type: 'title',
        textKo: '서강대학교, 국제 학생 교류 행사 개최',
        textEn: null,
      },
      {
        id: 'body',
        type: 'paragraph',
        textKo:
          '서강대학교는 12월 1일 국제 학생 30명을 위한 교류 행사를 개최했다. 참가자들은 캠퍼스를 둘러보고 한국 문화를 체험했다.',
        textEn: null,
      },
      { type: 'image', imageId: 'photo' },
    ];
    await client.query(
      'INSERT INTO "Article" (id, "sourceUrl", category, "contentBlocks", "publishedAt", "updatedAt") VALUES ($1,$2,\'NEWS\',$3,now()-interval \'1 day\',now())',
      [
        id,
        `https://www.sogang.ac.kr/ko/detail/${Date.now()}${Math.floor(Math.random() * 1000)}`,
        JSON.stringify(blocks),
      ],
    );
    await client.query(
      'INSERT INTO "ArticleImage" (id,"articleId","sourceUrl",url,"captionKo",position) VALUES (\'photo\',$1,\'https://example.invalid/photo.png\',\'/uploads/fixture.png\',\'국제 학생들이 교류 행사에 참여하고 있다.\',0)',
      [id],
    );
    return id;
  }
  assert.equal((await configured()).body.configured, false);
  assert.equal(
    (
      await a('translation/credentials', 'POST', {
        provider: 'invalid',
        apiKey: 'fixture-private-api-key',
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await a('translation/credentials', 'POST', {
        provider: 'openai',
        apiKey: null,
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await a(
        'translation/credentials',
        'POST',
        { provider: 'openai', apiKey: 'fixture-private-api-key' },
        { Origin: 'https://evil.invalid' },
      )
    ).status,
    403,
  );
  const untouched = await article();
  assert.equal(
    (await a(`articles/${untouched}/translate`, 'POST', {})).status,
    503,
  );
  assert.equal(
    (
      await client.query('SELECT status FROM "Article" WHERE id=$1', [
        untouched,
      ])
    ).rows[0].status,
    'COLLECTED',
  );
  report.checks.push(
    'HTTP validation, cross-origin rejection, missing-session rejection before changing article state',
  );
  const openai = await connect(a, 'openai');
  const gemini = await connect(a, 'gemini');
  const claude = await connect(a, 'claude');
  assert.equal(
    (await b('translation/config')).body.credentialId,
    claude.credentialId,
  );
  assert.equal(
    (
      await b('translation/config', 'PATCH', {
        credentialId: openai.credentialId,
        model: openai.model,
      })
    ).status,
    200,
  );
  assert.equal((await configured()).body.provider, 'openai');
  assert.equal(
    (
      await b('translation/config', 'PATCH', {
        credentialId: claude.credentialId,
        model: claude.model,
      })
    ).status,
    200,
  );
  assert.equal(
    (
      await fetch(`${origin}/api/articles/${untouched}/translate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(selection(openai)),
      })
    ).status,
    401,
  );
  assert.equal(
    (
      await a('translation/config', 'PATCH', {
        credentialId: openai.credentialId,
        model: 'unsupported-model',
      })
    ).status,
    400,
  );
  const stored = (
    await client.query('SELECT "encryptedKey" FROM "TranslationCredential"')
  ).rows;
  assert.equal(stored.length, 3);
  assert.ok(
    stored.every(
      (row) =>
        row.encryptedKey &&
        !row.encryptedKey.includes('fixture-private-api-key'),
    ),
  );
  await app.close();
  origin = await start();
  assert.equal((await configured()).body.provider, 'claude');
  report.checks.push(
    'provider-specific encrypted credentials, account settings shared across devices, unsupported-model rejection, restart recovery',
  );
  const translated = await a(
    `articles/${untouched}/translate`,
    'POST',
    selection(openai),
  );
  assert.equal(translated.status, 200);
  assert.equal(translated.body.translationProvider, 'openai');
  assert.equal(translated.body.translationModel, openai.model);
  assert.ok(translated.body.images[0].captionEn);
  assert.ok(translated.body.translatedAt);
  await a('translation/credentials/openai', 'DELETE');
  assert.equal(
    (await a(`articles/${untouched}`)).body.translationModel,
    openai.model,
  );
  assert.equal(
    (await a(`articles/${untouched}/translate`, 'POST', selection(openai))).body
      .code,
    'TRANSLATION_CREDENTIAL_EXPIRED',
  );
  report.checks.push(
    'immutable translation selection, caption persistence, provenance, disconnect without altering saved results',
  );
  const fresh = await connect(a, 'openai');
  const jobArticle = await article();
  const jobId = randomUUID();
  assert.equal(
    (
      await a('automatic-publications', 'POST', {
        requestId: jobId,
        articleIds: [jobArticle],
        ...selection(fresh),
      })
    ).status,
    202,
  );
  await a('translation/config', 'PATCH', {
    credentialId: gemini.credentialId,
    model: gemini.model,
  });
  credentialFailure = true;
  await app.get(AutomaticPublicationService).tick();
  credentialFailure = false;
  const waiting = await a(`automatic-publications/${jobId}`);
  assert.equal(waiting.body.waitingForCredentials, true);
  // A second device signed into the same administrator uses the same settings.
  assert.equal(
    (await b(`automatic-publications/${jobId}/resume`, 'POST')).status,
    202,
  );
  await app.get(AutomaticPublicationService).tick();
  const saved = (await a(`articles/${jobArticle}`)).body;
  assert.equal(saved.translationProvider, 'gemini');
  assert.equal(calls.at(-2).provider, 'openai');
  assert.equal(calls.at(-1).provider, 'gemini');
  report.checks.push(
    'automatic job snapshots, credential pause, resume only with a valid setting, failed-translation timestamp recovery',
  );
  await client.query(
    'UPDATE "TranslationCredential" SET "expiresAt"=now()-interval \'1 minute\' WHERE id=$1',
    [gemini.credentialId],
  );
  assert.equal((await configured()).body.configured, false);
  const expired = await a(
    `articles/${await article()}/translate`,
    'POST',
    selection(gemini),
  );
  assert.equal(expired.body.code, 'TRANSLATION_CREDENTIAL_EXPIRED');
  report.checks.push('expired credential rejection');

  if (live) {
    for (const provider of ['openai', 'gemini']) {
      const only = process.argv
        .find((value) => value.startsWith('--provider='))
        ?.split('=')[1];
      if (only && provider !== only) continue;
      assert.ok(
        liveKeys[provider],
        `Missing ${provider} API key in backend/.env`,
      );
      const settings = await connect(a, provider, liveKeys[provider]);
      const id = await article();
      const start = Date.now();
      const response = await a(
        `articles/${id}/translate`,
        'POST',
        selection(settings),
      );
      assert.equal(
        response.status,
        200,
        `${provider} live translation failed: ${response.body.code}`,
      );
      const saved = (await a(`articles/${id}`)).body;
      assert.ok(
        saved.contentBlocks
          .filter((block) => block.type !== 'image')
          .every((block) => block.textEn?.trim()),
      );
      assert.ok(saved.images[0].captionEn?.trim());
      assert.equal(saved.translationProvider, provider);
      assert.equal(saved.translationModel, settings.model);
      assert.ok(Array.isArray(saved.reviewIssues));
      assert.ok(Array.isArray(saved.reviewEntities));
      report.translations.push({
        provider,
        model: settings.model,
        success: true,
        seconds: Math.round((Date.now() - start) / 1000),
        blocks: saved.contentBlocks.length,
        captions: saved.images.length,
      });
      console.log(
        JSON.stringify({
          phase: 'live-translation',
          ...report.translations.at(-1),
        }),
      );
      await a(`translation/credentials/${provider}`, 'DELETE');
    }
  }
  report.success = true;
  await fs.mkdir(path.join(root, 'work'), { recursive: true });
  await fs.writeFile(
    path.join(
      root,
      'work',
      `api-model-verification${live ? '-live' : ''}.json`,
    ),
    JSON.stringify(report, null, 2),
  );
  console.log(JSON.stringify(report));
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
