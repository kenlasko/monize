import type { ScheduleAmountEstimateStatus } from "../../scheduled-transactions/scheduled-amount-estimate.service";
import {
  CategoryType,
  isIncomeCategory,
} from "../../categories/category-type.util";
import { Injectable, Inject, Logger, forwardRef } from "@nestjs/common";
import { describeFrequencyForModel } from "../../common/custom-recurrence-describe";
import { DataSource } from "typeorm";
import { withScopedDb } from "../../common/db/scoped-db";
import { userTodayYMD } from "../../common/users-by-timezone.util";
import {
  investmentLinkedTransactionExclusion,
  reportableTransactionAmountSql,
} from "../../common/investment-filter.util";
import { Transaction } from "../../transactions/entities/transaction.entity";
import { ScheduledTransaction } from "../../scheduled-transactions/entities/scheduled-transaction.entity";
import {
  ScheduledOccurrenceService,
  nonTransferAmount,
} from "../../scheduled-transactions/scheduled-occurrence.service";
import { addDaysYMD } from "../../common/date-utils";
import { AccountsService } from "../../accounts/accounts.service";
import { TransactionAnalyticsService } from "../../transactions/transaction-analytics.service";
import { RecurringCharge } from "../../transactions/recurring-charges.util";
import { FxAggregate } from "../../common/fx-aggregate";
import { roundMoney } from "../../common/round.util";
import {
  buildRateIndex,
  conversionAtDate,
  convertAtDate,
  RateIndex,
} from "../../common/time-series/rate-index.util";
import {
  conversionOfRateBasis,
  convertRateBasis,
  toOwnRate,
} from "../../built-in-reports/report-currency.service";
import {
  partRateBasis,
  RatePartRow,
  splitByRateBasis,
} from "../../built-in-reports/rate-basis-parts";

export interface MonthlyHistoryEntry {
  month: string;
  totalIncome: number;
  totalExpenses: number;
  netCashFlow: number;
  categoryBreakdown: Array<{
    categoryName: string;
    /** The category's own type; `isIncome` is the side it was listed on. */
    categoryType: CategoryType;
    total: number;
    isIncome: boolean;
  }>;
}

export interface AccountBalanceSummary {
  /**
   * Every balance converted into the reporting currency, or `null` when any
   * account's currency has no rate; `knownBalanceSubtotal` is then the part
   * that converted and `missingRatePairs` names what is missing.
   */
  totalBalance: number | null;
  knownBalanceSubtotal: number;
  missingRatePairs: string[];
  accounts: Array<{
    name: string;
    accountType: string;
    balance: number;
    currencyCode: string;
  }>;
}

/**
 * One scheduled schedule as the forecast prompt describes it. `amount` is the
 * effective amount -- what the occurrence would post today -- as a positive
 * magnitude, and `null` when the server could not determine it (issue #1247):
 * the prompt must say "unknown" rather than quote a snapshot taken at an older
 * exchange rate.
 */
export interface ScheduledTransactionSummary {
  name: string;
  amount: number | null;
  amountComplete: boolean;
  /**
   * The amount is the schedule's estimate from payment history (issue #2096),
   * so the prompt labels it, and an unknown one is not a missing rate.
   */
  amountEstimated: boolean;
  /** Why an estimated amount is what it is, or unknown; null when not estimated. */
  estimateStatus: ScheduleAmountEstimateStatus | null;
  frequency: string;
  nextDueDate: string;
  categoryName: string | null;
  /**
   * `null` when the occurrence's direction cannot be derived: an unpriceable
   * mixed-sign split can post on either side of zero, so the prompt must say so
   * rather than let the model treat a guess as a classification.
   */
  isIncome: boolean | null;
  isTransfer: boolean;
}

export interface IncomePatterns {
  monthlyIncome: Array<{
    month: string;
    total: number;
    sourceCount: number;
  }>;
  averageMonthlyIncome: number;
  incomeVariability: number;
}

