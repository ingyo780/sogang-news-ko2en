import {
  IsIn,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { translationProviders } from '../translation-provider.js';
import type { TranslationProvider } from '../translation-provider.js';

export class ConnectTranslationDto {
  @IsIn(translationProviders) provider!: TranslationProvider;
  @IsString() @MinLength(10) @MaxLength(512) @Matches(/^\S+$/) apiKey!: string;
}
export class ApplyTranslationSettingsDto {
  @IsUUID() credentialId!: string;
  @IsString() @MaxLength(100) @Matches(/^[a-zA-Z0-9._-]+$/) model!: string;
}
export class TranslationSelectionDto {
  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsUUID()
  translationCredentialId?: string;
  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsString()
  @MaxLength(100)
  @Matches(/^[a-zA-Z0-9._-]+$/)
  translationModel?: string;
}
