'use client';

import { Children, type ReactNode } from 'react';
import { cn } from '@/lib/utils';

interface ReportToolbarProps {
  /**
   * The report's scope picker: the account picker, or where the report has
   * none, the one picker that chooses what the report is about (a budget, a
   * loan, a security). Always first, at the left of the first row.
   */
  account?: ReactNode;
  /** The date selector, immediately right of `account` on the first row. */
  dateRange?: ReactNode;
  /** The chart / table (or calendar / list) switch, right-justified on the first row. */
  view?: ReactNode;
  /** `ReportToolbarActions` (refresh and export), the right end of the first row. */
  actions?: ReactNode;
  /**
   * Every other control. With a date selector they take a second row of their
   * own, left-justified; without one they follow `account` on the first row.
   */
  children?: ReactNode;
  /**
   * `center` (the default) centres every control on the row and stretches the
   * export to the height of the tallest one; `stretch` stretches the leading
   * controls to the row's height too (a range with `fillRowHeight`).
   * `baseline` aligns the first line of text instead, so a custom range's date
   * fields open below the controls without moving the pickers or the actions.
   * `end` is for fields that carry a label above them, so the inputs line up.
   * Under the last two the trailing group keeps its own height.
   */
  align?: 'center' | 'stretch' | 'baseline' | 'end';
  className?: string;
}

const ROW_ALIGN = {
  center: 'items-center',
  stretch: 'items-stretch',
  baseline: 'items-baseline',
  end: 'items-end',
} as const;

function isPresent(node: ReactNode): boolean {
  return node !== undefined && node !== null && node !== false && node !== '';
}

/**
 * The layout every report toolbar shares (issue #3098):
 *
 * - first row, left: the scope picker, then the date selector;
 * - first row, right: the chart / table switch, then refresh / export;
 * - second row, left: every other control. Without a date selector there is
 *   no second row and those controls follow the scope picker instead.
 *
 * The first row's two ends are two groups, and from `sm` up the leading one
 * has a flex basis of zero: it never pushes the trailing group off the line,
 * and a picker and range too wide for the card wrap inside it instead, so
 * refresh and export stay on the first row at its right edge. On a phone
 * every group takes the card's width, and the trailing one moves to the end
 * (`order-last`) so refresh and export stay under every selector, as
 * `ReportToolbarActions` expects. A slot left empty takes no space, and a
 * report passes only the controls it has.
 */
export function ReportToolbar({
  account,
  dateRange,
  view,
  actions,
  children,
  align = 'center',
  className,
}: ReportToolbarProps) {
  const others = Children.toArray(children);
  const othersBelow = isPresent(dateRange) && others.length > 0;
  const hasTrailing = isPresent(view) || isPresent(actions);
  const stretchesActions = align === 'center' || align === 'stretch';

  return (
    <div data-report-toolbar="" className={cn('flex flex-wrap gap-4', ROW_ALIGN[align], className)}>
      <div
        data-report-toolbar-leading=""
        className={cn(
          'flex w-full min-w-0 flex-wrap gap-4 empty:hidden sm:w-auto sm:flex-1 sm:basis-0',
          ROW_ALIGN[align],
        )}
      >
        {account}
        {dateRange}
        {!othersBelow && others}
      </div>
      {hasTrailing && (
        <div
          data-report-toolbar-trailing=""
          className={cn(
            'flex w-full flex-wrap gap-4 sm:ml-auto sm:w-auto sm:shrink-0',
            stretchesActions ? 'items-center sm:self-stretch' : ROW_ALIGN[align],
            othersBelow && 'order-last sm:order-none',
          )}
        >
          {view}
          {actions}
        </div>
      )}
      {othersBelow && (
        <div data-report-toolbar-secondary="" className="flex w-full flex-wrap items-center gap-4 empty:hidden">
          {others}
        </div>
      )}
    </div>
  );
}
