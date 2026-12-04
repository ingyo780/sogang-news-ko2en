import { Type } from 'class-transformer';
import { IsEnum, IsInt, IsUUID, Max, Min, ValidateIf } from 'class-validator';
import {
  ArticleStatus,
  ArticleCategory,
} from '../../generated/prisma/client.js';

export class ListArticlesDto {
  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsEnum(ArticleCategory)
  category?: ArticleCategory;

  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsEnum(ArticleStatus)
  status?: ArticleStatus;

  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsUUID()
  after?: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit = 20;
}
