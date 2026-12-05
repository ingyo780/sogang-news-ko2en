ALTER TABLE "CollectionBatch" ADD COLUMN "autoCollect" BOOLEAN NOT NULL DEFAULT false;
CREATE TYPE "PublicationReviewMode" AS ENUM ('MANUAL', 'SKIPPED');
ALTER TABLE "Publication" ADD COLUMN "reviewMode" "PublicationReviewMode" NOT NULL DEFAULT 'MANUAL';
CREATE TYPE "AutomaticPublicationState" AS ENUM ('QUEUED', 'RUNNING', 'PUBLISHING', 'PUBLISHED', 'FAILED', 'UNKNOWN');
CREATE TABLE "AutomaticPublicationBatch" (
  "id" UUID NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "AutomaticPublicationBatch_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "AutomaticPublicationItem" (
  "id" UUID NOT NULL,
  "batchId" UUID NOT NULL,
  "articleId" UUID NOT NULL,
  "position" INTEGER NOT NULL,
  "expectedUpdatedAt" TIMESTAMPTZ(3) NOT NULL,
  "contentVersion" INTEGER NOT NULL,
  "state" "AutomaticPublicationState" NOT NULL DEFAULT 'QUEUED',
  "owner" UUID,
  "leaseUntil" TIMESTAMPTZ(3),
  "errorCode" VARCHAR(100),
  "errorMessage" VARCHAR(500),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "AutomaticPublicationItem_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "AutomaticPublicationItem_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "AutomaticPublicationBatch"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "AutomaticPublicationItem_articleId_fkey" FOREIGN KEY ("articleId") REFERENCES "Article"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "AutomaticPublicationItem_batchId_articleId_key" ON "AutomaticPublicationItem"("batchId", "articleId");
CREATE INDEX "AutomaticPublicationItem_state_createdAt_idx" ON "AutomaticPublicationItem"("state", "createdAt");
CREATE UNIQUE INDEX "AutomaticPublicationItem_active_article_key" ON "AutomaticPublicationItem"("articleId") WHERE "state" IN ('QUEUED', 'RUNNING', 'PUBLISHING');
