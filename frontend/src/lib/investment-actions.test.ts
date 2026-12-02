import { describe, it, expect } from 'vitest';
import { TransactionStatus } from '@/types/transaction';
import {
  baseInvestmentAction,
  CASH_INCOME_ACTIONS,
  INCOME_ACTIONS,
  incomeBaseKind,
  incomeKind,
  actionTakesChargeLines,
  actionTakesIncomeCategory,
  cashDistributionGross,
  embeddedLineEntryPrice,
  isCashDistribution,
  investmentIncomeAmount,
  investmentRowHasEffect,
  redemptionTotalWithInterest,
  REINVESTED_INCOME_ACTIONS,
  supportsAccruedInterest,
} from './investment-actions';

describe('baseInvestmentAction', () => {
  it('normalizes each Money-vocabulary refinement to its base', () => {
    expect(baseInvestmentAction('REDEEM')).toBe('SELL');
    expect(baseInvestmentAction('REINVEST_INTEREST')).toBe('REINVEST');
    expect(baseInvestmentAction('CAPITAL_GAIN_LONG')).toBe('CAPITAL_GAIN');
  });

  it('leaves a base action alone', () => {
    expect(baseInvestmentAction('BUY')).toBe('BUY');
  });
});

describe('supportsAccruedInterest', () => {
  it('is REDEEM alone', () => {
    expect(supportsAccruedInterest('REDEEM')).toBe(true);
    expect(supportsAccruedInterest('SELL')).toBe(false);
    expect(supportsAccruedInterest('INTEREST')).toBe(false);
  });

  it('does not follow REDEEM to its base action', () => {
    // REDEEM normalizes to SELL, so a check written against the base would put
    // the field on every sale -- which the backend then refuses.
    expect(supportsAccruedInterest(baseInvestmentAction('REDEEM'))).toBe(false);
  });
});

describe('redemptionTotalWithInterest', () => {
  it('adds the interest to the proceeds', () => {
    expect(redemptionTotalWithInterest(9975, 87.5)).toBe(10062.5);
  });

  it('treats an absent field as no interest', () => {
    // A backend that predates the field sends nothing; the row is still a
    // redemption and its proceeds are still the whole story.
    expect(redemptionTotalWithInterest(9975, undefined)).toBe(9975);
    expect(redemptionTotalWithInterest(9975, null)).toBe(9975);
  });

  it('rounds the sum, not only its operands', () => {
    expect(redemptionTotalWithInterest(1005.1234, 87.5678)).toBe(1092.6912);
  });
});

describe('incomeKind', () => {
  it('records a reinvested distribution as income of its cash twin', () => {
    expect(incomeKind('REINVEST')).toBe('DIVIDEND');
    expect(incomeKind('REINVEST_INTEREST')).toBe('INTEREST');
    expect(incomeKind('REINVEST_CAPITAL_GAIN_SHORT')).toBe('CAPITAL_GAIN_SHORT');
    expect(incomeKind('REINVEST_CAPITAL_GAIN_LONG')).toBe('CAPITAL_GAIN_LONG');
  });

  it('records a cash distribution as itself, and a trade as none', () => {
    expect(incomeKind('DIVIDEND')).toBe('DIVIDEND');
    expect(incomeKind('CAPITAL_GAIN_LONG')).toBe('CAPITAL_GAIN_LONG');
    expect(incomeKind('BUY')).toBeNull();
    expect(incomeKind('SPLIT')).toBeNull();
  });

  it('buckets every distribution, cash or reinvested, under its base kind', () => {
    expect(incomeBaseKind('REINVEST')).toBe('DIVIDEND');
    expect(incomeBaseKind('REINVEST_INTEREST')).toBe('INTEREST');
    expect(incomeBaseKind('REINVEST_CAPITAL_GAIN_LONG')).toBe('CAPITAL_GAIN');
    expect(incomeBaseKind('CAPITAL_GAIN_SHORT')).toBe('CAPITAL_GAIN');
    expect(incomeBaseKind('SELL')).toBeNull();
  });

  it('records no income for a return of capital: it pays back cost (issue #1800)', () => {
    expect(baseInvestmentAction('RETURN_OF_CAPITAL')).toBe('RETURN_OF_CAPITAL');
    expect(incomeKind('RETURN_OF_CAPITAL')).toBeNull();
    expect(INCOME_ACTIONS).not.toContain('RETURN_OF_CAPITAL');
    expect(
      investmentIncomeAmount({
        action: 'RETURN_OF_CAPITAL',
        quantity: null,
        price: null,
        commission: null,
        totalAmount: 40,
      }),
    ).toBe(0);
  });

  it('lists the reinvestments as income but not as cash income', () => {
    for (const action of REINVESTED_INCOME_ACTIONS) {
      expect(CASH_INCOME_ACTIONS).not.toContain(action);
      expect(INCOME_ACTIONS).toContain(action);
    }
    expect(REINVESTED_INCOME_ACTIONS).toHaveLength(4);
  });
});

