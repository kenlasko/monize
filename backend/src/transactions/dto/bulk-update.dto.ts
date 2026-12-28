import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsDateString,
  IsBoolean,
  IsObject,
  IsIn,
  IsEnum,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Matches,
  Min,
  ValidateNested,
  ValidateIf,
} from "class-validator";
import { Type } from "class-transformer";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { TransactionStatus } from "../entities/transaction.entity";
import { SanitizeHtml } from "../../common/decorators/sanitize-html.decorator";
import { TRANSACTION_NOTE_MAX_LENGTH } from "../../common/transaction-note";
import { TRANSACTION_PAYEE_NAME_MAX_LENGTH } from "./create-transaction.dto";

import { IncomeExpenseSide } from "../../common/income-expense-posting";
import { SANKEY_FLOW_NODE_PATTERN } from "../../built-in-reports/sankey-flow-register";
import { TAG_KEY_FILTER_OPS, TagKeyFilterOp } from "../tag-key-filter.util";
import { AMOUNT_DIRECTIONS, AmountDirection } from "../amount-range.util";

/**
 * The register's filters beyond accounts, dates, categories, payees, tags,
 * amounts and search: entry status, entry currency, attachment presence and
 * the KEY:VALUE tag filter. Defined once for both selection scopes, the
 * report's and the ordinary register's select-all, so neither can omit a
 * filter the register applies; both read them through
 * `applyRegisterRowNarrowing` (`register-row-narrowing.ts`), the listing's
 * own predicate.
 */
class RegisterNarrowingFiltersDto {
  @ApiPropertyOptional({ enum: TransactionStatus, isArray: true })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsEnum(TransactionStatus, { each: true })
  statuses?: TransactionStatus[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @IsString({ each: true })
  @MaxLength(10, { each: true })
  originalCurrencyCodes?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  hasAttachments?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  tagKey?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsIn(TAG_KEY_FILTER_OPS)
  tagKeyOp?: TagKeyFilterOp;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  tagKeyValue?: string;
}

class ReportCategoryScopeDto extends RegisterNarrowingFiltersDto {
  @ApiProperty({ enum: IncomeExpenseSide })
  @IsEnum(IncomeExpenseSide)
  reportSide: IncomeExpenseSide;
}

/**
 * Upper bound on an id list in the bulk filter: the most the register's own
 * list request can carry, so a select-all accepts exactly what the register
 * could list and no more. That request sends each list comma-joined in its
 * query string, inside Node's default 16 KiB request-header limit, at 37 bytes
 * per UUID with its separator; no id list it can send is longer than this.
 * The account list it sends is not in the page URL, so it is held to this
 * and not to the client's stricter page-URL cap (`MAX_FILTER_IDS` in
 * frontend/src/lib/payee-selection.ts), which every payee list is under.
 */
export const MAX_FILTER_IDS = Math.floor((16 * 1024) / 37);

/**
 * The register's filters for a select-all ("filter" mode) bulk command. Every
 * filter the register's list request sends belongs here: one it lists by and
 * this omits widens the command past the rows the person saw and confirmed.
 */
export class BulkUpdateFilterDto extends RegisterNarrowingFiltersDto {
  // With no account filter the register sends every visible account.
  @ApiPropertyOptional({ description: "Filter by account IDs" })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_FILTER_IDS)
  @IsUUID("4", { each: true })
  accountIds?: string[];

  @ApiPropertyOptional({ description: "Start date (YYYY-MM-DD)" })
  @IsOptional()
  @IsDateString()
  startDate?: string;

  @ApiPropertyOptional({ description: "End date (YYYY-MM-DD)" })
  @IsOptional()
  @IsDateString()
  endDate?: string;

