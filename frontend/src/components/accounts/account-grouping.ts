import type { Account } from '@/types/account';
import type { Institution } from '@/types/institution';
import { INSTITUTION_NONE, institutionKeyFor } from '@/components/reports/account-balances/grouping';

/**
 * How the Accounts list groups its rows: by account type (the default) or by
 * the institution each account is held at. The choice is a view setting, not a
 * filter: it changes the headers the rows sit under, never which rows show.
 */
export type AccountGroupBy = 'type' | 'institution';

export const ACCOUNT_GROUP_BY_VALUES: readonly AccountGroupBy[] = ['type', 'institution'];

export const DEFAULT_ACCOUNT_GROUP_BY: AccountGroupBy = 'type';

/** A stored value that is not one of the choices reads as the default. */
export function normalizeAccountGroupBy(value: unknown): AccountGroupBy {
  return ACCOUNT_GROUP_BY_VALUES.includes(value as AccountGroupBy)
    ? (value as AccountGroupBy)
    : DEFAULT_ACCOUNT_GROUP_BY;
}

/**
 * Prefixed so an institution group can never collide with an account-type
 * group key in the collapsed-groups set they share.
 */
const INSTITUTION_GROUP_PREFIX = 'institution:';

/** The group of accounts filed under no institution at all. */
export const NO_INSTITUTION_GROUP_KEY = `${INSTITUTION_GROUP_PREFIX}${INSTITUTION_NONE}`;

/**
 * The group key of an account when grouping by institution: the same buckets
 * the Account Balances report uses (`institutionKeyFor`), so an account whose
 * institution the reader cannot look up (a joint account's owner's, or a
 * failed institutions fetch) keeps its own group instead of being filed as
 * having none.
 */
export function institutionGroupKey(account: Account): string {
  return `${INSTITUTION_GROUP_PREFIX}${institutionKeyFor(account)}`;
}

/**
 * The header name of an account's institution group: the institution's name,
 * else the account's own legacy institution text, else `unnamed`. "No
 * institution" is only for an account filed under none.
 */
export function institutionGroupLabel(
  account: Account,
  institutionsById: ReadonlyMap<string, Institution>,
  fallbacks: { none: string; unnamed: string },
): string {
  const key = institutionKeyFor(account);
  if (key === INSTITUTION_NONE) return fallbacks.none;
  const named = account.institutionId ? institutionsById.get(account.institutionId)?.name : undefined;
  return named ?? account.institution ?? fallbacks.unnamed;
}

/**
 * Institution groups in name order, compared in the reader's locale, with the
 * no-institution group last.
 */
export function orderInstitutionGroupKeys(
  keys: Iterable<string>,
  labelOf: (key: string) => string,
  locale?: string,
): string[] {
  const all = [...keys];
  const named = all.filter((k) => k !== NO_INSTITUTION_GROUP_KEY);
  const hasNone = all.includes(NO_INSTITUTION_GROUP_KEY);
  const collator = new Intl.Collator(locale, { sensitivity: 'base', numeric: true });
  const sorted = named.sort((a, b) => collator.compare(labelOf(a), labelOf(b)) || a.localeCompare(b));
  return hasNone ? [...sorted, NO_INSTITUTION_GROUP_KEY] : sorted;
}

/**
 * The folded groups worth remembering: every account-type key, and only the
 * institution keys some account can still form. An empty account list proves
 * nothing (it may not have loaded), so it prunes nothing.
 */
export function pruneCollapsedInstitutionGroups(
  collapsed: readonly string[],
  liveInstitutionKeys: ReadonlySet<string>,
): string[] {
  if (liveInstitutionKeys.size === 0) return [...collapsed];
  return collapsed.filter(
    (key) => !key.startsWith(INSTITUTION_GROUP_PREFIX) || liveInstitutionKeys.has(key),
  );
}
