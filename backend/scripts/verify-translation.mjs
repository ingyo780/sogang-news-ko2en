import { loginAdministrator } from './admin-session.mjs';
// Uses the running backend. One untranslated public article, one paid API request.
// Explicitly connects backend/.env's key through the browser-session API.
// Credentials and the session cookie are never printed or included in reports.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config as loadEnvironment } from 'dotenv';

loadEnvironment({
  path: fileURLToPath(new URL('../.env', import.meta.url)),
  quiet: true,
});
const provider = process.env.TRANSLATION_VERIFY_PROVIDER ?? 'openai';
assert.ok(['openai', 'gemini', 'claude'].includes(provider));
const apiKey =
  provider === 'openai'
    ? process.env.OPENAI_API_KEY
    : provider === 'gemini'
      ? process.env.GEMINI_API_KEY
      : (process.env.ANTHROPIC_API_KEY ?? process.env.CLAUDE_API_KEY);
assert.ok(apiKey, 'Configure the selected provider key in backend/.env.');
let cookie = '';

const origin = process.env.TRANSLATION_VERIFY_ORIGIN ?? 'http://127.0.0.1:3000';
const sourceUrl =
  process.env.TRANSLATION_VERIFY_URL ??
  'https://www.sogang.ac.kr/ko/detail/551968';
async function api(route, options) {
  const response = await fetch(`${origin}/api/${route}`, {
    ...options,
    headers: { ...options?.headers, ...(cookie ? { Cookie: cookie } : {}) },
    signal: AbortSignal.timeout(210000),
  });
  const setCookie = response.headers.get('set-cookie');
  if (setCookie) cookie = setCookie.split(';')[0];
  const body = await response.json();
  if (!response.ok)
    throw new Error(
      `${response.status} ${body.code ?? ''}: ${typeof body.message === 'string' ? body.message : 'Request failed'}`,
    );
  return body;
}
cookie = await loginAdministrator(origin);
const connected = await api('translation/credentials', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ provider, apiKey }),
});
const connection = connected.providers.find((entry) => entry.id === provider);
const preferred =
  provider === 'openai'
    ? (process.env.OPENAI_MODEL ?? 'gpt-6.2-sol')
    : provider === 'gemini'
      ? 'gemini-4-hydrogen'
      : connection.models[0].id;
const model =
  connection.models.find((entry) => entry.id === preferred)?.id ??
  connection.models[0].id;
const config = await api('translation/config', {
  method: 'PATCH',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ credentialId: connection.credentialId, model }),
});
console.log(JSON.stringify({ phase: 'configured', model: config.model }));
const article = await api('articles/collect', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ url: sourceUrl }),
});
const hasTranslation = article.contentBlocks.some(
  (block) => block.type !== 'image' && block.textEn,
);
if (hasTranslation) {
  console.log(
    JSON.stringify({
      skipped: true,
      reason: 'Existing translation preserved; no additional API request made.',
      articleId: article.id,
      viewPath: `/articles/${article.id}`,
    }),
  );
  process.exit(0);
}
const textBlocks = article.contentBlocks.filter(
  (block) => block.type !== 'image',
);
const captions = article.images.filter((image) => image.captionKo?.trim());
console.log(
  JSON.stringify({
    phase: 'translating',
    articleId: article.id,
    textBlocks: textBlocks.length,
    captions: captions.length,
  }),
);
const translated = await api(`articles/${article.id}/translate`, {
  method: 'POST',
});
// 미확인 항목이 있으면 NEEDS_CONFIRMATION, 없으면 IN_REVIEW
assert.equal(
  translated.status,
  translated.reviewIssues.some((issue) => !issue.resolved)
    ? 'NEEDS_CONFIRMATION'
    : 'IN_REVIEW',
);
assert.ok(
  translated.reviewIssues.every(
    (issue) =>
      typeof issue.resolved === 'boolean' && /^(text|image):/.test(issue.key),
  ),
);
assert.deepEqual(
  translated.contentBlocks.map(({ type, id, imageId, textKo }) => ({
    type,
    id,
    imageId,
    textKo,
  })),
  article.contentBlocks.map(({ type, id, imageId, textKo }) => ({
    type,
    id,
    imageId,
    textKo,
  })),
);
for (const block of translated.contentBlocks)
  if (block.type !== 'image')
    assert.ok(typeof block.textEn === 'string' && block.textEn.trim());
assert.equal(translated.images.length, article.images.length);
for (const original of article.images) {
  const image = translated.images.find((item) => item.id === original.id);
  assert.ok(image);
  for (const key of ['sourceUrl', 'url', 'captionKo', 'href'])
    assert.equal(image[key], original[key]);
  if (original.captionKo?.trim()) assert.ok(image.captionEn?.trim());
}
assert.equal(translated.sourceUrl, article.sourceUrl);
assert.equal(translated.publishedAt, article.publishedAt);
assert.equal(translated.publishedUrl, null);
const saved = await api(`articles/${article.id}`);
assert.deepEqual(saved, translated);
const report = {
  success: true,
  model: config.model,
  articleId: article.id,
  sourceUrl: article.sourceUrl,
  textBlocks: textBlocks.length,
  captions: captions.length,
  state: saved.status,
  viewPath: `/articles/${article.id}`,
  checkedAt: new Date().toISOString(),
  article: saved,
};
const work = fileURLToPath(new URL('../work/', import.meta.url));
await fs.mkdir(work, { recursive: true });
await fs.writeFile(
  path.join(work, 'translation-verification-result.json'),
  JSON.stringify(report, null, 2),
);
console.log(
  JSON.stringify({
    success: true,
    model: report.model,
    articleId: report.articleId,
    textBlocks: report.textBlocks,
    captions: report.captions,
    state: report.state,
    viewPath: report.viewPath,
  }),
);
