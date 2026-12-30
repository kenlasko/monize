import { createSearchMatcher, normalizeForSearch } from '@/lib/helpers/search-match';
import type { PeriodFilter } from '@/lib/period-filter';
import { TIME_PERIOD_OPTIONS } from '@/lib/time-periods';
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
 * The candidates `typed` names, best first: those that start with it, then
 * those with a word that does ("groc" finds "Food: Groceries"), then the rest
 * that contain it. Within each, candidates keep the order they were given in.
 */
export function matchFilterSuggestions<S extends FilterSuggestion>(
  candidates: readonly S[],
  typed: string,
  limit = MAX_FILTER_SUGGESTIONS,
): S[] {
  const query = typed.trim();
  if (query === '' || (query.length < MIN_LATIN_LENGTH && /^[\x20-\x7e]$/.test(query))) return [];
  const matcher = createSearchMatcher(query);
  const ranked: S[][] = [[], [], []];
  for (const candidate of candidates) {
    const text = candidate.searchText ?? candidate.label;
    if (!matcher.includes(text)) continue;
    const startsWord = text
      .split(/[\s:/(-]+/)
      .some((word) => word !== '' && normalizeForSearch(word) !== '' && matcher.startsWith(word));
    ranked[matcher.startsWith(text) ? 0 : startsWord ? 1 : 2].push(candidate);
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
