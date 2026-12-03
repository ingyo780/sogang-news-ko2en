ALTER TABLE "Article"
ADD COLUMN "contentVersion" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "reviewedVersion" INTEGER,
ADD COLUMN "reviewedAt" TIMESTAMPTZ(3),
ADD COLUMN "translationInstructions" TEXT;

CREATE INDEX "Article_status_id_idx" ON "Article"("status", "id");
