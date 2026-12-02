import {
  IsString,
  IsUrl,
  Matches,
  MaxLength,
  Validate,
  ValidateIf,
} from 'class-validator';
import { ImageAddressValidator } from '../validation/content-blocks.validator.js';

export class CreateArticleImageDto {
  @IsString()
  @Matches(/^[a-zA-Z0-9_-]{1,100}$/u)
  id!: string;

  @IsUrl({
    protocols: ['http', 'https'],
    require_protocol: true,
    disallow_auth: true,
  })
  @MaxLength(2048)
  sourceUrl!: string;

  @Validate(ImageAddressValidator)
  url!: string;

  @ValidateIf((_, value: unknown) => value !== null)
  @IsString()
  @MaxLength(20000)
  captionKo: string | null = null;

  @ValidateIf((_, value: unknown) => value !== null)
  @IsString()
  @MaxLength(20000)
  captionEn: string | null = null;

  @ValidateIf((_, value: unknown) => value !== null)
  @IsUrl({
    protocols: ['http', 'https'],
    require_protocol: true,
    disallow_auth: true,
  })
  @MaxLength(2048)
  href: string | null = null;
}
