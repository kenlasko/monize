import { BadRequestException } from "@nestjs/common";
import { tr } from "../i18n/translate";
import { FxAggregate } from "../common/fx-aggregate";
import { FxConversion } from "../common/fx-conversion";
import { knownGainOf } from "../built-in-reports/income-realized-result";
import { reportFigure } from "../common/report-figure";
import type { Transaction } from "../transactions/entities/transaction.entity";
import {
  MetricType,
  PivotField,
  PivotPercentOf,
  type PivotAxisConfig,
  type PivotConfig,
  type ReportConfig,
} from "./entities/custom-report.entity";
import {
  createNetCells,
  isSignedMoney,
  netLinesOf,
  type NetGroup,
  type NetLine,
} from "./report-net-cells";
import { metricValue } from "./report-rows";
import {
  createPivotAxis,
  type PivotAxisContext,
  type PivotFieldAxis,
} from "./report-pivot-axes";
import {
  createIncomeExpenseAxis,
  createSectionOf,
  type PivotPosting,
  type PivotStatement,
  type PivotStatementAxis,
} from "./report-pivot-income-expense";
import { saleLine, type PivotSale } from "./report-realized-sales";
import { pivotComparator } from "./pivot-order";
import { reconcileTagKeyOf } from "./report-pivot-reconcile";
import type { PivotFigure, PivotResult } from "./dto/pivot-result.dto";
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
  /**
   * The realized sales of an Income and expenses pivot that shows them, in the
   * reporting currency (`realizedSaleScope`); absent, it does not.
   */
  sales?: readonly PivotSale[];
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
 * tags it carries (INV-REPORT-008). A count counts transactions on every
 * axis (the one-axis category grouping counts lines), so the grand total's
 * count is the headline's.
 */
