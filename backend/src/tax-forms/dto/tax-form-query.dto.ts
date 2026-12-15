import { Transform, Type } from "class-transformer";
import {
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  Max,
  Min,
  MaxLength,
} from "class-validator";
import { ApiPropertyOptional } from "@nestjs/swagger";

export const TAX_FORM_SEARCH_MAX = 100;

/** Bound of a delete's expected counts; far above any real ledger. */
export const TAX_FORM_EXPECTED_COUNT_MAX = 1_000_000;

/** `GET /tax-forms` query. */
export class ListTaxFormsQueryDto {
  @ApiPropertyOptional({
    description:
      "Case-insensitive text found in a form name, a line name or a line number",
    maxLength: TAX_FORM_SEARCH_MAX,
  })
  @IsOptional()
  @IsString()
  @MaxLength(TAX_FORM_SEARCH_MAX)
  search?: string;
}

/** `DELETE` query of a form or a line. */
export class DeleteTaxFormQueryDto {
  @ApiPropertyOptional({
    description:
      "Delete even when categories or retirement plan contribution kinds reference it; categories lose the reference and keep everything else, kinds lose the form or line and keep their treatment",
  })
  @IsOptional()
  @Transform(({ value }) =>
    value === "true" ? true : value === "false" || value === "" ? false : value,
  )
  @IsBoolean()
  clearReferences?: boolean;

  @ApiPropertyOptional({
    description:
      "The category count the confirmation showed: 409, deleting nothing, when more categories reference it now",
    minimum: 0,
    maximum: TAX_FORM_EXPECTED_COUNT_MAX,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(TAX_FORM_EXPECTED_COUNT_MAX)
  expectedCategories?: number;

  @ApiPropertyOptional({
    description:
      "The retirement plan contribution kind count the confirmation showed: 409, deleting nothing, when more kinds reference it now",
    minimum: 0,
    maximum: TAX_FORM_EXPECTED_COUNT_MAX,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(TAX_FORM_EXPECTED_COUNT_MAX)
  expectedRetirementKinds?: number;
}
