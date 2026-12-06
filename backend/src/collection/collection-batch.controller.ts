import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { CollectionBatchService } from './collection-batch.service.js';
import {
  CreateCollectionBatchDto,
  ListCollectionItemsDto,
  RetryCollectionBatchDto,
  SelectCollectionItemsDto,
} from './dto/collection-batch.dto.js';
@Controller('collection/batches')
export class CollectionBatchController {
  constructor(private readonly batches: CollectionBatchService) {}
  @Get() list() {
    return this.batches.list();
  }
  @Post() @HttpCode(202) create(@Body() input: CreateCollectionBatchDto) {
    return this.batches.create(input);
  }
  @Get(':id') get(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Query() query: ListCollectionItemsDto,
  ) {
    return this.batches.get(id, query);
  }
  @Post(':id/start') @HttpCode(202) start(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() input: SelectCollectionItemsDto,
  ) {
    return this.batches.start(id, input);
  }
  @Post(':id/cancel') @HttpCode(200) cancel(
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.batches.cancel(id);
  }
  @Post(':id/retry') @HttpCode(202) retry(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() input?: RetryCollectionBatchDto,
  ) {
    return this.batches.retry(id, input?.textOnly);
  }
}
