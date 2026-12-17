import { BadRequestException } from "@nestjs/common";
import { tr } from "../i18n/translate";
import { FxConversion } from "../common/fx-conversion";
import { reportFigure } from "../common/report-figure";
import type { Transaction } from "../transactions/entities/transaction.entity";
import {
  MetricType,
  PivotPercentOf,
  PivotSortBy,
  SortDirection,
  type PivotConfig,
  type ReportConfig,
} from "./entities/custom-report.entity";
import {
  createNetCells,
  netLinesOf,
  type NetGroup,
  type NetLine,
} from "./report-net-cells";
import { metricValue } from "./report-rows";
import { PivotAxis, type PivotAxisContext } from "./report-pivot-axes";
import type {
  PivotFigure,
  PivotHeader,
  PivotResult,
} from "./dto/pivot-result.dto";
import type { ReportSummary } from "./dto/execute-report.dto";

/** The most row headers a pivot table lays out. */
export const MAX_PIVOT_ROWS = 2000;
/** The most column headers a pivot table lays out. */
export const MAX_PIVOT_COLUMNS = 200;

/** Joins a row key and a column key into one cell's group key. */
const CELL_SEPARATOR = "\u001f";
const GRAND = "total";

/** The conversion door of one execution, as the pivot reads it. */
export interface PivotConverter {
  /** The reporting currency's places, every money figure's rounding. */
  readonly places: number;
  /** A line in the reporting currency; `null` with no rate on its date. */
  convert(line: NetLine, tx: Transaction): FxConversion | null;
  /** A converted posting no figure kept, for the report's exclusion count. */
  onLeftOut(currency: string, unit: string): void;
  /** A provisional row inside the grand total. */
  onProvisional(row: string): void;
}

export interface PivotInput {
  transactions: readonly Transaction[];
  /** The aggregation configuration (`aggregationConfig`). */
  config: ReportConfig;
  pivot: PivotConfig;
  conv: PivotConverter;
  ctx: PivotAxisContext;
  /** The row limit cut the read short: every figure is a subtotal. */
  truncated: boolean;
}

export interface PivotOutcome {
  pivot: PivotResult;
  summary: Omit<ReportSummary, "provisionalCount">;
}

/**
 * A pivot table of a custom report (docs/specs/custom-report-pivot.md): each
 * posting line, converted once, is added to the cell of every (row, column)
 * pair of headers it sits under, to each of its row and column totals once,
 * and to the grand total once. Every figure is settled by the same net cells
 * a one-axis report settles its groups by (INV-REPORT-004), so a cell is
 * exactly the figure a report grouped by the row's field and filtered to the
 * column's header would show, and a total counts a posting once however many
 * tags it carries (INV-REPORT-008).
 */
