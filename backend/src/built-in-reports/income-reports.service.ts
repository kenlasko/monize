import { assetValueChangeExclusionSql } from "../common/asset-value-change-filter.util";
import {
  IncomeExpenseSide,
  matchesIncomeExpenseSide,
  incomeExpensePostingScope,
} from "../common/income-expense-posting";
import { Injectable } from "@nestjs/common";
import { categoryTypeIs } from "../categories/category-type.util";
import { DataSource } from "typeorm";
import { withScopedDb } from "../common/db/scoped-db";
import { Category } from "../categories/entities/category.entity";
import {
  ConversionGaps,
  RATE_BASIS_GROUP_BY,
  ReportCurrencyService,
  wholeGroups,
  RawCategoryAggregate,
  RawPeriodAggregate,
  RawRateBasis,
  ReportConverter,
  rateBasisColumnsSql,
} from "./report-currency.service";
import { ownTransferLegs } from "./transfer-rate-sql";
import {
  MONEY_SCALE,
  roundToDecimals,
  sumMoney,
  toMoneyNumber,
} from "../common/round.util";
import { FxAggregate, shareOf } from "../common/fx-aggregate";
import {
  IncomeBySourceResponse,
  IncomeSourceItem,
  IncomeExpensePeriodItem,
  IncomeExpenseCategoryGroupBucket,
  IncomeExpenseTagBucket,
  IncomeExpenseTagPeriodItem,
  IncomeVsExpensesResponse,
  UNTAGGED_TAG_BUCKET_ID,
} from "./dto";
import {
  bucketStartSql,
  enumerateIncomeExpensePeriods,
  periodKeyForStart,
  periodStartForDate,
  weekTruncOffsetDays,
  type IncomeExpenseBucket,
  type WeekStartsOn,
} from "./income-expense-buckets";
import { investmentExclusionSql } from "../common/investment-filter.util";
import {
  investmentCategoryPostingsSql,
  NO_TRADING_CHARGES_SQL,
  PostingFilter,
  postingFilterSql,
  TRADING_CHARGES_SQL,
} from "../common/investment-category-postings";
import {
  tagValuesArrayExpr,
  transactionTagValuesArrayExpr,
} from "./tag-values-sql";
import {
  CategoryGroupFilter,
  CategoryGroupScope,
  categoryGroupFilterSql,
  loadCategoryGroupScope,
  NO_CATEGORY_GROUP,
} from "../reports/category-group-scope";
import { RealizedSale, withRealizedResult } from "./income-realized-result";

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

/** The no-splits variant, for a query that never joins `transaction_splits`. */
const INVESTMENT_EXCLUSION_NO_SPLITS = investmentExclusionSql({
  accountAlias: "a",
  transactionAlias: "t",
});

/** Income vs Expenses' options (the full report, the widget and Cash Flow). */
export interface IncomeVsExpensesOptions {
  accountIds?: string[];
  bucket?: IncomeExpenseBucket;
  weekStartsOn?: WeekStartsOn;
  tagKey?: string;
  transferScopeAccountIds?: string[];
  /**
   * Effective category group ids, or `"none"`, to restrict every row to
   * (docs/specs/category-tax-groups.md section 8.4).
   */
  categoryGroupIds?: string[];
  /** `"categoryGroup"` adds `categoryGroups`, the figures by effective group. */
  groupBy?: "categoryGroup";
  /**
   * The window's realized sales, read by the caller from the investment
   * replay (`BuiltInReportsService`): present, the response adds `realized`
   * and the realized fields of each period (issue #3076).
   */
  realizedSales?: readonly RealizedSale[];
}

/** A ledger or postings row of the window query, by category when asked. */
type RawCategoryPeriodAggregate = RawPeriodAggregate & {
  category_id?: string | null;
  trading_charges?: string | null;
};

/** One period's converted income and expenses, each before it is rounded. */
export interface IncomeExpensePeriodAggregates {
  income: FxAggregate;
  expenses: FxAggregate;
}

interface RawTagValuePeriodAggregate extends RawRateBasis {
  period_start: string;
  currency_code: string;
  value: string | null;
  income: string;
  expenses: string;
}

interface RawTagFlowAggregate extends RawRateBasis {
  period_start: string;
  value: string;
  currency_code: string;
  inflow: string;
  outflow: string;
  /**
   * The group's provisional legs (`amount_is_provisional`); whole transfer
   * rows only, as a split's transfer line is never provisional.
   */
  provisional_count?: string;
}

@Injectable()
export class IncomeReportsService {
  constructor(
    private dataSource: DataSource,
    private currencyService: ReportCurrencyService,
  ) {}

