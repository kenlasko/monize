import { Injectable, Logger } from "@nestjs/common";
import { DataSource, EntityManager, In } from "typeorm";
import {
  loadCurrencyPlaces,
  moneyDecimalsForCode,
} from "../common/currency-places.util";
import { returnedRows } from "../common/db/query-result";
import { FX_MAX_RATE_AGE_DAYS } from "../common/time-series/fx-rate-resolver";
import { getActiveScopedManager, withScopedDb } from "../common/db/scoped-db";
import { withUserContext } from "../common/db/with-context";
import { lockOwnedBudgets } from "./budget-locks.util";
import { parseCloseSettings } from "./budget-close-settings";
import { getFollowingMonthPeriodDates } from "./budget-date.utils";
import { readPeriodActuals } from "./budget-period-actuals";
import {
  CarryChanges,
  closedPeriodSettings,
  hasCarryChanges,
  NO_CARRY_CHANGES,
  restateClosedPeriod,
  RestatedPeriod,
} from "./budget-period-restate.util";
import { effectiveLineBudget } from "./budget-rollover.util";
import { Budget } from "./entities/budget.entity";
import { BudgetBucket } from "./entities/budget-bucket.entity";
import { BudgetPeriod, PeriodStatus } from "./entities/budget-period.entity";
import { BudgetLedgerChange } from "./entities/budget-ledger-change.entity";
import { BudgetPeriodBucket } from "./entities/budget-period-bucket.entity";
import { BudgetPeriodCategory } from "./entities/budget-period-category.entity";

/**
 * How many exchange rates are stored that a day of month `c.month` can be
 * converted with: on or before it, and no older than a rate may be.
 */
const RATES_STORED_SQL = `(
  SELECT COUNT(*) FROM exchange_rates e
   WHERE e.rate_date >= c.month - ${FX_MAX_RATE_AGE_DAYS}
     AND e.rate_date < c.month + INTERVAL '1 month')`;

/**
 * Recalculates a person's closed budget periods whose month's transactions
 * changed, and every carry after them (issue #3499, INV-BUDGET-009;
 * docs/specs/budget-closed-period-recalculation.md).
 *
 * The database marks the months (`budget_ledger_changes`, written by the ledger
 * tables' triggers in the transaction that makes the change). `settle` takes the
 * marks: after a write on the debounced post-commit seam, and before a budget is
 * read, so a write that missed the seam leaves no stale page.
 */
@Injectable()
export class BudgetPeriodRecalcService {
  private readonly logger = new Logger(BudgetPeriodRecalcService.name);

  /**
   * Counts the recalculations this process has committed. A cache of figures
   * that hold a carry keys on it, whoever ran the recalculation.
   */
  private completed = 0;

  constructor(private readonly dataSource: DataSource) {}

  get version(): number {
    return this.completed;
  }

  /**
   * Whether the person has a month to recalculate, in the caller's snapshot: one
   * that changed, or one left short by a missing exchange rate for which rates
   * have been stored since.
   */
  async hasPending(m: EntityManager, userId: string): Promise<boolean> {
    return (
      returnedRows(
        await m.query(
          `SELECT 1 FROM budget_ledger_changes c
            WHERE c.user_id = $1
              AND (c.rates_seen IS NULL OR c.rates_seen <> ${RATES_STORED_SQL})
            LIMIT 1`,
          [userId],
        ),
      ).length > 0
    );
  }

  /**
   * Brings the person's closed periods up to date with their ledger, and says
   * whether there was anything to take. Runs as the person, whoever reads the
   * budget: a delegate's own identity reads a transfer at the market rate
   * (`transferRateReader`), and that figure would be saved for the owner. The
   * caller has already decided that the reader may see this person's budgets.
   * Never throws: a failure is logged and rolls back,
   * marks included, so the next read or write tries again, and the reader gets
   * the recorded figures rather than no budget at all.
   *
   * Does nothing inside a caller's transaction: it may hold one budget's lock
   * already, which breaks the lock order `recalculate` relies on, and a failure
   * caught here would leave that transaction aborted. The next read settles.
   */
  async settle(userId: string): Promise<boolean> {
    if (getActiveScopedManager()) return false;
    try {
      return await withUserContext(userId, async () => {
        const pending = await withScopedDb(this.dataSource, (m) =>
          this.hasPending(m, userId),
        );
        if (!pending) return false;
        await withScopedDb(this.dataSource, (m) => this.recalculate(m, userId));
        this.completed += 1;
        return true;
      });
    } catch (error) {
      this.logger.error(
        `Failed to recalculate the closed budget periods of user ${userId}`,
        error instanceof Error ? error.stack : error,
      );
      return false;
    }
  }

