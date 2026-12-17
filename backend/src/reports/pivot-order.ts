import { PivotSortBy, SortDirection } from "./entities/custom-report.entity";
import type { PivotFigure, PivotHeader } from "./dto/pivot-result.dto";

/**
 * How an axis's sibling headers are ordered: by label (a period by its key,
 * so chronologically) or by total, in the axis's direction; a header for
 * lines with nothing on the axis (untagged, no payee) always comes last.
 */
export function pivotComparator(
  order: { sortBy?: PivotSortBy; sortDirection?: string },
  sortKeyOf: (header: PivotHeader) => string,
  totalOf: (key: string) => PivotFigure | undefined,
): (a: PivotHeader, b: PivotHeader) => number {
  const direction = order.sortDirection === SortDirection.DESC ? -1 : 1;
  const byTotal = order.sortBy === PivotSortBy.TOTAL;
  const sortValue = (key: string): number => {
    const figure = totalOf(key);
    // A withheld total sorts by its known part, an empty one last.
    return figure?.value ?? figure?.knownValue ?? Number.NEGATIVE_INFINITY;
  };
  return (a, b) => {
    if (!!a.special !== !!b.special) return a.special ? 1 : -1;
    if (byTotal) {
      const av = sortValue(a.key);
      const bv = sortValue(b.key);
      if (av !== bv) {
        if (av === Number.NEGATIVE_INFINITY) return 1;
        if (bv === Number.NEGATIVE_INFINITY) return -1;
        return direction * (av - bv);
      }
    }
    const labelOrder = sortKeyOf(a).localeCompare(sortKeyOf(b), undefined, {
      sensitivity: "base",
    });
    return (byTotal ? 1 : direction) * labelOrder;
  };
}
