import type { TransactionStatus } from "../transactions/entities/transaction.entity";

/**
 * The shapes of an assistant's proposals about waiting bank rows
 * (docs/specs/bank-sync-assistant-matches.md).
 */

/** What an assistant may propose: never an import, never a delete. */
export const BANK_ROW_DECISIONS = ["merge", "keep", "except"] as const;
export type BankRowDecision = (typeof BANK_ROW_DECISIONS)[number];

/**
 * Where a proposal came from: the assistant inside Monize, or a connection to
 * the MCP server. Kept beside the name because a name can be missing, and a
 * connection whose name could not be read must not pass for the one inside.
 */
export const BANK_ROW_SOURCES = ["monize", "mcp"] as const;
export type BankRowSource = (typeof BANK_ROW_SOURCES)[number];

/** Which assistant proposed a decision, as a card, the inbox and the log show it. */
export interface BankRowAssistant {
  assistantSource: BankRowSource;
  /** The connection's name; null for `monize`, and for an `mcp` one that could not be named. */
  assistantName: string | null;
}

/**
 * The assistant a stored proposal names. Anything but an explicit `monize` is a
 * connection: what cannot be told is shown as unnamed, never as the one inside.
 */
export function bankRowAssistant(
  stored: Partial<BankRowAssistant> | null | undefined,
): BankRowAssistant {
  if (stored?.assistantSource === "monize") {
    return { assistantSource: "monize", assistantName: null };
  }
  const name = stored?.assistantName;
  return {
    assistantSource: "mcp",
    assistantName: typeof name === "string" && name !== "" ? name : null,
  };
}

/** Proposals one tool call may make. */
export const MAX_BANK_ROW_PROPOSALS = 25;
/** Waiting rows one list returns; rows with no open proposal come first. */
export const MAX_BANK_ROWS_LISTED = 50;
/** Stored when the assistant gave no reason: the column is NOT NULL. */
export const DEFAULT_BANK_ROW_REASON = "No reason given.";
/** Entries the decision log lists. */
export const MAX_BANK_ROW_LOG_ENTRIES = 50;

/** What a card showed and the write compares again, under its locks. Money at the column's scale. */
export interface BankRowExpectation {
  bankDate: string;
  bankAmount: string;
  bankReference: string | null;
  entryDate: string;
  entryAmount: string;
  entryReference: string | null;
  entryStatus: TransactionStatus;
  /** Whether a merge moves the entry's date: a row turned into a transfer or a split since is another card. */
  movesDate: boolean;
}

/** The bank's row, as a person or an assistant sees it: never its key. */
export interface BankRowView {
  date: string;
  /** Signed, a decimal string, in `currencyCode`. */
  amount: string;
  currencyCode: string;
  payee: string | null;
  description: string | null;
  reference: string | null;
}

/** The register entry a bank row looks like. */
export interface BankRowEntryView {
  transactionId: string;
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

/** The confirmation card of one decision. */
export interface BankRowCard extends BankRowAssistant {
  decision: BankRowDecision;
  bank: BankRowView;
  entry: BankRowEntryView;
  /** Whether a merge moves the entry's date: not for a transfer or a split. */
  movesDate: boolean;
}

/** What `ai_review_requests.proposal` holds for kind `bank_sync_match`. */
export interface StoredBankRowProposal extends BankRowAssistant {
  decision: BankRowDecision;
  expected: BankRowExpectation;
  bank: BankRowView;
  proposedAt: string;
}

/** One waiting row as the tool lists it. */
export interface LlmWaitingBankRow {
  rowId: string;
  account: string;
  bankRow: BankRowView;
  registerEntry: BankRowEntryView;
  daysApart: number;
  allowedDecisions: BankRowDecision[];
  /** `waiting`: a proposal is open; `dismissed`: the user turned the last one down. */
  proposal: "none" | "waiting" | "dismissed";
}

export interface LlmWaitingBankRows {
  rows: LlmWaitingBankRow[];
  totalCount: number;
  truncated: boolean;
  /** Accounts that hold rows Monize has not stored: the user must open their review once, or their preview while the first import is not confirmed. */
  openPreviewFor: string[];
}

export interface BankRowProposalInput {
  rowId: string;
  decision: BankRowDecision;
  reason?: string;
}

export interface LlmBankRowProposalResult {
  rowId: string;
  proposed: boolean;
  /** Why not; absent when proposed. */
  error?: string;
}

/** Who proposes: the key a claim would store, where it came from, and the name the log shows. */
export interface BankRowProposer {
  key: string;
  source: BankRowSource;
  name: string | null;
}

/** One entry of the log in Settings > Bank sync. */
export interface BankRowDecisionView extends BankRowAssistant {
  id: string;
  decision: BankRowDecision;
  decidedAt: string;
  accountId: string;
  accountName: string;
  /** Null once the transaction was deleted. */
  transactionId: string | null;
  bank: BankRowView;
  before: BankRowEntryState;
  after: BankRowEntryState;
  undoneAt: string | null;
}

/** The fields of the entry a decision can change. */
export interface BankRowEntryState {
  date: string;
  reference: string | null;
  status: TransactionStatus;
}

export interface BankRowUndoView {
  entry: BankRowDecisionView;
  /** Whether the bank row will be offered again; false when it is before the cut-off, or its bank is not linked any more. */
  waitsAgain: boolean;
}
