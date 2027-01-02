import { moneyDecimalsForCurrency, sumMoney } from '@/lib/format';
import { duplicateOptions, type DuplicateChoice } from '@/lib/import-duplicates';
import type { BankSyncPreview, BankSyncPreviewOutcome, BankSyncPreviewRow } from '@/types/bank-sync';

/** The filter tabs of the preview: every row, or the rows of one outcome. */
export const PREVIEW_FILTERS = [
  'all',
  'new',
  'possible_duplicate',
  'duplicate',
  'excluded',
  'refused',
  'pending',
  'before_cutoff',
] as const;
export type PreviewFilter = (typeof PREVIEW_FILTERS)[number];

/** The tabs of a review: every row in it is undecided, so the other outcomes have none. */
export const REVIEW_FILTERS = ['all', 'new', 'possible_duplicate'] as const satisfies readonly PreviewFilter[];

/**
 * The rows a review lists: the ones that need a decision. A server that does not
 * say so lists every row a person can decide.
 */
export function undecidedRows(rows: readonly BankSyncPreviewRow[]): BankSyncPreviewRow[] {
  return rows.filter(
    (row) => row.needsDecision ?? (row.outcome === 'new' || row.outcome === 'possible_duplicate'),
  );
}

/**
 * A review's rows with the possible duplicates first: they are what a
 * notification asks the person to decide. Each group keeps the bank's order.
 */
export function duplicatesFirst(rows: readonly BankSyncPreviewRow[]): BankSyncPreviewRow[] {
  return [
    ...rows.filter((row) => row.outcome === 'possible_duplicate'),
    ...rows.filter((row) => row.outcome !== 'possible_duplicate'),
  ];
}

/** How many rows each tab holds, counted from the rows themselves. */
export function previewFilterCounts(rows: readonly BankSyncPreviewRow[]): Record<PreviewFilter, number> {
  const counts: Record<PreviewFilter, number> = {
    all: rows.length,
    new: 0,
    possible_duplicate: 0,
    duplicate: 0,
    excluded: 0,
    refused: 0,
    pending: 0,
    before_cutoff: 0,
  };
  for (const row of rows) counts[row.outcome] += 1;
  return counts;
}

/** The rows a tab shows, in the order the bank listed them. */
export function filterPreviewRows(
  rows: readonly BankSyncPreviewRow[],
  filter: PreviewFilter,
): BankSyncPreviewRow[] {
  return filter === 'all' ? [...rows] : rows.filter((row) => row.outcome === filter);
}

/** The pill colour of each outcome; the label is the catalog's. */
export const OUTCOME_VARIANTS: Record<
  BankSyncPreviewOutcome,
  'green' | 'gray' | 'red' | 'amber' | 'blue' | 'purple'
> = {
  new: 'green',
  possible_duplicate: 'amber',
  duplicate: 'gray',
  excluded: 'purple',
  refused: 'red',
  pending: 'amber',
  before_cutoff: 'blue',
};

