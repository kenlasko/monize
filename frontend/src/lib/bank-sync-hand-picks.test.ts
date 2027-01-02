import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { BankSyncPreviewRow, BankSyncRegisterEntry } from '@/types/bank-sync';
import {
  HAND_PICK_CHANGED,
  handPicksToSend,
  matchableRow,
  pickBalanceEffects,
  pickedTransactionIds,
  picksAfterRead,
  refusedPickKeys,
  rowsWithoutPick,
  transactionsInUse,
  withStalePicks,
  type HandPick,
} from './bank-sync-hand-picks';

const entry = (id: string): BankSyncRegisterEntry =>
  ({ id, version: `v-${id}`, actions: ['keep', 'merge'], mergeBalanceEffect: '-5.0000' }) as BankSyncRegisterEntry;
const pick = (id: string, over: Partial<HandPick> = {}): HandPick => ({
  entry: entry(id),
  action: 'merge',
  bankDate: '2026-09-10',
  bankAmount: '-50.0000',
  stale: false,
  ...over,
});
const row = (key: string, over: Partial<BankSyncPreviewRow> = {}) =>
  ({
    outcome: 'new',
    externalKey: key,
    transactionDate: '2026-09-10',
    amount: '-50.0000',
    ...over,
  }) as BankSyncPreviewRow;

describe('matchableRow', () => {
  it('takes a new row and a possible duplicate, and no other', () => {
    expect(matchableRow(row('a'))).toEqual({ key: 'a', date: '2026-09-10', amount: '-50.0000' });
    expect(matchableRow(row('a', { outcome: 'possible_duplicate' }))).not.toBeNull();
    expect(matchableRow(row('a', { outcome: 'duplicate' }))).toBeNull();
    expect(matchableRow(row('a', { outcome: 'excluded' }))).toBeNull();
  });

  it('takes none without a date or a readable amount to look around', () => {
    expect(matchableRow(row('a', { transactionDate: null }))).toBeNull();
    expect(matchableRow(row('a', { amount: null }))).toBeNull();
    expect(matchableRow(row('a', { amount: 'n/a' }))).toBeNull();
  });
});

describe('the transactions in use', () => {
  const duplicateRows = [
    { key: 'p1', options: ['later', 'merge', 'keep'] as const, transactionId: 'tx-p1', taken: false },
    { key: 'p2', options: ['later', 'merge', 'keep'] as const, transactionId: 'tx-p2', taken: false },
    { key: 'p3', options: ['later', 'import'] as const, transactionId: 'tx-p3', taken: true },
  ].map((each) => ({ ...each, options: [...each.options] }));

  it('are those matched or decided for another row, not one an undecided row looks like', () => {
    const picks = new Map([['a', pick('tx-a')], ['b', pick('tx-b')], ['c', pick('tx-c', { stale: true })]]);
    const choices = new Map([['p1', 'merge' as const], ['p3', 'merge' as const]]);
    expect(transactionsInUse('a', picks, duplicateRows, choices)).toEqual(['tx-b', 'tx-p1']);
    expect(transactionsInUse('p1', picks, duplicateRows, choices)).toEqual(['tx-a', 'tx-b']);
  });

  it('leave a matched row to its match alone', () => {
    const picks = new Map([['a', pick('tx-a')]]);
    expect(rowsWithoutPick([row('a'), row('b')], picks).map(({ externalKey }) => externalKey)).toEqual(['b']);
    expect([...pickedTransactionIds(picks)]).toEqual(['tx-a']);
  });
});

describe('what is sent', () => {
  it('names the transaction and its version, leaves out a match that no longer stands, and adds only merges up', () => {
    const picks = new Map([
      ['a', pick('tx-a')],
      ['b', pick('tx-b', { action: 'keep' })],
      ['c', pick('tx-c')],
    ]);
    const now = withStalePicks(picks, ['c', 'unknown']);
    expect(handPicksToSend(now)).toEqual([
      { key: 'a', bankDate: '2026-09-10', transactionId: 'tx-a', version: 'v-tx-a', action: 'merge' },
      { key: 'b', bankDate: '2026-09-10', transactionId: 'tx-b', version: 'v-tx-b', action: 'keep' },
    ]);
    expect(pickBalanceEffects(now)).toEqual(['-5.0000']);
  });
});

describe('picksAfterRead', () => {
  it('keeps a match on an unchanged row, asks again on a changed one, and drops one whose row is gone or decided', () => {
    const picks = new Map(['same', 'moved', 'other', 'gone', 'done'].map((key) => [key, pick(`tx-${key}`)]));
    const after = picksAfterRead(picks, [
      row('same', { amount: '-50' }),
      row('moved', { transactionDate: '2026-09-11' }),
      row('other', { amount: '-51.0000' }),
      row('done', { outcome: 'duplicate' }),
    ]);
    expect([...after].map(([key, { stale }]) => [key, stale])).toEqual([
      ['same', false],
      ['moved', true],
      ['other', true],
    ]);
  });
});

describe('a refusal', () => {
  it('names the rows to match again', () => {
    expect(refusedPickKeys([{ key: 'a' }, { other: 1 }, null, 'b'])).toEqual(['a']);
    expect(refusedPickKeys(undefined)).toEqual([]);
  });

  it('carries the code the server sends', () => {
    const server = readFileSync(
      join(__dirname, '..', '..', '..', 'backend', 'src', 'bank-sync', 'bank-sync-hand-picks.ts'),
      'utf8',
    );
    expect(server).toContain(`HAND_PICK_CHANGED = "${HAND_PICK_CHANGED}"`);
  });
});
