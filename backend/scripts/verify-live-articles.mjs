import { loginAdministrator } from './admin-session.mjs';
// Opt-in paid verification: real collection + translation + persistence over HTTP
// in an isolated local PostgreSQL database. Never publishes to WordPress.
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from 'dotenv';
import pg from 'pg';

assert.ok(process.argv.includes('--live'), 'Paid API calls require --live.');
const root = fileURLToPath(new URL('../', import.meta.url));
config({ path: path.join(root, '.env'), quiet: true });
const argument = (name) =>
  process.argv
    .find((value) => value.startsWith(`--${name}=`))
    ?.slice(name.length + 3);
const selectedProviders = (argument('providers') ?? 'gemini,openai').split(',');
assert.ok(
  selectedProviders.length &&
    selectedProviders.every((p) => ['gemini', 'openai'].includes(p)),
);
const keys = {
  openai: process.env.OPENAI_API_KEY,
  gemini: process.env.GEMINI_API_KEY ?? process.env.GOOGLE_API_KEY,
};
for (const provider of selectedProviders)
  assert.ok(keys[provider], `Missing ${provider} key in backend/.env`);
const ids = (
  argument('ids') ?? '552017,552011,551975,552027,551966,551976,551871,549681'
).split(',');
assert.ok(
  ids.length > 0 &&
    ids.length <= 20 &&
    ids.every((id) => /^[1-9]\d{0,9}$/.test(id)),
);
const repeats = Number(argument('repeat') ?? 1);
assert.ok(Number.isInteger(repeats) && repeats >= 1 && repeats <= 3);
const tag = argument('tag') ?? 'latest';
assert.match(tag, /^[a-z0-9-]{1,50}$/);
const originalUrl = process.env.DATABASE_URL;
const databaseUrl = new URL(originalUrl);
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(databaseUrl.hostname));
const databaseName = `live_articles_${randomUUID().replaceAll('-', '')}`;
assert.match(databaseName, /^live_articles_[0-9a-f]{32}$/);
databaseUrl.pathname = `/${databaseName}`;
const storageRoot = path.join(root, 'work', databaseName);
const reportPath = path.join(root, 'work', `live-articles-${tag}.json`);
const report = {
  startedAt: new Date().toISOString(),
  success: false,
  collections: [],
  translations: [],
  checks: [],
};
const saveReport = async () => {
  await fs.mkdir(path.dirname(reportPath), { recursive: true });
  await fs.writeFile(reportPath, JSON.stringify(report, null, 2));
};
const admin = new pg.Client({ connectionString: originalUrl });
let app,
  created = false;
