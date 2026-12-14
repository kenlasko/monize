import { assetValueChangeExclusionSql } from "../common/asset-value-change-filter.util";
import { Injectable } from "@nestjs/common";
import { DataSource } from "typeorm";
import { withScopedDb } from "../common/db/scoped-db";
import { Category } from "../categories/entities/category.entity";
import { UserPreference } from "../users/entities/user-preference.entity";
import {
  ConversionGaps,
  RATE_BASIS_GROUP_BY,
  RawRateBasis,
  ReportCurrencyService,
  wholeGroups,
  rateBasisColumnsSql,
} from "./report-currency.service";
import { FxConversion } from "../common/fx-conversion";
import { currentTaxYear, taxYearRange } from "./tax-year";
import { RawTaxRow, summarizeTaxRows } from "./tax-summary-query";
import { ownTransferLegs } from "./transfer-rate-sql";
import {
  reachedTransactionIdSql,
  reachingWarrantyJoinSql,
} from "../attachments/attachment-parent";
import { primaryAttachmentSql } from "../attachments/primary-attachment.util";
import { FxAggregate } from "../common/fx-aggregate";
import {
  TaxSummaryResponse,
  RecurringExpensesResponse,
  RecurringExpenseItem,
  BillPaymentHistoryResponse,
  BillPaymentItem,
  MonthlyBillTotal,
} from "./dto";
import {
  DEFAULT_RECURRING_EXPENSE_RANGE,
  type RecurringExpenseRange,
} from "./dto/recurring-expenses.dto";
import {
  classifyFrequency,
  recurringMonthCount,
  recurringWindowStart,
} from "./recurring-expense-window";
import {
  formatDateYMD,
  formatDateYMDLocal,
  localDateForColumn,
  todayYMD,
} from "../common/date-utils";
import { MONEY_SCALE, sumMoney, toMoneyNumber } from "../common/round.util";
import { reportFigure } from "../common/report-figure";
import {
  investmentCategoryPostingsSql,
  postingFilterSql,
} from "../common/investment-category-postings";
import {
  investmentExclusionSql,
  investmentLinkedSplitExclusion,
  reportableTransactionAmountSql,
} from "../common/investment-filter.util";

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
const INVESTMENT_EXCLUSION_NO_SPLITS = investmentExclusionSql({
  accountAlias: "a",
  transactionAlias: "t",
});

/**
 * Recurrence and bill matching read one row per payment and never join splits,
 * so the embedded investment or transfer part of a split parent comes out of the
 * amount rather than out of the row -- and the amount is derived once, not per
 * joined split line, so one payment stays one occurrence (branch audit
 * F-RPT-001).
 */
const REPORTABLE_TX_AMOUNT = reportableTransactionAmountSql(
  "t",
  "payment_split",
  { excludeAssetValueChanges: true },
);

/**
 * A split parent's ordinary lines as JSON (`[{ categoryId, amount }]`), so an
 * estimated bill can be matched on the line in its category, as its estimate
 * reads it (issue #2096). NULL for a plain row.
 */
const SPLIT_CATEGORY_LINES = `CASE WHEN t.is_split = true THEN (
          SELECT json_agg(json_build_object('categoryId', bl.category_id, 'amount', bl.amount))
            FROM transaction_splits bl
           WHERE bl.transaction_id = t.id
             AND bl.transfer_account_id IS NULL
             AND ${investmentLinkedSplitExclusion("bl")}
             AND ${assetValueChangeExclusionSql("t", "bl")}
        ) END`;

/**
 * The same two halves of the predicate for the history subquery's own aliases
 * (`h`, `ha`), so the history start the recurring estimate is measured against
 * counts exactly the rows the analysis counts.
 */
const HISTORY_INVESTMENT_EXCLUSION_NO_SPLITS = investmentExclusionSql({
  accountAlias: "ha",
  transactionAlias: "h",
});
const HISTORY_REPORTABLE_TX_AMOUNT = reportableTransactionAmountSql(
  "h",
  "history_split",
  { excludeAssetValueChanges: true },
);

/**
 * The tags a Tax Summary row carries, as a text array: its transaction's and,
 * when `splitAlias` names a split line, the line's own (the report tag
 * filter's rule, `tagFilterExistsSql`, so a register drill shows the same
 * rows; a transfer's other leg is not read). A category's tax form line that
 * requires tags counts the row only when it carries one of them (issue
 * #3021). The aliases are the query's own, never user input.
 */
