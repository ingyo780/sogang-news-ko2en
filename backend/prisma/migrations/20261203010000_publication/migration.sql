CREATE TYPE "PublicationState" AS ENUM ('QUEUED', 'RUNNING', 'PUBLISHED', 'FAILED', 'UNKNOWN');
CREATE TABLE "Publication" (
    "articleId" UUID NOT NULL,
    "targetUrl" VARCHAR(2048) NOT NULL,
    "state" "PublicationState" NOT NULL DEFAULT 'QUEUED',
    "phase" VARCHAR(30) NOT NULL DEFAULT 'QUEUED',
    "snapshot" JSONB NOT NULL,
    "snapshotHash" VARCHAR(64) NOT NULL,
    "postId" INTEGER,
    "media" JSONB NOT NULL DEFAULT '{}',
    "pendingImageId" VARCHAR(100),
    "owner" UUID,
    "leaseUntil" TIMESTAMPTZ(3),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "errorCode" VARCHAR(100),
    "errorMessage" VARCHAR(500),
    "publishedUrl" VARCHAR(2048),
    "publishedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "Publication_pkey" PRIMARY KEY ("articleId")
);
CREATE INDEX "Publication_state_createdAt_idx" ON "Publication"("state", "createdAt");
ALTER TABLE "Publication" ADD CONSTRAINT "Publication_articleId_fkey" FOREIGN KEY ("articleId") REFERENCES "Article"("id") ON DELETE CASCADE ON UPDATE CASCADE;
