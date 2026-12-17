import { assetValueChangeExclusionSql } from "../common/asset-value-change-filter.util";
import { addMonthsClamped } from "../common/recurrence";
import { Injectable } from "@nestjs/common";
import { categoryTypeIs } from "../categories/category-type.util";
import { DataSource } from "typeorm";
import { withScopedDb } from "../common/db/scoped-db";
import { Category } from "../categories/entities/category.entity";
import {
  ConversionGaps,
  RawRateBasis,
  ReportCurrencyService,
  rateBasisColumnsSql,
} from "./report-currency.service";
import { UserPreference } from "../users/entities/user-preference.entity";
import { NumberT, numberFormatterFor } from "../common/number-locale.util";
import {
  SpendingAnomaliesResponse,
  SpendingAnomaly,
  AnomalySeverity,
} from "./dto";
import {
  formatDateYMDLocal,
  localDateForColumn,
  todayYMD,
} from "../common/date-utils";
import { MONEY_SCALE, toMoneyNumber } from "../common/round.util";
import { FxConversion } from "../common/fx-conversion";
import { FxAggregate } from "../common/fx-aggregate";
import { reportFigure } from "../common/report-figure";
import { NET_SPEND_AMOUNT, isNetSpending } from "./spending-reports.service";
import { investmentExclusionSql } from "../common/investment-filter.util";
import {
  investmentCategoryPostingsSql,
  postingFilterSql,
} from "../common/investment-category-postings";

/**
 * Investment scope is LINKAGE, never account type (INV-REPORT-001, issue #1257):
 * the cash sleeve of an INVESTMENT account holds ordinary money, while the cash
 * leg a trade generated is not spending or income. Both halves of the predicate,
 * and why the account type cannot express either, live in
 * `common/investment-filter.util.ts`.
 */
const INVESTMENT_EXCLUSION = investmentExclusionSql({
  accountAlias: "a",
  transactionAlias: "t",
  splitAlias: "ts",
});

interface RawExpense extends RawRateBasis {
  id: string;
  transaction_date: Date;
  payee_id: string | null;
  payee_name: string | null;
  category_id: string | null;
  amount: string;
  /** An investment category posting: a category's spending, not a transaction. */
  is_posting?: boolean;
}

/** A raw expense with its amount already in the reporting currency. */
interface ConvertedExpense extends RawExpense {
  /** The exact conversion, which every aggregate folds (INV-REPORT-005). */
  converted: FxConversion;
}

/** The z-score above which a transaction is unusual: the Reports page's default. */
export const SPENDING_ANOMALY_DEFAULT_THRESHOLD = 2;

/** Months of history the analysis reads unless a caller names a window. */
export const SPENDING_ANOMALY_DEFAULT_MONTHS = 6;

@Injectable()
export class AnomalyReportsService {
  constructor(
    private dataSource: DataSource,
    private currencyService: ReportCurrencyService,
  ) {}

