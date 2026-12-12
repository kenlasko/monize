import { describe, expect, it } from 'vitest';
import { accountTypeTakesTaxAdvantaged } from './account-tax-advantaged';

describe('accountTypeTakesTaxAdvantaged', () => {
  it.each(['CHEQUING', 'SAVINGS', 'INVESTMENT', 'CASH', 'CRYPTO', 'OTHER'] as const)(
    'offers the setting on %s, which holds money',
    (type) => {
      expect(accountTypeTakesTaxAdvantaged(type)).toBe(true);
    },
  );

  it.each(['CREDIT_CARD', 'LOAN', 'MORTGAGE', 'LINE_OF_CREDIT', 'ASSET'] as const)(
    'does not offer it on %s',
    (type) => {
      expect(accountTypeTakesTaxAdvantaged(type)).toBe(false);
    },
  );

  it('does not offer it before a type is chosen', () => {
    expect(accountTypeTakesTaxAdvantaged(undefined)).toBe(false);
  });
});
