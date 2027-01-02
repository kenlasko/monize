import { previewAmount, undecidedRows, type PossibleDuplicateRow } from '@/lib/bank-sync-preview';
import { duplicateChoiceOf, type DuplicateChoices } from '@/lib/import-duplicates';
import type {
  BankSyncHandPick,
  BankSyncHandPickAction,
  BankSyncPreviewRow,
  BankSyncRegisterEntry,
} from '@/types/bank-sync';

/**
 * The bank rows a person matched to a transaction in the register by hand
 * (docs/specs/import-duplicate-review.md section 4a). A picked row is in no
 * other list of the review: its checkbox or its decision is set aside, not
 * changed, so taking the match away brings it back.
 */
export interface HandPick {
  entry: BankSyncRegisterEntry;
  action: BankSyncHandPickAction;
  /** The bank row's date and amount when the match was made. */
  bankDate: string;
  bankAmount: string;
  /**
   * The transaction or the bank row changed since: nothing is sent for the row
   * until it is matched again. It does not go back to being imported unasked.
   */
  stale: boolean;
}

/** By the bank row's external key. */
export type HandPicks = ReadonlyMap<string, HandPick>;

/** A bank row that can be matched by hand: undecided, with what the list is ordered by. */
export interface MatchableRow {
  key: string;
  date: string;
  amount: string;
}

export function matchableRow(row: BankSyncPreviewRow): MatchableRow | null {
  if (row.outcome !== 'new' && row.outcome !== 'possible_duplicate') return null;
  if (row.externalKey === null || row.transactionDate === null || row.amount === null) return null;
  return previewAmount(row.amount) === null
    ? null
    : { key: row.externalKey, date: row.transactionDate, amount: row.amount };
}

/**
 * The rows a review lists: the undecided ones, and any row matched by hand. A
 * new read can find that one needs no decision any more, and a match that is
 * sent is never one the person cannot see.
 */
export function reviewRows(
  rows: readonly BankSyncPreviewRow[],
  picks: HandPicks,
): BankSyncPreviewRow[] {
  const undecided = new Set(undecidedRows(rows));
  return rows.filter(
    (row) => undecided.has(row) || (row.externalKey !== null && picks.has(row.externalKey)),
  );
}

/** The rows without a match made by hand, which their own checkbox or decision still speaks for. */
export function rowsWithoutPick(
  rows: readonly BankSyncPreviewRow[],
  picks: HandPicks,
): BankSyncPreviewRow[] {
  return rows.filter((row) => row.externalKey === null || !picks.has(row.externalKey));
}

/** The transactions matched by hand, to any row or to any but `exceptKey`. */
export function pickedTransactionIds(picks: HandPicks, exceptKey?: string): ReadonlySet<string> {
  return new Set(
    [...picks].flatMap(([key, pick]) => (pick.stale || key === exceptKey ? [] : [pick.entry.id])),
  );
}

/**
 * The transactions already spoken for by another row than `key`: matched to it
 * by hand, or merged, kept or replaced as its possible duplicate. One that only
 * looks like an undecided row is not: picking it sets that row free.
 */
export function transactionsInUse(
  key: string,
  picks: HandPicks,
  duplicateRows: readonly PossibleDuplicateRow[],
  choices: DuplicateChoices,
): string[] {
  const decided = duplicateRows.flatMap((row) => {
    if (row.key === key || row.transactionId === null) return [];
    const choice = duplicateChoiceOf(choices, row.key, 'later', row.options);
    return choice === 'merge' || choice === 'keep' || choice === 'replace' ? [row.transactionId] : [];
  });
  return [...new Set([...pickedTransactionIds(picks, key), ...decided])];
}

/**
 * The matches a new read of the bank leaves: one whose row is gone or already
 * decided has nothing to apply to, and one whose row now has another date or
 * amount was not made about it, so it is made again.
 */
export function picksAfterRead(picks: HandPicks, rows: readonly BankSyncPreviewRow[]): HandPicks {
  const read = new Map(rows.map((row) => [row.externalKey, matchableRow(row)]));
  return new Map(
    [...picks].flatMap(([key, pick]) => {
      const row = read.get(key);
      if (!row) return [];
      const same =
        row.date === pick.bankDate && previewAmount(row.amount) === previewAmount(pick.bankAmount);
      return [[key, same ? pick : { ...pick, stale: true }] as const];
    }),
  );
}

export function withStalePicks(picks: HandPicks, keys: readonly string[]): HandPicks {
  const changed = new Set(keys);
  return new Map([...picks].map(([key, pick]) => [key, changed.has(key) ? { ...pick, stale: true } : pick]));
}

/** What the confirmation sends. */
export function handPicksToSend(picks: HandPicks): BankSyncHandPick[] {
  return [...picks].flatMap(([key, { entry, action, bankDate, stale }]) =>
    stale ? [] : [{ key, bankDate, transactionId: entry.id, version: entry.version, action }],
  );
}

/** What the merges move the account's balance by, as the server worked it out. */
export function pickBalanceEffects(picks: HandPicks): (string | null)[] {
  return [...picks.values()].flatMap(({ entry, action, stale }) =>
    stale || action !== 'merge' ? [] : [entry.mergeBalanceEffect],
  );
}

/** The `errorCode` of a refusal whose `errors` name the bank rows to match again. */
export const HAND_PICK_CHANGED = 'BANK_SYNC_HAND_PICK_CHANGED';

/** The bank rows a `HAND_PICK_CHANGED` refusal names. */
export function refusedPickKeys(errors: unknown): string[] {
  if (!Array.isArray(errors)) return [];
  return errors.flatMap((each: unknown) => {
    const key = typeof each === 'object' && each !== null ? (each as { key?: unknown }).key : undefined;
    return typeof key === 'string' ? [key] : [];
  });
}