  /**
   * `options.accountIds` restricts the window to those accounts, the way every
   * other income query does; absent or empty means all accounts.
   */
  async getIncomeBySource(
    userId: string,
    startDate: string | undefined,
    endDate: string,
    options: { accountIds?: string[] } = {},
  ): Promise<IncomeBySourceResponse> {
    const { accountIds } = options;
    const defaultCurrency =
      await this.currencyService.getDefaultCurrency(userId);
    // Every figure leaves rounded once at the reporting currency's places
    // (docs/specs/report-rounding-and-aggregation.md section 6).
    const places = await this.currencyService.getReportPlaces(defaultCurrency);

    let query = `
      SELECT
        COALESCE(ts.category_id, t.category_id) as category_id,
        t.currency_code,
        ${rateBasisColumnsSql("$3")},
        SUM(COALESCE(ts.amount, t.amount)) as total
      FROM transactions t
      LEFT JOIN transaction_splits ts ON ts.transaction_id = t.id
      LEFT JOIN accounts a ON a.id = t.account_id
      INNER JOIN categories c ON c.id = COALESCE(ts.category_id, t.category_id)
      WHERE t.user_id = $1
        AND t.transaction_date <= $2
        AND ${categoryTypeIs("c", "income")}
        AND t.is_transfer = false
        AND (t.status IS NULL OR t.status != 'VOID')
        AND t.parent_transaction_id IS NULL
        AND ${INVESTMENT_EXCLUSION}
        AND (ts.transfer_account_id IS NULL OR ts.id IS NULL)
        AND ${assetValueChangeExclusionSql("t", "ts")}
    `;

    const params: (string | string[] | undefined)[] = [
      userId,
      endDate,
      defaultCurrency,
    ];

    const postingFilter: {
      -readonly [K in keyof PostingFilter]: PostingFilter[K];
    } = { user: "$1", to: "$2" };
    if (startDate) {
      query += ` AND t.transaction_date >= $4`;
      postingFilter.from = "$4";
      params.push(startDate);
    }

    // An empty array would match nothing, which is not what "no filter" means.
    if (accountIds && accountIds.length > 0) {
      query += ` AND t.account_id = ANY($${params.length + 1}::uuid[])`;
      postingFilter.accountIds = `$${params.length + 1}`;
      params.push(accountIds);
    }

    query += ` GROUP BY COALESCE(ts.category_id, t.category_id), t.currency_code, ${RATE_BASIS_GROUP_BY}`;
    // A categorized distribution's gross, under its income category
    // (`docs/specs/investment-charges.md` section 9, INV-CHARGE-005): its cash
    // row is excluded above by linkage, so it is counted here once.
    query += `
      UNION ALL
      SELECT p.category_id, p.currency_code,
        ${rateBasisColumnsSql("$3", "p")},
        SUM(p.amount) AS total
      FROM ${investmentCategoryPostingsSql()} p
      INNER JOIN categories c ON c.id = p.category_id AND c.user_id = p.user_id
      WHERE ${postingFilterSql("p", postingFilter)}
        AND ${categoryTypeIs("c", "income")}
      GROUP BY p.category_id, p.currency_code, ${RATE_BASIS_GROUP_BY}`;

    const rawResults: RawCategoryAggregate[] = await withScopedDb(
      this.dataSource,
      (m) => m.query(query, params),
    );

    const categories = await withScopedDb(this.dataSource, (m) =>
      m.getRepository(Category).find({
        where: { userId },
      }),
    );
    const categoryMap = new Map(categories.map((c) => [c.id, c]));
    const convert = wholeGroups(
      rawResults,
      await this.currencyService.buildConverter(rawResults, defaultCurrency),
      (row) => `${row.category_id ?? ""}|${row.currency_code}`,
      (row) => [toMoneyNumber(row.total, MONEY_SCALE)],
    );

    const categoryTotals = new Map<
      string,
      { agg: FxAggregate; category: Category }
    >();
    // A row with no rate into the reporting currency is unknown, never its
    // unconverted figure (INV-FX-001): it is in no category, no ranking and no
    // total, and its currency is named.
    const gaps = new ConversionGaps();

    for (const row of rawResults) {
      const total = convert(
        // An aggregate in the row's own currency, read before conversion: a coin's
        // sum keeps its stored 8 places (MONEY_SCALE, lossless; a fiat figure reads
        // the same), so a 2,500-sat total is not rounded to zero before it is
        // converted (INV-MONEY-001).
        toMoneyNumber(row.total, MONEY_SCALE),
        row,
      );
      if (total === null) {
        gaps.record(
          row.currency_code,
          `${row.category_id ?? ""}|${row.currency_code}`,
        );
        continue;
      }
      const categoryId = row.category_id;
      if (!categoryId) continue;

      const category = categoryMap.get(categoryId);
      if (!category) continue;

      const parentCategory = category.parentId
        ? categoryMap.get(category.parentId)
        : null;
      const displayName = parentCategory
        ? `${parentCategory.name}: ${category.name}`
        : category.name;

      const existing = categoryTotals.get(category.id);
      if (existing) {
        existing.agg.addConverted(total);
      } else {
        const agg = new FxAggregate();
        agg.addConverted(total);
        categoryTotals.set(category.id, {
          agg,
          category: { ...category, name: displayName } as Category,
        });
      }
    }

    // Classification was selected in SQL. A reversal stays with its source.
    const earned = Array.from(categoryTotals.entries());
    // Every source, not a top-N: the caller decides how many to draw. Cutting
    // here made `totalIncome` the sum of the largest fifteen. The sources fold
    // as aggregates, so the total is rounded once (rule 2).
    const income = new FxAggregate();
    for (const [, { agg }] of earned) income.merge(agg);
    const knownIncome = income.knownSubtotalAt(places);

    // Each source's share of the income, divided from the two unrounded
    // aggregates before either is rounded (rule 8): two equal sources of
    // 1.2474 read 1.25 each over 2.49, and 1.25 / 2.49 is 50.2% where each is
    // half. Over the income that converted, the figure the page shows.
    const hasShares =
      income.sign > 0 && earned.every(([, { agg }]) => agg.sign >= 0);
    const data: IncomeSourceItem[] = earned
      .map(([id, { agg, category }]) => ({
        categoryId: id,
        categoryName: category.name,
        color: category.color || null,
        total: agg.knownSubtotalAt(places),
        percentage: hasShares ? shareOf(agg, income) : null,
      }))
      .sort((a, b) => b.total - a.total);

    return {
      data,
      totalIncome: gaps.headline(knownIncome),
      knownIncome,
      currency: defaultCurrency,
      missingCurrencies: gaps.missingCurrencies,
      excludedCount: gaps.excludedCount,
    };
  }

  /**
   * Income against expenses over a window, bucketed by month or by week.
   *
   * The one answer the Income vs Expenses report and the dashboard widget both
   * draw. The widget used to bucket and classify paged transactions in the
   * browser, and disagreed with this report about the same period: it read no
   * VOID status, applied no asset-category exclusion, kept a split's transfer
   * line, and decided what was an investment from the account TYPE rather than
   * from the row (INV-REPORT-001). Every rule that decides which rows count and
   * which side they fall on therefore lives here, in the query.
   *
   * `options.accountIds` restricts the window; `options.bucket` and
   * `options.weekStartsOn` set how wide a bar is. Both exist because the widget
   * offers them -- a caller that re-buckets the answer is deciding which
   * transaction belongs to which bar, which is half of deciding what the bar
   * says.
   *
   * `options.tagKey` is the opt-in tag-key breakdown
   * (`docs/specs/report-tag-key-breakdown.md`). Absent, this method returns
   * exactly what it always has (I1) -- the code path below never runs and the
   * response carries no `tagKey`/`buckets` fields. Present, the response
   * additionally carries `tagKey` and `buckets`, computed by
   * {@link getTagKeyBuckets} through the very same query, so the top-level
   * fields keep meaning the All bucket regardless.
   */
  async getIncomeVsExpenses(
    userId: string,
    startDate: string | undefined,
    endDate: string,
    options: IncomeVsExpensesOptions = {},
  ): Promise<IncomeVsExpensesResponse> {
    const {
      accountIds,
      bucket = "month",
      weekStartsOn = 1,
      tagKey,
      transferScopeAccountIds,
      categoryGroupIds,
      realizedSales,
    } = options;
    const byGroup = options.groupBy === "categoryGroup";
    // The effective groups, resolved once (section 4 of the plan) for the
    // filter of every query below and the grouping alike.
    const groupScope =
      byGroup || (categoryGroupIds?.length ?? 0) > 0
        ? await withScopedDb(this.dataSource, (m) =>
            loadCategoryGroupScope(m, userId),
          )
        : undefined;
    const groupFilter =
      groupScope && categoryGroupIds && categoryGroupIds.length > 0
        ? groupScope.filterFor(categoryGroupIds)
        : undefined;
    // A period only a sale touched is still a bar when there is no start date
    // to enumerate the window by.
    const window = await this.incomeVsExpensesWindow(
      userId,
      startDate,
      endDate,
      {
        accountIds,
        bucket,
        weekStartsOn,
        groupFilter,
        byCategory: byGroup,
        extraPeriodStarts: realizedSales?.map((sale) =>
          periodStartForDate(sale.date, bucket, weekStartsOn),
        ),
      },
    );
    const { periods } = window;
    const operating = realizedSales
      ? withRealizedResult(
          window.response,
          periods,
          // A gain stated in another currency is not one of this report's.
          realizedSales.map((sale) =>
            sale.currency === window.response.currency
              ? sale
              : { ...sale, gain: null },
          ),
          (date) =>
            periodKeyForStart(
              periodStartForDate(date, bucket, weekStartsOn),
              bucket,
            ),
          window.places,
        )
      : window.response;
    const response =
      byGroup && groupScope
        ? {
            ...operating,
            categoryGroups: this.categoryGroupBuckets(
              window,
              groupScope,
              bucket,
              startDate,
              endDate,
              weekStartsOn,
            ),
          }
        : operating;

    const trimmedTagKey = tagKey?.trim();
    if (!trimmedTagKey) {
      // I1: no tagKey -> exactly today's response, nothing added.
      return response;
    }

    const buckets = await this.getTagKeyBuckets(
      userId,
      startDate,
      endDate,
      {
        accountIds,
        bucket,
        weekStartsOn,
        transferScopeAccountIds,
        groupFilter,
      },
      trimmedTagKey,
      response.currency,
      periods,
    );

    return { ...response, tagKey: trimmedTagKey, buckets };
  }

