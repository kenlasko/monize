import { create } from 'zustand';
import { savedFiltersApi, type SavedFilter } from '@/lib/saved-filters';

/**
 * The person's saved account filters, held once for every account picker and
 * every report or widget that follows one: a filter changed in one of them is
 * then changed in all of them at the same time. Never persisted, and emptied at
 * sign-out.
 */
interface AccountFiltersState {
  /** By name; `null` until they have been read. */
  saved: readonly SavedFilter[] | null;
  /** `saved` is the whole list, and not only what was saved here since. */
  whole: boolean;
  /** The last read failed and there is no earlier whole list to show. */
  failed: boolean;
  /** Counts what changed here, so an answer asked for before it is not adopted. */
  changes: number;
  load: () => Promise<void>;
  /** A filter saved or replaced. */
  put: (row: SavedFilter) => void;
  remove: (id: string) => void;
  clear: () => void;
}

const byName = (rows: readonly SavedFilter[]) =>
  [...rows].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));

export const useAccountFiltersStore = create<AccountFiltersState>((set, get) => ({
  saved: null,
  whole: false,
  failed: false,
  changes: 0,
  load: async () => {
    const asked = get().changes;
    try {
      const rows = await savedFiltersApi.getAll('accounts');
      const { changes, saved } = get();
      if (changes === asked) {
        // The same cached list again: nothing to redraw.
        if (saved !== rows || !get().whole) set({ saved: rows, whole: true, failed: false });
      } else if (saved !== null) {
        await get().load();
      }
    } catch {
      if (get().changes === asked && !get().whole) set({ failed: true });
    }
  },
  put: (row) => {
    set(({ saved, changes }) => ({
      saved: byName([...(saved ?? []).filter((other) => other.id !== row.id), row]),
      changes: changes + 1,
    }));
    // The others have never been read, so this one is not the whole list.
    if (!get().whole) void get().load();
  },
  remove: (id) =>
    set(({ saved, changes }) => ({
      saved: saved && saved.filter((row) => row.id !== id),
      changes: changes + 1,
    })),
  clear: () => set(({ changes }) => ({ saved: null, whole: false, failed: false, changes: changes + 1 })),
}));
