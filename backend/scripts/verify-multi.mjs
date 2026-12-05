import { loginAdministrator } from './admin-session.mjs';
// HTTP + isolated PostgreSQL with source fixtures. No LLM calls or WordPress writes.
import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from 'dotenv';
import { stringify } from 'devalue';
import pg from 'pg';
const root = fileURLToPath(new URL('../', import.meta.url));
config({ path: path.join(root, '.env'), quiet: true });
const admin = new pg.Client({ connectionString: process.env.DATABASE_URL });
const name = `multi_verify_${randomUUID().replaceAll('-', '')}`;
assert.match(name, /^multi_verify_[0-9a-f]{32}$/);
const url = new URL(process.env.DATABASE_URL);
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(url.hostname));
url.pathname = `/${name}`;
const storageRoot = path.join(root, 'work', name);
let app,
  client,
  created = false;
await admin.connect();
async function fingerprint() {
  return createHash('sha256')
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
}
const before = await fingerprint();
try {
  await admin.query(`CREATE DATABASE "${name}"`);
  created = true;
  Object.assign(process.env, {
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
  assert.equal(migration.status, 0, 'Isolated DB migration failed');
  client = new pg.Client({ connectionString: url.toString() });
  await client.connect();
  const { Test } = await import('@nestjs/testing');
  const { ValidationPipe, BadGatewayException } =
    await import('@nestjs/common');
  const { AppModule } = await import('../dist/app.module.js');
  const { SourceClient } =
    await import('../dist/collection/source-client.service.js');
  const { CollectionBatchService } =
    await import('../dist/collection/collection-batch.service.js');
  const row = (pkId, regDate, configId = 143) => ({
    pkId,
    regDate,
    configId,
    title: `Sample ${pkId}`,
  });
  const lists = {
    143: [
      [
        row(9001, '20261202000000'),
        row(9002, '20261202235959'),
        row(9003, '20261203000000'),
        row(9004, '20261201235959'),
        row(9005, 'invalid'),
      ],
      [row(8999, '20261202120000')],
    ],
    610: [[row(9101, '20261202120000', 610)]],
    58: [[row(9201, '20261202120000', 58)]],
  };
  const details = new Map(
    Object.values(lists)
      .flat(2)
      .map((item) => [String(item.pkId), item]),
  );
  let failResearch = true;
  const downloads = [];
  const source = {
    async download(value, kind) {
      downloads.push({ value, kind });
      const parsed = new URL(value);
      if (kind === 'list') {
        const pages = lists[parsed.searchParams.get('bbsConfigFk')];
        const page = Number(parsed.searchParams.get('pageNum'));
        return Buffer.from(
          JSON.stringify({
            data: { list: pages[page - 1], pages: pages.length, pageNum: page },
          }),
        );
      }
      const id = parsed.pathname.split('/').at(-1);
      if (id === '9201' && failResearch)
        throw new BadGatewayException({
          code: 'SOURCE_REQUEST_FAILED',
          message: 'Fixture connection failure',
        });
      const item = details.get(id);
      assert.ok(item);
      return Buffer.from(
        `<script id="__NUXT_DATA__" type="application/json">${stringify({ data: { fixture: { data: { pkId: item.pkId, configPkId: item.configId, title: item.title, content: `<p>Sample article ${id}</p>`, regDate: item.regDate } } } })}</script>`,
      );
    },
  };
  const module = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(SourceClient)
    .useValue(source)
    .compile();
  app = module.createNestApplication();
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
  async function wait(id, states) {
    for (let i = 0; i < 150; i++) {
      const result = await api(`collection/batches/${id}?limit=100`);
      assert.equal(result.status, 200);
      if (states.includes(result.body.state)) return result.body;
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    throw new Error('Batch did not reach expected state');
  }
  const cached = await api('articles', 'POST', {
    sourceUrl: 'https://www.sogang.ac.kr/ko/detail/9001',
    sourceBoardId: '143',
    category: 'NEWS',
    publishedAt: '2026-12-01T15:00:00Z',
    contentBlocks: [
      {
        id: 'title',
        type: 'title',
        textKo: 'Cached article',
        textEn: 'Saved translation',
      },
    ],
    images: [],
  });
  assert.equal(cached.status, 201);
  const input = {
    requestId: randomUUID(),
    startDate: '2026-12-02',
    endDate: '2026-12-02',
    categories: ['NEWS', 'PEOPLE', 'RESEARCH'],
  };
  assert.equal(
    (
      await api('collection/batches', 'POST', {
        ...input,
        requestId: randomUUID(),
        startDate: '2026-02-30',
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await api('collection/batches', 'POST', {
        ...input,
        categories: ['UNKNOWN'],
      })
    ).status,
    400,
  );
  const simultaneous = await Promise.all([
    api('collection/batches', 'POST', input),
    api('collection/batches', 'POST', input),
  ]);
  assert.ok(simultaneous.every((result) => result.status === 202));
  assert.equal(
    (await client.query('SELECT count(*) AS n FROM "CollectionBatch"')).rows[0]
      .n,
    '1',
  );
  let job = await wait(input.requestId, ['READY']);
  assert.equal(job.total, 6);
  assert.equal(job.counts.PENDING, 5);
  assert.equal(job.counts.FAILED, 1);
  assert.equal(job.scannedPages, 4);
  assert.ok(job.items.some((item) => item.sourceId === '8999'));
  assert.equal(
    (
      await api(`collection/batches/${input.requestId}/start`, 'POST', {
        sourceIds: ['9999'],
      })
    ).status,
    400,
  );
  assert.equal(
    (await api(`collection/batches/${input.requestId}`)).body.state,
    'READY',
  );
  const first = (await api(`collection/batches/${input.requestId}?limit=2`))
    .body;
  const next = (
    await api(
      `collection/batches/${input.requestId}?limit=2&after=${first.nextCursor}`,
    )
  ).body;
  assert.ok(first.nextCursor);
  assert.ok(
    next.items.every(
      (item) => !first.items.some((old) => old.sourceId === item.sourceId),
    ),
  );
  assert.equal(
    (await api(`collection/batches/${input.requestId}/start`, 'POST', {}))
      .status,
    202,
  );
  job = await wait(input.requestId, ['PARTIAL']);
  assert.equal(job.counts.EXTRACTED, 3);
  assert.equal(job.counts.DATABASE, 1);
  assert.equal(job.counts.FAILED, 2);
  assert.equal(
    (await api(`articles/${cached.body.id}`)).body.updatedAt,
    cached.body.updatedAt,
  );
  assert.equal(
    downloads.filter(
      (call) => call.kind === 'article' && call.value.endsWith('/9001'),
    ).length,
    0,
  );
  const completedCalls = downloads.filter(
    (call) => call.kind === 'article' && call.value.endsWith('/9002'),
  ).length;
  failResearch = false;
  assert.equal(
    (await api(`collection/batches/${input.requestId}/retry`, 'POST')).status,
    202,
  );
  job = await wait(input.requestId, ['PARTIAL']);
  assert.equal(job.counts.EXTRACTED, 4);
  assert.equal(job.counts.DATABASE, 1);
  assert.equal(job.counts.FAILED, 1);
  assert.equal(
    downloads.filter(
      (call) => call.kind === 'article' && call.value.endsWith('/9002'),
    ).length,
    completedCalls,
  );
  const peopleInput = {
    ...input,
    requestId: randomUUID(),
    categories: ['PEOPLE'],
  };
  await api('collection/batches', 'POST', peopleInput);
  await wait(peopleInput.requestId, ['READY']);
  assert.equal(
    (await api(`collection/batches/${peopleInput.requestId}/cancel`, 'POST'))
      .body.state,
    'CANCELLED',
  );
  assert.equal(
    (await api(`collection/batches/${peopleInput.requestId}/retry`, 'POST'))
      .status,
    202,
  );
  await client.query(
    'UPDATE "CollectionBatchItem" SET "state"=\'RUNNING\' WHERE "batchId"=$1',
    [peopleInput.requestId],
  );
  await client.query(
    'UPDATE "CollectionBatch" SET "state"=\'COLLECTING\',"cancelRequested"=false,"owner"=$2,"leaseUntil"=NOW()-INTERVAL \'1 minute\' WHERE "id"=$1',
    [peopleInput.requestId, randomUUID()],
  );
  const recovered = await wait(peopleInput.requestId, ['COMPLETED']);
  assert.equal(recovered.counts.DATABASE, 1);
  const newOwner = randomUUID();
  await client.query(
    'UPDATE "CollectionBatch" SET "state"=\'COLLECTING\',"owner"=$2,"leaseUntil"=NOW()+INTERVAL \'3 minutes\' WHERE "id"=$1',
    [peopleInput.requestId, newOwner],
  );
  await assert.rejects(
    () =>
      module
        .get(CollectionBatchService)
        .extract({ id: peopleInput.requestId }, randomUUID()),
    /ownership lost/,
  );
  assert.equal(
    (
      await client.query(
        'SELECT "owner" FROM "CollectionBatch" WHERE "id"=$1',
        [peopleInput.requestId],
      )
    ).rows[0].owner,
    newOwner,
  );
  assert.equal(
    (
      await client.query(
        'SELECT "state" FROM "CollectionBatchItem" WHERE "batchId"=$1',
        [peopleInput.requestId],
      )
    ).rows[0].state,
    'DATABASE',
  );
  await client.query(
    'UPDATE "CollectionBatch" SET "state"=\'COMPLETED\',"owner"=NULL,"leaseUntil"=NULL WHERE "id"=$1',
    [peopleInput.requestId],
  );
  const automaticInput = {
    requestId: randomUUID(),
    startDate: input.startDate,
    endDate: input.endDate,
    autoCollect: true,
  };
  const automaticCreated = await api(
    'collection/batches',
    'POST',
    automaticInput,
  );
  assert.equal(automaticCreated.status, 202);
  assert.deepEqual([...automaticCreated.body.categories].sort(), [
    'NEWS',
    'PEOPLE',
    'RESEARCH',
  ]);
  const automatic = await wait(automaticInput.requestId, [
    'COMPLETED',
    'PARTIAL',
  ]);
  assert.equal(automatic.total, 6);
  assert.equal(automatic.counts.DATABASE, 5);
  assert.equal(automatic.counts.FAILED, 1);
  assert.equal(
    (
      await api('collection/batches', 'POST', {
        ...automaticInput,
        autoCollect: false,
      })
    ).status,
    409,
  );
  const saved = (await api('collection/history?category=RESEARCH')).body;
  assert.equal(saved.items.length, 1);
  assert.equal(saved.items[0].article.category, 'RESEARCH');
  const current = (await api(`articles/${cached.body.id}`)).body;
  const classified = await api(`articles/${cached.body.id}/category`, 'PATCH', {
    category: 'PEOPLE',
    expectedUpdatedAt: current.updatedAt,
  });
  assert.equal(classified.status, 200);
  assert.equal(classified.body.category, 'PEOPLE');
  assert.equal(classified.body.status, 'IN_REVIEW');
  assert.deepEqual(classified.body.contentBlocks, current.contentBlocks);
  assert.equal(
    (
      await api(`articles/${cached.body.id}/category`, 'PATCH', {
        category: 'NEWS',
        expectedUpdatedAt: current.updatedAt,
      })
    ).status,
    409,
  );
  console.log(
    JSON.stringify({
      success: true,
      checks: [
        'Korean date boundaries and all source pages',
        'idempotent batch creation and paginated preview',
        'new extraction, DB reuse and unchanged review versions',
        'partial failure and failed-only retry',
        'cancellation and expired worker recovery',
        'category filters and versioned correction',
        'all-category automatic collection without the READY selection step',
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
