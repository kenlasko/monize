import { UUID_REGEX } from "../common/query-param-utils";
import { isTransferFundingLine } from "./budget-funding.util";
import {
  budgetExcludedAccountIds,
  budgetTransfersInAsIncome,
} from "./budget-spending.util";
import type { Budget } from "./entities/budget.entity";
import type { BudgetBucket } from "./entities/budget-bucket.entity";
import {
  RolloverType,
} from "./entities/budget-category.entity";

/**
 * The budget's settings as a period was closed with them, stored in
 * `budget_periods.close_settings`: what a later recalculation reads, so that it
 * changes only what the changed transaction does
 * (docs/specs/budget-closed-period-recalculation.md section 6, INV-BUDGET-009).
 * The planned amounts and bucket targets are not here; the period's own rows
 * record them.
 */
export interface BudgetCloseSettings {
  incomeLinked: boolean;
  excludedAccountIds: string[];
  transfersInAsIncome: boolean;
  lines: CloseSettingsLine[];
  buckets: CloseSettingsBucket[];
}

export interface CloseSettingsLine {
  id: string;
  categoryId: string | null;
  transferAccountId: string | null;
  isTransfer: boolean;
  // income-flag-ok: budget_categories.is_income, the line's own direction.
  isIncome: boolean;
  isFloat: boolean;
  includeSubcategories: boolean;
  /** An expense line of an income-linked budget: its percentage. */
  amount: number;
  rolloverType: RolloverType;
  rolloverCap: number | null;
  bucketId: string | null;
  /** Whether the close added the line's actual to the period's totals. */
  counted: boolean;
  /** Whether that actual was Transfer Funding, by its category's type then. */
  transferFunding: boolean;
}

export interface CloseSettingsBucket {
  id: string;
  carryOver: boolean;
  carryCap: number | null;
}

/** What a close saves. `countedLineIds` are the lines with a row in the period. */
export function closeSettingsOf(
  budget: Pick<Budget, "incomeLinked" | "config" | "categories">,
  countedLineIds: ReadonlySet<string>,
  buckets: readonly Pick<BudgetBucket, "id" | "carryOver" | "carryCap">[],
): BudgetCloseSettings {
  return {
    incomeLinked: budget.incomeLinked === true,
    excludedAccountIds: budgetExcludedAccountIds(budget.config),
    transfersInAsIncome: budgetTransfersInAsIncome(budget.config),
    lines: (budget.categories ?? []).map((line) => ({
      id: line.id,
      categoryId: line.categoryId ?? null,
      transferAccountId: line.transferAccountId ?? null,
      isTransfer: line.isTransfer === true,
      isIncome: line.isIncome === true,
      isFloat: line.isFloat === true,
      includeSubcategories: line.includeSubcategories === true,
      amount: Number(line.amount),
      rolloverType: line.rolloverType ?? RolloverType.NONE,
      rolloverCap: line.rolloverCap == null ? null : Number(line.rolloverCap),
      bucketId: line.bucketId ?? null,
      counted: countedLineIds.has(line.id),
      transferFunding: isTransferFundingLine(line),
    })),
    buckets: buckets.map((bucket) => ({
      id: bucket.id,
      carryOver: bucket.carryOver === true,
      carryCap: bucket.carryCap == null ? null : Number(bucket.carryCap),
    })),
  };
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const isId = (value: unknown): value is string =>
  typeof value === "string" && UUID_REGEX.test(value);
const isIdOrNull = (value: unknown): value is string | null =>
  value === null || isId(value);
const isNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);
const isNumberOrNull = (value: unknown): value is number | null =>
  value === null || isNumber(value);
const isFlag = (value: unknown): value is boolean => typeof value === "boolean";
const ROLLOVER_TYPES: ReadonlySet<unknown> = new Set(
  Object.values(RolloverType),
);

function isLine(value: unknown): value is CloseSettingsLine {
  return (
    isObject(value) &&
    isId(value.id) &&
    isIdOrNull(value.categoryId) &&
    isIdOrNull(value.transferAccountId) &&
    isIdOrNull(value.bucketId) &&
    isFlag(value.isTransfer) &&
    isFlag(value.isIncome) &&
    isFlag(value.isFloat) &&
    isFlag(value.includeSubcategories) &&
    isFlag(value.counted) &&
    isFlag(value.transferFunding) &&
    isNumber(value.amount) &&
    isNumberOrNull(value.rolloverCap) &&
    ROLLOVER_TYPES.has(value.rolloverType)
  );
}

function isBucket(value: unknown): value is CloseSettingsBucket {
  return (
    isObject(value) &&
    isId(value.id) &&
    isFlag(value.carryOver) &&
    isNumberOrNull(value.carryCap)
  );
}

/**
 * The stored settings, or `null` when the period has none. The column travels in
 * a backup a person can edit, so anything but the whole shape reads as none: the
 * period is then recalculated as one closed before settings were saved, and no
 * malformed id reaches a query.
 */
export function parseCloseSettings(
  stored: unknown,
): BudgetCloseSettings | null {
  if (!isObject(stored)) return null;
  const { excludedAccountIds, lines, buckets } = stored;
  if (
    !isFlag(stored.incomeLinked) ||
    !isFlag(stored.transfersInAsIncome) ||
    !Array.isArray(excludedAccountIds) ||
    !excludedAccountIds.every(isId) ||
    !Array.isArray(lines) ||
    !lines.every(isLine) ||
    !Array.isArray(buckets) ||
    !buckets.every(isBucket)
  ) {
    return null;
  }
  return {
    incomeLinked: stored.incomeLinked,
    transfersInAsIncome: stored.transfersInAsIncome,
    excludedAccountIds,
    lines,
    buckets,
  };
}