export interface ForecastAggregates {
  currency: string;
  monthlyHistory: MonthlyHistoryEntry[];
  accountBalances: AccountBalanceSummary;
  scheduledTransactions: ScheduledTransactionSummary[];
  incomePatterns: IncomePatterns;
  recurringCharges: RecurringCharge[];
  today: string;
  /**
   * False when a currency had no rate: the history and income figures then
   * leave that part out. Read as `=== false`; the pairs are named beside it.
   */
  fxComplete: boolean;
  missingRatePairs: string[];
}

export { RecurringCharge };

/**
 * The forecast trains on one row per payment and joins no splits, so a split
 * parent's own amount -- the sum of every line, an embedded investment line
 * included -- is not what the household spent. A -60 grocery split beside a -500
 * embedded BUY taught the baseline 560 of monthly spending (re-audit).
 */
const REPORTABLE_TX_AMOUNT = reportableTransactionAmountSql(
  "t",
  "forecast_split",
  { excludeAssetValueChanges: true },
);

/**
 * What a forecast read splits a foreign row by ({@link splitByRateBasis}): its
 * day and the rate it settled at, so each part converts as the reports convert
 * it -- at its own rate where that reaches the reporting currency (INV-FX-002),
 * else at the market rate on its own date (INV-FX-001), never at its month's
 * last day (issue #2146).
 */
const FORECAST_RATE_BASIS = {
  currency: "t.currencyCode",
  date: "t.transactionDate",
  originalCurrency: "t.originalCurrencyCode",
  exchangeRate: "t.exchangeRate",
};

/**
 * How far ahead the forecast summary looks for each schedule's next occurrence.
 *
 * Not a product window: the summary describes every active schedule, and each
 * contributes exactly one occurrence. Ten years is long enough that only a
 * schedule which has genuinely run out of occurrences yields none.
 *
 * It is emphatically NOT what bounds the walk -- 3,650 daily steps is past
 * `OCCURRENCE_WALK_GUARD`, so for a while the runaway backstop was quietly doing
 * the bounding here. The expander stops as soon as no unwalked slot can change
 * the answer, which for `maxOccurrences: 1` is one step past the first
 * occurrence.
 */
const FORECAST_OCCURRENCE_HORIZON_DAYS = 3650;

@Injectable()
export class ForecastAggregatorService {
  private readonly logger = new Logger(ForecastAggregatorService.name);

  constructor(
    private readonly dataSource: DataSource,
    @Inject(forwardRef(() => AccountsService))
    private readonly accountsService: AccountsService,
    private readonly transactionAnalytics: TransactionAnalyticsService,
    // The date and the amount a forecast prompt quotes are the occurrence's own,
    // from the one server-side occurrence contract (issue #1247).
    @Inject(forwardRef(() => ScheduledOccurrenceService))
    private readonly occurrences: ScheduledOccurrenceService,
  ) {}

  async computeAggregates(
    userId: string,
    currency: string,
  ): Promise<ForecastAggregates> {
    const today = await withScopedDb(this.dataSource, (manager) =>
      userTodayYMD(manager, userId),
    );
    // First day of the month twelve months before the user's month.
    const twelveMonthsAgo = `${Number(today.slice(0, 4)) - 1}-${today.slice(5, 7)}-01`;

    const [
      history,
      accountBalances,
      scheduledTransactions,
      income,
      recurringCharges,
    ] = await Promise.all([
      this.getMonthlyHistory(userId, twelveMonthsAgo, today, currency),
      this.getAccountBalances(userId, currency, today),
      this.getActiveScheduledTransactions(userId, today),
      this.getIncomePatterns(userId, twelveMonthsAgo, today, currency),
      this.transactionAnalytics.getRecurringCharges(
        userId,
        twelveMonthsAgo,
        today,
        // In the forecast's currency, beside every other figure (issue #2155).
        {
          uncategorizedLabel: "Uncategorized",
          reportingCurrency: currency,
          excludeAssetValueChanges: true,
        },
      ),
    ]);

    const missingRatePairs = [
      ...new Set([
        ...history.missingPairs,
        ...income.missingPairs,
        ...accountBalances.missingRatePairs,
      ]),
    ].sort();

    return {
      currency,
      monthlyHistory: history.entries,
      accountBalances,
      scheduledTransactions,
      incomePatterns: income.patterns,
      recurringCharges,
      today,
      fxComplete: missingRatePairs.length === 0,
      missingRatePairs,
    };
  }

