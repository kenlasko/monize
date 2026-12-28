import {
  ArrayMaxSize,
  IsString,
  IsOptional,
  IsEnum,
  IsBoolean,
  IsArray,
  IsUUID,
  IsObject,
  IsIn,
  MaxLength,
  ValidateNested,
  IsDateString,
  IsNumber,
  Min,
  Max,
  Matches,
  ValidatorConstraint,
  ValidatorConstraintInterface,
  ValidationArguments,
  Validate,
  isUUID,
  ValidateIf,
} from "class-validator";
import { Type, Transform } from "class-transformer";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { SanitizeHtml } from "../../common/decorators/sanitize-html.decorator";
import {
  ReportViewType,
  TimeframeType,
  GroupByType,
  MetricType,
  DirectionFilter,
  ReportCategoryType,
  TransferMeasure,
  TableColumn,
  SortDirection,
  PivotField,
  PivotSortBy,
  PivotPercentOf,
} from "../entities/custom-report.entity";
import {
  MAX_TAG_MATCH_RULES,
  MAX_TAG_MATCH_TERM_LENGTH,
  TAG_MATCH_OPS,
  TAG_MATCH_PARTS,
  TagMatchOp,
  TagMatchPart,
} from "../../tags/tag-name-match.util";
import {
  CATEGORY_GROUP_FILTER_ID,
  MAX_CATEGORY_GROUP_FILTER_IDS,
} from "../category-group-scope";

@ValidatorConstraint({ name: "isStringOrStringArray", async: false })
class IsStringOrStringArray implements ValidatorConstraintInterface {
  validate(value: unknown) {
    if (typeof value === "string") return value.length <= 500;
    if (Array.isArray(value))
      return value.every((v) => typeof v === "string" && v.length <= 500);
    return false;
  }

  defaultMessage() {
    return "value must be a string (max 500 chars) or an array of strings";
  }
}

/**
 * An "all except" payee condition binds its ids against the uuid column in
 * `<> ALL(:ids)`, so anything but a payee id is refused here rather than
 * failing the run. An include condition keeps the contract it had, so a
 * report saved before this check still saves; any UUID version is a payee id.
 */
@ValidatorConstraint({ name: "payeeValuesAreUuids", async: false })
class PayeeValuesAreUuids implements ValidatorConstraintInterface {
  validate(value: unknown, args: ValidationArguments) {
    const condition = args.object as { field?: unknown; exclude?: unknown };
    if (condition.field !== "payee" || condition.exclude !== true) return true;
    const values = Array.isArray(value) ? value : [value];
    return values.every(
      (v) => typeof v === "string" && (v === "" || isUUID(v)),
    );
  }

  defaultMessage() {
    return "a payee condition's values must be payee ids";
  }
}

/** `exclude` is the payee picker's "all except" mode; no other field has one. */
@ValidatorConstraint({ name: "excludeOnlyOnPayee", async: false })
class ExcludeOnlyOnPayee implements ValidatorConstraintInterface {
  validate(value: unknown, args: ValidationArguments) {
    if (value === undefined || value === false) return true;
    const condition = args.object as { field?: unknown };
    return value === true && condition.field === "payee";
  }

  defaultMessage() {
    return "exclude must be a boolean and is only allowed on a payee condition";
  }
}

/**
 * `tagRules` is what a `tagPattern` condition matches on, so that field needs
 * the list (empty while unfinished) and no other field may carry one.
 */
@ValidatorConstraint({ name: "tagRulesOnlyOnTagPattern", async: false })
class TagRulesOnlyOnTagPattern implements ValidatorConstraintInterface {
  validate(value: unknown, args: ValidationArguments) {
    const condition = args.object as { field?: unknown };
    if (condition.field === "tagPattern") return Array.isArray(value);
    return value === undefined;
  }

  defaultMessage() {
    return "tagRules is required on a tagPattern condition and only allowed there";
  }
}

/**
 * A `tagPattern` condition matches on its rules and keeps no value: an id
 * left there would read, to the tag-reference scans, as the report using a
 * tag it never filters on.
 */
