DROP INDEX "AutomaticPublicationItem_active_article_key";
CREATE UNIQUE INDEX "AutomaticPublicationItem_active_article_key" ON "AutomaticPublicationItem"("articleId") WHERE "state" IN ('QUEUED', 'RUNNING', 'PUBLISHING', 'WAITING_CREDENTIALS');
