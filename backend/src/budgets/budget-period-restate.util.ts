import { FxAggregate } from "../common/fx-aggregate";
import { MONEY_SCALE, roundMoney, sumMoney } from "../common/round.util";
import type { BudgetActualsBasis } from "./budget-actuals-basis";
import { restateBudgetBucketFigure } from "./budget-bucket-figures.util";
import type { BudgetCloseSettings } from "./budget-close-settings";
import { isTransferFundingLine } from "./budget-funding.util";
import type { PeriodActuals } from "./budget-period-actuals";
import { effectiveLineBudget, lineCarryOut } from "./budget-rollover.util";
import {
  budgetTransfersInAsIncome,
  resolveBudgetLineBudgeted,
} from "./budget-spending.util";
import { Budget, BudgetType } from "./entities/budget.entity";
import {
  BudgetCategory,
  RolloverType,
} from "./entities/budget-category.entity";
import type { BudgetPeriod } from "./entities/budget-period.entity";

/**
 * The arithmetic of a closed period's recalculation
 * (docs/specs/budget-closed-period-recalculation.md section 4, INV-BUDGET-009).
 * Pure: `BudgetPeriodRecalcService` reads the ledger and writes what this
 * returns. Only what moved is returned, so a line, a bucket or a period no
 * change reaches keeps exactly what its close recorded.
 */

/** What a period was closed with: its saved settings, else today's. */
export interface ClosedPeriodSettings {
  /** Whether the period has saved settings. */
  saved: boolean;
  incomeLinked: boolean;
  transfersInAsIncome: boolean;
  /** The lines the period's actuals are read for. */
  lines: BudgetCategory[];
  /** The lines whose actual is in the period's totals. */
  countedLineIds: ReadonlySet<string>;
  /** Of those, the income that is Transfer Funding. */
  fundingLineIds: ReadonlySet<string>;
  buckets: ReadonlyMap<string, { carryOver: boolean; carryCap: number | null }>;
  basis: BudgetActualsBasis;
}

/**
 * A line still on the budget keeps its identity (its category may have been
 * reassigned since, with its transactions) and takes the settings it was closed
 * with; one removed since is rebuilt from what was saved, so its spending stays
 * in the period's totals and out of the float. Without saved settings the lines
 * are those with a row in the period, as the budget has them today.
 */
export function closedPeriodSettings(
  budget: Pick<Budget, "id" | "incomeLinked" | "config"> & {
    categories?: BudgetCategory[];
    buckets?: Budget["buckets"];
  },
  period: Pick<BudgetPeriod, "periodCategories">,
  saved: BudgetCloseSettings | null,
): ClosedPeriodSettings {
  const today = new Map((budget.categories ?? []).map((bc) => [bc.id, bc]));
  if (saved) {
    const lines = saved.lines.map((line) => {
      const {
        counted: _counted,
        transferFunding: _funding,
        ...settings
      } = line;
      const live = today.get(line.id);
      return {
        ...(live ?? { budgetId: budget.id }),
        ...settings,
        ...(live
          ? {
              categoryId: live.categoryId,
              transferAccountId: live.transferAccountId,
            }
          : {}),
      } as BudgetCategory;
    });
    const config = {
      excludedAccountIds: saved.excludedAccountIds,
      transfersInAsIncome: saved.transfersInAsIncome,
    };
    return {
      saved: true,
      incomeLinked: saved.incomeLinked,
      transfersInAsIncome: saved.transfersInAsIncome,
      lines,
      countedLineIds: idsOf(saved.lines.filter((line) => line.counted)),
      fundingLineIds: idsOf(saved.lines.filter((l) => l.transferFunding)),
      buckets: new Map(saved.buckets.map((bucket) => [bucket.id, bucket])),
      basis: { config, lines },
    };
  }

  const lines = period.periodCategories.flatMap(
    (row) => today.get(row.budgetCategoryId) ?? [],
  );
  return {
    saved: false,
    incomeLinked: budget.incomeLinked,
    transfersInAsIncome: budgetTransfersInAsIncome(budget.config),
    lines,
    countedLineIds: idsOf(lines),
    fundingLineIds: idsOf(lines.filter(isTransferFundingLine)),
    buckets: new Map((budget.buckets ?? []).map((b) => [b.id, b])),
    basis: { config: budget.config, lines },
  };
}