  /**
   * The window's figures by effective category group, each group's rows
   * through {@link summarizePeriodRows}, the one algorithm the All figure
   * runs: a group's income and expenses are those of its categories' rows,
   * and the groups' figures add up to the All figure's. As in a tag-key
   * breakdown (I4), a rate a group's rows lack leaves only that group's
   * period out, and only that group's totals unknown. Uncategorized rows are
   * in "No group" (`categoryGroupId` null).
   */
  private categoryGroupBuckets(
    window: {
      rows: readonly RawCategoryPeriodAggregate[];
      rateConverter: ReportConverter;
      places: number;
    },
    groupScope: CategoryGroupScope,
    bucket: IncomeExpenseBucket,
    startDate: string | undefined,
    endDate: string,
    weekStartsOn: WeekStartsOn,
  ): IncomeExpenseCategoryGroupBucket[] {
    const keyOf = (row: RawCategoryPeriodAggregate) =>
      groupScope.keyOf(row.category_id);
    const convert = wholeGroups(
      window.rows,
      window.rateConverter,
      (row) => `${keyOf(row)}|${row.period_start}|${row.currency_code}`,
      (row) => [
        toMoneyNumber(row.income, MONEY_SCALE),
        toMoneyNumber(row.expenses, MONEY_SCALE),
      ],
    );
    const rowsByGroup = new Map<string, RawCategoryPeriodAggregate[]>();
    for (const row of window.rows) {
      const key = keyOf(row);
      rowsByGroup.set(key, [...(rowsByGroup.get(key) ?? []), row]);
    }
    return Array.from(rowsByGroup.entries(), ([key, rows]) => {
      const { data, totals, missingCurrencies, excludedCount } =
        this.summarizePeriodRows(
          rows,
          bucket,
          startDate,
          endDate,
          weekStartsOn,
          convert,
          window.places,
        );
      return {
        categoryGroupId: key === NO_CATEGORY_GROUP ? null : key,
        categoryGroupName: groupScope.nameOf(key),
        data,
        totals,
        missingCurrencies,
        excludedCount,
      };
    }).sort(
      (a, b) =>
        Number(a.categoryGroupId === null) -
          Number(b.categoryGroupId === null) ||
        (a.categoryGroupName ?? "").localeCompare(b.categoryGroupName ?? ""),
    );
  }

  /**
   * The monthly Income vs Expenses response beside each month's income and
   * expenses as aggregates, keyed by period, for a caller that works out a
   * figure from two months (the Monthly Comparison's changes): the difference
   * of the two months' aggregates is rounded once, where the difference of
   * their readings can sit a unit off
   * (`docs/specs/report-rounding-and-aggregation.md` rule 4). The response is
   * the one `getIncomeVsExpenses` answers without options.
   */
  async getIncomeVsExpensesWithAggregates(
    userId: string,
    startDate: string | undefined,
    endDate: string,
  ): Promise<{
    response: IncomeVsExpensesResponse;
    periods: ReadonlyMap<string, IncomeExpensePeriodAggregates>;
  }> {
    const { response, periods } = await this.incomeVsExpensesWindow(
      userId,
      startDate,
      endDate,
      { bucket: "month", weekStartsOn: 1 },
    );
    return { response, periods };
  }

