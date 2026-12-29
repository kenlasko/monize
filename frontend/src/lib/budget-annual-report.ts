import type {
  AnnualReportCell,
  AnnualReportRow,
  BudgetAnnualReport,
} from '@/types/budget';
import type { CsvSection, CsvValue } from '@/lib/csv-export';
import { buildTransactionsHref } from '@/lib/transactions-href';

/**
 * The annual Budget vs Actual table (docs/specs/budget-monthly-plan.md
 * section 6): the server sends a category tree per section, and the client
 * flattens it for the screen and the two exports, names the rows the server
 * leaves to it, and builds each row's drill-down into Transactions.
 */

export type AnnualSectionKind = 'income' | 'expense';

/** A row of a category tree, as this report's and the forecast's tables fold it. */
interface TreeRow<T> {
  key: string;
  children: readonly T[];
}

/** One row as the table draws it: where it sits in the tree and whether it is open. */
export interface AnnualVisibleRow<T = AnnualReportRow> {
  row: T;
  depth: number;
  hasChildren: boolean;
  expanded: boolean;
}

/**
 * The rows to draw, depth first: a group's children follow it unless its key
 * is in `collapsed`. With nothing collapsed this is every row of the tree.
 */
export function flattenAnnualRows<T extends TreeRow<T>>(
  rows: readonly T[],
  collapsed: ReadonlySet<string>,
  depth = 0,
): AnnualVisibleRow<T>[] {
  return rows.flatMap((row) => {
    const hasChildren = row.children.length > 0;
    const expanded = hasChildren && !collapsed.has(row.key);
    const own: AnnualVisibleRow<T> = { row, depth, hasChildren, expanded };
    return expanded ? [own, ...flattenAnnualRows(row.children, collapsed, depth + 1)] : [own];
  });
}

/** Every key with children in the tree: what "Collapse all" collapses. */
export function annualGroupKeys<T extends TreeRow<T>>(rows: readonly T[]): string[] {
  return rows.flatMap((row) =>
    row.children.length > 0 ? [row.key, ...annualGroupKeys(row.children)] : [],
  );
}

export interface AnnualRowLabels {
  float: string;
  unknown: string;
  outsideTransferIncome: string;
  transfersFrom: (name: string) => string;
  /** A parent category's own line, shown under its group beside its subcategories. */
  ownLine: (name: string) => string;
}

/** The row's display name: the float, a transfer and the outside row are named here. */
export function annualRowName(row: AnnualReportRow, section: AnnualSectionKind, labels: AnnualRowLabels): string {
  if (row.kind === 'outsideTransferIncome') return labels.outsideTransferIncome;
  if (row.isFloat === true) return labels.float;
  if (!row.name) return labels.unknown;
  if (row.isTransfer === true) {
    return section === 'income' ? labels.transfersFrom(row.name) : row.name;
  }
  return row.ownLineOfGroup === true ? labels.ownLine(row.name) : row.name;
}

const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/** The first and last day of a `YYYY-MM` month. */
export function monthBounds(monthKey: string): { startDate: string; endDate: string } {
  const year = Number(monthKey.slice(0, 4));
  const month = Number(monthKey.slice(5, 7));
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const days = month === 2 && leap ? 29 : DAYS_IN_MONTH[month - 1];
  return { startDate: `${monthKey}-01`, endDate: `${monthKey}-${String(days).padStart(2, '0')}` };
}

/** What of a row decides where its actual leads; the forecast's rows have it too. */
export interface AnnualDrillRow {
  kind: string;
  categoryId: string | null;
  isFloat?: true;
  isTransfer?: true;
  children: readonly AnnualDrillRow[];
}

/** The category ids a row's actual is read from: its own line's, or every category line below a group. */
function rowCategoryIds(row: AnnualDrillRow): string[] {
  if (row.kind === 'line') {
    return row.isTransfer === true || row.isFloat === true || !row.categoryId ? [] : [row.categoryId];
  }
  if (row.kind === 'group') return [...new Set(row.children.flatMap(rowCategoryIds))];
  return [];
}

/**
 * Where a row's actual for `startDate`..`endDate` leads: the rows of its
 * categories, or for the float exactly what the float counted. A transfer
 * line and the outside transfers row have no register filter that matches
 * what they count, so they lead nowhere (`null`) rather than somewhere wrong.
 */
export function annualRowHref(
  budgetId: string,
  row: AnnualDrillRow,
  startDate: string,
  endDate: string,
): string | null {
  if (row.kind === 'line' && row.isFloat === true) {
    return buildTransactionsHref({ startDate, endDate, budgetFloat: { budgetId }, accountStatus: 'all' });
  }
  const categoryIds = rowCategoryIds(row);
  if (categoryIds.length === 0) return null;
  return buildTransactionsHref({ startDate, endDate, categoryIds, accountStatus: 'all' });
}

/**
 * The three figures of a cell for a CSV: an unknown actual, an unknown plan
 * and the variance over either are empty, never zero or a partial figure.
 */
function csvCell(cell: AnnualReportCell): CsvValue[] {
  return [cell.budgetedComplete === false ? null : cell.budgeted, cell.actual, cell.variance];
}

