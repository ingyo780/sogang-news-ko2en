import { config } from 'dotenv';
import { readFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
const root = fileURLToPath(new URL('../', import.meta.url));
config({ path: join(root, '.env'), quiet: true });
const sources = join(
  resolve(root, process.env.STORAGE_ROOT ?? 'storage'),
  'sources',
);
const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
try {
  const rows = (
    await client.query(
      'SELECT "id","sourceUrl" FROM "Article" WHERE "category"=\'UNKNOWN\' AND "sourceBoardId" IS NULL',
    )
  ).rows;
  let restored = 0;
  for (const row of rows) {
    if (!/^[0-9a-f-]{36}$/i.test(row.id)) continue;
    let source;
    try {
      source = JSON.parse(
        await readFile(join(sources, `${row.id}.json`), 'utf8'),
      );
    } catch {
      continue;
    }
    if (!source || typeof source !== 'object') continue;
    const category = { 143: 'NEWS', 610: 'PEOPLE', 58: 'RESEARCH' }[
      source.sourceBoardId
    ];
    if (!category || source.sourceUrl !== row.sourceUrl) continue;
    const result = await client.query(
      'UPDATE "Article" SET "category"=$2::"ArticleCategory","sourceBoardId"=$3 WHERE "id"=$1 AND "sourceUrl"=$4 AND "category"=\'UNKNOWN\' AND "sourceBoardId" IS NULL',
      [row.id, category, String(source.sourceBoardId), row.sourceUrl],
    );
    restored += result.rowCount;
  }
  console.log(
    JSON.stringify({
      classificationRestored: restored,
      unclassified: rows.length - restored,
    }),
  );
} finally {
  await client.end();
}
