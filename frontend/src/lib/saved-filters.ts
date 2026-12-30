import apiClient from './api';
import { dedupe, invalidateCache } from './apiCache';

/**
 * The places that keep saved filters, each with its own list. `accounts` are the
 * saved account filters every account picker offers (`lib/account-choice.ts`).
 */
export type SavedFilterSurface =
  | 'transactions'
  | 'bills'
  | 'investmentCash'
  | 'investmentTrades'
  | 'accounts';

/**
 * A set of filters as it is stored: the names a link would use, a list as a
 * list. The server keeps it as it is; the page it belongs to reads it back.
 */
export type SavedFilterValues = Readonly<Record<string, string | readonly string[]>>;

export interface SavedFilter {
  id: string;
  surface: SavedFilterSurface;
  name: string;
  filters: SavedFilterValues;
  createdAt: string;
  updatedAt: string;
}

/** The longest name the server takes. */
export const SAVED_FILTER_NAME_MAX = 100;

const CACHE_TTL = 300_000;

/**
 * A write, after which the list is read again. A refused one too: "not found"
 * or "name taken" is how this device learns that another changed the list.
 */
async function write<T>(request: Promise<{ data: T }>): Promise<T> {
  try {
    return (await request).data;
  } finally {
    invalidateCache('saved-filters:');
  }
}

export const savedFiltersApi = {
  getAll: (surface: SavedFilterSurface): Promise<SavedFilter[]> =>
    dedupe(
      `saved-filters:${surface}`,
      async () => (await apiClient.get<SavedFilter[]>('/saved-filters', { params: { surface } })).data,
      CACHE_TTL,
    ),

  create: (data: Pick<SavedFilter, 'surface' | 'name' | 'filters'>): Promise<SavedFilter> =>
    write(apiClient.post<SavedFilter>('/saved-filters', data)),

  update: (id: string, data: Partial<Pick<SavedFilter, 'name' | 'filters'>>): Promise<SavedFilter> =>
    write(apiClient.patch<SavedFilter>(`/saved-filters/${id}`, data)),

  delete: (id: string): Promise<void> => write(apiClient.delete<void>(`/saved-filters/${id}`)),
};

/** The values that say something: an empty text or list is no filter. */
export function filterValues(
  values: Record<string, string | readonly string[] | undefined>,
): SavedFilterValues {
  return Object.fromEntries(
    Object.entries(values).filter(
      (entry): entry is [string, string | readonly string[]] =>
        entry[1] !== undefined && entry[1].length > 0,
    ),
  );
}

export const hasFilterValues = (values: SavedFilterValues): boolean =>
  Object.keys(values).length > 0;

/**
 * Whether a set of filters still names a record it named before a change. A
 * saved filter's records are protected from the clean-up of deleted ones; once
 * the reader has taken all of them out, what is left is the reader's own.
 */
export function sharesRecord<F>(before: F, after: F, lists: readonly (keyof F)[]): boolean {
  return lists.some((name) => {
    const kept = after[name] as readonly string[] | undefined;
    return (before[name] as readonly string[] | undefined)?.some((id) => kept?.includes(id)) ?? false;
  });
}

/** One text value; '' when the filter does not carry it. */
export function savedText(values: SavedFilterValues, name: string): string {
  const value = Object.hasOwn(values, name) ? values[name] : '';
  return typeof value === 'string' ? value : value.join(',');
}

/** One list; empty when the filter does not carry it. */
export function savedList(values: SavedFilterValues, name: string): string[] {
  const value = Object.hasOwn(values, name) ? values[name] : [];
  return typeof value === 'string' ? value.split(',').filter(Boolean) : [...value];
}

/** A saved filter read the way a link is, so one parser reads both. */
export function savedParams(values: SavedFilterValues): Pick<URLSearchParams, 'get' | 'has'> {
  return {
    has: (name) => Object.hasOwn(values, name),
    get: (name) => (Object.hasOwn(values, name) ? savedText(values, name) : null),
  };
}

/** Whether two saved forms are the same filters; the order of a list says nothing. */
export function sameFilterValues(a: SavedFilterValues, b: SavedFilterValues): boolean {
  const names = Object.keys(a);
  return (
    names.length === Object.keys(b).length &&
    names.every(
      (name) =>
        Object.hasOwn(b, name) &&
        (typeof a[name] === 'string' && typeof b[name] === 'string'
          ? a[name] === b[name]
          : savedList(a, name).sort().join() === savedList(b, name).sort().join()),
    )
  );
}