  /** The All bucket of `getIncomeVsExpenses`, with its periods' aggregates. */
  private async incomeVsExpensesWindow(
    userId: string,
    startDate: string | undefined,
    endDate: string,
    options: {
      accountIds?: string[];
      bucket: IncomeExpenseBucket;
      weekStartsOn: WeekStartsOn;
      /** Only the rows whose category a category group filter admits. */
      groupFilter?: CategoryGroupFilter;
      /** Also group the rows by category, for a breakdown by group. */
      byCategory?: boolean;
      /** Bucket starts to keep as bars when there is no start date. */
      extraPeriodStarts?: string[];
    },
  ): Promise<{
    response: IncomeVsExpensesResponse;
    periods: ReadonlyMap<string, IncomeExpensePeriodAggregates>;
    rows: readonly RawCategoryPeriodAggregate[];
    rateConverter: ReportConverter;
    places: number;
  }> {
    const {
      accountIds,
      bucket,
      weekStartsOn,
      groupFilter,
      byCategory,
      extraPeriodStarts,
    } = options;
    const defaultCurrency =
      await this.currencyService.getDefaultCurrency(userId);
    const places = await this.currencyService.getReportPlaces(defaultCurrency);

    // The week-start offset is a parameter so the grouping expression stays a
    // constant string: see `weekTruncOffsetDays` for what it shifts. It is bound
    // only when a week bucket actually references it -- PostgreSQL infers a
    // parameter's type from where it appears, so an unused $3 is
    // "could not determine data type of parameter $3" rather than a harmless
    // extra.
    const params: (string | string[] | number | undefined)[] = [
      userId,
      endDate,
    ];
    if (bucket === "week") params.push(weekTruncOffsetDays(weekStartsOn));
    const offsetParam = `$${params.length}`;
    const bucketStart = bucketStartSql(
      bucket,
      "t.transaction_date",
      offsetParam,
    );
    params.push(defaultCurrency);
    const currencyParam = `$${params.length}`;
    const postingFilter: {
      -readonly [K in keyof PostingFilter]: PostingFilter[K];
    } = { user: "$1", to: "$2" };

    // By category only when a group breakdown asks: absent, the SQL is
    // exactly what it was.
    const ledgerCategory = "COALESCE(ts.category_id, t.category_id)";
    const categoryColumn = (expr: string) =>
      byCategory ? `\n        ${expr} as category_id,` : "";
    const categoryGroupBy = (expr: string) => (byCategory ? `, ${expr}` : "");

    let query = `
      SELECT
        ${bucketStart} as period_start,${categoryColumn(ledgerCategory)}
        t.currency_code,
        ${rateBasisColumnsSql(currencyParam)},
        SUM(CASE WHEN ${matchesIncomeExpenseSide("c", "COALESCE(ts.amount, t.amount)", IncomeExpenseSide.Income)} THEN COALESCE(ts.amount, t.amount) ELSE 0 END) as income,
        SUM(CASE WHEN ${matchesIncomeExpenseSide("c", "COALESCE(ts.amount, t.amount)", IncomeExpenseSide.Expense)} THEN -COALESCE(ts.amount, t.amount) ELSE 0 END) as expenses,
        ${NO_TRADING_CHARGES_SQL}
      FROM transactions t
      LEFT JOIN transaction_splits ts ON ts.transaction_id = t.id
      LEFT JOIN categories c ON c.id = COALESCE(ts.category_id, t.category_id)
      LEFT JOIN accounts a ON a.id = t.account_id
      WHERE t.user_id = $1
        AND t.transaction_date <= $2
        AND ${INVESTMENT_EXCLUSION}
        AND ${incomeExpensePostingScope("t", "ts")}
    `;

    if (startDate) {
      query += ` AND t.transaction_date >= $${params.length + 1}`;
      postingFilter.from = `$${params.length + 1}`;
      params.push(startDate);
    }

    // An empty array would match nothing, which is not what "no filter" means.
    if (accountIds && accountIds.length > 0) {
      query += ` AND t.account_id = ANY($${params.length + 1}::uuid[])`;
      postingFilter.accountIds = `$${params.length + 1}`;
      params.push(accountIds);
    }

    // The category group filter, on each row's own (leaf) category; a
    // posting always has one.
    let postingGroupFilter = "";
    if (groupFilter) {
      const groupParam = `$${params.length + 1}`;
      query += ` AND ${categoryGroupFilterSql(ledgerCategory, groupParam, groupFilter)}`;
      postingGroupFilter = `\n        AND p.category_id = ANY(${groupParam}::uuid[])`;
      params.push(groupFilter.categoryIds);
    }

    // The categorized charges and distributions of investment transactions,
    // whose cash rows the ledger half excludes by linkage
    // (`docs/specs/investment-charges.md` section 9.3, INV-CHARGE-005).
    const postingBucket = bucketStartSql(
      bucket,
      "p.transaction_date",
      offsetParam,
    );
    query += `
      GROUP BY ${bucketStart}${categoryGroupBy(ledgerCategory)}, t.currency_code, ${RATE_BASIS_GROUP_BY}
      UNION ALL
      SELECT
        ${postingBucket} as period_start,${categoryColumn("p.category_id")}
        p.currency_code,
        ${rateBasisColumnsSql(currencyParam, "p")},
        SUM(CASE WHEN ${matchesIncomeExpenseSide("c", "p.amount", IncomeExpenseSide.Income)} THEN p.amount ELSE 0 END) as income,
        SUM(CASE WHEN ${matchesIncomeExpenseSide("c", "p.amount", IncomeExpenseSide.Expense)} THEN -p.amount ELSE 0 END) as expenses,
        ${TRADING_CHARGES_SQL}
      FROM ${investmentCategoryPostingsSql()} p
      JOIN categories c ON c.id = p.category_id AND c.user_id = p.user_id
      WHERE ${postingFilterSql("p", postingFilter)}${postingGroupFilter}
      GROUP BY ${postingBucket}${categoryGroupBy("p.category_id")}, p.currency_code, ${RATE_BASIS_GROUP_BY}
      ORDER BY period_start
    `;

    const rawResults: RawCategoryPeriodAggregate[] = await withScopedDb(
      this.dataSource,
      (m) => m.query(query, params),
    );

    const rateConverter = await this.currencyService.buildConverter(
      rawResults,
      defaultCurrency,
    );
    const convert = wholeGroups(
      rawResults,
      rateConverter,
      (row) => `${row.period_start}|${row.currency_code}`,
      (row) => [
        toMoneyNumber(row.income, MONEY_SCALE),
        toMoneyNumber(row.expenses, MONEY_SCALE),
      ],
    );
    const { data, totals, missingCurrencies, excludedCount, periods } =
      this.summarizePeriodRows(
        rawResults,
        bucket,
        startDate,
        endDate,
        weekStartsOn,
        convert,
        places,
        extraPeriodStarts,
      );

    // Of the expenses, the investment trading charges also inside a cost
    // basis or a realized gain (spec section 10), converted as their period
    // converted; unknown while the totals are.
    const trading = new FxAggregate();
    for (const row of rawResults) {
      if (row.trading_charges == null) continue;
      const part = convert(
        toMoneyNumber(row.trading_charges, MONEY_SCALE),
        row,
      );
      if (part !== null) trading.addConverted(part);
    }
    const response: IncomeVsExpensesResponse = {
      data,
      totals,
      tradingCharges:
        totals.expenses === null ? null : trading.knownSubtotalAt(places),
      currency: defaultCurrency,
      missingCurrencies,
      excludedCount,
    };
    return { response, periods, rows: rawResults, rateConverter, places };
  }

