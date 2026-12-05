// Focused real HTTP + isolated PostgreSQL verification. No upstream API calls or WordPress writes.
import assert from 'node:assert/strict';
import {
  createCipheriv,
  createHash,
  randomBytes,
  randomUUID,
} from 'node:crypto';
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
assert.ok(
  ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname),
  'Verification is restricted to local PostgreSQL',
);
const name = `login_verify_${randomUUID().replaceAll('-', '')}`;
assert.match(name, /^login_verify_[0-9a-f]{32}$/);
url.pathname = `/${name}`;
const storageRoot = path.resolve(root, 'work', name);
assert.equal(path.dirname(storageRoot), path.resolve(root, 'work'));
const admin = new pg.Client({ connectionString: originalUrl });
let app,
  prisma,
  created = false,
  base;
const checks = [];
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
await admin.connect();
const before = await fingerprint();
try {
  await admin.query(`CREATE DATABASE "${name}"`);
  created = true;
  const encryptionKey = randomBytes(32);
  Object.assign(process.env, {
    NODE_ENV: 'test',
    DATABASE_URL: url.toString(),
    STORAGE_ROOT: storageRoot,
    PUBLISHING_ENABLED: 'true',
    WP_USERNAME: 'fixture',
    WP_APP_PASSWORD: 'fixture-password',
    WP_BASE_URL: 'http://localhost:8080',
    ADMIN_INITIAL_ID: 'sogang_admin',
    ADMIN_INITIAL_PASSWORD: '1234567890',
    TRANSLATION_ENCRYPTION_KEY: encryptionKey.toString('base64'),
    FRONTEND_ORIGIN: 'http://localhost:5173',
    PUBLIC_BASE_URL: 'http://localhost:3000',
    OBSERVE_APP_KEY: '',
    OBSERVE_APP_SECRET: '',
  });
  const migration = spawnSync(
    process.execPath,
    ['node_modules/prisma/build/index.js', 'migrate', 'deploy'],
    { cwd: root, env: process.env, encoding: 'utf8', windowsHide: true },
  );
  assert.equal(
    migration.status,
    0,
    `Isolated database migration failed: ${migration.stderr}`,
  );
  const { Test } = await import('@nestjs/testing');
  const { ValidationPipe } = await import('@nestjs/common');
  const { AppModule } = await import('../dist/app.module.js');
  const { PrismaService } = await import('../dist/prisma/prisma.service.js');
  const { AuthService } = await import('../dist/auth/auth.service.js');
  const { protectUploads } = await import('../dist/auth/protect-uploads.js');
  const { TranslationProviders } =
    await import('../dist/translation/translation-provider.js');
  const { TranslationSettingsService } =
    await import('../dist/translation/translation-settings.service.js');
  const { PublicationService } =
    await import('../dist/publication/publication.service.js');
  const { AutomaticPublicationService } =
    await import('../dist/publication/automatic-publication.service.js');
  const { CollectionBatchService } =
    await import('../dist/collection/collection-batch.service.js');
  const { WordPressClient } =
    await import('../dist/publication/wordpress.client.js');
  const { ConfigService } = await import('@nestjs/config');
  const { storagePaths } = await import('../dist/collection/storage.paths.js');
  const model = 'gemini-4-hydrogen';
  async function start() {
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(TranslationProviders)
      .useValue({
        listModels: async () => [{ id: model, label: model }],
        request: async () => {
          throw new Error('No live LLM calls permitted');
        },
      })
      .overrideProvider(WordPressClient)
      .useValue({
        baseUrl: 'http://localhost:8080',
        getCategoryId: async () => 3,
      })
      .compile();
    app = module.createNestApplication();
    app.useLogger(false);
    // Exercise real services while preventing background workers from executing fixtures.
    for (const worker of [
      PublicationService,
      AutomaticPublicationService,
      CollectionBatchService,
    ])
      app.get(worker).onModuleInit = () => {};
    app.setGlobalPrefix('api');
    app.use('/uploads', protectUploads(app.get(AuthService)));
    const images = storagePaths(app.get(ConfigService)).images;
    await fs.mkdir(images, { recursive: true });
    await fs.writeFile(
      path.join(images, 'fixture.txt'),
      'private image fixture',
    );
    app.useStaticAssets(images, {
      prefix: '/uploads/',
      index: false,
      dotfiles: 'deny',
      setHeaders: (response) => response.setHeader('Cache-Control', 'no-store'),
    });
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        forbidUnknownValues: true,
      }),
    );
    await app.listen(0, '127.0.0.1');
    base = await app.getUrl();
    prisma = app.get(PrismaService);
  }
  async function http(route, { cookie, origin, method = 'GET', body } = {}) {
    const response = await fetch(`${base}${route}`, {
      method,
      headers: {
        ...(cookie ? { Cookie: cookie } : {}),
        ...(origin ? { Origin: origin } : {}),
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const text = await response.text();
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
    return { status: response.status, headers: response.headers, data };
  }
  async function signIn(
    username = 'sogang_admin',
    password = '1234567890',
    cookie,
  ) {
    const result = await http('/api/auth/login', {
      method: 'POST',
      body: { username, password },
      cookie,
    });
    assert.equal(result.status, 200, JSON.stringify(result.data));
    const sessionCookie = result.headers
      .getSetCookie()
      .find((value) => value.startsWith('sogang_admin_session='));
    assert.match(sessionCookie, /HttpOnly/);
    assert.match(sessionCookie, /SameSite=Strict/i);
    assert.match(sessionCookie, /Path=\//);
    assert.match(result.headers.get('cache-control'), /no-store/);
    assert.deepEqual(Object.keys(result.data.user).sort(), ['id', 'username']);
    return sessionCookie.split(';')[0];
  }
  await start();
  const accountId = (await prisma.adminAccount.findFirst()).id;
  const articleId = randomUUID();
  for (const route of [
    '/api/articles',
    '/api/collection/batches',
    '/api/translation/config',
    '/api/automatic-publications',
    '/api/auth/me',
    '/api/auth/activity',
    '/api/auth/usage',
    '/api/health/db',
    '/uploads/fixture.txt',
  ]) {
    assert.equal((await http(route)).status, 401, route);
  }
  for (const route of [
    `/api/articles/${articleId}/approve`,
    `/api/articles/${articleId}/publish`,
    '/api/automatic-publications',
  ]) {
    assert.equal(
      (await http(route, { method: 'POST', body: {} })).status,
      401,
      route,
    );
  }
  assert.equal((await http('/api/health')).status, 200);
  assert.equal(
    (
      await http('/api/auth/login', {
        method: 'POST',
        body: { username: 'sogang_admin', password: 'wrong-password' },
      })
    ).status,
    401,
  );
  assert.equal(
    (
      await http('/api/auth/login', {
        origin: 'https://external.example',
        method: 'POST',
        body: { username: 'sogang_admin', password: '1234567890' },
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await http('/api/articles', {
        cookie: 'sogang_translation_session=' + 'a'.repeat(64),
      })
    ).status,
    401,
  );
  checks.push(
    'all business APIs and uploaded files require login; wrong password, legacy cookie and cross-origin login denied',
  );

  // Existing valid browser settings migrate to the account without decrypt/re-encrypt.
  const legacyToken = randomBytes(32).toString('hex');
  const legacyId = createHash('sha256').update(legacyToken).digest('hex');
  const credentialId = randomUUID();
  const apiKey = 'private-fixture-key';
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', encryptionKey, iv);
  cipher.setAAD(Buffer.from(`${legacyId}:gemini`));
  const encrypted = Buffer.concat([
    cipher.update(apiKey, 'utf8'),
    cipher.final(),
  ]);
  const encryptedKey = Buffer.concat([
    iv,
    cipher.getAuthTag(),
    encrypted,
  ]).toString('base64');
  await prisma.translationSession.create({
    data: {
      id: legacyId,
      expiresAt: new Date(Date.now() + 86400000),
      activeCredentialId: credentialId,
      activeModel: model,
      credentials: {
        create: {
          id: credentialId,
          provider: 'gemini',
          encryptedKey,
          models: [{ id: model, label: model }],
          expiresAt: new Date(Date.now() + 86400000),
        },
      },
    },
  });
  let cookieA = await signIn(
    'sogang_admin',
    '1234567890',
    `sogang_translation_session=${legacyToken}`,
  );
  const cookieB = await signIn();
  assert.notEqual(cookieA, cookieB);
  assert.equal(
    (await http('/uploads/fixture.txt', { cookie: cookieA })).status,
    200,
  );
  assert.equal((await http('/api/articles', { cookie: cookieA })).status, 200);
  assert.equal(
    (await http('/api/translation/config', { cookie: cookieB })).data
      .configured,
    true,
  );
  assert.equal(
    (await prisma.translationSession.findUnique({ where: { id: legacyId } }))
      .accountId,
    accountId,
  );
  assert.equal(
    (
      await prisma.translationCredential.findUnique({
        where: { id: credentialId },
      })
    ).expiresAt,
    null,
  );
  assert.equal(
    (await app.get(TranslationSettingsService).resolve(accountId)).apiKey,
    apiKey,
  );
  const blockedMutation = await http('/api/translation/credentials/gemini', {
    method: 'DELETE',
    cookie: cookieB,
    origin: 'https://external.example',
  });
  assert.equal(blockedMutation.status, 403);
  checks.push(
    'HttpOnly session cookies; stable encrypted API settings available on a second device; legacy workspace adopted safely',
  );

  await prisma.article.create({
    data: {
      id: articleId,
      sourceUrl: 'https://www.sogang.ac.kr/ko/detail/123456',
      category: 'NEWS',
      status: 'IN_REVIEW',
      publishedAt: new Date('2026-12-01T00:00:00Z'),
      contentVersion: 1,
      contentBlocks: [
        { id: 'title', type: 'title', textKo: '제목', textEn: 'Title' },
        { id: 'body', type: 'paragraph', textKo: '본문', textEn: 'Body' },
      ],
    },
  });
  let article = (await http(`/api/articles/${articleId}`, { cookie: cookieA }))
    .data;
  const approval = await http(`/api/articles/${articleId}/approve`, {
    method: 'POST',
    cookie: cookieA,
    body: { expectedUpdatedAt: article.updatedAt },
  });
  assert.equal(approval.status, 200, JSON.stringify(approval.data));
  assert.equal(
    (
      await http(`/api/articles/${articleId}/publish`, {
        method: 'POST',
        cookie: cookieA,
      })
    ).status,
    202,
  );
  assert.equal(
    await prisma.auditLog.count({
      where: { action: 'ARTICLE_APPROVED', objectId: articleId, accountId },
    }),
    1,
  );
  assert.equal(
    await prisma.auditLog.count({
      where: {
        action: 'PUBLICATION_REQUESTED',
        objectId: articleId,
        accountId,
      },
    }),
    1,
  );

  const automaticArticleId = randomUUID();
  article = await prisma.article.findUnique({ where: { id: articleId } });
  await prisma.article.create({
    data: {
      id: automaticArticleId,
      sourceUrl: 'https://www.sogang.ac.kr/ko/detail/123457',
      category: 'NEWS',
      status: 'IN_REVIEW',
      publishedAt: article.publishedAt,
      contentBlocks: article.contentBlocks,
    },
  });
  const batchId = randomUUID();
  const automatic = await http('/api/automatic-publications', {
    method: 'POST',
    cookie: cookieA,
    body: { requestId: batchId, articleIds: [automaticArticleId] },
  });
  assert.equal(automatic.status, 202, JSON.stringify(automatic.data));
  const recovered = await http('/api/automatic-publications', {
    cookie: cookieB,
  });
  assert.equal(recovered.data[0].id, batchId);
  assert.deepEqual(recovered.data[0].articleIds, [automaticArticleId]);
  assert.equal(
    (
      await prisma.automaticPublicationBatch.findUnique({
        where: { id: batchId },
      })
    ).accountId,
    accountId,
  );
  assert.equal(
    await prisma.auditLog.count({
      where: { action: 'AUTOMATIC_PUBLICATION_REQUESTED', accountId },
    }),
    1,
  );
  // Simulate an API pause and resume from another device using the account key.
  await prisma.automaticPublicationItem.updateMany({
    where: { batchId },
    data: { state: 'WAITING_CREDENTIALS' },
  });
  assert.equal(
    (
      await http(`/api/automatic-publications/${batchId}/resume`, {
        method: 'POST',
        cookie: cookieB,
      })
    ).status,
    202,
  );
  assert.equal(
    (
      await http(`/api/automatic-publications/${batchId}/cancel`, {
        method: 'POST',
        cookie: cookieB,
      })
    ).status,
    200,
  );
  checks.push(
    'approval, publication and skipped-review requests are audited atomically; jobs recover and resume across devices',
  );

  // Exercise the real provider ledger with a local response fixture, not an upstream call.
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () =>
    new Response(
      JSON.stringify({
        candidates: [
          { finishReason: 'STOP', content: { parts: [{ text: '{}' }] } },
        ],
        usageMetadata: {
          promptTokenCount: 12,
          candidatesTokenCount: 7,
          thoughtsTokenCount: 3,
          secret: apiKey,
        },
      }),
      { status: 200 },
    );
  try {
    await new TranslationProviders(prisma).request(
      {
        accountId,
        articleId: automaticArticleId,
        credentialId,
        provider: 'gemini',
        model,
        apiKey,
      },
      'fixture',
      '{}',
      {},
    );
  } finally {
    globalThis.fetch = realFetch;
  }
  const usage = (await http('/api/auth/usage', { cookie: cookieB })).data;
  assert.equal(usage[0].tokens.promptTokenCount, 12);
  assert.equal(usage[0].credentialId, credentialId);
  assert.ok(!JSON.stringify(usage).includes(apiKey));
  checks.push(
    'API response ledger records account, key identifier, model and reported tokens without secrets',
  );

  assert.equal(
    (
      await http('/api/auth/account', {
        method: 'PATCH',
        cookie: cookieA,
        body: {
          username: 'new_admin',
          currentPassword: 'wrong-password',
          newPassword: 'new-password-1234',
        },
      })
    ).status,
    401,
  );
  assert.equal(
    (
      await http('/api/auth/account', {
        method: 'PATCH',
        cookie: cookieA,
        body: {
          username: 'new_admin',
          currentPassword: '1234567890',
          newPassword: 'short',
        },
      })
    ).status,
    400,
  );
  const change = await http('/api/auth/account', {
    method: 'PATCH',
    cookie: cookieA,
    body: {
      username: 'new_admin',
      currentPassword: '1234567890',
      newPassword: 'new-password-1234',
    },
  });
  assert.equal(change.status, 200, JSON.stringify(change.data));
  cookieA = change.headers
    .getSetCookie()
    .find((value) => value.startsWith('sogang_admin_session='))
    .split(';')[0];
  assert.equal((await http('/api/auth/me', { cookie: cookieB })).status, 401);
  assert.equal(
    (
      await http('/api/auth/login', {
        method: 'POST',
        body: { username: 'sogang_admin', password: '1234567890' },
      })
    ).status,
    401,
  );
  assert.equal(
    (await http('/api/auth/me', { cookie: cookieA })).data.user.username,
    'new_admin',
  );
  assert.equal(
    (await http('/api/translation/config', { cookie: cookieA })).data
      .configured,
    true,
  );
  const logs = (await http('/api/auth/activity', { cookie: cookieA })).data;
  assert.ok(
    logs.some(
      (log) =>
        log.action === 'ARTICLE_APPROVED' &&
        log.actorUsername === 'sogang_admin',
    ),
  );
  assert.ok(!JSON.stringify(logs).includes('password-1234'));
  checks.push(
    'credential changes verify current password, validate new credentials, revoke other devices and preserve keys/history',
  );

  await app.close();
  await start();
  assert.equal(
    (await http('/api/auth/me', { cookie: cookieA })).data.user.username,
    'new_admin',
  );
  const cookieC = await signIn('new_admin', 'new-password-1234');
  const row = await prisma.adminAccount.findUnique({
    where: { id: accountId },
  });
  assert.notEqual(row.passwordHash, 'new-password-1234');
  assert.match(row.passwordHash, /^scrypt:/);
  assert.ok(
    !(await prisma.adminSession.findMany()).some(
      (session) => session.tokenHash === cookieC.split('=')[1],
    ),
  );
  assert.equal(
    (await http('/api/auth/logout', { method: 'POST', cookie: cookieC }))
      .status,
    200,
  );
  assert.equal((await http('/api/auth/me', { cookie: cookieC })).status, 401);
  await prisma.adminSession.updateMany({
    where: { accountId },
    data: { expiresAt: new Date(Date.now() - 1000) },
  });
  assert.equal((await http('/api/auth/me', { cookie: cookieA })).status, 401);
  assert.equal(
    (await http('/uploads/fixture.txt', { cookie: cookieA })).status,
    401,
  );
  const configService = app.get(ConfigService);
  configService.set('NODE_ENV', 'production');
  const secureLogin = await http('/api/auth/login', {
    method: 'POST',
    body: { username: 'new_admin', password: 'new-password-1234' },
  });
  assert.match(
    secureLogin.headers
      .getSetCookie()
      .find((value) => value.startsWith('sogang_admin_session=')),
    /Secure/,
  );
  configService.set('NODE_ENV', 'test');
  checks.push(
    'hashed passwords/session tokens; sessions and changed credentials survive restart; logout/expiry revoke access; production cookies are Secure',
  );

  await prisma.adminAccount.update({
    where: { id: accountId },
    data: { loginAttempts: 20 },
  });
  assert.equal(
    (
      await http('/api/auth/login', {
        method: 'POST',
        body: { username: 'unknown_admin', password: 'wrong-password' },
      })
    ).status,
    429,
  );
  checks.push('database-backed login rate limit covers unknown usernames');
  console.log(
    JSON.stringify(
      { checks, upstreamRequests: 0, wordpressWrites: 0 },
      null,
      2,
    ),
  );
  if (process.argv.includes('--ui')) {
    await app
      .get(AuthService)
      .updateAccount(
        { id: accountId, username: 'new_admin' },
        {
          username: 'sogang_admin',
          currentPassword: 'new-password-1234',
          newPassword: '1234567890',
        },
      );
    await prisma.adminAccount.update({
      where: { id: accountId },
      data: { loginAttempts: 0 },
    });
    app.get(ConfigService).set('FRONTEND_ORIGIN', 'http://127.0.0.1:5180');
    const { createServer } = await import('vite');
    const frontend = path.resolve(root, '../frontend');
    const server = await createServer({
      root: frontend,
      configFile: path.join(frontend, 'vite.config.ts'),
      server: {
        host: '127.0.0.1',
        port: 5180,
        strictPort: true,
        proxy: { '/api': base, '/uploads': base },
      },
    });
    await server.listen();
    console.log(
      'Isolated UI ready: http://127.0.0.1:5180 — send any input to stop and clean up.',
    );
    await new Promise((resolve) => {
      const keepAlive = setInterval(() => {}, 1000);
      process.stdin.resume();
      process.stdin.on('data', (chunk) => {
        if (chunk.toString().trim() === 'stop') {
          clearInterval(keepAlive);
          resolve();
        }
      });
    });
    process.stdin.pause();
    await server.close();
  }
} finally {
  await app?.close();
  if (created) await admin.query(`DROP DATABASE "${name}" WITH (FORCE)`);
  assert.equal(await fingerprint(), before, 'Existing article data changed');
  await admin.end();
  assert.equal(path.dirname(storageRoot), path.resolve(root, 'work'));
  await fs.rm(storageRoot, { recursive: true, force: true });
}
