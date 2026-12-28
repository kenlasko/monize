import { createSearchMatcher, normalizeForSearch } from '@/lib/helpers/search-match';
import type { FilterSuggestion } from '@/components/filters/FilterSearch';
import type { TransactionFilterState } from '@/lib/transaction-filters';

/** A filter the typed text can name, with the change that applies it. */
export interface TransactionFilterSuggestion extends FilterSuggestion {
  patch: Partial<TransactionFilterState>;
}

/** The most the list offers: enough to choose from, short enough to read. */
export const MAX_FILTER_SUGGESTIONS = 8;

/** One letter names half of everything; two is the start of a word. */
const MIN_LATIN_LENGTH = 2;

/**
 * The candidates `text` names, best first: those that start with it, then
 * those with a word that does ("groc" finds "Food: Groceries"), then the rest
 * that contain it. Within each, candidates keep the order they were given in.
 */
export function matchFilterSuggestions(
  candidates: readonly TransactionFilterSuggestion[],
  text: string,
  limit = MAX_FILTER_SUGGESTIONS,
): TransactionFilterSuggestion[] {
  const query = text.trim();
  if (query === '' || (query.length < MIN_LATIN_LENGTH && /^[\x20-\x7e]$/.test(query))) return [];
  const matcher = createSearchMatcher(query);
  const ranked: TransactionFilterSuggestion[][] = [[], [], []];
  for (const candidate of candidates) {
    if (!matcher.includes(candidate.label)) continue;
    const startsWord = candidate.label
      .split(/[\s:/(-]+/)
      .some((word) => word !== '' && normalizeForSearch(word) !== '' && matcher.startsWith(word));
    ranked[matcher.startsWith(candidate.label) ? 0 : startsWord ? 1 : 2].push(candidate);
  }
  return ranked.flat().slice(0, limit);
}
