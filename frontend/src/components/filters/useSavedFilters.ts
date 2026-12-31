import { useCallback, useState, type Dispatch, type SetStateAction } from 'react';
import {
  hasFilterValues,
  sameFilterValues,
  type SavedFilterSurface,
  type SavedFilterValues,
} from '@/lib/saved-filters';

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
  /** Raised to have the menu and the panel read the list again. */
  version: number;
  readAgain: () => void;
  /** Raised by a change the menu made and already shows, for the panel to read. */
  changes: number;
  onChanged: () => void;
}

/**
 * A surface's saved filters, for the two places that save one: the menu beside
 * Filters and the foot of the filter panel. Held by the surface, so both agree
 * on which saved filter is being edited and learn of each other's changes.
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
  return { ...input, isOn, appliedId, onUsed, version, readAgain, changes, onChanged };
}