  /**
   * Converts + buckets + reports completeness for a set of
   * (period, currency) income/expense aggregate rows -- the one algorithm
   * `getIncomeVsExpenses` runs for the All figure and, unchanged, for every
   * value bucket of a tag-key breakdown (I4: the same per-currency
   * conversion and completeness path, so one bucket's missing rate never
   * blanks another's).
   */
  private summarizePeriodRows(
    rows: (RawRateBasis & {
      period_start: string;
      income: string;
      expenses: string;
    })[],
    bucket: IncomeExpenseBucket,
    startDate: string | undefined,
    endDate: string,
    weekStartsOn: WeekStartsOn,
    convert: ReportConverter,
    places: number,
    extraPeriodStarts: string[] = [],
  ): {
    data: IncomeExpensePeriodItem[];
    totals: {
      income: number | null;
      expenses: number | null;
      net: number | null;
      knownIncome: number;
      knownExpenses: number;
      knownNet: number;
    };
    missingCurrencies: string[];
    excludedCount: number;
    periods: ReadonlyMap<string, IncomeExpensePeriodAggregates>;
  } {
    const byPeriod = new Map<string, IncomeExpensePeriodAggregates>();
    /**
     * Currencies with no rate into the reporting currency, and how many
     * aggregate rows that cost.
     *
     * An excluded row is not a smaller number: the bar it belonged to is
     * missing part of its height and the window's totals are unknowable, so the
     * gap is reported rather than absorbed. Folding the amount in UNCONVERTED
     * would add foreign units straight into a home-currency bar.
     */
    const gaps = new ConversionGaps();

    for (const row of rows) {
      const income = convert(toMoneyNumber(row.income, MONEY_SCALE), row);
      const expenses = convert(toMoneyNumber(row.expenses, MONEY_SCALE), row);
      // One rate serves both halves of the row, so they fail together.
      if (income === null || expenses === null) {
        gaps.record(
          row.currency_code,
          `${row.period_start}|${row.currency_code}`,
        );
        continue;
      }
      const key = periodKeyForStart(row.period_start, bucket);
      const period = byPeriod.get(key) ?? {
        income: new FxAggregate(),
        expenses: new FxAggregate(),
      };
      period.income.addConverted(income);
      period.expenses.addConverted(expenses);
      byPeriod.set(key, period);
    }

    // Every bucket in the window, including the empty ones: a week nothing
    // happened in earned and spent zero, which is a bar of height zero rather
    // than a gap the chart closes up. Without a start date there is no window to
    // enumerate, so the answer is the buckets that had rows.
    // `extraPeriodStarts` lets a tag bucket keep a period that only its tagged
    // transfer flows touched, so the per-period flows still sum to the window
    // total when there is no start date to enumerate.
    const extraKeys = extraPeriodStarts.map((start) =>
      periodKeyForStart(start, bucket),
    );
    const periods = startDate
      ? enumerateIncomeExpensePeriods(startDate, endDate, bucket, weekStartsOn)
      : [...new Set([...byPeriod.keys(), ...extraKeys])]
          .sort()
          .map((period) => ({
            period,
            periodStart:
              bucket === "month"
                ? `${period}-01`
                : bucket === "year"
                  ? `${period}-01-01`
                  : period,
            periodEnd:
              bucket === "month"
                ? `${period}-01`
                : bucket === "year"
                  ? `${period}-12-31`
                  : period,
          }));

    // Each figure, a period's or the window's, is the single rounding of its
    // own rows at `places`: the window folds the periods' aggregates rather
    // than adding their readings (docs/specs/report-rounding-and-aggregation.md
    // rules 2 and 4), and a net is income less expenses before either is
    // rounded.
    const windowIncome = new FxAggregate();
    const windowExpenses = new FxAggregate();
    const data: IncomeExpensePeriodItem[] = periods.map((period) => {
      const found = byPeriod.get(period.period);
      if (found) {
        windowIncome.merge(found.income);
        windowExpenses.merge(found.expenses);
      }
      return {
        ...period,
        income: found?.income.knownSubtotalAt(places) ?? 0,
        expenses: found?.expenses.knownSubtotalAt(places) ?? 0,
        net: found
          ? FxAggregate.difference(
              found.income,
              found.expenses,
            ).knownSubtotalAt(places)
          : 0,
      };
    });

    const knownIncome = windowIncome.knownSubtotalAt(places);
    const knownExpenses = windowExpenses.knownSubtotalAt(places);
    const knownNet = FxAggregate.difference(
      windowIncome,
      windowExpenses,
    ).knownSubtotalAt(places);
    const complete = gaps.isComplete;

    return {
      data,
      totals: {
        income: complete ? knownIncome : null,
        expenses: complete ? knownExpenses : null,
        net: complete ? knownNet : null,
        knownIncome,
        knownExpenses,
        knownNet,
      },
      missingCurrencies: gaps.missingCurrencies,
      excludedCount: gaps.excludedCount,
      periods: byPeriod,
    };
  }