const idsOf = (rows: readonly { id: string }[]): Set<string> =>
  new Set(rows.map((row) => row.id));

/** The carries that changed in the period before: new `carry in` by id. */
export interface CarryChanges {
  lines: ReadonlyMap<string, number>;
  buckets: ReadonlyMap<string, number>;
}

export const NO_CARRY_CHANGES: CarryChanges = {
  lines: new Map(),
  buckets: new Map(),
};

export function hasCarryChanges(carries: CarryChanges): boolean {
  return carries.lines.size > 0 || carries.buckets.size > 0;
}

interface Restated<T> {
  /** The row's id. */
  id: string;
  values: T;
}

export interface RestatedLine {
  actualAmount: number;
  budgetedAmount: number;
  rolloverIn: number;
  effectiveBudget: number;
  rolloverOut: number;
}

export interface RestatedBucket {
  actualAmount: number;
  incomeBasis: number | null;
  allocatedAmount: number | null;
  carryIn: number;
  carryOut: number;
}

export interface RestatedTotals {
  actualIncome: number;
  transferFunding: number | null;
  actualExpenses: number;
}

export interface RestatedPeriod {
  /** `null` when no total moved. */
  totals: RestatedTotals | null;
  lines: Restated<RestatedLine>[];
  buckets: Restated<RestatedBucket>[];
  /** What the next period receives differently. */
  carries: CarryChanges;
}

const same = (a: number, b: number): boolean =>
  roundMoney(a - b, MONEY_SCALE) === 0;
const sameOrNull = (a: number | null, b: number | null): boolean =>
  a === null || b === null ? a === b : same(a, b);

/** An income-linked budget records an allocation for its rolling lines only. */
function allocates(
  settings: ClosedPeriodSettings,
  line: BudgetCategory,
  rolloverIn: number,
): boolean {
  return (
    settings.incomeLinked &&
    !line.isIncome &&
    (line.rolloverType !== RolloverType.NONE || rolloverIn !== 0)
  );
}

/**
 * The period's figures after a change. `actuals` is the month read again, or
 * `null` for a period only a carry reaches, which keeps its recorded actuals.
 */
