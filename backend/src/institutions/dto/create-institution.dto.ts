import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import {
  IsString,
  IsOptional,
  MaxLength,
  IsUrl,
  Matches,
  ValidateIf,
} from "class-validator";
import { SanitizeHtml } from "../../common/decorators/sanitize-html.decorator";

export class CreateInstitutionDto {
  @ApiProperty({
    example: "TD Canada Trust",
    description: "Name of the financial institution",
  })
  @IsString()
  @MaxLength(255)
  @SanitizeHtml()
  name: string;

  @ApiPropertyOptional({
    example: "https://www.td.com",
    description:
      "Optional institution website. Used to resolve the brand favicon. The protocol is optional (https is assumed). An empty string or null means no website.",
  })
  @IsOptional()
  // A form cleared of its website sends "", which `@IsOptional` does not waive,
  // so the URL check is skipped for it here and the service reads it as "none".
  @ValidateIf((_o, value) => value !== null && value !== "")
  @IsString()
  @MaxLength(2048)
  @IsUrl({ require_protocol: false, require_tld: true })
  website?: string | null;

  @ApiPropertyOptional({
    example: "CA",
    description: "Optional ISO 3166-1 alpha-2 country code",
  })
  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z]{2}$/, {
    message: "country must be a 2-letter ISO country code",
  })
  country?: string;
}
