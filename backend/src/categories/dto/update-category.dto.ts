import { ApiPropertyOptional, PartialType } from "@nestjs/swagger";
import { IsBoolean, IsOptional } from "class-validator";
import { CreateCategoryDto } from "./create-category.dto";

export class UpdateCategoryDto extends PartialType(CreateCategoryDto) {
  @ApiPropertyOptional({
    description:
      "Copy this category's tax fields (taxInclude, taxTreatment, taxPercentage, taxFormId, taxFormLineId, taxFormCopy) to every descendant whose type the treatment fits; the response reports how many changed and which were skipped",
  })
  @IsOptional()
  @IsBoolean()
  applyTaxToDescendants?: boolean;
}