  /** Rates for every foreign currency in `currencies`, loaded in one read. */
  private async loadRateIndex(
    currencies: Iterable<string>,
    currency: string,
    startDate: string,
    endDate: string,
    today?: string,
  ): Promise<RateIndex> {
    const foreign = new Set([...currencies].filter((c) => c !== currency));
    if (foreign.size === 0) return new Map();
    return withScopedDb(this.dataSource, (manager) =>
      buildRateIndex(
        (sql, params) => manager.query(sql, params),
        foreign,
        currency,
        startDate,
        endDate,
        undefined,
        today,
      ),
    );
  }

  /** Add `amount` to `agg` in `currency`; a missing rate is recorded, never 1. */
  private addConverted(
    agg: FxAggregate,
    amount: number,
    from: string,
    currency: string,
    date: string,
    rateIndex: RateIndex,
  ): void {
    if (from === currency || amount === 0) {
      agg.addConverted(amount);
      return;
    }
    agg.add(
      conversionAtDate(amount, from, currency, date, rateIndex),
      from,
      currency,
    );
  }

  /**
   * The currencies of the {@link splitByRateBasis} parts the market rate
   * converts: not a part in `currency`, nor one that settled into it at its own
   * rate, which needs no history.
   */
  private marketRateCurrencies(
    rows: readonly RatePartRow[],
    currency: string,
  ): Set<string> {
    const foreign = new Set<string>();
    for (const row of rows) {
      const from: string = row.currencyCode ?? currency;
      if (from === currency) continue;
      const basis = partRateBasis(row, from, row.fx_day, currency);
      if (toOwnRate(basis.own_rate) === null) foreign.add(from);
    }
    return foreign;
  }

  /**
   * Add `amount` of one {@link splitByRateBasis} part to `agg` in `currency`,
   * at the part's own rate or the market rate on its day, the reports' rule
   * (`convertRateBasis`); a missing rate is recorded, never 1.
   */
  private addPart(
    agg: FxAggregate,
    amount: number,
    row: RatePartRow,
    currency: string,
    rateIndex: RateIndex,
  ): void {
    const from: string = row.currencyCode ?? currency;
    if (from === currency || amount === 0) {
      agg.addConverted(amount);
      return;
    }
    agg.add(
      conversionOfRateBasis(
        amount,
        partRateBasis(row, from, row.fx_day, currency),
        currency,
        rateIndex,
        this.logger,
      ),
      from,
      currency,
    );
  }

