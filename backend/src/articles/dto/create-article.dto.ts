import { Transform } from 'class-transformer';
import { IsDateString, IsString, IsUrl, Matches, MaxLength, ValidateIf } from 'class-validator';

const trimString = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class CreateArticleDto {
  @Transform(trimString)
  @IsUrl({ protocols: ['https', 'http'], require_protocol: true, disallow_auth: true })
  @MaxLength(2048)
  sourceUrl!: string;

  @Transform(trimString)
  @IsString()
  @Matches(/\S/u, { message: 'titleKo must not be blank' })
  @MaxLength(500)
  titleKo!: string;

  @Transform(trimString)
  @IsString()
  @Matches(/\S/u, { message: 'bodyKo must not be blank' })
  @MaxLength(200000)
  bodyKo!: string;

  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsDateString({ strict: true })
  @Matches(/T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/u, {
    message: 'publishedAt must include time and timezone',
  })
  publishedAt?: string;
}
