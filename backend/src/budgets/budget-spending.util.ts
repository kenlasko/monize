import {
  categoryTypeIs,
  categoryTypeOfOrUndefined,
} from "../categories/category-type.util";
import { ObjectLiteral, Repository, SelectQueryBuilder } from "typeorm";
import { Transaction } from "../transactions/entities/transaction.entity";
import { TransactionSplit } from "../transactions/entities/transaction-split.entity";
import { BudgetCategory } from "./entities/budget-category.entity";
import { readCategoryOwners } from "./budget-category-rollup.util";
import {
  FLOAT_SPENDING_KEY,
  floatClaimedCategoryIds,
  lineSpendingKey,
  readFloatRows,
} from "./budget-float-spending.util";
import { BudgetPlanBasis, linePlanForMonth } from "./budget-month-plan.util";
import { FxAggregate } from "../common/fx-aggregate";
import type { BudgetPaceInput } from "./budget-velocity";
import { roundMoney } from "../common/round.util";
import { buildRateIndex } from "../common/time-series/rate-index.util";
import {
  conversionOfRateBasis,
  toOwnRate,
} from "../built-in-reports/report-currency.service";
import {
  partRateBasis,
  splitByRateBasis,
} from "../built-in-reports/rate-basis-parts";
import {
  investmentLinkedSplitExclusion,
  investmentLinkedTransactionExclusion,
} from "../common/investment-filter.util";
import {
  investmentCategoryPostingsSql,
  postingFilterSql,
} from "../common/investment-category-postings";
import { assetValueChangeExclusionSql } from "../common/asset-value-change-filter.util";

/**
 * A transfer a budget (or a transfer analysis) counts arrives in one of two
 * shapes, and every surface must read both:
 *
 * - a whole-row transfer: the parent carries `is_transfer = true` and the
 *   destination hangs off the linked counterpart leg;
 * - one component of a split: the parent is a split transaction rather than a
 *   transfer row, and the split line carries `transfer_account_id` directly.
 *
 * A query keyed off `t.is_transfer` alone never sees the second shape, so a
 * savings or debt-payment budget under-reported its progress by the whole
 * transfer whenever the user recorded it alongside a category on one line
 * (audit P5-007) -- and the same omission then survived on four more read
 * surfaces (review #1131). These two builders are the one place the pair of
 * predicates is written; callers add their own SELECT and GROUP BY on top,
 * reading the amount and destination through the exported expressions.
 *
 * Filtering on the split's own target cannot double-count, because a
 * counterpart row is not itself a split. Both builders keep outflows only
 * (`amount < 0`): a transfer INTO the budgeted account is progress, one out of
 * it is not.
 */
export interface OutgoingTransferWindow {
  userId: string;
  periodStart: string;
  periodEnd: string;
  /** Restrict to these destination accounts; omit to sweep every destination. */
  transferAccountIds?: string[];
  /**
   * Source accounts the budget leaves out (`budgetExcludedAccountIds`); a
   * transfer out of an excluded account is not the budget's progress.
   */
  excludedAccountIds?: readonly string[];
}

/**
 * The accounts a budget leaves out of its actuals, as chosen in the budget
 * wizard and stored in `budgets.config` (audit A26-M31). `config` is a JSONB
 * column the client writes, so anything but an array of strings reads as
 * "nothing excluded".
 */
export function budgetExcludedAccountIds(config: unknown): string[] {
  if (config === null || typeof config !== "object") return [];
  const ids = (config as { excludedAccountIds?: unknown }).excludedAccountIds;
  if (!Array.isArray(ids)) return [];
  return ids.filter((id): id is string => typeof id === "string");
}

/**
 * Leaves the budget's excluded accounts out of an actuals query whose
 * transaction alias is `t`. The one place the predicate is written: every
 * budget actuals query (live page, alerts, period close, income) calls it.
 * Call it after the builder's `.where(...)`, which replaces earlier clauses.
 */
export function excludeBudgetAccounts<T extends ObjectLiteral>(
  qb: SelectQueryBuilder<T>,
  excludedAccountIds: readonly string[],
): SelectQueryBuilder<T> {
  if (excludedAccountIds.length === 0) return qb;
  return qb.andWhere("t.account_id NOT IN (:...excludedAccountIds)", {
    excludedAccountIds,
  });
}

/** Destination account of a whole-row transfer (parent builder alias). */
export const PARENT_TRANSFER_DESTINATION = "lt.account_id";
/** Destination account of a split-line transfer (split builder alias). */
export const SPLIT_TRANSFER_DESTINATION = "s.transfer_account_id";
/** Amount moved by a whole-row transfer (parent builder alias). */
export const PARENT_TRANSFER_AMOUNT = "t.amount";
/** Amount moved by a split-line transfer (split builder alias). */
export const SPLIT_TRANSFER_AMOUNT = "s.amount";

export function outgoingParentTransfers(
  repository: Repository<Transaction>,
  window: OutgoingTransferWindow,
): SelectQueryBuilder<Transaction> {
  const qb = repository
    .createQueryBuilder("t")
    .innerJoin("t.linkedTransaction", "lt")
    .where("t.user_id = :userId", { userId: window.userId })
    .andWhere("t.is_transfer = true")
    .andWhere("t.amount < 0")
    .andWhere("t.transaction_date >= :periodStart", {
      periodStart: window.periodStart,
    })
    .andWhere("t.transaction_date <= :periodEnd", {
      periodEnd: window.periodEnd,
    })
    .andWhere("t.status != :void", { void: "VOID" });
  if (window.transferAccountIds) {
    qb.andWhere("lt.account_id IN (:...transferAccountIds)", {
      transferAccountIds: window.transferAccountIds,
    });
  }
  return excludeBudgetAccounts(qb, window.excludedAccountIds ?? []);
}

export function outgoingSplitTransfers(
  repository: Repository<TransactionSplit>,
  window: OutgoingTransferWindow,
): SelectQueryBuilder<TransactionSplit> {
  const qb = repository
    .createQueryBuilder("s")
    .innerJoin("s.transaction", "t")
    .where("t.user_id = :userId", { userId: window.userId })
    .andWhere("s.amount < 0")
    .andWhere("t.transaction_date >= :periodStart", {
      periodStart: window.periodStart,
    })
    .andWhere("t.transaction_date <= :periodEnd", {
      periodEnd: window.periodEnd,
    })
    .andWhere("t.status != :void", { void: "VOID" });
  if (window.transferAccountIds) {
    qb.andWhere("s.transfer_account_id IN (:...transferAccountIds)", {
      transferAccountIds: window.transferAccountIds,
    });
  } else {
    qb.andWhere("s.transfer_account_id IS NOT NULL");
  }
  return excludeBudgetAccounts(qb, window.excludedAccountIds ?? []);
}

/**
 * The transfers a transfer income line (or `config.transfersInAsIncome`)
 * counts, issue #2141 (`docs/specs/budget-transfer-income.md`): the legs in a
 * budget account whose counterpart is a source account, both shapes as above.
 * Unlike the outgoing builders these keep both directions, so the signed sum
 * is the net change: money in from the source is positive, money from a budget
 * account back to it negative. The source's own leg is never read, since its
 * counterpart is the budget account and not itself.
 */
export interface IncomingTransferWindow {
  userId: string;
  periodStart: string;
  periodEnd: string;
  /** Restrict to these source accounts; omit to sweep every source. */
  sourceAccountIds?: string[];
  /** The budget's excluded accounts: a leg in one is not the budget's. */
  excludedAccountIds?: readonly string[];
}

/** Source account of a whole-row transfer (incoming parent builder alias). */
export const PARENT_TRANSFER_SOURCE = "lt.account_id";
/** Source account of a split-line transfer (incoming split builder alias). */
export const SPLIT_TRANSFER_SOURCE = "s.transfer_account_id";

export function incomingParentTransfers(
  repository: Repository<Transaction>,
  window: IncomingTransferWindow,
): SelectQueryBuilder<Transaction> {
  const qb = repository
    .createQueryBuilder("t")
    .innerJoin("t.linkedTransaction", "lt")
    .where("t.user_id = :userId", { userId: window.userId })
    .andWhere("t.is_transfer = true")
    .andWhere("t.transaction_date >= :periodStart", {
      periodStart: window.periodStart,
    })
    .andWhere("t.transaction_date <= :periodEnd", {
      periodEnd: window.periodEnd,
    })
    .andWhere("t.status != :void", { void: "VOID" });
  if (window.sourceAccountIds) {
    qb.andWhere("lt.account_id IN (:...sourceAccountIds)", {
      sourceAccountIds: window.sourceAccountIds,
    });
  }
  return excludeBudgetAccounts(qb, window.excludedAccountIds ?? []);
}

