'use client';

import { useTranslations } from 'next-intl';
import { useDateFormat } from '@/hooks/useDateFormat';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import { pivotFigureText } from '@/lib/pivot-table';
import { provisionalCountOf } from '@/lib/provisional-amount';
import type { PivotFigure, PivotReconciliation } from '@/types/pivot';
import type { PivotExportSection } from './usePivotPresentation';

export interface PivotReconciliationLine {
  key: string;
  label: string;
  figure: PivotFigure;
  text: string;
  /** Accounts total, Tagged total and Unassigned, in bold. */
  total: boolean;
  /** Money in no value of the key: a known figure other than zero. */
  warning: boolean;
}

export interface PivotReconciliationView {
  title: string;
  /** What the figures cover, which is not what the table above covers. */
  scope: string;
  amountLabel: string;
  lines: PivotReconciliationLine[];
  /** Why there are no figures, when there are none. */
  notComputed: string | null;
  /** What to look for when something is unassigned. */
  hint: string | null;
  /** The rate a withheld figure is missing. */
  missingRate: string | null;
  provisionalCount: number;
  exportSection: PivotExportSection;
}

/**
 * How a pivot's reconciliation reads, on the screen and in the CSV and PDF
 * exports (docs/specs/custom-report-pivot.md section 9). Its figures are money
 * in `currency` even where the table above counts transactions. `null` when the
 * report has none.
 */
export function usePivotReconciliation(
  reconciliation: PivotReconciliation | undefined,
  currency: string,
): PivotReconciliationView | null {
  const t = useTranslations('reports');
  const tc = useTranslations('common');
  const { formatCurrency } = useNumberFormat();
  const { formatDate } = useDateFormat();
  if (!reconciliation) return null;

  const title = t('pivot.reconciliation.title');
  const scope = t('pivot.reconciliation.scope', { date: formatDate(reconciliation.asOf) });
  const amountLabel = t('pivot.reconciliation.amount');

  if (reconciliation.notComputedReason) {
    const notComputed = t(`pivot.reconciliation.notComputed.${reconciliation.notComputedReason}`);
    return {
      title,
      scope,
      amountLabel,
      lines: [],
      notComputed,
      hint: null,
      missingRate: null,
      provisionalCount: 0,
      exportSection: { title, headers: [scope], csvRows: [[notComputed]], pdfRows: [[notComputed]] },
    };
  }

  const line = (key: string, label: string, figure: PivotFigure, total = false): PivotReconciliationLine => ({
    key,
    label,
    figure,
    text: pivotFigureText(figure, (value) => formatCurrency(value, currency), {
      knownPart: (amount) => t('pivot.knownPart', { amount }),
      partial: t('pivot.partial'),
      unknown: tc('unknownAmount.srLabel'),
    }),
    total,
    warning: key === 'unassigned' && figure.value !== null && figure.value !== 0,
  });
  const { tagKey, accounts, accountsTotal, taggedTotal, unassigned, missingCurrencies, provisionalCount } = reconciliation;
  const lines = [
    ...accounts.map(({ id, name, figure }) => line(id, name, figure)),
    line('accountsTotal', t('pivot.reconciliation.accountsTotal'), accountsTotal, true),
    line('taggedTotal', t('pivot.reconciliation.taggedTotal', { key: tagKey }), taggedTotal, true),
    line('unassigned', t('pivot.reconciliation.unassigned'), unassigned, true),
  ];

  const hint = lines.some(({ warning }) => warning) ? t('pivot.reconciliation.unassignedHint', { key: tagKey }) : null;
  const missingRate =
    missingCurrencies.length > 0
      ? t('pivot.reconciliation.missingRate', {
          currencies: missingCurrencies.join(', '),
          displayCurrency: currency,
          date: formatDate(reconciliation.rateDate),
        })
      : null;
  const estimated = provisionalCountOf(provisionalCount);
  // A file is read without the screen, so it carries the notes the block shows.
  const noteRows = [missingRate, hint, estimated > 0 ? t('provisionalData.notice', { count: estimated }) : null]
    .filter((note) => note !== null)
    .map((note) => [note]);

  return {
    title,
    scope,
    amountLabel,
    lines,
    notComputed: null,
    hint,
    missingRate,
    provisionalCount,
    exportSection: {
      title,
      headers: [scope, amountLabel],
      csvRows: [
        ...lines.map(({ label, figure, text }) => [label, figure.value ?? text]),
        ...(noteRows.length > 0 ? [[], ...noteRows] : []),
      ],
      pdfRows: [...lines.map(({ label, text }) => [label, text]), ...noteRows],
    },
  };
}
