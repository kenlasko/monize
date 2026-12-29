import type { AnnualForecast, ForecastCell, ForecastFigures, ForecastRow } from '@/types/annual-forecast';
import { flattenAnnualRows } from '@/lib/budget-annual-report';
import type { CsvSection } from '@/lib/csv-export';
import type { CellValue } from '@/lib/pdf-export-tables';

/**
 * The Rolling Annual Forecast as the screen and its two exports write it
 * (docs/specs/rolling-annual-forecast.md): one list of lines, top to bottom,
 * so the three always agree on what the report says and in which order.
 */

export interface ForecastLabels {
  category: string;
  income: string;
  expenses: string;
  totalIncome: string;
  totalExpenses: string;
  operatingResult: string;
  realizedGains: string;
  realizedLosses: string;
  tradingCharges: string;
  totalForecastResult: string;
  transfers: string;
  netTransfers: string;
  float: string;
  unknown: string;
  uncategorized: string;
  outsideTransferIncome: string;
  transfersFrom: (name: string) => string;
  /** A parent category's own line, beside its subcategories. */
  ownLine: (name: string) => string;
  /** "Jan (Actual)": a month's column in an export, which has one header row. */
  month: (monthKey: string) => string;
  forecast: string;
  annualBudget: string;
  difference: string;
}

export interface ForecastLine {
  key: string;
  /** `result` lines sum other lines; `realized` ones are actual in every month. */
  kind: 'heading' | 'row' | 'total' | 'realized' | 'result';
  name: string;
  depth: number;
  /** `null` for a heading. */
  figures: ForecastFigures | null;
  row?: ForecastRow;
  expanded?: boolean;
  hasChildren?: boolean;
  /** Money moved between the user's own accounts: more or less of it is neither good nor bad. */
  isTransfer?: true;
}

/** The row's display name: what no category or account names is named here. */
export function forecastRowName(row: ForecastRow, labels: ForecastLabels): string {
  if (row.kind === 'outsideTransferIncome') return labels.outsideTransferIncome;
  if (row.kind === 'uncategorized') return labels.uncategorized;
  if (row.isFloat === true) return labels.float;
  if (!row.name) return labels.unknown;
  if (row.isTransfer === true && row.isTransferIn === true) return labels.transfersFrom(row.name);
  return row.ownLineOfGroup === true ? labels.ownLine(row.name) : row.name;
}

/** Whether the month is over, so its figures are what happened. */
export function isActualMonth(report: AnnualForecast, monthIndex: number): boolean {
  return report.actualThrough !== null && report.months[monthIndex] <= report.actualThrough;
}

/** Whether a line says nothing about a month: no gain is estimated for one to come. */
export function isUnestimated(report: AnnualForecast, line: ForecastLine, monthIndex: number): boolean {
  if (line.kind !== 'realized') return false;
  const through = report.realized?.through ?? null;
  return through === null || report.months[monthIndex] > through;
}

/** Every line of the report, top to bottom, with the groups in `collapsed` folded. */
export function forecastLines(
  report: AnnualForecast,
  labels: ForecastLabels,
  collapsed: ReadonlySet<string>,
): ForecastLine[] {
  const rows = (list: readonly ForecastRow[]): ForecastLine[] =>
    flattenAnnualRows(list, collapsed).map(({ row, depth, hasChildren, expanded }) => ({
      key: row.key,
      kind: 'row',
      name: forecastRowName(row, labels),
      depth,
      figures: row,
      row,
      hasChildren,
      expanded,
    }));
  const line = (
    key: string,
    kind: ForecastLine['kind'],
    name: string,
    figures: ForecastFigures | null = null,
  ): ForecastLine => ({ key, kind, name, depth: 0, figures });
  const { realized, transfers } = report;
  return [
    line('income-heading', 'heading', labels.income),
    ...rows(report.income.rows),
    line('income-total', 'total', labels.totalIncome, report.income),
    line('expenses-heading', 'heading', labels.expenses),
    ...rows(report.expenses.rows),
    line('expenses-total', 'total', labels.totalExpenses, report.expenses),
    line('operating-result', 'result', labels.operatingResult, report.operatingResult),
    ...(realized
      ? [
          line('realized-gains', 'realized', labels.realizedGains, realized.gains),
          line('realized-losses', 'realized', labels.realizedLosses, realized.losses),
          ...(realized.tradingCharges
            ? [line('trading-charges', 'realized', labels.tradingCharges, realized.tradingCharges)]
            : []),
          line('forecast-result', 'result', labels.totalForecastResult, realized.totalResult),
        ]
      : []),
    ...(transfers
      ? [
          line('transfers-heading', 'heading', labels.transfers),
          ...rows(transfers.rows),
          line('transfers-total', 'total', labels.netTransfers, transfers),
        ].map((entry): ForecastLine => ({ ...entry, isTransfer: true }))
      : []),
  ];
}