  private async getMonthlyHistory(
    userId: string,
    startDate: string,
    endDate: string,
    currency: string,
  ): Promise<{ entries: MonthlyHistoryEntry[]; missingPairs: string[] }> {
    const rows = await withScopedDb(this.dataSource, (manager) => {
      const qb = manager
        .getRepository(Transaction)
        .createQueryBuilder("t")
        .leftJoin("t.category", "cat")
        .select("TO_CHAR(t.transactionDate, 'YYYY-MM')", "month")
        .addSelect("cat.id", "categoryId")
        .addSelect("COALESCE(cat.name, 'Uncategorized')", "categoryName")
        .addSelect("cat.categoryType", "categoryType")
        .addSelect("(cat.id IS NULL)", "uncategorized")
        .addSelect("t.currencyCode", "currencyCode")
        .addSelect(
          `SUM(CASE WHEN ${REPORTABLE_TX_AMOUNT} > 0 THEN ${REPORTABLE_TX_AMOUNT} ELSE 0 END)`,
          "income",
        )
        .addSelect(
          `SUM(CASE WHEN ${REPORTABLE_TX_AMOUNT} < 0 THEN ABS(${REPORTABLE_TX_AMOUNT}) ELSE 0 END)`,
          "expenses",
        )
        .where("t.userId = :userId", { userId })
        .andWhere("t.transactionDate >= :startDate", { startDate })
        .andWhere("t.transactionDate <= :endDate", { endDate })
        .andWhere("t.status != 'VOID'")
        .andWhere("t.isTransfer = false")
        .andWhere("t.parentTransactionId IS NULL")
        // Exclude investment-linked cash transactions so BUY/SELL/DIVIDEND
        // side-effects don't skew the historical income/expense baseline
        // used to train the forecast.
        .andWhere(investmentLinkedTransactionExclusion("t"))
        .andWhere(`${REPORTABLE_TX_AMOUNT} IS NOT NULL`)
        .groupBy("TO_CHAR(t.transactionDate, 'YYYY-MM')")
        .addGroupBy("cat.id")
        .addGroupBy("cat.name")
        .addGroupBy("cat.categoryType")
        .addGroupBy("t.currencyCode")
        .orderBy("month", "ASC");
      splitByRateBasis(qb, FORECAST_RATE_BASIS, currency);
      return qb.getRawMany();
    });

    const rateIndex = await this.loadRateIndex(
      this.marketRateCurrencies(rows, currency),
      currency,
      startDate,
      endDate,
      endDate,
    );

    // One signed figure per (month, category), each part converted at its own
    // rate or the rate for its day: a refund nets against the spending it
    // reverses instead of counting as income. An uncategorized row has no side
    // to net within, so its credits and debits stay on their own sides.
    const monthMap = new Map<
      string,
      {
        income: FxAggregate;
        expenses: FxAggregate;
        categories: Map<
          string,
          { categoryName: string; categoryType: CategoryType; net: FxAggregate }
        >;
      }
    >();
    const missing = new Set<string>();

    for (const row of rows) {
      const entry = monthMap.get(row.month) ?? {
        income: new FxAggregate(),
        expenses: new FxAggregate(),
        categories: new Map(),
      };
      monthMap.set(row.month, entry);
      const income = Number(row.income) || 0;
      const expenses = Number(row.expenses) || 0;
      // An uncategorized row has no category and so no type; it is neither
      // an income nor a Transfer category (`COALESCE` was an expense).
      const categoryType: CategoryType = row.categoryType ?? "expense";
      const uncategorized =
        row.uncategorized === true || row.uncategorized === "true";

      // The query groups by cat.id, so the id is the key (NULL is its own
      // bucket): two categories sharing a name, or a real one named
      // "Uncategorized", must not merge.
      const key: string = row.categoryId ?? "uncategorized";
      const cat = entry.categories.get(key) ?? {
        categoryName: row.categoryName,
        categoryType,
        net: new FxAggregate(),
      };
      entry.categories.set(key, cat);
      if (uncategorized) {
        this.addPart(entry.income, income, row, currency, rateIndex);
        this.addPart(cat.net, -expenses, row, currency, rateIndex);
      } else {
        this.addPart(cat.net, income - expenses, row, currency, rateIndex);
      }
    }

    const entries = Array.from(monthMap.entries()).map(([month, data]) => {
      const breakdown: MonthlyHistoryEntry["categoryBreakdown"] = [];
      for (const cat of data.categories.values()) {
        for (const pair of cat.net.missingPairs) missing.add(pair);
        // A category folds into its month as an aggregate and is listed when
        // the sign of its net before rounding says it moved money its way
        // (docs/specs/report-rounding-and-aggregation.md rules 2 and 5).
        const net = cat.net.knownSubtotal;
        const incomeSide = isIncomeCategory(cat);
        if (incomeSide) data.income.merge(cat.net);
        else data.expenses.mergeNegated(cat.net);
        // `0 - net`, not `-net`: a net that reads 0 is listed as 0, never -0.
        const total = incomeSide ? net : 0 - net;
        if (incomeSide ? cat.net.sign > 0 : cat.net.sign < 0) {
          breakdown.push({
            categoryName: cat.categoryName,
            categoryType: cat.categoryType,
            total,
            isIncome: incomeSide,
          });
        }
      }
      for (const pair of data.income.missingPairs) missing.add(pair);
      for (const pair of data.expenses.missingPairs) missing.add(pair);
      return {
        month,
        totalIncome: data.income.knownSubtotal,
        totalExpenses: data.expenses.knownSubtotal,
        netCashFlow: FxAggregate.difference(data.income, data.expenses)
          .knownSubtotal,
        categoryBreakdown: breakdown.sort((a, b) => b.total - a.total),
      };
    });

    return { entries, missingPairs: [...missing].sort() };
  }