export function incomingSplitTransfers(
  repository: Repository<TransactionSplit>,
  window: IncomingTransferWindow,
): SelectQueryBuilder<TransactionSplit> {
  const qb = repository
    .createQueryBuilder("s")
    .innerJoin("s.transaction", "t")
    .where("t.user_id = :userId", { userId: window.userId })
    .andWhere("t.transaction_date >= :periodStart", {
      periodStart: window.periodStart,
    })
    .andWhere("t.transaction_date <= :periodEnd", {
      periodEnd: window.periodEnd,
    })
    .andWhere("t.status != :void", { void: "VOID" });
  if (window.sourceAccountIds) {
    qb.andWhere("s.transfer_account_id IN (:...sourceAccountIds)", {
      sourceAccountIds: window.sourceAccountIds,
    });
  } else {
    qb.andWhere("s.transfer_account_id IS NOT NULL");
  }
  return excludeBudgetAccounts(qb, window.excludedAccountIds ?? []);
}

/**
 * Whether the budget counts transfers in from its excluded accounts as income
 * (`config.transfersInAsIncome`, issue #2141). `config` is a JSONB column the
 * client writes, so anything but `true` reads as off.
 */
export function budgetTransfersInAsIncome(config: unknown): boolean {
  if (config === null || typeof config !== "object") return false;
  return (
    (config as { transfersInAsIncome?: unknown }).transfersInAsIncome === true
  );
}

/** A transfer line of either direction: it names `transferAccountId`. */
function isTransferLine(bc: BudgetCategory): boolean {
  return bc.isTransfer && bc.transferAccountId !== null;
}

/** A transfer income line: money arriving from `transferAccountId`. */
export function isTransferIncomeLine(bc: BudgetCategory): boolean {
  return isTransferLine(bc) && bc.isIncome;
}

/**
 * Whether a transfer out of a budget account would add to the budget's spent
 * once posted, by the actuals' own rules (docs/specs/transfer-categories.md
 * sections 5, 6.1 and 6.3):
 *
 * - a line on the transfer's category reads the net of the rows holding it in
 *   the budget's accounts, so a transfer to another budget account nets to zero
 *   and counts only where the destination is outside the budget
 *   (`excludedAccountIds`); only an outgoing line is spending;
 * - a Transfer category that has a line here takes the leg from every
 *   per-account line (6.3); any other category leaves them in force;
 * - a per-account outgoing line counts a transfer to that account.
 */
export function transferCountsAgainstBudget(
  lines: readonly BudgetCategory[],
  transfer: { transferAccountId: string | null; categoryId: string | null },
  excludedAccountIds: readonly string[],
): boolean {
  const onCategory =
    transfer.categoryId === null
      ? []
      : lines.filter(
          (bc) => !bc.isTransfer && bc.categoryId === transfer.categoryId,
        );
  const leavesBudget =
    transfer.transferAccountId !== null &&
    excludedAccountIds.includes(transfer.transferAccountId);
  if (leavesBudget && onCategory.some((bc) => !bc.isIncome)) return true;
  // A Transfer category's own line (either direction) takes the leg.
  if (
    onCategory.some(
      (bc) => categoryTypeOfOrUndefined(bc.category) === "transfer",
    )
  ) {
    return false;
  }
  return lines.some(
    (bc) =>
      !bc.isIncome &&
      isTransferLine(bc) &&
      bc.transferAccountId === transfer.transferAccountId,
  );
}

/** What `queryCategorySpending` returns: converted sums plus what is unknown. */
export interface CategorySpending {
  paceByLine?: ReadonlyMap<string, BudgetPaceInput>;
  /** categoryId -> signed net sum of the rows that converted, in `currency`. */
  spendingMap: Map<string, number>;
  /** destination accountId -> outgoing total of the rows that converted. */
  transferSpendingMap: Map<string, number>;
  /**
   * The aggregates behind `spendingMap`, `transferSpendingMap` and
   * `transferIncomeMap`, keyed alike: a caller adding several lines folds
   * these (`resolveCategorySpentAggregate`) rather than each line's
   * four-place reading, so a total is one rounding of the rows' exact sum
   * (INV-REPORT-005, rule 2). Absent from a hand-built figure, whose map
   * entries are then read as exact.
   */
  spendingAggregates?: Map<string, FxAggregate>;
  transferSpendingAggregates?: Map<string, FxAggregate>;
  transferIncomeAggregates?: Map<string, FxAggregate>;
  /** The budget's currency: every figure above is in it. */
  currency: string;
  /** Categories with a row that had no rate; their map entry is a subtotal. */
  incompleteCategoryIds: ReadonlySet<string>;
  /** Transfer destinations with a row that had no rate. */
  incompleteTransferAccountIds: ReadonlySet<string>;
  /**
   * source accountId -> signed net of the transfers in from it, of the rows
   * that converted (transfer income lines only).
   */
  transferIncomeMap: Map<string, number>;
  /** Transfer income sources with a row that had no rate. */
  incompleteTransferIncomeAccountIds: ReadonlySet<string>;
  /**
   * Signed net of the transfers in from the excluded accounts no transfer line
   * names, when `config.transfersInAsIncome` is on; `0` when it is off.
   */
  outsideTransferIncome: number;
  /**
   * The aggregate `outsideTransferIncome` reads, for a caller that folds it
   * into a figure of its own rather than adding its four-place reading
   * (`docs/specs/report-rounding-and-aggregation.md` rule 2).
   */
  outsideTransferIncomeAggregate: FxAggregate;
  /** `false` when a row of `outsideTransferIncome` had no rate. */
  outsideTransferIncomeComplete: boolean;
  /** `"JPY->CAD"` for each pair with no admissible rate, sorted. */
  missingRatePairs: string[];
  /**
   * The pairs behind each incomplete key, so a line names only its own:
   * categoryId, destination accountId and source accountId respectively, and
   * the outside transfers in as a list (`missingRatePairs` is their union).
   */
  categoryMissingPairs: Map<string, string[]>;
  transferMissingPairs: Map<string, string[]>;
  transferIncomeMissingPairs: Map<string, string[]>;
  outsideMissingPairs: string[];
  /**
   * destination accountId -> the provisional transfer legs (an imported
   * estimate, `amount_is_provisional`) inside its `transferSpendingMap`
   * figure; absent when there are none. Only rows that converted count
   * (design section 8 of `docs/specs/provisional-amounts.md`).
   */
  transferProvisionalCounts: Map<string, number>;
  /** source accountId -> the same, inside its `transferIncomeMap` figure. */
  transferIncomeProvisionalCounts: Map<string, number>;
  /** The same, inside `outsideTransferIncome`. */
  outsideTransferIncomeProvisionalCount: number;
  /**
   * categoryId -> the same, inside its `spendingMap` figure: the transfer legs
   * a line on a Transfer category takes off the per-account lines (the overlap
   * rule, docs/specs/transfer-categories.md section 6.3), so an estimate the
   * rule moves is still disclosed. Absent for every other category.
   */
  categoryProvisionalCounts: Map<string, number>;
  /**
   * The distinct provisional legs in any transfer figure above, once each
   * however many figures hold it.
   */
  provisionalCount: number;
  /** The same converted legs, for reports that also count them in another figure. */
  provisionalRowIds?: ReadonlySet<string>;
  /**
   * categoryId -> of its `spendingMap` figure, the investment trading fees
   * and taxes also inside a cost basis or a realized gain, positive
   * (`docs/specs/investment-charges.md` section 10); `null` while the
   * category is incomplete. Absent for a category with none.
   */
  tradingChargesMap?: Map<string, number | null>;
  /** The aggregates behind `tradingChargesMap`, for a caller that folds them. */
  tradingChargesAggregates?: Map<string, FxAggregate>;
  /**
   * The float line's figure by the category its postings hold
   * (`UNCATEGORIZED_FLOAT_KEY` for none): the known converted part of each,
   * summing to the float's `spendingMap` entry. Absent when the read had no
   * float line (docs/specs/budget-float-line.md section 5).
   */
  floatBreakdown?: Map<string, number>;
  /**
   * The `floatBreakdown` keys a row with no rate left incomplete, with the
   * pairs missing behind each: that category's figure is its known part only.
   */
  floatBreakdownMissingPairs?: Map<string, string[]>;
  /** The uncategorized inflows the float left out of its figure. */
  floatSkippedInflows?: number;
  /**
   * The sum of those inflows: no figure of the float's, only what a report
   * that lists them as income reads (docs/specs/rolling-annual-forecast.md).
   */
  floatSkippedInflowAggregate?: FxAggregate;
}

