import { Module } from '@nestjs/common';
import { ArticlesModule } from '../articles/articles.module.js';
import { CollectionController } from './collection.controller.js';
import { CollectionService } from './collection.service.js';
import { SourceClient } from './source-client.service.js';
import { SogangArticleExtractor } from './sogang-article.extractor.js';
import { ImageStorageService } from './image-storage.service.js';

@Module({
  imports: [ArticlesModule],
  controllers: [CollectionController],
  providers: [
    CollectionService,
    SourceClient,
    SogangArticleExtractor,
    ImageStorageService,
  ],
  exports: [CollectionService],
})
export class CollectionModule {}
