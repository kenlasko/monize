'use client';

import React from 'react';
import { useTranslations } from 'next-intl';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import { PartialTotal } from '@/components/ui/PartialTotal';
import type { pageTotals } from '../register-style-data';
import { registerColumnClass, type RegisterColumnId } from '../register-columns';
import { folioDrawnColumns } from './folio-columns';

export interface FolioRegisterFootProps {
  /** The page's totals, in the currency they name (`pageTotals`). */
  totals: ReturnType<typeof pageTotals>;
  cellPadding: string;
  selectionMode: boolean | undefined;
  isSingleAccountView: boolean;
  showRunningBalance: boolean;
  /** The table's hidden set: Folio's Description plus the reader's own. */
  hidden: ReadonlySet<string>;
  /** The columns the rows are filtered by, kept on screen below their tier. */
  filteredColumns?: ReadonlySet<RegisterColumnId>;
}

/**
 * The Folio register's totals row. One cell per column the rows draw, walked
 * from `REGISTER_COLUMN_ORDER` with each column's own tier class, never a
 * colSpan: the tiers hide columns with a class, so a span sized from the
 * columns in the DOM put the totals under Status and Actions at mid widths
 * and past the table's edge on a phone, where it widened the table and
 * squeezed the payee to nothing (#2305).
 */
export function FolioRegisterFoot({
  totals,
  cellPadding,
  selectionMode,
  isSingleAccountView,
  showRunningBalance,
  hidden,
  filteredColumns,
}: FolioRegisterFootProps) {
  const t = useTranslations('transactions');
  const { formatCurrency } = useNumberFormat();

  const cell = (id: RegisterColumnId) => {
    switch (id) {
      case 'payee':
        return (
          <td key={id} className={cellPadding}>
            {t('list.folio.entriesShown', { count: totals.count })}
          </td>
        );
      case 'amount':
        return (
          <React.Fragment key={id}>
            <td className={`${cellPadding} ui-register-money text-right`}>
              <PartialTotal total={totals.payments} displayCurrency={totals.currency}>
                {formatCurrency(totals.payments.value, totals.currency)}
              </PartialTotal>
            </td>
            <td className={`${cellPadding} ui-register-money ui-register-deposit text-right`}>
              <PartialTotal total={totals.deposits} displayCurrency={totals.currency}>
                {formatCurrency(totals.deposits.value, totals.currency)}
              </PartialTotal>
            </td>
          </React.Fragment>
        );
      case 'balance':
        return (
          <td key={id} className={`${cellPadding} ui-register-money ui-register-balance text-right`}>
            <PartialTotal total={totals.net} displayCurrency={totals.currency}>
              {totals.net.value > 0 ? '+' : totals.net.value < 0 ? '-' : ''}
              {formatCurrency(Math.abs(totals.net.value), totals.currency)}
            </PartialTotal>
          </td>
        );
      default:
        return <td key={id} className={`${cellPadding} ${registerColumnClass(id, filteredColumns)}`} />;
    }
  };

  return (
    <tfoot>
      <tr className="ui-register-foot">
        {selectionMode && <td className={cellPadding} />}
        {folioDrawnColumns({ isSingleAccountView, showRunningBalance, hidden }).map(cell)}
      </tr>
    </tfoot>
  );
}