export interface SpendingRow {
  purchases?: string;
  /** An investment posting group's charges also inside a gain (spec 10). */
  trading?: string | null;
  key: string;
  currencyCode: string;
  txDate: string;
  total: string | null;
  /**
   * The group's provisional legs by id (transfer reads only). A split's
   * transfer line is never provisional, so its reads name none.
   */
  provisionalIds?: string[] | null;
  /**
   * The float's uncategorized inflows in the group, left out of `total`
   * (`readFloatRows`, docs/specs/budget-float-line.md section 3).
   */
  skippedInflows?: string | number | null;
  /** The sum of those inflows, in the row's currency. */
  skippedInflowTotal?: string | null;
  /** The row's own rate columns (`splitByRateBasis`). */
  fx_original_currency?: string | null;
  fx_exchange_rate?: string | null;
  fx_transfer_rate?: string | null;
  /**
   * The income lines' or toggle's sources a transfer moves money with, comma
   * separated and empty for none, on the rows of a category no line counts
   * (`unlinedCategoryIds`) alone.
   */
  incomeSources?: string | null;
}

/**
 * The own-rate columns of a read's `t` alias. A transfer read takes the
 * magnitude of each group's sum, which the split leaves whole: it reads only
 * outgoing legs (`amount < 0`), so every part of a group has one sign.
 */
export const OWN_RATE_COLUMNS = {
  currency: "t.currency_code",
  originalCurrency: "t.original_currency_code",
  exchangeRate: "t.exchange_rate",
};

/**
 * Queries transaction and split spending for budget categories within a period,
 * converted into the budget's currency (INV-FX-001, "convert before summing").
 * Returns maps of categoryId -> totalSpent and transferAccountId -> totalSpent.
 *
 * Each row is converted at the rate of its own transaction date (the newest
 * observation on or before that date within the age bound), so a month's figure
 * does not move when a later rate is stored. A row with no admissible rate is
 * left out of the map's subtotal and its key is reported in the incomplete sets
 * with the pair in `missingRatePairs`; it is never added at rate 1. The
 * `*OrNull` resolver turns an incomplete key into `null`. The callers
 * switching to that resolver (budget page `spent: number | null`, alerts
 * skipping an unknown line, period close) is owned by the budgets stream.
 *
 * Shared between BudgetsService and BudgetAlertService to avoid duplication.
 */
export async function queryCategorySpending(
  transactionsRepository: Repository<Transaction>,
  splitsRepository: Repository<TransactionSplit>,
  userId: string,
  budgetCategories: BudgetCategory[],
  periodStart: string,
  periodEnd: string,
  budgetId?: string,
  paceThrough?: string,
): Promise<CategorySpending> {
  const { currency, buckets } = await queryCategorySpendingBuckets(
    transactionsRepository,
    splitsRepository,
    userId,
    budgetCategories,
    periodStart,
    periodEnd,
    () => "",
    budgetId,
    paceThrough,
  );
  return buckets.get("") ?? emptyCategorySpending(currency);
}

export function emptyCategorySpending(currency: string): CategorySpending & {
  incompleteCategoryIds: Set<string>;
  incompleteTransferAccountIds: Set<string>;
  incompleteTransferIncomeAccountIds: Set<string>;
} {
  return {
    spendingMap: new Map(),
    transferSpendingMap: new Map(),
    spendingAggregates: new Map(),
    transferSpendingAggregates: new Map(),
    transferIncomeAggregates: new Map(),
    currency,
    incompleteCategoryIds: new Set(),
    incompleteTransferAccountIds: new Set(),
    transferIncomeMap: new Map(),
    incompleteTransferIncomeAccountIds: new Set(),
    outsideTransferIncome: 0,
    outsideTransferIncomeAggregate: new FxAggregate(),
    outsideTransferIncomeComplete: true,
    missingRatePairs: [],
    categoryMissingPairs: new Map(),
    transferMissingPairs: new Map(),
    transferIncomeMissingPairs: new Map(),
    outsideMissingPairs: [],
    transferProvisionalCounts: new Map(),
    transferIncomeProvisionalCounts: new Map(),
    outsideTransferIncomeProvisionalCount: 0,
    categoryProvisionalCounts: new Map(),
    provisionalCount: 0,
  };
}

/**
 * The provisional legs of a transfer read's group, by id
 * (`amount_is_provisional`, design section 6, P5 of
 * `docs/specs/provisional-amounts.md`): a group of whole legs names
 * each estimate in it, and a split's transfer line, never provisional, names
 * none. `NULL` when the group holds no estimate.
 */
const PROVISIONAL_IDS_SQL =
  "ARRAY_AGG(DISTINCT t.id::text) FILTER (WHERE t.amount_is_provisional = true)";

/**
 * `queryCategorySpending` over one range, with the figures kept apart per
 * bucket: `bucketOf(txDate)` names the bucket (a day, a month) of each
 * date-grouped row. Netting, conversion at the row's own date, excluded
 * accounts and missing-rate reporting are the single-range ones, applied inside
 * each bucket. A bucket with no row is absent.
 *
 * `budgetId` names the budget when `budgetCategories` may be empty: a budget
 * with no line can still count `config.transfersInAsIncome` (issue #2141).
 * Without it, the budget is the one its first line belongs to.
 *
 * `unlinedCategoryIds` names categories a caller reads although no line of the
 * budget counts them (the Rolling Annual Forecast). Their figure is what no
 * line counts, so a transfer a per-account transfer line or the toggle already
 * counts is left out of it. A category with a line of its own keeps the leg
 * (docs/specs/transfer-categories.md section 6.4).
 */
