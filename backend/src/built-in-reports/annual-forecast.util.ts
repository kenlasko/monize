import {
  AnnualCell,
  AnnualFigure,
  AnnualRow,
  AnnualSection,
  cellsOf,
} from "../budgets/budget-annual-report.util";
import type {
  ForecastCell,
  ForecastFigures,
  ForecastRow,
  ForecastSection,
} from "./dto";

/**
 * The Rolling Annual Forecast's shaping (docs/specs/rolling-annual-forecast.md).
 * It reuses the annual report's arithmetic: a figure's `actual` side holds the
 * forecast (the ledger in a month that is over, the plan after it) and its
 * `budgeted` side the plan, so the tree, the subtotals and the difference are
 * that report's own.
 */

/**
 * The index of the last month that is over on `today`: December for a past
 * year, the month before today's in the current one, -1 when there is none.
 */
export function lastActualIndex(year: number, today: string): number {
  const [thisYear, thisMonth] = today.split("-").map(Number);
  if (year < thisYear) return 11;
  if (year > thisYear) return -1;
  return thisMonth - 2;
}

/** What a mapped row knows beyond the annual tree, by its line's id. */
export interface ForecastLineInfo {
  isUnbudgeted?: boolean;
  isTransferIn?: boolean;
}

function forecastCell(cell: AnnualCell): ForecastCell {
  return {
    value: cell.actual,
    known: cell.knownActual,
    ...(cell.missingRatePairs
      ? { missingRatePairs: cell.missingRatePairs }
      : {}),
  };
}

function budgetCell(cell: AnnualCell): ForecastCell {
  return {
    value: cell.budgetedComplete === false ? null : cell.budgeted,
    known: cell.budgeted,
    ...(cell.budgetedMissingRatePairs
      ? { missingRatePairs: cell.budgetedMissingRatePairs }
      : {}),
  };
}

function figuresOf(
  cells: Pick<AnnualRow, "months" | "total">,
  planned = true,
): ForecastFigures {
  return {
    months: cells.months.map(forecastCell),
    total: forecastCell(cells.total),
    budget: planned ? budgetCell(cells.total) : null,
    difference: planned ? cells.total.variance : null,
  };
}

/** Twelve monthly figures as a line of the report; `planned` when a budget stands beside it. */
export function forecastLine(
  months: AnnualFigure[],
  places: number,
  planned: boolean,
): ForecastFigures {
  return figuresOf(cellsOf({ months }, places, null), planned);
}

function forecastRow(
  row: AnnualRow,
  info: ReadonlyMap<string, ForecastLineInfo>,
): ForecastRow {
  // A group row holds no line of its own, so it is asked about under its key.
  const line = info.get(row.key);
  return {
    key: row.key,
    kind: row.kind,
    categoryId: row.categoryId,
    name: row.name,
    ...(row.isFloat ? { isFloat: true as const } : {}),
    ...(row.isTransfer ? { isTransfer: true as const } : {}),
    ...(line?.isTransferIn ? { isTransferIn: true as const } : {}),
    ...(row.ownLineOfGroup ? { ownLineOfGroup: true as const } : {}),
    ...(line?.isUnbudgeted ? { isUnbudgeted: true as const } : {}),
    ...figuresOf(row),
    children: row.children.map((child) => forecastRow(child, info)),
  };
}

export function forecastSection(
  section: AnnualSection,
  info: ReadonlyMap<string, ForecastLineInfo>,
): ForecastSection {
  return {
    rows: section.rows.map((row) => forecastRow(row, info)),
    ...figuresOf(section),
  };
}
