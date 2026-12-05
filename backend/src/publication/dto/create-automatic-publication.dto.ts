import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsUUID,
} from 'class-validator';
import { TranslationSelectionDto } from '../../translation/dto/translation-settings.dto.js';

export class CreateAutomaticPublicationDto extends TranslationSelectionDto {
  @IsUUID()
  requestId!: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(10000)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  articleIds!: string[];
}
