import { describe, it, expect } from 'vitest';
import {
  distributeRemainderProportionally,
  splitRemainder,
  uncategorizedRemainderLine,
} from './split-remainder';
import type { SplitRow } from './split-rows';

const line = (id: string, amount: number, categoryId?: string): SplitRow => ({
  id,
  splitType: 'category',
  categoryId,
  amount,
  memo: '',
});

describe('splitRemainder', () => {
  it('is what the lines leave of the total', () => {
    expect(splitRemainder([line('a', 60)], 100, 4)).toEqual({ splitsTotal: 60, remaining: 40 });
  });

  it('is zero when the lines add up, without float drift', () => {
    expect(splitRemainder([line('a', 0.1), line('b', 0.2)], 0.3, 4).remaining).toBe(0);
  });

  it('counts a coin remainder below one cent', () => {
    expect(splitRemainder([line('a', 0.995)], 1, 8).remaining).toBe(0.005);
  });
});

describe('distributeRemainderProportionally', () => {
  it('spreads the remainder in proportion to each line', () => {
    const next = distributeRemainderProportionally([line('a', 30), line('b', 30)], 40, 4);
    expect(next.map((s) => s.amount)).toEqual([50, 50]);
  });

  it('puts the rounding on the last line so the lines sum exactly', () => {
    const next = distributeRemainderProportionally(
      [line('a', 1), line('b', 1), line('c', 1)],
      0.0001,
      4,
    );
    const sum = next.reduce((acc, s) => acc + s.amount, 0);
    expect(Math.round(sum * 1e4) / 1e4).toBe(3.0001);
  });

  it('weighs a line by its magnitude whatever its sign', () => {
    const next = distributeRemainderProportionally([line('a', -30), line('b', -10)], -40, 4);
    expect(next.map((s) => s.amount)).toEqual([-60, -20]);
  });

  it('shares the remainder equally among lines that are all zero', () => {
    const next = distributeRemainderProportionally([line('a', 0), line('b', 0), line('c', 0)], 10, 4);
    expect(next.map((s) => s.amount)).toEqual([3.3333, 3.3333, 3.3334]);
  });

  it('returns the lines unchanged when nothing is unassigned', () => {
    const lines = [line('a', 10)];
    expect(distributeRemainderProportionally(lines, 0, 4)).toBe(lines);
  });

  it('keeps every other field of a line', () => {
    const [next] = distributeRemainderProportionally([line('a', 10, 'cat-1')], 5, 4);
    expect(next).toMatchObject({ id: 'a', categoryId: 'cat-1', amount: 15 });
  });
});

describe('uncategorizedRemainderLine', () => {
  it('is a category line with no category holding the remainder', () => {
    const next = uncategorizedRemainderLine(40.00004, 4);
    expect(next).toMatchObject({ splitType: 'category', categoryId: undefined, amount: 40 });
    expect(next.id).toMatch(/^temp-/);
  });
});
