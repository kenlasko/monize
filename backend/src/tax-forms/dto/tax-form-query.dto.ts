import { Transform } from "class-transformer";
import { IsBoolean, IsOptional, IsString, MaxLength } from "class-validator";
import { ApiPropertyOptional } from "@nestjs/swagger";

export const TAX_FORM_SEARCH_MAX = 100;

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
      "Delete even when categories reference it; they lose the reference and keep everything else",
  })
  @IsOptional()
  @Transform(({ value }) =>
    value === "true" ? true : value === "false" || value === "" ? false : value,
  )
  @IsBoolean()
  clearReferences?: boolean;
}
