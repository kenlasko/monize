import { BadRequestException } from "@nestjs/common";
import { tr } from "../i18n/translate";
import { FxAggregate } from "../common/fx-aggregate";
import { PivotPercentOf } from "../reports/entities/custom-report.entity";
import { pivotComparator } from "../reports/pivot-order";
import { MAX_PIVOT_COLUMNS, MAX_PIVOT_ROWS } from "../reports/report-pivot";
import type {
  PivotFigure,
  PivotHeader,
  PivotResult,
} from "../reports/dto/pivot-result.dto";
import {
  InvestmentPivotField,
  type InvestmentPivotAxisConfig,
  type InvestmentPivotConfig,
} from "./entities/investment-report.entity";
import type { ComputedHolding } from "./investment-report-data.service";

/** Joins a row key and a column key into one cell's key. */
const CELL_SEPARATOR = "\u001f";

/** One figure's holdings: their base-currency sum and how many there are. */
interface Bucket {
  agg: FxAggregate;
  count: number;
  /** Holdings whose measure converted. */
  known: number;
}

const newBucket = (): Bucket => ({
  agg: new FxAggregate(),
  count: 0,
  known: 0,
});

/** The key and label of a holding on an axis. */
function axisEntry(
  holding: ComputedHolding,
  field: InvestmentPivotField,
): { key: string; label: string } {
  switch (field) {
    case InvestmentPivotField.ACCOUNT:
      return { key: holding.accountId, label: holding.accountName };
    case InvestmentPivotField.SECURITY:
      return { key: holding.securityId, label: holding.symbol };
    case InvestmentPivotField.SECURITY_TYPE: {
      const type = holding.values.securityType;
      const label = typeof type === "string" && type ? type : "Other";
      return { key: label, label };
    }
    case InvestmentPivotField.CURRENCY:
      return { key: holding.currencyCode, label: holding.currencyCode };
  }
}

/**
 * A pivot of an investment report's holdings at its as-of date
 * (docs/specs/custom-report-pivot.md): each holding's measure, in the base
 * currency at the holding's own rate, is added to its cell, its row and
 * column totals and the grand total. A holding sits under one header per
 * axis, so the totals are the sums of their headers. A holding whose measure
 * or rate is unknown withholds every figure it is part of, which names its
 * known part instead (a subtotal is not a total); the count measure needs no
 * rate. Each money figure is rounded once, from its unrounded sum, at
 * `places`: the base currency's report places (INV-REPORT-005).
 */
