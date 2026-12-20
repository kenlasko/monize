import type { Account } from '@/types/account';
import type { Transaction } from '@/types/transaction';

/**
 * Which of the Money register's columns the inline entry block lines its
 * fields up under: the same set the register's head draws
 * (`MoneyRegisterHead`, `moneyRegisterColumnCount`).
 */
export interface MoneyInlineColumns {
  selectionMode: boolean;
  /** A register of more than one account leads with Account. */
  showAccount: boolean;
  showNum: boolean;
  showStatus: boolean;
  showRunningBalance: boolean;
  /**
   * The drawn columns' widths in pixels, in the head's order, measured from
   * the register's header cells: the block is one full-width cell laid out
   * as a grid of these. Empty until measured, when the block lays itself out
   * on its own.
   */
  widths: readonly number[];
}

/** The grid columns (1-based) each of the block's fields sits in. */
export interface MoneyInlineGrid {
  account: number | null;
  num: number | null;
  date: number;
  payee: number;
  payment: number;
  deposit: number;
  /** The columns before Payee, where a detail line's label sits. */
  leadEnd: number;
  /** One past the last column. */
  end: number;
}

export function moneyInlineGrid(columns: Omit<MoneyInlineColumns, 'widths'>): MoneyInlineGrid {
  let next = 1;
  const take = (drawn: boolean) => (drawn ? next++ : null);
  take(columns.selectionMode);
  const account = take(columns.showAccount);
  const num = take(columns.showNum);
  const date = next++;
  const payee = next++;
  take(columns.showStatus);
  const payment = next++;
  const deposit = next++;
  take(columns.showRunningBalance);
  next++; // actions
  return { account, num, date, payee, payment, deposit, leadEnd: payee, end: next };
}

/** Why a row opens the full form rather than the inline block, or `null`. */
export type InlineEntryRefusal =
  | 'crossCurrencyTransfer'
  | 'lockedTransfer'
  | 'investment'
  | 'shared'
  | 'jointAccount'
  | 'foreignEntry';

/**
 * Whether a row needs more than Microsoft Money's register line can hold,
 * so that clicking it in Inline mode opens the full transaction form instead
 * (docs/future-plans/money-transaction-entry.md, section 5):
 *
 * - a transfer between accounts in different currencies, whose received
 *   amount and rate the line has no room for;
 * - a split-transfer leg, or a leg whose counterpart is another owner's, which
 *   the form keeps a transfer with no tabs (`conversionLocked`);
 * - a row an investment transaction wrote, edited on the Investments page;
 * - a row linked to a shared expense, whose form is the shared notice;
 * - a row on a joint account, whose payees and categories are the owner's;
 * - a row entered in another currency, whose rate and converted total the
 *   line cannot show.
 */
export function inlineEntryRefusal(
  transaction: Transaction,
  accounts: readonly Account[],
): InlineEntryRefusal | null {
  if (transaction.linkedInvestmentTransactionId) return 'investment';
  if (transaction.sharedExpensePostingId) return 'shared';
  const account = accounts.find((a) => a.id === transaction.accountId) ?? transaction.account;
  if (account?.isJoint) return 'jointAccount';
  if (transaction.originalCurrencyCode && transaction.originalCurrencyCode !== transaction.currencyCode) {
    return 'foreignEntry';
  }
  if (transaction.isTransfer && transaction.linkedTransactionId) {
    const linked = transaction.linkedTransaction;
    if (linked === null || linked?.isSplit) return 'lockedTransfer';
    if (linked && accounts.length > 0 && !accounts.some((a) => a.id === linked.accountId)) {
      return 'lockedTransfer';
    }
    if (linked && linked.currencyCode !== transaction.currencyCode) return 'crossCurrencyTransfer';
  }
  return null;
}

/**
 * The Category picker's value for a transfer to or from another account:
 * Microsoft Money listed the accounts after the categories, and choosing one
 * made the line a transfer.
 */
export const TRANSFER_CHOICE_PREFIX = 'transfer:';

export function transferChoice(accountId: string): string {
  return `${TRANSFER_CHOICE_PREFIX}${accountId}`;
}

export function transferChoiceAccount(value: string): string | null {
  return value.startsWith(TRANSFER_CHOICE_PREFIX) ? value.slice(TRANSFER_CHOICE_PREFIX.length) : null;
}

/**
 * Where a new entry's block sits: where a row dated today sorts, so at the
 * top of a register sorted newest first (and of any other order), at the
 * bottom of one sorted oldest first.
 */
export function newEntryAtBottom(sort: { field: string; direction: string } | undefined): boolean {
  return sort?.field === 'date' && sort.direction === 'asc';
}
