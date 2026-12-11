import { Transform } from "class-transformer";
import { IsNotEmpty, IsOptional, IsString, MaxLength } from "class-validator";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { sanitizeHtmlString } from "../../common/decorators/sanitize-html.decorator";

/** HTML angle brackets stripped, then trimmed; a non-string is left for the validator. */
export const sanitizedTrimmed = ({ value }: { value: unknown }) =>
  typeof value === "string" ? sanitizeHtmlString(value).trim() : value;

/**
 * A user-defined category group (docs/future-plans/category-tax-groups.md
 * section 8.2). The name is unique per owner, case-insensitively.
 */
export class CreateCategoryGroupDto {
  @ApiProperty({ description: "Group name, unique per user ignoring case" })
  @Transform(sanitizedTrimmed)
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  name: string;

  @ApiPropertyOptional({ description: "What the group is for", nullable: true })
  @IsOptional()
  @Transform(sanitizedTrimmed)
  @IsString()
  @MaxLength(1000)
  description?: string | null;
}
