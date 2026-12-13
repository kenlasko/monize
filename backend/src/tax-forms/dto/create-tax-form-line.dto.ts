import { Transform } from "class-transformer";
import { IsNotEmpty, IsOptional, IsString, MaxLength } from "class-validator";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { sanitizedTrimmed } from "../../categories/dto/create-category-group.dto";
import { sanitizedTrimmedOrNull } from "./create-tax-form.dto";
import { TAX_FORM_CODE_MAX, TAX_FORM_NAME_MAX } from "../tax-form-limits";

/**
 * One line of a tax form (docs/specs/category-tax-groups.md section
 * 8.2). A form's lines are unique on number and name, ignoring case.
 */
export class CreateTaxFormLineDto {
  @ApiProperty({ description: "Line name", maxLength: TAX_FORM_NAME_MAX })
  @Transform(sanitizedTrimmed)
  @IsString()
  @IsNotEmpty()
  @MaxLength(TAX_FORM_NAME_MAX)
  name: string;

  @ApiPropertyOptional({
    description: 'The form\'s own numbering, such as "10400" or "1a"',
    nullable: true,
    maxLength: TAX_FORM_CODE_MAX,
  })
  @Transform(sanitizedTrimmedOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(TAX_FORM_CODE_MAX)
  lineNumber?: string | null;

  @ApiPropertyOptional({
    description: 'Where an imported line came from, such as "TXF:460"',
    nullable: true,
    maxLength: TAX_FORM_CODE_MAX,
  })
  @Transform(sanitizedTrimmedOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(TAX_FORM_CODE_MAX)
  externalRef?: string | null;
}
