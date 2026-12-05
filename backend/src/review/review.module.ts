import { Module } from '@nestjs/common';
import { ArticlesModule } from '../articles/articles.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { ReviewController } from './review.controller.js';
import { ReviewService } from './review.service.js';
import { PublicationFilesModule } from '../publication/publication-files.module.js';

@Module({
  imports: [ArticlesModule, PrismaModule, PublicationFilesModule],
  controllers: [ReviewController],
  providers: [ReviewService],
})
export class ReviewModule {}
