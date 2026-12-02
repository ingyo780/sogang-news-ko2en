import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module.js';
import { PublicationController } from './publication.controller.js';
import { PublicationService } from './publication.service.js';
import { PublicationFiles } from './publication-files.service.js';
import { WordPressClient } from './wordpress.client.js';

@Module({
  imports: [PrismaModule],
  controllers: [PublicationController],
  providers: [PublicationService, PublicationFiles, WordPressClient],
})
export class PublicationModule {}
