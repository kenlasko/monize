import { HIDEABLE_COLUMNS } from '@/lib/hidden-columns';
import { REGISTER_COLUMN_ORDER, type RegisterColumnId } from '../register-columns';

const HIDEABLE: readonly string[] = HIDEABLE_COLUMNS.transactions;

export interface FolioColumnsInput {
  isSingleAccountView: boolean;
  showRunningBalance: boolean;
  /** The table's hidden set: Folio's Description plus the reader's own. */
  hidden: ReadonlySet<string>;
}

/**
 * The columns a Folio register's rows draw under date groups, in order: no
 * Date column, no FX columns (Folio is never the fee surface), Account only
 * across accounts. The selection column is not a register column; a caller in
 * selection mode draws its cell first. Every full-width row that has to keep
 * the column rules (the totals footer, the date rows) walks this list with
 * each column's own tier class, never a colSpan: the tiers hide columns with
 * a class, so a span sized from the columns in the DOM lands under the wrong
 * column at mid widths (#2305).
 */
export function folioDrawnColumns({
  isSingleAccountView,
  showRunningBalance,
  hidden,
}: FolioColumnsInput): RegisterColumnId[] {
  return REGISTER_COLUMN_ORDER.filter((id) => {
    if (id === 'date' || id === 'paidCurrency' || id === 'paidAmount' || id === 'feePaid') return false;
    if (id === 'account') return !isSingleAccountView;
    if (id === 'balance') return showRunningBalance;
    return !HIDEABLE.includes(id) || !hidden.has(id);
  });
}
