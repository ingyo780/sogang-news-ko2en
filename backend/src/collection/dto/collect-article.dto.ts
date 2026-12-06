import { Transform } from 'class-transformer';
import { IsBoolean, IsString, MaxLength, ValidateIf } from 'class-validator';

export class CollectArticleDto {
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MaxLength(2048)
  url!: string;

  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsBoolean()
  textOnly?: boolean;
}