  /**
   * @param threshold the z-score a payment must exceed among the qualifying payments.
   * @param months the window of history read, ending today. Two numbers of
   *   different meaning in adjacent positions: the AI and MCP adapters once
   *   passed the months as the threshold (audit A26-M34).
   */
  async getSpendingAnomalies(
    userId: string,
    threshold: number = SPENDING_ANOMALY_DEFAULT_THRESHOLD,
    months: number = SPENDING_ANOMALY_DEFAULT_MONTHS,
  ): Promise<SpendingAnomaliesResponse> {
    const defaultCurrency =
      await this.currencyService.getDefaultCurrency(userId);
    // Every money figure leaves rounded once at the reporting currency's
    // places (docs/specs/report-rounding-and-aggregation.md section 6).
    const places = await this.currencyService.getReportPlaces(defaultCurrency);
    // The anomaly descriptions are read by this user, so the figures in them
    // follow their number locale (issue #1316).
    const prefs = await withScopedDb(this.dataSource, (m) =>
      m.getRepository(UserPreference).findOne({ where: { userId } }),
    );
    const n = numberFormatterFor(prefs?.numberFormat, prefs?.language);

    const now = localDateForColumn(todayYMD());
    const windowStart = localDateForColumn(
      addMonthsClamped(formatDateYMDLocal(now), -months),
    );
    const startDate = formatDateYMDLocal(windowStart);
    const endDate = formatDateYMDLocal(now);

    const query = `
      SELECT
        t.id,
        t.transaction_date,
        t.payee_id,
        t.payee_name,
        t.currency_code,
        ${rateBasisColumnsSql("$4")},
        COALESCE(ts.category_id, t.category_id) as category_id,
        ${NET_SPEND_AMOUNT} as amount,
        false AS is_posting
      FROM transactions t
      LEFT JOIN transaction_splits ts ON ts.transaction_id = t.id
      LEFT JOIN accounts a ON a.id = t.account_id
      LEFT JOIN categories c ON c.id = COALESCE(ts.category_id, t.category_id) AND c.user_id = t.user_id
      WHERE t.user_id = $1
        AND t.transaction_date >= $2
        AND t.transaction_date <= $3
        -- An outflow of any category, and a refund only of an expense
        -- category, so the month nets as Spending by Category does
        -- (INV-REPORT-004); an uncategorized inflow is income (#2710 L-22).
        AND (
          COALESCE(ts.amount, t.amount) < 0
          OR (
            COALESCE(ts.amount, t.amount) > 0
            AND ${categoryTypeIs("c", "expense")}
          )
        )
        AND t.is_transfer = false
        AND (t.status IS NULL OR t.status != 'VOID')
        AND t.parent_transaction_id IS NULL
        AND ${INVESTMENT_EXCLUSION}
        AND ${assetValueChangeExclusionSql("t", "ts")}
        AND (ts.transfer_account_id IS NULL OR ts.id IS NULL)
      UNION ALL
      -- The categorized charges of investment transactions, whose cash rows
      -- are excluded above by linkage (docs/specs/investment-charges.md
      -- section 9.3, INV-CHARGE-005). They count in a category's spending and
      -- nowhere a transaction is judged on its own: a posting has no payee.
      SELECT
        p.investment_transaction_id AS id,
        p.transaction_date,
        NULL::uuid AS payee_id,
        NULL::text AS payee_name,
        p.currency_code,
        ${rateBasisColumnsSql("$4", "p")},
        p.category_id,
        -p.amount as amount,
        true AS is_posting
      FROM ${investmentCategoryPostingsSql()} p
      JOIN categories c ON c.id = p.category_id AND c.user_id = p.user_id
      WHERE ${postingFilterSql("p", { user: "$1", from: "$2", to: "$3" })}
        AND p.amount <> 0
        AND ${categoryTypeIs("c", "expense")}
      ORDER BY transaction_date
    `;

    const rawResults: RawExpense[] = await withScopedDb(this.dataSource, (m) =>
      m.query(query, [userId, startDate, endDate, defaultCurrency]),
    );
    const convert = await this.currencyService.buildConverter(
      rawResults,
      defaultCurrency,
    );

    // A transaction with no rate into the reporting currency is unknown, never
    // its unconverted figure (INV-FX-001): it takes no part in the mean, the
    // z-scores, a category total or a payee total, and its currency is named.
    // Each row is converted once and the rest of the analysis reads only the
    // rows that converted.
    const gaps = new ConversionGaps();
    const converted: ConvertedExpense[] = [];
    for (const row of rawResults) {
      const amount = convert(
        // An aggregate in the row's own currency, read before conversion: a coin's
        // sum keeps its stored 8 places (MONEY_SCALE, lossless; a fiat figure reads
        // the same), so a 2,500-sat total is not rounded to zero before it is
        // converted (INV-MONEY-001).
        toMoneyNumber(row.amount, MONEY_SCALE),
        row,
      );
      if (amount === null) {
        gaps.record(row.currency_code);
        continue;
      }
      converted.push({ ...row, converted: amount });
    }
    const gapFields = {
      currency: defaultCurrency,
      missingCurrencies: gaps.missingCurrencies,
      excludedCount: gaps.excludedCount,
    };

    // `amount` is the signed net spend: a refund is negative. Only the category
    // spike nets it; a transaction is judged against the outflows, and a posting
    // adds to its category's month only.
    const transactions = converted.filter(
      (row) => row.is_posting !== true && row.converted.value > 0,
    );
    if (transactions.length < 10) {
      return {
        statistics: { mean: 0, stdDev: 0 },
        anomalies: [],
        counts: { high: 0, medium: 0, low: 0 },
        ...gapFields,
      };
    }

    const categories = await withScopedDb(this.dataSource, (m) =>
      m.getRepository(Category).find({
        where: { userId },
      }),
    );
    const categoryMap = new Map(categories.map((c) => [c.id, c]));

    const anomalies: SpendingAnomaly[] = [];
    const statistics = this.detectLargeTransactions(
      // A transaction is judged against the transactions; a posting adds to
      // its category's month only (spec 9.4).
      transactions,
      threshold,
      places,
      anomalies,
    );

    // 2. Category spending spikes (current month vs previous month)
    this.detectCategorySpikes(
      converted,
      now,
      categoryMap,
      anomalies,
      n,
      places,
    );

    // 3. New payees with significant spending
    this.detectNewPayees(transactions, now, anomalies, places);

    // Sort by severity and amount
    const severityOrder: Record<AnomalySeverity, number> = {
      high: 0,
      medium: 1,
      low: 2,
    };
    anomalies.sort((a, b) => {
      const severityDiff =
        severityOrder[a.severity] - severityOrder[b.severity];
      if (severityDiff !== 0) return severityDiff;
      return (b.amount || 0) - (a.amount || 0);
    });

    return {
      statistics,
      anomalies,
      counts: {
        high: anomalies.filter((a) => a.severity === "high").length,
        medium: anomalies.filter((a) => a.severity === "medium").length,
        low: anomalies.filter((a) => a.severity === "low").length,
      },
      ...gapFields,
    };
  }