  @ApiPropertyOptional({ description: "Filter by category IDs" })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_FILTER_IDS)
  @IsString({ each: true })
  @MaxLength(40, { each: true })
  categoryIds?: string[];

  @ApiPropertyOptional({ description: "Filter by payee IDs" })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_FILTER_IDS)
  @IsUUID("4", { each: true })
  payeeIds?: string[];

  @ApiPropertyOptional({
    description:
      "Hide these payees; transactions with no payee are kept (the register's excludePayeeIds)",
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_FILTER_IDS)
  @IsUUID("4", { each: true })
  excludePayeeIds?: string[];

  @ApiPropertyOptional({ description: "Search text" })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  search?: string;

  @ApiPropertyOptional({ description: "Minimum amount (inclusive)" })
  @IsOptional()
  @IsNumber()
  @Min(-999999999999)
  @Max(999999999999)
  amountFrom?: number;

  @ApiPropertyOptional({ description: "Maximum amount (inclusive)" })
  @IsOptional()
  @IsNumber()
  @Min(-999999999999)
  @Max(999999999999)
  amountTo?: number;

  @ApiPropertyOptional({
    description:
      "How amountFrom / amountTo read the sign, as the register's " +
      "amountDirection: absent, they bound the signed amount; present, they " +
      "bound its size, and `in` / `out` keep only that sign",
    enum: AMOUNT_DIRECTIONS,
  })
  // Not @IsOptional(), which lets null through: a command that acts on rows
  // refuses a direction it does not know, as the register does.
  @ValidateIf((o) => o.amountDirection !== undefined)
  @IsIn(AMOUNT_DIRECTIONS)
  amountDirection?: AmountDirection;

  @ApiPropertyOptional({ description: "Filter by tag IDs" })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_FILTER_IDS)
  @IsUUID("4", { each: true })
  tagIds?: string[];

  @ApiPropertyOptional({
    description:
      "Only what this budget's float counts, as the register's floatBudgetId",
  })
  // Required with floatCategoryId: a breakdown row with no budget is refused,
  // as the register refuses it, never read as no filter.
  @ValidateIf(
    (o) => o.floatBudgetId !== undefined || o.floatCategoryId !== undefined,
  )
  @IsUUID()
  floatBudgetId?: string;

  @ApiPropertyOptional({
    description:
      "With floatBudgetId: one row of the float's breakdown, a category ID or `uncategorized`",
  })
  @ValidateIf((o) => o.floatCategoryId !== undefined)
  @IsString()
  @Matches(
    /^(uncategorized|[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})$/,
  )
  floatCategoryId?: string;

  @ApiPropertyOptional({
    description:
      "Only the transfers one Cash Flow Sankey node counts, as the register's flowNode",
  })
  // Each is required with the other, as the register requires them: a node
  // with no accounts is refused, never read as no filter.
  @ValidateIf((o) => o.flowNode !== undefined || o.flowAccountIds !== undefined)
  @IsString()
  @Matches(SANKEY_FLOW_NODE_PATTERN)
  flowNode?: string;

  @ApiPropertyOptional({
    description: "With flowNode: the accounts the report covered",
    type: [String],
  })
  @ValidateIf((o) => o.flowNode !== undefined || o.flowAccountIds !== undefined)
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_FILTER_IDS)
  @IsUUID("4", { each: true })
  flowAccountIds?: string[];
}

// The register already accepts at most 10 MiB of JSON. Each UUID in an
// array needs 36 characters, two quotes and a separator. This bound keeps
// every selection that fits in a request, including large lists of exclusions.
const MAX_SELECTION_IDS = Math.floor((10 * 1024 * 1024) / 39);

export class BulkSelectionDto {
  @ApiPropertyOptional()
  @IsOptional()
  @Matches(/^[a-f0-9]{64}$/)
  previewDigest?: string;

  @ApiPropertyOptional({ type: ReportCategoryScopeDto })
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => ReportCategoryScopeDto)
  reportCategoryScope?: ReportCategoryScopeDto;

  @ApiProperty({
    description:
      'Selection mode: "ids" for explicit IDs, "filter" for filter-based',
    enum: ["ids", "filter"],
  })
  @IsEnum(["ids", "filter"])
  mode: "ids" | "filter";

  @ApiPropertyOptional({
    description: 'Transaction IDs (required when mode is "ids")',
    type: [String],
    maxItems: MAX_SELECTION_IDS,
  })
  @ValidateIf((o) => o.mode === "ids")
  @IsArray()
  @ArrayMaxSize(MAX_SELECTION_IDS)
  @IsUUID("4", { each: true })
  transactionIds?: string[];

  @ApiPropertyOptional({
    description: 'Filters (used when mode is "filter")',
  })
  @ValidateIf((o) => o.mode === "filter" || o.reportCategoryScope != null)
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => BulkUpdateFilterDto)
  filters?: BulkUpdateFilterDto;

  @ApiPropertyOptional({
    description:
      'Transaction IDs to exclude (used when mode is "filter" to deselect specific items)',
    type: [String],
    maxItems: MAX_SELECTION_IDS,
  })
  @ValidateIf((o) => o.mode === "filter")
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_SELECTION_IDS)
  @IsUUID("4", { each: true })
  excludedIds?: string[];
}

/** The register's budget float filter, as a bulk update carries it. */
export class BulkFloatFilterDto {
  @ApiProperty({ description: "The budget whose float the register showed" })
  @IsUUID()
  floatBudgetId: string;

  @ApiPropertyOptional({
    description:
      "One row of the float's breakdown: a category ID or `uncategorized`",
  })
  @ValidateIf((o) => o.floatCategoryId !== undefined)
  @IsString()
  @Matches(
    /^(uncategorized|[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})$/,
  )
  floatCategoryId?: string;
}

