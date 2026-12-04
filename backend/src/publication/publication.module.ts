import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module.js';
import { PublicationController } from './publication.controller.js';
import { PublicationService } from './publication.service.js';
import { PublicationFiles } from './publication-files.service.js';
import { WordPressClient } from './wordpress.client.js';
import { ArticlesModule } from '../articles/articles.module.js';
import { TranslationModule } from '../translation/translation.module.js';
import { AutomaticPublicationService } from './automatic-publication.service.js';
import { AutomaticPublicationController } from './automatic-publication.controller.js';

@Module({
  imports: [PrismaModule, ArticlesModule, TranslationModule],
  controllers: [PublicationController, AutomaticPublicationController],
  providers: [
    PublicationService,
    PublicationFiles,
    WordPressClient,
    AutomaticPublicationService,
  ],
})
export class PublicationModule {}
