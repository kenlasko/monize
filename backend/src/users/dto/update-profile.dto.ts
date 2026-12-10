import { ApiPropertyOptional } from "@nestjs/swagger";
import {
  IsString,
  IsOptional,
  IsEmail,
  Matches,
  MaxLength,
  MinLength,
  ValidateIf,
} from "class-validator";
import { SanitizeHtml } from "../../common/decorators/sanitize-html.decorator";
import {
  USERNAME_MAX_LENGTH,
  USERNAME_MIN_LENGTH,
  USERNAME_PATTERN,
} from "../username.util";

export class UpdateProfileDto {
  @ApiPropertyOptional({ description: "Username used to sign in" })
  @IsOptional()
  @IsString()
  @MinLength(USERNAME_MIN_LENGTH)
  @MaxLength(USERNAME_MAX_LENGTH)
  @Matches(USERNAME_PATTERN, {
    message:
      "Username may contain only letters, numbers, and the characters . _ @ + -",
  })
  username?: string;

  @ApiPropertyOptional({ description: "First name" })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  @SanitizeHtml()
  firstName?: string;

  @ApiPropertyOptional({ description: "Last name" })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  @SanitizeHtml()
  lastName?: string;

  @ApiPropertyOptional({
    description:
      "Email address outgoing email is sent to. An empty string or null " +
      "removes it.",
  })
  @IsOptional()
  @ValidateIf((_o, v) => v !== null && v !== "")
  @IsEmail()
  @MaxLength(255)
  email?: string | null;

  @ApiPropertyOptional({
    description:
      "Current password (required when changing or removing the email of " +
      "an account that has a password)",
  })
  @IsOptional()
  @IsString()
  @MaxLength(128)
  currentPassword?: string;
}
