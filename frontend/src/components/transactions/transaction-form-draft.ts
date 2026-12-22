import type { SplitRow } from './split-rows';

/**
 * What another surface hands the New Transaction form to start from: Quick
 * Add's "Full Form" (`docs/specs/quick-add.md`, "The dialog") and the Money
 * inline line's More (`docs/specs/money-transaction-entry.md`). It seeds a
 * NEW entry only; an edit or a duplicate ignores it, and so do the payee and
 * date defaults the other hosts pass.
 *
 * Every field is optional: a blocked entry is handed over too, so whatever the
 * line did not settle stays empty for the reader to fill in.
 */
export interface TransactionFormDraft {
  mode: 'normal' | 'transfer';
  /** The account, or a transfer's FROM account. */
  accountId?: string;
  /** A transfer's TO account. */
  toAccountId?: string;
  /**
   * In the account's currency, at its entry places. Signed for a transaction
   * (a payment negative, a deposit positive); a transfer's magnitude, which
   * the form keeps positive. Absent when the figure was typed in another
   * currency: that one is `originalAmount`.
   */
  amount?: number;
  /**
   * A transaction typed in another currency: the entry currency and the
   * figure in it, signed like `amount`. Seeded exactly as a duplicate of a
   * foreign-entry row seeds them (`entryCurrency`, `foreignAmount`), with the
   * rate fetched for the date, since a draft has no stored rate. Both or
   * neither; ignored in Transfer mode.
   */
  originalCurrencyCode?: string;
  originalAmount?: number;
  /** YYYY-MM-DD. */
  date?: string;
  payeeId?: string;
  /** The payee's name; alone (no `payeeId`) it is a name with no payee yet. */
  payeeName?: string;
  categoryId?: string;
  description?: string;
  referenceNumber?: string;
  tagIds?: string[];
  /**
   * A split entry's lines, in the account's currency, as the inline line
   * holds them (Money's More); `categoryId` is then absent. Ignored in
   * Transfer mode.
   */
  splits?: SplitRow[];
  /**
   * The shared expense entry this transaction is created from: the save sends
   * it, and the server links the two in one step or creates nothing. A transfer
   * cannot be linked, so the form offers no Transfer mode with it.
   */
  sharedEntryId?: string;
}
