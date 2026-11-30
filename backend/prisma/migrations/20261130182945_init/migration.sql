-- CreateTable
CREATE TABLE "Article" (
    "id" UUID NOT NULL,
    "sourceUrl" VARCHAR(2048) NOT NULL,
    "titleKo" VARCHAR(500) NOT NULL,
    "bodyKo" TEXT NOT NULL,
    "publishedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Article_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Article_sourceUrl_key" ON "Article"("sourceUrl");
