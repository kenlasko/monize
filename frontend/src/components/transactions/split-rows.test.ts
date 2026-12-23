import { describe, expect, it } from 'vitest';
import { splitTotalSigningCategoryId, toCreateSplitData, toSplitRows } from './split-rows';
import { toOverrideSplits } from '@/components/scheduled-transactions/splitSerialization';

describe('splitTotalSigningCategoryId', () => {
  it("signs the total by the first line's category when it is a category line", () => {
    expect(
      splitTotalSigningCategoryId([
        { splitType: 'category', categoryId: 'cat-food' },
        { splitType: 'transfer', categoryId: 'cat-save' },
      ]),
    ).toBe('cat-food');
  });

  it("never signs it by a transfer line's category (INV-CATEGORY-001)", () => {
    // A transfer line may hold an Income, Expense or Transfer category; it
    // says what the transfer is for, not which way the total runs.
    expect(
      splitTotalSigningCategoryId([
        { splitType: 'transfer', categoryId: 'cat-salary' },
        { splitType: 'category', categoryId: 'cat-food' },
      ]),
    ).toBeUndefined();
  });

  it('has nothing to sign by with no line, or an uncategorized first line', () => {
    expect(splitTotalSigningCategoryId([])).toBeUndefined();
    expect(
      splitTotalSigningCategoryId([{ splitType: 'category', categoryId: undefined }]),
    ).toBeUndefined();
  });
});

describe('the brokerage account of an investment line', () => {
  const stored = (accountId: string) => ({
    id: '11111111-1111-4111-8111-111111111111',
    amount: -100,
    investmentTransaction: {
      accountId,
      action: 'BUY',
      securityId: 'sec-1',
      quantity: 2,
      price: 50,
      commission: 0,
      exchangeRate: 1,
    },
  });
  const cash = { accountSubType: 'INVESTMENT_CASH' as const, linkedAccountId: 'brk-1' };

  it('is loaded from the stored trade and sent back', () => {
    const rows = toSplitRows([stored('brk-2')], { editing: true, splitAccount: cash });
    expect(rows[0].investment?.brokerageAccountId).toBe('brk-2');
    expect(toCreateSplitData(rows)[0].investment?.brokerageAccountId).toBe('brk-2');
  });

  it('is left unsaid when it is the one linked to the split account', () => {
    const rows = toSplitRows([stored('brk-1')], { editing: true, splitAccount: cash });
    expect(rows[0].investment?.brokerageAccountId).toBeUndefined();
  });

  it('is named on a split of any other account, which has none linked', () => {
    const rows = toSplitRows([stored('brk-1')], {
      splitAccount: { accountSubType: null, linkedAccountId: 'brk-1' },
    });
    expect(rows[0].investment?.brokerageAccountId).toBe('brk-1');
  });

  it("survives a schedule's line and an occurrence's", () => {
    const [scheduled] = toSplitRows(
      [{ amount: -100, investmentAction: 'BUY', investmentBrokerageAccountId: 'brk-2' }],
      { holdInvestmentAmounts: true },
    );
    expect(scheduled.amountHeld).toBe('opened');
    const [line] = toOverrideSplits([scheduled]);
    expect(line.investment?.brokerageAccountId).toBe('brk-2');
    // The hold is the editor's own and never travels.
    expect(line).not.toHaveProperty('amountHeld');
    expect(toCreateSplitData([scheduled])[0]).not.toHaveProperty('amountHeld');
    const [again] = toSplitRows([line as never]);
    expect(again.investment?.brokerageAccountId).toBe('brk-2');
  });
});

describe('toSplitRows: a copied trade', () => {
  const stored = [
    {
      id: '7f9c2a10-0000-4000-8000-000000000001',
      kind: 'investment' as const,
      amount: -92,
      investmentTransaction: {
        accountId: 'brk-1',
        action: 'BUY',
        securityId: 'sec-usd',
        quantity: 1,
        price: 100,
        commission: 0,
        exchangeRate: 0.92,
      },
    },
  ];

  it("leaves the stored rate behind, which answered another day and account, and holds its money", () => {
    const [copy] = toSplitRows(stored);
    expect(copy.investment).toMatchObject({ quantity: 1, price: 100 });
    expect(copy.investment?.exchangeRate).toBeUndefined();
    expect(copy).toMatchObject({ amount: -92, amountHeld: 'stated' });
  });

  it('keeps both the rate and the shares on the row being edited', () => {
    const [edited] = toSplitRows(stored, { editing: true });
    expect(edited.investment?.exchangeRate).toBe(0.92);
    expect(edited.amountHeld).toBeUndefined();
  });
});