function rowTagIdsSql(transactionAlias: string, splitAlias?: string): string {
  const own = `SELECT tt.tag_id FROM transaction_tags tt WHERE tt.transaction_id = ${transactionAlias}.id`;
  const split = splitAlias
    ? ` UNION SELECT stt.tag_id FROM transaction_split_tags stt WHERE stt.transaction_split_id = ${splitAlias}.id`
    : "";
  return `ARRAY(${own}${split})::text[]`;
}

/**
 * The tags an investment posting carries: those of its settlement row (the
 * linked cash row, or an embedded line's split parent) and of the split line
 * it settles through (issue #3021). A reinvestment, which moved no cash, has
 * none. The alias is the query's own, never user input.
 */
function postingTagIdsSql(postingAlias: string): string {
  // A lookup of the posting's own row by id for its settlement links, so it
  // includes VOID: the postings themselves already leave a VOID row out.
  const row = `(SELECT pit.transaction_id, pit.transaction_split_id,
                  COALESCE(pit.transaction_id, ps.transaction_id) AS settlement_id
             FROM investment_transactions pit
             LEFT JOIN transaction_splits ps ON ps.id = pit.transaction_split_id
            WHERE pit.id = ${postingAlias}.investment_transaction_id)`;
  return `ARRAY(
    SELECT tt.tag_id FROM ${row} s
      JOIN transaction_tags tt ON tt.transaction_id = s.settlement_id
    UNION
    SELECT stt.tag_id FROM ${row} s
      JOIN transaction_split_tags stt ON stt.transaction_split_id = s.transaction_split_id
  )::text[]`;
}

/**
 * The payee an investment posting is paid to: its settlement row's (the
 * linked cash row, or an embedded line's split parent), as its tags are
 * (issue #3044). A reinvestment, which moved no cash, has none. The alias is
 * the query's own, never user input.
 */
function postingPayeeIdSql(postingAlias: string): string {
  // A lookup of the posting's own row by id for its settlement link, so it
  // includes VOID: the postings themselves already leave a VOID row out.
  return `(SELECT st.payee_id::text
             FROM investment_transactions pit
             LEFT JOIN transaction_splits ps ON ps.id = pit.transaction_split_id
             JOIN transactions st
               ON st.id = COALESCE(pit.transaction_id, ps.transaction_id)
            WHERE pit.id = ${postingAlias}.investment_transaction_id)`;
}

@Injectable()
export class TaxRecurringReportsService {
  constructor(
    private dataSource: DataSource,
    private currencyService: ReportCurrencyService,
  ) {}

