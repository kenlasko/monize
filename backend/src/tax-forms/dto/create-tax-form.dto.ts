import { Transform } from "class-transformer";
import { IsNotEmpty, IsOptional, IsString, MaxLength } from "class-validator";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { sanitizedTrimmed } from "../../categories/dto/create-category-group.dto";

/** As `sanitizedTrimmed`, and nothing left is `null`. */
export const sanitizedTrimmedOrNull = ({ value }: { value: unknown }) => {
  const trimmed = sanitizedTrimmed({ value });
  return trimmed === "" ? null : trimmed;
};

/**
 * A tax form the user reports categories on
 * (docs/future-plans/category-tax-groups.md section 8.2). The name is unique
 * per owner, case-insensitively.
 */
export class CreateTaxFormDto {
  @ApiProperty({
    description: "Form name, unique per user ignoring case",
    maxLength: 255,
  })
  @Transform(sanitizedTrimmed)
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  name: string;

  @ApiPropertyOptional({ description: "What the form is for", nullable: true })
  @Transform(sanitizedTrimmedOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string | null;

  @ApiPropertyOptional({
    description: 'Free text such as "CA", "US" or "DE"',
    nullable: true,
    maxLength: 50,
  })
  @Transform(sanitizedTrimmedOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(50)
  jurisdiction?: string | null;

  @ApiPropertyOptional({
    description: "Where an imported form came from",
    nullable: true,
    maxLength: 50,
  })
  @Transform(sanitizedTrimmedOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(50)
  externalRef?: string | null;
}