export function buildInvestmentPivot(
  holdings: readonly ComputedHolding[],
  pivot: InvestmentPivotConfig,
  places: number,
): PivotResult<InvestmentPivotField> {
  if (pivot.rows.field === pivot.columns.field) {
    throw new BadRequestException(
      tr(
        "errors.reports.pivotSameField",
        "A pivot table's rows and columns must be grouped by different fields",
      ),
    );
  }
  const counting = pivot.measure === "count";
  const cells = new Map<string, Bucket>();
  const rows = new Map<string, Bucket>();
  const columns = new Map<string, Bucket>();
  const grand = newBucket();
  const rowLabels = new Map<string, string>();
  const columnLabels = new Map<string, string>();

  const addTo = (
    map: Map<string, Bucket> | null,
    key: string,
    value: number | null,
  ) => {
    let bucket = map ? map.get(key) : grand;
    if (!bucket) {
      bucket = newBucket();
      map?.set(key, bucket);
    }
    bucket.count += 1;
    if (counting) return;
    if (value === null) {
      bucket.agg.addUnknown();
    } else {
      bucket.agg.addConverted(value);
      bucket.known += 1;
    }
  };

  for (const holding of holdings) {
    const row = axisEntry(holding, pivot.rows.field);
    const column = axisEntry(holding, pivot.columns.field);
    rowLabels.set(row.key, row.label);
    columnLabels.set(column.key, column.label);
    const native = counting ? null : holding.values[pivot.measure];
    // An unknown rate makes the base value unknown, never the native one.
    const value =
      !counting && typeof native === "number" && holding.exchangeRate !== null
        ? native * holding.exchangeRate
        : null;
    addTo(cells, `${row.key}${CELL_SEPARATOR}${column.key}`, value);
    addTo(rows, row.key, value);
    addTo(columns, column.key, value);
    addTo(null, "", value);
  }

  if (rowLabels.size > MAX_PIVOT_ROWS) {
    throw new BadRequestException(
      tr(
        "errors.reports.pivotTooManyRows",
        `This pivot table would have ${rowLabels.size} rows, more than the ${MAX_PIVOT_ROWS} it can show. Choose a broader field or a shorter period.`,
        { count: rowLabels.size, max: MAX_PIVOT_ROWS },
      ),
    );
  }
  if (columnLabels.size > MAX_PIVOT_COLUMNS) {
    throw new BadRequestException(
      tr(
        "errors.reports.pivotTooManyColumns",
        `This pivot table would have ${columnLabels.size} columns, more than the ${MAX_PIVOT_COLUMNS} it can show. Choose a broader field or a shorter period, or swap rows and columns.`,
        { count: columnLabels.size, max: MAX_PIVOT_COLUMNS },
      ),
    );
  }

  const figureOf = (bucket: Bucket | undefined): PivotFigure | undefined => {
    if (!bucket) return undefined;
    if (counting) return { value: bucket.count, count: bucket.count };
    if (bucket.agg.isComplete) {
      return { value: bucket.agg.knownSubtotalAt(places), count: bucket.count };
    }
    return bucket.known > 0
      ? {
          value: null,
          knownValue: bucket.agg.knownSubtotalAt(places),
          incomplete: true,
          count: bucket.count,
        }
      : { value: null, incomplete: true, count: bucket.count };
  };

  const percentOf = pivot.percentOf ?? PivotPercentOf.NONE;
  const share = (part: Bucket, whole: Bucket | undefined): number | null => {
    if (!whole) return null;
    if (counting)
      return whole.count > 0 ? (part.count / whole.count) * 100 : null;
    if (!part.agg.isComplete || !whole.agg.isComplete) return null;
    const wholeSum = whole.agg.unroundedSubtotal;
    return wholeSum !== 0
      ? (part.agg.unroundedSubtotal / wholeSum) * 100
      : null;
  };
  const withShare = (
    bucket: Bucket,
    whole: Bucket | undefined,
  ): PivotFigure => {
    const figure = figureOf(bucket) as PivotFigure;
    return percentOf === PivotPercentOf.NONE
      ? figure
      : { ...figure, percentage: share(bucket, whole) };
  };

  const headersOf = (
    labels: Map<string, string>,
    totals: Map<string, Bucket>,
    order: InvestmentPivotAxisConfig,
  ): PivotHeader[] =>
    [...labels.entries()]
      .map(([key, label]) => ({ key, label, depth: 0 }))
      .sort(
        pivotComparator(
          order,
          (header) => header.label,
          (key) => figureOf(totals.get(key)),
        ),
      );
  const rowHeaders = headersOf(rowLabels, rows, pivot.rows);
  const columnHeaders = headersOf(columnLabels, columns, pivot.columns);

  const cellFigures: Record<string, Record<string, PivotFigure>> = {};
  for (const row of rowHeaders) {
    const line: Record<string, PivotFigure> = {};
    for (const column of columnHeaders) {
      const bucket = cells.get(`${row.key}${CELL_SEPARATOR}${column.key}`);
      if (!bucket) continue;
      line[column.key] = withShare(
        bucket,
        percentOf === PivotPercentOf.ROW
          ? rows.get(row.key)
          : percentOf === PivotPercentOf.COLUMN
            ? columns.get(column.key)
            : grand,
      );
    }
    cellFigures[row.key] = line;
  }
  const rowTotals: Record<string, PivotFigure> = {};
  for (const [key, bucket] of rows) {
    rowTotals[key] = withShare(
      bucket,
      percentOf === PivotPercentOf.ROW ? bucket : grand,
    );
  }
  const columnTotals: Record<string, PivotFigure> = {};
  for (const [key, bucket] of columns) {
    columnTotals[key] = withShare(
      bucket,
      percentOf === PivotPercentOf.COLUMN ? bucket : grand,
    );
  }

  return {
    rows: { field: pivot.rows.field, headers: rowHeaders, overlapping: false },
    columns: {
      field: pivot.columns.field,
      headers: columnHeaders,
      overlapping: false,
    },
    cells: cellFigures,
    rowTotals,
    columnTotals,
    grandTotal: holdings.length > 0 ? withShare(grand, grand) : null,
    percentOf,
  };
}
