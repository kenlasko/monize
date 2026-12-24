import { describe, it, expect } from 'vitest';
import {
  afterInvestmentEdit,
  figuresForAmount,
  grossQuantity,
  investmentLineAmount,
  newInvestmentLine,
  rowTakesAmount,
  rowWithAmount,
  spreadEvenly,
  spreadRemainder,
  withEnteredAmount,
} from './investment-line-amount';
import type { InvestmentSplitDetails } from '@/types/transaction';
import type { SplitRow } from './split-rows';

const buy = (over: Partial<InvestmentSplitDetails> = {}): InvestmentSplitDetails => ({
  action: 'BUY',
  securityId: 'sec-1',
  quantity: 0,
  price: 40,
  commission: 0,
  exchangeRate: 1,
  ...over,
});

const row = (over: Partial<SplitRow>): SplitRow => ({
  id: 'r1',
  splitType: 'investment',
  amount: 0,
  memo: '',
  ...over,
});

describe('figuresForAmount', () => {
  it('buys the shares the amount pays for, after fees', () => {
    // 125 - 5 of fees at 40 a share.
    expect(figuresForAmount(buy({ commission: 5 }), -125)).toMatchObject({ quantity: 3, price: 40 });
  });

  it('sells the shares that leave the amount once the fees are paid', () => {
    // 3 x 40 - 5 = 115.
    expect(
      figuresForAmount(buy({ action: 'SELL', commission: 5 }), 115),
    ).toMatchObject({ quantity: 3, price: 40 });
  });

  it('converts the amount into the currency of the price first', () => {
    // 150 CAD at 1.25 is 120 USD: 3 shares at 40.
    expect(figuresForAmount(buy({ exchangeRate: 1.25 }), -150)).toMatchObject({ quantity: 3 });
  });

  it('keeps eight places of a share', () => {
    expect(figuresForAmount(buy({ price: 37.21 }), -125)?.quantity).toBe(3.35931201);
  });

  it('takes a distribution as its gross, before its charges', () => {
    expect(
      figuresForAmount(buy({ action: 'DIVIDEND', commission: 1.5, price: 0 }), 8.5),
    ).toMatchObject({ price: 10 });
  });

  it.each([
    ['no price', buy({ price: 0 }), -125],
    ['no rate', buy({ exchangeRate: undefined }), -125],
    ['no amount', buy(), 0],
    ['fees that use the whole amount', buy({ commission: 125 }), -125],
    ['a reinvestment, which moves no cash', buy({ action: 'REINVEST' }), -125],
    ['an other expense, which is its charges', buy({ action: 'MISC_EXPENSE' }), -125],
  ])('answers null for %s', (_why, line, amount) => {
    expect(figuresForAmount(line, amount)).toBeNull();
  });

  // The server refuses a line whose amount is not the product of its figures
  // at four places, so an amount the shares only come near is a refused save.
  it.each([
    [500, 37.21, 1, 0],
    [125, 612.345678, 1.365234, 1.5],
    [500, 712345.67, 1, 0],
    [10000, 512.33, 151.234567, 0],
    [0.01, 3.17, 1, 0],
    [999999.99, 0.0371, 1.0831, 9.99],
    [500000, 41.27, 16234.56789, 0],
    [2500000, 118.4, 26315.4321, 3.5],
  ])('comes to exactly %d at a price of %d and a rate of %d less %d', (amount, price, exchangeRate, commission) => {
    const figures = figuresForAmount(buy({ price, exchangeRate, commission }), -amount)!;
    expect(investmentLineAmount(figures)).toBe(-amount);
    // The price gives way only as far as one share unit is worth of it.
    expect(Math.abs(figures.price! - price) / price).toBeLessThan(1e-4);
  });
});

