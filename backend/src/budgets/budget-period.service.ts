import {
  isTransferFundingLine,
  periodCategoryIncome,
} from "./budget-funding.util";
import {
  Injectable,
  NotFoundException,
  BadRequestException,
} from "@nestjs/common";
import { tr } from "../i18n/translate";
import { DataSource, EntityManager, FindOptionsWhere, In } from "typeorm";
import { withScopedDb } from "../common/db/scoped-db";
import { returnedRows } from "../common/db/query-result";
import { Budget } from "./entities/budget.entity";
import {
  BudgetCategory,
  RolloverType,
} from "./entities/budget-category.entity";
import { BudgetCategoryMonth } from "./entities/budget-category-month.entity";
import { BudgetPeriod, PeriodStatus } from "./entities/budget-period.entity";
import { BudgetPeriodCategory } from "./entities/budget-period-category.entity";
import {
  effectiveLineBudget,
  openingLineBudgeted,
  rolloverExpiresAtCloseOf,
} from "./budget-rollover.util";
import { linePlanForMonth } from "./budget-month-plan.util";
import { BudgetBucket } from "./entities/budget-bucket.entity";
import { BudgetPeriodBucket } from "./entities/budget-period-bucket.entity";
import { Transaction } from "../transactions/entities/transaction.entity";
import { TransactionSplit } from "../transactions/entities/transaction-split.entity";
import { BudgetsService } from "./budgets.service";
import {
  getCurrentMonthPeriodDates,
  getFollowingMonthPeriodDates,
  PeriodDateRange,
} from "./budget-date.utils";
import {
  queryCategorySpending,
  resolveBudgetIncome,
  resolveBudgetLineBudgeted,
  resolveCategorySpent,
  resolveCategorySpentAggregate,
  resolveOutsideTransferIncome,
  resolveOutsideTransferIncomeAggregate,
} from "./budget-spending.util";
import { lineSpendingKey } from "./budget-float-spending.util";
import { MONEY_SCALE, roundMoney, sumMoney } from "../common/round.util";
import {
  loadCurrencyPlaces,
  moneyDecimalsForCode,
} from "../common/currency-places.util";
import { FxAggregate } from "../common/fx-aggregate";
import {
  buildBudgetBucketFiguresInput,
  computeBudgetBucketFigures,
} from "./budget-bucket-figures.util";

/** The close's actuals: per line, and the income an income-linked line reads. */
interface PeriodActuals {
  /** Signed net per budget line id, as `resolveCategorySpent` returns it. */
  lines: Map<string, number>;
  /**
   * The same per line as an aggregate, which the period's totals fold and read
   * once rather than adding the lines' four-place readings (INV-REPORT-005).
   */
  lineAggregates: Map<string, FxAggregate>;
  /** The income `config.transfersInAsIncome` adds (issue #2141); 0 when off. */
  outsideTransferIncome: number;
  /** The same as an aggregate, for the period's income totals. */
  outsideTransferIncomeAggregate: FxAggregate;
  /** `resolveBudgetIncome` over the same read (the summary's linked income). */
  linkedIncome: number;
}

/**
 * "There is no OPEN period to close."
 *
 * A `BadRequestException` still -- the HTTP surface answers 400 with the same
 * translated message as before -- but a *named* one, because the monthly cron
 * has to tell this apart from a genuine failure. It is what the loser of the
 * row lock above sees when another replica closed the period first, and
 * counting a normal two-process tick as an error is the gap F3 recorded.
 *
 * The distinction is carried by the type rather than by the message: `tr`
 * translates, so matching on the text would be matching on copy.
 */
export class NoOpenPeriodError extends BadRequestException {
  constructor() {
    super(tr("errors.budgets.noOpenPeriod", "No open period to close"));
  }
}

@Injectable()
export class BudgetPeriodService {
  constructor(
    private budgetsService: BudgetsService,
    private dataSource: DataSource,
  ) {}

  async findAll(userId: string, budgetId: string): Promise<BudgetPeriod[]> {
    await this.budgetsService.findOne(userId, budgetId);

    const periods = await withScopedDb(this.dataSource, (m) =>
      m.getRepository(BudgetPeriod).find({
        where: { budgetId },
        order: { periodStart: "DESC" },
      }),
    );
    return periods.map(withCategoryIncome);
  }

