import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Transform, Type } from "class-transformer";
import {
  ArrayMaxSize,
  IsArray,
  IsUUID,
  Max,
  Min,
  ValidateIf,
  ValidateNested,
} from "class-validator";
import { IsCalendarDate } from "../../common/validators/is-calendar-date.validator";
import { IsMoneyAmount } from "../../common/validators/is-money-amount.validator";
import {
  MAX_RETIREMENT_PLAN_YEAR_LIMITS,
  RETIREMENT_PLAN_AMOUNT_MAX,
} from "../retirement-plan-limits";
import { lowercaseId } from "./retirement-plan.dto";

/**
 * A figure typed into a box: `""` is no figure (`null`), as the payroll
 * deduction DTO reads it, and a numeric string is its number. Anything else is
 * left for the validators to refuse; `Number("")` and `Number(" ")` are 0,
 * which is why the blank case is handled first and never converted.
 */
const amountValue = ({ value }: { value: unknown }) => {
  if (value === "") return null;
  if (typeof value === "string" && value.trim() !== "") return Number(value);
  return value;
};

/** One limit's figure for the year; `null` deletes the year's figure. */
export class RetirementPlanYearLimitDto {
  @ApiProperty({ format: "uuid", description: "A limit of this plan" })
  @Transform(lowercaseId)
  @IsUUID()
  limitId: string;

  @ApiProperty({
    example: 32490,
    nullable: true,
    description:
      "The year's figure in the plan's currency, at least 0; null deletes it",
  })
  @Transform(amountValue)
  @ValidateIf((_o, v) => v !== null)
  @IsMoneyAmount()
  @Min(0)
  @Max(RETIREMENT_PLAN_AMOUNT_MAX)
  amount: number | null;
}

/**
 * `PUT /retirement-plans/:id/years/:taxYear` (spec section 6.7): the year's
 * own deadline and its limit figures, written together. A deadline not sent and
 * limits not named are left as they are.
 */
export class PutRetirementPlanYearDto {
  @ApiPropertyOptional({
    example: "2026-03-02",
    nullable: true,
    description:
      "The year's own deadline; null uses the plan's default, and a deadline not sent is left as stored",
  })
  @Transform(({ value }: { value: unknown }) => (value === "" ? null : value))
  @ValidateIf((_o, v) => v !== null && v !== undefined)
  @IsCalendarDate({
    message: "deadline must be a real YYYY-MM-DD calendar date",
  })
  deadline?: string | null;

  @ApiProperty({
    type: [RetirementPlanYearLimitDto],
    maxItems: MAX_RETIREMENT_PLAN_YEAR_LIMITS,
  })
  @IsArray()
  @ArrayMaxSize(MAX_RETIREMENT_PLAN_YEAR_LIMITS)
  @ValidateNested({ each: true })
  @Type(() => RetirementPlanYearLimitDto)
  limits: RetirementPlanYearLimitDto[];
}