  /**
   * The value buckets of a tag-key breakdown (section 1.1 of the spec): one
   * per discovered value of `tagKey`, plus the reserved untagged bucket
   * ({@link UNTAGGED_TAG_BUCKET_ID}, rule B2). Two extra queries, over the
   * exact same window/account filters as the base query:
   *
   * - The categorized (income/expense) population, additionally joined to the
   *   values of each row's own `K:*` tags ({@link tagValuesArrayExpr}, rule
   *   B4) and fanned out one row per matching value (rule B1) -- a row with no
   *   match falls into the untagged bucket instead of being dropped.
   * - Tagged transfer legs (section 3, INV-REPORT-003): a parent row with
   *   `is_transfer = true` or a split with `transfer_account_id IS NOT NULL`,
   *   fanned out the same way, but an untagged leg matches no value and so is
   *   dropped -- section 3.2's "an untagged transfer appears nowhere".
   *
   * Both keep `investmentExclusionSql` and the VOID exclusion on every branch
   * (I5, I6), and neither ever contributes to `income`/`expenses`/`net` (I2) --
   * transfer legs land only in `taggedInflows`/`taggedOutflows`.
   */
  private async getTagKeyBuckets(
    userId: string,
    startDate: string | undefined,
    endDate: string,
    windowOptions: {
      accountIds?: string[];
      bucket: IncomeExpenseBucket;
      weekStartsOn: WeekStartsOn;
      transferScopeAccountIds?: string[];
      /** The window's category group filter, on every query alike. */
      groupFilter?: CategoryGroupFilter;
    },
    tagKey: string,
    defaultCurrency: string,
    allPeriods: ReadonlyMap<string, IncomeExpensePeriodAggregates>,
  ): Promise<IncomeExpenseTagBucket[]> {
    const {
      accountIds,
      bucket,
      weekStartsOn,
      transferScopeAccountIds,
      groupFilter,
    } = windowOptions;
    const places = await this.currencyService.getReportPlaces(defaultCurrency);
    // The accounts a tagged transfer is judged against (spec 10.8 and 10.8.1):
    // the account filter when there is one; otherwise the boundary the client
    // names for "All Accounts" (the accounts its picker offers), so the default
    // and an explicit every-account selection read the same flows. Only the
    // flow queries below use it -- the categorized population keeps
    // `accountIds` alone, so income and expenses are never narrowed by it.
    const flowScopeIds =
      accountIds && accountIds.length > 0
        ? accountIds
        : transferScopeAccountIds && transferScopeAccountIds.length > 0
          ? transferScopeAccountIds
          : undefined;

    // ---- The categorized population, value-partitioned (B1-B4) ----
    const valueParams: (string | string[] | number)[] = [userId, endDate];
    if (bucket === "week") valueParams.push(weekTruncOffsetDays(weekStartsOn));
    const valueOffsetParam = `$${valueParams.length}`;
    const valueBucketStart = bucketStartSql(
      bucket,
      "t.transaction_date",
      valueOffsetParam,
    );
    const valuePostingFilter: {
      -readonly [K in keyof PostingFilter]: PostingFilter[K];
    } = { user: "$1", to: "$2" };
    valueParams.push(tagKey);
    const valueKeyParam = `$${valueParams.length}`;
    valueParams.push(defaultCurrency);
    const valueCurrencyParam = `$${valueParams.length}`;

    let valueQuery = `
      WITH tagged_base AS (
        SELECT
          ${valueBucketStart} as period_start,
          t.currency_code,
          ${rateBasisColumnsSql(valueCurrencyParam)},
          CASE WHEN ${matchesIncomeExpenseSide("c", "COALESCE(ts.amount, t.amount)", IncomeExpenseSide.Income)} THEN COALESCE(ts.amount, t.amount) ELSE 0 END as income,
          CASE WHEN ${matchesIncomeExpenseSide("c", "COALESCE(ts.amount, t.amount)", IncomeExpenseSide.Expense)} THEN -COALESCE(ts.amount, t.amount) ELSE 0 END as expenses,
          ${tagValuesArrayExpr("t", "ts", valueKeyParam)} as tag_values
        FROM transactions t
        LEFT JOIN transaction_splits ts ON ts.transaction_id = t.id
        LEFT JOIN categories c ON c.id = COALESCE(ts.category_id, t.category_id)
        LEFT JOIN accounts a ON a.id = t.account_id
        WHERE t.user_id = $1
          AND t.transaction_date <= $2
          AND ${INVESTMENT_EXCLUSION}
        AND ${incomeExpensePostingScope("t", "ts")}
    `;

    if (startDate) {
      valueQuery += ` AND t.transaction_date >= $${valueParams.length + 1}`;
      valuePostingFilter.from = `$${valueParams.length + 1}`;
      valueParams.push(startDate);
    }
    if (accountIds && accountIds.length > 0) {
      valueQuery += ` AND t.account_id = ANY($${valueParams.length + 1}::uuid[])`;
      valuePostingFilter.accountIds = `$${valueParams.length + 1}`;
      valueParams.push(accountIds);
    }
    // The category group filter, as the All query applies it, so the value
    // buckets still add up to the All bucket.
    let valuePostingGroupFilter = "";
    if (groupFilter) {
      const groupParam = `$${valueParams.length + 1}`;
      valueQuery += ` AND ${categoryGroupFilterSql("COALESCE(ts.category_id, t.category_id)", groupParam, groupFilter)}`;
      valuePostingGroupFilter = ` AND p.category_id = ANY(${groupParam}::uuid[])`;
      valueParams.push(groupFilter.categoryIds);
    }

    // The All bucket holds the investment postings (spec 9.3); a posting has
    // no tag, so it falls into the untagged bucket here and the buckets still
    // add up to the All bucket.
    const postingBucketStart = bucketStartSql(
      bucket,
      "p.transaction_date",
      valueOffsetParam,
    );
    valueQuery += `
        UNION ALL
        SELECT
          ${postingBucketStart} as period_start,
          p.currency_code,
          ${rateBasisColumnsSql(valueCurrencyParam, "p")},
          CASE WHEN ${matchesIncomeExpenseSide("c", "p.amount", IncomeExpenseSide.Income)} THEN p.amount ELSE 0 END as income,
          CASE WHEN ${matchesIncomeExpenseSide("c", "p.amount", IncomeExpenseSide.Expense)} THEN -p.amount ELSE 0 END as expenses,
          NULL::text[] as tag_values
        FROM ${investmentCategoryPostingsSql()} p
        JOIN categories c ON c.id = p.category_id AND c.user_id = p.user_id
        WHERE ${postingFilterSql("p", valuePostingFilter)}${valuePostingGroupFilter}
      )
      SELECT
        tb.period_start,
        tb.currency_code,
        tb.tx_date,
        tb.own_rate,
        tv.value,
        SUM(tb.income) as income,
        SUM(tb.expenses) as expenses
      FROM tagged_base tb
      CROSS JOIN UNNEST(COALESCE(tb.tag_values, ARRAY[NULL]::text[])) AS tv(value)
      GROUP BY tb.period_start, tb.currency_code, tb.tx_date, tb.own_rate, tv.value
    `;

    const valueRows: RawTagValuePeriodAggregate[] = await withScopedDb(
      this.dataSource,
      (m) => m.query(valueQuery, valueParams),
    );

    // ---- Tagged transfer flows (section 3, INV-REPORT-003) ----
    //
    // Two separate queries, not one `is_transfer = true OR transfer_account_id
    // IS NOT NULL` predicate over a single splits-joined query: a whole
    // (non-split) transfer and a split transfer leg are never the same row
    // (`transaction-analytics.service.ts`'s `getTransfersByAccount` reads both,
    // in two queries; splits carry their own transfer flag instead of
    // the parent's), and a query that joins `transaction_splits` is never
    // exempt from the split-aware investment exclusion by merely mentioning
    // `is_transfer = true` (`investment-filter.guard.spec.ts`'s "never exempts
    // a query that joins split rows" -- the regression that slipped through
    // once at `monthly-category-breakdown.service.ts`, re-audit F-GUARD-001).
    // The flows are grouped by the same period start as the value query so a
    // bar can carry its own tagged flows; the week offset is bound only when
    // a week bucket references it (see the base query).
    const wholeFlowParams: (string | string[] | number)[] = [
      userId,
      endDate,
      tagKey,
    ];
    const wholeFlowKeyParam = `$${wholeFlowParams.length}`;
    if (bucket === "week") {
      wholeFlowParams.push(weekTruncOffsetDays(weekStartsOn));
    }
    const wholeFlowBucketStart = bucketStartSql(
      bucket,
      "t.transaction_date",
      `$${wholeFlowParams.length}`,
    );
    wholeFlowParams.push(defaultCurrency);
    const wholeFlowCurrencyParam = `$${wholeFlowParams.length}`;

    // The other leg of a whole transfer, joined only when the flows are scoped:
    // `linked_transaction_id` names at most one row, so the join never
    // multiplies a leg.
    const counterpartJoin = flowScopeIds
      ? "LEFT JOIN transactions lt ON lt.id = t.linked_transaction_id"
      : "";

    let wholeFlowQuery = `
      WITH transfer_rows AS (
        SELECT
          ${wholeFlowBucketStart} as period_start,
          t.currency_code,
          ${rateBasisColumnsSql(wholeFlowCurrencyParam, "t", ownTransferLegs(userId, "$1"))},
          t.amount as leg_amount,
          t.amount_is_provisional as leg_is_provisional,
          ${transactionTagValuesArrayExpr("t", wholeFlowKeyParam)} as tag_values
        FROM transactions t
        LEFT JOIN accounts a ON a.id = t.account_id
        ${counterpartJoin}
        WHERE t.user_id = $1
          AND t.transaction_date <= $2
          AND (t.status IS NULL OR t.status != 'VOID')
          AND t.parent_transaction_id IS NULL
          AND ${INVESTMENT_EXCLUSION_NO_SPLITS}
          AND t.is_transfer = true
    `;

    if (startDate) {
      wholeFlowQuery += ` AND t.transaction_date >= $${wholeFlowParams.length + 1}`;
      wholeFlowParams.push(startDate);
    }
    if (flowScopeIds) {
      const accountsParam = `$${wholeFlowParams.length + 1}::uuid[]`;
      wholeFlowParams.push(flowScopeIds);
      // A transfer whose other leg is also inside the chosen accounts moves no
      // money into or out of the scope (spec 10.8). The counterpart is joined
      // in the CTE below (`counterpartJoin`); a leg with no visible
      // counterpart (unlinked, or hidden by RLS) joins nothing and still counts.
      wholeFlowQuery += `
          AND t.account_id = ANY(${accountsParam})
          AND (lt.id IS NULL OR NOT (lt.account_id = ANY(${accountsParam})))`;
    }
    // A transfer leg's own category, under the window's group filter.
    if (groupFilter) {
      wholeFlowQuery += ` AND ${categoryGroupFilterSql("t.category_id", `$${wholeFlowParams.length + 1}`, groupFilter)}`;
      wholeFlowParams.push(groupFilter.categoryIds);
    }

    wholeFlowQuery += `
      )
      SELECT
        tr.period_start,
        tv.value,
        tr.currency_code,
        tr.tx_date,
        tr.own_rate,
        SUM(CASE WHEN tr.leg_amount > 0 THEN tr.leg_amount ELSE 0 END) as inflow,
        SUM(CASE WHEN tr.leg_amount < 0 THEN ABS(tr.leg_amount) ELSE 0 END) as outflow,
        COUNT(*) FILTER (WHERE tr.leg_is_provisional = true) as provisional_count
      FROM transfer_rows tr
      CROSS JOIN UNNEST(tr.tag_values) AS tv(value)
      GROUP BY tr.period_start, tv.value, tr.currency_code, tr.tx_date, tr.own_rate
    `;

    const splitFlowParams: (string | string[] | number)[] = [
      userId,
      endDate,
      tagKey,
    ];
    const splitFlowKeyParam = `$${splitFlowParams.length}`;
    if (bucket === "week") {
      splitFlowParams.push(weekTruncOffsetDays(weekStartsOn));
    }
    const splitFlowBucketStart = bucketStartSql(
      bucket,
      "t.transaction_date",
      `$${splitFlowParams.length}`,
    );
    splitFlowParams.push(defaultCurrency);
    const splitFlowCurrencyParam = `$${splitFlowParams.length}`;

    let splitFlowQuery = `
      WITH transfer_rows AS (
        SELECT
          ${splitFlowBucketStart} as period_start,
          t.currency_code,
          ${rateBasisColumnsSql(splitFlowCurrencyParam, "t", ownTransferLegs(userId, "$1", "ts"))},
          ts.amount as leg_amount,
          ${tagValuesArrayExpr("t", "ts", splitFlowKeyParam)} as tag_values
        FROM transactions t
        JOIN transaction_splits ts ON ts.transaction_id = t.id
        LEFT JOIN accounts a ON a.id = t.account_id
        WHERE t.user_id = $1
          AND t.transaction_date <= $2
          AND (t.status IS NULL OR t.status != 'VOID')
          AND t.parent_transaction_id IS NULL
          AND ${INVESTMENT_EXCLUSION}
          AND ts.transfer_account_id IS NOT NULL
    `;

    if (startDate) {
      splitFlowQuery += ` AND t.transaction_date >= $${splitFlowParams.length + 1}`;
      splitFlowParams.push(startDate);
    }
    if (flowScopeIds) {
      const accountsParam = `$${splitFlowParams.length + 1}::uuid[]`;
      splitFlowParams.push(flowScopeIds);
      // Same internal-transfer rule as the whole-transfer query (spec 10.8).
      splitFlowQuery += `
          AND t.account_id = ANY(${accountsParam})
          AND NOT (ts.transfer_account_id = ANY(${accountsParam}))`;
    }
    if (groupFilter) {
      splitFlowQuery += ` AND ${categoryGroupFilterSql("ts.category_id", `$${splitFlowParams.length + 1}`, groupFilter)}`;
      splitFlowParams.push(groupFilter.categoryIds);
    }

    splitFlowQuery += `
      )
      SELECT
        tr.period_start,
        tv.value,
        tr.currency_code,
        tr.tx_date,
        tr.own_rate,
        SUM(CASE WHEN tr.leg_amount > 0 THEN tr.leg_amount ELSE 0 END) as inflow,
        SUM(CASE WHEN tr.leg_amount < 0 THEN ABS(tr.leg_amount) ELSE 0 END) as outflow
      FROM transfer_rows tr
      CROSS JOIN UNNEST(tr.tag_values) AS tv(value)
      GROUP BY tr.period_start, tv.value, tr.currency_code, tr.tx_date, tr.own_rate
    `;

    const [wholeFlowRows, splitFlowRows]: RawTagFlowAggregate[][] =
      await withScopedDb(this.dataSource, async (m) => [
        await m.query(wholeFlowQuery, wholeFlowParams),
        await m.query(splitFlowQuery, splitFlowParams),
      ]);
    const flowRows = [...wholeFlowRows, ...splitFlowRows];
    // A value row and a flow row of one (value, period, currency) are two
    // groups, each left out whole when a day of it has no rate.
    const tagRows: RawRateBasis[] = [...valueRows, ...flowRows];
    const groupOf = (row: RawRateBasis): string => {
      const r = row as RawTagValuePeriodAggregate | RawTagFlowAggregate;
      return `${"income" in r ? "v" : "f"}|${r.value ?? ""}|${r.period_start}|${r.currency_code}`;
    };
    const convert = wholeGroups(
      tagRows,
      await this.currencyService.buildConverter(tagRows, defaultCurrency),
      groupOf,
      (row) => {
        const r = row as RawTagValuePeriodAggregate | RawTagFlowAggregate;
        return "income" in r
          ? [
              toMoneyNumber(r.income, MONEY_SCALE),
              toMoneyNumber(r.expenses, MONEY_SCALE),
            ]
          : [
              toMoneyNumber(r.inflow, MONEY_SCALE),
              toMoneyNumber(r.outflow, MONEY_SCALE),
            ];
      },
    );

    // ---- Assemble one bucket per discovered value, plus the untagged bucket ----
    const rowsByValue = new Map<string, RawTagValuePeriodAggregate[]>();
    for (const row of valueRows) {
      const key = row.value ?? UNTAGGED_TAG_BUCKET_ID;
      const list = rowsByValue.get(key);
      if (list) list.push(row);
      else rowsByValue.set(key, [row]);
    }

    const flowsByValue = new Map<string, RawTagFlowAggregate[]>();
    for (const row of flowRows) {
      const list = flowsByValue.get(row.value);
      if (list) list.push(row);
      else flowsByValue.set(row.value, [row]);
    }

    const discoveredValues = new Set<string>();
    for (const key of rowsByValue.keys()) {
      if (key !== UNTAGGED_TAG_BUCKET_ID) discoveredValues.add(key);
    }
    for (const key of flowsByValue.keys()) discoveredValues.add(key);

    const orderedValues = [...discoveredValues].sort((a, b) =>
      a.localeCompare(b),
    );
    orderedValues.push(UNTAGGED_TAG_BUCKET_ID);

    return orderedValues.map((value) =>
      this.buildTagBucket(
        value,
        rowsByValue.get(value) ?? [],
        flowsByValue.get(value) ?? [],
        bucket,
        startDate,
        endDate,
        weekStartsOn,
        convert,
        places,
        allPeriods,
      ),
    );
  }

