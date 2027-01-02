import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect } from 'vitest';
import {
  duplicateRowsOf,
  duplicatesFirst,
  exceptionKeys,
  filterPreviewRows,
  initialPreviewFilter,
  keysWithSamePair,
  previewAmount,
  previewBalances,
  previewFilterCounts,
  selectableKeys,
} from './bank-sync-preview';
import type { BankSyncPreviewRow } from '@/types/bank-sync';

const row = (outcome: BankSyncPreviewRow['outcome'], over: Partial<BankSyncPreviewRow> = {}): BankSyncPreviewRow => ({
  outcome,
  externalKey: null,
  refusalReason: null,
  transactionDate: '2026-09-10',
  amount: '-10.0000',
  currencyCode: 'PLN',
  payeeText: 'Shop',
  description: null,
  referenceNumber: null,
  payeeName: null,
  categoryName: null,
  tagNames: [],
  payee: null,
  rules: [],
  operationTag: null,
  ruleInput: null,
  balanceEffects: null,
  ...over,
});

const ROWS = [
  row('new', { payeeText: 'a', externalKey: 'ref:a' }),
  row('new', { payeeText: 'b', externalKey: 'ref:b' }),
  row('duplicate', { externalKey: 'ref:d' }),
  row('excluded', { externalKey: 'ref:e' }),
  row('refused', { refusalReason: 'currency_mismatch' }),
  row('pending'),
  row('before_cutoff'),
  row('before_cutoff'),
];

describe('previewFilterCounts', () => {
  it('counts every tab from the rows', () => {
    expect(previewFilterCounts(ROWS)).toEqual({
      all: 8,
      new: 2,
      possible_duplicate: 0,
      duplicate: 1,
      excluded: 1,
      refused: 1,
      pending: 1,
      before_cutoff: 2,
    });
  });

  it('is all zeros for no rows', () => {
    expect(previewFilterCounts([])).toEqual({
      all: 0,
      new: 0,
      possible_duplicate: 0,
      duplicate: 0,
      excluded: 0,
      refused: 0,
      pending: 0,
      before_cutoff: 0,
    });
  });
});

describe('filterPreviewRows', () => {
  it('shows every row for all, in the bank order, as a copy', () => {
    const shown = filterPreviewRows(ROWS, 'all');
    expect(shown).toEqual(ROWS);
    expect(shown).not.toBe(ROWS);
  });

  it('shows only the rows of one outcome, in order', () => {
    expect(filterPreviewRows(ROWS, 'new').map((r) => r.payeeText)).toEqual(['a', 'b']);
    expect(filterPreviewRows(ROWS, 'refused')).toHaveLength(1);
    expect(filterPreviewRows(ROWS, 'excluded').map((r) => r.externalKey)).toEqual(['ref:e']);
    expect(filterPreviewRows(ROWS, 'before_cutoff')).toHaveLength(2);
  });

  it('shows nothing for an outcome no row has', () => {
    expect(filterPreviewRows([row('new')], 'pending')).toEqual([]);
  });
});

describe('previewAmount', () => {
  it('reads a decimal string', () => {
    expect(previewAmount('-12.3400')).toBe(-12.34);
    expect(previewAmount('0.0000')).toBe(0);
  });

  it.each([null, undefined, '', '  ', 'abc'])('is null for %p, never zero', (value) => {
    expect(previewAmount(value)).toBeNull();
  });
});

describe('initialPreviewFilter', () => {
  const summary = (n: number) => ({
    summary: { new: n, duplicate: 0, excluded: 0, refused: 0, refusedByReason: {}, pending: 0, beforeCutoff: 0 },
  });

  it('opens on the new rows when there are any', () => {
    expect(initialPreviewFilter(summary(3))).toBe('new');
  });

  it('opens on all rows when nothing is new', () => {
    expect(initialPreviewFilter(summary(0))).toBe('all');
  });
});

describe('the keys a selection can name', () => {
  const ROWS_FOR_SELECTION = [
    row('new', { externalKey: 'ref:a' }),
    row('new', { externalKey: 'ref:b' }),
    row('duplicate', { externalKey: 'ref:d' }),
    row('excluded', { externalKey: 'ref:e' }),
    row('refused'),
    // A new row with no key cannot be named, so it cannot be chosen.
    row('new', { externalKey: null }),
  ];

  it('are the new rows with a key, and no other', () => {
    expect(selectableKeys(ROWS_FOR_SELECTION)).toEqual(['ref:a', 'ref:b']);
  });

  it('lists the exceptions, which are the rows that can be taken back', () => {
    expect(exceptionKeys(ROWS_FOR_SELECTION)).toEqual(['ref:e']);
  });
});

