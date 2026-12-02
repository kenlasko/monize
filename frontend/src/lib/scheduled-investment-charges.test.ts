import { describe, it, expect } from 'vitest';
import { scheduleChargeSource, scheduleChargesPayload } from './scheduled-investment-charges';
import type { ScheduledTransaction } from '@/types/scheduled-transaction';

const schedule = (over: Partial<ScheduledTransaction>): ScheduledTransaction =>
  ({
    id: 's1',
    isInvestment: true,
    investmentAction: 'BUY',
    investmentCommission: 0,
    investmentCharges: [],
    investmentIncomeCategoryId: null,
    ...over,
  }) as ScheduledTransaction;

describe('scheduleChargeSource (docs/specs/investment-charges.md 2.4)', () => {
  it('is nothing for a schedule that is not a trade', () => {
    expect(scheduleChargeSource(undefined)).toBeUndefined();
    expect(scheduleChargeSource(schedule({ isInvestment: false }))).toBeUndefined();
  });

  it('carries the template lines, never marked for review, their sum and the income category', () => {
    const source = scheduleChargeSource(
      schedule({
        investmentAction: 'DIVIDEND',
        investmentCommission: 2.5,
        investmentCharges: [
          { id: 'l', kind: 'TAX', amount: 2.5, categoryId: null, category: null, memo: null, sortOrder: 0 },
        ],
        investmentIncomeCategoryId: 'cat-div',
      }),
    );
    expect(source).toEqual({
      charges: [
        {
          id: 'l',
          kind: 'TAX',
          amount: 2.5,
          categoryId: null,
          category: null,
          memo: null,
          sortOrder: 0,
          needsReview: false,
        },
      ],
      commission: 2.5,
      incomeCategoryId: 'cat-div',
    });
  });

  it("keeps a trade's commission with no line, which posting posts as one fee", () => {
    expect(
      scheduleChargeSource(schedule({ investmentCommission: 4.95, investmentCharges: [] }))?.commission,
    ).toBe(4.95);
  });

  it("drops a distribution's commission with no line, which posting never applied", () => {
    expect(
      scheduleChargeSource(
        schedule({ investmentAction: 'DIVIDEND', investmentCommission: 5, investmentCharges: [] }),
      )?.commission,
    ).toBe(0);
  });
});

describe('scheduleChargesPayload', () => {
  it('renames what the state states and leaves out what it does not', () => {
    expect(scheduleChargesPayload({})).toEqual({});
    expect(
      scheduleChargesPayload({
        charges: [{ kind: 'FEE', amount: 1, categoryId: null, memo: null }],
        incomeCategoryId: null,
      }),
    ).toEqual({
      investmentCharges: [{ kind: 'FEE', amount: 1, categoryId: null, memo: null }],
      investmentIncomeCategoryId: null,
    });
  });
});
