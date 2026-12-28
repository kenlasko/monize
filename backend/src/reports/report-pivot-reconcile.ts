import { DataSource, EntityManager } from "typeorm";
import {
  accountExistedOn,
  FIRST_ACTIVITY_SQL,
} from "../common/account-inception.util";
import { withScopedDb } from "../common/db/scoped-db";
import { FxAggregate } from "../common/fx-aggregate";
import { FxConversion } from "../common/fx-conversion";
import {
  LEDGER_BALANCE_EXPRESSION,
  LEDGER_MOVEMENT_PREDICATE,
  ledgerBalanceJoin,
} from "../common/ledger-balance.sql";
import { marketDateFor } from "../common/market-date.util";
import { loadProvisionalCounts } from "../common/provisional-count.util";
import {
  transactionRateBasis,
  type RawRateBasis,
  type ReportConverter,
} from "../built-in-reports/report-currency.service";
import { tagValuesArrayExpr } from "../built-in-reports/tag-values-sql";
import { readCategoryCondition } from "./category-condition";
import {
  PivotField,
  type FilterCondition,
  type PivotConfig,
  type ReportFilters,
} from "./entities/custom-report.entity";
import { isFinishedTagPattern } from "./tag-pattern-filter";
import { registerSearchNarrows } from "../transactions/transaction-search-query.util";
import type {
  PivotFigure,
  PivotReconciliation,
  PivotReconciliationReason,
} from "./dto/pivot-result.dto";

/**
 * Reconciles a pivot's tag key against the balances of the accounts the report
 * names (docs/specs/custom-report-pivot.md section 9): each account's balance
 * at the report's end date, everything ever tagged with the key in those
 * accounts up to that date, and what is left between the two.
 */

/**
 * The tag key a layout reconciles, or `undefined` when it has none to choose:
 * no Tag key axis, or two of them, where neither key is the obvious one.
 */
export function reconcileTagKeyOf(
  pivot: Pick<PivotConfig, "rows" | "columns">,
): string | undefined {
  const keyed = [pivot.rows, pivot.columns].filter(
    (axis) => axis.field === PivotField.TAG_KEY,
  );
  return keyed.length === 1 ? keyed[0].tagKey?.trim() || undefined : undefined;
}

/** The accounts a report's filters name, or why they cannot be told. */
export type ReconcileScope =
  { accountIds: string[] } | { reason: PivotReconciliationReason };

const valuesOf = ({ value }: FilterCondition): string[] =>
  [value].flat().filter(Boolean);

/**
 * Whether a condition narrows the report at all: a half-finished one adds no
 * SQL (`ReportsService.applyFilterGroups`), so it mixes with nothing here.
 */
function narrows(condition: FilterCondition): boolean {
  switch (condition.field) {
    case "category": {
      const { ids, uncategorized, transfers } =
        readCategoryCondition(condition);
      return ids.length > 0 || uncategorized || transfers;
    }
    case "payee":
      // "Every payee but none" is TRUE, which widens an OR group to every row.
      return condition.exclude === true || valuesOf(condition).length > 0;
    case "tagPattern":
      return isFinishedTagPattern(condition);
    case "text":
      // The query reads a list's first element alone.
      return registerSearchNarrows([condition.value].flat()[0]);
    default:
      return valuesOf(condition).length > 0;
  }
}

/**
 * The accounts the report's Account conditions name, only where they can be
 * read off without a guess. Conditions in a group are ORed and groups ANDed,
 * so `account = A OR payee = P` holds rows of any account, and two groups of
 * accounts hold their intersection, not their union. A group of other
 * conditions narrows the table and says nothing about the accounts.
 */
export function reconcileScope(filters: ReportFilters): ReconcileScope {
  // Filter groups replace the legacy filters, as they do in the report's query.
  if (!filters.filterGroups || filters.filterGroups.length === 0) {
    const ids = [...new Set((filters.accountIds ?? []).filter(Boolean))];
    return ids.length > 0 ? { accountIds: ids } : { reason: "noAccount" };
  }
  const groups = filters.filterGroups
    .map((group) => (group.conditions ?? []).filter(narrows))
    .filter((conditions) => conditions.some((c) => c.field === "account"));
  if (groups.length === 0) return { reason: "noAccount" };
  if (groups.some((group) => group.some((c) => c.field !== "account"))) {
    return { reason: "mixedGroup" };
  }
  if (groups.length > 1) return { reason: "severalGroups" };
  return { accountIds: [...new Set(groups[0].flatMap(valuesOf))] };
}