export function buildPivot(input: PivotInput): PivotOutcome {
  const { transactions, config, pivot, conv, ctx, truncated } = input;
  const metric = config.metric;
  const rowAxis = new PivotAxis(pivot.rows, ctx);
  const columnAxis = new PivotAxis(pivot.columns, ctx);
  const netCells = (
    onLeftOut?: (currency: string, unit: string) => void,
    onProvisional?: (row: string) => void,
  ) => createNetCells(config.direction, metric, onLeftOut, onProvisional, true);
  const cells = netCells();
  const rowCells = netCells();
  const columnCells = netCells();
  // The grand total holds each posting once, so it alone reports what the
  // report left out and which provisional amounts its figures hold.
  const grandCells = netCells(conv.onLeftOut, conv.onProvisional);

  for (const tx of transactions) {
    for (const line of netLinesOf(tx, false, !!config.transferMeasure)) {
      const value = conv.convert(line, tx);
      const rowKeys = rowAxis.keysOf(tx, line);
      const columnKeys = columnAxis.keysOf(tx, line);
      for (const row of rowKeys) {
        rowCells.add(row, line, value);
        for (const column of columnKeys) {
          cells.add(`${row}${CELL_SEPARATOR}${column}`, line, value);
        }
      }
      for (const column of columnKeys) columnCells.add(column, line, value);
      grandCells.add(GRAND, line, value);
    }
  }

  const settledCells = cells.settle();
  const settledRows = rowCells.settle();
  const settledColumns = columnCells.settle();
  const grand = grandCells.settle().get(GRAND);

  const figureOf = (group: NetGroup | undefined): PivotFigure | undefined => {
    if (!group) return undefined;
    const value = metricValue(group.agg, group.count, metric, conv.places);
    const missing =
      truncated || (metric !== MetricType.COUNT && group.incomplete === true);
    if (!missing) return { value, count: group.count };
    return group.known === false
      ? { value: null, incomplete: true, count: group.count }
      : {
          value: null,
          knownValue: value,
          incomplete: true,
          count: group.count,
        };
  };

  const rowHeaders = rowAxis.headers(
    comparator(rowAxis, (key) => figureOf(settledRows.get(key))),
  );
  const columnHeaders = columnAxis.headers(
    comparator(columnAxis, (key) => figureOf(settledColumns.get(key))),
  );
  if (rowHeaders.length > MAX_PIVOT_ROWS) {
    throw new BadRequestException(
      tr(
        "errors.reports.pivotTooManyRows",
        `This pivot table would have ${rowHeaders.length} rows, more than the ${MAX_PIVOT_ROWS} it can show. Choose a broader field or a shorter period.`,
        { count: rowHeaders.length, max: MAX_PIVOT_ROWS },
      ),
    );
  }
  if (columnHeaders.length > MAX_PIVOT_COLUMNS) {
    throw new BadRequestException(
      tr(
        "errors.reports.pivotTooManyColumns",
        `This pivot table would have ${columnHeaders.length} columns, more than the ${MAX_PIVOT_COLUMNS} it can show. Choose a broader field or a shorter period, or swap rows and columns.`,
        { count: columnHeaders.length, max: MAX_PIVOT_COLUMNS },
      ),
    );
  }

  // A share of an average is not a part of a whole. A signed figure's share
  // keeps its sign against its whole's (a refund in a cost reads negative),
  // and a whole that nets to zero has no shares.
  const percentOf =
    metric === MetricType.AVERAGE
      ? PivotPercentOf.NONE
      : (pivot.percentOf ?? PivotPercentOf.NONE);
  const share = (
    part: NetGroup,
    partFigure: PivotFigure,
    whole: NetGroup | undefined,
  ): number | null => {
    const wholeFigure = figureOf(whole);
    if (!whole || !wholeFigure) return null;
    if (partFigure.value === null || wholeFigure.value === null) return null;
    if (metric === MetricType.COUNT) {
      return whole.count > 0 ? (part.count / whole.count) * 100 : null;
    }
    const wholeSum = whole.agg.unroundedSubtotal;
    return wholeSum !== 0
      ? (part.agg.unroundedSubtotal / wholeSum) * 100
      : null;
  };
  const withShare = (
    group: NetGroup,
    whole: () => NetGroup | undefined,
  ): PivotFigure => {
    const figure = figureOf(group) as PivotFigure;
    return percentOf === PivotPercentOf.NONE
      ? figure
      : { ...figure, percentage: share(group, figure, whole()) };
  };

  const rowWhole = (rowKey: string) =>
    percentOf === PivotPercentOf.ROW ? settledRows.get(rowKey) : grand;
  const columnWhole = (columnKey: string) =>
    percentOf === PivotPercentOf.COLUMN ? settledColumns.get(columnKey) : grand;

  const cellFigures: Record<string, Record<string, PivotFigure>> = {};
  for (const row of rowHeaders) {
    const line: Record<string, PivotFigure> = {};
    for (const column of columnHeaders) {
      const group = settledCells.get(
        `${row.key}${CELL_SEPARATOR}${column.key}`,
      );
      if (!group) continue;
      line[column.key] = withShare(group, () =>
        percentOf === PivotPercentOf.ROW
          ? settledRows.get(row.key)
          : percentOf === PivotPercentOf.COLUMN
            ? settledColumns.get(column.key)
            : grand,
      );
    }
    cellFigures[row.key] = line;
  }
  const rowTotals: Record<string, PivotFigure> = {};
  for (const row of rowHeaders) {
    const group = settledRows.get(row.key);
    if (group) rowTotals[row.key] = withShare(group, () => rowWhole(row.key));
  }
  const columnTotals: Record<string, PivotFigure> = {};
  for (const column of columnHeaders) {
    const group = settledColumns.get(column.key);
    if (group) {
      columnTotals[column.key] = withShare(group, () =>
        columnWhole(column.key),
      );
    }
  }
  const grandTotal = grand ? withShare(grand, () => grand) : null;

  return {
    pivot: {
      rows: {
        field: pivot.rows.field,
        ...(pivot.rows.tagKey ? { tagKey: pivot.rows.tagKey } : {}),
        headers: rowHeaders,
        overlapping: rowAxis.overlapping,
      },
      columns: {
        field: pivot.columns.field,
        ...(pivot.columns.tagKey ? { tagKey: pivot.columns.tagKey } : {}),
        headers: columnHeaders,
        overlapping: columnAxis.overlapping,
      },
      cells: cellFigures,
      rowTotals,
      columnTotals,
      grandTotal,
      percentOf,
    },
    summary: pivotSummary(grand, grandTotal, metric, conv.places),
  };
}

