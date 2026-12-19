import { describe, it, expect } from 'vitest';
import { nextOccurrenceSplit, priceLoanSplitLines } from './scheduled-split-lines';
import type {
  LoanOccurrence,
  LoanOccurrencesProjection,
  ScheduledTransaction,
} from '@/types/scheduled-transaction';

const schedule = (over: Partial<ScheduledTransaction> = {}): ScheduledTransaction =>
  ({
    id: 'st-1',
    isSplit: true,
    isInvestment: false,
    currencyCode: 'CAD',
    amount: -584.59,
    nextDueDate: '2027-01-03',
    nextOverride: null,
    transferAccount: null,
    splits: [
      {
        id: 's1',
        categoryId: 'cat-groceries',
        category: { id: 'cat-groceries', name: 'Groceries' },
        transferAccountId: null,
        transferAccount: null,
        amount: -60,
        memo: null,
      },
      {
        id: 's2',
        categoryId: null,
        category: null,
        transferAccountId: 'acc-savings',
        transferAccount: { id: 'acc-savings', name: 'Savings', accountType: 'SAVINGS' },
        amount: -40,
        memo: 'Rainy day',
      },
    ],
    ...over,
  }) as unknown as ScheduledTransaction;

const loanSchedule = (over: Partial<ScheduledTransaction> = {}) =>
  schedule({
    splits: [
      {
        id: 'p',
        categoryId: null,
        category: null,
        transferAccountId: 'loan-1',
        transferAccount: { id: 'loan-1', name: 'Mortgage', accountType: 'MORTGAGE' },
        amount: -167.92,
        memo: 'Principal',
      },
      {
        id: 'i',
        categoryId: 'cat-interest',
        category: { id: 'cat-interest', name: 'Interest' },
        transferAccountId: null,
        transferAccount: null,
        amount: -416.67,
        memo: 'Interest',
      },
    ] as unknown as ScheduledTransaction['splits'],
    ...over,
  });

const occurrence = (over: Partial<LoanOccurrence> = {}): LoanOccurrence => ({
  originalDate: '2027-01-03',
  dueDate: '2027-01-03',
  overrideId: null,
  amount: 584.59,
  principal: 186.9,
  interest: 397.69,
  extraPrincipal: 0,
  annualRate: 4.5,
  debtBefore: 99494.13,
  complete: true,
  missing: null,
  ...over,
});

const projection = (over: Partial<LoanOccurrencesProjection> = {}): LoanOccurrencesProjection => ({
  scheduledTransactionId: 'st-1',
  loanAccountId: 'loan-1',
  status: 'priced',
  currencyCode: 'CAD',
  occurrences: [occurrence()],
  ...over,
});