  async findOne(
    userId: string,
    budgetId: string,
    periodId: string,
  ): Promise<BudgetPeriod> {
    const period = await this.findDetail(userId, budgetId, { id: periodId });
    if (!period) {
      throw new NotFoundException(
        tr(
          "errors.budgets.periodNotFound",
          `Budget period with ID ${periodId} not found`,
          { id: periodId },
        ),
      );
    }

    return withCategoryIncome(period);
  }

  async findClosedMonth(userId: string, budgetId: string, periodStart: string) {
    const period = await this.findDetail(userId, budgetId, {
      periodStart,
      status: PeriodStatus.CLOSED,
    });
    return period ? withCategoryIncome(period) : null;
  }

  private async findDetail(
    userId: string,
    budgetId: string,
    where: Pick<
      FindOptionsWhere<BudgetPeriod>,
      "id" | "periodStart" | "status"
    >,
  ) {
    await this.budgetsService.findOne(userId, budgetId);

    return withScopedDb(this.dataSource, (m) =>
      m.getRepository(BudgetPeriod).findOne({
        where: { ...where, budgetId },
        relations: [
          "periodCategories",
          "periodCategories.budgetCategory",
          // A transfer line is named by its account (issue #2141).
          "periodCategories.budgetCategory.transferAccount",
          "periodCategories.category",
          "periodBuckets",
        ],
        order: { periodBuckets: { bucketName: "ASC" } },
      }),
    );
  }

