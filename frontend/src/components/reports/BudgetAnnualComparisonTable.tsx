'use client';

import Link from 'next/link';
import { Fragment } from 'react';
import { useTranslations } from 'next-intl';
import { ChevronRightIcon } from '@heroicons/react/24/outline';
import { Th } from '@/components/ui/Table';
import { UnknownAmount } from '@/components/ui/UnknownAmount';
import { PartialTrendFigure } from '@/components/budgets/PartialTrendFigure';
import { useChartDateFormat } from '@/hooks/useChartDateFormat';
import { gainLossColor } from '@/lib/format';
import { cn } from '@/lib/utils';
import {
  annualRowHref,
  annualRowName,
  flattenAnnualRows,
  monthBounds,
  type AnnualRowLabels,
  type AnnualSectionKind,
} from '@/lib/budget-annual-report';
import type { AnnualReportCell, AnnualReportRow, BudgetAnnualReport } from '@/types/budget';

interface BudgetAnnualComparisonTableProps {
  report: BudgetAnnualReport;
  showYtd: boolean;
  collapsed: ReadonlySet<string>;
  onToggleRow: (key: string) => void;
  rowLabels: AnnualRowLabels;
  formatCurrency: (amount: number) => string;
}

/** A period column: its caption, which figure of a row it reads, and its dates for the drill-down. */
interface PeriodColumn {
  key: string;
  label: string;
  /** Spelled out for a screen reader and the drill-down's name. */
  longLabel: string;
  cellOf: (figures: { months: AnnualReportCell[]; total: AnnualReportCell; ytd: AnnualReportCell | null }) => AnnualReportCell | null;
  startDate: string;
  endDate: string;
}

// The line column stays in view while the months scroll past it.
const STICKY_CELL = 'sticky left-0 z-10 bg-white dark:bg-gray-800';
const FIGURE_CELL = 'px-2 py-1.5 text-right text-sm whitespace-nowrap tabular-nums';
// Each period's three figures are one group; a rule marks where the next begins.
const GROUP_START = 'border-l border-gray-200 dark:border-gray-700';
const TOTAL_ROW = 'bg-gray-50 dark:bg-gray-900/40 font-medium text-gray-900 dark:text-gray-100';

/**
 * The annual Budget vs Actual table (docs/specs/budget-monthly-plan.md
 * section 6): every line's twelve months, the year and, when asked for, the
 * year to date, each as Budget, Actual and Variance; income and expenses in
 * their own sections with a parent's subtotal over its subcategories, and the
 * net cash flow under both. An actual opens the transactions it counts.
 */
