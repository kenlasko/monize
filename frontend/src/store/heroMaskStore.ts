import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";

/**
 * Whether the dashboard hero's headline figure (net worth, or the portfolio
 * value) opens masked, shown only once tapped.
 *
 * Browser-local rather than a `user_preferences` column or a key in the hero's
 * settings slice: masking is about who can see the screen in front of the
 * reader, so a phone read on a bus can keep it hidden while the desktop at home
 * shows it (issue #3195). Whether the figure is revealed is never stored here or
 * anywhere: the dashboard opens masked on every visit.
 */
export const HERO_MASK_STORAGE_KEY = "monize-hero-mask";

interface HeroMaskState {
  maskHeadline: boolean;
  setMaskHeadline: (maskHeadline: boolean) => void;
}

export const useHeroMaskStore = create<HeroMaskState>()(
  persist(
    (set, get) => ({
      maskHeadline: false,
      // A `set` is a synchronous write to localStorage, so an unchanged flag
      // is not one.
      setMaskHeadline: (maskHeadline) => {
        if (get().maskHeadline !== maskHeadline) set({ maskHeadline });
      },
    }),
    {
      name: HERO_MASK_STORAGE_KEY,
      storage: createJSONStorage(() => localStorage),
      // The action is rebuilt on load; only the flag is stored.
      partialize: (state) => ({ maskHeadline: state.maskHeadline }),
      // A hand-edited or truncated entry reads as unmasked, the default.
      merge: (persisted, current) => {
        const stored = (persisted as { maskHeadline?: unknown } | undefined)
          ?.maskHeadline;
        return { ...current, maskHeadline: stored === true };
      },
    },
  ),
);
