import { Transform } from "class-transformer";
import { IsBoolean, IsOptional } from "class-validator";
import { ApiPropertyOptional } from "@nestjs/swagger";

/** `DELETE /category-groups/:id` query. */
export class DeleteCategoryGroupQueryDto {
  @ApiPropertyOptional({
    description:
      "Delete even when saved custom reports filter on the group; it is removed from their category group filter",
  })
  @IsOptional()
  @Transform(({ value }) =>
    value === "true" ? true : value === "false" || value === "" ? false : value,
  )
  @IsBoolean()
  clearReferences?: boolean;
}
