import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsEnum,
  IsDateString,
  IsString,
  IsUrl,
  Matches,
  MaxLength,
  Validate,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import type { ArticleContentBlock } from '../article.types.js';
import { ContentBlocksValidator } from '../validation/content-blocks.validator.js';
import { CreateArticleImageDto } from './create-article-image.dto.js';
import { ArticleCategory } from '../../generated/prisma/client.js';

const trimString = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class CreateArticleDto {
  @ValidateIf((_, value: unknown) => value !== null)
  @IsString()
  @Matches(/^\d{1,30}$/u)
  sourceBoardId: string | null = null;

  @IsEnum(ArticleCategory)
  category: ArticleCategory = 'UNKNOWN';

  @Transform(trimString)
  @IsUrl({
    protocols: ['https', 'http'],
    require_protocol: true,
    disallow_auth: true,
  })
  @MaxLength(2048)
  sourceUrl!: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(1000)
  @Validate(ContentBlocksValidator)
  contentBlocks!: ArticleContentBlock[];

  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => CreateArticleImageDto)
  images: CreateArticleImageDto[] = [];

  @ValidateIf((_, value: unknown) => value !== null)
  @Transform(trimString)
  @IsString()
  @Matches(/\S/u, { message: 'authorName must not be blank' })
  @MaxLength(200)
  authorName: string | null = null;

  @ValidateIf((_, value: unknown) => value !== null)
  @IsDateString({ strict: true })
  @Matches(/T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/u, {
    message: 'publishedAt must include time and timezone',
  })
  publishedAt: string | null = null;
}
