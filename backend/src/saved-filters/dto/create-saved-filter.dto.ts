import { ApiProperty } from "@nestjs/swagger";
import { Transform } from "class-transformer";
import { IsIn, IsNotEmpty, IsString, MaxLength } from "class-validator";
import { sanitizedTrimmed } from "../../categories/dto/create-category-group.dto";
import { IsNoControlCharacters } from "../../email-receipts/mailbox/no-control-characters.validator";
import {
  SAVED_FILTER_NAME_MAX_LENGTH,
  SAVED_FILTER_SURFACES,
  SavedFilterParams,
  SavedFilterSurface,
} from "../saved-filter.types";
import { IsSavedFilterParams } from "../validators/is-saved-filter-params.validator";

export class CreateSavedFilterDto {
  @ApiProperty({
    enum: SAVED_FILTER_SURFACES,
    description: "The page, or part of a page, the filters belong to",
  })
  @IsIn(SAVED_FILTER_SURFACES)
  surface: SavedFilterSurface;

  @ApiProperty({
    maxLength: SAVED_FILTER_NAME_MAX_LENGTH,
    description: "Unique per person and page, ignoring case",
  })
  @Transform(sanitizedTrimmed)
  @IsString()
  @IsNotEmpty()
  @MaxLength(SAVED_FILTER_NAME_MAX_LENGTH)
  @IsNoControlCharacters()
  name: string;

  @ApiProperty({
    description:
      "The page's own URL parameters: each a string or a list of strings",
    example: { timePeriod: "last_month", categoryIds: ["uncategorized"] },
  })
  @IsSavedFilterParams()
  filters: SavedFilterParams;
}