export function restateClosedPeriod(input: {
  period: BudgetPeriod;
  settings: ClosedPeriodSettings;
  actuals: PeriodActuals | null;
  carries: CarryChanges;
  /** The budget currency's money decimals. */
  decimals: number;
}): RestatedPeriod {
  const { period, settings, actuals, carries, decimals } = input;
  const totals = actuals && restateTotals(period, settings, actuals);
  const incomeMoved =
    totals !== null && !same(totals.actualIncome, Number(period.actualIncome));
  // What a percentage line is allocated from. Read again only with the saved
  // settings, which name every income line of the close; otherwise the total,
  // which still holds the income of a line removed since.
  const linkedIncome =
    settings.saved && actuals
      ? actuals.linkedIncome
      : Math.max(0, totals?.actualIncome ?? Number(period.actualIncome));

  // With the saved settings the allocation is worked out as the close did, and
  // is the same figure when the income did not move. Without them it is today's
  // percentage, which only a change of income may bring into an old month.
  const reallocates = (settings.saved && actuals !== null) || incomeMoved;

  const lineById = new Map(settings.lines.map((line) => [line.id, line]));
  const lines: Restated<RestatedLine>[] = [];
  const lineCarries = new Map<string, number>();
  for (const row of period.periodCategories) {
    const line = lineById.get(row.budgetCategoryId);
    if (!line) continue;
    const before = {
      actual: Number(row.actualAmount),
      budgeted: Number(row.budgetedAmount),
      rolloverIn: Number(row.rolloverIn),
    };
    const actual = actuals ? (actuals.lines.get(line.id) ?? 0) : before.actual;
    const rolloverIn = carries.lines.get(line.id) ?? before.rolloverIn;
    const allocateAgain =
      allocates(settings, line, rolloverIn) &&
      (reallocates || !allocates(settings, line, before.rolloverIn));
    const budgeted = allocateAgain
      ? resolveBudgetLineBudgeted(
          line,
          // Only the income-linked branch is reached: a percentage of income.
          { incomeLinked: true, budgetType: BudgetType.MONTHLY },
          linkedIncome,
          period.periodStart,
        )
      : before.budgeted;
    if (
      same(actual, before.actual) &&
      same(budgeted, before.budgeted) &&
      same(rolloverIn, before.rolloverIn)
    ) {
      continue;
    }
    const effectiveBudget = effectiveLineBudget(budgeted, rolloverIn);
    const rolloverOut = lineCarryOut(
      line,
      effectiveBudget,
      actual,
      period.periodStart,
    );
    lines.push({
      id: row.id,
      values: {
        actualAmount: actual,
        budgetedAmount: budgeted,
        rolloverIn,
        effectiveBudget,
        rolloverOut,
      },
    });
    if (!same(rolloverOut, Number(row.rolloverOut))) {
      lineCarries.set(line.id, rolloverOut);
    }
  }

  const buckets: Restated<RestatedBucket>[] = [];
  const bucketCarries = new Map<string, number>();
  for (const row of period.periodBuckets ?? []) {
    const bucket = row.bucketId
      ? settings.buckets.get(row.bucketId)
      : undefined;
    // A bucket deleted since keeps the row its close wrote.
    if (!row.bucketId || !bucket) continue;
    const spent = actuals
      ? bucketSpent(row.bucketId, Number(row.actualAmount), {
          period,
          settings,
          actuals,
          decimals,
        })
      : Number(row.actualAmount);
    const carryIn = carries.buckets.get(row.bucketId) ?? Number(row.carryIn);
    const figure = restateBudgetBucketFigure({
      targetType: row.targetType,
      targetValue: Number(row.targetValue),
      incomeBasis: row.incomeBasis,
      allocated: row.allocatedAmount,
      carriedIn: bucket.carryOver ? carryIn : 0,
      spent,
      carryOver: bucket.carryOver,
      carryCap: bucket.carryCap,
      ...(actuals && settings.incomeLinked && reallocates
        ? {
            actualIncome: settings.saved
              ? bucketIncome(settings, actuals, decimals)
              : linkedIncome,
          }
        : {}),
      decimals,
    });
    if (
      same(spent, Number(row.actualAmount)) &&
      same(carryIn, Number(row.carryIn)) &&
      sameOrNull(figure.incomeBasis, row.incomeBasis) &&
      sameOrNull(figure.allocated, row.allocatedAmount)
    ) {
      continue;
    }
    buckets.push({
      id: row.id,
      values: {
        actualAmount: spent,
        incomeBasis: figure.incomeBasis,
        allocatedAmount: figure.allocated,
        carryIn,
        carryOut: figure.carryOut,
      },
    });
    if (!same(figure.carryOut, Number(row.carryOut))) {
      bucketCarries.set(row.bucketId, figure.carryOut);
    }
  }

  return {
    totals:
      totals &&
      (incomeMoved ||
        !same(totals.actualExpenses, Number(period.actualExpenses)) ||
        !sameOrNull(
          totals.transferFunding,
          numberOrNull(period.transferFunding),
        ))
        ? totals
        : null,
    lines,
    buckets,
    carries: { lines: lineCarries, buckets: bucketCarries },
  };
}

const numberOrNull = (value: number | string | null | undefined) =>
  value == null ? null : Number(value);

/** The period's rows of the lines `of` keeps. */
function rowsOf(
  period: Pick<BudgetPeriod, "periodCategories">,
  settings: ClosedPeriodSettings,
  of: (line: BudgetCategory) => boolean,
) {
  const kept = idsOf(settings.lines.filter(of));
  return period.periodCategories.filter((row) =>
    kept.has(row.budgetCategoryId),
  );
}

/** Each row's actual now less the one recorded, for the lines `of` keeps. */
function movedBy(
  period: Pick<BudgetPeriod, "periodCategories">,
  settings: ClosedPeriodSettings,
  actuals: PeriodActuals,
  of: (line: BudgetCategory) => boolean,
): number[] {
  return rowsOf(period, settings, of).map((row) =>
    roundMoney(
      (actuals.lines.get(row.budgetCategoryId) ?? 0) - Number(row.actualAmount),
      MONEY_SCALE,
    ),
  );
}

/** The period's totals: every line of the close read again, or what moved. */
function restateTotals(
  period: BudgetPeriod,
  settings: ClosedPeriodSettings,
  actuals: PeriodActuals,
): RestatedTotals {
  return settings.saved
    ? totalsOfLines(period, settings, actuals)
    : movedTotals(period, settings, actuals);
}