  async closePeriod(userId: string, budgetId: string): Promise<BudgetPeriod> {
    const budget = await this.budgetsService.findOne(userId, budgetId);

    // M26: the whole period close is one transaction, so a partial failure can
    // never leave a period half-closed.
    //
    // And it is one transaction from the *read* onwards, not just from the write.
    // The open period, the ledger the actuals come from, and the write that
    // freezes them used to be three separate transactions: a transaction
    // committing into the period's date range between the second and the third
    // was left out of the closing figures for good, since a closed period is
    // never recomputed. The period row is locked first so a second close cannot
    // interleave -- the monthly cron fires on every replica, and both replicas
    // find the same OPEN period.
    const closed = await withScopedDb(this.dataSource, async (manager) => {
      const periods = manager.getRepository(BudgetPeriod);
      // Two queries, not one, and deliberately so: TypeORM turns `relations`
      // into a LEFT JOIN, and PostgreSQL rejects `FOR UPDATE` over the nullable
      // side of an outer join ("FOR UPDATE cannot be applied to the nullable
      // side of an outer join"). Asking for both in a single `findOne` made
      // every close fail, cron and manual alike. Lock the period row by itself,
      // then load its categories inside the same transaction -- the lock is
      // already held, so the second read cannot see a different period.
      const locked = await periods.findOne({
        where: { budgetId, status: PeriodStatus.OPEN },
        lock: { mode: "pessimistic_write" },
      });

      if (!locked) {
        // Either there never was one, or another replica closed it while this
        // call was waiting for the lock. Both are "nothing to do here", and the
        // caller reports it as a skip rather than an error.
        throw new NoOpenPeriodError();
      }

      // `periodCategories.budgetCategory` carries the line's rollover setting,
      // which `computeRollover` reads: without it every close wrote a zero
      // rollover (audit A26-M32). No lock on this read, so the join is allowed.
      const openPeriod = await periods.findOne({
        where: { id: locked.id },
        relations: [
          "periodCategories",
          "periodCategories.budgetCategory",
          // Read after the lock, so a plan saved before it is the one the
          // close restates a rolled line at (INV-BUDGET-007).
          "periodCategories.budgetCategory.monthAmounts",
        ],
      });
      if (!openPeriod) {
        // The row was locked a statement ago, so this cannot happen without the
        // period being deleted underneath the lock. Refuse rather than carry on
        // with the unhydrated copy: `periodCategories` would be undefined and
        // the close would silently write a period with no category actuals.
        throw new NoOpenPeriodError();
      }

      // The lines' plan for this month as committed now, after the lock: the
      // budget was read before it, and a plan saved in between is what the
      // bucket snapshot and the carries must freeze (INV-BUDGET-007).
      const current: Budget = Object.assign(
        Object.create(Object.getPrototypeOf(budget)),
        budget,
        {
          categories: await withCurrentMonthAmounts(
            manager,
            budget.categories ?? [],
            openPeriod.periodStart,
          ),
        },
      );

      const actuals = await this.computePeriodActuals(
        manager,
        userId,
        current,
        openPeriod.periodStart,
        openPeriod.periodEnd,
      );

      // `config.transfersInAsIncome` is income no line carries (issue #2141).
      const incomeParts: FxAggregate[] = [
        actuals.outsideTransferIncomeAggregate,
      ];
      // The Transfer Funding part, frozen beside the total
      // (docs/specs/transfer-categories.md section 6.6): the toggle, the
      // transfer income lines and the income lines on a Transfer category,
      // each line's kind and type read now, at the close.
      const transferParts: FxAggregate[] = [
        actuals.outsideTransferIncomeAggregate,
      ];
      const linesById = new Map(
        (current.categories ?? []).map((line) => [line.id, line]),
      );
      const expenseParts: FxAggregate[] = [];

      // An expense line can join the budget after this month was opened. Its first
      // close must still freeze its spending and carry the balance into next month.
      const openedLines = new Set(
        openPeriod.periodCategories.map((pc) => pc.budgetCategoryId),
      );
      for (const line of current.categories ?? []) {
        if (
          !line.isIncome &&
          line.rolloverType !== RolloverType.NONE &&
          !openedLines.has(line.id)
        ) {
          openPeriod.periodCategories.push(
            manager.getRepository(BudgetPeriodCategory).create({
              budgetPeriodId: openPeriod.id,
              budgetCategoryId: line.id,
              budgetCategory: line,
              categoryId: line.categoryId,
              rolloverIn: 0,
            }),
          );
        }
      }

      for (const pc of openPeriod.periodCategories) {
        const actual = actuals.lines.get(pc.budgetCategoryId) || 0;
        const actualAggregate =
          actuals.lineAggregates.get(pc.budgetCategoryId) ?? new FxAggregate();
        pc.actualAmount = actual;

        const bcEntry = pc.budgetCategory;
        if (
          bcEntry &&
          // A fixed budget's line freezes the plan the live page read all
          // month, so a period opened under another rule (an annual line
          // opened at its whole amount before #2710 M-14) or before an edit
          // does not freeze a figure nobody saw.
          (!current.incomeLinked ||
            (!bcEntry.isIncome &&
              (bcEntry.rolloverType !== RolloverType.NONE ||
                Number(pc.rolloverIn) !== 0)))
        ) {
          // Match the live allocation at close, including percentage-funded lines.
          pc.budgetedAmount = resolveBudgetLineBudgeted(
            bcEntry,
            current,
            actuals.linkedIncome,
            openPeriod.periodStart,
          );
          pc.effectiveBudget = effectiveLineBudget(
            pc.budgetedAmount,
            Number(pc.rolloverIn),
          );
        }
        pc.rolloverOut = this.computeRollover(
          pc,
          actual,
          openPeriod.periodStart,
        );

        if (bcEntry?.isIncome) {
          incomeParts.push(actualAggregate);
          const line = linesById.get(pc.budgetCategoryId) ?? bcEntry;
          if (isTransferFundingLine(line)) transferParts.push(actualAggregate);
        } else {
          expenseParts.push(actualAggregate);
        }

        await manager.save(BudgetPeriodCategory, pc);
      }

      // The header's plan is its expense lines' as frozen above, on a fixed
      // budget, so it never disagrees with them (#2710 M-14).
      if (!current.incomeLinked) {
        openPeriod.totalBudgeted = sumMoney(
          openPeriod.periodCategories
            .filter((pc) => pc.budgetCategory && !pc.budgetCategory.isIncome)
            .map((pc) => Number(pc.budgetedAmount)),
          MONEY_SCALE,
        );
      }

      // Each total one reading of its lines' exact sum (INV-REPORT-005).
      openPeriod.actualIncome = FxAggregate.sum(incomeParts).knownSubtotal;
      openPeriod.transferFunding = FxAggregate.sum(transferParts).knownSubtotal;
      openPeriod.actualExpenses = FxAggregate.sum(expenseParts).knownSubtotal;
      openPeriod.status = PeriodStatus.CLOSED;

      const closedPeriod = await manager.save(BudgetPeriod, openPeriod);

      const bucketCarry = await this.freezePeriodBuckets(
        manager,
        current,
        openPeriod.id,
        openPeriod.periodStart,
        actuals,
      );

      await this.createNextPeriod(current, openPeriod, manager, bucketCarry);

      return closedPeriod;
    });
    // A read of the new month may already have cached figures before its carry was posted.
    this.budgetsService.invalidateCategoryActuals(budgetId);
    return withCategoryIncome(closed);
  }