/** A decimal string from the API as a number, or null when there is none or it is unreadable. */
export function previewAmount(value: string | null | undefined): number | null {
  if (value === null || value === undefined || value.trim() === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/** The keys a sync would write, by the decision that writes them. */
export interface PreviewWrites {
  importKeys: readonly string[];
  mergeKeys: readonly string[];
  replaceKeys: readonly string[];
}

export interface PreviewBalances {
  /** The account's balance after the import; null when a figure it needs is missing. */
  after: number | null;
  /** The bank's balance minus `after`; null when the two cannot be compared. */
  difference: number | null;
}

/**
 * The balance and the difference as the choices stand: the account's balance
 * plus what the server says each chosen row adds (`balanceEffects`). Nothing is
 * worked out here but the sum, so a later date, a merge or a deleted
 * transaction count as the server counts them. The server's `difference` is
 * null when the bank's balance is unknown or in another currency, and then
 * there is none to show whatever is chosen. `pickEffects` are the effects of
 * the merges into a transaction found by hand, which no row carries.
 */
export function previewBalances(
  preview: Pick<BankSyncPreview, 'rows' | 'currencyCode' | 'monizeBalance' | 'bankBalance' | 'difference'>,
  writes: PreviewWrites,
  pickEffects: readonly (string | null)[] = [],
): PreviewBalances {
  const rows = new Map(preview.rows.map((row) => [row.externalKey, row]));
  const effects = [
    ...writes.importKeys.map((key) => previewAmount(rows.get(key)?.balanceEffects?.import)),
    ...writes.mergeKeys.map((key) => previewAmount(rows.get(key)?.balanceEffects?.merge)),
    ...writes.replaceKeys.map((key) => previewAmount(rows.get(key)?.balanceEffects?.replace)),
    ...pickEffects.map(previewAmount),
  ];
  const terms = [previewAmount(preview.monizeBalance), ...effects];
  const known = terms.filter((term): term is number => term !== null);
  if (known.length !== terms.length) return { after: null, difference: null };

  const decimals = moneyDecimalsForCurrency(preview.currencyCode);
  const after = sumMoney(known, decimals);
  const bank = preview.difference === null ? null : previewAmount(preview.bankBalance?.amount);
  return { after, difference: bank === null ? null : sumMoney([bank, -after], decimals) };
}

/**
 * The tab to show first: the possible duplicates when there are any, since
 * they wait for a decision; else the rows the import would write; else every
 * row, so a preview of nothing new does not open on an empty tab.
 */
export function initialPreviewFilter(preview: Pick<BankSyncPreview, 'summary'>): PreviewFilter {
  if ((preview.summary.possibleDuplicate ?? 0) > 0) return 'possible_duplicate';
  return preview.summary.new > 0 ? 'new' : 'all';
}

/**
 * The possible duplicates of a preview with the choices each offers: the
 * actions the server allows for its pair, plus leaving it for later (the
 * default) and adding it to the exceptions. A pair whose transaction was
 * matched to another row by hand (`takenIds`) offers nothing that touches it.
 */
export function duplicateRowsOf(
  rows: readonly BankSyncPreviewRow[],
  takenIds: ReadonlySet<string> = new Set(),
): PossibleDuplicateRow[] {
  return rows.flatMap((row) => {
    if (row.outcome !== 'possible_duplicate' || row.externalKey === null) return [];
    const transactionId = row.existingTransaction?.id ?? null;
    const taken = transactionId !== null && takenIds.has(transactionId);
    const allowed = (row.duplicateActions ?? []).filter((action) => !taken || action === 'import');
    return [
      { key: row.externalKey, options: duplicateOptions(allowed, ['later', 'except']), transactionId, taken },
    ];
  });
}

export interface PossibleDuplicateRow {
  key: string;
  options: DuplicateChoice[];
  /** The transaction it pairs with. */
  transactionId: string | null;
  /** That transaction was matched to another bank row by hand. */
  taken: boolean;
}

/** The transaction each possible duplicate pairs with, by row key. */
export function duplicatePairsOf(rows: readonly BankSyncPreviewRow[]): ReadonlyMap<string, string> {
  return new Map(
    rows.flatMap((row) =>
      row.outcome === 'possible_duplicate' && row.externalKey !== null && row.existingTransaction
        ? [[row.externalKey, row.existingTransaction.id] as const]
        : [],
    ),
  );
}

/**
 * The rows whose pair a new read leaves as it was: the only ones a decision
 * still stands for. A decision was made about the transaction shown beside the
 * row, so one that now pairs with another transaction was never made about it.
 * A row not shown before has no decision to lose.
 */
export function keysWithSamePair(
  shown: ReadonlyMap<string, string>,
  read: ReadonlyMap<string, string>,
): string[] {
  return [...read].flatMap(([key, id]) => ((shown.get(key) ?? id) === id ? [key] : []));
}

/** The keys of the rows a selection can name: the new rows, which are the only ones the server accepts. */
export function selectableKeys(rows: readonly BankSyncPreviewRow[]): string[] {
  return rows.flatMap((row) => (row.outcome === 'new' && row.externalKey !== null ? [row.externalKey] : []));
}

/** The keys of the rows that are exceptions, which "Remove from exceptions" can take back. */
export function exceptionKeys(rows: readonly BankSyncPreviewRow[]): string[] {
  return rows.flatMap((row) => (row.outcome === 'excluded' && row.externalKey !== null ? [row.externalKey] : []));
}