export async function queryCategorySpendingBuckets(
  transactionsRepository: Repository<Transaction>,
  splitsRepository: Repository<TransactionSplit>,
  userId: string,
  budgetCategories: BudgetCategory[],
  periodStart: string,
  periodEnd: string,
  bucketOf: (txDate: string) => string,
  budgetId: string | undefined = budgetCategories[0]?.budgetId,
  paceThrough?: string,
  unlinedCategoryIds: ReadonlySet<string> = new Set(),
): Promise<{ currency: string; buckets: Map<string, CategorySpending> }> {
  const buckets = new Map<string, CategorySpending>();

  // No budget, no amount to convert and no currency to name.
  if (budgetId === undefined) return { currency: "", buckets };

  const manager = transactionsRepository.manager;
  // The budget's own transfer lines come with it: a caller passing a subset
  // of lines (the savings rate leaves out the outgoing ones) must not widen
  // what `config.transfersInAsIncome` sweeps (issue #2141).
  const budgetRows: Array<{
    currency_code: string;
    config: unknown;
    transfer_account_ids?: string[] | null;
    transfer_category_ids?: string[] | null;
    lined_category_ids?: string[] | null;
    rollup_category_ids?: string[] | null;
  }> = await manager.query(
    `SELECT b.currency_code, b.config,
            ARRAY(
              SELECT bc.transfer_account_id::text FROM budget_categories bc
              WHERE bc.budget_id = b.id AND bc.is_transfer = true
                AND bc.transfer_account_id IS NOT NULL
            ) AS transfer_account_ids,
            ARRAY(
              SELECT DISTINCT bc.category_id::text FROM budget_categories bc
                JOIN categories c ON c.id = bc.category_id
              WHERE bc.budget_id = b.id AND ${categoryTypeIs("c", "transfer")}
            ) AS transfer_category_ids,
            ARRAY(
              SELECT DISTINCT bc.category_id::text FROM budget_categories bc
              WHERE bc.budget_id = b.id AND bc.category_id IS NOT NULL
            ) AS lined_category_ids,
            ARRAY(
              SELECT DISTINCT bc.category_id::text FROM budget_categories bc
              WHERE bc.budget_id = b.id AND bc.category_id IS NOT NULL
                AND bc.include_subcategories = true
            ) AS rollup_category_ids
       FROM budgets b WHERE b.id = $1`,
    [budgetId],
  );
  const currency = budgetRows[0]?.currency_code ?? "";
  // Read from the budget row itself, so no caller can forget to pass them.
  const excludedAccountIds = budgetExcludedAccountIds(budgetRows[0]?.config);

  const categoryIds = budgetCategories
    .filter((bc) => bc.categoryId !== null)
    .map((bc) => bc.categoryId as string);
  // INV-BUDGET-004: a descendant category's rows count on the nearest line
  // that includes its subcategories, unless it has a line of its own. The
  // owners are decided over the budget's WHOLE set of lines, read from the
  // database as the transfer categories below are, so a caller passing a
  // subset cannot hand a child line's rows to its parent as well
  // (docs/specs/budget-subcategory-rollup.md section 2).
  const owners = await readCategoryOwners(
    manager,
    userId,
    [...(budgetRows[0]?.lined_category_ids ?? []), ...categoryIds],
    [
      ...(budgetRows[0]?.rollup_category_ids ?? []),
      ...budgetCategories
        .filter((bc) => bc.categoryId !== null && bc.includeSubcategories)
        .map((bc) => bc.categoryId as string),
    ],
  );
  const ownedBy = (ownerIds: ReadonlySet<string>): string[] =>
    [...owners].filter(([, owner]) => ownerIds.has(owner)).map(([id]) => id);
  const transferBudgetCategories = budgetCategories.filter(
    (bc) => isTransferLine(bc) && !bc.isIncome,
  );
  const transferIncomeSources = budgetCategories
    .filter(isTransferIncomeLine)
    .map((bc) => bc.transferAccountId as string);
  // The toggle counts every excluded account a transfer line does not already
  // name: that line counts it, once (spec section 2).
  const namedTransferAccounts = new Set([
    ...budgetCategories
      .filter(isTransferLine)
      .map((bc) => bc.transferAccountId as string),
    ...(budgetRows[0]?.transfer_account_ids ?? []),
  ]);
  const outsideSources = new Set(
    budgetTransfersInAsIncome(budgetRows[0]?.config)
      ? excludedAccountIds.filter((id) => !namedTransferAccounts.has(id))
      : [],
  );
  const incomeSources = [...new Set(transferIncomeSources), ...outsideSources];

  // The overlap rule (docs/specs/transfer-categories.md section 6.3): a
  // transfer leg holding a Transfer category that has its own line here is
  // counted on that line, and left out of every per-account transfer line and
  // of the toggle. The leg's own category decides: a whole leg's
  // `t.category_id`, a split line's `s.category_id`. A line on an Income or
  // Expense category takes nothing away from them (section 5).
  // Read off the budget's own lines, as the toggle's named accounts are, so a
  // caller passing a subset of lines cannot widen a per-account figure.
  const linedTransferCategoryIds: string[] = (
    budgetRows[0]?.transfer_category_ids ?? []
  ).filter((id): id is string => typeof id === "string");
  // A subcategory has its parent's type, so the descendants a Transfer
  // category's line owns are read on that line too, and the overlap rule
  // takes them off the per-account lines with it (spec section 3).
  const lineTransferCategoryIds: string[] = [
    ...linedTransferCategoryIds,
    ...ownedBy(new Set(linedTransferCategoryIds)),
  ];
  const leaveLinedTransferCategories = <T extends ObjectLiteral>(
    qb: SelectQueryBuilder<T>,
    column: string,
  ): SelectQueryBuilder<T> =>
    lineTransferCategoryIds.length === 0
      ? qb
      : qb.andWhere(
          `(${column} IS NULL OR ${column} NOT IN (:...lineTransferCategoryIds))`,
          { lineTransferCategoryIds },
        );

  // Every query groups by currency and transaction date as well as by key, so
  // each group is one currency on one day and converts at one rate.
  const dateExpr = "TO_CHAR(t.transaction_date, 'YYYY-MM-DD')";
  const categoryRows: SpendingRow[] = [];
  const transferRows: SpendingRow[] = [];
  const incomeTransferRows: SpendingRow[] = [];

  // A Transfer category's legs convert at the rate their two posted amounts
  // imply, as they did on the per-account line the overlap rule took them
  // from (INV-FX-002); every other category reads as it always has.
  const transferTyped = new Set(lineTransferCategoryIds);
  const outgoingTargets = transferBudgetCategories.map(
    (bc) => bc.transferAccountId as string,
  );
  /**
   * A category no line counts leaves a transfer to the row that shows it, so
   * each is counted once. Both legs hold the category: a leg is shown when a
   * line reads it, or reads its partner (`other`, the linked row), which only
   * a row of the same person, not VOID and in a budget account can be.
   *
   * An outgoing line shows every leg it reads, so those are left out here. An
   * income line or the toggle shows a net that stops at zero, so a leg facing
   * one is tagged with its source and settled per bucket (`shownAsIncome`);
   * between two such accounts both legs carry both, and settle alike.
   */
  const leaveShownTransfers = <T extends ObjectLiteral>(
    qb: SelectQueryBuilder<T>,
    amount: string,
    counterpart: string,
  ): SelectQueryBuilder<T> => {
    const among = (column: string, list: string) =>
      `${column} = ANY(CAST(:${list} AS uuid[]))`;
    const partnerRead = `other.user_id = t.user_id AND other.status != 'VOID' AND NOT ${among("other.account_id", "unreadAccounts")}`;
    return qb
      .andWhere(
        `COALESCE((${amount} < 0 AND ${among(counterpart, "outgoingTargets")}) OR (${amount} > 0 AND ${among("t.account_id", "outgoingTargets")} AND ${partnerRead}), false) = false`,
      )
      .addSelect(
        `CONCAT_WS(',', CASE WHEN ${among(counterpart, "incomeSources")} THEN ${counterpart}::text END, CASE WHEN ${among("t.account_id", "incomeSources")} AND ${partnerRead} THEN t.account_id::text END)`,
        "incomeSources",
      )
      .addGroupBy('"incomeSources"')
      .setParameters({
        outgoingTargets,
        incomeSources,
        unreadAccounts: excludedAccountIds,
      });
  };
  const readCategoryRows = async (
    ids: string[],
    transferBasis: boolean,
    unlined = false,
  ): Promise<void> => {
    if (ids.length === 0) return;
    const directQb = transactionsRepository
      .createQueryBuilder("t")
      .select("t.category_id", "key")
      .addSelect("t.currency_code", "currencyCode")
      .addSelect(dateExpr, "txDate")
      .addSelect("COALESCE(SUM(t.amount), 0)", "total")
      .where("t.user_id = :userId", { userId })
      .andWhere("t.category_id IN (:...categoryIds)", { categoryIds: ids })
      .andWhere("t.transaction_date >= :periodStart", { periodStart })
      .andWhere("t.transaction_date <= :periodEnd", { periodEnd })
      .andWhere("t.status != :void", { void: "VOID" })
      .andWhere("t.is_split = false")
      // A trade's or a distribution's generated cash row is no category's row,
      // whatever category an import stored on it: the investment row's own
      // categories reach a budget through the postings below
      // (docs/specs/investment-charges.md section 9.3, INV-REPORT-001).
      .andWhere(investmentLinkedTransactionExclusion("t"))
      // An asset's Update Value posting is a revaluation, never spending or
      // income, whatever line holds its category
      // (docs/specs/physical-asset-revaluation.md).
      .andWhere(assetValueChangeExclusionSql("t"));
    if (paceThrough)
      directQb.addSelect("SUM(-LEAST(t.amount, 0))", "purchases");
    // The estimates among the transfer legs a Transfer category's line takes
    // over. A leg holding an Income or Expense category is not tracked on its
    // category line, as before.
    if (transferBasis)
      directQb.addSelect(
        "ARRAY_AGG(DISTINCT t.id::text) FILTER (WHERE t.amount_is_provisional = true AND t.is_transfer = true)",
        "provisionalIds",
      );
    excludeBudgetAccounts(directQb, excludedAccountIds)
      .groupBy("t.category_id")
      .addGroupBy("t.currency_code")
      .addGroupBy("t.transaction_date");
    if (unlined)
      leaveShownTransfers(
        directQb.leftJoin("t.linkedTransaction", "other", "t.is_transfer"),
        "t.amount",
        "other.account_id",
      );
    splitByRateBasis(
      directQb,
      transferBasis
        ? { ...OWN_RATE_COLUMNS, transferLegs: { transactionAlias: "t" } }
        : OWN_RATE_COLUMNS,
      currency,
      { byDay: false },
    );
    categoryRows.push(...(await directQb.getRawMany()));

    const splitQb = splitsRepository
      .createQueryBuilder("s")
      .innerJoin("s.transaction", "t")
      .select("s.category_id", "key")
      .addSelect("t.currency_code", "currencyCode")
      .addSelect(dateExpr, "txDate")
      .addSelect("COALESCE(SUM(s.amount), 0)", "total")
      .where("t.user_id = :userId", { userId })
      .andWhere("s.category_id IN (:...categoryIds)", { categoryIds: ids })
      .andWhere("t.transaction_date >= :periodStart", { periodStart })
      .andWhere("t.transaction_date <= :periodEnd", { periodEnd })
      .andWhere("t.status != :void", { void: "VOID" })
      .andWhere(investmentLinkedSplitExclusion("s"))
      .andWhere(assetValueChangeExclusionSql("t", "s"));
    if (paceThrough) splitQb.addSelect("SUM(-LEAST(s.amount, 0))", "purchases");
    excludeBudgetAccounts(splitQb, excludedAccountIds)
      .groupBy("s.category_id")
      .addGroupBy("t.currency_code")
      .addGroupBy("t.transaction_date");
    if (unlined)
      leaveShownTransfers(
        splitQb.leftJoin("s.linkedTransaction", "other"),
        "s.amount",
        "s.transfer_account_id",
      );
    splitByRateBasis(
      splitQb,
      transferBasis
        ? {
            ...OWN_RATE_COLUMNS,
            transferLegs: { transactionAlias: "t", splitAlias: "s" },
          }
        : OWN_RATE_COLUMNS,
      currency,
      { byDay: false },
    );
    categoryRows.push(...(await splitQb.getRawMany()));

    // The categorized charges and distributions of investment transactions
    // (spec 9.3, INV-CHARGE-005): a tax withheld from a dividend counts on
    // its tax line once, and the dividend's gross on its income line. A
    // posting never holds a Transfer category.
    if (transferBasis) return;
    const postingParams: unknown[] = [
      userId,
      periodStart,
      periodEnd,
      ids,
      currency,
    ];
    if (excludedAccountIds.length > 0) postingParams.push(excludedAccountIds);
    const postingRows: SpendingRow[] = await manager.query(
      `SELECT p.category_id AS key,
              p.currency_code AS "currencyCode",
              TO_CHAR(p.transaction_date, 'YYYY-MM-DD') AS "txDate",
              COALESCE(SUM(p.amount), 0) AS total,
              SUM(-LEAST(p.amount, 0)) AS purchases,
              SUM(-p.amount) FILTER (WHERE p.basis_charge) AS trading,
              CASE WHEN p.currency_code <> $5 THEN p.original_currency_code END AS fx_original_currency,
              CASE WHEN p.currency_code <> $5 THEN p.exchange_rate END AS fx_exchange_rate
         FROM ${investmentCategoryPostingsSql()} p
        WHERE ${postingFilterSql("p", {
          user: "$1",
          from: "$2",
          to: "$3",
          ...(excludedAccountIds.length > 0
            ? { excludedAccountIds: "$6" }
            : {}),
        })}
          AND p.category_id = ANY($4::uuid[])
        GROUP BY p.category_id, p.currency_code, p.transaction_date,
                 fx_original_currency, fx_exchange_rate`,
      postingParams,
    );
    categoryRows.push(...postingRows);
  };
  // The line categories plus the descendants they own; each row is keyed to
  // its owner below, before anything is folded.
  const readIds = [...categoryIds, ...ownedBy(new Set(categoryIds))];
  // In turn, not together: one transaction, one connection.
  await readCategoryRows(
    readIds.filter(
      (id) => !transferTyped.has(id) && !unlinedCategoryIds.has(id),
    ),
    false,
  );
  await readCategoryRows(
    readIds.filter((id) => unlinedCategoryIds.has(id)),
    false,
    true,
  );
  await readCategoryRows(
    readIds.filter((id) => transferTyped.has(id)),
    true,
  );
  const ownedCategoryRows: SpendingRow[] =
    owners.size === 0
      ? categoryRows
      : categoryRows.map((row) => ({
          ...row,
          key: owners.get(row.key) ?? row.key,
        }));
  // The float counts what no line of the WHOLE budget claims: its lined
  // categories and the descendants they roll up (INV-BUDGET-005). Read only
  // when the caller asks for the float line.
  const floatRows: SpendingRow[] = budgetCategories.some((bc) => bc.isFloat)
    ? await readFloatRows({
        transactionsRepository,
        splitsRepository,
        userId,
        periodStart,
        periodEnd,
        excludedAccountIds,
        claimedCategoryIds: floatClaimedCategoryIds(
          [...(budgetRows[0]?.lined_category_ids ?? []), ...categoryIds],
          owners,
        ),
        currency,
        paceThrough,
      })
    : [];
  const lineRows: SpendingRow[] =
    floatRows.length === 0
      ? ownedCategoryRows
      : [
          ...ownedCategoryRows,
          ...floatRows.map((row) => ({ ...row, key: FLOAT_SPENDING_KEY })),
        ];

  if (transferBudgetCategories.length > 0) {
    const window: OutgoingTransferWindow = {
      userId,
      periodStart,
      periodEnd,
      transferAccountIds: outgoingTargets,
      excludedAccountIds,
    };

    const parentQb = leaveLinedTransferCategories(
      outgoingParentTransfers(transactionsRepository, window),
      "t.category_id",
    )
      .select(PARENT_TRANSFER_DESTINATION, "key")
      .addSelect("t.currency_code", "currencyCode")
      .addSelect(dateExpr, "txDate")
      .addSelect(`COALESCE(ABS(SUM(${PARENT_TRANSFER_AMOUNT})), 0)`, "total")
      .addSelect(PROVISIONAL_IDS_SQL, "provisionalIds")
      .groupBy(PARENT_TRANSFER_DESTINATION)
      .addGroupBy("t.currency_code")
      .addGroupBy("t.transaction_date");
    // A transfer leg converts at the amounts its transfer moved, as in the
    // reports (`transferRateSql`).
    splitByRateBasis(
      parentQb,
      { ...OWN_RATE_COLUMNS, transferLegs: { transactionAlias: "t" } },
      currency,
      { byDay: false },
    );
    transferRows.push(...(await parentQb.getRawMany()));
    const splitTransferQb = leaveLinedTransferCategories(
      outgoingSplitTransfers(splitsRepository, window),
      "s.category_id",
    )
      .select(SPLIT_TRANSFER_DESTINATION, "key")
      .addSelect("t.currency_code", "currencyCode")
      .addSelect(dateExpr, "txDate")
      .addSelect(`COALESCE(ABS(SUM(${SPLIT_TRANSFER_AMOUNT})), 0)`, "total")
      .addSelect(PROVISIONAL_IDS_SQL, "provisionalIds")
      .groupBy(SPLIT_TRANSFER_DESTINATION)
      .addGroupBy("t.currency_code")
      .addGroupBy("t.transaction_date");
    splitByRateBasis(
      splitTransferQb,
      {
        ...OWN_RATE_COLUMNS,
        transferLegs: { transactionAlias: "t", splitAlias: "s" },
      },
      currency,
      { byDay: false },
    );
    transferRows.push(...(await splitTransferQb.getRawMany()));
  }

  if (incomeSources.length > 0) {
    const window: IncomingTransferWindow = {
      userId,
      periodStart,
      periodEnd,
      sourceAccountIds: incomeSources,
      excludedAccountIds,
    };
    // Signed sums: the net change of each source (spec section 2).
    const parentQb = leaveLinedTransferCategories(
      incomingParentTransfers(transactionsRepository, window),
      "t.category_id",
    )
      .select(PARENT_TRANSFER_SOURCE, "key")
      .addSelect("t.currency_code", "currencyCode")
      .addSelect(dateExpr, "txDate")
      .addSelect(`COALESCE(SUM(${PARENT_TRANSFER_AMOUNT}), 0)`, "total")
      .addSelect(PROVISIONAL_IDS_SQL, "provisionalIds")
      .groupBy(PARENT_TRANSFER_SOURCE)
      .addGroupBy("t.currency_code")
      .addGroupBy("t.transaction_date");
    splitByRateBasis(
      parentQb,
      { ...OWN_RATE_COLUMNS, transferLegs: { transactionAlias: "t" } },
      currency,
      { byDay: false },
    );
    incomeTransferRows.push(...(await parentQb.getRawMany()));
    const splitQb = leaveLinedTransferCategories(
      incomingSplitTransfers(splitsRepository, window),
      "s.category_id",
    )
      .select(SPLIT_TRANSFER_SOURCE, "key")
      .addSelect("t.currency_code", "currencyCode")
      .addSelect(dateExpr, "txDate")
      .addSelect(`COALESCE(SUM(${SPLIT_TRANSFER_AMOUNT}), 0)`, "total")
      .addSelect(PROVISIONAL_IDS_SQL, "provisionalIds")
      .groupBy(SPLIT_TRANSFER_SOURCE)
      .addGroupBy("t.currency_code")
      .addGroupBy("t.transaction_date");
    splitByRateBasis(
      splitQb,
      {
        ...OWN_RATE_COLUMNS,
        transferLegs: { transactionAlias: "t", splitAlias: "s" },
      },
      currency,
      { byDay: false },
    );
    incomeTransferRows.push(...(await splitQb.getRawMany()));
  }

  // A row the market rate converts needs the history; one that settled into
  // the budget's currency at its own rate does not.
  const basisOf = (row: SpendingRow) =>
    partRateBasis(row, row.currencyCode, row.txDate, currency);
  const foreignCurrencies = new Set<string>();
  for (const row of [...lineRows, ...transferRows, ...incomeTransferRows]) {
    if (row.currencyCode === currency) continue;
    if (toOwnRate(basisOf(row).own_rate) === null) {
      foreignCurrencies.add(row.currencyCode);
    }
  }
  const rateIndex = await buildRateIndex(
    (sql, params) => manager.query(sql, params),
    foreignCurrencies,
    currency,
    periodStart,
    periodEnd,
  );

  const fold = (
    rows: SpendingRow[],
  ): {
    totals: Map<string, FxAggregate>;
    pairs: Set<string>;
    /** Per key, the provisional legs of its groups that converted. */
    provisional: Map<string, Set<string>>;
  } => {
    const totals = new Map<string, FxAggregate>();
    const pairs = new Set<string>();
    const provisional = new Map<string, Set<string>>();
    const noteProvisional = (row: SpendingRow) => {
      if (!row.provisionalIds || row.provisionalIds.length === 0) return;
      const ids = provisional.get(row.key) ?? new Set<string>();
      for (const id of row.provisionalIds) ids.add(id);
      provisional.set(row.key, ids);
    };
    for (const row of rows) {
      let agg = totals.get(row.key);
      if (!agg) {
        agg = new FxAggregate();
        totals.set(row.key, agg);
      }
      const amount = parseFloat(row.total || "0");
      // Same currency needs no rate, and neither does zero: a foreign group
      // that nets to nothing moves the category by nothing.
      if (row.currencyCode === currency || amount === 0) {
        agg.addConverted(amount);
        noteProvisional(row);
        continue;
      }
      // Its own settled rate where it reaches the budget's currency
      // (INV-FX-002), else the market rate on its date: the reports' rule.
      const converted = conversionOfRateBasis(
        amount,
        basisOf(row),
        currency,
        rateIndex,
      );
      agg.add(converted, row.currencyCode, currency);
      // A group left out for want of a rate is in no figure, so its
      // estimates are counted nowhere (design section 8).
      if (converted !== null) noteProvisional(row);
    }
    for (const agg of totals.values()) {
      for (const pair of agg.missingPairs) pairs.add(pair);
    }
    return { totals, pairs, provisional };
  };

  // One pass per row set, so the work is O(rows), not O(buckets x rows).
  const groupByBucket = (rows: SpendingRow[]): Map<string, SpendingRow[]> => {
    const grouped = new Map<string, SpendingRow[]>();
    for (const row of rows) {
      const key = bucketOf(row.txDate);
      const list = grouped.get(key);
      if (list) list.push(row);
      else grouped.set(key, [row]);
    }
    return grouped;
  };
  const categoryByBucket = groupByBucket(lineRows);
  const floatByBucket = groupByBucket(floatRows);
  const hasFloat = budgetCategories.some((bc) => bc.isFloat);
  const transferByBucket = groupByBucket(transferRows);
  // A source both a line names and the toggle sweeps cannot exist (the toggle
  // leaves out every named account), so each row is one or the other.
  const lineIncomeByBucket = groupByBucket(
    incomeTransferRows.filter((row) => !outsideSources.has(row.key)),
  );
  const outsideIncomeByBucket = groupByBucket(
    incomeTransferRows
      .filter((row) => outsideSources.has(row.key))
      .map((row) => ({ ...row, key: "" })),
  );
  const bucketKeys = new Set([
    ...categoryByBucket.keys(),
    ...transferByBucket.keys(),
    ...lineIncomeByBucket.keys(),
    ...outsideIncomeByBucket.keys(),
  ]);
  for (const bucket of bucketKeys) {
    const spending = emptyCategorySpending(currency);
    const lineIncome = fold(lineIncomeByBucket.get(bucket) ?? []);
    const outsideIncome = fold(outsideIncomeByBucket.get(bucket) ?? []);
    const outsideAgg = outsideIncome.totals.get("");
    // Whether the source's net of this bucket is above zero, the only time its
    // row shows it (`resolveCategorySpentAggregate`): it then takes both
    // directions, and otherwise the category keeps both.
    const shownAsIncome = (source: string): boolean =>
      ((outsideSources.has(source) ? outsideAgg : lineIncome.totals.get(source))
        ?.sign ?? 0) > 0;
    const bucketCategoryRows = (categoryByBucket.get(bucket) ?? []).filter(
      (row) => !row.incomeSources?.split(",").some(shownAsIncome),
    );
    const categories = fold(bucketCategoryRows);
    for (const [key, agg] of categories.totals) {
      spending.spendingMap.set(key, agg.knownSubtotal);
      spending.spendingAggregates?.set(key, agg);
      if (!agg.isComplete) {
        spending.incompleteCategoryIds.add(key);
        spending.categoryMissingPairs.set(key, agg.missingPairs);
      }
    }
    // The trading part of each category's figure, converted as its rows were.
    const trading = fold(
      bucketCategoryRows
        .filter((row) => row.trading != null)
        .map((row) => ({ ...row, total: row.trading as string })),
    );
    for (const [key, agg] of trading.totals) {
      if (agg.isComplete && agg.sign === 0) continue;
      spending.tradingChargesAggregates ??= new Map();
      spending.tradingChargesAggregates.set(key, agg);
      spending.tradingChargesMap ??= new Map();
      spending.tradingChargesMap.set(
        key,
        agg.isComplete && !spending.incompleteCategoryIds.has(key)
          ? agg.knownSubtotal
          : null,
      );
    }
    if (hasFloat) {
      const floatBucketRows = floatByBucket.get(bucket) ?? [];
      const breakdown = new Map<string, number>();
      const breakdownMissing = new Map<string, string[]>();
      for (const [key, agg] of fold(floatBucketRows).totals) {
        breakdown.set(key, agg.knownSubtotal);
        if (!agg.isComplete) breakdownMissing.set(key, agg.missingPairs);
      }
      spending.floatBreakdown = breakdown;
      spending.floatBreakdownMissingPairs = breakdownMissing;
      spending.floatSkippedInflows = floatBucketRows.reduce(
        (count, row) => count + Number(row.skippedInflows ?? 0),
        0,
      );
      spending.floatSkippedInflowAggregate = FxAggregate.sum(
        fold(
          floatBucketRows
            .filter((row) => row.skippedInflowTotal != null)
            .map((row) => ({
              ...row,
              total: row.skippedInflowTotal as string,
            })),
        ).totals.values(),
      );
    }
    const transfers = fold(transferByBucket.get(bucket) ?? []);
    for (const [key, agg] of transfers.totals) {
      spending.transferSpendingMap.set(key, agg.knownSubtotal);
      spending.transferSpendingAggregates?.set(key, agg);
      if (!agg.isComplete) {
        spending.incompleteTransferAccountIds.add(key);
        spending.transferMissingPairs.set(key, agg.missingPairs);
      }
    }
    for (const [key, agg] of lineIncome.totals) {
      spending.transferIncomeMap.set(key, agg.knownSubtotal);
      spending.transferIncomeAggregates?.set(key, agg);
      if (!agg.isComplete) {
        spending.incompleteTransferIncomeAccountIds.add(key);
        spending.transferIncomeMissingPairs.set(key, agg.missingPairs);
      }
    }
    if (outsideAgg) {
      spending.outsideTransferIncome = outsideAgg.knownSubtotal;
      spending.outsideTransferIncomeAggregate = outsideAgg;
      spending.outsideTransferIncomeComplete = outsideAgg.isComplete;
      spending.outsideMissingPairs = outsideAgg.missingPairs;
    }
    // An outgoing line and an income line naming one account can both read
    // the same leg, so the whole count is over distinct ids.
    const provisionalIds = new Set<string>();
    for (const [key, ids] of categories.provisional) {
      spending.categoryProvisionalCounts.set(key, ids.size);
      for (const id of ids) provisionalIds.add(id);
    }
    for (const [key, ids] of transfers.provisional) {
      spending.transferProvisionalCounts.set(key, ids.size);
      for (const id of ids) provisionalIds.add(id);
    }
    for (const [key, ids] of lineIncome.provisional) {
      spending.transferIncomeProvisionalCounts.set(key, ids.size);
      for (const id of ids) provisionalIds.add(id);
    }
    const outsideIds = outsideIncome.provisional.get("");
    if (outsideIds) {
      spending.outsideTransferIncomeProvisionalCount = outsideIds.size;
      for (const id of outsideIds) provisionalIds.add(id);
    }
    spending.provisionalCount = provisionalIds.size;
    spending.provisionalRowIds = provisionalIds;
    spending.missingRatePairs = [
      ...new Set([
        ...categories.pairs,
        ...transfers.pairs,
        ...lineIncome.pairs,
        ...outsideIncome.pairs,
      ]),
    ].sort();
    if (paceThrough) {
      const elapsedRows = bucketCategoryRows.filter(
        (row) => row.txDate <= paceThrough,
      );
      const net = fold(elapsedRows).totals;
      const purchases = fold(
        elapsedRows.map((row) => ({ ...row, total: row.purchases! })),
      ).totals;
      const outgoing = fold(
        (transferByBucket.get(bucket) ?? []).filter(
          (row) => row.txDate <= paceThrough,
        ),
      ).totals;
      const byLine = new Map<string, BudgetPaceInput>();
      for (const line of budgetCategories) {
        if (line.isIncome) continue;
        if (isTransferLine(line) && line.transferAccountId) {
          const amount =
            outgoing.get(line.transferAccountId) ?? new FxAggregate();
          byLine.set(line.id, { purchases: amount, spent: amount });
        } else {
          const key = lineSpendingKey(line);
          if (key === null) continue;
          const spent = new FxAggregate();
          const ledger = net.get(key);
          if (ledger) spent.mergeNegated(ledger);
          byLine.set(line.id, {
            spent,
            purchases: purchases.get(key) ?? new FxAggregate(),
          });
        }
      }
      spending.paceByLine = byLine;
    }
    buckets.set(bucket, spending);
  }

  return { currency, buckets };
}