  async getOrCreateCurrentPeriod(
    userId: string,
    budgetId: string,
  ): Promise<BudgetPeriod> {
    const budget = await this.budgetsService.findOne(userId, budgetId);

    // "Find one, and create it if absent" is a check-then-act, and this one is
    // reached by an ordinary page load: opening the Budgets screen for the first
    // time this month fires several requests, they all find no open period, and
    // they all insert. `UNIQUE(budget_id, period_start)` stops the duplicate row,
    // but the loser used to surface as a 500 on a screen that was simply being
    // opened. One transaction, and the insert tolerates losing.
    return withScopedDb(this.dataSource, async (manager) => {
      // The budget row first, the row a plan save locks before it restates
      // the periods it finds: with no open period to queue on, this is what
      // keeps a save from committing between the opening's read of the month
      // amounts and its insert, which the save could not see to restate.
      // FOR NO KEY UPDATE, so a close's foreign-key checks are not blocked.
      await manager.getRepository(Budget).findOne({
        where: { id: budgetId },
        lock: { mode: "for_no_key_update" },
      });
      const repo = manager.getRepository(BudgetPeriod);
      const existingOpen = await repo.findOne({
        where: { budgetId, status: PeriodStatus.OPEN },
        relations: ["periodCategories"],
      });

      if (existingOpen) {
        return existingOpen;
      }

      return this.createPeriodForBudget(budget, undefined, manager);
    });
  }

