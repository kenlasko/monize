import { describe, it, expect } from 'vitest';
import { interestBearingBalance, offsetOnly } from '@/lib/loan-offset';
import { generateLoanSchedule } from '@/lib/loan-schedule';
import type { LoanScheduleInput } from '@/lib/loan-schedule';

describe('interestBearingBalance', () => {
  it('is the balance less the offset', () => {
    expect(interestBearingBalance(200000, 50000)).toBe(150000);
  });

  it('is never below zero', () => {
    expect(interestBearingBalance(10000, 25000)).toBe(0);
  });

  it('ignores an absent or negative offset', () => {
    expect(interestBearingBalance(10000, undefined)).toBe(10000);
    expect(interestBearingBalance(10000, null)).toBe(10000);
    expect(interestBearingBalance(10000, -500)).toBe(10000);
  });
});

describe('offsetOnly', () => {
  it('carries the offset and no bill date or debt, so the projection stays today-anchored', () => {
    expect(offsetOnly(1234)).toEqual({ nextDueDate: null, debt: null, offsetBalance: 1234 });
  });
});

describe('generateLoanSchedule with an offset (docs/specs/loan-offset-accounts.md)', () => {
  const input: LoanScheduleInput = {
    startingBalance: 200000,
    annualRate: 6,
    paymentAmount: 1500,
    frequency: 'MONTHLY',
    firstPaymentDate: new Date(2026, 0, 15),
  };

  it('charges the first period interest on the balance less the offset and keeps the payment', () => {
    const plain = generateLoanSchedule(input);
    const offset = generateLoanSchedule({ ...input, offsetBalance: 50000 });
    expect(plain.rows[0].interest).toBe(1000);
    expect(offset.rows[0].interest).toBe(750);
    expect(offset.rows[0].principal).toBe(750);
    expect(offset.rows[0].payment).toBe(1500);
  });

  it('pays the loan off sooner with less interest', () => {
    const plain = generateLoanSchedule(input);
    const offset = generateLoanSchedule({ ...input, offsetBalance: 50000 });
    expect(plain.paidOff).toBe(true);
    expect(offset.paidOff).toBe(true);
    expect(offset.numPayments).toBeLessThan(plain.numPayments);
    expect(offset.totalInterest).toBeLessThan(plain.totalInterest);
  });

  it('charges no interest once the offset covers the balance', () => {
    const offset = generateLoanSchedule({ ...input, offsetBalance: 250000 });
    expect(offset.totalInterest).toBe(0);
    expect(offset.rows[0].principal).toBe(1500);
  });

  it('is unchanged by an offset of zero', () => {
    expect(generateLoanSchedule({ ...input, offsetBalance: 0 })).toEqual(
      generateLoanSchedule(input),
    );
  });
});
