import { describe, it, expect } from 'vitest';
import type { ImportScheduledMatch } from '@/lib/import';
import {
  resolveScheduledMatches,
  scheduledPostsOf,
  withScheduledChoice,
  type ScheduledMatchFile,
} from './import-scheduled';

const FEB = '2026-02-01';
const MAR = '2026-03-01';

function match(
  row: number,
  occurrenceDate: string,
  over: Partial<ImportScheduledMatch> = {},
  scheduled: Partial<ImportScheduledMatch['scheduled']> = {},
): ImportScheduledMatch {
  return {
    row,
    transactionDate: occurrenceDate,
    amount: -1000,
    payee: 'Rent',
    memo: null,
    referenceNumber: null,
    exact: true,
    ...over,
    scheduled: {
      scheduledTransactionId: 'rent',
      name: 'Rent',
      occurrenceDate,
      overrideId: null,
      dueDate: occurrenceDate,
      amount: -1000,
      estimated: false,
      payeeName: null,
      categoryName: null,
      transferAccountName: null,
      transferAccountIds: [],
      lines: [],
      differenceLineId: null,
      ...scheduled,
    },
  };
}
const file = (
  fileIndex: number,
  scheduledMatches: ImportScheduledMatch[],
  over: Partial<ScheduledMatchFile> = {},
): ScheduledMatchFile => ({
  fileIndex,
  currencyCode: 'USD',
  otherAccountIds: [],
  scheduledMatches,
  scheduledBlocked: [],
  ...over,
});
const line = (id: string, amount: number) => ({
  id,
  categoryName: id,
  transferAccountName: null,
  memo: null,
  amount,
});

describe('resolveScheduledMatches (docs/specs/import-scheduled-match.md section 5)', () => {
  it('posts an exact match and imports any other until the person says otherwise', () => {
    const files = [file(0, [match(0, FEB), match(1, FEB, { exact: false }, { scheduledTransactionId: 'gym' })])];
    const start = resolveScheduledMatches(files, new Map());
    expect([start.get('0:0')?.post, start.get('0:1')?.post]).toEqual([true, false]);
    const choices = withScheduledChoice(withScheduledChoice(new Map(), '0:0', { post: false }), '0:1', { post: true });
    const after = resolveScheduledMatches(files, choices);
    expect([after.get('0:0')?.post, after.get('0:1')?.post]).toEqual([false, true]);
  });

  it('holds every later occurrence behind the first that is not posted, whatever the row order', () => {
    const files = [file(0, [match(0, MAR), match(1, FEB, { exact: false }), match(2, '2026-04-01')])];
    const resolved = resolveScheduledMatches(files, new Map());
    expect(resolved.get('0:1')?.hold).toBeNull();
    expect(resolved.get('0:0')).toMatchObject({ post: false, hold: { reason: 'earlier', dueDate: FEB } });
    expect(resolved.get('0:2')).toMatchObject({ post: false, hold: { reason: 'earlier', dueDate: FEB } });
    expect(scheduledPostsOf(files[0], resolved)).toEqual([]);
  });

  it('leaves a schedule to the first file that has it, posted there or not', () => {
    const second = file(1, [match(0, FEB), match(1, MAR), match(2, FEB, {}, { scheduledTransactionId: 'gym' })]);
    const blocked = { ...match(0, MAR), scheduledTransactionId: 'rent', name: 'Rent', dueDate: MAR, blockedByDueDate: FEB };
    for (const first of [
      file(0, [match(0, FEB)]),
      file(0, [match(0, FEB, { exact: false })]),
      file(0, [], { scheduledBlocked: [blocked] }),
    ]) {
      const resolved = resolveScheduledMatches([first, second], new Map());
      expect(resolved.get('1:0')).toMatchObject({ post: false, hold: { reason: 'otherFile' } });
      expect(resolved.get('1:1')).toMatchObject({ post: false, hold: { reason: 'otherFile' } });
      expect(resolved.get('1:2')).toMatchObject({ post: true, hold: null });
    }
  });

  it('holds a transfer when another file goes to the account it pays into', () => {
    const transfer = match(0, FEB, {}, { transferAccountIds: ['savings'] });
    const held = resolveScheduledMatches([file(0, [transfer], { otherAccountIds: ['savings'] })], new Map());
    expect(held.get('0:0')).toMatchObject({ post: false, hold: { reason: 'otherFile' } });
    const alone = resolveScheduledMatches([file(0, [transfer], { otherAccountIds: ['visa'] })], new Map());
    expect(alone.get('0:0')).toMatchObject({ post: true, hold: null });
  });

  it('keeps the lines adding up to the bank amount, exactly', () => {
    const lines = [line('a', -0.1), line('b', -0.2)];
    const files = [file(0, [match(0, FEB, { amount: -0.33 }, { lines, differenceLineId: 'b' })])];
    const [own] = [...resolveScheduledMatches(files, new Map()).values()];
    expect(own.difference).toBe(-0.03);
    expect(own.lines.map((l) => l.amount)).toEqual([-0.1, -0.23]);
    const picked = resolveScheduledMatches(files, new Map([['0:0', { differenceLineId: 'a' }]]));
    expect(picked.get('0:0')?.lines.map((l) => l.amount)).toEqual([-0.13, -0.2]);
    // A line the occurrence does not have falls back to the suggested one.
    const unknown = resolveScheduledMatches(files, new Map([['0:0', { differenceLineId: 'z' }]]));
    expect(unknown.get('0:0')?.differenceLineId).toBe('b');
  });

  it('sends no lines for an occurrence that is not split', () => {
    const files = [file(0, [match(3, FEB, { amount: -1010 }, { overrideId: 'o-1' })])];
    const resolved = resolveScheduledMatches(files, new Map());
    expect(resolved.get('0:3')?.difference).toBe(0);
    expect(scheduledPostsOf(files[0], resolved)).toEqual([
      { row: 3, scheduledTransactionId: 'rent', occurrenceDate: FEB, overrideId: 'o-1' },
    ]);
  });
});