/**
 * Funding for income-linked budget allocations: the signed net of income
 * lines, converted into the budget's currency by `queryCategorySpending`
 * and clamped at zero as a whole, so a deduction in one income category nets
 * against another's pay. Each category counts once however many lines name
 * it. The figure is the KNOWN converted part (`incompleteCategoryIds` names an
 * income line with a row that had no rate); before issue #2155 it was a sum of
 * raw amounts in whatever currency each row was in.
 *
 * Transfer income lines and `config.transfersInAsIncome` net into it the same
 * way (issue #2141).
 */
export function resolveBudgetIncome(
  budgetCategories: readonly BudgetCategory[],
  spending: BudgetIncomeSpending,
): number {
  return resolveBudgetIncomeAggregate(budgetCategories, spending).knownSubtotal;
}

type BudgetIncomeSpending = Pick<
  CategorySpending,
  "spendingMap" | "transferIncomeMap" | "outsideTransferIncome"
> &
  Partial<
    Pick<
      CategorySpending,
      | "spendingAggregates"
      | "transferIncomeAggregates"
      | "outsideTransferIncomeAggregate"
    >
  >;

/**
 * {@link resolveBudgetIncome} as an aggregate: each income category's and
 * transfer source's aggregate and the outside transfers in folded exactly,
 * clamped at zero as a whole on the sign read before rounding (rules 2 and
 * 5). The reading is one rounding of the rows' exact sum, never the sum of
 * each line's four-place reading (INV-REPORT-005).
 */
