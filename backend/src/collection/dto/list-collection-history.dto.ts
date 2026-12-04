import { Transform, Type } from 'class-transformer';
import {
  IsEnum,
  IsInt,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import {
  ArticleStatus,
  ArticleCategory,
} from '../../generated/prisma/client.js';

export class ListCollectionHistoryDto {
  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsEnum(ArticleCategory)
  category?: ArticleCategory;

  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsString()
  @MaxLength(500)
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  q?: string;

  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsEnum(ArticleStatus)
  status?: ArticleStatus;

  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsString()
  @MaxLength(500)
  after?: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit = 20;
}