function exportHeaders(report: AnnualForecast, labels: ForecastLabels, compare: boolean): string[] {
  return [
    labels.category,
    ...report.months.map(labels.month),
    labels.forecast,
    ...(compare ? [labels.annualBudget, labels.difference] : []),
  ];
}

const INDENT = '  ';

/**
 * The CSV: every row whatever is folded, money as the server's numbers. An
 * unknown figure is an empty cell and `notes` say what is missing.
 */
export function forecastCsvSections(
  report: AnnualForecast,
  labels: ForecastLabels,
  compare: boolean,
  notes: readonly string[],
): CsvSection[] {
  return [
    {
      headers: exportHeaders(report, labels, compare),
      rows: [
        ...forecastLines(report, labels, new Set()).map((line) => {
          const name = `${INDENT.repeat(line.depth)}${line.name}`;
          const { figures } = line;
          if (!figures) return [name];
          return [
            name,
            ...figures.months.map((cell, i) => (isUnestimated(report, line, i) ? null : cell.value)),
            figures.total.value,
            ...(compare ? [figures.budget?.value ?? null, figures.difference] : []),
          ];
        }),
        ...(notes.length > 0 ? [[], ...notes.map((note) => [note])] : []),
      ],
    },
  ];
}

const PDF_BUDGET_TEXT: [number, number, number] = [107, 114, 128];
const PDF_TOTAL_FILL: [number, number, number] = [229, 231, 235];

/** The PDF's one table, folded as the screen is, a budget month in grey. */
export function forecastPdfTable(
  report: AnnualForecast,
  labels: ForecastLabels,
  compare: boolean,
  collapsed: ReadonlySet<string>,
  format: (cell: ForecastCell) => string,
  formatDifference: (difference: number) => string,
): { headers: string[]; rows: CellValue[][]; matrix: true } {
  const headers = exportHeaders(report, labels, compare);
  const rows = forecastLines(report, labels, collapsed).map((line): CellValue[] => {
    const { figures } = line;
    const bold = line.kind !== 'row' && line.kind !== 'realized';
    const fill = line.kind === 'total' || line.kind === 'result' ? { bgColor: PDF_TOTAL_FILL } : {};
    const name: CellValue = { text: line.name, bold, indent: line.depth, ...fill };
    if (!figures) return [name, ...headers.slice(1).map(() => '')];
    const cell = (text: string, budget = false): CellValue => ({
      text,
      bold,
      ...fill,
      ...(budget ? { textColor: PDF_BUDGET_TEXT } : {}),
    });
    return [
      name,
      ...figures.months.map((month, i) =>
        isUnestimated(report, line, i)
          ? cell('')
          : cell(format(month), line.kind !== 'realized' && !isActualMonth(report, i)),
      ),
      cell(format(figures.total)),
      ...(compare
        ? [
            cell(figures.budget ? format(figures.budget) : ''),
            cell(figures.difference === null ? '' : formatDifference(figures.difference)),
          ]
        : []),
    ];
  });
  return { headers, rows, matrix: true };
}
