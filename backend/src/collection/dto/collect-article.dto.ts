import { Transform } from 'class-transformer';
import { IsString, MaxLength } from 'class-validator';

export class CollectArticleDto {
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MaxLength(2048)
  url!: string;
}
