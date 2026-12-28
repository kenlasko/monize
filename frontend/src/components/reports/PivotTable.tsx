'use client';

import { useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/Button';
import { TABLE_BODY_CLASS, TABLE_CLASS, TH_CLASS, TD_CLASS } from '@/components/ui/Table';
import { ReportToolbar } from '@/components/reports/ReportToolbar';
import { ReportToolbarActions } from '@/components/reports/ReportToolbarActions';
import { cn } from '@/lib/utils';
import { transposePivot, visiblePivotHeaders } from '@/lib/pivot-table';
import { usePivotPresentation, type PivotExportSection } from './usePivotPresentation';
import {
  PivotPercentOf,
  type PivotAxisResult,
  type PivotFigure,
  type PivotHeader,
  type PivotResult,
  type PivotSpecialKey,
} from '@/types/pivot';

/**
 * The table scrolls in its own box, both ways: a header cannot stick to the
 * page from inside one that scrolls sideways. `isolate` keeps the cells'
 * stacking order below the page's own header and menus. The scroll padding is
 * about the pinned cells' size, so a figure reached with Tab stops beside them
 * instead of under them.
 */
const SCROLL_CLASS =
  'isolate max-h-[75dvh] overflow-auto scrollbar-slim scroll-pt-12 scroll-pb-16 sm:scroll-pl-64';

/**
 * Cells that stay put while the rest scrolls under them. Each paints its own
 * opaque background, never its row's, and draws its own hairline: a collapsed
 * border stays behind with the rows. The half of one that lies inside the cell
 * (Folio rules a table top and bottom, Money every cell) goes with it and
 * leaves a clear strip, so each cell sticks a pixel past the edge it holds.
 */
const PINNED_HEAD_CLASS =
  'sticky -top-px bg-white dark:bg-gray-800 shadow-[0_1px_0_0_var(--color-gray-200)] dark:shadow-[0_1px_0_0_var(--color-gray-700)]';
const PINNED_FOOT_CLASS =
  'sticky -bottom-px bg-gray-50 dark:bg-gray-800 shadow-[0_-1px_0_0_var(--color-gray-200)] dark:shadow-[0_-1px_0_0_var(--color-gray-700)]';
const PINNED_COLUMN_CLASS = 'sticky -left-px';

/** The lines of an income statement that sum others, set apart from the categories under them. */
const STATEMENT_LINES: ReadonlySet<PivotSpecialKey> = new Set([
  'income',
  'expense',
  'transfers',
  'netIncome',
  'operatingResult',
  'overallResult',
]);
const isStatementLine = ({ special }: PivotHeader): boolean => !!special && STATEMENT_LINES.has(special);

const STATEMENT_LINE_CLASS = 'font-bold bg-gray-100 dark:bg-gray-700';

/** Whether a column's figures sum others in the table, and so read in bold. */
const isSumColumn = (column: PivotHeader): boolean => !!column.subtotal || isStatementLine(column);

export interface PivotTableProps {
  pivot: PivotResult;
  /** A figure's value as the reader reads it (money, or a count). */
  formatValue: (value: number) => string;
  /** A header's label in the reader's language, on the axis it is on. */
  headerLabel: (axis: PivotAxisResult, header: PivotHeader) => string;
  /** An axis's name, for the corner cell. */
  fieldLabel: (axis: PivotAxisResult) => string;
  /**
   * Open what a cell, a total or the grand total holds: the row header, the
   * column header, either, or neither for the grand total. Absent when the
   * report has nowhere to drill to.
   */
  onDrill?: (row: PivotHeader | undefined, column: PivotHeader | undefined) => void;
  /** Whether a figure has somewhere to drill to; every figure does when absent. */
  canDrill?: (row: PivotHeader | undefined, column: PivotHeader | undefined) => boolean;
  /** Report title and file name for the exports. */
  title: string;
  exportFilename: string;
  /** A table the exports carry below this one (its reconciliation). */
  exportSection?: PivotExportSection;
  /**
   * Swapped rows and columns, for a viewer that exports from its own
   * toolbar and so must know the orientation; uncontrolled when absent.
   */
  swapped?: boolean;
  onSwappedChange?: (swapped: boolean) => void;
  /** Whether the table draws its own export (a viewer whose toolbar has one passes false). */
  showExport?: boolean;
}

/**
 * A custom report's or investment report's pivot table
 * (docs/specs/custom-report-pivot.md section 6): the row field down the side,
 * indented under collapsible subtotals; the column field across the top;
 * row, column and grand totals in bold; a partial figure marked; a share of
 * the row, column or grand total under each figure when one is asked for. The
 * headers, the row names and the closing line stay in view as it scrolls.
 */
export function PivotTable({
  pivot: original,
  formatValue,
  headerLabel,
  fieldLabel,
  onDrill,
  canDrill,
  title,
  exportFilename,
  exportSection,
  swapped: controlledSwapped,
  onSwappedChange,
  showExport = true,
}: PivotTableProps) {
  const t = useTranslations('reports');
  const [ownSwapped, setOwnSwapped] = useState(false);
  const swapped = controlledSwapped ?? ownSwapped;
  const setSwapped = (next: boolean) => {
    setOwnSwapped(next);
    onSwappedChange?.(next);
  };
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set());
  const pivot = useMemo(() => (swapped ? transposePivot(original) : original), [original, swapped]);
  const rows = useMemo(() => visiblePivotHeaders(pivot.rows.headers, collapsed), [pivot, collapsed]);
  const columns = pivot.columns.headers;
  const showsShare = pivot.percentOf !== PivotPercentOf.NONE;
  const {
    valueText,
    shareText,
    figureWithShare,
    rowLabel,
    columnLabel,
    totalRow,
    totalColumn,
    corner,
    overlapNote,
    onExportCsv,
    onExportPdf,
  } = usePivotPresentation(pivot, { formatValue, headerLabel, fieldLabel }, { title, filename: exportFilename, section: exportSection });

  const toggle = (key: string) =>
    setCollapsed((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const figureCell = (
    figure: PivotFigure | undefined,
    row: PivotHeader | undefined,
    column: PivotHeader | undefined,
    className?: string,
  ) => {
    const content = figure ? (
      <>
        <span className={cn('block tabular-nums', figure.incomplete && 'text-amber-700 dark:text-amber-400')}>
          {valueText(figure)}
        </span>
        {showsShare && shareText(figure) && (
          <span className="block text-xs text-gray-500 dark:text-gray-400 tabular-nums">{shareText(figure)}</span>
        )}
      </>
    ) : null;
    const where = [row && rowLabel(row), column && columnLabel(column)].filter(Boolean).join(', ');
    return (
      <td
        key={column ? `c:${column.key}` : 'total'}
        className={cn(TD_CLASS, 'whitespace-nowrap text-right', className)}
      >
        {figure && onDrill && (canDrill?.(row, column) ?? true) ? (
          <button
            type="button"
            className="w-full text-right rounded hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
            aria-label={
              where
                ? t('pivot.drill', { where, amount: figureWithShare(figure) })
                : t('pivot.drillAll', { amount: figureWithShare(figure) })
            }
            onClick={() => onDrill(row, column)}
          >
            {content}
          </button>
        ) : (
          content
        )}
      </td>
    );
  };

  return (
    <div>
      <ReportToolbar
        className="px-4 py-2"
        view={
          <Button
            type="button"
            variant="outline"
            className="w-full sm:w-auto"
            aria-pressed={swapped}
            onClick={() => setSwapped(!swapped)}
          >
            {t('pivot.swap')}
          </Button>
        }
        actions={showExport ? <ReportToolbarActions onExportCsv={onExportCsv} onExportPdf={onExportPdf} /> : undefined}
      />
      {overlapNote && (
        <p className="px-4 pb-2 text-xs text-gray-500 dark:text-gray-400" role="note" data-testid="pivot-overlap-note">
          {overlapNote}
        </p>
      )}
      <div className={SCROLL_CLASS} data-testid="pivot-scroll">
        <table className={TABLE_CLASS} data-testid="pivot-table">
          <thead>
            <tr>
              <th scope="col" className={cn(TH_CLASS, PINNED_HEAD_CLASS, PINNED_COLUMN_CLASS, 'z-30 text-left')}>
                {corner}
              </th>
              {columns.map((column) => (
                <th
                  key={column.key}
                  scope="col"
                  className={cn(TH_CLASS, PINNED_HEAD_CLASS, 'z-20 text-right whitespace-nowrap', isSumColumn(column) && 'font-bold')}
                >
                  {columnLabel(column)}
                </th>
              ))}
              <th scope="col" className={cn(TH_CLASS, PINNED_HEAD_CLASS, 'z-20 text-right font-bold whitespace-nowrap')}>
                {totalColumn}
              </th>
            </tr>
          </thead>
          <tbody className={TABLE_BODY_CLASS}>
            {rows.map((row) => {
              const isCollapsed = collapsed.has(row.key);
              const statementLine = isStatementLine(row);
              const lineClass = statementLine ? STATEMENT_LINE_CLASS : row.subtotal ? 'font-semibold' : undefined;
              const sumClass = cn('font-semibold bg-gray-50 dark:bg-gray-800/60', lineClass);
              return (
                <tr key={row.key}>
                  <th
                    scope="row"
                    className={cn(
                      TD_CLASS,
                      PINNED_COLUMN_CLASS,
                      'z-10 text-left font-normal whitespace-nowrap bg-white dark:bg-gray-800',
                      lineClass,
                    )}
                  >
                    <span className="flex items-center gap-1" style={{ paddingLeft: `${row.depth * 1.25}rem` }}>
                      {row.subtotal ? (
                        <button
                          type="button"
                          className="w-5 shrink-0 text-gray-500 hover:text-gray-900 dark:hover:text-gray-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded"
                          aria-expanded={!isCollapsed}
                          aria-label={t(isCollapsed ? 'pivot.expand' : 'pivot.collapse', { name: rowLabel(row) })}
                          onClick={() => toggle(row.key)}
                        >
                          <span aria-hidden="true">{isCollapsed ? '▸' : '▾'}</span>
                        </button>
                      ) : (
                        row.depth > 0 && <span className="w-5 shrink-0" aria-hidden="true" />
                      )}
                      {row.color && (
                        <span className="w-3 h-3 rounded-full shrink-0" style={{ backgroundColor: row.color }} aria-hidden="true" />
                      )}
                      <span className={cn(row.own && 'italic')}>{rowLabel(row)}</span>
                    </span>
                  </th>
                  {columns.map((column) =>
                    figureCell(pivot.cells[row.key]?.[column.key], row, column, isSumColumn(column) ? sumClass : lineClass),
                  )}
                  {figureCell(pivot.rowTotals[row.key], row, pivot.columns.total, sumClass)}
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr className="font-semibold">
              <th
                scope="row"
                className={cn(TD_CLASS, PINNED_FOOT_CLASS, PINNED_COLUMN_CLASS, 'z-30 text-left whitespace-nowrap')}
              >
                {totalRow}
              </th>
              {columns.map((column) =>
                figureCell(pivot.columnTotals[column.key], pivot.rows.total, column, cn(PINNED_FOOT_CLASS, 'z-20')),
              )}
              {figureCell(
                pivot.grandTotal ?? undefined,
                pivot.rows.total,
                pivot.columns.total,
                cn(PINNED_FOOT_CLASS, 'z-20'),
              )}
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
}
