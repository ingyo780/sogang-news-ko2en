import { Module } from '@nestjs/common';
import { ArticlesModule } from '../articles/articles.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { CollectionController } from './collection.controller.js';
import { CollectionService } from './collection.service.js';
import { SourceClient } from './source-client.service.js';
import { SogangArticleExtractor } from './sogang-article.extractor.js';
import { ImageStorageService } from './image-storage.service.js';
import { CollectionHistoryService } from './collection-history.service.js';
import { CollectionHistoryController } from './collection-history.controller.js';

@Module({
  imports: [ArticlesModule, PrismaModule],
  controllers: [CollectionController, CollectionHistoryController],
  providers: [
    CollectionService,
    SourceClient,
    SogangArticleExtractor,
    ImageStorageService,
    CollectionHistoryService,
  ],
  exports: [CollectionService],
})
export class CollectionModule {}
