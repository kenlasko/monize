import {
  knownGainOf,
  type RealizedSale,
} from "../built-in-reports/income-realized-result";
import {
  PivotField,
  type FilterCondition,
  type PivotConfig,
  type ReportConfig,
  type ReportFilters,
} from "./entities/custom-report.entity";
import type { NetLine } from "./report-net-cells";
import { isPlaceField, type PivotPlace } from "./report-pivot-axes";
import { hasNetIncome } from "./report-pivot-income-expense";
import { isFinishedTagPattern } from "./tag-pattern-filter";
import type { PivotRealizedLeftOut } from "./dto/pivot-result.dto";

/**
 * The realized capital gains and losses of an Income and expenses pivot
 * (docs/specs/custom-report-pivot.md section 10): which sales the report reads,
 * and each one as a line its figures can hold.
 */

/** One sale of securities, placed by its account and its own date. */
export interface PivotSale extends RealizedSale, PivotPlace {
  id: string;
}

/** Which sales a report reads, or why it reads none. */
export interface RealizedSaleScope {
  leftOut: PivotRealizedLeftOut[];
  /** The accounts to read; `undefined` for every one, empty for none. */
  accountIds?: string[];
}

const valuesOf = ({ value }: FilterCondition): string[] =>
  [value].flat().filter((entry) => entry && entry.trim() !== "");

/** Whether a condition lets every row through ("every payee but none"). */
const matchesEverything = (condition: FilterCondition): boolean =>
  condition.field === "payee" &&
  condition.exclude === true &&
  valuesOf(condition).length === 0;

/** Whether a condition says anything: one with no value adds no SQL. */
const isFinished = (condition: FilterCondition): boolean =>
  condition.field === "tagPattern"
    ? isFinishedTagPattern(condition)
    : valuesOf(condition).length > 0;

/**
 * The accounts a report's filters admit, or `null` where a filter asks for
 * something a sale does not have: it has an account and a date, but no
 * category, payee, tag or text to match. Read as the ledger query reads them:
 * filter groups replace the older flat filters, are ANDed, and each ORs its
 * conditions.
 */
function saleAccountsOf(filters: ReportFilters): {
  accountIds?: string[];
} | null {
  if ((filters.filterGroups?.length ?? 0) === 0) {
    const others =
      (filters.categoryIds?.length ?? 0) > 0 ||
      (filters.payeeIds?.length ?? 0) > 0 ||
      (filters.searchText ?? "").trim() !== "";
    if (others) return null;
    const named = filters.accountIds ?? [];
    return named.length > 0 ? { accountIds: [...new Set(named)] } : {};
  }
  let accountIds: string[] | undefined;
  for (const { conditions } of filters.filterGroups ?? []) {
    if ((conditions ?? []).some(matchesEverything)) continue;
    const finished = (conditions ?? []).filter(isFinished);
    if (finished.length === 0) continue;
    if (finished.some(({ field }) => field !== "account")) return null;
    const named = new Set(finished.flatMap(valuesOf));
    accountIds = accountIds
      ? accountIds.filter((id) => named.has(id))
      : [...named];
  }
  return accountIds ? { accountIds } : {};
}

/**
 * The sales a pivot asked for realized gains reads; `undefined` where it did
 * not ask, or has no Net income to add them to.
 *
 * @param narrowsByCategoryGroup the report's category group filter applies.
 */
export function realizedSaleScope(
  pivot: PivotConfig,
  config: ReportConfig,
  filters: ReportFilters,
  narrowsByCategoryGroup: boolean,
): RealizedSaleScope | undefined {
  if (!pivot.includeRealizedGains || !hasNetIncome(config)) return undefined;
  const fields = [pivot.rows.field, pivot.columns.field];
  if (!fields.includes(PivotField.INCOME_EXPENSE)) return undefined;

  const accounts = narrowsByCategoryGroup ? null : saleAccountsOf(filters);
  const placed = fields.every(
    (field) => field === PivotField.INCOME_EXPENSE || isPlaceField(field),
  );
  return {
    leftOut: [
      ...(accounts === null ? (["filter"] as const) : []),
      ...(placed ? [] : (["axis"] as const)),
    ],
    ...accounts,
  };
}

/**
 * A sale as a line of its own: it nets with nothing, so one whose gain is not
 * known withholds the figures it is in and no other.
 */
export function saleLine(sale: PivotSale): NetLine {
  const unit = `sale:${sale.id}`;
  return {
    cell: unit,
    category: unit,
    amount: knownGainOf(sale) ?? 0,
    unit,
    component: unit,
    currency: sale.currency,
  };
}
