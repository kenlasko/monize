import { accountMatchesFacets, type AccountFacetName, type AccountFacets } from '@/lib/account-scope';
import type { OfferedAccount } from '@/lib/account-choice';
import type { Account } from '@/types/account';

/** The criteria in the order the picker lists them, and what each reads on an account. */
const CRITERIA: ReadonlyArray<{ name: AccountFacetName; valueOf: (account: Account) => string | null }> = [
  { name: 'institutionIds', valueOf: (account) => account.institutionId },
  { name: 'accountTypes', valueOf: (account) => account.accountType },
  { name: 'taxAdvantaged', valueOf: (account) => (account.isTaxAdvantaged === true ? 'yes' : 'no') },
  { name: 'status', valueOf: (account) => (account.isClosed ? 'closed' : 'active') },
];

export interface AccountCriterion {
  name: AccountFacetName;
  /** The values on offer: ones some account has with the other criteria on, and the ones in use. */
  values: string[];
  inUse: string[];
}

const inUseOf = (facets: AccountFacets, name: AccountFacetName): string[] => {
  const value = facets[name];
  return typeof value === 'string' ? [value].filter(Boolean) : [...value];
};

/**
 * The criteria that can tell the accounts on offer apart. One that every
 * account answers alike is left out, unless it is on and has to be taken off.
 */
export function accountCriteria(
  offered: readonly OfferedAccount[],
  facets: AccountFacets,
): AccountCriterion[] {
  const accounts = offered.map((entry) => entry.logical.primary);
  return CRITERIA.flatMap(({ name, valueOf }) => {
    const inUse = inUseOf(facets, name);
    if (inUse.length === 0 && new Set(accounts.map((a) => valueOf(a) ?? null)).size < 2) return [];
    const values = accounts
      .filter((account) => accountMatchesFacets(account, facets, name))
      .map(valueOf)
      .filter((value): value is string => Boolean(value));
    return [{ name, values: [...new Set([...values, ...inUse])], inUse }];
  });
}

/**
 * The criteria with one value turned on or off. An institution or a type is one
 * of several; an account has one tax treatment and one status, so the value
 * pressed takes the place of the other.
 */
export function withCriterion(
  facets: AccountFacets,
  name: AccountFacetName,
  value: string,
): AccountFacets {
  const inUse = inUseOf(facets, name);
  const on = inUse.includes(value);
  if (typeof facets[name] === 'string') return { ...facets, [name]: on ? '' : value };
  return { ...facets, [name]: on ? inUse.filter((other) => other !== value) : [...inUse, value] };
}
