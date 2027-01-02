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
  /** How many accounts a value leaves with the other criteria on; `''` is every value. */
  countOf: (value: string) => number;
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
    const held = accounts
      .filter((account) => accountMatchesFacets(account, facets, name))
      .map(valueOf);
    const values = held.filter((value): value is string => Boolean(value));
    return [
      {
        name,
        values: [...new Set([...values, ...inUse])],
        inUse,
        countOf: (value) => (value === '' ? held.length : held.filter((one) => one === value).length),
      },
    ];
  });
}

/** The criteria with one institution or type turned on or off; an account can have any of several. */
export function withCriterion(
  facets: AccountFacets,
  name: 'institutionIds' | 'accountTypes',
  value: string,
): AccountFacets {
  const inUse = facets[name];
  return {
    ...facets,
    [name]: inUse.includes(value) ? inUse.filter((other) => other !== value) : [...inUse, value],
  };
}
