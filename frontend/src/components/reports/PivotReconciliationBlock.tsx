'use client';

import { ProvisionalDataNotice } from '@/components/reports/ProvisionalDataNotice';
import { ReportToolbar } from '@/components/reports/ReportToolbar';
import { ReportToolbarActions } from '@/components/reports/ReportToolbarActions';
import { TABLE_BODY_CLASS, TABLE_CLASS, TD_CLASS, Th } from '@/components/ui/Table';
import { exportCsvSections } from '@/lib/csv-export';
import { cn } from '@/lib/utils';
import type { PivotReconciliationView } from './usePivotReconciliation';

const WARNING_CLASS = 'text-amber-700 dark:text-amber-400';

/**
 * The Reconciliation block under a pivot table
 * (docs/specs/custom-report-pivot.md section 9): a line per account, what they
 * hold together, what is tagged, and what is in no value of the key. A figure
 * other than zero there is coloured and explained; a refusal is one line.
 *
 * The table's own export carries the block. With no table above it (a period
 * with no transaction) the block draws the export itself, from `exportAs`.
 */
export function PivotReconciliationBlock({
  view,
  exportAs,
}: {
  view: PivotReconciliationView;
  exportAs?: { title: string; filename: string };
}) {
  const { title, headers, csvRows, pdfRows } = view.exportSection;
  return (
    <section className="mt-6 max-w-xl" aria-label={view.title} data-testid="pivot-reconciliation">
      {exportAs && (
        <ReportToolbar
          className="px-4 pb-2"
          actions={
            <ReportToolbarActions
              onExportCsv={() => exportCsvSections(exportAs.filename, [{ title, headers, rows: csvRows }])}
              onExportPdf={async () => {
                const { exportToPdf } = await import('@/lib/pdf-export');
                await exportToPdf({ ...exportAs, additionalTables: [{ title, headers, rows: pdfRows }] });
              }}
            />
          }
        />
      )}
      <h3 className="px-4 text-base font-medium text-gray-900 dark:text-gray-100">{view.title}</h3>
      {view.notComputed ? (
        <p className="mt-1 px-4 text-sm text-gray-500 dark:text-gray-400" role="note">
          {view.notComputed}
        </p>
      ) : (
        <>
          <table className={TABLE_CLASS}>
            <thead>
              <tr>
                <Th scope="col" className="normal-case tracking-normal">
                  {view.scope}
                </Th>
                <Th scope="col" align="right">
                  {view.amountLabel}
                </Th>
              </tr>
            </thead>
            <tbody className={TABLE_BODY_CLASS}>
              {view.lines.map(({ key, label, figure, text, total, warning }) => (
                <tr key={key}>
                  <th scope="row" className={cn(TD_CLASS, 'text-left', total ? 'font-semibold' : 'font-normal')}>
                    {label}
                  </th>
                  <td
                    className={cn(
                      TD_CLASS,
                      'text-right tabular-nums',
                      // A withheld figure is a sentence, too wide for a phone unless it wraps.
                      !figure.incomplete && 'whitespace-nowrap',
                      total && 'font-semibold',
                      (warning || figure.incomplete) && WARNING_CLASS,
                    )}
                  >
                    {text}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {[view.missingRate, view.hint].map(
            (note) =>
              note && (
                <p key={note} className={cn('mt-2 px-4 text-xs', WARNING_CLASS)} role="note">
                  {note}
                </p>
              ),
          )}
          <ProvisionalDataNotice count={view.provisionalCount} className="mt-2 px-4" />
        </>
      )}
    </section>
  );
}