  /**
   * @param manager the caller's transaction when the new period must commit
   *   with the close that produced it; otherwise a scoped one is opened here.
   * @param dates the period to create; the current calendar month unless the
   *   caller derives it from the period it closed.
   * @param bucketCarry each bucket's signed carry from the period the caller
   *   closed, by bucket id: the new period's `budget_period_buckets.carry_in`
   *   (INV-BUDGET-003). Only buckets with a nonzero carry get a row here; the
   *   close writes the rest.
   */
  async createPeriodForBudget(
    budget: Budget,
    rolloverMap?: Map<string, number>,
    manager?: EntityManager,
    dates: PeriodDateRange = getCurrentMonthPeriodDates(),
    bucketCarry?: ReadonlyMap<string, number>,
  ): Promise<BudgetPeriod> {
    const { periodStart, periodEnd } = dates;

    const write = async (m: EntityManager): Promise<BudgetPeriod> => {
      const periodsRepo = m.getRepository(BudgetPeriod);
      const periodCatsRepo = m.getRepository(BudgetPeriodCategory);

      // The lines' month amounts for this month, read in this transaction
      // rather than taken from the caller's copy of the budget: a close loads
      // the budget before it locks the period, and a plan saved in between
      // would otherwise open the month at the plan it replaced. A plan save
      // queues on the open period a close holds (`BudgetPlanService`), so
      // after that lock this read sees every plan committed before it.
      const budgetCategories = await withCurrentMonthAmounts(
        m,
        budget.categories || [],
        periodStart,
      );

      // Each line's plan for this month (INV-BUDGET-007); an income-linked
      // budget's expense amounts are percentages, recorded as before.
      const totalBudgeted = sumMoney(
        budgetCategories
          .filter((bc) => !bc.isIncome)
          .map((bc) => linePlanForMonth(budget, bc, periodStart)),
      );

      // `UNIQUE(budget_id, period_start)` decides who creates this month's
      // period, and the loser must be able to carry on: inside a transaction a
      // unique violation aborts everything, so a plain insert would turn a lost
      // race into a failed request rather than into "somebody else made it".
      const claimed: unknown = await m.query(
        `INSERT INTO budget_periods
           (budget_id, period_start, period_end, total_budgeted, status)
         VALUES ($1, $2::DATE, $3::DATE, $4, $5)
         ON CONFLICT (budget_id, period_start) DO NOTHING
         RETURNING id`,
        [budget.id, periodStart, periodEnd, totalBudgeted, PeriodStatus.OPEN],
      );

      if (returnedRows<{ id: string }>(claimed).length === 0) {
        // Somebody else created it. Return theirs, categories included, rather
        // than a period this call believes it made -- and do not write category
        // rows, which they have already written.
        const existing = await periodsRepo.findOne({
          where: { budgetId: budget.id, periodStart },
          relations: ["periodCategories"],
        });
        if (!existing) {
          throw new Error(
            `budget_periods insert for budget ${budget.id} conflicted but no row exists for ${periodStart}`,
          );
        }
        return existing;
      }

      const savedPeriod = await periodsRepo.findOneOrFail({
        where: { budgetId: budget.id, periodStart },
      });

      const periodCategories = budgetCategories.map((bc) => {
        const rolloverIn = rolloverMap?.get(bc.id) ?? 0;
        const budgetedAmount = openingLineBudgeted(budget, bc, periodStart);
        const effectiveBudget = effectiveLineBudget(budgetedAmount, rolloverIn);

        return periodCatsRepo.create({
          budgetPeriodId: savedPeriod.id,
          budgetCategoryId: bc.id,
          categoryId: bc.categoryId,
          budgetedAmount,
          rolloverIn,
          effectiveBudget,
          actualAmount: 0,
          rolloverOut: 0,
        });
      });

      if (periodCategories.length > 0) {
        await periodCatsRepo.save(periodCategories);
      }

      // Like the category rows, written only by the call that won the claim
      // above: the loser returned before this point, so a carry is received
      // once. The name and target are the bucket's as they are now; the close
      // of this period overwrites them with the figures it freezes.
      const bucketRows = (budget.buckets ?? []).flatMap((bucket) => {
        const carryIn = bucketCarry?.get(bucket.id) ?? 0;
        return carryIn !== 0
          ? [
              {
                budgetPeriodId: savedPeriod.id,
                bucketId: bucket.id,
                bucketName: bucket.name,
                targetType: bucket.targetType,
                targetValue: bucket.targetValue,
                carryIn,
              },
            ]
          : [];
      });
      if (bucketRows.length > 0) {
        await m.getRepository(BudgetPeriodBucket).insert(bucketRows);
      }

      return savedPeriod;
    };

    return manager ? write(manager) : withScopedDb(this.dataSource, write);
  }

  /**
   * The carry a line's close passes to the next month. MONTHLY carries every
   * month; QUARTERLY carries within a calendar quarter and expires at its
   * last month's close (March, June, September, December); ANNUAL carries
   * within a calendar year and expires at December's close (issue #2710,
   * M-14: before, both carried every month as MONTHLY did).
   */
  computeRollover(
    periodCategory: BudgetPeriodCategory,
    actualAmount: number,
    periodStart: string,
  ): number {
    const budgetCategory = periodCategory.budgetCategory;
    if (!budgetCategory || budgetCategory.rolloverType === RolloverType.NONE) {
      return 0;
    }
    if (rolloverExpiresAtCloseOf(budgetCategory.rolloverType, periodStart)) {
      return 0;
    }

    const remaining = Number(periodCategory.effectiveBudget) - actualAmount;
    // Income lines retain their existing carry rule when receipts exceed the target.
    const carry = budgetCategory.isIncome ? Math.max(0, remaining) : remaining;
    return roundMoney(
      budgetCategory.rolloverCap == null
        ? carry
        : Math.min(carry, Number(budgetCategory.rolloverCap)),
    );
  }

