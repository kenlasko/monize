import {
  investmentLinkedSplitExclusion,
  investmentLinkedTransactionExclusion,
} from "../../common/investment-filter.util";
import {
  investmentCategoryPostingsSql,
  postingFilterSql,
} from "../../common/investment-category-postings";
import { assetValueChangeExclusionSql } from "../../common/asset-value-change-filter.util";
import { Injectable, Logger } from "@nestjs/common";
import type { CategoryType } from "../../categories/category-type.util";
import { DataSource } from "typeorm";
import { withScopedDb } from "../../common/db/scoped-db";
import { userTodayYMD } from "../../common/users-by-timezone.util";
import { Transaction } from "../../transactions/entities/transaction.entity";
import { TransactionAnalyticsService } from "../../transactions/transaction-analytics.service";
import { RecurringCharge } from "../../transactions/recurring-charges.util";
import { Category } from "../../categories/entities/category.entity";
import { FxAggregate } from "../../common/fx-aggregate";
import { roundMoney } from "../../common/round.util";
import { includesSpendingCategory } from "../../built-in-reports/spending-reports.service";
import { buildRateIndex } from "../../common/time-series/rate-index.util";
import {
  conversionOfRateBasis,
  convertRateBasis,
  toOwnRate,
} from "../../built-in-reports/report-currency.service";
import {
  partRateBasis,
  splitByRateBasis,
} from "../../built-in-reports/rate-basis-parts";

export interface CategorySpending {
  categoryName: string;
  categoryId: string | null;
  currentMonthTotal: number;
  previousMonthTotal: number;
  averageMonthlyTotal: number;
  monthCount: number;
  transactionCount: number;
}

export interface MonthlySpending {
  month: string;
  total: number;
  categoryBreakdown: Array<{
    categoryName: string;
    total: number;
  }>;
}

export { RecurringCharge };

export interface SpendingAggregates {
  categorySpending: CategorySpending[];
  monthlySpending: MonthlySpending[];
  recurringCharges: RecurringCharge[];
  totalSpendingCurrentMonth: number;
  totalSpendingPreviousMonth: number;
  averageMonthlySpending: number;
  daysElapsedInMonth: number;
  daysInMonth: number;
  currency: string;
  /**
   * False when a currency had no rate into `currency`: that spending is left
   * out of every figure. Read as `=== false`; the pairs are named beside it.
   */
  fxComplete: boolean;
  missingRatePairs: string[];
}

/** One (month, category, currency) net-spending row, as the query returns it. */
interface SpendingRow {
  month: string;
  categoryId: string;
  categoryName: string;
  categoryType: CategoryType;
  currencyCode: string;
  net: string;
  txnCount: string;
  /** A foreign part's day and own rate (`splitByRateBasis`); null otherwise. */
  fx_day: string | null;
  fx_original_currency: string | null;
  fx_exchange_rate: string | null;
}

