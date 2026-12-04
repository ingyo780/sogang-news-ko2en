import { Controller, Get, Query } from '@nestjs/common';
import { CollectionHistoryService } from './collection-history.service.js';
import { ListCollectionHistoryDto } from './dto/list-collection-history.dto.js';

@Controller('collection/history')
export class CollectionHistoryController {
  constructor(private readonly history: CollectionHistoryService) {}
  @Get()
  list(@Query() query: ListCollectionHistoryDto) {
    return this.history.list(query);
  }
}
