import { describe, expect, it } from 'vitest';
import { toCreateSplitData, toSplitRows, type SplitRow } from './split-rows';
import type { InvestmentTransactionCharge } from '@/types/investment';

// docs/specs/investment-charges.md section 7.4: an investment line of a split
// opens on the fees, taxes and income category its row stored, and a save
// states them only where they say something the row does not (section 7.2).

const line = (
  kind: 'FEE' | 'TAX',
  amount: number,
  categoryId: string | null,
  extra: Partial<InvestmentTransactionCharge> = {},
): InvestmentTransactionCharge => ({
  id: `line-${kind}-${amount}`,
  kind,
  amount,
  categoryId,
  category: categoryId ? { id: categoryId, name: `Name of ${categoryId}` } : null,
  memo: null,
  sortOrder: 0,
  needsReview: false,
  ...extra,
});

const storedBuy = {
  id: '6f1f8c55-5f1a-4b5e-9a35-2d1c8f0b7e11',
  amount: -5019.95,
  investmentTransaction: {
    action: 'BUY',
    securityId: 'sec-1',
    quantity: 10,
    price: 500,
    commission: 19.95,
    totalAmount: 5019.95,
    exchangeRate: 1,
    charges: [
      line('FEE', 4.95, 'cat-fees', { memo: 'Desk', sortOrder: 0 }),
      line('TAX', 15, 'cat-tax', { sortOrder: 1, needsReview: true }),
    ],
    incomeCategoryId: null,
  },
};

const storedDividend = {
  id: '7a2e9d66-6a2b-4c6f-8b46-3e2d9f1c8f22',
  amount: 8.5,
  investmentTransaction: {
    action: 'DIVIDEND',
    securityId: 'sec-1',
    quantity: 0,
    price: 10,
    commission: 1.5,
    totalAmount: 8.5,
    exchangeRate: 1,
    charges: [line('TAX', 1.5, 'cat-tax')],
    incomeCategoryId: 'cat-div',
    incomeCategory: { id: 'cat-div', name: 'Dividends' },
  },
};

const send = (rows: SplitRow[], investmentCharges = true) =>
  toCreateSplitData(rows, { investmentCharges }).map((s) => s.investment);

describe('toSplitRows: an investment line opens on what its row stored', () => {
  it('an edited row keeps its lines, review marker included, and remembers them', () => {
    const [row] = toSplitRows([storedBuy], { editing: true });
    expect(row.chargeLines?.map((l) => [l.kind, l.amount, l.categoryId, l.memo, l.needsReview])).toEqual([
      ['FEE', 4.95, 'cat-fees', 'Desk', false],
      ['TAX', 15, 'cat-tax', '', true],
    ]);
    expect(row.loadedInvestment).toMatchObject({
      action: 'BUY',
      securityId: 'sec-1',
      commission: 19.95,
      incomeCategoryId: null,
    });
  });

  it("a distribution's income category is on the payload and named for the picker", () => {
    const [row] = toSplitRows([storedDividend], { editing: true });
    expect(row.investment?.incomeCategoryId).toBe('cat-div');
    expect(row.loadedInvestment).toMatchObject({
      incomeCategoryId: 'cat-div',
      incomeCategoryName: 'Dividends',
    });
  });

  it('a copy (duplicate, quick fill) takes the lines unmarked and remembers nothing', () => {
    const [row] = toSplitRows([storedBuy]);
    expect(row.chargeLines?.map((l) => l.needsReview)).toEqual([false, false]);
    expect(row.loadedInvestment).toBeUndefined();
  });

  it('a row from a backend that predates lines opens its commission as one fee line', () => {
    const { charges: _charges, ...legacy } = storedBuy.investmentTransaction;
    const [row] = toSplitRows([{ ...storedBuy, investmentTransaction: legacy }], { editing: true });
    expect(row.chargeLines?.map((l) => [l.kind, l.amount, l.categoryId])).toEqual([['FEE', 19.95, null]]);
  });
});