export function buildPivot(input: PivotInput): PivotOutcome {
  const { transactions, config, pivot, conv, ctx, truncated, sales } = input;
  const metric = config.metric;
  // Each line is converted once, here: an Income and expenses axis reads the
  // whole report's lines before it can place an uncategorized one.
  const postings: PivotPosting[] = transactions.flatMap((tx) =>
    netLinesOf(tx, false, !!config.transferMeasure).map((line) => ({
      tx,
      line,
      value: conv.convert(line, tx),
    })),
  );
  const axisOf = (
    axis: PivotAxisConfig,
  ): PivotFieldAxis | PivotStatementAxis => {
    const { field } = axis;
    return field === PivotField.INCOME_EXPENSE
      ? createIncomeExpenseAxis(
          axis,
          ctx,
          createSectionOf(postings, ctx.categoryMap),
          config,
          sales !== undefined,
        )
      : createPivotAxis({ ...axis, field }, ctx);
  };
  const rowAxis = axisOf(pivot.rows);
  const columnAxis = axisOf(pivot.columns);
  const rowStatement = "statement" in rowAxis ? rowAxis.statement : undefined;
  const columnStatement =
    "statement" in columnAxis ? columnAxis.statement : undefined;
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

  const addUnder = (
    rowKeys: readonly string[],
    columnKeys: readonly string[],
    line: NetLine,
    value: FxConversion | number | null,
  ) => {
    for (const row of rowKeys) {
      rowCells.add(row, line, value);
      for (const column of columnKeys) {
        cells.add(`${row}${CELL_SEPARATOR}${column}`, line, value);
      }
    }
    for (const column of columnKeys) columnCells.add(column, line, value);
    grandCells.add(GRAND, line, value);
  };
  for (const { tx, line, value } of postings) {
    addUnder(
      rowAxis.keysOf(tx, line),
      columnAxis.keysOf(tx, line),
      line,
      value,
    );
  }
  for (const sale of sales ?? []) {
    const gain = knownGainOf(sale);
    const keysOn = (axis: PivotFieldAxis | PivotStatementAxis) =>
      "statement" in axis
        ? axis.statement.saleKeysOf(gain)
        : axis.placeKeysOf(sale);
    addUnder(keysOn(rowAxis), keysOn(columnAxis), saleLine(sale), gain);
  }

  const settledCells = cells.settle();
  const settledRows = rowCells.settle();
  const settledColumns = columnCells.settle();
  const grand = grandCells.settle().get(GRAND);

  // An Expenses header's money reads as a cost (rule S1), and so does a Total
  // of nothing else; an absent key is the closing line's. Rounding is half
  // away from zero for both signs, so the turned figure is the rounded one.
  const signed = isSignedMoney(config.direction, metric);
  const isCostOn = (
    statement: PivotStatement | undefined,
    key: string | undefined,
  ): boolean =>
    statement !== undefined &&
    (key === undefined ? statement.isTotalCost() : statement.isCost(key));
  const isCost = (row: string | undefined, column: string | undefined) =>
    signed &&
    (isCostOn(rowStatement, row) || isCostOn(columnStatement, column));

  const figureOf = (
    group: NetGroup | undefined,
    cost = false,
  ): PivotFigure | undefined => {
    if (!group) return undefined;
    const read = metricValue(group.agg, group.count, metric, conv.places);
    const value = cost && read !== 0 ? -read : read;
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
    pivotComparator(
      rowAxis.config,
      (header) => rowAxis.sortKeyOf(header),
      (key) => figureOf(settledRows.get(key), isCost(key, undefined)),
    ),
  );
  const columnHeaders = columnAxis.headers(
    pivotComparator(
      columnAxis.config,
      (header) => columnAxis.sortKeyOf(header),
      (key) => figureOf(settledColumns.get(key), isCost(undefined, key)),
    ),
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
    cost: boolean,
    whole: () => NetGroup | undefined,
  ): PivotFigure => {
    const figure = figureOf(group, cost) as PivotFigure;
    return percentOf === PivotPercentOf.NONE
      ? figure
      : { ...figure, percentage: share(group, figure, whole()) };
  };

  const cellOf = (row: string, column: string) =>
    settledCells.get(`${row}${CELL_SEPARATOR}${column}`);
  // The whole a share is of. Across an Income and expenses axis it is the
  // header's own section's, never a net the header is only one side of (S5).
  const rowWhole = (row: string) =>
    percentOf === PivotPercentOf.ROW
      ? settledRows.get(row)
      : rowStatement
        ? settledRows.get(rowStatement.sectionKeyOf(row))
        : grand;
  const columnWhole = (column: string) =>
    percentOf === PivotPercentOf.COLUMN
      ? settledColumns.get(column)
      : columnStatement
        ? settledColumns.get(columnStatement.sectionKeyOf(column))
        : grand;
  const cellWhole = (row: string, column: string) => {
    if (percentOf === PivotPercentOf.ROW) {
      return columnStatement
        ? cellOf(row, columnStatement.sectionKeyOf(column))
        : settledRows.get(row);
    }
    if (percentOf === PivotPercentOf.COLUMN) {
      return rowStatement
        ? cellOf(rowStatement.sectionKeyOf(row), column)
        : settledColumns.get(column);
    }
    return rowStatement ? rowWhole(row) : columnWhole(column);
  };

  const cellFigures: Record<string, Record<string, PivotFigure>> = {};
  for (const row of rowHeaders) {
    const line: Record<string, PivotFigure> = {};
    for (const column of columnHeaders) {
      const group = cellOf(row.key, column.key);
      if (!group) continue;
      line[column.key] = withShare(group, isCost(row.key, column.key), () =>
        cellWhole(row.key, column.key),
      );
    }
    cellFigures[row.key] = line;
  }
  // A line the table always shows totals zero with nothing in it.
  const totalOf = (
    settled: ReadonlyMap<string, NetGroup>,
    statement: PivotStatement | undefined,
    key: string,
  ): NetGroup | undefined =>
    settled.get(key) ??
    (statement?.isAlwaysShown(key)
      ? { agg: new FxAggregate(), count: 0 }
      : undefined);
  const rowTotals: Record<string, PivotFigure> = {};
  for (const { key } of rowHeaders) {
    const group = totalOf(settledRows, rowStatement, key);
    if (group) {
      rowTotals[key] = withShare(group, isCost(key, undefined), () =>
        rowWhole(key),
      );
    }
  }
  const columnTotals: Record<string, PivotFigure> = {};
  for (const { key } of columnHeaders) {
    const group = totalOf(settledColumns, columnStatement, key);
    if (group) {
      columnTotals[key] = withShare(group, isCost(undefined, key), () =>
        columnWhole(key),
      );
    }
  }
  const grandTotal = grand
    ? withShare(grand, isCost(undefined, undefined), () => grand)
    : null;
  const rowTotalHeader = rowStatement?.totalHeader();
  const columnTotalHeader = columnStatement?.totalHeader();

  return {
    pivot: {
      rows: {
        field: pivot.rows.field,
        ...(pivot.rows.tagKey ? { tagKey: pivot.rows.tagKey } : {}),
        headers: rowHeaders,
        overlapping: rowAxis.overlapping,
        ...(rowTotalHeader ? { total: rowTotalHeader } : {}),
      },
      columns: {
        field: pivot.columns.field,
        ...(pivot.columns.tagKey ? { tagKey: pivot.columns.tagKey } : {}),
        headers: columnHeaders,
        overlapping: columnAxis.overlapping,
        ...(columnTotalHeader ? { total: columnTotalHeader } : {}),
      },
      cells: cellFigures,
      rowTotals,
      columnTotals,
      grandTotal,
      percentOf,
    },
    // The headline keeps the ledger's sign, as every other report's does.
    summary: pivotSummary(grand, figureOf(grand), metric, conv.places),
  };
}

/** The headline: the grand total, withheld exactly when it is. */
function pivotSummary(
  grand: NetGroup | undefined,
  figure: PivotFigure | undefined,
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
 * Refuses a pivot layout the report cannot run: a pivot view with no layout,
 * a metric that is not a total, a count or an average (a transaction list or
 * a budget variance has no cell), the same field on both axes, or a
 * reconciliation with no single tag key to reconcile. Checked on the
 * configuration the report will store, so a refused save writes nothing.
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
  // Income and expenses is the category tree, so it is no second field beside
  // Category.
  const groupedBy = ({ field }: PivotAxisConfig) =>
    field === PivotField.INCOME_EXPENSE ? PivotField.CATEGORY : field;
  if (groupedBy(pivot.rows) === groupedBy(pivot.columns) && sameKey) {
    throw new BadRequestException(
      tr(
        "errors.reports.pivotSameField",
        "A pivot table's rows and columns must be grouped by different fields",
      ),
    );
  }
  if (pivot.reconcileAccounts && !reconcileTagKeyOf(pivot)) {
    throw new BadRequestException(
      tr(
        "errors.reports.pivotReconcileTagKey",
        "Reconciling with account balances needs a tag key on the rows or on the columns, not both",
      ),
    );
  }
}