describe('possible duplicates', () => {
  it('opens on the possible duplicates when there are any, since they wait for a decision', () => {
    expect(
      initialPreviewFilter({
        summary: {
          new: 3,
          possibleDuplicate: 1,
          duplicate: 0,
          excluded: 0,
          refused: 0,
          refusedByReason: {},
          pending: 0,
          beforeCutoff: 0,
        },
      }),
    ).toBe('possible_duplicate');
  });

  it('lists each possible duplicate with the choices it offers, later and exceptions included', () => {
    expect(
      duplicateRowsOf([
        row('possible_duplicate', { externalKey: 'ref:p', duplicateActions: ['import', 'keep'] }),
        row('new', { externalKey: 'ref:n' }),
      ]),
    ).toEqual([
      { key: 'ref:p', options: ['later', 'keep', 'import', 'except'], transactionId: null, taken: false },
    ]);
  });

  it('offers nothing that touches a transaction matched to another row by hand', () => {
    const pair = row('possible_duplicate', {
      externalKey: 'ref:p',
      duplicateActions: ['import', 'merge', 'keep', 'replace'],
      existingTransaction: { id: 'tx-1' } as BankSyncPreviewRow['existingTransaction'],
    });
    expect(duplicateRowsOf([pair], new Set(['tx-1']))).toEqual([
      { key: 'ref:p', options: ['later', 'import', 'except'], transactionId: 'tx-1', taken: true },
    ]);
    expect(duplicateRowsOf([pair], new Set(['tx-2']))[0].taken).toBe(false);
  });

  it('is not a key a plain selection can name', () => {
    expect(selectableKeys([row('possible_duplicate', { externalKey: 'ref:p' })])).toEqual([]);
  });
});

// The server works out each row's effects from these cases
// (backend/src/bank-sync/bank-sync-balance-effects.spec.ts); the dialog adds them.
const CASES = JSON.parse(
  readFileSync(
    join(__dirname, '..', '..', '..', 'backend', 'src', 'bank-sync', 'bank-sync-balance-cases.json'),
    'utf8',
  ),
) as {
  currencyCode: string;
  monizeBalance: string;
  rows: { key: string; existing: object | null; effects: { import: string; merge?: string; replace?: string } }[];
  selections: {
    name: string;
    importKeys: string[];
    mergeKeys: string[];
    replaceKeys: string[];
    balanceAfter: string;
  }[];
};

describe('duplicatesFirst', () => {
  it("lists the possible duplicates first and keeps the bank's order within each group", () => {
    const rows = (['new', 'possible_duplicate', 'new', 'possible_duplicate'] as const).map(
      (outcome, index) => ({ outcome, externalKey: `k${index}` }) as BankSyncPreviewRow,
    );
    expect(duplicatesFirst(rows).map((row) => row.externalKey)).toEqual(['k1', 'k3', 'k0', 'k2']);
    expect(rows[0].externalKey).toBe('k0');
  });
});

describe('keysWithSamePair', () => {
  it('keeps a row paired with the same transaction, and a row not shown before', () => {
    const shown = new Map([['same', 't-1'], ['moved', 't-2'], ['gone', 't-3']]);
    const read = new Map([['same', 't-1'], ['moved', 't-9'], ['fresh', 't-4']]);
    expect(keysWithSamePair(shown, read)).toEqual(['same', 'fresh']);
  });
});

describe('previewBalances', () => {
  const BANK = '2200.1234';
  const preview = (over: Partial<Parameters<typeof previewBalances>[0]> = {}) => ({
    rows: CASES.rows.map((each) =>
      row(each.existing ? 'possible_duplicate' : 'new', { externalKey: each.key, balanceEffects: each.effects }),
    ),
    currencyCode: CASES.currencyCode,
    monizeBalance: CASES.monizeBalance,
    bankBalance: { amount: BANK, currencyCode: CASES.currencyCode, referenceDate: null },
    difference: '50.0000',
    ...over,
  });
  const nothing = { importKeys: [], mergeKeys: [], replaceKeys: [] };

  it.each(CASES.selections)('$name', (selection) => {
    const after = Number(selection.balanceAfter);
    expect(previewBalances(preview(), selection)).toEqual({
      after,
      difference: Math.round((Number(BANK) - after) * 10_000) / 10_000,
    });
  });

  it('shows no difference when the server compared none, whatever is chosen', () => {
    expect(previewBalances(preview({ difference: null }), nothing)).toEqual({ after: 1000, difference: null });
  });

  it('adds what the merges into a transaction found by hand move it by', () => {
    expect(previewBalances(preview(), nothing, ['-25.0000', '0.0000'])).toEqual({ after: 975, difference: 1225.1234 });
    expect(previewBalances(preview(), nothing, [null])).toEqual({ after: null, difference: null });
  });

  it('answers unknown rather than a partial sum when a chosen row says nothing', () => {
    expect(previewBalances(preview(), { ...nothing, importKeys: ['new-payment', 'gone'] })).toEqual({
      after: null,
      difference: null,
    });
    expect(previewBalances(preview({ monizeBalance: '' }), nothing)).toEqual({ after: null, difference: null });
  });
});