/** First day of the month `delta` months from `ymd`'s month; pure string arithmetic. */
function firstOfMonthShifted(ymd: string, delta: number): string {
  const total = Number(ymd.slice(0, 4)) * 12 + (Number(ymd.slice(5, 7)) - 1);
  const shifted = total + delta;
  const year = Math.floor(shifted / 12);
  const month = (shifted % 12) + 1;
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-01`;
}

/** Days in the month of a `YYYY-MM-DD` string (UTC arithmetic on a zoneless date). */
function daysInMonthOf(ymd: string): number {
  return new Date(
    Date.UTC(Number(ymd.slice(0, 4)), Number(ymd.slice(5, 7)), 0),
  ).getUTCDate();
}

@Injectable()
export class InsightsAggregatorService {
  private readonly logger = new Logger(InsightsAggregatorService.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly transactionAnalytics: TransactionAnalyticsService,
  ) {}

  async computeAggregates(
    userId: string,
    currency: string,
  ): Promise<SpendingAggregates> {
    // The user's financial today (A26-L29), never a local-midnight Date read
    // back in UTC: the month a person is in follows their own zone.
    // A cron has no request zone, so it uses the stored one; a request's zone wins.
    const today = await withScopedDb(this.dataSource, (manager) =>
      userTodayYMD(manager, userId),
    );
    const currentMonthStart = `${today.slice(0, 7)}-01`;
    const sixMonthsAgo = firstOfMonthShifted(currentMonthStart, -6);
    const previousMonthStart = firstOfMonthShifted(currentMonthStart, -1);

    const [spending, recurringCharges] = await Promise.all([
      this.getSpending(
        userId,
        sixMonthsAgo,
        today,
        currency,
        currentMonthStart.substring(0, 7),
        previousMonthStart.substring(0, 7),
      ),
      // In the insights' currency, beside every other figure (issue #2155).
      this.transactionAnalytics.getRecurringCharges(
        userId,
        sixMonthsAgo,
        today,
        { reportingCurrency: currency, excludeAssetValueChanges: true },
      ),
    ]);
    const { categorySpending, monthlySpending, monthTotals, missingRatePairs } =
      spending;

    const currentMonth = monthlySpending.find(
      (m) => m.month === currentMonthStart.substring(0, 7),
    );
    const previousMonthKey = previousMonthStart.substring(0, 7);
    const previousMonth = monthlySpending.find(
      (m) => m.month === previousMonthKey,
    );

    const totalSpendingCurrentMonth = currentMonth?.total ?? 0;
    const totalSpendingPreviousMonth = previousMonth?.total ?? 0;

    // A mean over the completed months' folded sum, divided and then rounded
    // once (docs/specs/report-rounding-and-aggregation.md rule 8).
    const completed = [...monthTotals].filter(
      ([month]) => month !== currentMonthStart.substring(0, 7),
    );
    const completedSum = FxAggregate.sum(completed.map(([, total]) => total));
    const averageMonthlySpending =
      completed.length > 0
        ? roundMoney(completedSum.unroundedSubtotal / completed.length)
        : 0;

    const daysElapsedInMonth = Number(today.slice(8, 10));
    const daysInMonth = daysInMonthOf(today);

    return {
      categorySpending,
      monthlySpending,
      recurringCharges,
      totalSpendingCurrentMonth,
      totalSpendingPreviousMonth,
      averageMonthlySpending,
      daysElapsedInMonth,
      daysInMonth,
      currency,
      fxComplete: missingRatePairs.length === 0,
      missingRatePairs,
    };
  }

  /**
   * Spending per category and per month, read once. A split line is spent in
   * its own category, so the category and amount come from the split when the
   * row has one (the parent's `amount` is the sum of its lines). Spending is
   * the debits net of the credits filed against the category, converted into
   * `currency` at each row's own settled rate where it reaches `currency`
   * (INV-FX-002), else at the market rate on the row's own date (INV-FX-001),
   * never at its month's last day (issue #2130); a category that nets to a
   * credit over the window is income, not spending, and is left out.
   */
  private async getSpending(
    userId: string,
    startDate: string,
    endDate: string,
    currency: string,
    currentMonth: string,
    previousMonth: string,
  ): Promise<{
    categorySpending: CategorySpending[];
    monthlySpending: MonthlySpending[];
    /** Each month's total before rounding, for a figure built over months. */
    monthTotals: Map<string, FxAggregate>;
    missingRatePairs: string[];
  }> {
    const rows: SpendingRow[] = await withScopedDb(
      this.dataSource,
      async (manager) => {
        const qb = manager
          .getRepository(Transaction)
          .createQueryBuilder("t")
          .leftJoin("t.splits", "ts")
          .innerJoin(
            Category,
            "cat",
            "cat.id = COALESCE(ts.categoryId, t.categoryId)",
          )
          .select("TO_CHAR(t.transactionDate, 'YYYY-MM')", "month")
          .addSelect("cat.id", "categoryId")
          .addSelect("cat.name", "categoryName")
          .addSelect("cat.categoryType", "categoryType")
          .addSelect("t.currencyCode", "currencyCode")
          .addSelect("SUM(-COALESCE(ts.amount, t.amount))", "net")
          .addSelect("COUNT(DISTINCT t.id)", "txnCount")
          .where("t.userId = :userId", { userId })
          .andWhere("t.transactionDate >= :startDate", { startDate })
          .andWhere("t.transactionDate <= :endDate", { endDate })
          .andWhere("COALESCE(ts.amount, t.amount) <> 0")
          .andWhere("t.status != 'VOID'")
          .andWhere("t.isTransfer = false")
          .andWhere("t.parentTransactionId IS NULL")
          .andWhere("(ts.transferAccountId IS NULL OR ts.id IS NULL)")
          .andWhere(assetValueChangeExclusionSql("t", "ts"))
          // A generated investment cash row and an embedded investment line
          // are no category's spending; the investment row's own categories
          // are the postings read below (docs/specs/investment-charges.md
          // section 9.3, INV-REPORT-001).
          .andWhere(investmentLinkedTransactionExclusion("t"))
          .andWhere(
            `(ts.id IS NULL OR (${investmentLinkedSplitExclusion("ts")}))`,
          )
          .groupBy("TO_CHAR(t.transactionDate, 'YYYY-MM')")
          .addGroupBy("cat.id")
          .addGroupBy("cat.name")
          .addGroupBy("t.currencyCode");
        // A foreign row splits by its day and the rate it settled at, so each
        // part converts as the reports convert it.
        splitByRateBasis(
          qb,
          {
            currency: "t.currencyCode",
            date: "t.transactionDate",
            originalCurrency: "t.originalCurrencyCode",
            exchangeRate: "t.exchangeRate",
          },
          currency,
        );
        const ledger: SpendingRow[] = await qb.getRawMany();
        const foreign = "p.currency_code <> $4";
        const postings: SpendingRow[] = await manager.query(
          `SELECT TO_CHAR(p.transaction_date, 'YYYY-MM') AS month,
                  c.id AS "categoryId", c.name AS "categoryName",
                  c.category_type AS "categoryType",
                  p.currency_code AS "currencyCode",
                  SUM(-p.amount) AS net,
                  COUNT(DISTINCT p.investment_transaction_id) AS "txnCount",
                  CASE WHEN ${foreign} THEN TO_CHAR(p.transaction_date, 'YYYY-MM-DD') END AS fx_day,
                  CASE WHEN ${foreign} THEN p.original_currency_code END AS fx_original_currency,
                  CASE WHEN ${foreign} THEN p.exchange_rate END AS fx_exchange_rate
             FROM ${investmentCategoryPostingsSql()} p
             JOIN categories c ON c.id = p.category_id AND c.user_id = p.user_id
            WHERE ${postingFilterSql("p", { user: "$1", from: "$2", to: "$3" })}
              AND p.amount <> 0
            GROUP BY TO_CHAR(p.transaction_date, 'YYYY-MM'), c.id, c.name,
                     c.category_type, p.currency_code, fx_day,
                     fx_original_currency, fx_exchange_rate`,
          [userId, startDate, endDate, currency],
        );
        return [...ledger, ...postings];
      },
    );

    const basisOf = (r: SpendingRow) =>
      partRateBasis(r, r.currencyCode, r.fx_day, currency);
    // Only a part the market rate converts needs the history.
    const foreign = new Set(
      rows
        .filter(
          (r) =>
            r.currencyCode !== currency &&
            toOwnRate(basisOf(r).own_rate) === null,
        )
        .map((r) => r.currencyCode),
    );
    const rateIndex =
      foreign.size === 0
        ? new Map()
        : await withScopedDb(this.dataSource, (manager) =>
            buildRateIndex(
              (sql, params) => manager.query(sql, params),
              foreign,
              currency,
              startDate,
              endDate,
              undefined,
              // endDate is the user's day (computeAggregates).
              endDate,
            ),
          );

    const categories = new Map<
      string,
      {
        name: string;
        categoryType: CategoryType;
        txnCount: number;
        byMonth: Map<string, FxAggregate>;
      }
    >();
    for (const r of rows) {
      const cat = categories.get(r.categoryId) ?? {
        name: r.categoryName,
        categoryType: r.categoryType,
        txnCount: 0,
        byMonth: new Map<string, FxAggregate>(),
      };
      categories.set(r.categoryId, cat);
      const agg = cat.byMonth.get(r.month) ?? new FxAggregate();
      cat.byMonth.set(r.month, agg);
      cat.txnCount += Number(r.txnCount) || 0;
      const net = Number(r.net) || 0;
      if (r.currencyCode === currency || net === 0) {
        agg.addConverted(net);
      } else {
        agg.add(
          conversionOfRateBasis(net, basisOf(r), currency, rateIndex),
          r.currencyCode,
          currency,
        );
      }
    }

    const missing = new Set<string>();
    const categorySpending: CategorySpending[] = [];
    const months = new Map<
      string,
      {
        total: FxAggregate;
        breakdown: Array<{ categoryName: string; total: number }>;
      }
    >();
    for (const [categoryId, cat] of categories) {
      // The months fold as aggregates and the category is judged on the sign
      // of the whole before rounding; a month's total folds its categories the
      // same way (docs/specs/report-rounding-and-aggregation.md rules 2 and 5).
      const overall = new FxAggregate();
      for (const agg of cat.byMonth.values()) {
        overall.merge(agg);
        for (const pair of agg.missingPairs) missing.add(pair);
      }
      if (!includesSpendingCategory(overall.sign, cat.categoryType)) continue;

      const monthCount = cat.byMonth.size;
      categorySpending.push({
        categoryName: cat.name,
        categoryId,
        currentMonthTotal: cat.byMonth.get(currentMonth)?.knownSubtotal ?? 0,
        previousMonthTotal: cat.byMonth.get(previousMonth)?.knownSubtotal ?? 0,
        averageMonthlyTotal:
          monthCount > 0
            ? roundMoney(overall.unroundedSubtotal / monthCount)
            : 0,
        monthCount,
        transactionCount: cat.txnCount,
      });
      for (const [month, agg] of cat.byMonth) {
        const entry = months.get(month) ?? {
          total: new FxAggregate(),
          breakdown: [],
        };
        months.set(month, entry);
        entry.total.merge(agg);
        entry.breakdown.push({
          categoryName: cat.name,
          total: agg.knownSubtotal,
        });
      }
    }
    categorySpending.sort(
      (a, b) =>
        b.averageMonthlyTotal * b.monthCount -
        a.averageMonthlyTotal * a.monthCount,
    );

    const monthlySpending: MonthlySpending[] = [...months.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([month, data]) => ({
        month,
        total: data.total.knownSubtotal,
        categoryBreakdown: data.breakdown.sort((a, b) => b.total - a.total),
      }));

    return {
      categorySpending,
      monthlySpending,
      monthTotals: new Map(
        [...months].map(([month, data]) => [month, data.total]),
      ),
      missingRatePairs: [...missing].sort(),
    };
  }
}