@ValidatorConstraint({ name: "noValueOnTagPattern", async: false })
class NoValueOnTagPattern implements ValidatorConstraintInterface {
  validate(value: unknown, args: ValidationArguments) {
    const condition = args.object as { field?: unknown };
    if (condition.field !== "tagPattern") return true;
    return value === "" || (Array.isArray(value) && value.length === 0);
  }

  defaultMessage() {
    return "a tagPattern condition's value must be empty";
  }
}

const FILTER_FIELDS = [
  "account",
  "category",
  "payee",
  "tag",
  "tagPattern",
  "text",
] as const;

export class TagMatchRuleDto {
  @ApiProperty({
    description:
      "Part of the tag name to compare: the whole name, or the key or value of a key:value tag",
    enum: TAG_MATCH_PARTS,
  })
  @IsIn(TAG_MATCH_PARTS)
  part: TagMatchPart;

  @ApiProperty({
    description:
      "How to compare, case-insensitively; wildcard reads * as any characters and ? as one",
    enum: TAG_MATCH_OPS,
  })
  @IsIn(TAG_MATCH_OPS)
  op: TagMatchOp;

  @ApiProperty({
    description:
      "Text to compare with; a blank term leaves the rule unfinished",
    maxLength: MAX_TAG_MATCH_TERM_LENGTH,
  })
  @IsString()
  @MaxLength(MAX_TAG_MATCH_TERM_LENGTH)
  @SanitizeHtml()
  term: string;
}

export class FilterConditionDto {
  @ApiProperty({
    description: "Field to filter on",
    enum: FILTER_FIELDS,
  })
  @IsIn(FILTER_FIELDS)
  field: (typeof FILTER_FIELDS)[number];

  @ApiProperty({
    description:
      "Value to match (string[] of UUIDs for entity fields, string for text)",
    oneOf: [{ type: "string" }, { type: "array", items: { type: "string" } }],
  })
  @Validate(IsStringOrStringArray)
  @Validate(PayeeValuesAreUuids)
  @Validate(NoValueOnTagPattern)
  @Transform(({ value }) => {
    if (typeof value === "string") return value.replace(/[<>]/g, "");
    if (Array.isArray(value))
      return value.map((v: unknown) =>
        typeof v === "string" ? v.replace(/[<>]/g, "") : v,
      );
    return value;
  })
  value: string | string[];

  @ApiPropertyOptional({
    description:
      "Payee conditions only: match every payee EXCEPT the ones in value; transactions with no payee match",
  })
  @IsOptional()
  @Validate(ExcludeOnlyOnPayee)
  exclude?: boolean;

  @ApiPropertyOptional({
    description:
      "tagPattern conditions only: rules a tag's name must all satisfy; the tags are chosen when the report runs, so a tag created later that fits is included",
    type: [TagMatchRuleDto],
  })
  // Checked whenever either side is there: @IsOptional would skip a
  // tagPattern condition that left the list out.
  @ValidateIf(
    (o: FilterConditionDto) =>
      o.field === "tagPattern" || o.tagRules !== undefined,
  )
  @Validate(TagRulesOnlyOnTagPattern)
  @IsArray()
  @ArrayMaxSize(MAX_TAG_MATCH_RULES)
  @ValidateNested({ each: true })
  @Type(() => TagMatchRuleDto)
  tagRules?: TagMatchRuleDto[];
}

export class FilterGroupDto {
  @ApiProperty({
    description: "Conditions combined with OR",
    type: [FilterConditionDto],
  })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => FilterConditionDto)
  conditions: FilterConditionDto[];
}

export class ReportFiltersDto {
  @ApiPropertyOptional({ description: "Account IDs to filter by (legacy)" })
  @IsOptional()
  @IsArray()
  @IsUUID("4", { each: true })
  accountIds?: string[];

  @ApiPropertyOptional({ description: "Category IDs to filter by (legacy)" })
  @IsOptional()
  @IsArray()
  @IsUUID("4", { each: true })
  categoryIds?: string[];

  @ApiPropertyOptional({ description: "Payee IDs to filter by (legacy)" })
  @IsOptional()
  @IsArray()
  @IsUUID("4", { each: true })
  payeeIds?: string[];