  private async getAccountBalances(
    userId: string,
    currency: string,
    today: string,
  ): Promise<AccountBalanceSummary> {
    const accounts = await this.accountsService.findAll(userId, false);

    const accountList = accounts.map((a) => ({
      name: a.name,
      accountType: a.accountType,
      balance: Number(a.currentBalance),
      currencyCode: a.currencyCode,
    }));

    // Balances are summed in the reporting currency at today's rate, never as
    // raw numbers of different currencies.
    const rateIndex = await this.loadRateIndex(
      accountList.map((a) => a.currencyCode),
      currency,
      today,
      today,
      today,
    );
    const total = new FxAggregate();
    for (const a of accountList) {
      this.addConverted(
        total,
        a.balance,
        a.currencyCode,
        currency,
        today,
        rateIndex,
      );
    }

    return {
      totalBalance: total.total,
      knownBalanceSubtotal: total.knownSubtotal,
      missingRatePairs: total.missingPairs,
      accounts: accountList,
    };
  }

  private async getActiveScheduledTransactions(
    userId: string,
    today: string,
  ): Promise<ScheduledTransactionSummary[]> {
    const scheduled = await withScopedDb(this.dataSource, (manager) =>
      manager.getRepository(ScheduledTransaction).find({
        where: { userId, isActive: true },
        // `splits` decides whether the cash total re-prices at the current FX
        // rate, which the effective-amount resolver needs (issue #1247).
        relations: ["category", "splits"],
        order: { nextDueDate: "ASC" },
      }),
    );
    // The NEXT occurrence of each schedule, with the date and amount it will
    // actually post -- an occurrence the user re-priced or moved is what the
    // model should be forecasting from, not the template it came from.
    // The horizon is wide rather than a product window: every active schedule
    // belongs in this summary, and asking for one occurrence costs one step past
    // it (see FORECAST_OCCURRENCE_HORIZON_DAYS).
    const occurrences = await this.occurrences.expand(userId, scheduled, {
      through: addDaysYMD(today, FORECAST_OCCURRENCE_HORIZON_DAYS),
      maxOccurrences: 1,
    });

    return occurrences.flatMap((occurrence) => {
      const st = occurrence.schedule;
      // Both halves come from the occurrence. The category is an independent
      // semantic and still wins where it is set; the sign is the occurrence's
      // (`directionAmount`), because a mixed-sign split parent's effective
      // amount can land on the other side of zero from its stored snapshot --
      // "an FX rate is positive, so it cannot flip a sign" holds for one scalar
      // times one rate, not for a parent whose investment line alone re-prices.
      // The category is an independent semantic and still wins where it is set.
      // Otherwise the occurrence's own direction decides -- and `null` there is
      // "not derivable", which travels to the prompt rather than collapsing to
      // "expense".
      // A transfer's category never makes it income: a transfer takes a
      // category of any type (INV-CATEGORY-001) and is a named flow, never
      // income or spending (INV-REPORT-003), so only its direction is read.
      // A split's transfer lines are internal, not income or spending: the
      // amount and the direction are the non-transfer part's.
      const spending =
        occurrence.transferLines.length > 0
          ? nonTransferAmount(occurrence)
          : null;
      // A split made only of transfer lines is listed as a transfer, like a
      // plain scheduled one: it is no income or spending.
      const transfersOnly = spending === 0;
      const isIncome =
        !st.isTransfer &&
        !transfersOnly &&
        st.category &&
        isIncomeCategory(st.category)
          ? true
          : spending !== null && !transfersOnly
            ? spending > 0
            : occurrence.directionAmount === null
              ? null
              : occurrence.directionAmount > 0;

      return [
        {
          name: st.name,
          amount:
            occurrence.amount === null || occurrence.transferLinesUnknown
              ? null
              : Math.abs(
                  transfersOnly
                    ? occurrence.amount
                    : (spending ?? occurrence.amount),
                ),
          amountComplete:
            occurrence.amount !== null && !occurrence.transferLinesUnknown,
          amountEstimated: occurrence.estimated,
          estimateStatus: occurrence.estimateStatus,
          // A Custom schedule is spelled out ("custom: every week on Mon,
          // Wed"): the bare word says nothing about how often it falls due.
          frequency: describeFrequencyForModel(
            st.frequency,
            st.customRecurrence,
          ),
          nextDueDate: occurrence.dueDate,
          categoryName: st.category?.name || null,
          isIncome,
          isTransfer: st.isTransfer || transfersOnly,
        },
      ];
    });
  }

