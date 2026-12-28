import { describe, expect, it } from 'vitest';
import { scheduleEditImpact, storedOccurrenceTemplate, type OccurrenceTemplate } from './schedule-edit-impact';
import type { ScheduledTransaction, ScheduledTransactionOverride } from '@/types/scheduled-transaction';
import type { CreateSplitData } from '@/types/transaction';
import type { EditedSchedule } from './custom-recurrence-edit';

const schedule = {
  id: 's-1',
  amount: -50,
  currencyCode: 'USD',
  categoryId: 'cat-1',
  description: null,
  autoPost: false,
  isTransfer: false,
  isInvestment: false,
  originalAmount: null,
  originalCurrencyCode: null,
  investmentAction: null,
  investmentQuantity: null,
  investmentPrice: null,
  investmentTotalAmount: null,
  frequency: 'MONTHLY',
  nextDueDate: '2027-01-15',
  startDate: '2026-01-15',
  customRecurrence: null,
} as unknown as ScheduledTransaction;

const override = (originalDate: string, over: Partial<ScheduledTransactionOverride> = {}) =>
  ({
    id: `ov-${originalDate}`,
    originalDate,
    overrideDate: originalDate,
    amount: null,
    categoryId: null,
    description: null,
    isSplit: null,
    splits: null,
    investmentQuantity: null,
    investmentPrice: null,
    investmentTotalAmount: null,
    autoPost: null,
    ...over,
  }) as ScheduledTransactionOverride;

const line = (over: Partial<CreateSplitData>): CreateSplitData => ({ splitKind: 'category', amount: -25, ...over }) as CreateSplitData;

function impact(
  change: Partial<OccurrenceTemplate & EditedSchedule>,
  overrides: ScheduledTransactionOverride[],
  { row = schedule, splits = [] as CreateSplitData[] } = {},
) {
  const before = storedOccurrenceTemplate(row, { amount: Number(row.amount), splits });
  const result = scheduleEditImpact({
    before,
    after: { ...before, ...change },
    stored: row,
    edited: {
      frequency: change.frequency ?? row.frequency,
      nextDueDate: change.nextDueDate ?? row.nextDueDate,
      endDate: change.endDate,
      occurrencesRemaining: change.occurrencesRemaining,
    },
    overrides,
  });
  return {
    differing: result.differing.map((o) => o.originalDate),
    offSchedule: result.offSchedule.map((o) => o.originalDate),
  };
}

const NONE = { differing: [], offSchedule: [] };
const FEB = '2027-02-15';
const MAR = '2027-03-15';

