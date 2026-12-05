ALTER TABLE "Article" ADD COLUMN "translationProvider" VARCHAR(20), ADD COLUMN "translationModel" VARCHAR(100), ADD COLUMN "translatedAt" TIMESTAMPTZ(3);
ALTER TYPE "AutomaticPublicationState" ADD VALUE 'WAITING_CREDENTIALS';
ALTER TABLE "AutomaticPublicationBatch" ADD COLUMN "sessionId" VARCHAR(64), ADD COLUMN "credentialId" UUID, ADD COLUMN "translationProvider" VARCHAR(20), ADD COLUMN "translationModel" VARCHAR(100);
CREATE TABLE "TranslationSession" (
  "id" VARCHAR(64) PRIMARY KEY,
  "activeCredentialId" UUID,
  "activeModel" VARCHAR(100),
  "expiresAt" TIMESTAMPTZ(3) NOT NULL
);
CREATE TABLE "TranslationCredential" (
  "id" UUID PRIMARY KEY,
  "sessionId" VARCHAR(64) NOT NULL REFERENCES "TranslationSession"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "provider" VARCHAR(20) NOT NULL,
  "encryptedKey" TEXT NOT NULL,
  "models" JSONB NOT NULL,
  "expiresAt" TIMESTAMPTZ(3) NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "TranslationCredential_sessionId_provider_createdAt_idx" ON "TranslationCredential"("sessionId", "provider", "createdAt");
CREATE INDEX "TranslationCredential_expiresAt_idx" ON "TranslationCredential"("expiresAt");
