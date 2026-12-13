import { Transform } from "class-transformer";
import { IsNotEmpty, IsOptional, IsString, MaxLength } from "class-validator";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { sanitizedTrimmed } from "../../categories/dto/create-category-group.dto";
import {
  TAX_FORM_CODE_MAX,
  TAX_FORM_DESCRIPTION_MAX,
  TAX_FORM_NAME_MAX,
} from "../tax-form-limits";

/** As `sanitizedTrimmed`, and nothing left is `null`. */
export const sanitizedTrimmedOrNull = ({ value }: { value: unknown }) => {
  const trimmed = sanitizedTrimmed({ value });
  return trimmed === "" ? null : trimmed;
};

/**
 * A tax form the user reports categories on
 * (docs/specs/category-tax-groups.md section 8.2). The name is unique
 * per owner, case-insensitively.
 */
export class CreateTaxFormDto {
  @ApiProperty({
    description: "Form name, unique per user ignoring case",
    maxLength: TAX_FORM_NAME_MAX,
  })
  @Transform(sanitizedTrimmed)
  @IsString()
  @IsNotEmpty()
  @MaxLength(TAX_FORM_NAME_MAX)
  name: string;

  @ApiPropertyOptional({ description: "What the form is for", nullable: true })
  @Transform(sanitizedTrimmedOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(TAX_FORM_DESCRIPTION_MAX)
  description?: string | null;

  @ApiPropertyOptional({
    description: 'Free text such as "CA", "US" or "DE"',
    nullable: true,
    maxLength: TAX_FORM_CODE_MAX,
  })
  @Transform(sanitizedTrimmedOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(TAX_FORM_CODE_MAX)
  jurisdiction?: string | null;

  @ApiPropertyOptional({
    description: "Where an imported form came from",
    nullable: true,
    maxLength: TAX_FORM_CODE_MAX,
  })
  @Transform(sanitizedTrimmedOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(TAX_FORM_CODE_MAX)
  externalRef?: string | null;
}
