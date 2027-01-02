import type { EntityManager } from "typeorm";
import {
  allowedDuplicateActions,
  loadDuplicateCandidates,
  mergeMovesDate,
  type DuplicateCandidate,
} from "../import-preview/possible-duplicates";
import { MONEY_SCALE, roundMoney } from "../common/round.util";
import { findBankRowDuplicates } from "./bank-sync-duplicates";
import {
  BANK_ROW_DECISIONS,
  type BankRowDecision,
  type BankRowEntryView,
  type BankRowExpectation,
  type BankRowView,
} from "./bank-row-decisions.types";
import {
  loadStoredWaitingRows,
  type StoredWaitingRow,
  type WaitingBankRow,
} from "./bank-sync-waiting-rows";

/** A waiting row with the register entry it looks like now. */
export interface WaitingPair {
  row: StoredWaitingRow;
  existing: DuplicateCandidate;
}

/** Money as the comparisons and the log write it: at the column's scale. */
export function moneyKey(amount: number): string {
  return roundMoney(amount, MONEY_SCALE).toFixed(MONEY_SCALE);
}

/**
 * The waiting rows of one account paired with the register as it is now. Every
 * row that waits is offered to the matcher at once, as a preview does, so each
 * entry pairs with one row; a row that looks like nothing any more is absent.
 */
export async function loadWaitingPairs(
  m: EntityManager,
  userId: string,
  accountId: string,
): Promise<WaitingPair[]> {
  const rows = await loadStoredWaitingRows(m, userId, accountId);
  if (rows.length === 0) return [];
  const pairs = await findBankRowDuplicates(
    m,
    userId,
    { id: accountId, accountType: rows[0].accountType },
    rows,
  );
  return rows.flatMap((row) => {
    const existing = pairs.get(row.externalKey);
    return existing === undefined ? [] : [{ row, existing }];
  });
}

/**
 * How many possible duplicates wait in an account now: what
 * `held_duplicate_count` says after a write that did not read them all. A row
 * skipped as new can have come to look like an entry since, and a held one not
 * to, so the count is never moved by one.
 */
export async function countWaitingPairs(
  m: EntityManager,
  userId: string,
  accountId: string,
): Promise<number> {
  return (await loadWaitingPairs(m, userId, accountId)).length;
}

/**
 * The pair a proposal named, if the two still fit: the row waits, and the
 * transaction has its amount, is dated within the window and is not linked to
 * a bank row. It does not ask the matcher to choose again: with two identical
 * rows, deciding one frees its entry, and the matcher may then give that entry
 * to the other row although nothing about the proposed pair has changed.
 */
export async function loadProposedPair(
  m: EntityManager,
  userId: string,
  accountId: string,
  waitingRowId: string,
  transactionId: string,
): Promise<WaitingPair | null> {
  const row = (await loadStoredWaitingRows(m, userId, accountId)).find(
    ({ id }) => id === waitingRowId,
  );
  if (row === undefined) return null;
  const candidates = await loadDuplicateCandidates(
    m,
    userId,
    { id: accountId, accountType: row.accountType },
    [{ date: row.transactionDate, amount: row.amount }],
    { excludeBankSynced: true },
  );
  const existing = candidates.find(({ id }) => id === transactionId);
  return existing === undefined ? null : { row, existing };
}

/** What may be decided about a pair without importing or deleting anything. */
export function allowedBankRowDecisions(
  existing: DuplicateCandidate,
): BankRowDecision[] {
  const actions = allowedDuplicateActions(existing);
  return BANK_ROW_DECISIONS.filter(
    (decision) => decision === "except" || actions.includes(decision),
  );
}

/** What a card states about a pair, and the write compares. */
export function expectationOf({
  row,
  existing,
}: WaitingPair): BankRowExpectation {
  return {
    bankDate: row.transactionDate,
    bankAmount: moneyKey(row.amount),
    bankReference: row.referenceNumber,
    entryDate: existing.transactionDate,
    entryAmount: moneyKey(existing.amount),
    entryReference: existing.referenceNumber,
    entryStatus: existing.status,
    movesDate: mergeMovesDate(existing),
  };
}

const EXPECTED_FIELDS = [
  "bankDate",
  "bankAmount",
  "bankReference",
  "entryDate",
  "entryAmount",
  "entryReference",
  "entryStatus",
  "movesDate",
] as const satisfies readonly (keyof BankRowExpectation)[];

/** Whether the pair is still exactly what a card or a proposal saw. */
export function meetsExpectation(
  pair: WaitingPair,
  expected: BankRowExpectation,
): boolean {
  const now = expectationOf(pair);
  return EXPECTED_FIELDS.every((field) => now[field] === expected[field]);
}

export function bankRowView(
  row: WaitingBankRow & { currencyCode: string },
  decimals: number,
): BankRowView {
  return {
    date: row.transactionDate,
    amount: roundMoney(row.amount, decimals).toFixed(decimals),
    currencyCode: row.currencyCode,
    payee: row.payeeText,
    description: row.description,
    reference: row.referenceNumber,
  };
}

export function bankRowEntryView(
  existing: DuplicateCandidate,
): BankRowEntryView {
  return {
    transactionId: existing.id,
    date: existing.transactionDate,
    payee: existing.payeeName,
    category: existing.categoryName,
    description: existing.description,
    reference: existing.referenceNumber,
    status: existing.status,
    isTransfer: existing.isTransfer,
    isSplit: existing.isSplit,
    transferAccount: existing.transferAccountName,
  };
}
