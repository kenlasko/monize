import { ApiPropertyOptional, PartialType } from "@nestjs/swagger";
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsOptional,
  ValidateNested,
} from "class-validator";
import { Type } from "class-transformer";
import { CategoryTaxLineDto, CreateCategoryDto } from "./create-category.dto";
import { MAX_CATEGORY_TAX_LINES } from "../category-tax-line.types";

export class UpdateCategoryDto extends PartialType(CreateCategoryDto) {
  @ApiPropertyOptional({
    description:
      "Copy this category's tax fields (taxInclude, taxTreatment, taxPercentage, taxLines) to every descendant whose type the treatment fits; the response reports how many changed and which were skipped",
  })
  @IsOptional()
  @IsBoolean()
  applyTaxToDescendants?: boolean;

  @ApiPropertyOptional({
    description:
      "The tax form lines the client read, tags included (issue #3021): the update is refused with 409, writing nothing, when the stored lines differ. Sent by a screen that edits one line's tags and resends the rest.",
    type: [CategoryTaxLineDto],
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_CATEGORY_TAX_LINES)
  @ValidateNested({ each: true })
  @Type(() => CategoryTaxLineDto)
  expectedTaxLines?: CategoryTaxLineDto[];
}
