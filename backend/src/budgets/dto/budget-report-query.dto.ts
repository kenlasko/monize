import {
  IsOptional,
  IsInt,
  Min,
  Max,
  IsArray,
  IsUUID,
  IsString,
  Matches,
  ValidateIf,
  IsDefined,
  ValidatorConstraint,
  ValidatorConstraintInterface,
  ValidationArguments,
  Validate,
} from "class-validator";
import { Transform, Type } from "class-transformer";
import { ApiPropertyOptional } from "@nestjs/swagger";
import {
  BUDGET_REPORT_MONTH_PATTERN,
  MAX_BUDGET_REPORT_MONTHS,
  monthSpan,
} from "../budget-report-window";

/**
 * `endMonth` on or after `startMonth` and within `MAX_BUDGET_REPORT_MONTHS` of
 * it, inclusive. A bad shape is reported by each field's own `Matches`, so it
 * passes here rather than putting two messages on one mistake.
 */
@ValidatorConstraint({ name: "isBudgetReportMonthRange", async: false })
export class IsBudgetReportMonthRangeConstraint implements ValidatorConstraintInterface {
  validate(value: unknown, args: ValidationArguments): boolean {
    const start = (args.object as BudgetReportMonthsQueryDto).startMonth;
    if (
      typeof value !== "string" ||
      typeof start !== "string" ||
      !BUDGET_REPORT_MONTH_PATTERN.test(value) ||
      !BUDGET_REPORT_MONTH_PATTERN.test(start)
    ) {
      return true;
    }
    const span = monthSpan(start, value);
    return span >= 1 && span <= MAX_BUDGET_REPORT_MONTHS;
  }

  defaultMessage(): string {
    return `endMonth must be on or after startMonth and no more than ${MAX_BUDGET_REPORT_MONTHS} months from it`;
  }
}

/**
 * The window a query names, an empty or null field read as absent (the
 * `ValidateIf` on each lets one through), or `undefined` for the `months` form.
 */
export function reportMonthsOf(
  query: Pick<BudgetReportMonthsQueryDto, "startMonth" | "endMonth">,
): { startMonth?: string; endMonth?: string } | undefined {
  const startMonth = query.startMonth || undefined;
  const endMonth = query.endMonth || undefined;
  if (startMonth === undefined && endMonth === undefined) return undefined;
  return { startMonth, endMonth };
}

/** The window of a budget report: `startMonth` and `endMonth`, both optional. */
export class BudgetReportMonthsQueryDto {
  @ApiPropertyOptional({
    description:
      "First month of the window (YYYY-MM, 1900-2100). Requires endMonth. Absent with endMonth given: from the budget's first month (All Time).",
    example: "2025-12",
  })
  @IsOptional()
  @ValidateIf((_o, v) => v !== null && v !== "")
  @IsString()
  @Matches(BUDGET_REPORT_MONTH_PATTERN, {
    message: "startMonth must be a YYYY-MM month from 1900 to 2100",
  })
  startMonth?: string;

  @ApiPropertyOptional({
    description: `Last month of the window (YYYY-MM, 1900-2100), on or after startMonth and at most ${MAX_BUDGET_REPORT_MONTHS} months from it. Takes precedence over months.`,
    example: "2026-11",
  })
  @ValidateIf(
    (o: BudgetReportMonthsQueryDto, v) =>
      (v !== undefined && v !== null && v !== "") ||
      (o.startMonth !== undefined &&
        o.startMonth !== null &&
        o.startMonth !== ""),
  )
  @IsDefined({ message: "endMonth is required when startMonth is given" })
  @IsString()
  @Matches(BUDGET_REPORT_MONTH_PATTERN, {
    message: "endMonth must be a YYYY-MM month from 1900 to 2100",
  })
  @Validate(IsBudgetReportMonthRangeConstraint)
  endMonth?: string;
}

export class BudgetReportQueryDto extends BudgetReportMonthsQueryDto {
  @ApiPropertyOptional({
    description:
      "Number of months to include in the report (1-24), ending with the current month. Ignored when startMonth or endMonth is given.",
    default: 6,
    minimum: 1,
    maximum: 24,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(24)
  months?: number = 6;

  @ApiPropertyOptional({
    description: "Filter to specific category IDs",
    type: [String],
  })
  @IsOptional()
  @IsArray()
  @IsUUID("4", { each: true })
  @Transform(({ value }) => {
    if (typeof value === "string") return [value];
    return value;
  })
  categoryIds?: string[];
}

/** `GET /budgets/:id/reports/annual`: the calendar year to report. */
export class BudgetAnnualReportQueryDto {
  @ApiPropertyOptional({
    description: "Calendar year (1900-2100)",
    example: 2027,
  })
  @Type(() => Number)
  @IsInt()
  @Min(1900)
  @Max(2100)
  year: number;
}