describe('toCreateSplitData: what a save states about the lines', () => {
  it('an unedited line resends its stored commission and no lines, so the server keeps them as they are', () => {
    const rows = toSplitRows([storedBuy, storedDividend], { editing: true });
    const [buy, dividend] = send(rows);
    expect(buy).not.toHaveProperty('charges');
    expect(buy).toMatchObject({ commission: 19.95 });
    expect(dividend).not.toHaveProperty('charges');
    expect(dividend).not.toHaveProperty('incomeCategoryId');
    expect(dividend).toMatchObject({ commission: 1.5 });
  });

  it('edited lines are sent in order, the empty one left out, with no commission beside them', () => {
    const [row] = toSplitRows([storedBuy], { editing: true });
    const edited: SplitRow = {
      ...row,
      chargeLines: [
        { ...row.chargeLines![0], amount: 6.95 },
        row.chargeLines![1],
        { id: 'blank', kind: 'FEE', amount: undefined, categoryId: null, memo: '', auto: false, needsReview: false },
      ],
    };
    const [payload] = send([edited]);
    expect(payload).not.toHaveProperty('commission');
    expect(payload?.charges).toEqual([
      { kind: 'FEE', amount: 6.95, categoryId: 'cat-fees', memo: 'Desk' },
      { kind: 'TAX', amount: 15, categoryId: 'cat-tax', memo: null },
    ]);
  });

  it('a changed or cleared income category is sent; the lines are not', () => {
    const [row] = toSplitRows([storedDividend], { editing: true });
    const [cleared] = send([{ ...row, investment: { ...row.investment!, incomeCategoryId: null } }]);
    expect(cleared).toMatchObject({ incomeCategoryId: null, commission: 1.5 });
    expect(cleared).not.toHaveProperty('charges');
  });

  it('a line moved to another action states its lines: the server carries none to it', () => {
    const [row] = toSplitRows([storedDividend], { editing: true });
    const [payload] = send([
      { ...row, investment: { ...row.investment!, action: 'INTEREST' } },
    ]);
    expect(payload?.charges).toEqual([{ kind: 'TAX', amount: 1.5, categoryId: 'cat-tax', memo: null }]);
    expect(payload?.incomeCategoryId).toBe('cat-div');
  });

  it('a new or copied line always states its lines and income category, empty ones included, so it inherits none from a removed row', () => {
    const [copy] = send(toSplitRows([storedDividend]));
    expect(copy?.charges).toEqual([{ kind: 'TAX', amount: 1.5, categoryId: 'cat-tax', memo: null }]);
    expect(copy?.incomeCategoryId).toBe('cat-div');

    const added = (action: 'BUY' | 'DIVIDEND'): SplitRow => ({
      id: 'temp-1',
      splitType: 'investment',
      amount: -10,
      investment: { action, securityId: 'sec-1', quantity: 1, price: 10, commission: 0 },
      chargeLines: [],
    });
    const [buy] = send([added('BUY')]);
    expect(buy?.charges).toEqual([]);
    expect(buy).not.toHaveProperty('commission');
    // A trade takes no income category, so it states none.
    expect(buy).not.toHaveProperty('incomeCategoryId');

    // Beside a stored row of the same security and action that the person
    // removed, the server would otherwise carry that row's lines onto it.
    const [dividend] = send([added('DIVIDEND')]);
    expect(dividend?.charges).toEqual([]);
    expect(dividend).toHaveProperty('incomeCategoryId', null);
  });

  it('a surface that edits no lines (the scheduled ones) sends the commission alone, never the new fields', () => {
    const rows = toSplitRows([storedDividend], { editing: true });
    const [payload] = send(rows, false);
    expect(payload).toMatchObject({ action: 'DIVIDEND', commission: 1.5 });
    expect(payload).not.toHaveProperty('charges');
    expect(payload).not.toHaveProperty('incomeCategoryId');
  });

  it('two lines of the same security and action each state their lines and income category, which the server cannot tell apart', () => {
    const second = {
      ...storedDividend,
      id: '8b3fae77-7b3c-4d70-9c57-4f3e0a2d9033',
      investmentTransaction: {
        ...storedDividend.investmentTransaction,
        charges: [line('FEE', 1, null), line('TAX', 3, null)],
        commission: 4,
        incomeCategoryId: null,
        incomeCategory: null,
      },
    };
    const [first, other] = send(toSplitRows([storedDividend, second], { editing: true }));
    expect(first).not.toHaveProperty('commission');
    expect(first?.charges).toEqual([{ kind: 'TAX', amount: 1.5, categoryId: 'cat-tax', memo: null }]);
    expect(first?.incomeCategoryId).toBe('cat-div');
    expect(other?.charges).toEqual([
      { kind: 'FEE', amount: 1, categoryId: null, memo: null },
      { kind: 'TAX', amount: 3, categoryId: null, memo: null },
    ]);
    expect(other?.incomeCategoryId).toBeNull();
  });

  it('a stored line whose lines were all removed states an empty list, which removes them', () => {
    const [row] = toSplitRows([storedBuy], { editing: true });
    const [payload] = send([{ ...row, chargeLines: [] }]);
    expect(payload?.charges).toEqual([]);
    expect(payload).not.toHaveProperty('commission');
  });

  it('a line that opened beside another of its security and action keeps stating its lines once that one is removed', () => {
    const second = {
      ...storedDividend,
      id: '8b3fae77-7b3c-4d70-9c57-4f3e0a2d9033',
      investmentTransaction: {
        ...storedDividend.investmentTransaction,
        charges: [line('FEE', 7, 'cat-b')],
        commission: 7,
        incomeCategoryId: null,
        incomeCategory: null,
      },
    };
    const [, kept] = toSplitRows([storedDividend, second], { editing: true });
    expect(kept.loadedInvestment?.sharesCarryKey).toBe(true);

    const [payload] = send([kept]);
    expect(payload?.charges).toEqual([{ kind: 'FEE', amount: 7, categoryId: 'cat-b', memo: null }]);
    expect(payload).toHaveProperty('incomeCategoryId', null);
  });

  it('restated lines that cannot state the stored commission exactly resend the commission the amount came from', () => {
    const odd = {
      ...storedDividend,
      investmentTransaction: {
        ...storedDividend.investmentTransaction,
        commission: 1.50004,
        charges: [line('TAX', 1.50004, null)],
      },
    };
    const twice = [odd, { ...odd, id: '8b3fae77-7b3c-4d70-9c57-4f3e0a2d9033' }];
    const [payload] = send(toSplitRows(twice, { editing: true }));
    expect(payload).not.toHaveProperty('charges');
    // At the four places a request states, which the server reads as the
    // stored figure; the amount was worked out from every place of it.
    expect(payload).toMatchObject({ commission: 1.5 });
  });

  it('on a new transaction, empty lines and an unset income category are left unsaid: nothing can be carried onto them', () => {
    const added: SplitRow = {
      id: 'temp-1',
      splitType: 'investment',
      amount: 10,
      investment: { action: 'DIVIDEND', securityId: 'sec-1', price: 10, commission: 0 },
      chargeLines: [],
    };
    const [payload] = toCreateSplitData([added], { investmentCharges: true, editing: false }).map(
      (s) => s.investment,
    );
    expect(payload).toMatchObject({ commission: 0 });
    expect(payload).not.toHaveProperty('charges');
    expect(payload).not.toHaveProperty('incomeCategoryId');

    const [stated] = toCreateSplitData(
      [{ ...added, investment: { ...added.investment!, incomeCategoryId: 'cat-div' } }],
      { investmentCharges: true, editing: false },
    ).map((s) => s.investment);
    expect(stated).toHaveProperty('incomeCategoryId', 'cat-div');
  });
});