/** The headline: the grand total, withheld exactly when it is. */
function pivotSummary(
  grand: NetGroup | undefined,
  figure: PivotFigure | null,
  metric: MetricType,
  places: number,
): Omit<ReportSummary, "provisionalCount"> {
  if (!grand || !figure) {
    return { total: 0, knownTotal: 0, count: 0, average: 0 };
  }
  const complete = figure.value !== null;
  const knownTotal = figure.value ?? figure.knownValue ?? 0;
  const mean =
    metric === MetricType.COUNT
      ? grand.count > 0
        ? 1
        : 0
      : grand.count > 0
        ? reportFigure(grand.agg.unroundedSubtotal / grand.count, places)
        : 0;
  return {
    total: complete ? knownTotal : null,
    knownTotal,
    count: grand.count,
    average: complete ? mean : null,
  };
}

/**
 * How an axis's sibling headers are ordered: by label (a period by its key,
 * so chronologically) or by total, in the axis's direction; a header for
 * lines with nothing on the axis (untagged, no payee) always comes last.
 */
function comparator(
  axis: PivotAxis,
  totalOf: (key: string) => PivotFigure | undefined,
): (a: PivotHeader, b: PivotHeader) => number {
  const direction = axis.config.sortDirection === SortDirection.DESC ? -1 : 1;
  const byTotal = axis.config.sortBy === PivotSortBy.TOTAL;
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
    const labelOrder = axis
      .sortKeyOf(a)
      .localeCompare(axis.sortKeyOf(b), undefined, { sensitivity: "base" });
    return (byTotal ? 1 : direction) * labelOrder;
  };
}

/**
 * Refuses a pivot layout the report cannot run: a pivot view with no layout,
 * a metric that is not a total, a count or an average (a transaction list or
 * a budget variance has no cell), or the same field on both axes. Checked on
 * the configuration the report will store, so a refused save writes nothing.
 */
export function validatePivotLayout(
  viewType: string | undefined,
  config: Partial<ReportConfig> | null | undefined,
): void {
  if (viewType !== "PIVOT_TABLE") return;
  const pivot = config?.pivot;
  if (!pivot) {
    throw new BadRequestException(
      tr(
        "errors.reports.pivotLayoutMissing",
        "A pivot table needs a field for its rows and one for its columns",
      ),
    );
  }
  const metric = config?.metric ?? MetricType.TOTAL_AMOUNT;
  if (
    metric !== MetricType.TOTAL_AMOUNT &&
    metric !== MetricType.COUNT &&
    metric !== MetricType.AVERAGE
  ) {
    throw new BadRequestException(
      tr(
        "errors.reports.pivotMetric",
        "A pivot table shows a total, a count or an average",
      ),
    );
  }
  const sameKey =
    (pivot.rows.tagKey ?? "").trim().toLowerCase() ===
    (pivot.columns.tagKey ?? "").trim().toLowerCase();
  if (pivot.rows.field === pivot.columns.field && sameKey) {
    throw new BadRequestException(
      tr(
        "errors.reports.pivotSameField",
        "A pivot table's rows and columns must be grouped by different fields",
      ),
    );
  }
}