/**
 * With saved settings every line of the close is known, so each total is one
 * reading of its lines' exact sum (INV-REPORT-005), as the close read it.
 */
function totalsOfLines(
  period: BudgetPeriod,
  settings: ClosedPeriodSettings,
  actuals: PeriodActuals,
): RestatedTotals {
  const total = (
    of: (line: BudgetCategory) => boolean,
    outside: FxAggregate[] = [],
  ): number =>
    FxAggregate.sum([
      ...settings.lines
        .filter((line) => settings.countedLineIds.has(line.id) && of(line))
        .flatMap((line) => actuals.lineAggregates.get(line.id) ?? []),
      ...outside,
    ]).knownSubtotal;
  const outside = [actuals.outsideTransferIncomeAggregate];
  return {
    actualIncome: total((line) => line.isIncome, outside),
    // Unknown stays unknown: the split was never recorded.
    transferFunding:
      period.transferFunding == null
        ? null
        : total((line) => settings.fundingLineIds.has(line.id), outside),
    actualExpenses: total((line) => !line.isIncome),
  };
}

/**
 * Without saved settings a line removed since is known only as a part of the
 * recorded total, which therefore moves by the change of the rows that are left.
 * A float is the exception: it counts whatever no line counts, a removed line's
 * spending included, so its budget's expenses are the sum of the lines.
 */
function movedTotals(
  period: BudgetPeriod,
  settings: ClosedPeriodSettings,
  actuals: PeriodActuals,
): RestatedTotals {
  const isFunding = (line: BudgetCategory) =>
    line.isIncome && settings.fundingLineIds.has(line.id);
  const recordedRows = (of: (line: BudgetCategory) => boolean): number =>
    sumMoney(
      rowsOf(period, settings, of).map((row) => Number(row.actualAmount)),
      MONEY_SCALE,
    );
  const income = Number(period.actualIncome);
  const funding = numberOrNull(period.transferFunding);
  // The transfers-in figure is in no row: it is the recorded funding beside the
  // rows. Where the funding was never recorded it cannot be told from a removed
  // line's income, so the income keeps it as it is.
  const outsideMoved =
    settings.transfersInAsIncome && funding !== null
      ? roundMoney(
          actuals.outsideTransferIncome - (funding - recordedRows(isFunding)),
          MONEY_SCALE,
        )
      : 0;
  const moved = (
    recorded: number,
    of: (line: BudgetCategory) => boolean,
    outside = 0,
  ): number =>
    sumMoney(
      [recorded, ...movedBy(period, settings, actuals, of), outside],
      MONEY_SCALE,
    );
  return {
    actualIncome: moved(income, (line) => line.isIncome, outsideMoved),
    transferFunding:
      funding === null ? null : moved(funding, isFunding, outsideMoved),
    actualExpenses: settings.lines.some((line) => line.isFloat)
      ? totalsOfLines(period, settings, actuals).actualExpenses
      : moved(Number(period.actualExpenses), (line) => !line.isIncome),
  };
}

/** A bucket's spent: its members' exact sum, or by their change (as above). */
function bucketSpent(
  bucketId: string,
  recorded: number,
  input: {
    period: BudgetPeriod;
    settings: ClosedPeriodSettings;
    actuals: PeriodActuals;
    decimals: number;
  },
): number {
  const { period, settings, actuals, decimals } = input;
  const member = (line: BudgetCategory) =>
    !line.isIncome && line.bucketId === bucketId;
  return settings.saved
    ? FxAggregate.sum(
        settings.lines
          .filter(member)
          .flatMap((line) => actuals.lineAggregates.get(line.id) ?? []),
      ).knownSubtotalAt(decimals)
    : sumMoney(
        [recorded, ...movedBy(period, settings, actuals, member)],
        decimals,
      );
}

/** The income an income-linked budget's buckets share, as the close reads it. */
function bucketIncome(
  settings: ClosedPeriodSettings,
  actuals: PeriodActuals,
  decimals: number,
): number {
  return sumMoney(
    [
      ...settings.lines
        .filter((line) => line.isIncome)
        .map((line) => actuals.lines.get(line.id) ?? 0),
      actuals.outsideTransferIncome,
    ],
    decimals,
  );
}
