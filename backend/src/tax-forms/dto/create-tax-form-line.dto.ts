import { Transform } from "class-transformer";
import { IsNotEmpty, IsOptional, IsString, MaxLength } from "class-validator";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { sanitizedTrimmed } from "../../categories/dto/create-category-group.dto";
import { sanitizedTrimmedOrNull } from "./create-tax-form.dto";

/**
 * One line of a tax form (docs/future-plans/category-tax-groups.md section
 * 8.2). A form's lines are unique on number and name, ignoring case.
 */
export class CreateTaxFormLineDto {
  @ApiProperty({ description: "Line name", maxLength: 255 })
  @Transform(sanitizedTrimmed)
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  name: string;

  @ApiPropertyOptional({
    description: 'The form\'s own numbering, such as "10400" or "1a"',
    nullable: true,
    maxLength: 50,
  })
  @Transform(sanitizedTrimmedOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(50)
  lineNumber?: string | null;

  @ApiPropertyOptional({
    description: 'Where an imported line came from, such as "TXF:460"',
    nullable: true,
    maxLength: 50,
  })
  @Transform(sanitizedTrimmedOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(50)
  externalRef?: string | null;
}
