-- Preserve article content and review versions while adding source classification.
CREATE TYPE "ArticleCategory" AS ENUM ('NEWS','PEOPLE','RESEARCH','UNKNOWN');
ALTER TABLE "Article" ADD COLUMN "sourceBoardId" VARCHAR(30), ADD COLUMN "category" "ArticleCategory" NOT NULL DEFAULT 'UNKNOWN';
CREATE INDEX "Article_category_status_id_idx" ON "Article"("category","status","id");
CREATE TYPE "CollectionBatchState" AS ENUM ('DISCOVERING','READY','COLLECTING','COMPLETED','PARTIAL','FAILED','CANCELLED');
CREATE TYPE "CollectionItemState" AS ENUM ('PENDING','RUNNING','EXTRACTED','DATABASE','FAILED','SKIPPED');
CREATE TABLE "CollectionBatch" (
 "id" UUID PRIMARY KEY, "startDate" VARCHAR(10) NOT NULL, "endDate" VARCHAR(10) NOT NULL,
 "categories" "ArticleCategory"[] NOT NULL, "state" "CollectionBatchState" NOT NULL DEFAULT 'DISCOVERING',
 "scanCategory" INTEGER NOT NULL DEFAULT 0, "scanPage" INTEGER NOT NULL DEFAULT 1, "scannedPages" INTEGER NOT NULL DEFAULT 0,
 "discoveryComplete" BOOLEAN NOT NULL DEFAULT false, "cancelRequested" BOOLEAN NOT NULL DEFAULT false,
 "owner" UUID, "leaseUntil" TIMESTAMPTZ(3), "errorCode" VARCHAR(100), "errorMessage" VARCHAR(500),
 "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMPTZ(3) NOT NULL
);
CREATE INDEX "CollectionBatch_state_createdAt_idx" ON "CollectionBatch"("state","createdAt");
CREATE TABLE "CollectionBatchItem" (
 "batchId" UUID NOT NULL REFERENCES "CollectionBatch"("id") ON DELETE CASCADE ON UPDATE CASCADE,
 "sourceId" VARCHAR(30) NOT NULL, "sourceUrl" VARCHAR(2048) NOT NULL, "titleKo" TEXT NOT NULL,
 "category" "ArticleCategory" NOT NULL, "publishedAt" TIMESTAMPTZ(3), "state" "CollectionItemState" NOT NULL DEFAULT 'PENDING',
 "articleId" UUID, "errorCode" VARCHAR(100), "errorMessage" VARCHAR(500), PRIMARY KEY ("batchId","sourceId")
);
CREATE INDEX "CollectionBatchItem_batchId_state_sourceId_idx" ON "CollectionBatchItem"("batchId","state","sourceId");
