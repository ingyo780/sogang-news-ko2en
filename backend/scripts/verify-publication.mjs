import { loginAdministrator } from './admin-session.mjs';
// Actual HTTP + isolated PostgreSQL + local WordPress integration check.
// Credentials are read from backend/.env and never written to logs or fixtures.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import net from 'node:net';
import { fileURLToPath } from 'node:url';
import { config } from 'dotenv';
import pg from 'pg';

const root = fileURLToPath(new URL('../', import.meta.url));
config({ path: path.join(root, '.env'), quiet: true });
const keepPost = process.argv.includes('--keep-post');
const runId = randomUUID().replaceAll('-', '');
const databaseName = `publication_verify_${runId}`;
assert.match(databaseName, /^publication_verify_[0-9a-f]{32}$/);
const databaseUrl = new URL(process.env.DATABASE_URL);
assert.notEqual(databaseUrl.pathname, `/${databaseName}`);
databaseUrl.pathname = `/${databaseName}`;
const workRoot = path.join(root, 'work');
const storageRoot = path.join(workRoot, `publication-${runId}`);
const inside = path.relative(workRoot, storageRoot);
assert.ok(inside && !inside.startsWith('..') && !path.isAbsolute(inside));
const wpBase = process.env.WP_BASE_URL ?? 'http://localhost:8080';
assert.ok(
  ['localhost', '127.0.0.1', '[::1]'].includes(new URL(wpBase).hostname),
  'This verification only supports local WordPress.',
);
assert.ok(
  process.env.WP_USERNAME && process.env.WP_APP_PASSWORD,
  'Configure WP_USERNAME and WP_APP_PASSWORD in backend/.env.',
);
const authorization = `Basic ${Buffer.from(`${process.env.WP_USERNAME}:${process.env.WP_APP_PASSWORD}`).toString('base64')}`;
const admin = new pg.Client({
  connectionString: process.env.DATABASE_URL,
  connectionTimeoutMillis: 5000,
});
let connection;
let server;
let databaseCreated = false;
let wpPostId;
const wpMediaIds = [];
const checks = [];
let developmentFingerprint;
const pass = (name) => {
  checks.push(name);
  console.log(JSON.stringify({ passed: name }));
};
const hash = (value) => createHash('sha256').update(value).digest('hex');
async function fingerprint() {
  const articles = (
    await admin.query(
      'SELECT row_to_json(a) AS row FROM "Article" a ORDER BY "id"',
    )
  ).rows;
  const images = (
    await admin.query(
      'SELECT row_to_json(i) AS row FROM "ArticleImage" i ORDER BY "articleId", "id"',
    )
  ).rows;
  return hash(JSON.stringify({ articles, images }));
}
async function wordpress(endpoint, method = 'GET', body) {
  const [route, query] = endpoint.split('?');
  const url = new URL(`${wpBase}/`);
  url.searchParams.set('rest_route', `/wp/v2/${route}`);
  for (const [key, value] of new URLSearchParams(query))
    url.searchParams.append(key, value);
  const response = await fetch(url, {
    method,
    headers: {
      Authorization: authorization,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(15000),
  });
  assert.ok(response.ok, `WordPress ${method} returned ${response.status}.`);
  return response.json();
}
try {
  await wordpress('users/me?context=edit');
  const categoryRows = await wordpress(
    'categories?slug=sogang-news&hide_empty=false',
  );
  assert.equal(
    categoryRows.length,
    1,
    'Run the local WordPress setup to initialize categories.',
  );
  const expectedCategoryId = categoryRows[0].id;
  pass('WordPress application-password authentication');
  await admin.connect();
  developmentFingerprint = await fingerprint();
  await admin.query(`CREATE DATABASE "${databaseName}"`);
  databaseCreated = true;
  await fs.mkdir(storageRoot, { recursive: true });
  const environment = {
    ...process.env,
    DATABASE_URL: databaseUrl.toString(),
    STORAGE_ROOT: storageRoot,
    PUBLISHING_ENABLED: 'true',
    OBSERVE_APP_KEY: '',
    OBSERVE_APP_SECRET: '',
  };
  const migration = spawnSync(
    process.execPath,
    ['node_modules/prisma/build/index.js', 'migrate', 'deploy'],
    { cwd: root, env: environment, encoding: 'utf8', windowsHide: true },
  );
  assert.equal(
    migration.status,
    0,
    'Could not initialize the isolated database.',
  );
  connection = new pg.Client({ connectionString: databaseUrl.toString() });
  await connection.connect();
  const articleId = randomUUID();
  const imageId = randomUUID();
  let sample = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aJ1EAAAAASUVORK5CYII=',
    'base64',
  );
  let extension = 'png';
  const existing = (
    await admin.query(
      'SELECT "url" FROM "ArticleImage" ORDER BY "articleId", "position" LIMIT 1',
    )
  ).rows[0];
  if (existing) {
    const pathname = new URL(existing.url, 'http://local.invalid').pathname;
    if (
      /^\/uploads\/articles\/[0-9a-f-]{36}\/[a-zA-Z0-9_-]+\.(?:png|jpg|jpeg|webp|gif)$/u.test(
        pathname,
      )
    ) {
      const source = path.join(
        path.resolve(root, process.env.STORAGE_ROOT ?? 'storage'),
        'images',
        pathname.slice('/uploads/'.length),
      );
      try {
        sample = await fs.readFile(source);
        extension = path.extname(source).slice(1);
      } catch {
        /* Use the embedded PNG on a clean checkout. */
      }
    }
  }
  const imageDirectory = path.join(
    storageRoot,
    'images',
    'articles',
    articleId,
  );
  await fs.mkdir(imageDirectory, { recursive: true });
  await fs.writeFile(
    path.join(imageDirectory, `${imageId}.${extension}`),
    sample,
  );
  const sourceDate = '2026-12-02T05:00:00.000Z';
  const title = 'Test publication: English news publishing is ready';
  const blocks = [
    {
      id: 'title',
      type: 'title',
      textKo: '게시 검증 기사',
      textEn: `${title} (draft)`,
    },
    {
      id: 'subtitle',
      type: 'subtitle',
      textKo: '부제',
      textEn: 'A local WordPress publishing test',
    },
    {
      id: 'body',
      type: 'paragraph',
      textKo: '본문',
      textEn:
        'This sample article verifies the publishing pipeline.\nIt is test content, not an official university news release.',
    },
    { type: 'image', imageId },
    {
      id: 'last',
      type: 'paragraph',
      textKo: '마지막 문단',
      textEn:
        'Text after the image. Literal markup remains text: <script>example</script>.',
    },
  ];
  await connection.query(
    'INSERT INTO "Article" ("id", "sourceUrl", "contentBlocks", "status", "publishedAt", "updatedAt") VALUES ($1,$2,$3,$4,$5,NOW())',
    [
      articleId,
      `https://www.sogang.ac.kr/ko/detail/1?publication-test=${runId}`,
      JSON.stringify(blocks),
      'IN_REVIEW',
      sourceDate,
    ],
  );
  await connection.query(
    'UPDATE "Article" SET "category"=\'NEWS\',"sourceBoardId"=\'143\' WHERE "id"=$1',
    [articleId],
  );
  await connection.query(
    'INSERT INTO "ArticleImage" ("articleId","id","sourceUrl","url","captionKo","captionEn","href","position") VALUES ($1,$2,$3,$4,$5,$6,$7,0)',
    [
      articleId,
      imageId,
      'https://www.sogang.ac.kr/dataview/board/test/image.png',
      `/uploads/articles/${articleId}/${imageId}.${extension}`,
      '테스트 사진 설명',
      'Draft image caption',
      'https://www.sogang.ac.kr/en/',
    ],
  );
  const reservation = net.createServer();
  reservation.listen(0, '127.0.0.1');
  await once(reservation, 'listening');
  const port = reservation.address().port;
  await new Promise((resolve, reject) =>
    reservation.close((error) => (error ? reject(error) : resolve())),
  );
  const origin = `http://127.0.0.1:${port}`;
  server = spawn(process.execPath, ['dist/main.js'], {
    cwd: root,
    env: { ...environment, PORT: String(port), HOST: '127.0.0.1' },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  // Suppress logs: HTTP assertions report only public error codes and no environment values.
  server.stdout.resume();
  server.stderr.resume();
  let ready = false;
  for (let attempt = 0; attempt < 100; attempt++) {
    if (server.exitCode !== null) break;
    try {
      if (
        (
          await fetch(`${origin}/api/health`, {
            signal: AbortSignal.timeout(1000),
          })
        ).ok
      ) {
        ready = true;
        break;
      }
    } catch {
      /* Await startup. */
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  assert.ok(ready, 'Isolated backend did not start.');
  const adminCookie = await loginAdministrator(origin);
  async function api(suffix, method = 'GET', body) {
    const response = await fetch(`${origin}/api/articles/${suffix}`, {
      method,
      headers: {
        Cookie: adminCookie,
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(10000),
    });
    return { status: response.status, body: await response.json() };
  }
  // Durable history and source-date correction use the real routes and an
  // isolated database; no real article is collected or changed.
  const historyTitle = `History ${runId}`;
  const historyArticle = (
    await api('', 'POST', {
      sourceUrl: 'https://www.sogang.ac.kr/ko/detail/900000001',
      category: 'NEWS',
      sourceBoardId: '143',
      contentBlocks: [
        {
          id: 'title',
          type: 'title',
          textKo: historyTitle,
          textEn: 'History sample',
        },
      ],
      images: [],
    })
  ).body;
  assert.ok(historyArticle.id);
  await api('', 'POST', {
    sourceUrl: 'https://www.sogang.ac.kr/ko/detail/900000002',
    contentBlocks: [
      {
        id: 'title',
        type: 'title',
        textKo: `${historyTitle} second`,
        textEn: 'Second sample',
      },
    ],
    images: [],
  });
  async function history(query) {
    const response = await fetch(`${origin}/api/collection/history?${query}`, {
      headers: { Cookie: adminCookie },
    });
    return { status: response.status, body: await response.json() };
  }
  const collectedAgain = await api('collect', 'POST', {
    url: historyArticle.sourceUrl,
  });
  assert.equal(collectedAgain.status, 200);
  assert.equal(collectedAgain.body.collectionOrigin, 'database');
  assert.equal(
    (await api(historyArticle.id)).body.updatedAt,
    historyArticle.updatedAt,
  );
  const historyPage = await history(
    new URLSearchParams({ q: historyTitle, limit: '1' }),
  );
  assert.equal(historyPage.status, 200);
  assert.equal(historyPage.body.items.length, 1);
  assert.ok(historyPage.body.nextCursor);
  const nextHistory = await history(
    new URLSearchParams({
      q: historyTitle,
      limit: '1',
      after: historyPage.body.nextCursor,
    }),
  );
  assert.equal(nextHistory.body.items.length, 1);
  assert.notEqual(
    nextHistory.body.items[0].article.id,
    historyPage.body.items[0].article.id,
  );
  const allHistory = await history(new URLSearchParams({ q: historyTitle }));
  assert.equal(allHistory.body.items.length, 2);
  assert.equal(
    allHistory.body.items.find((item) => item.article.id === historyArticle.id)
      .collectionOrigin,
    'database',
  );
  assert.equal((await history('after=invalid')).status, 400);
  pass(
    'persistent history, search, keyset pagination, DB reuse and unchanged review version verified',
  );
  await connection.query(
    'UPDATE "Article" SET "status"=\'IN_REVIEW\' WHERE "id"=$1',
    [historyArticle.id],
  );
  const approvalWithoutDate = await api(
    `${historyArticle.id}/approve`,
    'POST',
    { expectedUpdatedAt: historyArticle.updatedAt },
  );
  assert.equal(approvalWithoutDate.status, 409);
  assert.equal(
    approvalWithoutDate.body.code,
    'SOURCE_PUBLICATION_DATE_MISSING',
  );
  assert.ok(
    approvalWithoutDate.body.checks.some((check) => check.id === 'source-date'),
  );
  assert.equal(
    (await api(`${historyArticle.id}/publish`, 'POST')).body.code,
    'ARTICLE_NOT_APPROVED',
  );
  const corrected = await api(`${historyArticle.id}/source-date`, 'PATCH', {
    expectedUpdatedAt: historyArticle.updatedAt,
    publishedAt: sourceDate,
  });
  assert.equal(corrected.status, 200);
  assert.equal(corrected.body.status, 'IN_REVIEW');
  assert.equal(corrected.body.reviewedAt, null);
  assert.equal(corrected.body.publishedAt, sourceDate);
  assert.deepEqual(corrected.body.contentBlocks, historyArticle.contentBlocks);
  assert.equal(
    (
      await api(`${historyArticle.id}/source-date`, 'PATCH', {
        expectedUpdatedAt: historyArticle.updatedAt,
        publishedAt: sourceDate,
      })
    ).body.code,
    'ARTICLE_CHANGED',
  );
  pass(
    'missing original date blocks publication; correction preserves translation and requires renewed approval',
  );
  assert.equal((await api('not-a-uuid/publish', 'POST')).status, 400);
  assert.equal((await api(`${randomUUID()}/publish`, 'POST')).status, 404);
  assert.equal((await api(`${randomUUID()}/publication`)).status, 404);
  assert.equal((await api('not-a-uuid/approve', 'POST', {})).status, 400);
  let current = (await api(articleId)).body;
  assert.equal(
    (
      await api(`${randomUUID()}/approve`, 'POST', {
        expectedUpdatedAt: current.updatedAt,
      })
    ).status,
    404,
  );
  for (const invalid of [
    {},
    { expectedUpdatedAt: null },
    { expectedUpdatedAt: '2026-12-01' },
    { expectedUpdatedAt: current.updatedAt, status: 'APPROVED' },
    { expectedUpdatedAt: current.updatedAt, blocks: [null] },
    {
      expectedUpdatedAt: current.updatedAt,
      blocks: [{ id: 'body', textEn: '' }],
    },
    {
      expectedUpdatedAt: current.updatedAt,
      captions: [{ imageId, captionEn: null }],
    },
  ])
    assert.equal(
      (await api(`${articleId}/approve`, 'POST', invalid)).status,
      400,
    );
  assert.equal(
    (
      await api(`${articleId}/approve`, 'POST', {
        expectedUpdatedAt: '2020-01-01T00:00:00.000Z',
      })
    ).body.code,
    'ARTICLE_CHANGED',
  );
  assert.equal(
    (await api(`${articleId}/translate`, 'POST', { instructions: null }))
      .status,
    400,
  );
  assert.equal(
    (
      await api(`${articleId}/translate`, 'POST', {
        instructions: 'x'.repeat(4001),
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await api(`${articleId}/translate`, 'POST', {
        expectedUpdatedAt: '2020-01-01T00:00:00.000Z',
      })
    ).body.code,
    'ARTICLE_CHANGED',
  );
  assert.equal((await api('?status=INVALID')).status, 400);
  const reviewList = (await api('?status=IN_REVIEW&limit=100')).body.items;
  assert.ok(reviewList.some((article) => article.id === articleId));
  assert.ok(reviewList.every((article) => article.status === 'IN_REVIEW'));
  assert.equal((await api('?status=APPROVED')).body.items.length, 0);
  assert.equal(
    (await api(`${articleId}/publish`, 'POST')).body.code,
    'ARTICLE_NOT_APPROVED',
  );
  pass(
    'review and retranslation HTTP validation, missing resources, stale requests and status filters',
  );
  const invalidId = randomUUID();
  await connection.query(
    'INSERT INTO "Article" ("id","sourceUrl","contentBlocks","status","updatedAt") VALUES ($1,$2,$3,\'COLLECTED\',NOW())',
    [
      invalidId,
      `https://www.sogang.ac.kr/ko/detail/2?publication-test=${runId}`,
      JSON.stringify([
        { id: 'title', type: 'title', textKo: '미번역', textEn: null },
      ]),
    ],
  );
  assert.equal(
    (await api(`${invalidId}/publish`, 'POST')).body.code,
    'ARTICLE_NOT_APPROVED',
  );
  await connection.query(
    'UPDATE "Article" SET "status"=\'APPROVED\' WHERE "id"=$1',
    [invalidId],
  );
  assert.equal(
    (await api(`${invalidId}/publish`, 'POST')).body.code,
    'ARTICLE_NOT_READY_TO_PUBLISH',
  );
  assert.equal(
    (await connection.query('SELECT COUNT(*)::int AS count FROM "Publication"'))
      .rows[0].count,
    0,
  );
  pass(
    'invalid IDs, missing resources, unapproved articles and untranslated text rejected',
  );
  const beforeDraft = current;
  const savedDraft = await api(`${articleId}/draft`, 'POST', {
    expectedUpdatedAt: current.updatedAt,
    blocks: [
      { id: 'body', textEn: 'An editor saved this draft before approval.' },
    ],
  });
  assert.equal(savedDraft.status, 200);
  assert.equal(savedDraft.body.status, 'IN_REVIEW');
  assert.equal(savedDraft.body.reviewedAt, null);
  assert.equal(savedDraft.body.contentVersion, current.contentVersion + 1);
  assert.equal(
    (await api(articleId)).body.contentBlocks.find(
      (block) => block.id === 'body',
    ).textEn,
    'An editor saved this draft before approval.',
  );
  assert.equal(
    (
      await api(`${articleId}/approve`, 'POST', {
        expectedUpdatedAt: beforeDraft.updatedAt,
      })
    ).status,
    409,
  );
  current = savedDraft.body;
  // 확인 필요 항목이 남아 있으면 승인할 수 없고, 확인 완료로 저장하면 검증 대기로 돌아간다
  const issueId = randomUUID();
  await connection.query(
    'UPDATE "Article" SET "status"=\'NEEDS_CONFIRMATION\', "reviewIssues"=$2 WHERE "id"=$1',
    [
      articleId,
      JSON.stringify([
        {
          id: issueId,
          key: 'text:body',
          reason: '검증용 확인 필요 항목',
          resolved: false,
        },
      ]),
    ],
  );
  assert.equal(
    (
      await api(`${articleId}/approve`, 'POST', {
        expectedUpdatedAt: current.updatedAt,
      })
    ).body.code,
    'REVIEW_ISSUES_UNRESOLVED',
  );
  assert.equal(
    (
      await api(`${articleId}/draft`, 'POST', {
        expectedUpdatedAt: current.updatedAt,
        resolvedIssues: [randomUUID()],
      })
    ).body.code,
    'REVIEW_ISSUE_INVALID',
  );
  const resolvedDraft = await api(`${articleId}/draft`, 'POST', {
    expectedUpdatedAt: current.updatedAt,
    resolvedIssues: [issueId],
  });
  assert.equal(resolvedDraft.status, 200);
  assert.equal(resolvedDraft.body.status, 'IN_REVIEW');
  assert.equal(resolvedDraft.body.reviewIssues[0].resolved, true);
  current = resolvedDraft.body;
  // 예전 블록별 체크 목록(reviewChecks)은 더 이상 받지 않는다
  assert.equal(
    (
      await api(`${articleId}/draft`, 'POST', {
        expectedUpdatedAt: current.updatedAt,
        reviewChecks: ['text:body'],
      })
    ).status,
    400,
  );
  assert.equal((await api(`${articleId}/publish`, 'POST')).status, 409);
  pass(
    'draft edits persist without approval; stale drafts, the removed reviewChecks field and approval with unresolved review issues are rejected; resolving them returns to IN_REVIEW',
  );
  // A direct approval and an approval with edits both use the public endpoint.
  await connection.query(
    'UPDATE "Article" SET "status"=\'IN_REVIEW\', "category"=\'NEWS\', "publishedAt"=$3, "contentBlocks"=$2 WHERE "id"=$1',
    [
      invalidId,
      JSON.stringify([
        {
          id: 'title',
          type: 'title',
          textKo: '검사 완료',
          textEn: 'Approved without edits',
        },
      ]),
      sourceDate,
    ],
  );
  const simple = (await api(invalidId)).body;
  assert.equal(
    (
      await api(`${invalidId}/approve`, 'POST', {
        expectedUpdatedAt: simple.updatedAt,
      })
    ).body.status,
    'APPROVED',
  );
  // An image failure must be visible before approval, with no partial save.
  const samplePath = path.join(imageDirectory, `${imageId}.${extension}`);
  await fs.writeFile(samplePath, Buffer.from('invalid image'));
  const missingImageApproval = await api(`${articleId}/approve`, 'POST', {
    expectedUpdatedAt: current.updatedAt,
  });
  assert.equal(missingImageApproval.status, 409);
  assert.equal(missingImageApproval.body.code, 'PUBLICATION_IMAGE_UNAVAILABLE');
  assert.equal(missingImageApproval.body.checks[0].key, `image:${imageId}`);
  assert.equal((await api(articleId)).body.reviewedAt, null);
  await fs.writeFile(samplePath, sample);
  pass(
    'invalid local images are reported in the review checklist without saving approval',
  );
  const edited = await api(`${articleId}/approve`, 'POST', {
    expectedUpdatedAt: current.updatedAt,
    blocks: [{ id: 'title', textEn: `${title} ` }],
    captions: [
      {
        imageId,
        captionEn:
          'Test image\nA caption preserved across the publishing pipeline. ',
      },
    ],
  });
  assert.equal(edited.status, 200);
  assert.equal(edited.body.status, 'APPROVED');
  assert.ok(edited.body.reviewedAt);
  assert.equal(edited.body.reviewedVersion, edited.body.contentVersion);
  assert.deepEqual(
    edited.body.contentBlocks,
    current.contentBlocks.map((block) =>
      block.type === 'title' ? { ...block, textEn: title } : block,
    ),
  );
  assert.equal(edited.body.contentVersion, current.contentVersion + 1);
  assert.equal(
    edited.body.images[0].captionEn,
    'Test image\nA caption preserved across the publishing pipeline.',
  );
  assert.equal(
    (
      await api(`${articleId}/approve`, 'POST', {
        expectedUpdatedAt: edited.body.updatedAt,
      })
    ).status,
    409,
  );
  assert.equal((await api(`${articleId}/translate`, 'POST', {})).status, 409);
  const approvedList = (await api('?status=APPROVED&limit=1')).body;
  assert.equal(approvedList.items.length, 1);
  assert.ok(approvedList.nextCursor);
  const secondPage = (
    await api(`?status=APPROVED&limit=1&after=${approvedList.nextCursor}`)
  ).body;
  assert.equal(secondPage.items.length, 1);
  assert.notEqual(secondPage.items[0].id, approvedList.items[0].id);
  pass(
    'direct approval and edit approval record the reviewed version, reject repeated approval and paginate approved articles',
  );
  const starts = await Promise.all([
    api(`${articleId}/publish`, 'POST'),
    api(`${articleId}/publish`, 'POST'),
  ]);
  for (const started of starts) assert.equal(started.status, 202);
  let job;
  for (let attempt = 0; attempt < 120; attempt++) {
    job = (await api(`${articleId}/publication`)).body;
    if (['PUBLISHED', 'FAILED', 'UNKNOWN'].includes(job.state)) break;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  wpPostId = job.postId;
  const stored = (
    await connection.query(
      'SELECT "media" FROM "Publication" WHERE "articleId"=$1',
      [articleId],
    )
  ).rows[0];
  wpMediaIds.push(...Object.values(stored.media).map((media) => media.id));
  assert.equal(job.state, 'PUBLISHED', JSON.stringify(job.error));
  assert.equal(job.totalImages, 1);
  assert.equal(job.uploadedImages, 1);
  assert.equal(job.attempts, 1);
  const published = await wordpress(`posts/${wpPostId}?context=edit`);
  assert.equal(published.status, 'publish');
  assert.equal(new Date(`${published.date_gmt}Z`).toISOString(), sourceDate);
  assert.ok(published.categories.includes(expectedCategoryId));
  const categoryPosts = await wordpress(
    `posts?categories=${expectedCategoryId}&slug=sogang-article-${articleId}&context=edit`,
  );
  assert.equal(categoryPosts.length, 1);
  pass(
    'WordPress category matches the source classification and appears in its category list',
  );
  assert.equal(job.publishedAt, sourceDate);
  assert.ok(Date.parse(job.completedAt) > Date.parse(sourceDate));
  pass(
    'WordPress uses the original publication date and records processing completion separately',
  );
  assert.equal(published.title.raw, title);
  assert.equal(published.featured_media, wpMediaIds[0]);
  assert.ok(
    published.content.raw.indexOf('<h2>') <
      published.content.raw.indexOf('<figure>'),
  );
  assert.ok(
    published.content.raw.indexOf('<figure>') <
      published.content.raw.indexOf('Text after the image'),
  );
  assert.ok(!published.content.raw.includes('<script>'));
  assert.ok(published.content.raw.includes('&lt;script&gt;'));
  assert.ok(published.content.raw.includes('Test image<br>'));
  const uploaded = await wordpress(`media/${wpMediaIds[0]}?context=edit`);
  const image = await fetch(uploaded.source_url);
  assert.equal(image.status, 200);
  assert.equal(hash(Buffer.from(await image.arrayBuffer())), hash(sample));
  const row = (
    await connection.query(
      'SELECT "status","publishedAt","publishedUrl" FROM "Article" WHERE "id"=$1',
      [articleId],
    )
  ).rows[0];
  assert.equal(row.status, 'PUBLISHED');
  assert.equal(row.publishedAt.toISOString(), sourceDate);
  assert.equal(row.publishedUrl, published.link);
  const page = await (await fetch(published.link)).text();
  assert.ok(page.includes('sogang-newsroom/style.css'));
  assert.ok(page.includes('Test website'));
  assert.ok(page.includes(title));
  pass(
    'real WordPress post, thumbnail, ordered content, escaped text, captions and image bytes verified',
  );
  const repeat = await api(`${articleId}/publish`, 'POST');
  assert.equal(repeat.body.postId, wpPostId);
  const matching = await wordpress(
    `posts?slug=sogang-article-${articleId}&context=edit`,
  );
  assert.equal(matching.length, 1);
  pass(
    'concurrent and repeated publish requests reuse one post and preserve original registration date',
  );
  // Simulate lost responses after a draft and its image were created.
  await wordpress(`posts/${wpPostId}`, 'POST', { status: 'draft' });
  await connection.query(
    'UPDATE "Publication" SET "state"=\'RUNNING\', "phase"=\'MEDIA\', "postId"=NULL, "media"=\'{}\', "pendingImageId"=$3, "owner"=$2, "leaseUntil"=NOW()-INTERVAL \'5 minutes\' WHERE "articleId"=$1',
    [articleId, randomUUID(), imageId],
  );
  await connection.query(
    'UPDATE "Article" SET "status"=\'PUBLISHING\' WHERE "id"=$1',
    [articleId],
  );
  for (let attempt = 0; attempt < 20; attempt++) {
    if ((await api(`${articleId}/publication`)).body.state === 'UNKNOWN') break;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  assert.equal((await api(`${articleId}/publication`)).body.state, 'UNKNOWN');
  assert.equal(
    (await api(`${articleId}/publish`, 'POST')).body.code,
    'PUBLICATION_RESULT_UNKNOWN',
  );
  const reconciled = await api(`${articleId}/publication/reconcile`, 'POST');
  assert.equal(reconciled.body.state, 'QUEUED');
  assert.equal(reconciled.body.postId, wpPostId);
  assert.equal(reconciled.body.uploadedImages, 1);
  for (let attempt = 0; attempt < 60; attempt++) {
    job = (await api(`${articleId}/publication`)).body;
    if (job.state === 'PUBLISHED') break;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  assert.equal(job.state, 'PUBLISHED');
  assert.equal(job.postId, wpPostId);
  assert.equal(
    (await wordpress(`posts?slug=sogang-article-${articleId}&context=edit`))
      .length,
    1,
  );
  assert.equal(
    (
      await wordpress(
        `media?slug=sogang-image-${articleId}-${imageId}&context=edit`,
      )
    ).length,
    1,
  );
  pass(
    'expired worker becomes UNKNOWN; reconciliation recovers the existing draft and image without duplicates',
  );
  await connection.query(
    'UPDATE "Publication" SET "state"=\'UNKNOWN\', "phase"=\'PUBLISH\' WHERE "articleId"=$1',
    [articleId],
  );
  await connection.query(
    'UPDATE "Article" SET "status"=\'UPLOAD_UNKNOWN\' WHERE "id"=$1',
    [articleId],
  );
  const confirmed = await api(`${articleId}/publication/reconcile`, 'POST');
  assert.equal(confirmed.body.state, 'PUBLISHED');
  assert.equal(confirmed.body.postId, wpPostId);
  pass('lost final publish response resolves to the already published post');
  await fs.writeFile(
    path.join(workRoot, 'publication-verification-result.json'),
    JSON.stringify(
      { success: true, checks, previewUrl: published.link, keptPost: keepPost },
      null,
      2,
    ),
  );
  console.log(
    JSON.stringify({
      success: true,
      previewUrl: published.link,
      keptPost: keepPost,
    }),
  );
} catch (error) {
  console.error(
    error instanceof Error ? error.message : 'Publication verification failed.',
  );
  process.exitCode = 1;
} finally {
  if (server && server.exitCode === null) {
    const exited = once(server, 'exit');
    server.kill();
    await exited;
  }
  await connection?.end();
  if (databaseCreated)
    await admin.query(`DROP DATABASE "${databaseName}" WITH (FORCE)`);
  if (developmentFingerprint)
    assert.equal(
      await fingerprint(),
      developmentFingerprint,
      'Existing development articles changed.',
    );
  await admin.end();
  if (!keepPost) {
    if (wpPostId) await wordpress(`posts/${wpPostId}?force=true`, 'DELETE');
    for (const id of wpMediaIds)
      await wordpress(`media/${id}?force=true`, 'DELETE');
  }
  const cleanupTarget = path.resolve(storageRoot);
  const checked = path.relative(workRoot, cleanupTarget);
  assert.ok(checked && !checked.startsWith('..') && !path.isAbsolute(checked));
  await fs.rm(cleanupTarget, { recursive: true, force: true });
}