  @ApiPropertyOptional({
    description: "Text to search in payee, description, or memo (legacy)",
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  @SanitizeHtml()
  searchText?: string;

  @ApiPropertyOptional({
    description: "Advanced filter groups (AND between groups, OR within)",
    type: [FilterGroupDto],
  })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => FilterGroupDto)
  filterGroups?: FilterGroupDto[];

  @ApiPropertyOptional({
    description:
      "Category group ids to restrict the report to, matched against each " +
      "line's EFFECTIVE group (its category's own, else its nearest " +
      "ancestor's); 'none' matches lines with no group or no category. " +
      "ANDed with every other filter, filter groups included.",
    type: [String],
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_CATEGORY_GROUP_FILTER_IDS)
  @IsString({ each: true })
  @Matches(CATEGORY_GROUP_FILTER_ID, {
    each: true,
    message: "categoryGroupIds must hold category group UUIDs or 'none'",
  })
  categoryGroupIds?: string[];
}

/** The longest tag key a pivot axis may name (a tag name is 100 at most). */
export const MAX_PIVOT_TAG_KEY_LENGTH = 100;

/** `tagKey` names the key of a TAG_KEY axis and no other field carries one. */
@ValidatorConstraint({ name: "tagKeyOnlyOnTagKeyAxis", async: false })
class TagKeyOnlyOnTagKeyAxis implements ValidatorConstraintInterface {
  validate(value: unknown, args: ValidationArguments) {
    const axis = args.object as { field?: unknown };
    if (axis.field === PivotField.TAG_KEY) {
      return typeof value === "string" && value.trim().length > 0;
    }
    return value === undefined;
  }

  defaultMessage() {
    return "tagKey is required on a TAG_KEY axis and only allowed there";
  }
}

export class PivotAxisDto {
  @ApiProperty({
    description: "Field the axis is grouped by",
    enum: PivotField,
  })
  @IsEnum(PivotField)
  field: PivotField;

  @ApiPropertyOptional({
    description:
      "TAG_KEY only: the key of key:value tags whose values are the headers",
    maxLength: MAX_PIVOT_TAG_KEY_LENGTH,
  })
  @ValidateIf(
    (o: PivotAxisDto) =>
      o.field === PivotField.TAG_KEY || o.tagKey !== undefined,
  )
  @Validate(TagKeyOnlyOnTagKeyAxis)
  @IsString()
  @MaxLength(MAX_PIVOT_TAG_KEY_LENGTH)
  @SanitizeHtml()
  tagKey?: string;

  @ApiPropertyOptional({
    description: "Order the headers by their label or by their total",
    enum: PivotSortBy,
  })
  @IsOptional()
  @IsEnum(PivotSortBy)
  sortBy?: PivotSortBy;

  @ApiPropertyOptional({ enum: SortDirection })
  @IsOptional()
  @IsEnum(SortDirection)
  sortDirection?: SortDirection;
}

export class PivotConfigDto {
  @ApiProperty({ type: PivotAxisDto })
  @IsObject()
  @ValidateNested()
  @Type(() => PivotAxisDto)
  rows: PivotAxisDto;

  @ApiProperty({ type: PivotAxisDto })
  @IsObject()
  @ValidateNested()
  @Type(() => PivotAxisDto)
  columns: PivotAxisDto;

  @ApiPropertyOptional({
    description: "What each cell's percentage is a share of",
    enum: PivotPercentOf,
  })
  @IsOptional()
  @IsEnum(PivotPercentOf)
  percentOf?: PivotPercentOf;

  @ApiPropertyOptional({
    description:
      "Reconcile the tag key against the balances of the accounts the " +
      "report's Account filter names; only with exactly one TAG_KEY axis",
  })
  @IsOptional()
  @IsBoolean()
  reconcileAccounts?: boolean;

  @ApiPropertyOptional({
    description:
      "Add realized capital gains and losses to an INCOME_EXPENSE pivot that " +
      "totals both directions and every category type",
  })
  @IsOptional()
  @IsBoolean()
  includeRealizedGains?: boolean;
}

export class ReportConfigDto {
  @ApiPropertyOptional({ description: "Metric to calculate", enum: MetricType })
  @IsOptional()
  @IsEnum(MetricType)
  metric?: MetricType;

  @ApiPropertyOptional({ description: "Include transfers in calculations" })
  @IsOptional()
  @IsBoolean()
  includeTransfers?: boolean;

  @ApiPropertyOptional({
    description: "Filter direction",
    enum: DirectionFilter,
  })
  @IsOptional()
  @IsEnum(DirectionFilter)
  direction?: DirectionFilter;

  @ApiPropertyOptional({ enum: ReportCategoryType })
  @IsOptional()
  @IsEnum(ReportCategoryType)
  categoryType?: ReportCategoryType;

  @ApiPropertyOptional({
    description:
      "Measure transfer legs only: OUTGOING (what left, a magnitude), " +
      "INCOMING (what arrived) or NET (their signed sum), a category's legs " +
      "netted within it. Direction and includeTransfers do not apply under " +
      "it; null clears it.",
    enum: TransferMeasure,
    nullable: true,
  })
  @IsOptional()
  @IsEnum(TransferMeasure)
  transferMeasure?: TransferMeasure | null;

  @ApiPropertyOptional({
    description: "Custom start date for CUSTOM timeframe (YYYY-MM-DD)",
  })
  @IsOptional()
  @IsDateString()
  customStartDate?: string;

  @ApiPropertyOptional({
    description: "Custom end date for CUSTOM timeframe (YYYY-MM-DD)",
  })
  @IsOptional()
  @IsDateString()
  customEndDate?: string;

  @ApiPropertyOptional({
    description: "Columns to display in table view",
    enum: TableColumn,
    isArray: true,
  })
  @IsOptional()
  @IsArray()
  @IsEnum(TableColumn, { each: true })
  tableColumns?: TableColumn[];

  @ApiPropertyOptional({ description: "Column to sort by", enum: TableColumn })
  @IsOptional()
  @IsEnum(TableColumn)
  sortBy?: TableColumn;

  @ApiPropertyOptional({ description: "Sort direction", enum: SortDirection })
  @IsOptional()
  @IsEnum(SortDirection)
  sortDirection?: SortDirection;

  @ApiPropertyOptional({
    description:
      "Pivot table layout (view type PIVOT_TABLE): a field for the rows and " +
      "one for the columns; null clears it",
    type: PivotConfigDto,
    nullable: true,
  })
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => PivotConfigDto)
  pivot?: PivotConfigDto | null;
}

export class CreateCustomReportDto {
  @ApiProperty({ description: "Report name" })
  @IsString()
  @MaxLength(255)
  @SanitizeHtml()
  name: string;

