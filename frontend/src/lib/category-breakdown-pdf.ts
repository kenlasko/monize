import type { CellValue } from './pdf-export-tables';
import {
  deviationLevel,
  type BreakdownGroupId,
  type BreakdownRow,
  type BreakdownSection,
  type BreakdownTableModel,
  type DeviationLevel,
} from './category-breakdown-table';

type Rgb = [number, number, number];

const GREEN: Rgb = [21, 128, 61];
const RED: Rgb = [185, 28, 28];
const BLUE: Rgb = [29, 78, 216];
const WHITE: Rgb = [255, 255, 255];

const GROUP_FILL: Record<BreakdownGroupId, Rgb> = {
  income: [220, 252, 231],
  expense: [254, 226, 226],
  transfer: [219, 234, 254],
};
const SECTION_FILL: Rgb = [226, 232, 240];
const SUBTOTAL_FILL: Rgb = [249, 250, 251];
const TOTAL_FILL: Rgb = [229, 231, 235];
const SUMMARY_FILL: Rgb = [31, 41, 55];

const DEVIATION_FILL: Record<DeviationLevel, Rgb> = {
  'high-1': [254, 242, 242],
  'high-2': [254, 226, 226],
  'high-3': [254, 202, 202],
  'low-1': [240, 253, 244],
  'low-2': [220, 252, 231],
  'low-3': [187, 247, 208],
};

/** What fits the one line the PDF header draws, beside the period. */
const MAX_ACCOUNT_CHARS = 60;
const MAX_TAG_CHARS = 40;

const clip = (text: string, max: number): string =>
  text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;

/**
 * The PDF's subtitle: the period, then the filters that narrow its figures,
 * since a reader of the file has no toolbar to check. A long account selection
 * names the accounts that fit and how many there are; `count` is the number
 * selected, which can exceed the names while the account list is unavailable.
 */
export function breakdownPdfSubtitle(
  window: string,
  accounts: { names: string[]; count: number; countLabel: string },
  tag: { tagKey: string; tagValue: string } | null,
): string {
  const parts = [window];
  if (accounts.count > 0) {
    const all = accounts.names.join(', ');
    if (accounts.names.length === accounts.count && all.length <= MAX_ACCOUNT_CHARS) {
      parts.push(all);
    } else if (accounts.names.length === 0) {
      parts.push(accounts.countLabel);
    } else {
      parts.push(`${clip(all, MAX_ACCOUNT_CHARS)} (${accounts.countLabel})`);
    }
  }
  if (tag) parts.push(clip(`${tag.tagKey}:${tag.tagValue}`, MAX_TAG_CHARS));
  return parts.join(' | ');
}

export interface BreakdownPdfLabels {
  income: string;
  expenses: string;
  transfers: string;
  subtotal: string;
  summary: string;
  totalIncome: string;
  totalExpenses: string;
  totalTransfers: string;
  balance: string;
  overallTotal: string;
}

export interface BreakdownPdfView {
  /** Leave the income, expense and transfer detail out, as the screen does. */
  summaryOnly: boolean;
  isCollapsed: (group: BreakdownGroupId) => boolean;
  showDeviations: boolean;
  /** The screen's own cell text: a signed amount, or a percentage of its group. */
  formatCell: (
    value: number,
    groupTotal: number,
    isIncome: boolean | null,
    hasActivity?: boolean,
  ) => string;
  /** The screen's own text for a total row, always an amount. */
  formatTotal: (value: number, isIncome: boolean | null) => string;
}

/** A row's figures: one per column, then the total and the average. */
interface Figures {
  monthly: Record<string, number>;
  sum: number;
  avg: number;
}

interface RowStyle {
  bold?: boolean;
  indent?: number;
  bgColor?: Rgb;
  textColor?: Rgb;
}

const signColor = (value: number): Rgb | undefined =>
  value > 0 ? GREEN : value < 0 ? RED : undefined;

/**
 * The breakdown table as PDF rows, in the order and with the text the screen
 * shows: folded groups are their total alone, Summary only starts at the
 * Summary, and percentages and deviation shading follow their switches.
 */
