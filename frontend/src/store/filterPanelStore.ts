import { create } from 'zustand';

/**
 * Whether the filter panel (`components/filters/FilterPanel.tsx`) is open, and
 * which of its sections is unfolded.
 *
 * A store rather than page state because the shell makes room for the panel
 * and the assistant's launcher moves out of its way. The screen that draws the
 * panel owns its contents, and closes it when it unmounts. Nothing here is
 * saved: a visit always starts with the panel closed.
 */
interface FilterPanelState {
  open: boolean;
  section: string | null;
  /** Open the panel, on one section when a chip names it. */
  openPanel: (section?: string) => void;
  /** Unfold a section, or fold it when it is the one unfolded. */
  toggleSection: (section: string) => void;
  close: () => void;
}

export const useFilterPanelStore = create<FilterPanelState>((set) => ({
  open: false,
  section: null,
  openPanel: (section) =>
    set((state) => ({ open: true, section: section ?? state.section })),
  toggleSection: (section) =>
    set((state) => ({ section: state.section === section ? null : section })),
  close: () => set((state) => (state.open ? { open: false } : state)),
}));
