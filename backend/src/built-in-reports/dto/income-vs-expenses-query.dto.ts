import { ApiPropertyOptional } from "@nestjs/swagger";
import { Transform } from "class-transformer";
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from "class-validator";
import { IsAccountFilterIds } from "../../common/validators/is-account-filter-ids.validator";
import { ReportQueryDto } from "./report-query.dto";
import { splitCsv } from "../../common/helpers/split-csv";
import {
  CATEGORY_GROUP_FILTER_ID,
  MAX_CATEGORY_GROUP_FILTER_IDS,
} from "../../reports/category-group-scope";

/** Surrounding whitespace is a paste artifact, never part of a tag key. */
const trimmed = ({ value }: { value: unknown }) =>
  typeof value === "string" ? value.trim() : value;

/**
 * Income vs Expenses is the one answer the full report and the dashboard widget
 * both draw, so the settings the widget carried on the client -- which
 * accounts, and how wide a bar is -- are asked of the server instead of applied
 * to its answer.
 */
export class IncomeVsExpensesQueryDto extends ReportQueryDto {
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

  /**
   * The account boundary a tagged transfer is judged against when `accountIds`
   * is absent (`docs/specs/report-tag-key-breakdown.md` section 10.8.1): the
   * accounts the client's account picker offers, so the default "All Accounts"
   * reads the tagged flows exactly as selecting every offered account does.
   * Scopes ONLY `taggedInflows` / `taggedOutflows`; income, expenses and net
   * stay unfiltered. Ignored when `accountIds` is non-empty.
   */
  @ApiPropertyOptional({
    description:
      "Account ids (comma-separated) that bound the tagged transfer flows when accountIds is absent. Income and expenses are not filtered by it.",
    type: [String],
  })
  @IsOptional()
  @Transform(splitCsv)
  @IsArray()
  @ArrayMaxSize(200)
  @IsAccountFilterIds()
  transferScopeAccountIds?: string[];

  @ApiPropertyOptional({
    description: "Width of one bar. Defaults to month.",
    enum: ["month", "week", "year"],
  })
  @IsOptional()
  @IsIn(["month", "week", "year"])
  bucket?: "month" | "week" | "year";

  @ApiPropertyOptional({
    description:
      "Day a week bucket starts on, 0 = Sunday through 6 = Saturday. Defaults to Monday.",
  })
  @IsOptional()
  @Transform(({ value }) => (value === undefined ? value : Number(value)))
  @IsInt()
  @Min(0)
  @Max(6)
  weekStartsOn?: number;

  /**
   * Bare KEY of a `KEY:VALUE` tag (e.g. "scope") to partition the report by
   * (`docs/specs/report-tag-key-breakdown.md`). Absent -> today's response,
   * byte-for-byte unchanged. Present -> the response additionally carries
   * `tagKey` and `buckets`, one per discovered value plus the reserved
   * untagged bucket. Never a value list -- the server discovers the values
   * itself, the client never asserts them.
   */
  @ApiPropertyOptional({
    description:
      "Bare KEY of a KEY:VALUE tag to break the report down by (e.g. 'scope'). Absent renders today's response unchanged.",
  })
  @IsOptional()
  @Transform(trimmed)
  @IsString()
  @MaxLength(100)
  tagKey?: string;

  @ApiPropertyOptional({
    description:
      "Category group ids (comma-separated) to restrict every figure to, " +
      "matched against each row's effective group; 'none' matches rows with " +
      "no group or no category.",
    type: [String],
  })
  @IsOptional()
  @Transform(splitCsv)
  @IsArray()
  @ArrayMaxSize(MAX_CATEGORY_GROUP_FILTER_IDS)
  @IsString({ each: true })
  @Matches(CATEGORY_GROUP_FILTER_ID, {
    each: true,
    message: "categoryGroupIds must hold category group UUIDs or 'none'",
  })
  categoryGroupIds?: string[];

  @ApiPropertyOptional({
    description:
      "categoryGroup adds categoryGroups, the figures by effective category " +
      "group. Absent renders today's response unchanged.",
    enum: ["categoryGroup"],
  })
  @IsOptional()
  @IsIn(["categoryGroup"])
  groupBy?: "categoryGroup";

  /**
   * Add the realized capital gains and losses of the sales in the window
   * (`realized` on the response and the realized fields of each period),
   * through the same replay the Realized Gains report reads. Absent or false
   * renders today's response unchanged; unrealized gains are never included.
   */
  @ApiPropertyOptional({
    description:
      "Add the window's realized capital gains and losses beside income and " +
      "expenses. Defaults to false.",
  })
  @IsOptional()
  @Transform(({ value }) =>
    value === "true" ? true : value === "false" || value === "" ? false : value,
  )
  @IsBoolean()
  includeRealizedGains?: boolean;
}