await admin.connect();
const fingerprint = async () => {
  const rows = await Promise.all(
    ['Article', 'ArticleImage'].map((table) =>
      admin.query(`SELECT to_jsonb(a) AS row FROM "${table}" a ORDER BY "id"`),
    ),
  );
  return createHash('sha256')
    .update(JSON.stringify(rows.map((result) => result.rows)))
    .digest('hex');
};
const before = await fingerprint();
try {
  await admin.query(`CREATE DATABASE "${databaseName}"`);
  created = true;
  Object.assign(process.env, {
    NODE_ENV: 'test',
    DATABASE_URL: databaseUrl.toString(),
    STORAGE_ROOT: storageRoot,
    OPENAI_API_KEY: '',
    PUBLISHING_ENABLED: 'false',
    OBSERVE_APP_KEY: '',
    OBSERVE_APP_SECRET: '',
  });
  const migration = spawnSync(
    process.execPath,
    ['node_modules/prisma/build/index.js', 'migrate', 'deploy'],
    {
      cwd: root,
      env: process.env,
      encoding: 'utf8',
      windowsHide: true,
    },
  );
  assert.equal(migration.status, 0, 'Isolated database migration failed');
  const { Test } = await import('@nestjs/testing');
  const { ValidationPipe, ConsoleLogger } = await import('@nestjs/common');
  const { AppModule } = await import('../dist/app.module.js');
  const { ApiExceptionFilter } =
    await import('../dist/common/filters/api-exception.filter.js');
  const module = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();
  app = module.createNestApplication();
  app.useLogger(new ConsoleLogger());
  app.setGlobalPrefix('api');
  app.useGlobalFilters(new ApiExceptionFilter());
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
  const { TranslationProviders } =
    await import('../dist/translation/translation-provider.js');
  const providers = app.get(TranslationProviders);
  const request = providers.request.bind(providers);
  const captured = [];
  providers.request = async (context, instructions, input, schema) => {
    const record = {
      provider: context.provider,
      model: context.model,
      input: JSON.parse(input),
    };
    try {
      const output = await request(context, instructions, input, schema);
      record.output = output;
      return output;
    } finally {
      // Public source text and model results only; never store credentials.
      captured.push(record);
      await fs.writeFile(
        path.join(root, 'work', `live-articles-${tag}-responses.json`),
        JSON.stringify(captured, null, 2),
      );
    }
  };
  let cookie = await loginAdministrator(origin);
  async function api(route, method = 'GET', body) {
    const response = await fetch(`${origin}/api/${route}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(cookie ? { Cookie: cookie } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(600000),
    });
    const setCookie = response.headers.get('set-cookie');
    if (setCookie) cookie = setCookie.split(';')[0];
    return { status: response.status, body: await response.json() };
  }
  const articles = [];
  for (const id of ids) {
    const sourceUrl = `https://www.sogang.ac.kr/ko/detail/${id}`;
    const start = Date.now();
    const response = await api('articles/collect', 'POST', { url: sourceUrl });
    const article = response.body;
    const summary = {
      sourceUrl,
      success: response.status === 200 || response.status === 201,
      seconds: Math.round((Date.now() - start) / 1000),
    };
    if (summary.success) {
      assert.equal(article.sourceUrl, sourceUrl);
      assert.ok(
        article.contentBlocks.some(
          (b) => b.type === 'paragraph' && b.textKo.trim(),
        ),
      );
      assert.ok(article.publishedAt);
      assert.ok(
        article.images.every(
          (image) =>
            image.sourceUrl &&
            new URL(image.url, origin).pathname.startsWith('/uploads/'),
        ),
      );
      const reused = await api('articles/collect', 'POST', { url: sourceUrl });
      assert.equal(
        reused.body.id,
        article.id,
        'Duplicate collection must reuse the saved article',
      );
      Object.assign(summary, {
        category: article.category,
        articleId: article.id,
        title: article.contentBlocks.find((b) => b.type === 'title')?.textKo,
        blocks: article.contentBlocks.length,
        images: article.images.length,
        captions: article.images.filter((i) => i.captionKo?.trim()).length,
      });
      articles.push(article);
    } else Object.assign(summary, { error: article.code });
    report.collections.push(summary);
    await saveReport();
    console.log(JSON.stringify({ phase: 'collection', ...summary }));
  }
  for (const provider of selectedProviders) {
    const connection = await api('translation/credentials', 'POST', {
      provider,
      apiKey: keys[provider],
    });
    assert.equal(
      connection.status,
      200,
      `${provider} connection failed: ${connection.body.code}`,
    );
    const credential = connection.body.providers.find((p) => p.id === provider);
    const preferred =
      provider === 'openai'
        ? 'gpt-6.2-sol'
        : (argument('gemini-model') ?? 'gemini-4-hydrogen');
    assert.ok(
      credential.models.some((m) => m.id === preferred),
      `Selected ${provider} model is unavailable`,
    );
    const selection = {
      translationCredentialId: credential.credentialId,
      translationModel: preferred,
    };
    providerRuns: for (let round = 1; round <= repeats; round++) {
      for (const original of articles) {
        const latest = (await api(`articles/${original.id}`)).body;
        const start = Date.now();
        console.log(
          JSON.stringify({
            phase: 'translating',
            provider,
            model: preferred,
            sourceUrl: original.sourceUrl,
            round,
          }),
        );
        const response = await api(
          `articles/${original.id}/translate`,
          'POST',
          { ...selection, expectedUpdatedAt: latest.updatedAt },
        );
        const entry = {
          provider,
          model: preferred,
          sourceUrl: original.sourceUrl,
          round,
          seconds: Math.round((Date.now() - start) / 1000),
          success: response.status === 200,
        };
        if (entry.success) {
          const saved = (await api(`articles/${original.id}`)).body;
          assert.deepEqual(
            saved,
            response.body,
            'HTTP response must match the saved article',
          );
          assert.deepEqual(
            saved.contentBlocks.map(({ type, id, imageId, textKo, href }) => ({
              type,
              id,
              imageId,
              textKo,
              href,
            })),
            original.contentBlocks.map(
              ({ type, id, imageId, textKo, href }) => ({
                type,
                id,
                imageId,
                textKo,
                href,
              }),
            ),
          );
          assert.deepEqual(
            saved.images.map(({ id, sourceUrl, url, captionKo, href }) => ({
              id,
              sourceUrl,
              url,
              captionKo,
              href,
            })),
            original.images.map(({ id, sourceUrl, url, captionKo, href }) => ({
              id,
              sourceUrl,
              url,
              captionKo,
              href,
            })),
          );
          assert.ok(
            saved.contentBlocks
              .filter((b) => b.type !== 'image' && b.textKo.trim())
              .every((b) => b.textEn?.trim()),
            'Every source block must be translated',
          );
          assert.ok(
            saved.images
              .filter((i) => i.captionKo?.trim())
              .every((i) => i.captionEn?.trim()),
            'Every source caption must be translated',
          );
          assert.equal(saved.publishedAt, original.publishedAt);
          assert.equal(saved.publishedUrl, null);
          assert.equal(saved.translationProvider, provider);
          assert.equal(saved.translationModel, preferred);
          assert.ok(saved.translatedAt);
          assert.ok(['IN_REVIEW', 'NEEDS_CONFIRMATION'].includes(saved.status));
          Object.assign(entry, {
            status: saved.status,
            blocks: saved.contentBlocks.length,
            captions: saved.images.filter((i) => i.captionKo?.trim()).length,
            entities: saved.reviewEntities.length,
            issues: saved.reviewIssues.length,
            sample: saved.contentBlocks
              .filter((b) => b.type !== 'image')
              .slice(0, 3)
              .map((b) => ({ type: b.type, ko: b.textKo, en: b.textEn })),
            article: saved,
          });
        } else {
          Object.assign(entry, {
            error: response.body.code,
            validationReason: response.body.validationReason,
          });
          const saved = (await api(`articles/${original.id}`)).body;
          assert.equal(saved.status, 'TRANSLATION_FAILED');
          assert.deepEqual(
            saved.contentBlocks,
            latest.contentBlocks,
            'Failed translation must preserve previous text',
          );
          assert.deepEqual(
            saved.images,
            latest.images,
            'Failed translation must preserve previous captions',
          );
        }
        report.translations.push(entry);
        await saveReport();
        const { sample, article, ...summary } = entry;
        console.log(
          JSON.stringify({ phase: 'translation-result', ...summary }),
        );
        if (
          [
            'TRANSLATION_QUOTA_EXCEEDED',
            'TRANSLATION_DAILY_QUOTA_EXCEEDED',
            'TRANSLATION_INVALID_KEY',
            'TRANSLATION_PERMISSION_DENIED',
          ].includes(entry.error)
        ) {
          report.checks.push(
            `${provider}: stopped further calls after ${entry.error}`,
          );
          break providerRuns;
        }
      }
    }
    await api(`translation/credentials/${provider}`, 'DELETE');
  }
  report.success =
    report.collections.every((c) => c.success) &&
    report.translations.every((t) => t.success);
  report.checks.push(
    'real source collection and image downloads',
    'duplicate collection reuse',
    'all title/body/caption translations saved',
    'source structure, images, links and publication dates preserved',
    'provider/model attribution',
    'no publication',
  );
} finally {
  await app?.close();
  if (created)
    await admin.query(`DROP DATABASE "${databaseName}" WITH (FORCE)`);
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
  report.finishedAt = new Date().toISOString();
  await saveReport();
  assert.ok(unchanged, 'Development data changed');
}
console.log(
  JSON.stringify({
    phase: 'complete',
    success: report.success,
    collections: report.collections.length,
    translations: report.translations.length,
    failures: report.translations.filter((t) => !t.success).length,
  }),
);
if (!report.success) process.exitCode = 1;
