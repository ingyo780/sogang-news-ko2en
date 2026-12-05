import { Module } from '@nestjs/common';
import { PublicationFiles } from './publication-files.service.js';

@Module({ providers: [PublicationFiles], exports: [PublicationFiles] })
export class PublicationFilesModule {}