  /**
   * The Tax Summary for tax year `year` (the calendar year it starts in), or
   * for the one `today` falls in when `year` is omitted.
   */
  async getTaxSummary(
    userId: string,
    year: number | undefined,
    today: string = todayYMD(),
  ): Promise<TaxSummaryResponse> {
    const defaultCurrency =
      await this.currencyService.getDefaultCurrency(userId);
    // Every figure leaves rounded once at the reporting currency's places
    // (docs/specs/report-rounding-and-aggregation.md section 6).
    const places = await this.currencyService.getReportPlaces(defaultCurrency);

    // The tax year runs from the user's start month and day (section 4 of
    // docs/specs/category-tax-groups.md); 1 January when unset.
    const preference = await withScopedDb(this.dataSource, (m) =>
      m.findOne(UserPreference, { where: { userId } }),
    );
    const start = [
      preference?.taxYearStartMonth,
      preference?.taxYearStartDay,
    ] as const;
    const taxYear = taxYearRange(
      year ?? currentTaxYear(today, ...start),
      ...start,
    );
    const { startDate, endDate } = taxYear;

    // Receipt coverage: one aggregate over the attachments a transaction
    // reaches (its own, or a linked warranty's; the scan original hidden), the
    // `has:attachment` rule of attachment-parent.ts, joined to every branch.
    // The set is scanned uncorrelated, so it carries its own owner predicate
    // on the attachment and on the warranty it reaches through: row-level
    // security is defence in depth, and RLS_MODE=off is the default
    // (docs/row-level-security-contract.md).
    const attached = `(
        SELECT DISTINCT ${reachedTransactionIdSql("ta", "w")} AS transaction_id
          FROM transaction_attachments ta
          LEFT JOIN warranties w
            ON ${reachingWarrantyJoinSql("ta", "w")} AND w.user_id = $1
         WHERE ta.user_id = $1
           AND ${primaryAttachmentSql("ta")}
      )`;

    const query = `
      WITH attached AS ${attached}
      SELECT
        COALESCE(ts.category_id, t.category_id) as category_id,
        t.currency_code,
        ${rateBasisColumnsSql("$4")},
        COALESCE(ts.amount, t.amount) as amount,
        t.id as transaction_id,
        (att.transaction_id IS NOT NULL) as has_attachment,
        false as transfer_leg,
        false as transfer_uncounted,
        ${rowTagIdsSql("t", "ts")} as tag_ids,
        t.payee_id::text as payee_id
      FROM transactions t
      LEFT JOIN transaction_splits ts ON ts.transaction_id = t.id
      LEFT JOIN accounts a ON a.id = t.account_id
      LEFT JOIN attached att ON att.transaction_id = t.id
      WHERE t.user_id = $1
        AND t.transaction_date >= $2
        AND t.transaction_date <= $3
        AND t.is_transfer = false
        AND (t.status IS NULL OR t.status != 'VOID')
        AND t.parent_transaction_id IS NULL
        AND ${INVESTMENT_EXCLUSION}
        AND ${assetValueChangeExclusionSql("t", "ts")}
        AND (ts.transfer_account_id IS NULL OR ts.id IS NULL)
      UNION ALL
      -- The categorized charges and distributions of investment transactions,
      -- whose cash rows are excluded above by linkage
      -- (docs/specs/investment-charges.md section 9.3, INV-CHARGE-005). They
      -- count in the amounts and in neither coverage count.
      SELECT
        p.category_id,
        p.currency_code,
        ${rateBasisColumnsSql("$4", "p")},
        p.amount,
        NULL::uuid as transaction_id,
        false as has_attachment,
        false as transfer_leg,
        false as transfer_uncounted,
        ${postingTagIdsSql("p")} as tag_ids,
        ${postingPayeeIdSql("p")} as payee_id
      FROM ${investmentCategoryPostingsSql()} p
      WHERE ${postingFilterSql("p", { user: "$1", from: "$2", to: "$3" })}
      UNION ALL
      -- CT-7: a transfer counts once, on its outgoing (negative) leg, and only
      -- when that leg's category is tax-included. Under a DEDUCTIBLE or CREDIT
      -- category it counts only when it moves money from an account that is
      -- not tax-advantaged into one of the owner's that is: a leg leaving a
      -- tax-advantaged account (a withdrawal, or a move between two of them)
      -- is never read, and one into an unflagged account, or into an account
      -- of somebody else's (a cross-owner transfer, whose other side may not be
      -- visible), comes back as transfer_uncounted so the report can say how
      -- many it left out. A whole transfer row reaches its other account
      -- through its linked row: a plain transfer's mirror leg, or the split
      -- parent a counterpart row links to ...
      SELECT
        t.category_id,
        t.currency_code,
        ${rateBasisColumnsSql("$4", "t", ownTransferLegs(userId, "$1"))},
        t.amount,
        t.id as transaction_id,
        (att.transaction_id IS NOT NULL) as has_attachment,
        true as transfer_leg,
        (tc.tax_treatment IN ('DEDUCTIBLE', 'CREDIT')
          AND COALESCE(da.is_tax_advantaged, false) = false) as transfer_uncounted,
        ${rowTagIdsSql("t")} as tag_ids,
        t.payee_id::text as payee_id
      FROM transactions t
      JOIN categories tc ON tc.id = t.category_id AND tc.tax_include = true
      LEFT JOIN accounts a ON a.id = t.account_id
      LEFT JOIN transactions lt ON lt.id = t.linked_transaction_id
        AND lt.user_id = $1
      LEFT JOIN accounts da ON da.id = lt.account_id AND da.user_id = $1
      LEFT JOIN attached att ON att.transaction_id = t.id
      WHERE t.user_id = $1
        AND t.transaction_date >= $2
        AND t.transaction_date <= $3
        AND t.is_transfer = true
        AND t.amount < 0
        AND (tc.tax_treatment IS NULL
          OR tc.tax_treatment NOT IN ('DEDUCTIBLE', 'CREDIT')
          OR COALESCE(a.is_tax_advantaged, false) = false)
        AND (t.status IS NULL OR t.status != 'VOID')
        AND t.parent_transaction_id IS NULL
        AND ${INVESTMENT_EXCLUSION_NO_SPLITS}
        AND ${assetValueChangeExclusionSql("t")}
      UNION ALL
      -- ... or a split's transfer line, counted on its parent's account and
      -- register transaction, at the line's own amount (INV-REPORT-006). Its
      -- own account is the parent's, its other account the line's
      -- transfer_account_id; the same tax-advantaged rule applies.
      SELECT
        ts.category_id,
        t.currency_code,
        ${rateBasisColumnsSql("$4", "t", ownTransferLegs(userId, "$1", "ts"))},
        ts.amount,
        t.id as transaction_id,
        (att.transaction_id IS NOT NULL) as has_attachment,
        true as transfer_leg,
        (tc.tax_treatment IN ('DEDUCTIBLE', 'CREDIT')
          AND COALESCE(da.is_tax_advantaged, false) = false) as transfer_uncounted,
        ${rowTagIdsSql("t", "ts")} as tag_ids,
        t.payee_id::text as payee_id
      FROM transactions t
      JOIN transaction_splits ts ON ts.transaction_id = t.id
      JOIN categories tc ON tc.id = ts.category_id AND tc.tax_include = true
      LEFT JOIN accounts a ON a.id = t.account_id
      LEFT JOIN accounts da ON da.id = ts.transfer_account_id
        AND da.user_id = $1
      LEFT JOIN attached att ON att.transaction_id = t.id
      WHERE t.user_id = $1
        AND t.transaction_date >= $2
        AND t.transaction_date <= $3
        AND ts.transfer_account_id IS NOT NULL
        AND ts.amount < 0
        AND (tc.tax_treatment IS NULL
          OR tc.tax_treatment NOT IN ('DEDUCTIBLE', 'CREDIT')
          OR COALESCE(a.is_tax_advantaged, false) = false)
        AND (t.status IS NULL OR t.status != 'VOID')
        AND t.parent_transaction_id IS NULL
        AND ${INVESTMENT_EXCLUSION}
        AND ${assetValueChangeExclusionSql("t", "ts")}
    `;

    const allRows: RawTaxRow[] = await withScopedDb(this.dataSource, (m) =>
      m.query(query, [userId, startDate, endDate, defaultCurrency]),
    );
    const categories = await withScopedDb(this.dataSource, (m) =>
      m.getRepository(Category).find({ where: { userId } }),
    );
    const summary = await summarizeTaxRows(
      this.dataSource,
      userId,
      allRows,
      new Map(categories.map((c) => [c.id, c])),
      defaultCurrency,
      places,
      (rows) => this.currencyService.buildConverter(rows, defaultCurrency),
    );
    return { taxYear, currency: defaultCurrency, ...summary };
  }