export interface AnnualExportLabels {
  rowLabels: AnnualRowLabels;
  income: string;
  expenses: string;
  totalIncome: string;
  totalExpenses: string;
  netCashFlow: string;
  line: string;
  year: string;
  ytd: string;
  budgeted: string;
  actual: string;
  variance: string;
  /** The month's column caption, e.g. "Jan". */
  month: (monthKey: string) => string;
  /** The note under an export whose actuals are partial; `null` while whole. */
  partialNote: string | null;
}

/** The figure columns, in the order the screen draws them: twelve months, the year, then the YTD when there is one. */
function periodHeaders(report: BudgetAnnualReport, labels: AnnualExportLabels): string[] {
  const periods = [
    ...report.months.map(labels.month),
    labels.year,
    ...(report.ytdThrough !== null ? [labels.ytd] : []),
  ];
  return periods.flatMap((p) => [
    `${p} ${labels.budgeted}`,
    `${p} ${labels.actual}`,
    `${p} ${labels.variance}`,
  ]);
}

function cellsOf(
  months: readonly AnnualReportCell[],
  total: AnnualReportCell,
  ytd: AnnualReportCell | null,
  withYtd: boolean,
): AnnualReportCell[] {
  return [...months, total, ...(withYtd && ytd ? [ytd] : [])];
}

const INDENT = '  ';

/**
 * The CSV: one table per section and the net, each row's name indented by
 * its depth, and money as numbers (the server's figure, rounded once). An
 * unknown actual is an empty cell and the note names the missing rates.
 */
export function annualCsvSections(report: BudgetAnnualReport, labels: AnnualExportLabels): CsvSection[] {
  const withYtd = report.ytdThrough !== null;
  const headers = [labels.line, ...periodHeaders(report, labels)];
  const sectionOf = (kind: AnnualSectionKind): CsvSection => {
    const section = kind === 'income' ? report.income : report.expense;
    const rows = flattenAnnualRows(section.rows, new Set()).map(({ row, depth }) => [
      `${INDENT.repeat(depth)}${annualRowName(row, kind, labels.rowLabels)}`,
      ...cellsOf(row.months, row.total, row.ytd, withYtd).flatMap(csvCell),
    ]);
    const total = [
      kind === 'income' ? labels.totalIncome : labels.totalExpenses,
      ...cellsOf(section.months, section.total, section.ytd, withYtd).flatMap(csvCell),
    ];
    return { title: kind === 'income' ? labels.income : labels.expenses, headers, rows: [...rows, total] };
  };
  const net: CsvSection = {
    title: labels.netCashFlow,
    headers,
    rows: [
      [labels.netCashFlow, ...cellsOf(report.net.months, report.net.total, report.net.ytd, withYtd).flatMap(csvCell)],
      ...(labels.partialNote ? [[], [labels.partialNote]] : []),
    ],
  };
  return [sectionOf('income'), sectionOf('expense'), net];
}

export type AnnualMeasure = 'budgeted' | 'actual' | 'variance';

export interface AnnualPdfTable {
  title: string;
  headers: string[];
  rows: string[][];
}

/**
 * The PDF: one table per figure (Budgeted, Actual, Variance), each with the
 * twelve months, the year and the YTD as columns, so a page holds a table a
 * reader can follow. `format` writes a cell the way the screen does; an
 * unknown actual or plan is written by the caller's `unknown` text over its
 * known part.
 */
export function annualPdfTables(
  report: BudgetAnnualReport,
  labels: AnnualExportLabels,
  format: (value: number) => string,
  unknown: (known: number) => string,
): AnnualPdfTable[] {
  const withYtd = report.ytdThrough !== null;
  const headers = [
    labels.line,
    ...report.months.map(labels.month),
    labels.year,
    ...(withYtd ? [labels.ytd] : []),
  ];
  const value = (cell: AnnualReportCell, measure: AnnualMeasure): string => {
    if (measure === 'budgeted') {
      return cell.budgetedComplete === false ? unknown(cell.budgeted) : format(cell.budgeted);
    }
    if (measure === 'actual') return cell.actual === null ? unknown(cell.knownActual) : format(cell.actual);
    return cell.variance === null ? '' : format(cell.variance);
  };
  const tableOf = (measure: AnnualMeasure, title: string): AnnualPdfTable => {
    const rowsOf = (kind: AnnualSectionKind): string[][] => {
      const section = kind === 'income' ? report.income : report.expense;
      return [
        [kind === 'income' ? labels.income : labels.expenses, ...headers.slice(1).map(() => '')],
        ...flattenAnnualRows(section.rows, new Set()).map(({ row, depth }) => [
          `${INDENT.repeat(depth + 1)}${annualRowName(row, kind, labels.rowLabels)}`,
          ...cellsOf(row.months, row.total, row.ytd, withYtd).map((c) => value(c, measure)),
        ]),
        [
          kind === 'income' ? labels.totalIncome : labels.totalExpenses,
          ...cellsOf(section.months, section.total, section.ytd, withYtd).map((c) => value(c, measure)),
        ],
      ];
    };
    return {
      title,
      headers,
      rows: [
        ...rowsOf('income'),
        ...rowsOf('expense'),
        [
          labels.netCashFlow,
          ...cellsOf(report.net.months, report.net.total, report.net.ytd, withYtd).map((c) => value(c, measure)),
        ],
      ],
    };
  };
  return [
    tableOf('budgeted', labels.budgeted),
    tableOf('actual', labels.actual),
    tableOf('variance', labels.variance),
  ];
}
