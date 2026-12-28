import { describe, it, expect } from 'vitest';
import { buildInvestmentTransactionSchema } from './InvestmentTransactionForm';

/**
 * The form's own suite mocks `zodResolver` to `{ values: data, errors: {} }`, so
 * every rule in this schema is unverified there -- a submit with no price at all
 * passes it. The rules are asserted here, against the schema itself.
 */
const schema = buildInvestmentTransactionSchema((key) => key);

const base = {
  accountId: 'a1',
  action: 'BUY' as const,
  transactionDate: '2024-01-15',
  securityId: 'sec-1',
  quantity: 10,
  price: 150,
};

const errorsOn = (input: Record<string, unknown>): string[] => {
  const result = schema.safeParse(input);
  if (result.success) return [];
  return result.error.issues.map((issue) => issue.path.join('.'));
};

describe('investment transaction schema', () => {
  it('accepts a priced BUY', () => {
    expect(errorsOn(base)).toEqual([]);
  });

  describe('an acquisition states what it cost', () => {
    // The backend refuses a BUY or REINVEST priced at zero or blank on every
    // path that writes one; without this the form let the save go out and come
    // back as a generic 400 toast, and on a legacy zero-price row the user had
    // no indication of which field was wrong.
    it('rejects a BUY with no price', () => {
      expect(errorsOn({ ...base, price: undefined })).toContain('price');
    });

    it('rejects a BUY priced at zero', () => {
      expect(errorsOn({ ...base, price: 0 })).toContain('price');
    });

    it('rejects a REINVEST priced at zero', () => {
      expect(errorsOn({ ...base, action: 'REINVEST', price: 0 })).toContain(
        'price',
      );
    });

    it('leaves the other actions that share the price field alone', () => {
      // SPLIT's new price is optional, and the amount-only actions borrow
      // `price` as the amount -- so the rule is keyed on the action rather than
      // tightened on the field.
      expect(
        errorsOn({
          ...base,
          action: 'SPLIT',
          price: 0,
          splitNewShares: 2,
          splitOldShares: 1,
        }),
      ).not.toContain('price');
      expect(
        errorsOn({ ...base, action: 'ADD_SHARES', price: 0 }),
      ).not.toContain('price');
      expect(errorsOn({ ...base, action: 'SELL', price: 0 })).not.toContain(
        'price',
      );
    });

    it('names the price field so the message lands on it', () => {
      const result = schema.safeParse({ ...base, price: 0 });
      expect(result.success).toBe(false);
      if (result.success) return;
      const issue = result.error.issues.find(
        (candidate) => candidate.path.join('.') === 'price',
      );
      expect(issue?.message).toBe('validation.acquisitionPriceRequired');
    });
  });
});

describe('an exercise or assignment closes a stated number of contracts', () => {
  const exercise = {
    accountId: 'a1',
    action: 'EXERCISE' as const,
    transactionDate: '2027-12-17',
    securityId: 'sec-call',
    quantity: 100,
  };

  it('accepts units and needs no price (the server writes the strike)', () => {
    expect(errorsOn(exercise)).toEqual([]);
    expect(errorsOn({ ...exercise, action: 'ASSIGNMENT' })).toEqual([]);
  });

  it('rejects no quantity and a quantity of zero', () => {
    expect(errorsOn({ ...exercise, quantity: undefined })).toContain('quantity');
    expect(errorsOn({ ...exercise, quantity: 0, action: 'ASSIGNMENT' })).toContain('quantity');
  });
});

describe('a cost basis adjustment states one amount', () => {
  const adjust = {
    accountId: 'a1',
    action: 'ADJUST_COST_BASIS' as const,
    transactionDate: '2026-03-31',
    securityId: 'sec-1',
  };

  it('takes the statement figure, zero included, with no quantity or price', () => {
    expect(errorsOn({ ...adjust, basisAdjustmentMode: 'target', targetCostBasis: 10000 })).toEqual([]);
    expect(errorsOn({ ...adjust, basisAdjustmentMode: 'target', targetCostBasis: 0 })).toEqual([]);
  });

  it('takes a signed change either way', () => {
    expect(errorsOn({ ...adjust, basisAdjustmentMode: 'change', basisAdjustment: -500 })).toEqual([]);
    expect(errorsOn({ ...adjust, basisAdjustmentMode: 'change', basisAdjustment: 500 })).toEqual([]);
  });

  it('rejects an entry that states nothing, in the field its mode shows', () => {
    expect(errorsOn(adjust)).toEqual(['targetCostBasis']);
    expect(errorsOn({ ...adjust, basisAdjustmentMode: 'target', basisAdjustment: 5 })).toEqual(['targetCostBasis']);
    expect(errorsOn({ ...adjust, basisAdjustmentMode: 'change', targetCostBasis: 5 })).toEqual(['basisAdjustment']);
    expect(errorsOn({ ...adjust, basisAdjustmentMode: 'change', basisAdjustment: 0 })).toEqual(['basisAdjustment']);
  });

  it('rejects a negative statement figure', () => {
    expect(errorsOn({ ...adjust, basisAdjustmentMode: 'target', targetCostBasis: -1 })).toContain('targetCostBasis');
  });
});
