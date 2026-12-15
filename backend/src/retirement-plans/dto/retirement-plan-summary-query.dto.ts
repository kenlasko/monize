import { ApiPropertyOptional } from "@nestjs/swagger";
import { Transform } from "class-transformer";
import { IsInt, IsOptional, Max, Min } from "class-validator";
import {
  RETIREMENT_PLAN_MAX_TAX_YEAR,
  RETIREMENT_PLAN_MIN_TAX_YEAR,
} from "../retirement-plan-limits";

/**
 * An empty `taxYear` is no year, not the 0 `Number("")` would make. Only four
 * plain digits read as a year: `Number` alone would accept `2e3`, `0x7EA` or
 * ` 2026 `. Anything else, a repeated key (an array) included, is left as it
 * is, so `IsInt` refuses it.
 */
function emptyAsAbsent(value: unknown): unknown {
  if (value === "" || value === null || value === undefined) return undefined;
  if (typeof value === "string" && /^\d{4}$/.test(value)) return Number(value);
  return value;
}

/** `GET /retirement-plans/summary` (docs/specs/retirement-accounts.md section 6.7). */
export class RetirementPlanSummaryQueryDto {
  @ApiPropertyOptional({
    example: 2026,
    description:
      "The tax year to summarise; defaults to the plan year today falls in, per plan",
  })
  @IsOptional()
  @Transform(({ value }) => emptyAsAbsent(value))
  @IsInt()
  @Min(RETIREMENT_PLAN_MIN_TAX_YEAR)
  @Max(RETIREMENT_PLAN_MAX_TAX_YEAR)
  taxYear?: number;
}
