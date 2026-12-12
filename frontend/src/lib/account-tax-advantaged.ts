import type { AccountType } from '@/types/account';

/**
 * The account types the "Tax-advantaged" setting is offered on: the ones that
 * hold money. A credit card, loan, mortgage or line of credit is money owed,
 * and an asset is a valuation, so none of them is where a contribution lands.
 * The Tax Summary counts a deductible or credit transfer only into a
 * tax-advantaged account (`docs/specs/category-tax-groups.md` CT-7).
 */
const TAX_ADVANTAGED_TYPES: ReadonlySet<AccountType> = new Set<AccountType>([
  'CHEQUING',
  'SAVINGS',
  'INVESTMENT',
  'CASH',
  'CRYPTO',
  'OTHER',
]);

export function accountTypeTakesTaxAdvantaged(
  type: AccountType | undefined,
): boolean {
  return type !== undefined && TAX_ADVANTAGED_TYPES.has(type);
}