/** One account's two sides, each in the account's own currency. */
export interface ReconcileRow {
  id: string;
  name: string;
  currencyCode: string;
  balance: number;
  /** Transactions in the balance. */
  balanceCount: number;
  tagged: number;
  /** Transactions with at least one line in `tagged`. */
  taggedCount: number;
  /** Transactions with at least one line outside it. */
  untaggedCount: number;
  provisionalCount: number;
}

/**
 * Both sides of every account in ONE statement, so they are one snapshot: a
 * write landing between two reads would show as money in no bucket. `$1` the
 * owner, `$2` the account ids, `$3` the as-of date, `$4` the tag key.
 *
 * The balance is the shared ledger definition (INV-BALANCE-001). The lines are
 * the same movements to the same date, a split read by its lines, each counted
 * once however many values of the key it carries (INV-REPORT-008).
 *
 * Every movement counts, an investment's cash leg included, although the table
 * above leaves those out (INV-REPORT-001): the balance holds them, so leaving
 * them out of the lines would call a tagged one untagged.
 *
 * The inception columns say whether the account was there at the as-of date
 * (`accountExistedOn`): the sum alone carries its opening balance back.
 */
export const RECONCILE_SQL = `WITH balances AS (
  SELECT a.id, a.name, a.currency_code,
         ${LEDGER_BALANCE_EXPRESSION} AS balance,
         COUNT(t.id) AS balance_count,
         a.account_type, a.date_acquired::text AS date_acquired,
         ${FIRST_ACTIVITY_SQL} AS first_activity
    FROM accounts a
    ${ledgerBalanceJoin("$3::date")}
   WHERE a.user_id = $1 AND a.id = ANY($2::uuid[])
   GROUP BY a.id
), lines AS (
  SELECT t.id, t.account_id,
         COALESCE(ts.amount, t.amount) AS amount,
         ${tagValuesArrayExpr("t", "ts", "$4::text")} IS NOT NULL AS tagged
    FROM balances b
    JOIN transactions t ON t.account_id = b.id
    LEFT JOIN transaction_splits ts
      ON ts.transaction_id = t.id AND t.is_split = true
   WHERE ${LEDGER_MOVEMENT_PREDICATE}
     AND t.transaction_date <= $3::date
)
SELECT b.id, b.name, b.currency_code, b.balance, b.balance_count,
       b.account_type, b.date_acquired, b.first_activity,
       COALESCE(SUM(l.amount) FILTER (WHERE l.tagged), 0) AS tagged,
       COUNT(DISTINCT l.id) FILTER (WHERE l.tagged) AS tagged_count,
       COUNT(DISTINCT l.id) FILTER (WHERE NOT l.tagged) AS untagged_count
  FROM balances b
  LEFT JOIN lines l ON l.account_id = b.id
 GROUP BY b.id, b.name, b.currency_code, b.balance, b.balance_count,
          b.account_type, b.date_acquired, b.first_activity
 ORDER BY ARRAY_POSITION($2::uuid[], b.id)`;

/** A row of {@link RECONCILE_SQL}, its numerics still text. */
interface ReconcileRecord {
  id: string;
  name: string;
  currency_code: string;
  balance: string;
  balance_count: string;
  account_type: string;
  date_acquired: string | null;
  first_activity: string | null;
  tagged: string;
  tagged_count: string;
  untagged_count: string;
}

/**
 * The accounts' two sides as of `asOf`, in the order the filter names them. An
 * account that was not there yet holds nothing on either side, as the account
 * balances report has it (docs/specs/account-balances-as-of.md section 3).
 */
export async function loadReconcileRows(
  manager: EntityManager,
  userId: string,
  accountIds: readonly string[],
  tagKey: string,
  asOf: string,
): Promise<ReconcileRow[]> {
  const rows: ReconcileRecord[] = await manager.query(RECONCILE_SQL, [
    userId,
    accountIds,
    asOf,
    tagKey,
  ]);
  const provisional = await loadProvisionalCounts(
    manager,
    rows.map((row) => row.id),
    [asOf],
  );
  return rows.map((row) => {
    const existed = accountExistedOn(row, row.first_activity, asOf);
    const read = (value: string | number) => (existed ? Number(value) : 0);
    return {
      id: row.id,
      name: row.name,
      currencyCode: row.currency_code,
      balance: read(row.balance),
      balanceCount: read(row.balance_count),
      tagged: read(row.tagged),
      taggedCount: read(row.tagged_count),
      untaggedCount: read(row.untagged_count),
      provisionalCount: read(provisional.of(row.id, asOf)),
    };
  });
}

/** The conversion of one report execution, as the reconciliation reads it. */
export interface ReconcileCurrency {
  readonly currency: string;
  readonly places: number;
  buildConverter(rows: readonly RawRateBasis[]): Promise<ReportConverter>;
}