export function resolveBudgetIncomeAggregate(
  budgetCategories: readonly BudgetCategory[],
  spending: BudgetIncomeSpending,
): FxAggregate {
  const incomeCategoryIds = new Set(
    budgetCategories
      .filter((bc) => bc.isIncome && !bc.isTransfer && bc.categoryId !== null)
      .map((bc) => bc.categoryId as string),
  );
  const incomeSources = new Set(
    budgetCategories
      .filter(isTransferIncomeLine)
      .map((bc) => bc.transferAccountId as string),
  );
  const income = FxAggregate.sum([
    ...[...incomeCategoryIds].map((id) =>
      aggregateOf(spending.spendingAggregates, spending.spendingMap, id),
    ),
    ...[...incomeSources].map((id) =>
      aggregateOf(
        spending.transferIncomeAggregates,
        spending.transferIncomeMap,
        id,
      ),
    ),
    spending.outsideTransferIncomeAggregate ??
      exactAggregate(spending.outsideTransferIncome),
  ]);
  return income.sign > 0 ? income : new FxAggregate();
}

/** An aggregate holding `value` alone, for a figure with no aggregate. */
export function exactAggregate(value: number): FxAggregate {
  const agg = new FxAggregate();
  if (value !== 0) agg.addConverted(value);
  return agg;
}

