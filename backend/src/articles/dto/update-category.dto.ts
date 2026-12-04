import { IsDateString, IsIn, Matches } from 'class-validator';
import { articleCategories } from '../article-category.js';
import type { KnownCategory } from '../article-category.js';
export class UpdateCategoryDto {
  @IsIn(articleCategories) category!: KnownCategory;
  @IsDateString({ strict: true })
  @Matches(/T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/u)
  expectedUpdatedAt!: string;
}
