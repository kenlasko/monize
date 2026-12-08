import type { Account, AccountType } from '@/types/account';
import type { LogicalAccount } from '@/lib/logical-accounts';
import {
  INSTITUTION_NONE,
  institutionKeyFor,
} from '@/components/reports/account-balances/grouping';

/**
 * How the Accounts list files its rows into collapsible groups. Kept out of
 * the component so each rule is testable on its own.
 */

/** What the Accounts list groups its rows by. */
export type AccountListGroupBy = 'type' | 'institution';

/** In the order the switch shows them: the default first. */
export const ACCOUNT_LIST_GROUP_BY_OPTIONS: readonly AccountListGroupBy[] = [
  'institution',
  'type',
] as const;

export const DEFAULT_ACCOUNT_LIST_GROUP_BY: AccountListGroupBy = 'institution';

/** A stored choice, or the default when storage holds anything else. */
export function parseAccountListGroupBy(value: unknown): AccountListGroupBy {
  return ACCOUNT_LIST_GROUP_BY_OPTIONS.includes(value as AccountListGroupBy)
    ? (value as AccountListGroupBy)
    : DEFAULT_ACCOUNT_LIST_GROUP_BY;
}

export type AccountGroupType = AccountType | 'SHARED_SETTLEMENT';

/** The type group an account is filed under: settlement accounts get their own. */
export const accountGroup = (account: Account): AccountGroupType =>
  account.managedPurpose === 'SHARED_SETTLEMENT'
    ? 'SHARED_SETTLEMENT'
    : account.accountType;

/** Display order for account-type groups: assets first, then liabilities. */
export const ACCOUNT_TYPE_ORDER: AccountGroupType[] = [
  'CHEQUING',
  'SAVINGS',
  'CASH',
  'CRYPTO',
  'INVESTMENT',
  'ASSET',
  'CREDIT_CARD',
  'LINE_OF_CREDIT',
  'LOAN',
  'MORTGAGE',
  'OTHER',
  'SHARED_SETTLEMENT',
];

/**
 * Prefix on an institution group's key. A type key and an institution key
 * share one collapsed-groups set, so the prefix keeps an institution that
 * happens to be named "LOAN" from folding the Loan type group with it.
 */
const INSTITUTION_GROUP_PREFIX = 'institution:';

/** The institution key (as `institutionKeyFor` gives it) behind a group key. */
export function institutionKeyOfGroup(groupKey: string): string | null {
  return groupKey.startsWith(INSTITUTION_GROUP_PREFIX)
    ? groupKey.slice(INSTITUTION_GROUP_PREFIX.length)
    : null;
}

/**
 * The group an entity belongs to. A linked investment pair is one entity, so
 * the key comes from its primary (brokerage) row.
 */
export function accountListGroupKey(
  logical: LogicalAccount,
  groupBy: AccountListGroupBy,
): string {
  return groupBy === 'institution'
    ? `${INSTITUTION_GROUP_PREFIX}${institutionKeyFor(logical.primary)}`
    : accountGroup(logical.primary);
}

/**
 * Split the (already filtered and sorted) entities into groups, in render
 * order. Type groups follow `ACCOUNT_TYPE_ORDER` with any unknown type last;
 * institution groups are alphabetical by the name the header shows, with the
 * accounts filed under no institution last. Order within a group is kept.
 */
export function groupAccountList(
  entries: readonly LogicalAccount[],
  groupBy: AccountListGroupBy,
  labelOf: (groupKey: string) => string,
): { key: string; accounts: LogicalAccount[] }[] {
  const groups = new Map<string, LogicalAccount[]>();
  for (const logical of entries) {
    const key = accountListGroupKey(logical, groupBy);
    groups.set(key, [...(groups.get(key) ?? []), logical]);
  }

  const keys = [...groups.keys()];
  if (groupBy === 'institution') {
    const none = `${INSTITUTION_GROUP_PREFIX}${INSTITUTION_NONE}`;
    keys.sort((a, b) => {
      if (a === none) return b === none ? 0 : 1;
      if (b === none) return -1;
      return labelOf(a).localeCompare(labelOf(b));
    });
  } else {
    const rank = (key: string) => {
      const index = ACCOUNT_TYPE_ORDER.indexOf(key as AccountGroupType);
      return index === -1 ? ACCOUNT_TYPE_ORDER.length : index;
    };
    keys.sort((a, b) => rank(a) - rank(b));
  }

  return keys.map((key) => ({ key, accounts: groups.get(key)! }));
}

export { INSTITUTION_NONE, institutionKeyFor };