/**
 * A copy of `key`'s aggregate, or of its map reading where the figure was
 * built without one (a hand-built `CategorySpending`).
 */
export function aggregateOf(
  aggregates: ReadonlyMap<string, FxAggregate> | undefined,
  readings: ReadonlyMap<string, number>,
  key: string,
): FxAggregate {
  const agg = aggregates?.get(key);
  return agg ? FxAggregate.sum([agg]) : exactAggregate(readings.get(key) ?? 0);
}

/**
 * {@link resolveCategorySpent} as an aggregate, for a caller adding several
 * lines into one figure: an expense line's ledger net negated, an income
 * line's as it is, a transfer line's outgoing total, a transfer income
 * line's net clamped at zero on its sign. Fold these and read the total once
 * (INV-REPORT-005); adding each line's reading rounds every part first.
 */
export function resolveCategorySpentAggregate(
  bc: BudgetCategory,
  spending: Pick<
    CategorySpending,
    | "spendingMap"
    | "transferSpendingMap"
    | "transferIncomeMap"
    | "spendingAggregates"
    | "transferSpendingAggregates"
    | "transferIncomeAggregates"
  >,
): FxAggregate {
  if (isTransferIncomeLine(bc)) {
    const net = aggregateOf(
      spending.transferIncomeAggregates,
      spending.transferIncomeMap,
      bc.transferAccountId as string,
    );
    return net.sign > 0 ? net : new FxAggregate();
  }
  if (bc.isTransfer && bc.transferAccountId) {
    return aggregateOf(
      spending.transferSpendingAggregates,
      spending.transferSpendingMap,
      bc.transferAccountId,
    );
  }
  const key = lineSpendingKey(bc);
  if (key === null) return new FxAggregate();
  const net = aggregateOf(
    spending.spendingAggregates,
    spending.spendingMap,
    key,
  );
  if (bc.isIncome) return net;
  const cost = new FxAggregate();
  cost.mergeNegated(net);
  return cost;
}

