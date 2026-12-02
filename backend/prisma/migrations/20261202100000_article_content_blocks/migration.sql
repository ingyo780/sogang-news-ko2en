BEGIN;

CREATE TYPE "ArticleStatus" AS ENUM (
  'COLLECTED', 'TRANSLATING', 'TRANSLATION_FAILED', 'NEEDS_CONFIRMATION',
  'IN_REVIEW', 'APPROVED', 'REJECTED', 'PUBLISHING', 'PUBLISHED',
  'UPLOAD_FAILED', 'UPLOAD_UNKNOWN'
);

ALTER TABLE "Article"
  ADD COLUMN "contentBlocks" JSONB,
  ADD COLUMN "authorName" VARCHAR(200),
  ADD COLUMN "status" "ArticleStatus" NOT NULL DEFAULT 'COLLECTED',
  ADD COLUMN "publishedUrl" VARCHAR(2048);

UPDATE "Article"
SET "contentBlocks" = jsonb_build_array(
  jsonb_build_object(
    'id', "id"::text || '-title', 'type', 'title',
    'textKo', "titleKo", 'textEn', NULL
  ),
  jsonb_build_object(
    'id', "id"::text || '-paragraph-1', 'type', 'paragraph',
    'textKo', "bodyKo", 'textEn', NULL
  )
);

ALTER TABLE "Article"
  ALTER COLUMN "contentBlocks" SET NOT NULL,
  DROP COLUMN "titleKo",
  DROP COLUMN "bodyKo";

CREATE TABLE "ArticleImage" (
  "id" VARCHAR(100) NOT NULL,
  "articleId" UUID NOT NULL,
  "sourceUrl" VARCHAR(2048) NOT NULL,
  "url" VARCHAR(2048) NOT NULL,
  "captionKo" TEXT,
  "captionEn" TEXT,
  "href" VARCHAR(2048),
  "position" INTEGER NOT NULL,
  CONSTRAINT "ArticleImage_pkey" PRIMARY KEY ("articleId", "id"),
  CONSTRAINT "ArticleImage_articleId_fkey" FOREIGN KEY ("articleId")
    REFERENCES "Article"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "ArticleImage_articleId_position_key"
  ON "ArticleImage"("articleId", "position");

COMMIT;
