import { ApiPropertyOptional } from "@nestjs/swagger";
import { Transform } from "class-transformer";
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  ValidateIf,
} from "class-validator";
import { IsAccountFilterIds } from "../../common/validators/is-account-filter-ids.validator";
import { splitCsv } from "../../common/helpers/split-csv";
import { ReportQueryDto } from "./report-query.dto";

/** Surrounding whitespace is a paste artifact, never part of a tag key or value. */
const trimmed = ({ value }: { value: unknown }) =>
  typeof value === "string" ? value.trim() : value;

/**
 * Monthly Breakdown takes the account scope the other income and spending
 * reports take (`docs/specs/report-tag-key-breakdown.md` section 11.5), and the
 * tag value filter of Spending by Category (section 11.5.1); absent means every
 * account and every row, as it always was.
 */
export class MonthlyCategoryBreakdownQueryDto extends ReportQueryDto {
  @ApiPropertyOptional({
    description: "Account ids to restrict the report to (comma-separated)",
    type: [String],
  })
  @IsOptional()
  @Transform(splitCsv)
  @IsArray()
  // Bounded because an unbounded array is a lever on the query planner, and
  // `common/array-bound-dto.spec.ts` fails a new one without a cap.
  @ArrayMaxSize(200)
  @IsAccountFilterIds()
  accountIds?: string[];

  @ApiPropertyOptional({
    description:
      "Column width: one calendar month or one calendar year. Defaults to month.",
    enum: ["month", "year"],
  })
  @IsOptional()
  @IsIn(["month", "year"])
  period?: "month" | "year";

  /**
   * Restrict the report to rows carrying `tagKey:tagValue`
   * (`docs/specs/report-tag-key-breakdown.md` section 11.5.1), the filter
   * Spending by Category takes. The two travel together: validation runs on
   * either as soon as one is present, so a half-specified filter is a 400 and
   * never a silently unfiltered report.
   */
  @ApiPropertyOptional({
    description:
      "Bare KEY of a KEY:VALUE tag to filter by (e.g. 'scope'). Requires tagValue.",
  })
  @ValidateIf(
    (o: MonthlyCategoryBreakdownQueryDto) =>
      o.tagKey !== undefined || o.tagValue !== undefined,
  )
  @Transform(trimmed)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  tagKey?: string;

  @ApiPropertyOptional({
    description:
      "Value of the tag key to filter by (e.g. 'household'). Requires tagKey.",
  })
  @ValidateIf(
    (o: MonthlyCategoryBreakdownQueryDto) =>
      o.tagKey !== undefined || o.tagValue !== undefined,
  )
  @Transform(trimmed)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  tagValue?: string;
}