/** The lines' actuals folded into one aggregate, each once. */
export function sumLineActuals(
  lines: readonly BudgetCategory[],
  spending: Parameters<typeof resolveCategorySpentAggregate>[1],
): FxAggregate {
  return FxAggregate.sum(
    lines.map((bc) => resolveCategorySpentAggregate(bc, spending)),
  );
}

/**
 * The income `config.transfersInAsIncome` adds, as a line reads it: the net
 * change clamped at zero, like a transfer income line (issue #2141).
 */
export function resolveOutsideTransferIncome(
  spending: Pick<CategorySpending, "outsideTransferIncome">,
): number {
  return Math.max(spending.outsideTransferIncome, 0);
}

/**
 * {@link resolveOutsideTransferIncome} as an aggregate, for a caller that folds
 * it into a total of its own: a copy of the toggle's net when its sign is
 * positive, an empty aggregate otherwise. The direction is read before
 * rounding (rule 5).
 */
export function resolveOutsideTransferIncomeAggregate(
  spending: Pick<CategorySpending, "outsideTransferIncomeAggregate">,
): FxAggregate {
  const net = spending.outsideTransferIncomeAggregate;
  return net.sign > 0 ? FxAggregate.sum([net]) : new FxAggregate();
}

/**
 * A line's budgeted amount for the period starting `periodStart`: its plan
 * for that month (`linePlanForMonth`, INV-BUDGET-007; a month's share on an
 * annual or pay-period budget), except an expense line
 * of an income-linked budget, whose `amount` is a percentage of the period's
 * income (`resolveBudgetIncome`). The live summary
 * (`BudgetsService.getSummary`) and the period close's bucket snapshot both
 * read it here, so a bucket's `planned` is the same figure on both.
 */
export function resolveBudgetLineBudgeted(
  bc: Pick<BudgetCategory, "amount" | "isIncome"> &
    Partial<Pick<BudgetCategory, "monthAmounts">>,
  budget: BudgetPlanBasis,
  linkedIncome: number,
  periodStart: string,
): number {
  return budget.incomeLinked && !bc.isIncome
    ? roundMoney((linkedIncome * Number(bc.amount)) / 100)
    : linePlanForMonth(budget, bc, periodStart);
}

/** Resolves the display name for a budget category. */
export function resolveCategoryName(bc: BudgetCategory): string {
  // The machine name; a surface a person reads translates `isFloat`.
  if (bc.isFloat) return FLOAT_LINE_NAME;
  if (bc.isTransfer && bc.transferAccountId) {
    return bc.transferAccount?.name || "Transfer";
  }
  const cat = bc.category;
  return cat
    ? cat.parent
      ? `${cat.parent.name}: ${cat.name}`
      : cat.name
    : "Uncategorized";
}

/** The float line's English name, where no translation is at hand. */
export const FLOAT_LINE_NAME = "Float";

/** Signed spending in an ordinary expense category, including a net refund. */
export function categoryExpenseActual(
  spendingMap: ReadonlyMap<string, number>,
  categoryId: string,
): number {
  const net = spendingMap.get(categoryId) ?? 0;
  return net === 0 ? 0 : -net;
}

/**
 * Ordinary expense lines report the negative of their signed ledger sum;
 * ordinary income lines report the signed sum itself. Transfer funding has
 * its own direction and availability rules (issue #2141).
 *
 * The figure is the KNOWN converted part: a row with no exchange rate is not in
 * it. A caller that can show "unknown" uses `resolveCategorySpentOrNull`.
 */
export function resolveCategorySpent(
  bc: BudgetCategory,
  spendingMap: Map<string, number>,
  transferSpendingMap: Map<string, number>,
  transferIncomeMap: Map<string, number>,
): number {
  if (isTransferIncomeLine(bc)) {
    return Math.max(
      transferIncomeMap.get(bc.transferAccountId as string) ?? 0,
      0,
    );
  }
  if (bc.isTransfer && bc.transferAccountId) {
    return transferSpendingMap.get(bc.transferAccountId) || 0;
  }
  const key = lineSpendingKey(bc);
  if (key === null) return 0;
  return bc.isIncome
    ? (spendingMap.get(key) ?? 0)
    : categoryExpenseActual(spendingMap, key);
}

/**
 * The provisional transfer legs inside the figure `resolveCategorySpent`
 * reads for `bc`: a transfer line's own count; for a line on a Transfer
 * category, the legs it took over (the overlap rule); 0 for every other
 * category line.
 */
export function resolveCategoryProvisionalCount(
  bc: BudgetCategory,
  spending: Pick<
    CategorySpending,
    "transferProvisionalCounts" | "transferIncomeProvisionalCounts"
  > &
    Partial<Pick<CategorySpending, "categoryProvisionalCounts">>,
): number {
  if (isTransferIncomeLine(bc)) {
    return (
      spending.transferIncomeProvisionalCounts.get(
        bc.transferAccountId as string,
      ) ?? 0
    );
  }
  if (bc.isTransfer && bc.transferAccountId) {
    return spending.transferProvisionalCounts.get(bc.transferAccountId) ?? 0;
  }
  const key = lineSpendingKey(bc);
  if (key !== null) {
    return spending.categoryProvisionalCounts?.get(key) ?? 0;
  }
  return 0;
}

/**
 * `resolveCategorySpent` for a caller that can show "unknown": `null` when a
 * row of this line had no rate to the budget currency (a partial sum is not the
 * line's spent), otherwise the same actual.
 */
export function resolveCategorySpentOrNull(
  bc: BudgetCategory,
  spending: CategorySpending,
): number | null {
  const incomplete = isTransferIncomeLine(bc)
    ? spending.incompleteTransferIncomeAccountIds.has(
        bc.transferAccountId as string,
      )
    : bc.isTransfer && bc.transferAccountId
      ? spending.incompleteTransferAccountIds.has(bc.transferAccountId)
      : lineSpendingKey(bc) !== null &&
        spending.incompleteCategoryIds.has(lineSpendingKey(bc) as string);
  if (incomplete) return null;
  return resolveCategorySpent(
    bc,
    spending.spendingMap,
    spending.transferSpendingMap,
    spending.transferIncomeMap,
  );
}

/**
 * The pairs with no rate behind one line's own figure: empty while the line is
 * complete. Keyed like `resolveCategorySpentOrNull`.
 */
export function resolveCategoryMissingPairs(
  bc: BudgetCategory,
  spending: Pick<
    CategorySpending,
    | "categoryMissingPairs"
    | "transferMissingPairs"
    | "transferIncomeMissingPairs"
  >,
): string[] {
  if (isTransferIncomeLine(bc)) {
    return (
      spending.transferIncomeMissingPairs.get(bc.transferAccountId as string) ??
      []
    );
  }
  if (bc.isTransfer && bc.transferAccountId) {
    return spending.transferMissingPairs.get(bc.transferAccountId) ?? [];
  }
  const key = lineSpendingKey(bc);
  return key !== null ? (spending.categoryMissingPairs.get(key) ?? []) : [];
}

/**
 * Whether the income `resolveBudgetIncome` reads is complete and, when it is
 * not, the pairs with no rate behind it. An income-linked budget derives its
 * percentage lines from that income, so they are unknown while it is.
 */
export function resolveBudgetIncomeCompleteness(
  budgetCategories: readonly BudgetCategory[],
  spending: Pick<
    CategorySpending,
    | "incompleteCategoryIds"
    | "incompleteTransferIncomeAccountIds"
    | "categoryMissingPairs"
    | "transferMissingPairs"
    | "transferIncomeMissingPairs"
    | "outsideMissingPairs"
    | "outsideTransferIncomeComplete"
  >,
): { complete: boolean; missingRatePairs: string[] } {
  let complete = spending.outsideTransferIncomeComplete;
  const pairs = new Set<string>(spending.outsideMissingPairs);
  for (const bc of budgetCategories) {
    if (!bc.isIncome || (bc.isTransfer && !isTransferIncomeLine(bc))) continue;
    const incomplete = isTransferIncomeLine(bc)
      ? spending.incompleteTransferIncomeAccountIds.has(
          bc.transferAccountId as string,
        )
      : bc.categoryId !== null &&
        spending.incompleteCategoryIds.has(bc.categoryId);
    if (!incomplete) continue;
    complete = false;
    for (const pair of resolveCategoryMissingPairs(bc, spending)) {
      pairs.add(pair);
    }
  }
  return { complete, missingRatePairs: [...pairs].sort() };
}
