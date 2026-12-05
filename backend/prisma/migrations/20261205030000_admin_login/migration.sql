CREATE TABLE "AdminAccount" (
  "id" UUID PRIMARY KEY,
  "username" VARCHAR(64) NOT NULL UNIQUE,
  "passwordHash" TEXT NOT NULL,
  "credentialVersion" INTEGER NOT NULL DEFAULT 0,
  "loginAttempts" INTEGER NOT NULL DEFAULT 0,
  "loginWindowStartedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL
);
CREATE TABLE "AdminSession" (
  "tokenHash" VARCHAR(64) PRIMARY KEY,
  "accountId" UUID NOT NULL REFERENCES "AdminAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "credentialVersion" INTEGER NOT NULL,
  "expiresAt" TIMESTAMPTZ(3) NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "AdminSession_accountId_idx" ON "AdminSession"("accountId");
CREATE INDEX "AdminSession_expiresAt_idx" ON "AdminSession"("expiresAt");
CREATE TABLE "AuditLog" (
  "id" UUID PRIMARY KEY,
  "accountId" UUID NOT NULL REFERENCES "AdminAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "actorUsername" VARCHAR(64) NOT NULL,
  "action" VARCHAR(64) NOT NULL,
  "objectId" VARCHAR(100),
  "details" JSONB NOT NULL DEFAULT '{}',
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "AuditLog_accountId_createdAt_idx" ON "AuditLog"("accountId", "createdAt");
CREATE TABLE "TranslationUsage" (
  "id" UUID PRIMARY KEY,
  "accountId" UUID NOT NULL REFERENCES "AdminAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "articleId" UUID,
  "credentialId" UUID NOT NULL,
  "provider" VARCHAR(20) NOT NULL,
  "model" VARCHAR(100) NOT NULL,
  "httpStatus" INTEGER NOT NULL,
  "tokens" JSONB NOT NULL DEFAULT '{}',
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "TranslationUsage_accountId_createdAt_idx" ON "TranslationUsage"("accountId", "createdAt");
ALTER TABLE "TranslationSession" ADD COLUMN "accountId" UUID REFERENCES "AdminAccount"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE UNIQUE INDEX "TranslationSession_accountId_key" ON "TranslationSession"("accountId");
ALTER TABLE "TranslationSession" ALTER COLUMN "expiresAt" DROP NOT NULL;
ALTER TABLE "TranslationCredential" ALTER COLUMN "expiresAt" DROP NOT NULL;
ALTER TABLE "AutomaticPublicationBatch" ADD COLUMN "accountId" UUID REFERENCES "AdminAccount"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "AutomaticPublicationBatch_accountId_createdAt_idx" ON "AutomaticPublicationBatch"("accountId", "createdAt");