describe('what each action takes (docs/specs/investment-charges.md section 4)', () => {
  // One row per action: a new action is a failing test here, not a silent default.
  const table: Record<string, { lines: boolean; income: boolean }> = {
    BUY: { lines: true, income: false },
    SELL: { lines: true, income: false },
    REDEEM: { lines: true, income: false },
    DIVIDEND: { lines: true, income: true },
    INTEREST: { lines: true, income: true },
    CAPITAL_GAIN: { lines: true, income: true },
    CAPITAL_GAIN_SHORT: { lines: true, income: true },
    CAPITAL_GAIN_LONG: { lines: true, income: true },
    RETURN_OF_CAPITAL: { lines: true, income: false },
    REINVEST: { lines: true, income: true },
    REINVEST_INTEREST: { lines: true, income: true },
    REINVEST_CAPITAL_GAIN_SHORT: { lines: true, income: true },
    REINVEST_CAPITAL_GAIN_LONG: { lines: true, income: true },
    SPLIT: { lines: false, income: false },
    ADD_SHARES: { lines: false, income: false },
    REMOVE_SHARES: { lines: false, income: false },
    TRANSFER_IN: { lines: false, income: false },
    TRANSFER_OUT: { lines: false, income: false },
  };

  it.each(Object.keys(table))('%s', (action) => {
    expect(actionTakesChargeLines(action as never)).toBe(table[action].lines);
    expect(actionTakesIncomeCategory(action as never)).toBe(table[action].income);
  });

  it('covers every income action', () => {
    for (const action of INCOME_ACTIONS) {
      expect(table[action]).toEqual({ lines: true, income: true });
    }
  });
});

describe('investmentIncomeAmount', () => {
  const row = (over: Partial<Parameters<typeof investmentIncomeAmount>[0]>) => ({
    action: 'DIVIDEND' as const,
    quantity: null,
    price: null,
    commission: null,
    totalAmount: 0,
    ...over,
  });

  it('is a cash distribution\'s total, unsigned', () => {
    expect(investmentIncomeAmount(row({ totalAmount: -12.5 }))).toBe(12.5);
  });

  it('is the gross of a cash distribution with fees or taxes: the net deposited plus its charges', () => {
    // A dividend of 10.00 with 2.50 withheld stores a total of 7.50.
    expect(investmentIncomeAmount(row({ totalAmount: 7.5, commission: 2.5 }))).toBe(10);
    expect(cashDistributionGross({ totalAmount: 7.5, commission: 2.5 })).toBe(10);
    // Withheld in full: nothing arrived, and the gross is still what was paid.
    expect(investmentIncomeAmount(row({ totalAmount: 0, commission: 10 }))).toBe(10);
    // No float drift across the two stored figures.
    expect(cashDistributionGross({ totalAmount: 0.1, commission: 0.2 })).toBe(0.3);
    expect(cashDistributionGross({ totalAmount: 148, commission: null })).toBe(148);
  });

  it('values a reinvest the app wrote, with no total, at quantity x price + commission', () => {
    expect(
      investmentIncomeAmount(
        row({ action: 'REINVEST', quantity: 3, price: 20, commission: 0.5, totalAmount: 0 }),
      ),
    ).toBe(60.5);
  });

  it('values an imported reinvest at the total it carries', () => {
    expect(
      investmentIncomeAmount(
        row({ action: 'REINVEST_INTEREST', quantity: 3, price: 20, totalAmount: 61 }),
      ),
    ).toBe(61);
  });

  it('values an imported reinvest that carries a total but no price at that total', () => {
    expect(
      investmentIncomeAmount(row({ action: 'REINVEST', quantity: 10, price: null, totalAmount: 500 })),
    ).toBe(500);
  });

  it('leaves out a reinvest with neither a total nor a price, as the basis does', () => {
    expect(
      investmentIncomeAmount(row({ action: 'REINVEST', quantity: 3, price: 0, totalAmount: 0 })),
    ).toBe(0);
  });

  it('is zero for a trade', () => {
    expect(
      investmentIncomeAmount(row({ action: 'BUY', quantity: 1, price: 10, totalAmount: 10 })),
    ).toBe(0);
  });
});