  async getRecurringExpenses(
    userId: string,
    minOccurrences: number = 3,
    range: RecurringExpenseRange = DEFAULT_RECURRING_EXPENSE_RANGE,
  ): Promise<RecurringExpensesResponse> {
    const defaultCurrency =
      await this.currencyService.getDefaultCurrency(userId);
    const places = await this.currencyService.getReportPlaces(defaultCurrency);

    const now = localDateForColumn(todayYMD());
    const endDate = formatDateYMDLocal(now);
    // `all` has no lower bound: $2 is NULL and the predicate always holds.
    const startDate = recurringWindowStart(range, endDate);

    // A foreign group is split by the day it was struck on so each part
    // converts at that day's rate; the occurrence threshold is still judged
    // over the whole (payee, category, currency) group, by the window sum.
    const query = `
      SELECT * FROM (
      SELECT
        t.payee_id,
        LOWER(TRIM(COALESCE(p.name, t.payee_name))) as payee_name_normalized,
        COALESCE(p.name, t.payee_name) as payee_name,
        c.name as category_name,
        t.currency_code,
        ${rateBasisColumnsSql("$5")},
        COUNT(*)::int as occurrences,
        SUM(COUNT(*)) OVER (
          PARTITION BY t.payee_id, LOWER(TRIM(COALESCE(p.name, t.payee_name))), COALESCE(p.name, t.payee_name), c.name, t.currency_code
        ) as group_occurrences,
        -- The whole group's total, so the payee's rows arrive in the order its
        -- groups always did and the first one seen names it.
        -- abs-after-net: rows are expenses only (WHERE amount < 0 below)
        SUM(SUM(ABS(${REPORTABLE_TX_AMOUNT}))) OVER (
          PARTITION BY t.payee_id, LOWER(TRIM(COALESCE(p.name, t.payee_name))), COALESCE(p.name, t.payee_name), c.name, t.currency_code
        ) as group_total,
        -- abs-after-net: rows are expenses only (WHERE amount < 0 below)
        SUM(ABS(${REPORTABLE_TX_AMOUNT})) as total_amount,
        MAX(t.transaction_date) as last_transaction_date,
        (
          SELECT TO_CHAR(MIN(h.transaction_date), 'YYYY-MM-DD')
          FROM transactions h
          LEFT JOIN accounts ha ON ha.id = h.account_id
          WHERE h.user_id = $1
            AND h.transaction_date <= $3
            AND ${HISTORY_REPORTABLE_TX_AMOUNT} < 0
            AND h.is_transfer = false
            AND (h.status IS NULL OR h.status != 'VOID')
            AND h.parent_transaction_id IS NULL
            AND ${HISTORY_INVESTMENT_EXCLUSION_NO_SPLITS}
        ) as history_start
      FROM transactions t
      LEFT JOIN payees p ON p.id = t.payee_id
      LEFT JOIN categories c ON c.id = t.category_id
      LEFT JOIN accounts a ON a.id = t.account_id
      WHERE t.user_id = $1
        AND ($2::date IS NULL OR t.transaction_date >= $2::date)
        AND t.transaction_date <= $3
        AND ${REPORTABLE_TX_AMOUNT} < 0
        AND t.is_transfer = false
        AND (t.status IS NULL OR t.status != 'VOID')
        AND t.parent_transaction_id IS NULL
        AND ${INVESTMENT_EXCLUSION_NO_SPLITS}
        AND (COALESCE(p.name, t.payee_name) IS NOT NULL AND TRIM(COALESCE(p.name, t.payee_name)) != '')
      GROUP BY t.payee_id, LOWER(TRIM(COALESCE(p.name, t.payee_name))), COALESCE(p.name, t.payee_name), c.name, t.currency_code, ${RATE_BASIS_GROUP_BY}
      ) grouped
      WHERE grouped.group_occurrences >= $4
      ORDER BY grouped.group_total DESC, grouped.total_amount DESC
    `;

    interface RawRecurring extends RawRateBasis {
      payee_id: string | null;
      payee_name_normalized: string;
      payee_name: string;
      category_name: string | null;
      occurrences: number;
      total_amount: string;
      last_transaction_date: Date;
      /** The user's first spending row on or before the end date. */
      history_start: string | null;
    }

    const rawResults: RawRecurring[] = await withScopedDb(
      this.dataSource,
      (m) =>
        m.query(query, [
          userId,
          startDate,
          endDate,
          minOccurrences,
          defaultCurrency,
        ]),
    );
    const convert = wholeGroups(
      rawResults,
      await this.currencyService.buildConverter(rawResults, defaultCurrency),
      (row) =>
        `${row.payee_id ?? ""}|${row.payee_name_normalized}|${row.payee_name}|${row.category_name ?? ""}|${row.currency_code}`,
      (row) => [toMoneyNumber(row.total_amount, MONEY_SCALE)],
    );

    const payeeMerged = new Map<
      string,
      {
        payeeName: string;
        payeeId: string | null;
        occurrences: number;
        totalAmount: FxAggregate;
        lastTransactionDate: Date;
        categoryName: string | null;
      }
    >();

    // A row with no rate into the reporting currency is unknown, never its
    // unconverted figure (INV-FX-001): it is in no payee total and no summary,
    // and its currency is named. A payee that also paid in a converted currency
    // keeps that part only.
    const gaps = new ConversionGaps();

    for (const row of rawResults) {
      const totalAmount = convert(
        toMoneyNumber(row.total_amount, MONEY_SCALE),
        row,
      );
      if (totalAmount === null) {
        gaps.record(
          row.currency_code,
          `${row.payee_id ?? ""}|${row.payee_name_normalized}|${row.payee_name}|${row.category_name ?? ""}|${row.currency_code}`,
        );
        continue;
      }
      const key = row.payee_name_normalized;
      const existing = payeeMerged.get(key);
      if (existing) {
        existing.occurrences += row.occurrences;
        existing.totalAmount.addConverted(totalAmount);
        if (
          new Date(row.last_transaction_date) > existing.lastTransactionDate
        ) {
          existing.lastTransactionDate = new Date(row.last_transaction_date);
        }
      } else {
        const sum = new FxAggregate();
        sum.addConverted(totalAmount);
        payeeMerged.set(key, {
          payeeName: row.payee_name,
          payeeId: row.payee_id,
          occurrences: row.occurrences,
          totalAmount: sum,
          lastTransactionDate: new Date(row.last_transaction_date),
          categoryName: row.category_name,
        });
      }
    }

    const monthCount = recurringMonthCount(
      range,
      rawResults[0]?.history_start ?? null,
      endDate,
    );

    const data: RecurringExpenseItem[] = Array.from(payeeMerged.values())
      .map((row) => {
        const totalAmount = row.totalAmount;
        const occurrences = row.occurrences;
        const frequency = classifyFrequency(occurrences, monthCount);

        return {
          payeeName: row.payeeName,
          payeeId: row.payeeId,
          occurrences,
          totalAmount: totalAmount.knownSubtotalAt(places),
          averageAmount: reportFigure(
            totalAmount.unroundedSubtotal / occurrences,
            places,
          ),
          lastTransactionDate: formatDateYMD(row.lastTransactionDate),
          frequency,
          categoryName: row.categoryName,
        };
      })
      // Largest first, by the merged total: a foreign payee arrives as one
      // part per day it was paid on (issue #2106), so the statement's order of
      // parts no longer ranks the payees.
      .sort((a, b) => b.totalAmount - a.totalAmount);

    // The payees' aggregates folded and rounded once; the estimate divides the
    // unrounded total (docs/specs/report-rounding-and-aggregation.md rules 2
    // and 8).
    const recurring = new FxAggregate();
    for (const row of payeeMerged.values()) recurring.merge(row.totalAmount);
    const knownTotalRecurring = recurring.knownSubtotalAt(places);
    const knownMonthlyEstimate = reportFigure(
      recurring.unroundedSubtotal / monthCount,
      places,
    );

    return {
      data,
      summary: {
        totalRecurring: gaps.headline(knownTotalRecurring),
        knownTotalRecurring,
        monthlyEstimate: gaps.headline(knownMonthlyEstimate),
        knownMonthlyEstimate,
        monthCount,
        uniquePayees: data.length,
      },
      currency: defaultCurrency,
      missingCurrencies: gaps.missingCurrencies,
      excludedCount: gaps.excludedCount,
    };
  }