  /**
   * One transaction, in the order section 5 of the spec relies on: the budgets
   * are locked, the marks are deleted, the periods are locked, and only then is
   * the ledger read. Each statement sees what committed before it (READ
   * COMMITTED), so the ledger read holds every change whose mark was deleted; a
   * change still uncommitted at the delete keeps its mark for the next run.
   */
  private async recalculate(m: EntityManager, userId: string): Promise<void> {
    const budgetIds = await lockOwnedBudgets(m, userId);
    const months = new Set(
      returnedRows<{ month: string }>(
        await m.query(
          `DELETE FROM budget_ledger_changes WHERE user_id = $1
           RETURNING TO_CHAR(month, 'YYYY-MM') AS month`,
          [userId],
        ),
      ).map((row) => row.month),
    );
    if (months.size === 0 || budgetIds.length === 0) return;

    // Counted before the ledger is read: a rate stored in between makes the
    // month due once more, never missed.
    const ratesSeen = returnedRows<{ month: string; stored: string }>(
      await m.query(
        `SELECT TO_CHAR(c.month, 'YYYY-MM') AS month,
                ${RATES_STORED_SQL} AS stored
           FROM (SELECT TO_DATE(t, 'YYYY-MM') AS month
                   FROM unnest($1::text[]) AS t) c`,
        [[...months]],
      ),
    );
    const first = `${[...months].sort()[0]}-01`;
    await this.lockPeriods(m, budgetIds, first);
    const rateMissing = new Set<string>();
    for (const budgetId of budgetIds) {
      const found = await this.recalculateBudget(
        m,
        userId,
        budgetId,
        months,
        first,
      );
      found.forEach((month) => rateMissing.add(month));
    }
    const waiting = ratesSeen.filter(({ month }) => rateMissing.has(month));
    if (waiting.length > 0) {
      await m.getRepository(BudgetLedgerChange).insert(
        waiting.map(({ month, stored }) => ({
          userId,
          month: `${month}-01`,
          ratesSeen: stored,
        })),
      );
    }
  }

  /**
   * Locks the budgets' periods from `first` on, oldest first. Looked up again
   * until no new one appears: the wait can be for a close, which opens the next
   * month's period, and a statement does not see a row committed after it began.
   */
  private async lockPeriods(
    m: EntityManager,
    budgetIds: string[],
    first: string,
  ): Promise<void> {
    let known = -1;
    for (;;) {
      const locked = returnedRows(
        await m.query(
          `SELECT id FROM budget_periods
            WHERE budget_id = ANY($1::uuid[]) AND period_end >= $2::DATE
            ORDER BY budget_id, period_start
              FOR NO KEY UPDATE`,
          [budgetIds, first],
        ),
      ).length;
      if (locked === known) return;
      known = locked;
    }
  }

