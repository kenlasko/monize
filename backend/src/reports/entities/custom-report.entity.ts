import {
  Entity,
  Column,
  PrimaryGeneratedColumn,
  CreateDateColumn,
  UpdateDateColumn,
  ManyToOne,
  JoinColumn,
} from "typeorm";
import { User } from "../../users/entities/user.entity";
import type { TagMatchRule } from "../../tags/tag-name-match.util";

// Enum definitions
export enum ReportViewType {
  TABLE = "TABLE",
  LINE_CHART = "LINE_CHART",
  BAR_CHART = "BAR_CHART",
  PIE_CHART = "PIE_CHART",
  /** Rows and columns each grouped by a field of its own (`config.pivot`). */
  PIVOT_TABLE = "PIVOT_TABLE",
}

export enum TimeframeType {
  LAST_7_DAYS = "LAST_7_DAYS",
  LAST_30_DAYS = "LAST_30_DAYS",
  LAST_MONTH = "LAST_MONTH",
  LAST_3_MONTHS = "LAST_3_MONTHS",
  LAST_6_MONTHS = "LAST_6_MONTHS",
  LAST_12_MONTHS = "LAST_12_MONTHS",
  LAST_YEAR = "LAST_YEAR",
  YEAR_TO_DATE = "YEAR_TO_DATE",
  CUSTOM = "CUSTOM",
}

export enum GroupByType {
  NONE = "NONE",
  CATEGORY = "CATEGORY",
  PAYEE = "PAYEE",
  YEAR = "YEAR",
  MONTH = "MONTH",
  WEEK = "WEEK",
  DAY = "DAY",
  TAG = "TAG",
  /**
   * By the category's EFFECTIVE group (its own, else its nearest ancestor's),
   * a split line by its own category, with a "No group" row
   * (docs/specs/category-tax-groups.md section 8.4).
   */
  CATEGORY_GROUP = "CATEGORY_GROUP",
}

export enum MetricType {
  NONE = "NONE",
  TOTAL_AMOUNT = "TOTAL_AMOUNT",
  COUNT = "COUNT",
  AVERAGE = "AVERAGE",
  BUDGET_VARIANCE = "BUDGET_VARIANCE",
}

export enum DirectionFilter {
  INCOMING = "INCOMING",
  OUTGOING = "OUTGOING",
  // Earlier clients and backups used these two combined movement/category filters.
  INCOME_ONLY = "INCOME_ONLY",
  EXPENSES_ONLY = "EXPENSES_ONLY",
  BOTH = "BOTH",
}

export enum ReportCategoryType {
  ALL = "ALL",
  INCOME = "INCOME",
  EXPENSE = "EXPENSE",
  UNCATEGORIZED = "UNCATEGORIZED",
}

// Table column options - aggregation columns
export enum TableColumn {
  LABEL = "LABEL",
  VALUE = "VALUE",
  COUNT = "COUNT",
  PERCENTAGE = "PERCENTAGE",
  // Transaction-specific columns (for no-aggregation mode)
  DATE = "DATE",
  PAYEE = "PAYEE",
  DESCRIPTION = "DESCRIPTION",
  MEMO = "MEMO",
  CATEGORY = "CATEGORY",
  ACCOUNT = "ACCOUNT",
  ACCOUNT_AMOUNT = "ACCOUNT_AMOUNT",
  ORIGINAL_AMOUNT = "ORIGINAL_AMOUNT",
  TAG = "TAG",
}

// Sort direction
export enum SortDirection {
  ASC = "ASC",
  DESC = "DESC",
}

// Filter group types
export type FilterField =
  "account" | "category" | "payee" | "tag" | "tagPattern" | "text";

export interface FilterCondition {
  field: FilterField;
  value: string | string[];
  /**
   * Payee only: every payee except the ones in `value`, transactions with no
   * payee included. An empty `value` with `exclude` matches every row.
   */
  exclude?: boolean;
  /**
   * `tagPattern` only (and always there): the tags the condition matches,
   * chosen by name each time the report runs rather than by id, so a tag
   * created later that fits is included (`tags/tag-name-match.util.ts`).
   * `value` is unused and empty on such a condition.
   */
  tagRules?: TagMatchRule[];
}

export interface FilterGroup {
  conditions: FilterCondition[];
}

// JSON column interfaces
export interface ReportFilters {
  accountIds?: string[];
  categoryIds?: string[];
  payeeIds?: string[];
  searchText?: string;
  filterGroups?: FilterGroup[];
  /**
   * Effective category group ids, or `"none"` for "No group"
   * (`NO_CATEGORY_GROUP`): only lines whose category's effective group is
   * named. ANDed with the other filters, filter groups included.
   */
  categoryGroupIds?: string[];
}