/** The register's Sankey transfer filter, as a bulk update carries it. */
export class BulkSankeyFlowFilterDto {
  @ApiProperty({
    description:
      "The Cash Flow Sankey node whose transfers the register showed",
  })
  @IsString()
  @Matches(SANKEY_FLOW_NODE_PATTERN)
  flowNode: string;

  @ApiProperty({
    description: "The accounts the report covered",
    type: [String],
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_FILTER_IDS)
  @IsUUID("4", { each: true })
  flowAccountIds: string[];
}

export class BulkUpdateDto extends BulkSelectionDto {
  @ApiPropertyOptional({ description: "Set payee ID (null to clear)" })
  @IsOptional()
  @IsUUID("4")
  payeeId?: string | null;

  @ApiPropertyOptional({ description: "Set payee name (null to clear)" })
  @IsOptional()
  @IsString()
  @MaxLength(TRANSACTION_PAYEE_NAME_MAX_LENGTH)
  @SanitizeHtml()
  payeeName?: string | null;

  @ApiPropertyOptional({ description: "Set category ID (null to clear)" })
  @IsOptional()
  @IsUUID("4")
  categoryId?: string | null;

  @ApiPropertyOptional({ description: "Set description (null to clear)" })
  @IsOptional()
  @IsString()
  @MaxLength(TRANSACTION_NOTE_MAX_LENGTH)
  @SanitizeHtml()
  description?: string | null;

  @ApiPropertyOptional({
    description: "Set status",
    enum: TransactionStatus,
  })
  @IsOptional()
  @IsEnum(TransactionStatus)
  status?: TransactionStatus;

  @ApiPropertyOptional({
    description: "Set tag IDs (empty array to clear all tags)",
    type: [String],
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @IsUUID("4", { each: true })
  tagIds?: string[];

  @ApiPropertyOptional({
    description:
      "Category filter active in the UI when the bulk update was issued. " +
      "Restricts split-line recategorization to lines currently in these " +
      "categories (descendant-expanded), regardless of selection mode; does " +
      "not affect which transactions are selected. May include the " +
      '"uncategorized"/"transfer" pseudo-ids, which are ignored.',
    type: [String],
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_FILTER_IDS)
  @IsString({ each: true })
  @MaxLength(40, { each: true })
  categoryFilterIds?: string[];

  @ApiPropertyOptional({
    description:
      "Search text active in the UI when the bulk update was issued, in " +
      "either selection mode. Like categoryFilterIds it selects nothing: an " +
      "is:transfer term means a split was listed by its transfer line, so " +
      "none of its category lines is recategorized.",
  })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  searchFilter?: string;

  @ApiPropertyOptional({
    description:
      "Amount range active in the UI when the bulk update was issued, in " +
      "either selection mode. It selects nothing: under a category or tag " +
      "filter the register shows a split's in-range lines only, and only " +
      "those are recategorized.",
  })
  @IsOptional()
  @IsNumber()
  @Min(-999999999999)
  @Max(999999999999)
  amountFilterFrom?: number;

  @ApiPropertyOptional({
    description: "Upper bound of amountFilterFrom's range.",
  })
  @IsOptional()
  @IsNumber()
  @Min(-999999999999)
  @Max(999999999999)
  amountFilterTo?: number;

  @ApiPropertyOptional({
    description:
      "How amountFilterFrom / amountFilterTo read the sign, as the " +
      "register's amountDirection. Like them it selects nothing.",
    enum: AMOUNT_DIRECTIONS,
  })
  @ValidateIf((o) => o.amountFilterDirection !== undefined)
  @IsIn(AMOUNT_DIRECTIONS)
  amountFilterDirection?: AmountDirection;

  @ApiPropertyOptional({
    description:
      "Tag filter active in the UI, in either selection mode. It selects " +
      "nothing: with an amount range it makes the register show a split's " +
      "in-range lines only, and only those are recategorized.",
    type: [String],
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_FILTER_IDS)
  @IsUUID("4", { each: true })
  tagFilterIds?: string[];

  @ApiPropertyOptional({
    description:
      "The budget float filter active in the UI (Where the Float Went): " +
      "restricts split-line recategorization to the lines the float counts, " +
      "regardless of selection mode; does not affect which transactions are " +
      "selected.",
    type: BulkFloatFilterDto,
  })
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => BulkFloatFilterDto)
  floatFilter?: BulkFloatFilterDto;

  @ApiPropertyOptional({
    description:
      "The Cash Flow Sankey transfer filter active in the UI: the register " +
      "drew a split by the node's transfer lines, so a Transfer category " +
      "reaches those lines and no other, regardless of selection mode; does " +
      "not affect which transactions are selected.",
    type: BulkSankeyFlowFilterDto,
  })
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => BulkSankeyFlowFilterDto)
  flowFilter?: BulkSankeyFlowFilterDto;
}

export class BulkDeleteDto extends BulkSelectionDto {}
