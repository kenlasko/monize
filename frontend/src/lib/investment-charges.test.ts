import { describe, it, expect } from 'vitest';
import {
  chargeLinesChanged,
  chargeLinesFromTransaction,
  chargeLinesNeedReview,
  chargeTotals,
  chargesPayload,
  copiedChargeLines,
  foldRemainderInto,
  isBlankChargeLine,
  statedChargeLines,
  newChargeLine,
  statedChargesTotal,
  transactionNeedsChargeReview,
  withRemainderLine,
  withoutRemainderLine,
  type ChargeLineDraft,
} from './investment-charges';
import type { InvestmentTransactionCharge } from '@/types/investment';

const stored = (over: Partial<InvestmentTransactionCharge>): InvestmentTransactionCharge => ({
  id: 'c',
  kind: 'FEE',
  amount: 0,
  categoryId: null,
  category: null,
  memo: null,
  sortOrder: 0,
  needsReview: false,
  ...over,
});

const line = (over: Partial<ChargeLineDraft>): ChargeLineDraft => ({
  ...newChargeLine('FEE'),
  ...over,
});

const amounts = (lines: ChargeLineDraft[]) => lines.map((l) => l.amount);

describe('investment charge lines', () => {
  describe('loading a row', () => {
    it('loads the stored lines in line order, with their categories, memos and review markers', () => {
      const lines = chargeLinesFromTransaction({
        commission: 20.3,
        charges: [
          stored({ id: 'b', kind: 'TAX', amount: 15, sortOrder: 2, categoryId: 'cat-tax', memo: 'Stamp duty' }),
          stored({ id: 'a', kind: 'FEE', amount: 4.95, sortOrder: 0 }),
          stored({ id: 'c', kind: 'FEE', amount: 0.35, sortOrder: 1, needsReview: true }),
        ],
      });
      expect(lines.map((l) => [l.kind, l.amount, l.categoryId, l.memo, l.needsReview, l.auto])).toEqual([
        ['FEE', 4.95, null, '', false, false],
        ['FEE', 0.35, null, '', true, false],
        ['TAX', 15, 'cat-tax', 'Stamp duty', false, false],
      ]);
    });

    it('loads a legacy row (a commission and no lines) as one uncategorized fee line', () => {
      const fromOldBackend = chargeLinesFromTransaction({ commission: 9.99 });
      const fromEmpty = chargeLinesFromTransaction({ commission: 9.99, charges: [] });
      for (const lines of [fromOldBackend, fromEmpty]) {
        expect(lines).toHaveLength(1);
        expect(lines[0]).toMatchObject({ kind: 'FEE', amount: 9.99, categoryId: null, memo: '', auto: false });
      }
    });

    it('loads no line for no commission, a zero one or a negative rebate', () => {
      expect(chargeLinesFromTransaction({ commission: null })).toEqual([]);
      expect(chargeLinesFromTransaction({ commission: 0 })).toEqual([]);
      expect(chargeLinesFromTransaction({ commission: -2.5 })).toEqual([]);
    });

    it('copies a row for a new entry without its review markers', () => {
      const copy = copiedChargeLines({
        commission: 2.5,
        charges: [stored({ kind: 'FEE', amount: 2.5, needsReview: true })],
      });
      expect(copy[0]).toMatchObject({ kind: 'FEE', amount: 2.5, needsReview: false });
      expect(transactionNeedsChargeReview({ charges: [stored({ needsReview: true })] })).toBe(true);
      expect(transactionNeedsChargeReview({ charges: undefined })).toBe(false);
    });
  });

  it('totals fees and taxes apart and together, an empty amount as zero (spec 6.1)', () => {
    const totals = chargeTotals([
      line({ kind: 'FEE', amount: 4.95 }),
      line({ kind: 'FEE', amount: 0.35 }),
      line({ kind: 'TAX', amount: 15 }),
      line({ kind: 'TAX', amount: undefined }),
    ]);
    expect(totals).toEqual({ fees: 5.3, taxes: 15, total: 20.3, feeCount: 2, taxCount: 2 });
    expect(chargeTotals([])).toEqual({ fees: 0, taxes: 0, total: 0, feeCount: 0, taxCount: 0 });
  });

  describe('the remainder line of a typed total (spec 5.2)', () => {
    it('creates it at the end, resizes it, and removes it at zero', () => {
      const person = line({ amount: 20.3 });
      const created = withRemainderLine([person], 5);
      expect(amounts(created)).toEqual([20.3, 5]);
      expect(created[1].auto).toBe(true);

      const resized = withRemainderLine(created, 4.5);
      expect(amounts(resized)).toEqual([20.3, 4.5]);
      expect(resized[1].id).toBe(created[1].id);

      expect(amounts(withRemainderLine(resized, 0))).toEqual([20.3]);
      expect(amounts(withoutRemainderLine(resized))).toEqual([20.3]);
    });

    it('never touches a line the person stated, and sums only theirs', () => {
      const lines = withRemainderLine([line({ amount: 3 }), line({ kind: 'TAX', amount: 2 })], 1.25);
      expect(statedChargesTotal(lines)).toBe(5);
      expect(amounts(lines.slice(0, 2))).toEqual([3, 2]);
    });

    it('folds the remainder into the line the person names and drops the form\'s own', () => {
      const lines = withRemainderLine([line({ amount: 3 }), line({ amount: 1 })], 2);
      const folded = foldRemainderInto(lines, 1);
      expect(amounts(folded)).toEqual([3, 3]);
      expect(folded.some((l) => l.auto)).toBe(false);
      // Nothing to fold, or the remainder line itself: unchanged.
      expect(amounts(foldRemainderInto([line({ amount: 3 })], 0))).toEqual([3]);
      expect(amounts(foldRemainderInto(lines, 2))).toEqual([3, 1, 2]);
    });
  });

  describe('what a save states', () => {
    it('reports no change for an untouched row, whatever places a stored figure carries', () => {
      const loaded = chargeLinesFromTransaction({
        commission: 1.23456789,
        charges: [stored({ amount: 1.23456789 })],
      });
      expect(chargeLinesChanged(loaded, loaded.map((l) => ({ ...l, id: 'other' })))).toBe(false);
    });

    it('reports a change of kind, amount, category, memo, order or count', () => {
      const loaded = [line({ amount: 1 }), line({ kind: 'TAX', amount: 2 })];
      const edit = (i: number, patch: Partial<ChargeLineDraft>) =>
        loaded.map((l, j) => (j === i ? { ...l, ...patch } : l));
      expect(chargeLinesChanged(loaded, edit(0, { kind: 'TAX' }))).toBe(true);
      expect(chargeLinesChanged(loaded, edit(0, { amount: 1.5 }))).toBe(true);
      expect(chargeLinesChanged(loaded, edit(1, { categoryId: 'cat' }))).toBe(true);
      expect(chargeLinesChanged(loaded, edit(1, { memo: 'Stamp' }))).toBe(true);
      expect(chargeLinesChanged(loaded, [loaded[1], loaded[0]])).toBe(true);
      expect(chargeLinesChanged(loaded, loaded.slice(1))).toBe(true);
      expect(chargeLinesChanged(loaded, edit(1, { memo: '  ' }))).toBe(false);
    });

    it('states each line at four places, an empty category and memo as null', () => {
      expect(
        chargesPayload([
          line({ kind: 'TAX', amount: 1.23456789, categoryId: 'cat', memo: ' Withholding ' }),
          line({ amount: undefined }),
        ]),
      ).toEqual([
        { kind: 'TAX', amount: 1.2346, categoryId: 'cat', memo: 'Withholding' },
        { kind: 'FEE', amount: 0, categoryId: null, memo: null },
      ]);
    });

    it('states no line the person added and left empty, but keeps a zero that carries a category or memo', () => {
      const empty = line({ amount: undefined });
      const zeroWithCategory = line({ amount: 0, categoryId: 'cat' });
      const blankWithMemo = line({ amount: undefined, memo: 'Exchange fee' });
      expect(isBlankChargeLine(empty)).toBe(true);
      expect(isBlankChargeLine(zeroWithCategory)).toBe(false);
      expect(isBlankChargeLine(blankWithMemo)).toBe(false);
      expect(statedChargeLines([empty, zeroWithCategory, blankWithMemo])).toEqual([
        zeroWithCategory,
        blankWithMemo,
      ]);
    });

    it('knows whether a line still awaits review', () => {
      expect(chargeLinesNeedReview([line({ needsReview: true })])).toBe(true);
      expect(chargeLinesNeedReview([line({})])).toBe(false);
    });
  });
});
