import { useCallback, useEffect, useState, type Dispatch, type SetStateAction } from 'react';
import {
  hasFilterValues,
  sameFilterValues,
  savedFiltersApi,
  type SavedFilter,
  type SavedFilterSurface,
  type SavedFilterValues,
} from '@/lib/saved-filters';
import { useAuthStore } from '@/store/authStore';

interface SavedFiltersInput {
  surface: SavedFilterSurface;
  /** The filters on now, as they would be saved. */
  current: SavedFilterValues;
  /** A saved filter in words: "Category: Groceries; Date: Last Month". */
  describe: (filters: SavedFilterValues) => string;
  /** A saved filter as this surface would save it once put on, where the two can differ. */
  held?: (filters: SavedFilterValues) => SavedFilterValues;
  /** Put a saved filter in force in place of whatever is on. */
  onApply: (filters: SavedFilterValues) => void;
  /**
   * Changes when something else replaced the filters (a link, Back). They are
   * then no longer an edit of the saved filter last put in force.
   */
  replacements?: number;
}

export interface SavedFilters extends Omit<SavedFiltersInput, 'held'> {
  /** Whether these saved filters are exactly the ones on. */
  isOn: (filters: SavedFilterValues) => boolean;
  /** The one last put in force, whose name "save" offers to replace. */
  appliedId: string | null;
  onUsed: Dispatch<SetStateAction<string | null>>;
  /**
   * The person's saved filters, read once a filter is on; `null` until then and
   * `failed` where they could not be read. The menu reads its own as it opens.
   */
  rows: readonly SavedFilter[] | 'failed' | null;
  /** The saved filter the filters on now are, or were until one was changed. */
  named: { name: string; changed: boolean } | null;
  /** One just saved outside the menu, known here before the list is read again. */
  onSaved: (row: SavedFilter) => void;
  /** Raised to have the list read again, here and in an open menu. */
  version: number;
  readAgain: () => void;
  /** A change the menu made and already shows. */
  onChanged: () => void;
}

/**
 * A surface's saved filters, for the two places that save one: the menu beside
 * Filters and the foot of the filter panel. Held by the surface, so both agree
 * on which saved filter is being edited and learn of each other's changes, and
 * the closed menu can say which one is on.
 */
export function useSavedFilters({ held, ...input }: SavedFiltersInput): SavedFilters {
  const [appliedId, onUsed] = useState<string | null>(null);
  // Until the filters are cleared, or replaced by something else.
  if (appliedId !== null && !hasFilterValues(input.current)) onUsed(null);
  const [seenReplacements, setSeenReplacements] = useState(input.replacements);
  if (input.replacements !== seenReplacements) {
    setSeenReplacements(input.replacements);
    onUsed(null);
  }
  const [version, setVersion] = useState(0);
  const readAgain = useCallback(() => setVersion((n) => n + 1), []);
  const [changes, setChanges] = useState(0);
  const onChanged = useCallback(() => setChanges((n) => n + 1), []);
  const isOn = (filters: SavedFilterValues) =>
    sameFilterValues(held ? held(filters) : filters, input.current);

  const { surface } = input;
  const active = hasFilterValues(input.current);
  // They stay with their owner: nobody acting for them asks.
  const isActing = useAuthStore((s) => s.actingAsUserId !== null);
  const [needed, setNeeded] = useState(false);
  if (active && !needed) setNeeded(true);
  const [rows, setRows] = useState<readonly SavedFilter[] | 'failed' | null>(null);
  useEffect(() => {
    if (!needed || isActing) return;
    let cancelled = false;
    savedFiltersApi.getAll(surface).then(
      (list) => {
        if (!cancelled) setRows(list);
      },
      () => {
        if (!cancelled) setRows((was) => (Array.isArray(was) ? was : 'failed'));
      },
    );
    return () => {
      cancelled = true;
    };
  }, [needed, isActing, surface, version, changes]);
  // Kept where the list could not be read as well, or the filters just saved
  // would be offered again.
  const onSaved = useCallback(
    (row: SavedFilter) =>
      setRows((was) => [
        ...(Array.isArray(was) ? was.filter((other) => other.id !== row.id) : []),
        row,
      ]),
    [],
  );

  const list = active && Array.isArray(rows) ? (rows as readonly SavedFilter[]) : [];
  const same = list.find((row) => isOn(row.filters));
  const from = same ?? list.find((row) => row.id === appliedId);
  const named = from ? { name: from.name, changed: same === undefined } : null;

  return { ...input, isOn, appliedId, onUsed, rows, named, onSaved, version, readAgain, onChanged };
}
