import { Injectable, Logger } from '@nestjs/common';
import type { OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client.js';

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PrismaService.name);

  constructor(config: ConfigService) {
    const adapter = new PrismaPg({
      connectionString: config.getOrThrow<string>('DATABASE_URL'),
      max: 10,
      connectionTimeoutMillis: 3000,
      query_timeout: 5000,
      statement_timeout: 5000,
    });
    super({ adapter, log: [] });
  }

  async onModuleInit() {
    try {
      await this.$connect();
    } catch {
      await this.$disconnect().catch(() => undefined);
      this.logger.error('Database connection failed. Check DATABASE_URL and PostgreSQL availability.');
      throw new Error('Database connection failed.');
    }
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }
}
