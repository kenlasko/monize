import { create } from 'zustand';

/**
 * Whether the filter panel (`components/filters/FilterPanel.tsx`) is open, and
 * which of its sections are unfolded.
 *
 * A store rather than page state because the shell makes room for the panel,
 * the assistant's launcher moves out of its way and the pinned header carries a
 * way to it. The screen that draws the panel owns its contents, and closes it
 * when it unmounts. Nothing here is saved: a visit always starts with the panel
 * closed.
 */
/** Taking filters off through the bar, which then offers Undo. */
export interface FilterRemover {
  /** Take one filter off, named as Undo names it. */
  remove: (patch: object, label: string) => void;
  clear: () => void;
}

interface FilterPanelState {
  open: boolean;
  sections: readonly string[];
  /**
   * The last time a control outside the panel asked for it, and the section it
   * named. A new object each time, so asking again for a panel already open
   * still brings the keyboard to it.
   */
  asked: { section?: string } | null;
  /**
   * How many filters are on in a bar that has scrolled out of view, for the
   * pinned header to say; `null` while the bar can be seen, or there is none.
   */
  away: number | null;
  /** Where the sheet has room for the way out of an empty result; `null` without one. */
  noMatchSlot: HTMLElement | null;
  /** The bar on screen, for a way out drawn elsewhere; `null` without one. */
  remover: FilterRemover | null;
  /** Open the panel, on one section alone when a chip names it. */
  openPanel: (section?: string) => void;
  /** Unfold a section, or fold it. The others stay as they are. */
  toggleSection: (section: string) => void;
  close: () => void;
  setAway: (away: number | null) => void;
  setNoMatchSlot: (slot: HTMLElement | null) => void;
  setRemover: (remover: FilterRemover | null) => void;
}

export const useFilterPanelStore = create<FilterPanelState>((set) => ({
  open: false,
  sections: [],
  asked: null,
  away: null,
  noMatchSlot: null,
  remover: null,
  openPanel: (section) =>
    set((state) => ({
      open: true,
      sections: section === undefined ? state.sections : [section],
      asked: { section },
    })),
  toggleSection: (section) =>
    set(({ sections }) => ({
      sections: sections.includes(section)
        ? sections.filter((other) => other !== section)
        : [...sections, section],
    })),
  close: () => set((state) => (state.open ? { open: false } : state)),
  setAway: (away) => set((state) => (state.away === away ? state : { away })),
  setNoMatchSlot: (noMatchSlot) => set({ noMatchSlot }),
  setRemover: (remover) => set({ remover }),
}));