  private async getIncomePatterns(
    userId: string,
    startDate: string,
    endDate: string,
    currency: string,
  ): Promise<{ patterns: IncomePatterns; missingPairs: string[] }> {
    const rows = await withScopedDb(this.dataSource, (manager) => {
      const qb = manager
        .getRepository(Transaction)
        .createQueryBuilder("t")
        .select("TO_CHAR(t.transactionDate, 'YYYY-MM')", "month")
        .addSelect("t.currencyCode", "currencyCode")
        .addSelect(`SUM(${REPORTABLE_TX_AMOUNT})`, "total")
        // The names, not a COUNT(DISTINCT): a foreign row splits by its day
        // and rate, and a payee paid on two days is still one source.
        .addSelect(
          "ARRAY_REMOVE(ARRAY_AGG(DISTINCT t.payeeName), NULL)",
          "payees",
        )
        .where("t.userId = :userId", { userId })
        .andWhere("t.transactionDate >= :startDate", { startDate })
        .andWhere("t.transactionDate <= :endDate", { endDate })
        .andWhere(`${REPORTABLE_TX_AMOUNT} > 0`)
        .andWhere("t.status != 'VOID'")
        .andWhere("t.isTransfer = false")
        .andWhere("t.parentTransactionId IS NULL")
        // Exclude investment-linked cash credits (SELL / DIVIDEND) so
        // they don't inflate the income baseline.
        .andWhere(investmentLinkedTransactionExclusion("t"))
        .groupBy("TO_CHAR(t.transactionDate, 'YYYY-MM')")
        .addGroupBy("t.currencyCode")
        .orderBy("month", "ASC");
      splitByRateBasis(qb, FORECAST_RATE_BASIS, currency);
      return qb.getRawMany();
    });

    const rateIndex = await this.loadRateIndex(
      this.marketRateCurrencies(rows, currency),
      currency,
      startDate,
      endDate,
      endDate,
    );
    // One converted figure per month; a payee paid in two currencies counts
    // once per currency, and once however many days or rates its rows span.
    const byMonth = new Map<
      string,
      { total: FxAggregate; sources: Set<string> }
    >();
    for (const r of rows) {
      const m = byMonth.get(r.month) ?? {
        total: new FxAggregate(),
        sources: new Set<string>(),
      };
      byMonth.set(r.month, m);
      this.addPart(m.total, Number(r.total) || 0, r, currency, rateIndex);
      const from: string = r.currencyCode ?? currency;
      for (const payee of (r.payees as string[] | null) ?? []) {
        m.sources.add(`${from}\u0000${payee}`);
      }
    }
    const missing = new Set<string>();
    const monthlyIncome = [...byMonth.entries()].map(([month, m]) => {
      for (const pair of m.total.missingPairs) missing.add(pair);
      return {
        month,
        total: m.total.knownSubtotal,
        sourceCount: m.sources.size,
      };
    });

    const totals = monthlyIncome.map((m) => m.total);
    // A mean over the months' folded sum, divided before anything is rounded
    // and rounded once for the reader; the variability ratio divides by the
    // unrounded mean (docs/specs/report-rounding-and-aggregation.md rule 8).
    const income = new FxAggregate();
    for (const m of byMonth.values()) income.merge(m.total);
    const mean =
      totals.length > 0 ? income.unroundedSubtotal / totals.length : 0;

    let incomeVariability = 0;
    if (totals.length > 1 && mean > 0) {
      const variance =
        totals.reduce((sum, t) => sum + Math.pow(t - mean, 2), 0) /
        totals.length;
      incomeVariability = Math.sqrt(variance) / mean;
    }

    return {
      patterns: {
        monthlyIncome,
        averageMonthlyIncome: roundMoney(mean),
        incomeVariability,
      },
      missingPairs: [...missing].sort(),
    };
  }
}
