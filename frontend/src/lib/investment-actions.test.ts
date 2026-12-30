import { describe, it, expect } from 'vitest';
import { TransactionStatus } from '@/types/transaction';
import type { InvestmentAction } from '@/types/investment';
import {
  actionMovesShares,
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
  isOptionEvent,
  investmentIncomeAmount,
  investmentRowHasEffect,
  redemptionTotalWithInterest,
  REINVESTED_INCOME_ACTIONS,
  supportsAccruedInterest,
  investmentRowTotal,
  unreproducedTradeTotal,
} from './investment-actions';

describe('baseInvestmentAction', () => {
  it('normalizes each Money-vocabulary refinement to its base', () => {
    expect(baseInvestmentAction('REDEEM')).toBe('SELL');
    expect(baseInvestmentAction('REINVEST_INTEREST')).toBe('REINVEST');
    expect(baseInvestmentAction('CAPITAL_GAIN_LONG')).toBe('CAPITAL_GAIN');
    // Issue #2975.
    expect(baseInvestmentAction('SHORT_SELL')).toBe('SELL');
    expect(baseInvestmentAction('BUY_TO_COVER')).toBe('BUY');
    expect(baseInvestmentAction('CAPITAL_GAIN_MEDIUM')).toBe('CAPITAL_GAIN');
    expect(baseInvestmentAction('REINVEST_CAPITAL_GAIN_MEDIUM')).toBe('REINVEST');
    expect(baseInvestmentAction('MISC_INCOME')).toBe('DIVIDEND');
  });

  it('leaves a base action alone', () => {
    expect(baseInvestmentAction('BUY')).toBe('BUY');
    expect(baseInvestmentAction('MISC_EXPENSE')).toBe('MISC_EXPENSE');
    expect(baseInvestmentAction('OPTION_GRANT')).toBe('OPTION_GRANT');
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
    expect(incomeKind('REINVEST_CAPITAL_GAIN_MEDIUM')).toBe('CAPITAL_GAIN_MEDIUM');
  });

  it('records a cash distribution as itself, and a trade as none', () => {
    expect(incomeKind('DIVIDEND')).toBe('DIVIDEND');
    expect(incomeKind('CAPITAL_GAIN_LONG')).toBe('CAPITAL_GAIN_LONG');
    expect(incomeKind('BUY')).toBeNull();
    expect(incomeKind('SPLIT')).toBeNull();
    expect(incomeKind('MISC_INCOME')).toBe('MISC_INCOME');
    expect(incomeKind('CAPITAL_GAIN_MEDIUM')).toBe('CAPITAL_GAIN_MEDIUM');
    // An other expense is not income, and an option event records none.
    expect(incomeKind('MISC_EXPENSE')).toBeNull();
    expect(incomeKind('OPTION_EXERCISE')).toBeNull();
  });

  it('buckets every distribution, cash or reinvested, under its base kind', () => {
    expect(incomeBaseKind('REINVEST')).toBe('DIVIDEND');
    expect(incomeBaseKind('REINVEST_INTEREST')).toBe('INTEREST');
    expect(incomeBaseKind('REINVEST_CAPITAL_GAIN_LONG')).toBe('CAPITAL_GAIN');
    expect(incomeBaseKind('CAPITAL_GAIN_SHORT')).toBe('CAPITAL_GAIN');
    expect(incomeBaseKind('SELL')).toBeNull();
    expect(incomeBaseKind('REINVEST_CAPITAL_GAIN_MEDIUM')).toBe('CAPITAL_GAIN');
    // Other income counts with dividends where kinds collapse.
    expect(incomeBaseKind('MISC_INCOME')).toBe('DIVIDEND');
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
    expect(REINVESTED_INCOME_ACTIONS).toHaveLength(5);
  });
});

