// Local-only migration for already published posts. Default is a read-only preview.
import assert from 'node:assert/strict';
import { config } from 'dotenv';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
config({
  path: fileURLToPath(new URL('../.env', import.meta.url)),
  quiet: true,
});
const base = new URL(process.env.WP_BASE_URL);
assert.ok(
  ['localhost', '127.0.0.1', '[::1]'].includes(base.hostname),
  'Only local WordPress is supported.',
);
const apply = process.argv.includes('--apply');
const authorization = `Basic ${Buffer.from(`${process.env.WP_USERNAME}:${process.env.WP_APP_PASSWORD}`).toString('base64')}`;
async function wp(endpoint, body) {
  const [route, query] = endpoint.split('?');
  const url = new URL(base);
  url.searchParams.set('rest_route', `/wp/v2/${route}`);
  for (const [key, value] of new URLSearchParams(query))
    url.searchParams.append(key, value);
  const response = await fetch(url, {
    method: body ? 'POST' : 'GET',
    redirect: 'error',
    headers: {
      Authorization: authorization,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(15000),
  });
  assert.ok(response.ok, `WordPress returned ${response.status}`);
  return response.json();
}
const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
try {
  const slugs = {
    NEWS: 'sogang-news',
    PEOPLE: 'sogang-people',
    RESEARCH: 'research-highlights',
  };
  const mapping = {};
  for (const [category, slug] of Object.entries(slugs)) {
    const rows = await wp(`categories?slug=${slug}&hide_empty=false`);
    assert.equal(rows.length, 1, 'Initialize WordPress categories first.');
    mapping[category] = rows[0].id;
  }
  const rows = (
    await client.query(
      'SELECT a."id",a."category",p."postId",p."targetUrl" FROM "Article" a JOIN "Publication" p ON p."articleId"=a."id" WHERE p."state"=\'PUBLISHED\' AND a."category"<>\'UNKNOWN\'',
    )
  ).rows;
  let changed = 0;
  for (const row of rows) {
    assert.equal(row.targetUrl, base.origin, 'Publication target changed.');
    const post = await wp(`posts/${row.postId}?context=edit`);
    assert.equal(post.status, 'publish');
    const expected = mapping[row.category];
    assert.ok(Array.isArray(post.categories));
    if (
      post.categories.includes(expected) &&
      !post.categories.some(
        (id) => Object.values(mapping).includes(id) && id !== expected,
      )
    )
      continue;
    changed++;
    if (apply) {
      const categories = [
        ...post.categories.filter((id) => !Object.values(mapping).includes(id)),
        expected,
      ];
      const updated = await wp(`posts/${row.postId}`, { categories });
      assert.ok(updated.categories.includes(expected));
      assert.equal(
        updated.date_gmt,
        post.date_gmt,
        'Existing publication date changed.',
      );
      assert.equal(
        updated.content.raw,
        post.content.raw,
        'Existing content changed.',
      );
    }
  }
  console.log(
    JSON.stringify({
      apply,
      posts: rows.length,
      classificationUpdates: changed,
    }),
  );
} finally {
  await client.end();
}