  @ApiPropertyOptional({ description: "Report description" })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  @SanitizeHtml()
  description?: string;

  @ApiPropertyOptional({
    description:
      "Lucide icon name (https://lucide.dev/icons), e.g. shopping-cart",
  })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  @SanitizeHtml()
  icon?: string;

  @ApiPropertyOptional({
    description: "Background color as hex code (e.g., #3b82f6)",
  })
  @IsOptional()
  @IsString()
  @Matches(/^#[0-9A-Fa-f]{6}$/, {
    message: "Background color must be in hex format (e.g., #3b82f6)",
  })
  backgroundColor?: string;

  @ApiPropertyOptional({
    description: "View type for the report",
    enum: ReportViewType,
  })
  @IsOptional()
  @IsEnum(ReportViewType)
  viewType?: ReportViewType;

  @ApiPropertyOptional({ description: "Timeframe type", enum: TimeframeType })
  @IsOptional()
  @IsEnum(TimeframeType)
  timeframeType?: TimeframeType;

  @ApiPropertyOptional({
    description: "How to group/aggregate data",
    enum: GroupByType,
  })
  @IsOptional()
  @IsEnum(GroupByType)
  groupBy?: GroupByType;

  @ApiPropertyOptional({
    description: "Filters to apply",
    type: ReportFiltersDto,
  })
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => ReportFiltersDto)
  filters?: ReportFiltersDto;

  @ApiPropertyOptional({
    description: "Report configuration",
    type: ReportConfigDto,
  })
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => ReportConfigDto)
  config?: ReportConfigDto;

  @ApiPropertyOptional({ description: "Mark as favourite" })
  @IsOptional()
  @IsBoolean()
  isFavourite?: boolean;

  @ApiPropertyOptional({ description: "Sort order for display" })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(1000)
  sortOrder?: number;
}
