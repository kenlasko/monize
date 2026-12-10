import {
  IsString,
  IsNotEmpty,
  MaxLength,
  IsOptional,
  IsBoolean,
  ValidateIf,
} from "class-validator";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { USERNAME_MAX_LENGTH } from "../../users/username.util";

export class LoginDto {
  @ApiProperty({
    example: "jane",
    description:
      "The username. Accounts that existed before usernames were added use " +
      "their email address as their username.",
  })
  @ValidateIf((o: LoginDto) => o.email === undefined)
  @IsString()
  @IsNotEmpty()
  @MaxLength(USERNAME_MAX_LENGTH)
  username?: string;

  /**
   * Older clients and scripts sign in with `email`. Every account that existed
   * before usernames has its email as its username, so this is read as the
   * username when `username` is absent.
   */
  @ApiPropertyOptional({ deprecated: true })
  @IsOptional()
  @IsString()
  @MaxLength(USERNAME_MAX_LENGTH)
  email?: string;

  @ApiPropertyOptional({
    example: "SecurePassword123!",
    description:
      "Required unless the account was set up to sign in without a password.",
  })
  @IsOptional()
  @IsString()
  @MaxLength(128)
  password?: string;

  @ApiPropertyOptional({
    example: false,
    description: "Extend session to 30 days",
  })
  @IsOptional()
  @IsBoolean()
  rememberMe?: boolean;
}
