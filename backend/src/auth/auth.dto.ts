import {
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

export class LoginDto {
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  username: string;
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  password: string;
}
export class UpdateAccountDto {
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  currentPassword: string;
  @IsString()
  @Matches(/^[A-Za-z0-9_.-]{3,64}$/, {
    message: '아이디는 영문, 숫자, _, ., -로 3~64자 입력해 주세요.',
  })
  username: string;
  @IsOptional()
  @IsString()
  @MinLength(10, { message: '새 비밀번호는 10자 이상 입력해 주세요.' })
  @MaxLength(128)
  newPassword?: string;
}