describe('embeddedLineEntryPrice', () => {
  it('names the cash distributions, return of capital included', () => {
    expect(isCashDistribution('DIVIDEND')).toBe(true);
    expect(isCashDistribution('CAPITAL_GAIN_LONG')).toBe(true);
    expect(isCashDistribution('RETURN_OF_CAPITAL')).toBe(true);
    expect(isCashDistribution('REINVEST')).toBe(false);
    expect(isCashDistribution('BUY')).toBe(false);
  });

  it('loads a line at its stored price when that price reproduces its total', () => {
    // A dividend of 10.00 with 2.50 off: total 7.50, price 10.
    expect(
      embeddedLineEntryPrice({ action: 'DIVIDEND', quantity: null, price: 10, commission: 2.5, totalAmount: 7.5 }),
    ).toBe(10);
    // A trade is never re-derived, whatever its figures.
    expect(
      embeddedLineEntryPrice({ action: 'BUY', quantity: 10, price: 5, commission: 1, totalAmount: 999 }),
    ).toBe(5);
    // No commission, or no total on the payload: the stored price.
    expect(
      embeddedLineEntryPrice({ action: 'DIVIDEND', quantity: null, price: 10, commission: 0, totalAmount: 10 }),
    ).toBe(10);
    expect(embeddedLineEntryPrice({ action: 'DIVIDEND', quantity: null, price: 10, commission: 2.5 })).toBe(10);
    expect(embeddedLineEntryPrice({ action: 'DIVIDEND', quantity: null, price: null, commission: 0 })).toBe(0);
  });

  it('loads a distribution written before charges reduced its amount at the gross that reproduces it', () => {
    // Stored before the change: 100 deposited, a commission of 5 beside it
    // that was never taken off. Recomputed from the stored price the line
    // would come to 95; loaded at 105 it comes to the 100 it stored.
    expect(
      embeddedLineEntryPrice({ action: 'DIVIDEND', quantity: null, price: 100, commission: 5, totalAmount: 100 }),
    ).toBe(105);
    // Per share: 4 shares at 25 with 5 beside them, total 100.
    expect(
      embeddedLineEntryPrice({ action: 'INTEREST', quantity: 4, price: 25, commission: 5, totalAmount: 100 }),
    ).toBe(26.25);
  });
});

describe('investmentRowHasEffect', () => {
  it('drops a VOID row, which moved nothing, and keeps every other status', () => {
    expect(investmentRowHasEffect({ status: TransactionStatus.VOID })).toBe(false);
    expect(investmentRowHasEffect({ status: TransactionStatus.CLEARED })).toBe(true);
    expect(investmentRowHasEffect({ status: TransactionStatus.UNRECONCILED })).toBe(true);
  });
});
