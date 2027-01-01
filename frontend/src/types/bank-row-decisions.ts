import type { TransactionStatus } from './transaction';

/**
 * An assistant's proposals about bank rows that wait for a decision, and the log
 * of the approved ones. Mirrors `backend/src/bank-sync/bank-row-decisions.types.ts`.
 */
export type BankRowDecision = 'merge' | 'keep' | 'except';

/** The bank's row. `amount` is signed, a decimal string in `currencyCode`. */
export interface BankRowView {
  /** YYYY-MM-DD. */
  date: string;
  amount: string;
  currencyCode: string;
  payee: string | null;
  description: string | null;
  reference: string | null;
}

/** The transaction a bank row looks like. */
export interface BankRowEntry {
  transactionId: string;
  /** YYYY-MM-DD. */
  date: string;
  payee: string | null;
  category: string | null;
  description: string | null;
  reference: string | null;
  status: TransactionStatus;
  isTransfer: boolean;
  isSplit: boolean;
  transferAccount: string | null;
}

/** What the confirmation card of one decision shows. */
export interface BankRowCard {
  decision: BankRowDecision;
  bank: BankRowView;
  entry: BankRowEntry;
  /** Whether a merge moves the entry's date: not for a transfer or a split. */
  movesDate: boolean;
  /** The connection that proposed it; null for the assistant inside Monize. */
  assistantName: string | null;
}

/** The fields of a transaction a decision can change. */
export interface BankRowEntryState {
  /** YYYY-MM-DD. */
  date: string;
  reference: string | null;
  status: TransactionStatus;
}

/** One entry of `GET /bank-sync/decisions`, newest first. */
export interface BankRowDecisionEntry {
  id: string;
  decision: BankRowDecision;
  /** ISO timestamp. */
  decidedAt: string;
  assistantName: string | null;
  accountId: string;
  accountName: string;
  /** Null once the transaction was deleted. */
  transactionId: string | null;
  bank: BankRowView;
  before: BankRowEntryState;
  after: BankRowEntryState;
  /** ISO timestamp; null while the decision stands. */
  undoneAt: string | null;
}

/** `POST /bank-sync/decisions/:id/undo`. */
export interface BankRowUndoResult {
  entry: BankRowDecisionEntry;
  /** False when the bank row is too old, before the start date, or its account is no longer linked. */
  waitsAgain: boolean;
}
