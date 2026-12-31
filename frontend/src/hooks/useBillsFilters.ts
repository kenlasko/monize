import { useCallback, useEffect, useRef, useState } from 'react';
import { EMPTY_BILLS_FILTERS, type BillsFilterState } from '@/lib/bills-filters';
import { BILLS_FILTER_KEYS } from '@/lib/bills-filters-storage';
import { createLogger } from '@/lib/logger';

const logger = createLogger('BillsFilters');

const NAMES = Object.keys(BILLS_FILTER_KEYS) as (keyof BillsFilterState)[];
const KEYS: ReadonlySet<string> = new Set(Object.values(BILLS_FILTER_KEYS));

/** One remembered filter, or none where nothing readable is kept. */
function readOne(name: keyof BillsFilterState): unknown {
  try {
    const stored = window.localStorage.getItem(BILLS_FILTER_KEYS[name]);
    return stored === null ? EMPTY_BILLS_FILTERS[name] : JSON.parse(stored);
  } catch (error) {
    logger.warn(`Could not read the remembered ${name}:`, error);
    return EMPTY_BILLS_FILTERS[name];
  }
}

function read(): BillsFilterState {
  if (typeof window === 'undefined') return EMPTY_BILLS_FILTERS;
  return Object.fromEntries(NAMES.map((name) => [name, readOne(name)])) as unknown as BillsFilterState;
}

function write(filters: BillsFilterState): void {
  // Each on its own: one that storage has no room for must not keep the rest out.
  NAMES.forEach((name) => {
    try {
      window.localStorage.setItem(BILLS_FILTER_KEYS[name], JSON.stringify(filters[name]));
    } catch (error) {
      logger.warn(`Could not remember the ${name}:`, error);
    }
  });
}

/** The Bills & Deposits filters as one value, remembered in this browser. */
export function useBillsFilters(): [BillsFilterState, (next: BillsFilterState) => void] {
  const [filters, setFilters] = useState(read);

  // A page only ever writes these keys. Another tab that takes them away signed
  // somebody in or out, switched to another person's finances or wiped the data:
  // what this tab holds is out of date, and its next change would write it all
  // back. A sign-in then writes the new user's own, so those are followed too,
  // until this tab sets a filter itself. `key` is null when all is cleared.
  const following = useRef(false);
  useEffect(() => {
    const follow = ({ key, newValue }: StorageEvent) => {
      if (key !== null && !KEYS.has(key)) return;
      if (key === null || newValue === null) following.current = true;
      if (following.current) setFilters(read());
    };
    window.addEventListener('storage', follow);
    return () => window.removeEventListener('storage', follow);
  }, []);

  const change = useCallback((next: BillsFilterState) => {
    following.current = false;
    write(next);
    setFilters(next);
  }, []);
  return [filters, change];
}
