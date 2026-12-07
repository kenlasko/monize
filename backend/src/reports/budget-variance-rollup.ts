import { FxAggregate } from "../common/fx-aggregate";
import type { ReportRow } from "./report-rows";

/**
 * A Budget Variance by category sets each budget line's plan against the
 * line's actual. A line that includes its subcategories
 * (INV-BUDGET-004) counts the rows of the descendants it owns, so their
 * category rows are folded into the owner's row before the plan is set
 * against it: one row per line, with the actual the budget page shows.
 *
 * `owners` maps each owned descendant to its line's category
 * (`budgetCategoryOwners`); `labelOf` names an owner that had no row of its
 * own. A folded row's actual is unknown (`sum` and `value` null) when any
 * part of it is; its count and share are the parts' sums.
 */
export function foldOwnedCategoryRows(
  rows: readonly ReportRow[],
  owners: ReadonlyMap<string, string>,
  places: number,
  labelOf: (categoryId: string) => { label: string; color?: string },
): ReportRow[] {
  if (owners.size === 0) return [...rows];
  const groups = new Map<string, ReportRow[]>();
  const order: string[] = [];
  for (const row of rows) {
    const id = row.point.id ?? "";
    const key = owners.get(id) ?? id;
    if (!groups.has(key)) {
      groups.set(key, []);
      order.push(key);
    }
    groups.get(key)!.push(row);
  }
  return order.map((key) => {
    const parts = groups.get(key)!;
    if (parts.length === 1 && parts[0].point.id === key) return parts[0];
    const own = parts.find((row) => row.point.id === key);
    const known = parts.every((row) => row.sum !== null);
    const sum = known ? new FxAggregate() : null;
    for (const row of parts) if (row.sum && sum) sum.merge(row.sum);
    const shares = parts.map((row) => row.point.percentage);
    const base = own?.point ?? { ...labelOf(key), value: null };
    return {
      point: {
        ...base,
        id: key,
        value: sum === null ? null : sum.knownSubtotalAt(places),
        count: parts.reduce((n, row) => n + (row.point.count ?? 0), 0),
        percentage: shares.every((p) => p !== undefined)
          ? shares.reduce((a, b) => (a as number) + (b as number), 0)
          : undefined,
        incomplete:
          parts.some((row) => row.point.incomplete) || !known
            ? true
            : undefined,
      },
      sum,
    };
  });
}