  private detectLargeTransactions(
    rows: ConvertedExpense[],
    threshold: number,
    places: number,
    anomalies: SpendingAnomaly[],
  ): SpendingAnomaliesResponse["statistics"] {
    const payments = new Map<string, { row: RawExpense; total: FxAggregate }>();
    for (const row of rows) {
      let payment = payments.get(row.id);
      if (!payment) {
        payment = { row, total: new FxAggregate() };
        payments.set(row.id, payment);
      }
      payment.total.addConverted(row.converted);
    }
    if (payments.size < 10) return { mean: 0, stdDev: 0 };

    const sum = new FxAggregate();
    const observations: {
      row: RawExpense;
      total: FxAggregate;
      amount: number;
    }[] = [];
    for (const { row, total } of payments.values()) {
      sum.merge(total);
      observations.push({ row, total, amount: total.unroundedSubtotal });
    }
    const mean = sum.unroundedSubtotal / observations.length;
    const squaredDeviations = observations.reduce(
      (sumOfSquares, { amount }) => sumOfSquares + (amount - mean) ** 2,
      0,
    );
    const stdDev = Math.sqrt(squaredDeviations / observations.length);

    observations.forEach(({ row, total, amount }) => {
      const zScore = (amount - mean) / stdDev;

      if (zScore > threshold) {
        const severity: AnomalySeverity =
          zScore > threshold * 2
            ? "high"
            : zScore > threshold * 1.5
              ? "medium"
              : "low";
        const txDate = new Date(row.transaction_date);
        anomalies.push({
          type: "large_transaction",
          severity,
          title: "Unusually large transaction",
          description: `${row.payee_name || "Unknown payee"} - ${txDate.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}`,
          amount: total.knownSubtotalAt(places),
          transactionId: row.id,
          transactionDate: row.transaction_date.toString().split("T")[0],
          payeeName: row.payee_name || undefined,
        });
      }
    });

    return {
      mean: reportFigure(mean, places),
      stdDev: reportFigure(stdDev, places),
    };
  }