export function BudgetAnnualComparisonTable({
  report,
  showYtd,
  collapsed,
  onToggleRow,
  rowLabels,
  formatCurrency,
}: BudgetAnnualComparisonTableProps) {
  const t = useTranslations('reports');
  const formatDate = useChartDateFormat();
  const year = report.year;

  const columns: PeriodColumn[] = [
    ...report.months.map((monthKey, index) => ({
      key: monthKey,
      label: formatDate(`${monthKey}-01`, 'MMM'),
      longLabel: formatDate(`${monthKey}-01`, 'MMMM yyyy'),
      cellOf: (f: { months: AnnualReportCell[] }) => f.months[index] ?? null,
      ...monthBounds(monthKey),
    })),
    {
      key: 'year',
      label: t('budgetAnnual.colYear'),
      longLabel: String(year),
      cellOf: (f) => f.total,
      startDate: `${year}-01-01`,
      endDate: `${year}-12-31`,
    },
    ...(showYtd && report.ytdThrough !== null
      ? [
          {
            key: 'ytd',
            label: t('budgetAnnual.colYtd'),
            longLabel: t('budgetAnnual.ytdThrough', {
              month: formatDate(`${report.ytdThrough}-01`, 'MMMM yyyy'),
            }),
            cellOf: (f: { ytd: AnnualReportCell | null }) => f.ytd,
            startDate: `${year}-01-01`,
            endDate: monthBounds(report.ytdThrough).endDate,
          },
        ]
      : []),
  ];
  const columnCount = 1 + columns.length * 3;

  const varianceText = (variance: number) => `${variance > 0 ? '+' : ''}${formatCurrency(variance)}`;

  const figureCells = (
    cell: AnnualReportCell | null,
    section: AnnualSectionKind | 'net',
    href: string | null,
    name: string,
    period: string,
  ) => {
    if (cell === null) {
      return (
        <>
          <td className={cn(FIGURE_CELL, GROUP_START)} />
          <td className={FIGURE_CELL} />
          <td className={FIGURE_CELL} />
        </>
      );
    }
    const actualText =
      cell.actual === null ? (
        <PartialTrendFigure points={[{ valuationComplete: false, missingRatePairs: cell.missingRatePairs }]}>
          {formatCurrency(cell.knownActual)}
        </PartialTrendFigure>
      ) : (
        formatCurrency(cell.actual)
      );
    // Spending over its plan is the bad direction; income and the net over theirs the good one.
    const varianceColor =
      cell.variance === null ? '' : gainLossColor(section === 'expense' ? -cell.variance : cell.variance);
    return (
      <>
        <td className={cn(FIGURE_CELL, GROUP_START, 'text-gray-600 dark:text-gray-400')}>
          {cell.budgetedComplete === false ? (
            <PartialTrendFigure
              points={[{ valuationComplete: false, missingRatePairs: cell.budgetedMissingRatePairs }]}
            >
              {formatCurrency(cell.budgeted)}
            </PartialTrendFigure>
          ) : (
            formatCurrency(cell.budgeted)
          )}
        </td>
        <td className={cn(FIGURE_CELL, 'text-gray-900 dark:text-gray-100')}>
          {href ? (
            <Link
              href={href}
              className="hover:underline focus-visible:underline"
              aria-label={t('budgetAnnual.openTransactions', { name, period })}
            >
              {actualText}
            </Link>
          ) : (
            actualText
          )}
        </td>
        <td className={cn(FIGURE_CELL, varianceColor)}>
          {cell.variance === null ? (
            <UnknownAmount reasonText={t('budgetAnnual.varianceUnknown')} />
          ) : (
            varianceText(cell.variance)
          )}
        </td>
      </>
    );
  };

  const lineRow = (row: AnnualReportRow, depth: number, hasChildren: boolean, expanded: boolean, section: AnnualSectionKind) => {
    const name = annualRowName(row, section, rowLabels);
    return (
      <tr key={row.key} className={cn('border-t border-gray-100 dark:border-gray-700/50', row.kind === 'group' && 'font-medium')}>
        <td className={cn(STICKY_CELL, 'px-2 py-1.5')}>
          <div className="flex items-center gap-1" style={{ paddingLeft: `${depth * 1.25}rem` }}>
            {hasChildren ? (
              <button
                type="button"
                onClick={() => onToggleRow(row.key)}
                aria-expanded={expanded}
                aria-label={t(expanded ? 'budgetAnnual.collapseRow' : 'budgetAnnual.expandRow', { name })}
                className="rounded p-0.5 text-gray-500 hover:text-gray-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:text-gray-400 dark:hover:text-gray-100"
              >
                <ChevronRightIcon
                  className={cn('h-4 w-4 transition-transform motion-reduce:transition-none', expanded && 'rotate-90')}
                  aria-hidden="true"
                />
              </button>
            ) : (
              <span className="inline-block w-5" aria-hidden="true" />
            )}
            <span className="text-sm text-gray-900 dark:text-gray-100 whitespace-nowrap">{name}</span>
          </div>
        </td>
        {columns.map((col) => (
          <Fragment key={col.key}>
            {figureCells(col.cellOf(row), section, annualRowHref(report.budgetId, row, col.startDate, col.endDate), name, col.longLabel)}
          </Fragment>
        ))}
      </tr>
    );
  };

  const totalRow = (
    key: string,
    label: string,
    figures: { months: AnnualReportCell[]; total: AnnualReportCell; ytd: AnnualReportCell | null },
    section: AnnualSectionKind | 'net',
  ) => (
    <tr key={key} className={cn('border-t border-gray-200 dark:border-gray-700', TOTAL_ROW)}>
      <td className={cn(STICKY_CELL, 'px-2 py-1.5 text-sm whitespace-nowrap bg-gray-50 dark:bg-gray-900')}>{label}</td>
      {columns.map((col) => (
        <Fragment key={col.key}>{figureCells(col.cellOf(figures), section, null, label, col.longLabel)}</Fragment>
      ))}
    </tr>
  );

  const sectionRows = (kind: AnnualSectionKind) => {
    const section = kind === 'income' ? report.income : report.expense;
    const title = kind === 'income' ? t('budgetAnnual.income') : t('budgetAnnual.expenses');
    return (
      <>
        <tr className="border-t border-gray-200 dark:border-gray-700">
          <th
            scope="colgroup"
            colSpan={columnCount}
            className="px-2 pt-4 pb-1 text-left text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400"
          >
            {title}
          </th>
        </tr>
        {section.rows.length === 0 ? (
          <tr>
            <td colSpan={columnCount} className="px-2 py-2 text-sm text-gray-500 dark:text-gray-400">
              {t('budgetAnnual.noLines')}
            </td>
          </tr>
        ) : (
          flattenAnnualRows(section.rows, collapsed).map(({ row, depth, hasChildren, expanded }) =>
            lineRow(row, depth, hasChildren, expanded, kind),
          )
        )}
        {totalRow(`${kind}-total`, kind === 'income' ? t('budgetAnnual.totalIncome') : t('budgetAnnual.totalExpenses'), section, kind)}
      </>
    );
  };

  return (
    <div className="overflow-x-auto">
      <table className="min-w-full border-collapse">
        <thead>
          <tr>
            <Th className={cn(STICKY_CELL, 'px-2')} rowSpan={2}>
              {t('budgetAnnual.colLine')}
            </Th>
            {columns.map((col) => (
              <Th key={col.key} colSpan={3} align="right" className={cn('px-2', GROUP_START)}>
                <span title={col.longLabel}>{col.label}</span>
              </Th>
            ))}
          </tr>
          <tr>
            {columns.map((col) => (
              <Fragment key={col.key}>
                <Th align="right" className={cn('px-2', GROUP_START)}>{t('budgetAnnual.colBudget')}</Th>
                <Th align="right" className="px-2">{t('budgetAnnual.colActual')}</Th>
                <Th align="right" className="px-2">{t('budgetAnnual.colVariance')}</Th>
              </Fragment>
            ))}
          </tr>
        </thead>
        <tbody>
          {sectionRows('income')}
          {sectionRows('expense')}
          {totalRow('net', t('budgetAnnual.netCashFlow'), report.net, 'net')}
        </tbody>
      </table>
    </div>
  );
}
