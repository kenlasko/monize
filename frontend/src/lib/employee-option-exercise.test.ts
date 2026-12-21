import { describe, it, expect } from 'vitest';
import { buildExercisePayload, defaultSharesSold, exerciseFigures } from './employee-option-exercise';

// Spec section 10: 16 options at strike 350, the stock at 400, fee 10.
const spec = {
  taxKind: 'NSO' as const,
  quantity: 16,
  strike: 350,
  marketPrice: 400,
  commission: 10,
  salePrice: 400,
  sharesSold: 0,
  withholding: 0,
};

describe('exerciseFigures', () => {
  it('exercise and hold: cash out with the fee, basis with the spread', () => {
    const f = exerciseFigures({ ...spec, form: 'HOLD' });
    expect(f.costAtStrike).toBe(5600);
    expect(f.spread).toBe(800);
    expect(f.basisAdjustment).toBe(800);
    expect(f.cashOut).toBe(5610);
    expect(f.cashIn).toBe(0);
    expect(f.netCash).toBe(-5610);
    expect(f.sharesKept).toBe(16);
    expect(f.keptBasis).toBe(6410);
  });

  it('sell to cover: 15 sold at 400, withholding 240, net cash 150, one share kept at 400', () => {
    const f = exerciseFigures({ ...spec, form: 'SELL_TO_COVER', sharesSold: 15, withholding: 240 });
    expect(f.cashOut).toBe(5840);
    expect(f.cashIn).toBe(5990);
    expect(f.netCash).toBe(150);
    expect(f.sharesKept).toBe(1);
    expect(f.keptBasis).toBe(400);
  });

  it('same-day sale: every share sold, nothing kept', () => {
    const f = exerciseFigures({ ...spec, form: 'SAME_DAY_SALE' });
    expect(f.cashOut).toBe(5600);
    expect(f.cashIn).toBe(6390);
    expect(f.netCash).toBe(790);
    expect(f.sharesKept).toBe(0);
    expect(f.keptBasis).toBeNull();
  });

  it('an ISO takes the strike: no basis adjustment', () => {
    const f = exerciseFigures({ ...spec, form: 'HOLD', taxKind: 'ISO' });
    expect(f.spread).toBe(800);
    expect(f.basisAdjustment).toBe(0);
    expect(f.keptBasis).toBe(5610);
  });

  it('a grant with no stated tax kind is read as NSO', () => {
    expect(exerciseFigures({ ...spec, form: 'HOLD', taxKind: null }).basisAdjustment).toBe(800);
  });
});

describe('defaultSharesSold', () => {
  it('spec 10: 16 at 350, fee 10, withholding 240, price 400 sells 15', () => {
    expect(
      defaultSharesSold({ strike: 350, quantity: 16, commission: 10, withholding: 240, salePrice: 400 }),
    ).toBe(15);
  });

  it('rounds up only when a part of a share is needed', () => {
    expect(
      defaultSharesSold({ strike: 100, quantity: 10, commission: 0, withholding: 0, salePrice: 50 }),
    ).toBe(20);
    expect(
      defaultSharesSold({ strike: 100, quantity: 10, commission: 0.01, withholding: 0, salePrice: 50 }),
    ).toBe(21);
  });

  it('is unknown without a positive sale price', () => {
    const input = { strike: 350, quantity: 16, commission: 10, withholding: 240 };
    expect(defaultSharesSold({ ...input, salePrice: undefined })).toBeNull();
    expect(defaultSharesSold({ ...input, salePrice: 0 })).toBeNull();
  });
});

describe('buildExercisePayload', () => {
  const common = {
    accountId: 'a1',
    transactionDate: '2027-01-15',
    quantity: 16,
    marketPrice: 400,
    settlementAccountId: 'a1',
    fundingAccountId: '',
    commission: undefined,
    salePrice: undefined,
    sharesSold: undefined,
    withholdingAmount: undefined,
    withholdingCategoryId: '',
  };

  it('sends only what a hold needs', () => {
    expect(buildExercisePayload({ ...common, form: 'HOLD', commission: 10, salePrice: 400, sharesSold: 3 })).toEqual({
      accountId: 'a1',
      transactionDate: '2027-01-15',
      quantity: 16,
      form: 'HOLD',
      marketPrice: 400,
      commission: 10,
    });
  });

  it('sends a different settlement and cash account', () => {
    const payload = buildExercisePayload({
      ...common,
      form: 'HOLD',
      settlementAccountId: 'a2',
      fundingAccountId: 'c1',
    });
    expect(payload.settlementAccountId).toBe('a2');
    expect(payload.fundingAccountId).toBe('c1');
  });

  it('a same-day sale carries the sale price and no cover fields', () => {
    expect(
      buildExercisePayload({ ...common, form: 'SAME_DAY_SALE', salePrice: 405, sharesSold: 4, withholdingAmount: 5 }),
    ).toEqual({
      accountId: 'a1',
      transactionDate: '2027-01-15',
      quantity: 16,
      form: 'SAME_DAY_SALE',
      marketPrice: 400,
      salePrice: 405,
    });
  });

  it('a sell to cover carries shares sold, the withholding and its category', () => {
    expect(
      buildExercisePayload({
        ...common,
        form: 'SELL_TO_COVER',
        commission: 10,
        salePrice: 400,
        sharesSold: 15,
        withholdingAmount: 240,
        withholdingCategoryId: 'cat-1',
      }),
    ).toEqual({
      accountId: 'a1',
      transactionDate: '2027-01-15',
      quantity: 16,
      form: 'SELL_TO_COVER',
      marketPrice: 400,
      commission: 10,
      salePrice: 400,
      sharesSold: 15,
      withholdingAmount: 240,
      withholdingCategoryId: 'cat-1',
    });
  });

  it('leaves out a zero withholding and its category', () => {
    const payload = buildExercisePayload({
      ...common,
      form: 'SELL_TO_COVER',
      salePrice: 400,
      sharesSold: 14,
      withholdingAmount: 0,
      withholdingCategoryId: 'cat-1',
    });
    expect(payload.withholdingAmount).toBeUndefined();
    expect(payload.withholdingCategoryId).toBeUndefined();
  });
});
