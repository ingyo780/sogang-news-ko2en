import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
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

  // 상태 묶음 필터: "IN_REVIEW,NEEDS_CONFIRMATION"처럼 쉼표로 여러 상태를 받는다 (한 개도 가능).
  @ValidateIf((_, value: unknown) => value !== undefined)
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string'
      ? value
          .split(',')
          .map((item) => item.trim())
          .filter(Boolean)
      : value,
  )
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(Object.keys(ArticleStatus).length)
  @IsEnum(ArticleStatus, { each: true })
  status?: ArticleStatus[];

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