export function breakdownPdfRows(
  model: BreakdownTableModel,
  view: BreakdownPdfView,
  labels: BreakdownPdfLabels,
): CellValue[][] {
  const { months } = model;
  const { formatCell, formatTotal } = view;

  const bar = (text: string, bgColor: Rgb, textColor?: Rgb): CellValue[] =>
    // Every cell is filled so the bar crosses a table split over pages.
    [text, ...months.map(() => ''), '', ''].map((cell) => ({
      text: cell,
      bgColor,
      bold: true,
      ...(textColor ? { textColor } : {}),
    }));

  const totalRow = (
    label: string,
    figures: Figures,
    isIncome: boolean | null,
    color?: Rgb | ((value: number) => Rgb | undefined),
  ): CellValue[] => {
    const colorOf = (value: number) => (typeof color === 'function' ? color(value) : color);
    const style: RowStyle = { bold: true, bgColor: TOTAL_FILL };
    return [
      { text: label, ...style, textColor: typeof color === 'function' ? undefined : color },
      ...[...months.map((m) => figures.monthly[m] || 0), figures.sum, figures.avg].map((value) => ({
        text: formatTotal(value, isIncome),
        ...style,
        textColor: colorOf(value),
      })),
    ];
  };

  const income: Figures = {
    monthly: model.monthlyIncome,
    sum: model.totalIncomeSum,
    avg: model.totalIncomeAvg,
  };
  const expenses: Figures = {
    monthly: model.monthlyExpenses,
    sum: model.totalExpensesSum,
    avg: model.totalExpensesAvg,
  };
  const transfers: Figures = {
    monthly: model.transfers.monthly,
    sum: model.transfers.totalSum,
    avg: model.transfers.totalAvg,
  };
  const groupOf = (section: BreakdownSection) => (section.isIncome ? income : expenses);

  const categoryRow = (row: BreakdownRow, section: BreakdownSection): CellValue[] => {
    const group = groupOf(section);
    return [
      { text: row.displayName, bold: section.isStandalone, indent: section.isStandalone ? 0 : 1 },
      ...months.map((m): CellValue => {
        // A month with no postings is empty; one that nets to zero is a zero.
        if (!Object.hasOwn(row.values, m)) return { text: '—' };
        const value = row.values[m];
        const level = view.showDeviations
          ? deviationLevel(value, row.nonZeroAvg, row.nonZeroCount, row.isIncome)
          : null;
        return {
          text: formatCell(value, group.monthly[m], row.isIncome, true),
          ...(level ? { bgColor: DEVIATION_FILL[level] } : {}),
        };
      }),
      { text: formatCell(row.total, group.sum, row.isIncome), bold: true },
      { text: formatCell(row.avg, group.avg, row.isIncome) },
    ];
  };

  const subtotalRow = (label: string, section: BreakdownSection): CellValue[] => {
    const group = groupOf(section);
    return [
      label,
      ...months.map((m) => formatCell(section.subtotals[m] || 0, group.monthly[m], section.isIncome)),
      formatCell(section.subtotalSum, group.sum, section.isIncome),
      formatCell(section.subtotalAvg, group.avg, section.isIncome),
    ].map((text) => ({ text, bold: true, bgColor: SUBTOTAL_FILL }));
  };

  const sectionRows = (section: BreakdownSection): CellValue[][] =>
    section.isStandalone
      ? [categoryRow(section.rows[0], section)]
      : [
          bar(section.title, SECTION_FILL),
          ...section.rows.map((row) => categoryRow(row, section)),
          subtotalRow(`${labels.subtotal}: ${section.title}`, section),
        ];

  const transferRows = (): CellValue[][] =>
    model.transfers.rows.map((row) => [
      { text: row.displayName, bold: row.isSubtotal, indent: row.depth + 1 },
      ...months.map((m) => ({
        text: formatTotal(row.values[m] || 0, null),
        bold: row.isSubtotal,
      })),
      { text: formatTotal(row.total, null), bold: true },
      { text: formatTotal(row.avg, null), bold: row.isSubtotal },
    ]);

  const rows: CellValue[][] = [];
  if (!view.summaryOnly) {
    if (model.incomeSections.length > 0) {
      rows.push(bar(labels.income, GROUP_FILL.income));
      if (!view.isCollapsed('income')) rows.push(...model.incomeSections.flatMap(sectionRows));
      rows.push(totalRow(labels.totalIncome, income, true, GREEN));
    }
    if (model.expenseSections.length > 0) {
      rows.push(bar(labels.expenses, GROUP_FILL.expense));
      if (!view.isCollapsed('expense')) rows.push(...model.expenseSections.flatMap(sectionRows));
      rows.push(totalRow(labels.totalExpenses, expenses, false, RED));
    }
    if (model.hasTransfers) {
      rows.push(bar(labels.transfers, GROUP_FILL.transfer));
      if (!view.isCollapsed('transfer')) rows.push(...transferRows());
      rows.push(totalRow(labels.totalTransfers, transfers, null, BLUE));
    }
  }

  rows.push(
    bar(labels.summary, SUMMARY_FILL, WHITE),
    totalRow(labels.totalIncome, income, true, GREEN),
    totalRow(labels.totalExpenses, expenses, false),
    totalRow(
      labels.balance,
      { monthly: model.monthlyBalance, sum: model.balanceSum, avg: model.balanceAvg },
      null,
      signColor,
    ),
  );
  if (model.hasTransfers) {
    rows.push(
      totalRow(labels.totalTransfers, transfers, null, BLUE),
      totalRow(
        labels.overallTotal,
        { monthly: model.monthlyOverall, sum: model.overallSum, avg: model.overallAvg },
        null,
        signColor,
      ),
    );
  }
  // The recap: every category section's own line.
  rows.push(...model.sections.map((section) => subtotalRow(section.title, section)));
  if (model.hasTransfers) rows.push(totalRow(labels.transfers, transfers, null, BLUE));
  return rows;
}