/**
 * A custom report's transfer measure (docs/specs/transfer-categories.md
 * section 8.2): the report reads transfer legs only, a category's legs net
 * within it, and the figure is what left (a magnitude), what arrived, or their
 * signed net. Absent on every report saved before it, which reads as before.
 */
export enum TransferMeasure {
  OUTGOING = "OUTGOING",
  INCOMING = "INCOMING",
  NET = "NET",
}

/**
 * A pivot table axis's field (docs/specs/custom-report-pivot.md section 2).
 * TAG and TAG_KEY overlap: a line under two tags sits under both headers,
 * and every total counts it once.
 */
export enum PivotField {
  CATEGORY = "CATEGORY",
  /**
   * The category tree under Income and Expenses, closing on Net income
   * (docs/specs/custom-report-pivot.md section 8).
   */
  INCOME_EXPENSE = "INCOME_EXPENSE",
  CATEGORY_GROUP = "CATEGORY_GROUP",
  PAYEE = "PAYEE",
  ACCOUNT = "ACCOUNT",
  ACCOUNT_TYPE = "ACCOUNT_TYPE",
  TAG = "TAG",
  TAG_KEY = "TAG_KEY",
  YEAR = "YEAR",
  QUARTER = "QUARTER",
  MONTH = "MONTH",
  WEEK = "WEEK",
}

/** How an axis's headers are ordered: by their label or by their total. */
export enum PivotSortBy {
  LABEL = "LABEL",
  TOTAL = "TOTAL",
}

/** What a pivot cell's percentage is a share of; NONE shows none. */
export enum PivotPercentOf {
  NONE = "NONE",
  ROW = "ROW",
  COLUMN = "COLUMN",
  GRAND = "GRAND",
}

export interface PivotAxisConfig {
  field: PivotField;
  /** TAG_KEY only: the key whose values are the headers (`project`). */
  tagKey?: string;
  sortBy?: PivotSortBy;
  sortDirection?: SortDirection;
}

export interface PivotConfig {
  rows: PivotAxisConfig;
  columns: PivotAxisConfig;
  percentOf?: PivotPercentOf;
  /**
   * Reconcile the tag key against the balances of the accounts the report
   * names (docs/specs/custom-report-pivot.md section 9). Only with exactly one
   * TAG_KEY axis; absent on every report saved before it, which reads as off.
   */
  reconcileAccounts?: boolean;
  /**
   * Add the period's realized capital gains and losses to an Income and
   * expenses pivot (docs/specs/custom-report-pivot.md section 10). Read only
   * where the pivot has a Net income.
   */
  includeRealizedGains?: boolean;
}

export interface ReportConfig {
  metric: MetricType;
  includeTransfers: boolean;
  direction: DirectionFilter;
  /** Absent: the report reads as it always has; null on a request clears it. */
  transferMeasure?: TransferMeasure | null;
  categoryType?: ReportCategoryType;
  customStartDate?: string;
  customEndDate?: string;
  tableColumns?: TableColumn[];
  sortBy?: TableColumn;
  sortDirection?: SortDirection;
  /**
   * The pivot table's layout, read only under `ReportViewType.PIVOT_TABLE`.
   * Absent on every report saved before it; null on a request clears it.
   */
  pivot?: PivotConfig | null;
}

@Entity("custom_reports")
export class CustomReport {
  @PrimaryGeneratedColumn("uuid")
  id: string;

  @Column({ type: "uuid", name: "user_id" })
  userId: string;

  @ManyToOne(() => User)
  @JoinColumn({ name: "user_id" })
  user?: User;

  @Column({ type: "varchar", length: 255 })
  name: string;

  @Column({ type: "text", nullable: true })
  description: string | null;

  @Column({ type: "varchar", length: 50, nullable: true })
  icon: string | null;

  @Column({
    type: "varchar",
    name: "background_color",
    length: 7,
    nullable: true,
  })
  backgroundColor: string | null;

  @Column({
    type: "varchar",
    length: 20,
    name: "view_type",
    default: ReportViewType.BAR_CHART,
  })
  viewType: ReportViewType;

  @Column({
    type: "varchar",
    length: 30,
    name: "timeframe_type",
    default: TimeframeType.LAST_3_MONTHS,
  })
  timeframeType: TimeframeType;

  @Column({
    type: "varchar",
    length: 20,
    name: "group_by",
    default: GroupByType.NONE,
  })
  groupBy: GroupByType;

  @Column({ type: "jsonb", default: "{}" })
  filters: ReportFilters;

  @Column({ type: "jsonb", default: "{}" })
  config: ReportConfig;

  @Column({ name: "is_favourite", default: false })
  isFavourite: boolean;

  @Column({ name: "sort_order", type: "int", default: 0 })
  sortOrder: number;

  @CreateDateColumn({ name: "created_at" })
  createdAt: Date;

  @UpdateDateColumn({ name: "updated_at" })
  updatedAt: Date;
}