// One place of a stored price is worth more than the amount's last place at a
// large rate, so the gross alone cannot reach it.
describe('a distribution at a large rate', () => {
  it.each([
    [10000, 151.234567, 0],
    [500000, 16234.56789, 0],
    [2500000, 26315.4321, 1.25],
  ])('comes to exactly %d at a rate of %d less %d', (amount, exchangeRate, commission) => {
    const line = buy({ action: 'DIVIDEND', price: 0, exchangeRate, commission });
    const figures = figuresForAmount(line, amount)!;
    expect(investmentLineAmount(figures)).toBe(amount);
    expect(figures.price).toBeCloseTo(amount / exchangeRate + commission, 2);
    expect(grossQuantity(figures.quantity!)).toBe(0);
  });

  it('keeps a share count a distribution really has', () => {
    expect(grossQuantity(10)).toBe(10);
  });
});

describe('withEnteredAmount', () => {
  it("signs the amount by the action, whichever sign was typed", () => {
    expect(withEnteredAmount(buy(), 120)).toMatchObject({
      amount: -120,
      amountHeld: 'stated',
      investment: { quantity: 3 },
    });
  });

  it('keeps the amount, and no stale shares, while there is no price', () => {
    expect(withEnteredAmount(buy({ price: 0, quantity: 7 }), -120)).toMatchObject({
      amount: -120,
      amountHeld: 'stated',
      investment: { quantity: 0 },
    });
  });

  it('leaves an other expense at its charges', () => {
    expect(
      withEnteredAmount(buy({ action: 'MISC_EXPENSE', commission: 12 }), -50),
    ).toMatchObject({ amount: -12, amountHeld: undefined });
  });
});

describe('afterInvestmentEdit', () => {
  const edit = (field: keyof InvestmentSplitDetails, over = {}) => ({
    field,
    prefill: false,
    pairChanged: false,
    ...over,
  });

  it('re-works the shares from a new price while the amount is held', () => {
    expect(
      afterInvestmentEdit(
        { amount: -120, amountHeld: 'opened' },
        buy({ quantity: 3, price: 60 }),
        edit('price'),
      ),
    ).toMatchObject({ amount: -120, amountHeld: 'stated', investment: { quantity: 2 } });
  });

  it('re-works the amount from a new price otherwise', () => {
    expect(
      afterInvestmentEdit({ amount: -120 }, buy({ quantity: 3, price: 60 }), edit('price')),
    ).toMatchObject({ amount: -180, amountHeld: undefined, investment: { quantity: 3 } });
  });

  it('lets entered shares make the amount again', () => {
    expect(
      afterInvestmentEdit(
        { amount: -120, amountHeld: 'stated' },
        buy({ quantity: 5 }),
        edit('quantity'),
      ),
    ).toMatchObject({ amount: -200, amountHeld: undefined });
  });

  it("lets a distribution's entered gross make the amount", () => {
    expect(
      afterInvestmentEdit(
        { amount: 10, amountHeld: 'opened' },
        buy({ action: 'DIVIDEND', price: 12 }),
        edit('price'),
      ),
    ).toMatchObject({ amount: 12, amountHeld: undefined });
  });

  it('does not re-work the shares of an unedited line for a looked-up rate', () => {
    expect(
      afterInvestmentEdit(
        { amount: -120, amountHeld: 'opened' },
        buy({ quantity: 3, exchangeRate: 1.5 }),
        edit('exchangeRate', { prefill: true }),
      ),
    ).toMatchObject({ amount: -180, amountHeld: 'opened', investment: { quantity: 3 } });
  });

  it('works the shares out once the looked-up rate of a stated amount arrives', () => {
    expect(
      afterInvestmentEdit(
        { amount: -150, amountHeld: 'stated' },
        buy({ exchangeRate: 1.25 }),
        edit('exchangeRate', { prefill: true }),
      ),
    ).toMatchObject({ amount: -150, investment: { quantity: 3 } });
  });

  it('keeps the shares of a stated amount they already make, to the last place', () => {
    // 100 at 37.21 is 2.68744961 shares; the stored count is one unit off that.
    const next = buy({ quantity: 2.6874496, price: 37.21 });
    expect(
      afterInvestmentEdit(
        { amount: -100, amountHeld: 'stated' },
        next,
        edit('exchangeRate', { prefill: true }),
      ),
    ).toEqual({ investment: next, amount: -100, amountHeld: 'stated' });
  });

  it('leaves the money alone when only the brokerage account changed', () => {
    const next = buy({ quantity: 3, brokerageAccountId: 'brk-2' });
    expect(
      afterInvestmentEdit({ amount: -120.01, amountHeld: 'opened' }, next, edit('brokerageAccountId')),
    ).toEqual({ investment: next, amount: -120.01, amountHeld: 'opened' });
  });

  it('turns the amount round when a purchase becomes a sale', () => {
    expect(
      afterInvestmentEdit({ amount: -120, amountHeld: 'stated' }, buy({ action: 'SELL' }), edit('action')),
    ).toMatchObject({ amount: 120, investment: { quantity: 3 } });
  });
});

