import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module.js';
import { PublicationController } from './publication.controller.js';
import { PublicationService } from './publication.service.js';
import { PublicationFilesModule } from './publication-files.module.js';
import { WordPressClient } from './wordpress.client.js';
import { ArticlesModule } from '../articles/articles.module.js';
import { TranslationModule } from '../translation/translation.module.js';
import { AutomaticPublicationService } from './automatic-publication.service.js';
import { AutomaticPublicationController } from './automatic-publication.controller.js';

@Module({
  imports: [
    PrismaModule,
    ArticlesModule,
    TranslationModule,
    PublicationFilesModule,
  ],
  controllers: [PublicationController, AutomaticPublicationController],
  providers: [PublicationService, WordPressClient, AutomaticPublicationService],
})
export class PublicationModule {}