  /** One value (or the untagged) bucket, assembled from its own rows. */
  private buildTagBucket(
    value: string,
    rows: RawTagValuePeriodAggregate[],
    flowRows: RawTagFlowAggregate[],
    bucket: IncomeExpenseBucket,
    startDate: string | undefined,
    endDate: string,
    weekStartsOn: WeekStartsOn,
    convert: ReportConverter,
    places: number,
    allPeriods: ReadonlyMap<string, IncomeExpensePeriodAggregates>,
  ): IncomeExpenseTagBucket {
    const { data, totals, missingCurrencies, excludedCount } =
      this.summarizePeriodRows(
        rows,
        bucket,
        startDate,
        endDate,
        weekStartsOn,
        convert,
        places,
        flowRows.map((row) => row.period_start),
      );

    const missing = new Set(missingCurrencies);
    let flowExcludedCount = 0;
    // The provisional legs inside the flows that converted (design section
    // 8); a leg lies in one flow row of this value, so the rows' counts add.
    let provisionalCount = 0;
    // A flow aggregate split by day counts once (see `ConversionGaps.record`).
    const flowGapGroups = new Set<string>();
    const flowsByPeriod = new Map<
      string,
      { inflows: FxAggregate; outflows: FxAggregate }
    >();

    for (const row of flowRows) {
      const inflow = convert(toMoneyNumber(row.inflow, MONEY_SCALE), row);
      const outflow = convert(toMoneyNumber(row.outflow, MONEY_SCALE), row);
      if (inflow === null || outflow === null) {
        missing.add(row.currency_code);
        const group = `${row.period_start}|${row.currency_code}`;
        if (!flowGapGroups.has(group)) {
          flowGapGroups.add(group);
          flowExcludedCount += 1;
        }
        continue;
      }
      provisionalCount += Number(row.provisional_count) || 0;
      const key = periodKeyForStart(row.period_start, bucket);
      const entry = flowsByPeriod.get(key) ?? {
        inflows: new FxAggregate(),
        outflows: new FxAggregate(),
      };
      entry.inflows.addConverted(inflow);
      entry.outflows.addConverted(outflow);
      flowsByPeriod.set(key, entry);
    }

    // Every period carries its own flows (zero when nothing happened), each
    // the single rounding of its converted rows, and the window figures below
    // are the sum of exactly these, so a bar can never disagree with the total
    // (I8 of docs/specs/report-tag-key-breakdown.md, a definition this report
    // keeps over rule 4 of docs/specs/report-rounding-and-aggregation.md).
    const periodData: IncomeExpenseTagPeriodItem[] = data.map((item) => {
      const flows = flowsByPeriod.get(item.period);
      const all = allPeriods.get(item.period);
      // The period's Balance with this bucket's flows (spec section 10.9 of
      // docs/specs/report-tag-key-breakdown.md): the All income plus the
      // tagged inflows, less the All expenses and the tagged outflows, the four
      // aggregates folded before it is read, and its percentage over what came
      // in divided from the unrounded figures. Built on the page from the four
      // readings, it could sit a unit off (issue #2413).
      const received = FxAggregate.sum([
        all?.income ?? new FxAggregate(),
        flows?.inflows ?? new FxAggregate(),
      ]);
      const paid = FxAggregate.sum([
        all?.expenses ?? new FxAggregate(),
        flows?.outflows ?? new FxAggregate(),
      ]);
      const balance = FxAggregate.difference(received, paid);
      return {
        ...item,
        taggedInflows: flows?.inflows.knownSubtotalAt(places) ?? 0,
        taggedOutflows: flows?.outflows.knownSubtotalAt(places) ?? 0,
        balance: balance.knownSubtotalAt(places),
        balancePercent:
          received.knownSubtotalAt(places) > 0
            ? roundToDecimals(
                (balance.unroundedSubtotal / received.unroundedSubtotal) * 100,
                2,
              )
            : null,
      };
    });

    const excludedCountTotal = excludedCount + flowExcludedCount;
    // A currency missing only from the tagged-flow figures still leaves this
    // bucket's totals unknowable (I4): the reader learns it at the bucket
    // level, not only on the one figure that happened to hit the gap.
    const totalsComplete = excludedCountTotal === 0;
    const bucketTotals = totalsComplete
      ? totals
      : { ...totals, income: null, expenses: null, net: null };

    return {
      value,
      isUntagged: value === UNTAGGED_TAG_BUCKET_ID,
      data: periodData,
      totals: bucketTotals,
      // Exact at `places`: each period's flow is already a figure there.
      taggedInflows: sumMoney(
        periodData.map((item) => item.taggedInflows),
        places,
      ),
      taggedOutflows: sumMoney(
        periodData.map((item) => item.taggedOutflows),
        places,
      ),
      missingCurrencies: [...missing].sort(),
      excludedCount: excludedCountTotal,
      provisionalCount,
    };
  }
}