describe('newInvestmentLine', () => {
  it('starts a purchase with the money the line already had', () => {
    expect(newInvestmentLine(-125)).toEqual({
      investment: { action: 'BUY' },
      amount: -125,
      amountHeld: 'stated',
    });
  });

  it('starts a sale when the money comes in, and holds nothing at zero', () => {
    expect(newInvestmentLine(125).investment).toEqual({ action: 'SELL' });
    expect(newInvestmentLine(0)).toMatchObject({ amount: 0, amountHeld: undefined });
  });
});

describe('spreading an amount over lines', () => {
  const category = (id: string, amount: number): SplitRow => ({
    id,
    splitType: 'category',
    amount,
    memo: '',
  });

  it('refuses a share that runs against the action', () => {
    const purchase = row({ investment: buy() });
    expect(rowTakesAmount(purchase, -10)).toBe(true);
    expect(rowTakesAmount(purchase, 10)).toBe(false);
    expect(rowTakesAmount(row({ investment: buy({ action: 'REINVEST' }) }), 0)).toBe(false);
    expect(rowTakesAmount(category('c', 1), 10)).toBe(true);
  });

  it('re-works the shares of the line that takes one, and leaves an unchanged row alone', () => {
    const purchase = row({ investment: buy({ quantity: 1 }), amount: -40 });
    expect(rowWithAmount(purchase, -80).investment?.quantity).toBe(2);
    expect(rowWithAmount(purchase, -40)).toBe(purchase);
  });

  it('shares the remainder between the lines that can take it', () => {
    const expense = row({
      id: 'x',
      amount: -10,
      investment: buy({ action: 'MISC_EXPENSE', commission: 10 }),
    });
    const purchase = row({ id: 'p', amount: -40, investment: buy({ quantity: 1 }) });
    const rows = spreadRemainder([expense, purchase, category('c', -40)], -20, 2, 4);
    expect(rows.map((r) => r.amount)).toEqual([-10, -50, -50]);
    expect(rows[1].investment?.quantity).toBe(1.25);
  });

  it('passes over a line the share would turn round', () => {
    const purchase = row({ id: 'p', amount: -40, investment: buy({ quantity: 1 }) });
    const rows = spreadRemainder([purchase, category('c', 40)], 100, 2, 4);
    expect(rows.map((r) => r.amount)).toEqual([-40, 140]);
  });

  it('divides evenly, passing over a line its share would turn round', () => {
    // An even share of 100 is money in, which the purchase cannot take, so the
    // other two share the 140 it leaves.
    const sale = row({ id: 's', amount: 900, investment: buy({ action: 'SELL', quantity: 22.5 }) });
    const purchase = row({ id: 'p', amount: -40, investment: buy({ quantity: 1 }) });
    const rows = spreadEvenly([sale, purchase, category('c', 0)], 100, 2, 4);
    expect(rows.map((r) => r.amount)).toEqual([70, -40, 70]);
    const out = spreadEvenly([purchase, category('c', 0), category('d', 0)], -100, 2, 4);
    expect(out.map((r) => r.amount)).toEqual([-33.34, -33.33, -33.33]);
  });
});
