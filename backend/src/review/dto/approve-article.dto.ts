import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsDateString,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  ValidateNested,
  ValidateIf,
} from 'class-validator';

class TextEditDto {
  @IsString()
  @Matches(/^[a-zA-Z0-9_-]{1,100}$/u)
  id!: string;

  @IsString()
  @Matches(/\S/u)
  @MaxLength(100000)
  textEn!: string;
}

class CaptionEditDto {
  @IsString()
  @Matches(/^[a-zA-Z0-9_-]{1,100}$/u)
  imageId!: string;

  @IsString()
  @MaxLength(10000)
  captionEn!: string;
}

class EntityEditDto {
  @IsUUID('4')
  id!: string;

  @IsString()
  @Matches(/\S/u)
  @MaxLength(1000)
  textEn!: string;
}

export class ApproveArticleDto {
  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsArray()
  @ArrayMaxSize(1000)
  @ArrayUnique((item: EntityEditDto) => item?.id)
  @ValidateNested({ each: true })
  @Type(() => EntityEditDto)
  entityEdits?: EntityEditDto[];

  // 담당자가 확인 완료한 확인 필요 항목 ID 전체 목록. 생략하면 저장된 상태를 유지한다
  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsArray()
  @ArrayMaxSize(1000)
  @ArrayUnique()
  @IsUUID('4', { each: true })
  resolvedIssues?: string[];

  @IsDateString({ strict: true })
  @Matches(/T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/u)
  expectedUpdatedAt!: string;

  @IsArray()
  @ArrayMaxSize(1000)
  @ArrayUnique((item: TextEditDto) => item?.id)
  @ValidateNested({ each: true })
  @Type(() => TextEditDto)
  blocks: TextEditDto[] = [];

  @IsArray()
  @ArrayMaxSize(100)
  @ArrayUnique((item: CaptionEditDto) => item?.imageId)
  @ValidateNested({ each: true })
  @Type(() => CaptionEditDto)
  captions: CaptionEditDto[] = [];
}