  /**
   * Freezes one `budget_period_buckets` row per bucket the budget has now
   * (design 6.3) from the close's own line actuals, and returns each bucket's
   * nonzero `carryOut` for the next period's creation (INV-BUDGET-003).
   *
   * Runs inside the close's transaction, under its `FOR UPDATE` lock on the
   * period row. The rows are read, then each is updated by id or inserted:
   * not `ON CONFLICT (budget_period_id, bucket_id)`, because a deleted
   * bucket's rows carry a NULL `bucket_id` and NULLs are distinct in that key.
   * The read-then-write is safe because every writer of an OPEN period's
   * bucket rows is either this close, serialised by that lock (a second close
   * waits on it and then finds no OPEN period), or the creation of the period,
   * which committed before the period could be locked here. A row whose
   * bucket was deleted (`bucket_id` NULL) is left as it is. A budget without
   * buckets reads and writes nothing.
   */
  private async freezePeriodBuckets(
    manager: EntityManager,
    budget: Budget,
    periodId: string,
    periodStart: string,
    actuals: PeriodActuals,
  ): Promise<Map<string, number>> {
    const carry = new Map<string, number>();
    if ((budget.buckets ?? []).length === 0) return carry;

    // The buckets as they are now, read inside the close's transaction with
    // FOR SHARE: `budget` was read before it, so a bucket deleted in between
    // would otherwise be inserted here against a vanished key and fail the whole
    // close; the lock keeps a delete from landing before the writes below.
    const buckets = await manager.getRepository(BudgetBucket).find({
      where: { budgetId: budget.id },
      order: { sortOrder: "ASC", name: "ASC" },
      lock: { mode: "pessimistic_read" },
    });
    if (buckets.length === 0) return carry;

    // A writer's read of the places (FOR KEY SHARE): the amounts below are
    // stored at them.
    const places = await loadCurrencyPlaces(manager, [budget.currencyCode]);
    const decimals = moneyDecimalsForCode(places, budget.currencyCode);

    const repo = manager.getRepository(BudgetPeriodBucket);
    const existing = await repo.find({ where: { budgetPeriodId: periodId } });
    const rowByBucket = new Map<string, BudgetPeriodBucket>();
    const carriedIn = new Map<string, number>();
    for (const row of existing) {
      if (row.bucketId === null) continue;
      rowByBucket.set(row.bucketId, row);
      carriedIn.set(row.bucketId, Number(row.carryIn));
    }

    // The rows the live summary would report for this period, built from the
    // figures this close is freezing: `spent` is each line's frozen actual,
    // `budgeted` the summary's (a percentage of the period's income for an
    // expense line of an income-linked budget), and the actual income the
    // summary's: its income lines plus what `transfersInAsIncome` adds.
    const rows = (budget.categories ?? []).map((bc) => ({
      budgetCategoryId: bc.id,
      isIncome: bc.isIncome,
      budgeted: resolveBudgetLineBudgeted(
        bc,
        budget,
        actuals.linkedIncome,
        periodStart,
      ),
      spent: actuals.lines.get(bc.id) ?? 0,
      // The live card folds the same aggregates (INV-BUDGET-001,
      // INV-REPORT-005), so the frozen spent is the one it showed.
      spentAggregate: actuals.lineAggregates.get(bc.id),
    }));
    const actualIncome = budget.incomeLinked
      ? sumMoney(
          [
            ...rows.filter((r) => r.isIncome).map((r) => r.spent),
            actuals.outsideTransferIncome,
          ],
          decimals,
        )
      : null;

    const figures = computeBudgetBucketFigures(
      buildBudgetBucketFiguresInput({
        budget: { ...budget, buckets },
        rows,
        actualIncome,
        carriedIn,
        decimals,
      }),
    );
    const figureByBucket = new Map(figures.buckets.map((f) => [f.bucketId, f]));

    for (const bucket of buckets) {
      const figure = figureByBucket.get(bucket.id);
      if (!figure) continue;
      const frozen = {
        bucketName: bucket.name,
        targetType: bucket.targetType,
        targetValue: bucket.targetValue,
        incomeBasis: figures.income,
        allocatedAmount: figure.allocated,
        actualAmount: figure.spent,
        carryOut: figure.carryOut,
      };
      const row = rowByBucket.get(bucket.id);
      if (row) {
        // The columns this path owns; carry_in stays what the creation wrote
        // (CONC-008: an update of named columns, not a save of the snapshot).
        // `bucketId` in the criteria leaves the row alone if its bucket was
        // deleted since the read.
        await repo.update({ id: row.id, bucketId: bucket.id }, frozen);
      } else {
        // A bucket created mid-period: it received no carry.
        await repo.insert({
          budgetPeriodId: periodId,
          bucketId: bucket.id,
          carryIn: 0,
          ...frozen,
        });
      }
      if (figure.carryOut !== 0) carry.set(bucket.id, figure.carryOut);
    }

    return carry;
  }

