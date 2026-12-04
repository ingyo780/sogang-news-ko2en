CREATE TYPE "CollectionOrigin" AS ENUM ('EXTRACTED', 'DATABASE', 'LEGACY');
CREATE TABLE "CollectionHistory" (
  "articleId" UUID NOT NULL,
  "titleKo" TEXT NOT NULL,
  "firstCollectedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lastCollectedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "origin" "CollectionOrigin" NOT NULL DEFAULT 'EXTRACTED',
  CONSTRAINT "CollectionHistory_pkey" PRIMARY KEY ("articleId"),
  CONSTRAINT "CollectionHistory_articleId_fkey" FOREIGN KEY ("articleId") REFERENCES "Article"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "CollectionHistory_lastCollectedAt_articleId_idx" ON "CollectionHistory"("lastCollectedAt", "articleId");

-- Preserve the known initial save date, without inventing past collection events.
INSERT INTO "CollectionHistory" ("articleId", "titleKo", "firstCollectedAt", "lastCollectedAt", "origin")
SELECT article."id",
  COALESCE((SELECT string_agg(block.value->>'textKo', E'\n' ORDER BY block.ordinality)
    FROM jsonb_array_elements(CASE WHEN jsonb_typeof(article."contentBlocks") = 'array' THEN article."contentBlocks" ELSE '[]'::jsonb END) WITH ORDINALITY AS block(value, ordinality)
    WHERE block.value->>'type' = 'title'), '제목 없는 기사'),
  article."createdAt", article."createdAt", 'LEGACY'
FROM "Article" AS article;

ALTER TABLE "Publication" ADD COLUMN "completedAt" TIMESTAMPTZ(3);
UPDATE "Publication" SET "completedAt" = "updatedAt" WHERE "state" = 'PUBLISHED';