describe('what each action takes (docs/specs/investment-charges.md section 4)', () => {
  // One row per action: a new action is a type error here, not a silent default.
  const table: Record<
    InvestmentAction,
    { lines: boolean; income: boolean; shares: boolean; distribution: boolean; option: boolean }
  > = {
    BUY: { lines: true, income: false, shares: true, distribution: false, option: false },
    SELL: { lines: true, income: false, shares: true, distribution: false, option: false },
    REDEEM: { lines: true, income: false, shares: true, distribution: false, option: false },
    SHORT_SELL: { lines: true, income: false, shares: true, distribution: false, option: false },
    BUY_TO_COVER: { lines: true, income: false, shares: true, distribution: false, option: false },
    BUY_TO_OPEN: { lines: true, income: false, shares: true, distribution: false, option: false },
    SELL_TO_CLOSE: { lines: true, income: false, shares: true, distribution: false, option: false },
    SELL_TO_OPEN: { lines: true, income: false, shares: true, distribution: false, option: false },
    BUY_TO_CLOSE: { lines: true, income: false, shares: true, distribution: false, option: false },
    DIVIDEND: { lines: true, income: true, shares: false, distribution: true, option: false },
    MISC_INCOME: { lines: true, income: true, shares: false, distribution: true, option: false },
    INTEREST: { lines: true, income: true, shares: false, distribution: true, option: false },
    CAPITAL_GAIN: { lines: true, income: true, shares: false, distribution: true, option: false },
    CAPITAL_GAIN_SHORT: { lines: true, income: true, shares: false, distribution: true, option: false },
    CAPITAL_GAIN_MEDIUM: { lines: true, income: true, shares: false, distribution: true, option: false },
    CAPITAL_GAIN_LONG: { lines: true, income: true, shares: false, distribution: true, option: false },
    RETURN_OF_CAPITAL: { lines: true, income: false, shares: false, distribution: true, option: false },
    // An other expense is its charge lines and nothing else.
    MISC_EXPENSE: { lines: true, income: false, shares: false, distribution: false, option: false },
    REINVEST: { lines: true, income: true, shares: true, distribution: false, option: false },
    REINVEST_INTEREST: { lines: true, income: true, shares: true, distribution: false, option: false },
    REINVEST_CAPITAL_GAIN_SHORT: { lines: true, income: true, shares: true, distribution: false, option: false },
    REINVEST_CAPITAL_GAIN_MEDIUM: { lines: true, income: true, shares: true, distribution: false, option: false },
    REINVEST_CAPITAL_GAIN_LONG: { lines: true, income: true, shares: true, distribution: false, option: false },
    SPLIT: { lines: false, income: false, shares: true, distribution: false, option: false },
    ADD_SHARES: { lines: false, income: false, shares: true, distribution: false, option: false },
    REMOVE_SHARES: { lines: false, income: false, shares: true, distribution: false, option: false },
    TRANSFER_IN: { lines: false, income: false, shares: true, distribution: false, option: false },
    TRANSFER_OUT: { lines: false, income: false, shares: true, distribution: false, option: false },
    // The option events record history: no cash, no shares, no category.
    OPTION_GRANT: { lines: false, income: false, shares: false, distribution: false, option: true },
    OPTION_VEST: { lines: false, income: false, shares: false, distribution: false, option: true },
    OPTION_EXERCISE: { lines: false, income: false, shares: false, distribution: false, option: true },
    OPTION_EXPIRE: { lines: false, income: false, shares: false, distribution: false, option: true },
    // A traded option's expiry closes the whole position: shares, no cash.
    EXPIRATION: { lines: false, income: false, shares: true, distribution: false, option: false },
    // An exercise and an assignment close option units; the stock leg is its own row.
    EXERCISE: { lines: false, income: false, shares: true, distribution: false, option: false },
    ASSIGNMENT: { lines: false, income: false, shares: true, distribution: false, option: false },
    // A cost basis adjustment moves the basis and nothing else.
    ADJUST_COST_BASIS: { lines: false, income: false, shares: false, distribution: false, option: false },
  };
  const actions = Object.keys(table) as InvestmentAction[];

  it.each(actions)('%s', (action) => {
    expect(actionTakesChargeLines(action)).toBe(table[action].lines);
    expect(actionTakesIncomeCategory(action)).toBe(table[action].income);
    expect(actionMovesShares(action)).toBe(table[action].shares);
    expect(isCashDistribution(action)).toBe(table[action].distribution);
    expect(isOptionEvent(action)).toBe(table[action].option);
  });

  it('covers every income action', () => {
    for (const action of INCOME_ACTIONS) {
      expect(table[action]).toMatchObject({ lines: true, income: true });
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

describe('traded option actions', () => {
  it.each([
    ['BUY_TO_OPEN', 'BUY'],
    ['SELL_TO_CLOSE', 'SELL'],
    ['SELL_TO_OPEN', 'SELL'],
    ['BUY_TO_CLOSE', 'BUY'],
  ] as const)('%s behaves as %s', (action, base) => {
    expect(baseInvestmentAction(action)).toBe(base);
  });
});

describe('unreproducedTradeTotal', () => {
  const renewed = { action: 'REDEEM', quantity: 505.05, price: 1, commission: 0.18, totalAmount: 489.82 } as const;

  it('names the total a trade records and its own figures do not come to', () => {
    expect(unreproducedTradeTotal(renewed)).toBe(489.82);
    expect(unreproducedTradeTotal({ ...renewed, action: 'BUY', totalAmount: 504.87 })).toBe(504.87);
    expect(unreproducedTradeTotal({ ...renewed, action: 'BUY', price: null, totalAmount: 500 })).toBe(500);
  });

  it('is null where the total follows from them, or the action works no total out', () => {
    expect(unreproducedTradeTotal({ ...renewed, totalAmount: 504.87 })).toBeNull();
    expect(unreproducedTradeTotal({ ...renewed, action: 'BUY', totalAmount: 505.23 })).toBeNull();
    expect(unreproducedTradeTotal({ ...renewed, totalAmount: 0 })).toBeNull();
    expect(unreproducedTradeTotal({ ...renewed, action: 'DIVIDEND' })).toBeNull();
    expect(unreproducedTradeTotal({ ...renewed, action: 'REINVEST' })).toBeNull();
  });
});

describe('investmentRowTotal', () => {
  it('adds the interest a redemption paid, and only a redemption', () => {
    expect(investmentRowTotal({ action: 'REDEEM', totalAmount: 489.82, accruedInterest: 15.05 })).toBe(504.87);
    expect(investmentRowTotal({ action: 'REDEEM', totalAmount: 489.82 })).toBe(489.82);
    expect(investmentRowTotal({ action: 'SELL', totalAmount: 100 })).toBe(100);
  });
});
