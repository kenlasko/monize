import type { AccountFilterState } from '@/components/filters/account-filter-source';
import type { AccountStatusFilter } from '@/lib/account-scope';
import { formatAccountType } from '@/lib/account-utils';
import { createSearchMatcher, normalizeForSearch } from '@/lib/helpers/search-match';
import { parseLocaleNumber, type NumberSeparators } from '@/lib/number-parse';
import type { PeriodFilter } from '@/lib/period-filter';
import { TIME_PERIOD_OPTIONS } from '@/lib/time-periods';
import type { Account } from '@/types/account';
import type { Institution } from '@/types/institution';
import type { FilterSuggestion } from './FilterSearch';

/** A filter the typed text can name, with the change that applies it. */
export interface PatchSuggestion<F> extends FilterSuggestion {
  patch: Partial<F>;
}

/** The most the list offers: enough to choose from, short enough to read. */
export const MAX_FILTER_SUGGESTIONS = 8;

/** One letter names half of everything; two is the start of a word. */
const MIN_LATIN_LENGTH = 2;

/**
 * The candidates `typed` names, best first: the one it names in full ("food"
 * is Food before "Food: Groceries"), then those that start with it, then those
 * with a word that does ("groc" finds "Food: Groceries"), then the rest that
 * contain it. Within each, candidates keep the order they were given in.
 */
export function matchFilterSuggestions<S extends FilterSuggestion>(
  candidates: readonly S[],
  typed: string,
  limit = MAX_FILTER_SUGGESTIONS,
): S[] {
  const query = typed.trim();
  if (query === '' || (query.length < MIN_LATIN_LENGTH && /^[\x20-\x7e]$/.test(query))) return [];
  const matcher = createSearchMatcher(query);
  const inFull = normalizeForSearch(query);
  const ranked: S[][] = [[], [], [], []];
  for (const candidate of candidates) {
    const text = candidate.searchText ?? candidate.label;
    if (!matcher.includes(text)) continue;
    const startsWord = text
      .split(/[\s:/(-]+/)
      .some((word) => word !== '' && normalizeForSearch(word) !== '' && matcher.startsWith(word));
    const rank =
      inFull !== '' && normalizeForSearch(text) === inFull
        ? 0
        : matcher.startsWith(text)
          ? 1
          : startsWord
            ? 2
            : 3;
    ranked[rank].push(candidate);
  }
  return ranked.flat().slice(0, limit);
}

/** The options not chosen yet: a filter already on is not offered again. */
export function notChosen<T extends { value: string }>(
  options: readonly T[],
  chosen: readonly string[],
): T[] {
  const taken = new Set(chosen);
  return options.filter((option) => !taken.has(option.value));
}

/**
 * The named periods as suggestions, less the one already set. `t` reads the
 * `transactions` catalog, where the periods are named.
 */
export function periodSuggestions(
  t: (key: string) => string,
  current: string | undefined,
): PatchSuggestion<Required<PeriodFilter>>[] {
  return TIME_PERIOD_OPTIONS.filter(
    (o) => !['', 'custom', 'all_dates', current].includes(o.value),
  ).map((o) => ({
    id: `date-${o.value}`,
    label: t(o.labelKey),
    kind: t('filter.suggestions.date'),
    patch: { timePeriod: o.value, startDate: '', endDate: '' },
  }));
}

/** What a typed account rule changes; the caller puts `accountStatus` where its page keeps it. */
export type AccountRulePatch = AccountFilterState & { accountStatus: AccountStatusFilter };

/**
 * The rules that name accounts by what they are ("td", "savings", "closed"),
 * less the ones already set. Only what some account has is offered. A rule
 * takes the ticked accounts off: with some ticked it would only shorten the
 * list they are ticked in, and typing it would change nothing on screen.
 */
export function accountRuleSuggestions({
  accounts,
  institutions,
  state,
  accountStatus,
  t,
  tc,
}: {
  accounts: readonly Account[];
  institutions: ReadonlyArray<Pick<Institution, 'id' | 'name'>>;
  state: AccountFilterState;
  accountStatus: AccountStatusFilter;
  /** The `transactions` catalog, where the rules are named. */
  t: (key: string) => string;
  /** The `common` catalog, where the account types are. */
  tc: (key: string) => string;
}): PatchSuggestion<AccountRulePatch>[] {
  const held = new Set(accounts.map((account) => account.institutionId));
  const types = [...new Set(accounts.map((account) => account.accountType))];
  const rule = (name: 'institution' | 'type' | 'tax' | 'status') =>
    t(`filter.accountRules.${name}`);
  const both = <T>(of: (account: Account) => T) => new Set(accounts.map(of)).size > 1;
  return [
    ...institutions
      .filter(({ id }) => held.has(id) && !state.institutionIds.includes(id))
      .map(({ id, name }) => ({
        id: `institution-${id}`,
        label: name,
        kind: rule('institution'),
        patch: { institutionIds: [...state.institutionIds, id], accountIds: [] },
      })),
    ...(types.length > 1 ? types : [])
      .filter((type) => !state.accountTypes.includes(type))
      .map((type) => ({
        id: `account-type-${type}`,
        label: formatAccountType(type, tc),
        kind: rule('type'),
        patch: { accountTypes: [...state.accountTypes, type], accountIds: [] },
      })),
    ...(both((account) => account.isTaxAdvantaged === true) ? (['yes', 'no'] as const) : [])
      .filter((tax) => tax !== state.taxAdvantaged)
      .map((tax) => ({
        id: `tax-${tax}`,
        label: t(`filter.accountRules.${tax === 'yes' ? 'taxAdvantaged' : 'taxable'}`),
        kind: rule('tax'),
        patch: { taxAdvantaged: tax, accountIds: [] },
      })),
    ...(both((account) => account.isClosed) ? (['active', 'closed'] as const) : [])
      .filter((status) => status !== accountStatus)
      .map((status) => ({
        id: `account-status-${status}`,
        label: t(`filter.accountRules.${status}`),
        kind: rule('status'),
        patch: { accountStatus: status, accountIds: [] },
      })),
  ];
}

/** "2026" as that whole year. */
export function yearSuggestion(
  t: (key: string) => string,
  typed: string,
): PatchSuggestion<Required<PeriodFilter>>[] {
  const year = typed.trim();
  if (!/^(19|20)\d{2}$/.test(year)) return [];
  return [
    {
      id: 'date-year',
      label: year,
      kind: t('filter.suggestions.date'),
      patch: { timePeriod: 'custom', startDate: `${year}-01-01`, endDate: `${year}-12-31` },
    },
  ];
}

/** The size of an amount typed as nothing but a number: "100", "1,234.50". */
export function typedAmount(typed: string, separators: NumberSeparators): number | undefined {
  if (!/^\d[\d\s.,'\u2019]*$/.test(typed.trim())) return undefined;
  return parseLocaleNumber(typed.trim(), separators);
}
