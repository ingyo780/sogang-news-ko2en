import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { UpdateSourceDateDto } from './dto/update-source-date.dto.js';
import { UpdateCategoryDto } from './dto/update-category.dto.js';
import { ArticlesService } from './articles.service.js';
import { CreateArticleDto } from './dto/create-article.dto.js';
import { ListArticlesDto } from './dto/list-articles.dto.js';

@Controller('articles')
export class ArticlesController {
  constructor(private readonly articles: ArticlesService) {}

  @Post()
  create(@Body() input: CreateArticleDto) {
    return this.articles.create(input);
  }

  @Get()
  findAll(@Query() query: ListArticlesDto) {
    return this.articles.findAll(query);
  }

  @Get(':id')
  findOne(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.articles.findOne(id);
  }

  @Patch(':id/source-date')
  updateSourceDate(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() input: UpdateSourceDateDto,
  ) {
    return this.articles.updateSourceDate(id, input);
  }

  @Patch(':id/category')
  updateCategory(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() input: UpdateCategoryDto,
  ) {
    return this.articles.updateCategory(id, input);
  }
}
