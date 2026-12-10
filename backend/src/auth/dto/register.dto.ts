import {
  IsEmail,
  IsString,
  MinLength,
  MaxLength,
  IsOptional,
  Matches,
  ValidateIf,
} from "class-validator";
import { ApiProperty } from "@nestjs/swagger";
import { SanitizeHtml } from "../../common/decorators/sanitize-html.decorator";
import {
  USERNAME_MAX_LENGTH,
  USERNAME_MIN_LENGTH,
  USERNAME_PATTERN,
} from "../../users/username.util";

export class RegisterDto {
  @ApiProperty({
    example: "jane",
    description:
      "The sign-in name: letters, numbers and . _ @ + - only. Compared " +
      "without regard to case. Older clients that send only `email` get " +
      "their email address as their username.",
  })
  @ValidateIf((o: RegisterDto) => !o.email)
  @IsString()
  @MinLength(USERNAME_MIN_LENGTH)
  @MaxLength(USERNAME_MAX_LENGTH)
  @Matches(USERNAME_PATTERN, {
    message:
      "Username may contain only letters, numbers, and the characters . _ @ + -",
  })
  username?: string;

  @ApiProperty({
    example: "user@example.com",
    required: false,
    description:
      "Where notifications and password-reset links are sent. Optional.",
  })
  @IsOptional()
  @ValidateIf((_o, v) => v !== null && v !== "")
  @IsEmail()
  @MaxLength(255)
  email?: string | null;

  @ApiProperty({
    example: "SecurePassword123!",
    required: false,
    description:
      "Must be 12+ chars with uppercase, lowercase, number, and special " +
      "character. Leave it out to create an account that signs in with its " +
      "username alone.",
  })
  @IsOptional()
  @ValidateIf((_o, v) => v !== null && v !== "")
  @IsString()
  @MinLength(12)
  @MaxLength(100)
  @Matches(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z\d\s])/, {
    message:
      "Password must contain at least one uppercase letter, one lowercase letter, one number, and one special character",
  })
  password?: string | null;

  @ApiProperty({ example: "John", required: false })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  @SanitizeHtml()
  firstName?: string;

  @ApiProperty({ example: "Doe", required: false })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  @SanitizeHtml()
  lastName?: string;

  @ApiProperty({
    required: false,
    description:
      "Temporary password issued by an account owner when the email " +
      "already belongs to a delegate. Supplying it lets the registrant " +
      "claim and upgrade the existing delegate row into a full account, " +
      "preserving its id so all account_delegates links continue to work.",
  })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  currentPassword?: string;
}
