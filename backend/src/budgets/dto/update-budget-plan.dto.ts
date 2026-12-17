import {
  ArrayMaxSize,
  IsArray,
  IsNumber,
  IsUUID,
  Matches,
  Max,
  Min,
  ValidateIf,
  ValidateNested,
} from "class-validator";
import { ApiProperty } from "@nestjs/swagger";
import { Type } from "class-transformer";

/** One cell of the annual plan (docs/specs/budget-monthly-plan.md). */
export class BudgetPlanCellDto {
  @ApiProperty({ description: "Budget line (budget category) ID" })
  @IsUUID()
  budgetCategoryId: string;

  @ApiProperty({ description: "Calendar month, YYYY-MM", example: "2027-04" })
  // 1900 to 2099, the years the annual report takes: a year PostgreSQL
  // cannot hold as a DATE is a 400 here, not a failed insert.
  @Matches(/^(19|20)\d{2}-(0[1-9]|1[0-2])$/)
  month: string;

  @ApiProperty({
    description:
      "The month's planned amount in the budget's currency; null clears it, so the month plans the line's own amount",
    nullable: true,
    type: Number,
  })
  @ValidateIf((_o, v) => v !== null)
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(0)
  @Max(999999999999)
  amount: number | null;
}

export class UpdateBudgetPlanDto {
  @ApiProperty({
    description: "The cells to write; a cell not listed is left as it is",
    type: [BudgetPlanCellDto],
  })
  @IsArray()
  // Twelve months of 500 lines.
  @ArrayMaxSize(6000)
  @ValidateNested({ each: true })
  @Type(() => BudgetPlanCellDto)
  cells: BudgetPlanCellDto[];
}