  private detectCategorySpikes(
    rows: {
      transaction_date: Date;
      category_id: string | null;
      converted: FxConversion;
    }[],
    now: Date,
    categoryMap: Map<string, Category>,
    anomalies: SpendingAnomaly[],
    n: NumberT,
    places: number,
  ): void {
    const currentMonthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const prevMonthStart = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const prevMonthEnd = new Date(now.getFullYear(), now.getMonth(), 0);

    // Each month's category spending as an aggregate of its converted rows,
    // read once where it is shown (rule 2).
    const currentMonthByCategory = new Map<string, FxAggregate>();
    const previousMonthByCategory = new Map<string, FxAggregate>();
    const addTo = (
      map: Map<string, FxAggregate>,
      categoryId: string,
      amount: FxConversion,
    ) => {
      const agg = map.get(categoryId) ?? new FxAggregate();
      agg.addConverted(amount);
      map.set(categoryId, agg);
    };

    rows.forEach((row) => {
      const txDate = new Date(row.transaction_date);
      const amount = row.converted;
      const categoryId = row.category_id || "uncategorized";

      if (txDate >= currentMonthStart) {
        addTo(currentMonthByCategory, categoryId, amount);
      } else if (txDate >= prevMonthStart && txDate <= prevMonthEnd) {
        addTo(previousMonthByCategory, categoryId, amount);
      }
    });

    currentMonthByCategory.forEach((currentMonth, categoryId) => {
      const previousMonth = previousMonthByCategory.get(categoryId);
      const currentAmount = currentMonth.unroundedSubtotal;
      const previousAmount = previousMonth?.unroundedSubtotal ?? 0;
      if (previousAmount < 50 || !isNetSpending(currentAmount)) return;

      const percentChange =
        ((currentAmount - previousAmount) / previousAmount) * 100;

      if (percentChange > 100) {
        const category =
          categoryId === "uncategorized" ? null : categoryMap.get(categoryId);
        const severity: AnomalySeverity =
          percentChange > 300 ? "high" : percentChange > 200 ? "medium" : "low";
        anomalies.push({
          type: "category_spike",
          severity,
          title: `Spending spike in ${category?.name || "Uncategorized"}`,
          description: `${n.formatPercent(Math.round(percentChange), 0)} increase from last month`,
          categoryId: categoryId === "uncategorized" ? undefined : categoryId,
          categoryName: category?.name || "Uncategorized",
          currentPeriodAmount: currentMonth.knownSubtotalAt(places),
          previousPeriodAmount: previousMonth!.knownSubtotalAt(places),
          percentChange: Math.round(percentChange),
        });
      }
    });
  }

  private detectNewPayees(
    rows: {
      id: string;
      transaction_date: Date;
      payee_name: string | null;
      converted: FxConversion;
    }[],
    now: Date,
    anomalies: SpendingAnomaly[],
    places: number,
  ): void {
    const oneMonthAgo = localDateForColumn(
      addMonthsClamped(formatDateYMDLocal(now), -1),
    );

    const payeeFirstSeen = new Map<string, Date>();
    const payeeRecentSpending = new Map<
      string,
      { name: string; total: FxAggregate; count: number; txId: string }
    >();

    rows.forEach((row) => {
      const payeeName = (row.payee_name || "").toLowerCase().trim();
      if (!payeeName) return;

      const txDate = new Date(row.transaction_date);

      if (
        !payeeFirstSeen.has(payeeName) ||
        txDate < payeeFirstSeen.get(payeeName)!
      ) {
        payeeFirstSeen.set(payeeName, txDate);
      }

      if (txDate >= oneMonthAgo) {
        const existing = payeeRecentSpending.get(payeeName);
        if (existing) {
          existing.total.addConverted(row.converted);
          existing.count++;
        } else {
          const total = new FxAggregate();
          total.addConverted(row.converted);
          payeeRecentSpending.set(payeeName, {
            name: row.payee_name || "Unknown",
            total,
            count: 1,
            txId: row.id,
          });
        }
      }
    });

    payeeFirstSeen.forEach((firstSeen, payeeName) => {
      if (firstSeen >= oneMonthAgo) {
        const recent = payeeRecentSpending.get(payeeName);
        const total = recent?.total.unroundedSubtotal ?? 0;
        if (recent && total > 100) {
          const severity: AnomalySeverity =
            total > 500 ? "high" : total > 200 ? "medium" : "low";
          anomalies.push({
            type: "unusual_payee",
            severity,
            title: "New payee detected",
            description: `${recent.name} - ${recent.count} transaction(s)`,
            amount: recent.total.knownSubtotalAt(places),
            transactionId: recent.txId,
            payeeName: recent.name,
          });
        }
      }
    });
  }
}
