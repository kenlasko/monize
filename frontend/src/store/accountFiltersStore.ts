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
  /** The last read failed and there is no earlier list to show. */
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
  failed: false,
  changes: 0,
  load: async () => {
    const asked = get().changes;
    try {
      const rows = await savedFiltersApi.getAll('accounts');
      const { changes, saved } = get();
      if (changes === asked) {
        // The same cached list again: nothing to redraw.
        if (saved !== rows) set({ saved: rows, failed: false });
      } else if (saved !== null) {
        await get().load();
      }
    } catch {
      if (get().changes === asked && get().saved === null) set({ failed: true });
    }
  },
  put: (row) => {
    const before = get().saved;
    set(({ changes }) => ({
      saved: byName([...(before ?? []).filter((other) => other.id !== row.id), row]),
      failed: false,
      changes: changes + 1,
    }));
    // The others have never been read, so this one is not the whole list.
    if (before === null) void get().load();
  },
  remove: (id) =>
    set(({ saved, changes }) => ({
      saved: saved && saved.filter((row) => row.id !== id),
      changes: changes + 1,
    })),
  clear: () => set(({ changes }) => ({ saved: null, failed: false, changes: changes + 1 })),
}));
