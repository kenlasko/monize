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

const INSTITUTION_GROUP_PREFIX = 'institution:';

/**
 * The group of accounts with no institution, or with one the reader cannot see
 * (a joint account's institution belongs to its owner). Prefixed so it can
 * never collide with an account-type group key in the collapsed-groups set.
 */
export const NO_INSTITUTION_GROUP_KEY = `${INSTITUTION_GROUP_PREFIX}none`;

/** The group key of an account when grouping by institution. */
export function institutionGroupKey(
  institutionId: string | null | undefined,
  knownInstitutionIds: ReadonlySet<string> | ReadonlyMap<string, unknown>,
): string {
  return institutionId && knownInstitutionIds.has(institutionId)
    ? `${INSTITUTION_GROUP_PREFIX}${institutionId}`
    : NO_INSTITUTION_GROUP_KEY;
}

/** The institution id inside a group key, or `null` for the no-institution group. */
export function institutionIdOfGroupKey(key: string): string | null {
  if (key === NO_INSTITUTION_GROUP_KEY || !key.startsWith(INSTITUTION_GROUP_PREFIX)) return null;
  return key.slice(INSTITUTION_GROUP_PREFIX.length);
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
