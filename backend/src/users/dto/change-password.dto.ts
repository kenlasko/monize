import { ApiProperty } from "@nestjs/swagger";
import {
  IsOptional,
  IsString,
  MinLength,
  MaxLength,
  Matches,
} from "class-validator";

export class ChangePasswordDto {
  @ApiProperty({
    description:
      "Current password. Not needed when the account has no password yet " +
      "and signs in with its username alone.",
    required: false,
  })
  @IsOptional()
  @IsString()
  @MaxLength(128)
  currentPassword?: string;

  @ApiProperty({
    description:
      "New password (12+ chars with uppercase, lowercase, number, and special character)",
  })
  @IsString()
  @MinLength(12)
  @MaxLength(100)
  @Matches(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z\d\s])/, {
    message:
      "Password must contain at least one uppercase letter, one lowercase letter, one number, and one special character",
  })
  newPassword: string;
}
