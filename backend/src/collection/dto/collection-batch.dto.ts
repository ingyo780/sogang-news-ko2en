import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { articleCategories } from '../../articles/article-category.js';
import type { KnownCategory } from '../../articles/article-category.js';
export class CreateCollectionBatchDto {
  @IsUUID() requestId!: string;
  @IsString() @Matches(/^\d{4}-\d{2}-\d{2}$/) startDate!: string;
  @IsString() @Matches(/^\d{4}-\d{2}-\d{2}$/) endDate!: string;
  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(3)
  @ArrayUnique()
  @IsIn(articleCategories, { each: true })
  categories?: KnownCategory[];
  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsBoolean()
  autoCollect?: boolean;
}
export class SelectCollectionItemsDto {
  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsArray()
  @ArrayMaxSize(10000)
  @ArrayUnique()
  @IsString({ each: true })
  @Matches(/^[1-9]\d{0,29}$/, { each: true })
  sourceIds?: string[];
}
export class ListCollectionItemsDto {
  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsString()
  @MaxLength(30)
  @Matches(/^[1-9]\d{0,29}$/)
  after?: string;
  @Type(() => Number) @IsInt() @Min(1) @Max(100) limit = 50;
}

export class RetryCollectionBatchDto {
  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsBoolean()
  textOnly?: boolean;
}
