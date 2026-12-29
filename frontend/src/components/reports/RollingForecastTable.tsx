'use client';

import type { ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { ChevronRightIcon } from '@heroicons/react/24/outline';
import { TABLE_CLASS, TD_CLASS, TH_CLASS } from '@/components/ui/Table';
import { UnknownAmount } from '@/components/ui/UnknownAmount';
import { PartialTrendFigure } from '@/components/budgets/PartialTrendFigure';
import { useChartDateFormat } from '@/hooks/useChartDateFormat';
import { gainLossColor } from '@/lib/format';
import { cn } from '@/lib/utils';
import { annualRowHref, monthBounds } from '@/lib/budget-annual-report';
import { forecastLines, isActualMonth, isUnestimated, type ForecastLabels, type ForecastLine } from '@/lib/annual-forecast';
import type { AnnualForecast, ForecastCell } from '@/types/annual-forecast';

interface RollingForecastTableProps {
  report: AnnualForecast;
  labels: ForecastLabels;
  /** Whether the year's budget and the difference stand beside the forecast. */
  compare: boolean;
  collapsed: ReadonlySet<string>;
  onToggleRow: (key: string) => void;
  onOpenTransactions: (href: string) => void;
  formatCurrency: (amount: number) => string;
}

/**
 * The table scrolls in its own box, both ways, with its header and its first
 * column pinned, as a pivot table's do (`PivotTable.tsx`): each pinned cell
 * paints its own opaque background and its own hairline, one pixel past the
 * edge it holds, and `isolate` keeps them under the page's own menus.
 */
const SCROLL_CLASS = 'isolate max-h-[75dvh] overflow-auto scrollbar-slim scroll-pt-16 sm:scroll-pl-64';
const PINNED_HEAD_CLASS =
  'sticky -top-px bg-white dark:bg-gray-800 shadow-[0_1px_0_0_var(--color-gray-200)] dark:shadow-[0_1px_0_0_var(--color-gray-700)]';
const PINNED_COLUMN_CLASS = 'sticky -left-px z-10';

const FIGURE_CELL = 'px-2 py-1.5 text-right text-sm whitespace-nowrap tabular-nums';
/** A month of plan reads as one by its column's caption, and by its lighter italic figures. */
const BUDGET_FIGURE = 'italic text-gray-600 dark:text-gray-400';
/** A rule where the actual months end, and where the year's columns begin. */
const BOUNDARY = 'border-l border-gray-300 dark:border-gray-600';

const LINE_BACKGROUND: Record<ForecastLine['kind'], string> = {
  heading: 'bg-white dark:bg-gray-800',
  row: 'bg-white dark:bg-gray-800',
  realized: 'bg-white dark:bg-gray-800',
  total: 'bg-gray-50 dark:bg-gray-900',
  result: 'bg-gray-100 dark:bg-gray-700',
};

/**
 * The Rolling Annual Forecast's table (docs/specs/rolling-annual-forecast.md):
 * the category tree of income and expenses with the results under it, one
 * figure a month and the year. A figure of a finished month opens the
 * transactions it counts.
 */
export function RollingForecastTable({
  report,
  labels,
  compare,
  collapsed,
  onToggleRow,
  onOpenTransactions,
  formatCurrency,
}: RollingForecastTableProps) {
  const t = useTranslations('reports');
  const formatDate = useChartDateFormat();
  const columnCount = 2 + report.months.length + (compare ? 2 : 0);
  const firstBudgetMonth = report.months.findIndex((_, i) => !isActualMonth(report, i));

  /** `drawn` stands for the amount where it is a control: the partial marker is one too, so it goes beside it. */
  const figure = (cell: ForecastCell, drawn: ReactNode = formatCurrency(cell.value ?? cell.known)) =>
    cell.value === null ? (
      <PartialTrendFigure points={[{ valuationComplete: false, missingRatePairs: cell.missingRatePairs }]}>
        {drawn}
      </PartialTrendFigure>
    ) : (
      drawn
    );

  const monthCell = (line: ForecastLine, cell: ForecastCell, index: number) => {
    const monthKey = report.months[index];
    const actual = isActualMonth(report, index);
    const { startDate, endDate } = monthBounds(monthKey);
    const href = actual && line.row ? annualRowHref(report.budgetId, line.row, startDate, endDate) : null;
    const amount = formatCurrency(cell.value ?? cell.known);
    const amountLabel = cell.value === null ? `${amount} ${t('partialData.pdfSuffix')}` : amount;
    const drill = href ? (
      <button
        type="button"
        className="rounded hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
        aria-label={t('pivot.drill', {
          where: `${line.name}, ${formatDate(startDate, 'MMMM yyyy')}`,
          amount: amountLabel,
        })}
        onClick={() => onOpenTransactions(href)}
      >
        {amount}
      </button>
    ) : undefined;
    return (
      <td
        key={monthKey}
        className={cn(
          FIGURE_CELL,
          index === firstBudgetMonth && index > 0 && BOUNDARY,
          !actual && line.kind !== 'realized' && BUDGET_FIGURE,
        )}
      >
        {!isUnestimated(report, line, index) && figure(cell, drill)}
      </td>
    );
  };

  const comparisonCells = (line: ForecastLine) => {
    const figures = line.figures!;
    if (figures.budget === null) {
      return (
        <>
          <td className={FIGURE_CELL} />
          <td className={FIGURE_CELL} />
        </>
      );
    }
    const { difference } = figures;
    return (
      <>
        <td className={cn(FIGURE_CELL, BUDGET_FIGURE)}>{figure(figures.budget)}</td>
        <td className={cn(FIGURE_CELL, difference !== null && !line.isTransfer && gainLossColor(difference))}>
          {difference === null ? (
            <UnknownAmount reasonText={t('annualForecast.differenceUnknown')} />
          ) : (
            `${difference > 0 ? '+' : ''}${formatCurrency(difference)}`
          )}
        </td>
      </>
    );
  };

  const nameCell = (line: ForecastLine) => (
    <th
      scope="row"
      className={cn(TD_CLASS, PINNED_COLUMN_CLASS, LINE_BACKGROUND[line.kind], 'px-2 py-1.5 text-left text-sm')}
      style={{ fontWeight: 'inherit' }}
    >
      <span className="flex items-center gap-1" style={{ paddingLeft: `${line.depth * 1.25}rem` }}>
        {line.hasChildren ? (
          <button
            type="button"
            onClick={() => onToggleRow(line.key)}
            aria-expanded={line.expanded}
            aria-label={t(line.expanded ? 'budgetAnnual.collapseRow' : 'budgetAnnual.expandRow', { name: line.name })}
            className="rounded p-0.5 text-gray-500 hover:text-gray-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:text-gray-400 dark:hover:text-gray-100"
          >
            <ChevronRightIcon
              className={cn('h-4 w-4 transition-transform motion-reduce:transition-none', line.expanded && 'rotate-90')}
              aria-hidden="true"
            />
          </button>
        ) : (
          line.kind === 'row' && <span className="inline-block w-5 shrink-0" aria-hidden="true" />
        )}
        {/* A long name wraps on a phone, so the pinned column leaves room for the figures. */}
        <span className="min-w-[7rem] sm:min-w-0 sm:whitespace-nowrap">
          {line.name}
          {line.row?.isUnbudgeted && (
            <>
              {' '}
              <span className="ml-0.5 text-xs font-normal text-gray-500 dark:text-gray-400">
                {t('annualForecast.notBudgeted')}
              </span>
            </>
          )}
        </span>
      </span>
    </th>
  );

  return (
    <div className={SCROLL_CLASS} data-testid="forecast-scroll">
      <table className={TABLE_CLASS} aria-label={t('annualForecast.tableLabel', { year: report.year })}>
        <thead>
          <tr>
            <th scope="col" className={cn(TH_CLASS, PINNED_HEAD_CLASS, '-left-px z-30 px-2 text-left')}>
              {labels.category}
            </th>
            {report.months.map((monthKey, i) => {
              const actual = isActualMonth(report, i);
              return (
                <th
                  key={monthKey}
                  scope="col"
                  className={cn(TH_CLASS, PINNED_HEAD_CLASS, 'z-20 px-2 text-right whitespace-nowrap', i === firstBudgetMonth && i > 0 && BOUNDARY)}
                >
                  <span className="block">{formatDate(`${monthKey}-01`, 'MMM')}</span>
                  <span className={cn('block text-xs font-normal normal-case', !actual && 'italic')}>
                    {t(actual ? 'budgetAnnual.colActual' : 'budgetAnnual.colBudget')}
                  </span>
                </th>
              );
            })}
            <th scope="col" className={cn(TH_CLASS, PINNED_HEAD_CLASS, BOUNDARY, 'z-20 px-2 text-right font-bold whitespace-nowrap')}>
              {labels.forecast}
            </th>
            {compare &&
              [labels.annualBudget, labels.difference].map((label) => (
                <th key={label} scope="col" className={cn(TH_CLASS, PINNED_HEAD_CLASS, 'z-20 px-2 text-right whitespace-nowrap')}>
                  {label}
                </th>
              ))}
          </tr>
        </thead>
        <tbody>
          {forecastLines(report, labels, collapsed).map((line) =>
            line.figures === null ? (
              <tr key={line.key}>
                <th
                  scope="colgroup"
                  colSpan={columnCount}
                  className="px-2 pt-4 pb-1 text-left text-xs font-semibold uppercase tracking-wide text-gray-600 dark:text-gray-400"
                >
                  <span className="sticky left-2">{line.name}</span>
                </th>
              </tr>
            ) : (
              <tr
                key={line.key}
                className={cn(
                  'border-t border-gray-100 dark:border-gray-700/50 text-gray-900 dark:text-gray-100',
                  LINE_BACKGROUND[line.kind],
                  line.kind === 'result' && 'font-bold',
                  (line.kind === 'total' || line.row?.kind === 'group') && 'font-medium',
                )}
              >
                {nameCell(line)}
                {line.figures.months.map((cell, i) => monthCell(line, cell, i))}
                <td className={cn(FIGURE_CELL, BOUNDARY, line.kind !== 'result' && 'font-semibold')}>{figure(line.figures.total)}</td>
                {compare && comparisonCells(line)}
              </tr>
            ),
          )}
        </tbody>
      </table>
    </div>
  );
}