  async getBillPaymentHistory(
    userId: string,
    startDate: string | undefined,
    endDate: string,
  ): Promise<BillPaymentHistoryResponse> {
    const defaultCurrency =
      await this.currencyService.getDefaultCurrency(userId);
    const places = await this.currencyService.getReportPlaces(defaultCurrency);

    const scheduledQuery = `
      SELECT
        st.id,
        st.name,
        st.amount,
        st.amount_is_estimated,
        st.category_id,
        COALESCE(p.name, st.payee_name) as payee_name
      FROM scheduled_transactions st
      LEFT JOIN payees p ON p.id = st.payee_id
      WHERE st.user_id = $1
        AND st.is_transfer = false
    `;

    interface RawScheduled {
      id: string;
      name: string;
      amount: string;
      amount_is_estimated: boolean;
      category_id: string | null;
      payee_name: string | null;
    }

    const scheduledTx: RawScheduled[] = await withScopedDb(
      this.dataSource,
      (m) => m.query(scheduledQuery, [userId]),
    );

    if (scheduledTx.length === 0) {
      return {
        billPayments: [],
        monthlyTotals: [],
        summary: {
          totalPaid: 0,
          knownTotalPaid: 0,
          totalPayments: 0,
          uniqueBills: 0,
          monthlyAverage: 0,
          knownMonthlyAverage: 0,
        },
        currency: defaultCurrency,
        missingCurrencies: [],
        excludedCount: 0,
      };
    }

    // Keyed by the NORMALIZED name (lowercased, trimmed) because that is what
    // the transaction query below matches on -- but the value keeps the name
    // as the user wrote it. The key is a match key, never a display value:
    // the report once showed the lowercased key as the payee.
    const payeeToScheduled = new Map<
      string,
      {
        id: string;
        name: string;
        payeeName: string;
        amount: number;
        estimated: boolean;
        categoryId: string | null;
        /**
         * The bill's direction, -1 or 1, from its snapshot; null while the
         * snapshot is zero (an estimate saved before any history), when no
         * direction is assumed.
         */
        sign: number | null;
      }
    >();
    scheduledTx.forEach((st) => {
      if (st.payee_name) {
        payeeToScheduled.set(st.payee_name.toLowerCase().trim(), {
          id: st.id,
          name: st.name,
          payeeName: st.payee_name,
          amount: Math.abs(toMoneyNumber(st.amount, MONEY_SCALE)),
          estimated: st.amount_is_estimated === true,
          categoryId: st.category_id,
          sign: Math.sign(toMoneyNumber(st.amount, MONEY_SCALE)) || null,
        });
      }
    });

    let txQuery = `
      SELECT
        t.id,
        t.transaction_date,
        t.currency_code,
        ${rateBasisColumnsSql("$3")},
        ABS(${REPORTABLE_TX_AMOUNT}) as amount,
        SIGN(${REPORTABLE_TX_AMOUNT}) as amount_sign,
        t.category_id,
        ${SPLIT_CATEGORY_LINES} as split_lines,
        LOWER(TRIM(COALESCE(p.name, t.payee_name))) as payee_name_normalized
      FROM transactions t
      LEFT JOIN payees p ON p.id = t.payee_id
      LEFT JOIN accounts a ON a.id = t.account_id
      WHERE t.user_id = $1
        AND t.transaction_date <= $2
        AND t.is_transfer = false
        AND (t.status IS NULL OR t.status != 'VOID')
        AND t.parent_transaction_id IS NULL
        AND ${INVESTMENT_EXCLUSION_NO_SPLITS}
        AND ${REPORTABLE_TX_AMOUNT} IS NOT NULL
    `;

    const params: (string | undefined)[] = [userId, endDate, defaultCurrency];

    if (startDate) {
      txQuery += ` AND t.transaction_date >= $4`;
      params.push(startDate);
    }

    interface RawTx extends RawRateBasis {
      id: string;
      transaction_date: Date;
      amount: string;
      amount_sign: string;
      category_id: string | null;
      split_lines:
        { categoryId: string | null; amount: string | number }[] | null;
      payee_name_normalized: string | null;
    }

    const transactions: RawTx[] = await withScopedDb(this.dataSource, (m) =>
      m.query(txQuery, params),
    );
    const convert = await this.currencyService.buildConverter(
      transactions,
      defaultCurrency,
    );

    const billPaymentMap = new Map<
      string,
      {
        id: string;
        name: string;
        payeeName: string;
        payments: { date: Date; amount: FxConversion }[];
        paid: FxAggregate;
      }
    >();

    // A payment with no rate into the reporting currency cannot be compared
    // with the bill's amount, so it is neither matched nor missed (INV-FX-001):
    // it is in no bill, month or total, and its currency is named. Only payments
    // to a scheduled payee are counted: any other is not in this report at all.
    const gaps = new ConversionGaps();

    transactions.forEach((tx) => {
      if (!tx.payee_name_normalized) return;
      const scheduled = payeeToScheduled.get(tx.payee_name_normalized);
      if (!scheduled) return;

      // An estimated bill (issue #2096) varies by month by design, so its
      // stored snapshot is no band to match a payment against. Its payments
      // are the ones its estimate reads: to its payee, in its category (the
      // row's, or a split's line in it), in its direction -- not a refund from
      // the biller, nor another purchase there.
      let paidAmount = toMoneyNumber(tx.amount, MONEY_SCALE);
      if (scheduled.estimated) {
        let signed = Number(tx.amount_sign) * paidAmount;
        if (tx.category_id !== scheduled.categoryId) {
          const lines = (tx.split_lines ?? []).filter(
            (line) => line.categoryId === scheduled.categoryId,
          );
          if (lines.length === 0) return;
          signed = sumMoney(
            lines.map((line) => toMoneyNumber(line.amount, MONEY_SCALE)),
            MONEY_SCALE,
          );
        }
        if (scheduled.sign !== null && Math.sign(signed) !== scheduled.sign) {
          return;
        }
        paidAmount = Math.abs(signed);
      }

      const txAmount = convert(paidAmount, tx);
      if (txAmount === null) {
        gaps.record(tx.currency_code);
        return;
      }
      const matches =
        scheduled.estimated ||
        (txAmount.value >= scheduled.amount * 0.8 &&
          txAmount.value <= scheduled.amount * 1.2);
      if (matches) {
        let payment = billPaymentMap.get(scheduled.id);
        if (!payment) {
          payment = {
            id: scheduled.id,
            name: scheduled.name,
            payeeName: scheduled.payeeName,
            payments: [],
            paid: new FxAggregate(),
          };
          billPaymentMap.set(scheduled.id, payment);
        }
        payment.payments.push({
          date: new Date(tx.transaction_date),
          amount: txAmount,
        });
        payment.paid.addConverted(txAmount);
      }
    });

    const billPayments: BillPaymentItem[] = Array.from(billPaymentMap.values())
      .filter((bp) => bp.payments.length > 0)
      .map((bp) => {
        const sortedPayments = [...bp.payments].sort(
          (a, b) => b.date.getTime() - a.date.getTime(),
        );
        return {
          scheduledTransactionId: bp.id,
          scheduledTransactionName: bp.name,
          payeeName: bp.payeeName,
          totalPaid: bp.paid.knownSubtotalAt(places),
          paymentCount: bp.payments.length,
          averagePayment: reportFigure(
            bp.paid.unroundedSubtotal / bp.payments.length,
            places,
          ),
          lastPaymentDate: sortedPayments[0]
            ? formatDateYMD(sortedPayments[0].date)
            : null,
        };
      })
      .sort((a, b) => b.totalPaid - a.totalPaid);

    // The month is carried as a key only. It used to ship a
    // `toLocaleDateString("en-US", ...)` label beside it, which was English on
    // every locale; the one consumer builds its own localized label from the
    // key, so the label was dead payload waiting for the next consumer to
    // reach for the obvious field name.
    // Every figure, a bill's, a month's or the window's, is the single
    // rounding of its payments (docs/specs/report-rounding-and-aggregation.md
    // rules 2 and 8).
    const monthlyMap = new Map<string, FxAggregate>();
    const paid = new FxAggregate();
    billPaymentMap.forEach((bp) => {
      paid.merge(bp.paid);
      bp.payments.forEach((payment) => {
        const monthKey = payment.date.toISOString().slice(0, 7);
        const month = monthlyMap.get(monthKey) ?? new FxAggregate();
        month.addConverted(payment.amount);
        monthlyMap.set(monthKey, month);
      });
    });

    const monthlyTotals: MonthlyBillTotal[] = Array.from(monthlyMap.entries())
      .map(([month, total]) => ({
        month,
        total: total.knownSubtotalAt(places),
      }))
      .sort((a, b) => a.month.localeCompare(b.month));

    const knownTotalPaid = paid.knownSubtotalAt(places);
    const totalPayments = billPayments.reduce(
      (sum, bp) => sum + bp.paymentCount,
      0,
    );
    const monthCount = monthlyTotals.length || 1;

    return {
      billPayments,
      monthlyTotals,
      summary: {
        totalPaid: gaps.headline(knownTotalPaid),
        knownTotalPaid,
        totalPayments,
        uniqueBills: billPayments.length,
        monthlyAverage: gaps.headline(
          reportFigure(paid.unroundedSubtotal / monthCount, places),
        ),
        knownMonthlyAverage: reportFigure(
          paid.unroundedSubtotal / monthCount,
          places,
        ),
      },
      currency: defaultCurrency,
      missingCurrencies: gaps.missingCurrencies,
      excludedCount: gaps.excludedCount,
    };
  }
}
