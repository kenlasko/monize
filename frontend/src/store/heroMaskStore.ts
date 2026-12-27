import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";

/**
 * Whether the dashboard hero's amounts (the headline, the figures around it, the
 * change, the chart's values and the Pebble next-up card's) are hidden, and
 * whether they start hidden on every visit. The widgets below keep theirs.
 *
 * Browser-local rather than a `user_preferences` column or a key in the hero's
 * settings slice: masking is about who can see the screen in front of the
 * reader, so a phone read on a bus can keep it hidden while the desktop at home
 * shows it (issue #3195).
 *
 * `hidden` is the eye beside the headline: one flag for both sets, so hiding net
 * worth hides the portfolio value too, and it outlasts a reload or a logout
 * (issue #3198). `maskHeadline` is the Hero settings default: on, every visit to
 * the dashboard starts hidden (`startVisit`), so a figure shown and forgotten is
 * not left on screen next time.
 */
export const HERO_MASK_STORAGE_KEY = "monize-hero-mask";

interface HeroMaskState {
  /** Start every dashboard visit hidden. */
  maskHeadline: boolean;
  /** The hero's amounts are masked now. */
  hidden: boolean;
  setMaskHeadline: (maskHeadline: boolean) => void;
  setHidden: (hidden: boolean) => void;
  /** A dashboard visit begins: hide the figures if the default says so. */
  startVisit: () => void;
}

export const useHeroMaskStore = create<HeroMaskState>()(
  persist(
    (set, get) => ({
      maskHeadline: false,
      hidden: false,
      // A `set` is a synchronous write to localStorage, so an unchanged flag
      // is not one. Turning the default on hides the figures straight away, as
      // the next visit would.
      setMaskHeadline: (maskHeadline) => {
        if (get().maskHeadline === maskHeadline) return;
        set(maskHeadline ? { maskHeadline, hidden: true } : { maskHeadline });
      },
      setHidden: (hidden) => {
        if (get().hidden !== hidden) set({ hidden });
      },
      startVisit: () => {
        if (get().maskHeadline) get().setHidden(true);
      },
    }),
    {
      name: HERO_MASK_STORAGE_KEY,
      storage: createJSONStorage(() => localStorage),
      // The actions are rebuilt on load; only the flags are stored.
      partialize: (state) => ({
        maskHeadline: state.maskHeadline,
        hidden: state.hidden,
      }),
      // A hand-edited or truncated entry reads as shown, the default. An entry
      // from before `hidden` existed starts hidden when its default was on.
      merge: (persisted, current) => {
        const stored = persisted as
          | { maskHeadline?: unknown; hidden?: unknown }
          | undefined;
        const maskHeadline = stored?.maskHeadline === true;
        const hidden =
          typeof stored?.hidden === "boolean" ? stored.hidden : maskHeadline;
        return { ...current, maskHeadline, hidden };
      },
    },
  ),
);