describe('scheduleEditImpact', () => {
  it('asks nothing when the save changes nothing an occurrence can state', () => {
    expect(impact({}, [override(FEB, { amount: -77, description: 'x' })])).toEqual(NONE);
  });

  it.each<[string, Partial<OccurrenceTemplate>, Partial<ScheduledTransactionOverride>]>([
    ['amount', { amount: -60 }, { amount: -77 }],
    ['category', { categoryId: 'cat-2' }, { categoryId: 'cat-1' }],
    ['note', { description: 'New' }, { description: 'Own' }],
    ['auto-post choice', { autoPost: true }, { autoPost: false }],
  ])('names an occurrence stating its own %s when that changes, not one that follows it', (_part, change, own) => {
    const moved = override(MAR, { overrideDate: '2027-03-20' });
    expect(impact(change, [moved, override(FEB, own)])).toEqual({ differing: [FEB], offSchedule: [] });
  });

  it('counts a zero amount and a false choice as stated', () => {
    expect(impact({ amount: -60 }, [override(FEB, { amount: 0 })]).differing).toEqual([FEB]);
  });

  it('ignores an occurrence before the due date, which is spent', () => {
    expect(impact({ amount: -60 }, [override('2026-12-15', { amount: -77 })])).toEqual(NONE);
  });

  it('names every occurrence when the schedule changes kind or currency', () => {
    const moved = override(FEB, { overrideDate: '2027-02-20' });
    expect(impact({ isTransfer: true }, [moved]).differing).toEqual([FEB]);
    expect(impact({ currencyCode: 'CAD' }, [moved]).differing).toEqual([FEB]);
  });

  it('separates the occurrences a new pattern or due day leaves off the schedule', () => {
    const edits = [override(FEB, { amount: -77 }), override(MAR, { amount: -77 })];
    expect(impact({ frequency: 'YEARLY' }, edits)).toEqual({ differing: [], offSchedule: [FEB, MAR] });
    expect(impact({ nextDueDate: '2027-01-20' }, edits)).toEqual({ differing: [], offSchedule: [FEB, MAR] });
    expect(impact({ nextDueDate: MAR, amount: -60 }, edits)).toEqual({ differing: [MAR], offSchedule: [FEB] });
  });

  it('reports an occurrence left off the schedule by the save that does it, not by every one after', () => {
    const row = { ...schedule, nextDueDate: '2027-01-20' } as ScheduledTransaction;
    const edits = [override(FEB, { amount: -77 })];
    expect(impact({ amount: -60 }, edits, { row })).toEqual(NONE);
    expect(impact({ nextDueDate: '2027-01-15', amount: -60 }, edits, { row }).differing).toEqual([FEB]);
  });

  it('counts an occurrence past the new end as off the schedule', () => {
    const edits = [override(FEB, { amount: -77 }), override(MAR, { amount: -77 })];
    expect(impact({ endDate: '2027-03-01' }, edits)).toEqual({ differing: [], offSchedule: [MAR] });
    expect(impact({ endDate: MAR, amount: -60 }, edits)).toEqual({ differing: [FEB, MAR], offSchedule: [] });
    // The due date is the first of what is left.
    expect(impact({ occurrencesRemaining: 2 }, edits)).toEqual({ differing: [], offSchedule: [MAR] });
    expect(impact({ occurrencesRemaining: 3 }, edits)).toEqual(NONE);
  });

  it('does not take the daily rate moving a foreign bill for an edit', () => {
    const row = { ...schedule, originalAmount: -40, originalCurrencyCode: 'EUR' } as ScheduledTransaction;
    const own = [override(FEB, { amount: -77 })];
    expect(impact({ amount: -51.37 }, own, { row })).toEqual(NONE);
    expect(impact({ originalAmount: -45 }, own, { row }).differing).toEqual([FEB]);
  });

  it('does not take a new estimate for an edit, but does take switching the estimate', () => {
    const row = { ...schedule, amountIsEstimated: true } as ScheduledTransaction;
    const own = [override(FEB, { amount: -77 })];
    expect(impact({ amount: -63 }, own, { row })).toEqual(NONE);
    expect(impact({ amountIsEstimated: false }, own, { row }).differing).toEqual([FEB]);
  });

  it('names an occurrence with its own quantity or price when the security changes', () => {
    const row = {
      ...schedule, isInvestment: true, investmentAction: 'BUY', investmentSecurityId: 'sec-a',
      investmentQuantity: 10, investmentPrice: 50,
    } as ScheduledTransaction;
    const own = [override(FEB, { investmentQuantity: 12, investmentPrice: 48 })];
    expect(impact({ investmentSecurityId: 'sec-b' }, own, { row }).differing).toEqual([FEB]);
    expect(impact({ investmentSecurityId: 'sec-a' }, own, { row })).toEqual(NONE);
  });

  it('reads a field the save leaves out as unchanged, as the server does', () => {
    const interest = {
      ...schedule, isInvestment: true, investmentAction: 'INTEREST', investmentSecurityId: 'sec-a',
      investmentTotalAmount: 40,
    } as ScheduledTransaction;
    const ownTotal = [override(FEB, { investmentTotalAmount: 55 })];
    expect(impact({ investmentSecurityId: undefined }, ownTotal, { row: interest })).toEqual(NONE);
    expect(impact({ investmentTotalAmount: 45 }, ownTotal, { row: interest }).differing).toEqual([FEB]);
  });

  it('compares split lines, and an investment line by its trade', () => {
    const splits = [
      line({ categoryId: 'cat-1' }),
      line({
        splitKind: 'investment',
        amount: -25,
        investment: { action: 'BUY', securityId: 'sec-1', quantity: 1, price: 25 },
      }),
    ];
    const own = [override(FEB, { isSplit: true })];
    const repriced = [splits[0], { ...splits[1], amount: -26.1 }];
    expect(impact({ splits: repriced }, own, { splits })).toEqual(NONE);
    expect(impact({ splits: [{ ...splits[0], memo: 'New' }, splits[1]] }, own, { splits }).differing).toEqual([FEB]);
  });

  it('compares a scheduled trade by its own fields', () => {
    const row = { ...schedule, isInvestment: true, investmentAction: 'BUY', investmentQuantity: 2, investmentPrice: 10 } as ScheduledTransaction;
    const own = [override(FEB, { investmentQuantity: 5 }), override(MAR, { description: 'Own note' })];
    expect(impact({ amount: -99 }, own, { row })).toEqual(NONE);
    expect(impact({ investmentQuantity: 3 }, own, { row }).differing).toEqual([FEB]);
  });
});
