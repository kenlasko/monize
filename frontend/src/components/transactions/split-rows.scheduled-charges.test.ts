import { describe, expect, it } from 'vitest';
import { toCreateSplitData, toSplitRows, type SplitRow } from './split-rows';
import { toOverrideSplits } from '@/components/scheduled-transactions/splitSerialization';
import type { ScheduledInvestmentCharge } from '@/types/scheduled-transaction';

// docs/specs/investment-charges.md sections 2.4 and 7.4: a scheduled split's
// investment line opens on its template's fees, taxes and income category in
// the schedule form, which states them by the rules a stored row is edited
// by; the Post and override dialogs send the commission alone.

const SPLIT_ID = '8b3f0e77-7b3c-4d70-9c57-4f3e0a2d9a33';

const template = (
  kind: 'FEE' | 'TAX',
  amount: number,
  categoryId: string | null,
  sortOrder = 0,
): ScheduledInvestmentCharge => ({
  id: `line-${kind}-${amount}`,
  kind,
  amount,
  categoryId,
  category: categoryId ? { id: categoryId, name: `Name of ${categoryId}` } : null,
  memo: null,
  sortOrder,
});

const scheduledDividend = {
  id: SPLIT_ID,
  kind: 'investment' as const,
  amount: 8.5,
  investmentAction: 'DIVIDEND',
  investmentSecurityId: 'sec-1',
  investmentQuantity: 1,
  investmentPrice: 10,
  investmentCommission: 1.5,
  investmentExchangeRate: 1,
  investmentCharges: [template('TAX', 1, 'cat-tax'), template('TAX', 0.5, null, 1)],
  investmentIncomeCategoryId: 'cat-div',
  investmentIncomeCategory: { id: 'cat-div', name: 'Dividends' },
};

const save = (rows: SplitRow[], editing = true) =>
  toCreateSplitData(rows, {
    includeSourceIdentity: true,
    investmentCharges: true,
    editing,
  })[0].investment;

describe('a scheduled split investment line in the schedule form', () => {
  it('opens on its template lines and income category, and remembers them', () => {
    const [row] = toSplitRows([scheduledDividend], { editing: true });
    expect(row.sourceSplitId).toBe(SPLIT_ID);
    expect(row.chargeLines?.map((l) => [l.kind, l.amount, l.categoryId])).toEqual([
      ['TAX', 1, 'cat-tax'],
      ['TAX', 0.5, null],
    ]);
    expect(row.investment?.incomeCategoryId).toBe('cat-div');
    expect(row.loadedInvestment).toMatchObject({
      action: 'DIVIDEND',
      commission: 1.5,
      incomeCategoryId: 'cat-div',
      incomeCategoryName: 'Dividends',
      sharesCarryKey: false,
    });
  });

  it('an unedited save sends the commission alone, which the server carries the template by', () => {
    const [row] = toSplitRows([scheduledDividend], { editing: true });
    const sent = save([row]);
    expect(sent).not.toHaveProperty('charges');
    expect(sent).not.toHaveProperty('incomeCategoryId');
    expect(sent?.commission).toBe(1.5);
  });

  it('a changed line restates them all, and a changed income category is sent', () => {
    const [row] = toSplitRows([scheduledDividend], { editing: true });
    const edited: SplitRow = {
      ...row,
      chargeLines: row.chargeLines!.map((l, i) => (i === 0 ? { ...l, amount: 2 } : l)),
      investment: { ...row.investment!, incomeCategoryId: 'cat-other' },
    };
    const sent = save([edited]);
    expect(sent?.charges?.map((l) => [l.kind, l.amount, l.categoryId])).toEqual([
      ['TAX', 2, 'cat-tax'],
      ['TAX', 0.5, null],
    ]);
    expect(sent).not.toHaveProperty('commission');
    expect(sent?.incomeCategoryId).toBe('cat-other');
  });

  it('a schedule a previous release wrote opens its commission as one fee line', () => {
    const [row] = toSplitRows(
      [
        {
          ...scheduledDividend,
          investmentAction: 'BUY',
          investmentCommission: 4.95,
          investmentCharges: [],
          investmentIncomeCategoryId: null,
          investmentIncomeCategory: null,
        },
      ],
      { editing: true },
    );
    expect(row.chargeLines?.map((l) => [l.kind, l.amount])).toEqual([['FEE', 4.95]]);
    expect(row.investment).not.toHaveProperty('incomeCategoryId');
    expect(save([row])?.commission).toBe(4.95);
  });
});

describe("an occurrence's dialogs", () => {
  it('send the commission alone, never the template fields the row carries', () => {
    const [row] = toSplitRows([scheduledDividend]);
    const [sent] = toOverrideSplits([row]);
    expect(sent.investment).toMatchObject({ action: 'DIVIDEND', commission: 1.5 });
    expect(sent.investment).not.toHaveProperty('incomeCategoryId');
    expect(sent.investment).not.toHaveProperty('charges');
    expect(sent.sourceSplitId).toBe(SPLIT_ID);
  });
});