  private async createNextPeriod(
    budget: Budget,
    closedPeriod: BudgetPeriod,
    manager?: EntityManager,
    bucketCarry?: ReadonlyMap<string, number>,
  ): Promise<BudgetPeriod> {
    const rolloverMap = new Map<string, number>();

    if (closedPeriod.periodCategories) {
      for (const pc of closedPeriod.periodCategories) {
        const carry = Number(pc.rolloverOut);
        if (carry !== 0) rolloverMap.set(pc.budgetCategoryId, carry);
      }
    }

    // The month after the closed one, not the current month: a close before
    // the period ends would otherwise "create" the month it just closed, hit
    // ON CONFLICT, and leave the budget with no OPEN period (audit A26-L38).
    return this.createPeriodForBudget(
      budget,
      rolloverMap,
      manager,
      getFollowingMonthPeriodDates(closedPeriod.periodEnd),
      bucketCarry,
    );
  }

  /**
   * The period's actuals per budget line, through the same query as the live
   * budget page (`queryCategorySpending`): converted into the budget's
   * currency, without the accounts the budget excludes, and read on the
   * close's own transaction so the frozen figures are the ones it locked.
   *
   * A line with a row that had no rate freezes its converted part; the
   * `actual_amount` column has no "unknown" (residual of A26-H12).
   *
   * `linkedIncome` is `resolveBudgetIncome` over the same read, the income an
   * income-linked budget's percentage lines are budgeted against.
   */
  private async computePeriodActuals(
    manager: EntityManager,
    userId: string,
    budget: Budget,
    periodStart: string,
    periodEnd: string,
  ): Promise<PeriodActuals> {
    const budgetCategories = budget.categories || [];
    const spending = await queryCategorySpending(
      manager.getRepository(Transaction),
      manager.getRepository(TransactionSplit),
      userId,
      budgetCategories,
      periodStart,
      periodEnd,
      budget.id,
    );

    const lines = new Map<string, number>();
    const lineAggregates = new Map<string, FxAggregate>();
    for (const bc of budgetCategories) {
      if ((bc.isTransfer && bc.transferAccountId) || lineSpendingKey(bc)) {
        lines.set(
          bc.id,
          resolveCategorySpent(
            bc,
            spending.spendingMap,
            spending.transferSpendingMap,
            spending.transferIncomeMap,
          ),
        );
        lineAggregates.set(bc.id, resolveCategorySpentAggregate(bc, spending));
      }
    }
    return {
      lines,
      lineAggregates,
      outsideTransferIncome: resolveOutsideTransferIncome(spending),
      outsideTransferIncomeAggregate:
        resolveOutsideTransferIncomeAggregate(spending),
      linkedIncome: resolveBudgetIncome(budgetCategories, spending),
    };
  }
}

/** The period with its Actual Income beside the stored figures. */
function withCategoryIncome(period: BudgetPeriod): BudgetPeriod {
  return { ...period, categoryIncome: periodCategoryIncome(period) };
}

/**
 * `lines` with each one's month amount for `periodStart` as stored now, read
 * on `m`: the opening of a period plans each line from what is committed when
 * the period is written, never from an earlier read of the budget.
 */
async function withCurrentMonthAmounts(
  m: EntityManager,
  lines: BudgetCategory[],
  periodStart: string,
): Promise<BudgetCategory[]> {
  if (lines.length === 0) return lines;
  const stored = await m.getRepository(BudgetCategoryMonth).find({
    where: {
      budgetCategoryId: In(lines.map((line) => line.id)),
      month: periodStart,
    },
  });
  return lines.map((line) =>
    Object.assign(Object.create(Object.getPrototypeOf(line)), line, {
      monthAmounts: stored.filter((row) => row.budgetCategoryId === line.id),
    }),
  );
}