  /** Returns the marked months an exchange rate was missing for. */
  private async recalculateBudget(
    m: EntityManager,
    userId: string,
    budgetId: string,
    months: ReadonlySet<string>,
    first: string,
  ): Promise<string[]> {
    const rateMissing: string[] = [];
    const periods = await m
      .getRepository(BudgetPeriod)
      .createQueryBuilder("p")
      .addSelect("p.closeSettings")
      .where("p.budget_id = :budgetId", { budgetId })
      .andWhere("p.period_end >= :first", { first })
      .orderBy("p.periodStart", "ASC")
      .getMany();
    const isMarked = (period: BudgetPeriod) =>
      period.status === PeriodStatus.CLOSED &&
      [...months].some(
        (month) =>
          month >= period.periodStart.slice(0, 7) &&
          month <= period.periodEnd.slice(0, 7),
      );
    // An open period's actuals are read live: its mark has nothing to do.
    if (!periods.some(isMarked)) return rateMissing;

    // The buckets before their rows, and FOR SHARE, as the close takes them.
    const buckets = await m.getRepository(BudgetBucket).find({
      where: { budgetId },
      order: { id: "ASC" },
      lock: { mode: "pessimistic_read" },
    });
    const stored = await m.getRepository(Budget).findOne({
      where: { id: budgetId },
      relations: [
        "categories",
        "categories.monthAmounts",
        "categories.category",
      ],
    });
    if (!stored) return rateMissing;
    const budget = { ...stored, buckets };
    const places = await loadCurrencyPlaces(m, [budget.currencyCode]);
    const decimals = moneyDecimalsForCode(places, budget.currencyCode);

    let carries: CarryChanges = NO_CARRY_CHANGES;
    let previousEnd: string | null = null;
    for (const period of periods) {
      // A carry reaches the month after the period it left, and no other.
      const follows =
        previousEnd !== null &&
        getFollowingMonthPeriodDates(previousEnd).periodStart ===
          period.periodStart;
      const received = follows ? carries : NO_CARRY_CHANGES;
      previousEnd = period.periodEnd;
      const marked = isMarked(period);
      if (!marked && !hasCarryChanges(received)) {
        carries = NO_CARRY_CHANGES;
        continue;
      }
      await this.loadRows(m, period);
      if (period.status !== PeriodStatus.CLOSED) {
        await this.receiveCarry(m, period, received, buckets);
        carries = NO_CARRY_CHANGES;
        continue;
      }

      const settings = closedPeriodSettings(
        budget,
        period,
        parseCloseSettings(period.closeSettings),
      );
      const actuals = marked
        ? await readPeriodActuals(m, {
            userId,
            budgetId,
            lines: settings.lines,
            periodStart: period.periodStart,
            periodEnd: period.periodEnd,
            basis: settings.basis,
          })
        : null;
      if (actuals?.rateMissing) {
        rateMissing.push(period.periodStart.slice(0, 7));
      }
      const restated = restateClosedPeriod({
        period,
        settings,
        actuals,
        carries: received,
        decimals,
      });
      await this.write(m, period, restated);
      carries = restated.carries;
    }
    return rateMissing;
  }

  private async loadRows(m: EntityManager, period: BudgetPeriod) {
    const where = { budgetPeriodId: In([period.id]) };
    period.periodCategories = await m
      .getRepository(BudgetPeriodCategory)
      .find({ where });
    period.periodBuckets = await m
      .getRepository(BudgetPeriodBucket)
      .find({ where });
  }

  /** The named columns that moved, never a save of the row as it was read. */
  private async write(
    m: EntityManager,
    period: BudgetPeriod,
    restated: RestatedPeriod,
  ): Promise<void> {
    for (const line of restated.lines) {
      await m
        .getRepository(BudgetPeriodCategory)
        .update({ id: line.id }, line.values);
    }
    for (const bucket of restated.buckets) {
      await m
        .getRepository(BudgetPeriodBucket)
        .update({ id: bucket.id }, bucket.values);
    }
    if (restated.totals) {
      await m
        .getRepository(BudgetPeriod)
        .update({ id: period.id }, restated.totals);
    }
  }

  /**
   * The open period's new carries: what its creation would have written had the
   * close before it read today's ledger. Its actuals and its plan are live.
   */
  private async receiveCarry(
    m: EntityManager,
    period: BudgetPeriod,
    carries: CarryChanges,
    buckets: readonly BudgetBucket[],
  ): Promise<void> {
    for (const row of period.periodCategories) {
      const rolloverIn = carries.lines.get(row.budgetCategoryId);
      if (rolloverIn === undefined) continue;
      await m.getRepository(BudgetPeriodCategory).update(
        { id: row.id },
        {
          rolloverIn,
          effectiveBudget: effectiveLineBudget(
            Number(row.budgetedAmount),
            rolloverIn,
          ),
        },
      );
    }
    const rowByBucket = new Map(
      (period.periodBuckets ?? []).map((row) => [row.bucketId, row]),
    );
    for (const bucket of buckets) {
      const carryIn = carries.buckets.get(bucket.id);
      if (carryIn === undefined) continue;
      const row = rowByBucket.get(bucket.id);
      if (row) {
        await m
          .getRepository(BudgetPeriodBucket)
          .update({ id: row.id }, { carryIn });
      } else {
        // A carry of zero got no row when the period was opened.
        await m.getRepository(BudgetPeriodBucket).insert({
          budgetPeriodId: period.id,
          bucketId: bucket.id,
          bucketName: bucket.name,
          targetType: bucket.targetType,
          targetValue: bucket.targetValue,
          carryIn,
        });
      }
    }
  }
}
