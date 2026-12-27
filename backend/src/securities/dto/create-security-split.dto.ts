import { ApiProperty } from "@nestjs/swagger";
import { IsPositive, Max } from "class-validator";
import { IsCalendarDate } from "../../common/validators/is-calendar-date.validator";
import { IsShareQuantity } from "../../common/validators/is-share-quantity.validator";

/** Far above any split ever announced, and inside NUMERIC(20, 8). */
const MAX_SPLIT_SHARES = 1_000_000_000;

export class CreateSecuritySplitDto {
  @ApiProperty({
    example: "2022-07-18",
    description: "The day the split took effect.",
  })
  @IsCalendarDate()
  splitDate: string;

  @ApiProperty({
    example: 3,
    description: "Shares held after the split, for every `oldShares` before.",
  })
  @IsShareQuantity()
  @IsPositive()
  @Max(MAX_SPLIT_SHARES)
  newShares: number;

  @ApiProperty({ example: 2 })
  @IsShareQuantity()
  @IsPositive()
  @Max(MAX_SPLIT_SHARES)
  oldShares: number;
}