describe('nextOccurrenceSplit', () => {
  it("lists the template's lines with their amounts when no override governs", () => {
    const split = nextOccurrenceSplit(schedule());
    expect(split).toMatchObject({ kind: 'lines', source: 'template', loanPricing: false });
    if (split.kind !== 'lines') throw new Error('expected lines');
    expect(split.lines).toEqual([
      expect.objectContaining({ categoryName: 'Groceries', amount: -60, amountUnknown: null }),
      expect.objectContaining({
        transferAccountId: 'acc-savings',
        transferAccountName: 'Savings',
        memo: 'Rainy day',
        amount: -40,
      }),
    ]);
  });

  it("lists an override's own lines, the ones the posting uses", () => {
    const split = nextOccurrenceSplit(
      schedule({
        nextOverride: {
          isSplit: true,
          splits: [
            { categoryId: 'cat-groceries', amount: -75, memo: null },
            { categoryId: 'cat-dining', amount: -25, memo: 'Lunch' },
          ],
        } as unknown as ScheduledTransaction['nextOverride'],
      }),
    );
    expect(split).toMatchObject({ kind: 'lines', source: 'override', loanPricing: false });
    if (split.kind !== 'lines') throw new Error('expected lines');
    expect(split.lines.map((l) => [l.categoryId, l.amount, l.memo])).toEqual([
      ['cat-groceries', -75, null],
      ['cat-dining', -25, 'Lunch'],
    ]);
  });

  it('says an override that unsplits the occurrence posts no lines', () => {
    expect(
      nextOccurrenceSplit(
        schedule({
          nextOverride: { isSplit: false, splits: null } as unknown as ScheduledTransaction['nextOverride'],
        }),
      ),
    ).toEqual({ kind: 'unsplit' });
  });

  it("keeps the template's lines under an override that states no lines of its own", () => {
    const split = nextOccurrenceSplit(
      schedule({
        nextOverride: { isSplit: null, splits: null, amount: -120 } as unknown as ScheduledTransaction['nextOverride'],
      }),
    );
    expect(split).toMatchObject({ kind: 'lines', source: 'template' });
  });

  it('withholds a foreign investment line, which the posting converts at its own date', () => {
    const split = nextOccurrenceSplit(
      schedule({
        splits: [
          {
            id: 'inv',
            kind: 'investment',
            categoryId: null,
            category: null,
            transferAccountId: null,
            transferAccount: null,
            investmentAction: 'BUY',
            investmentSecurity: { symbol: 'VTI' },
            investmentExchangeRateFromCurrency: 'USD',
            investmentExchangeRateToCurrency: 'CAD',
            amount: -1350,
            memo: null,
          },
          {
            id: 'same',
            kind: 'investment',
            categoryId: null,
            category: null,
            transferAccountId: null,
            transferAccount: null,
            investmentAction: 'BUY',
            investmentSecurity: { symbol: 'XIC' },
            investmentExchangeRateFromCurrency: 'CAD',
            investmentExchangeRateToCurrency: 'CAD',
            amount: -200,
            memo: null,
          },
        ] as unknown as ScheduledTransaction['splits'],
      }),
    );
    if (split.kind !== 'lines') throw new Error('expected lines');
    expect(split.lines[0]).toMatchObject({ securityLabel: 'VTI', amount: null, amountUnknown: 'fx' });
    expect(split.lines[1]).toMatchObject({ securityLabel: 'XIC', amount: -200, amountUnknown: null });
  });

  it('reads a line without an amount as unknown, never zero', () => {
    const split = nextOccurrenceSplit(
      schedule({
        splits: [
          { id: 'x', categoryId: null, category: null, transferAccountId: null, transferAccount: null, amount: null, memo: null },
        ] as unknown as ScheduledTransaction['splits'],
      }),
    );
    if (split.kind !== 'lines') throw new Error('expected lines');
    expect(split.lines[0]).toMatchObject({ amount: null, amountUnknown: 'missing' });
  });

  it('asks for loan pricing only for a loan bill no override governs', () => {
    expect(nextOccurrenceSplit(loanSchedule())).toMatchObject({ loanPricing: true });
    expect(
      nextOccurrenceSplit(
        loanSchedule({
          nextOverride: { isSplit: null, splits: null, amount: -600 } as unknown as ScheduledTransaction['nextOverride'],
        }),
      ),
    ).toMatchObject({ loanPricing: false });
  });
});

describe('priceLoanSplitLines', () => {
  const linesOf = (st: ScheduledTransaction) => {
    const split = nextOccurrenceSplit(st);
    if (split.kind !== 'lines') throw new Error('expected lines');
    return split.lines;
  };

  it("carries the server's principal and interest for the payment, never the template's", () => {
    const st = loanSchedule();
    const result = priceLoanSplitLines(st, linesOf(st), projection());
    expect(result).toEqual({
      status: 'priced',
      amount: -584.59,
      lines: [
        expect.objectContaining({ memo: 'Principal', amount: -186.9 }),
        expect.objectContaining({ memo: 'Interest', amount: -397.69 }),
      ],
    });
  });

  it("keeps the stored lines for a bill the loan pricing does not re-price", () => {
    const st = loanSchedule();
    expect(
      priceLoanSplitLines(st, linesOf(st), projection({ status: 'not-a-loan', occurrences: [] })),
    ).toEqual({ status: 'stored' });
  });

  it('says why an unpriced payment is unknown', () => {
    const st = loanSchedule();
    const missing = { kind: 'rate', date: '2027-01-03' } as const;
    expect(
      priceLoanSplitLines(
        st,
        linesOf(st),
        projection({ occurrences: [occurrence({ amount: null, principal: null, interest: null, missing })] }),
      ),
    ).toEqual({ status: 'unknown', missing });
  });

  it('refuses a projection for another occurrence than the next one', () => {
    const st = loanSchedule();
    expect(
      priceLoanSplitLines(st, linesOf(st), projection({ occurrences: [occurrence({ originalDate: '2027-02-03' })] })),
    ).toEqual({ status: 'unknown', missing: null });
  });

  it('refuses lines that are not the loan shape', () => {
    const st = schedule();
    expect(priceLoanSplitLines(st, linesOf(st), projection())).toEqual({
      status: 'unknown',
      missing: null,
    });
  });
});