const sumOf = <T>(rows: readonly T[], read: (row: T) => number): number =>
  rows.reduce((total, row) => total + read(row), 0);

/**
 * The figures from the accounts' two sides. Both sides of an account convert
 * at the as-of date's one rate, so an account that is fully tagged leaves
 * nothing whatever the rate is. A date still to come has no rate of its own
 * and reads today's (`marketDateFor`). A missing rate withholds the account's
 * line and every total it is part of (INV-FX-001, pivot invariant P3). Totals
 * fold the unrounded aggregates and round once (INV-REPORT-005).
 */
export async function buildReconciliation(
  rows: readonly ReconcileRow[],
  tagKey: string,
  asOf: string,
  { currency, places, buildConverter }: ReconcileCurrency,
): Promise<PivotReconciliation> {
  const rateDate = marketDateFor(asOf);
  const basisOf = (row: ReconcileRow) =>
    transactionRateBasis(
      { currencyCode: row.currencyCode, transactionDate: rateDate },
      currency,
    );
  // Zero needs no rate, so an empty account asks for none.
  const convert = await buildConverter(
    rows.filter((row) => row.balance !== 0 || row.tagged !== 0).map(basisOf),
  );
  const inReportCurrency = (amount: number, row: ReconcileRow): FxAggregate => {
    const sum = new FxAggregate();
    sum.add(
      amount === 0 ? FxConversion.identity(0) : convert(amount, basisOf(row)),
      row.currencyCode,
      currency,
    );
    return sum;
  };
  const sides = rows.map((row) => {
    const balance = inReportCurrency(row.balance, row);
    const tagged = inReportCurrency(row.tagged, row);
    return {
      row,
      balance,
      tagged,
      unassigned: FxAggregate.difference(balance, tagged),
    };
  });

  /** `parts` as one figure: withheld, with its known part, while any is missing. */
  const figureOf = (
    parts: readonly FxAggregate[],
    count: number,
  ): PivotFigure => {
    const sum = FxAggregate.sum(parts);
    if (sum.isComplete) return { value: sum.knownSubtotalAt(places), count };
    return {
      value: null,
      ...(parts.some((part) => part.isComplete)
        ? { knownValue: sum.knownSubtotalAt(places) }
        : {}),
      incomplete: true,
      count,
    };
  };

  return {
    tagKey,
    asOf,
    rateDate,
    accounts: sides.map(({ row, balance }) => ({
      id: row.id,
      name: row.name,
      figure: figureOf([balance], row.balanceCount),
    })),
    accountsTotal: figureOf(
      sides.map((side) => side.balance),
      sumOf(rows, (row) => row.balanceCount),
    ),
    taggedTotal: figureOf(
      sides.map((side) => side.tagged),
      sumOf(rows, (row) => row.taggedCount),
    ),
    unassigned: figureOf(
      sides.map((side) => side.unassigned),
      sumOf(rows, (row) => row.untaggedCount),
    ),
    missingCurrencies: [
      ...new Set(
        sides
          .filter((side) => !side.unassigned.isComplete)
          .map((side) => side.row.currencyCode),
      ),
    ].sort(),
    // An account whose balance did not convert is in no figure, nor are its
    // estimates (docs/specs/provisional-amounts.md section 8).
    provisionalCount: sumOf(
      sides.filter((side) => side.balance.isComplete),
      (side) => side.row.provisionalCount,
    ),
  };
}

export interface ReconcileRequest {
  userId: string;
  filters: ReportFilters;
  tagKey: string;
  /** The report's resolved end date. Its start date has no part in this. */
  endDate: string;
}

/**
 * The reconciliation block of one execution, or the reason there is none. The
 * reads share one scoped transaction; the conversion runs after it, since it
 * may ask a provider for a missing rate.
 */
export async function reconcilePivot(
  dataSource: DataSource,
  { userId, filters, tagKey, endDate }: ReconcileRequest,
  currency: ReconcileCurrency,
): Promise<PivotReconciliation> {
  const asOf = endDate.slice(0, 10);
  const refuse = (notComputedReason: PivotReconciliationReason) => ({
    tagKey,
    asOf,
    notComputedReason,
  });
  const scope = reconcileScope(filters);
  if ("reason" in scope) return refuse(scope.reason);
  const { accountIds } = scope;
  const rows = await withScopedDb(dataSource, (m) =>
    loadReconcileRows(m, userId, accountIds, tagKey, asOf),
  );
  // An account the filter names and the reader's ledger does not have (deleted
  // since, or another person's shared with them, which the picker offers and
  // the table leaves out) would leave a total short with nothing to say so.
  if (rows.length < accountIds.length) return refuse("accountUnavailable");
  return buildReconciliation(rows, tagKey, asOf, currency);
}
