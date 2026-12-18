/**
 * A statement an account's owner recorded: the date it closed, the day its
 * period began and the balance it printed. Files are attachments of the
 * statement (`AttachmentParent` kind `accountStatement`).
 */
export interface AccountStatement {
  id: string;
  accountId: string;
  /** The day the statement closed, `YYYY-MM-DD`. */
  statementDate: string;
  /**
   * The previous statement's date, `YYYY-MM-DD`, or null for the first one.
   * Exclusive: the period starts on the day after it.
   */
  periodStart: string | null;
  /** The printed closing balance, or null when none was recorded (not zero). */
  statementBalance: number | null;
  currencyCode: string;
  attachmentCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface EnsureAccountStatementData {
  statementDate: string;
  statementBalance?: number | null;
}

export interface UpdateAccountStatementData {
  statementDate?: string;
  statementBalance?: number | null;
}

/** The row `ensure` answered with, and whether this call created it. */
export interface EnsuredAccountStatement {
  statement: AccountStatement;
  created: boolean;
}
