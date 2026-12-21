import { create } from 'zustand';
import { createLogger } from '@/lib/logger';
import { toursApi } from '@/lib/tours-api';
import { backTargetIndex } from '@/lib/tours/navigation';
import type {
  TourDefinition,
  TourProgressMap,
  TourStatus,
  TourStep,
} from '@/lib/tours/types';

const logger = createLogger('Tours');

/**
 * Per-step lifecycle phase:
 *  - navigating     the engine is (or may be) routing to the step's screen
 *  - waiting-anchor the route is settled; waiting for the anchor to mount
 *  - active         the anchor is found (or the step is centered); tooltip shown
 *  - missing        the anchor never appeared; the step is being skipped
 */
export type TourPhase = 'navigating' | 'waiting-anchor' | 'active' | 'missing';

interface ActiveTour {
  tour: TourDefinition;
  /** Steps after start-time filtering (skipOnMobile). */
  steps: readonly TourStep[];
  stepIndex: number;
  phase: TourPhase;
  /** Count of steps skipped because their anchor never appeared. */
  skippedCount: number;
  /** Terminal generic card shown when any step was skipped, so the tour never
   *  vanishes without explanation. */
  showSkippedOutro: boolean;
  /** Pathname the engine last pushed to; a matching change is expected, not a
   *  user-initiated dismissal. */
  expectedRoute: string | null;
  /**
   * Set while skipping through steps (the user pressed "Skip this step", or a
   * step's anchor timed out). The next step's anchor gets a much shorter grace
   * period, so a run of unreachable steps -- skipping "choose a currency"
   * leaves the following conversion step with nothing to point at -- does not
   * leave the screen blank for the full timeout each time. Cleared as soon as
   * a step goes active.
   */
  fastForward: boolean;
}

interface TourState {
  active: ActiveTour | null;
  progress: TourProgressMap;
  progressLoaded: boolean;

  setProgress: (progress: TourProgressMap) => void;
  markProgress: (tourId: string, status: TourStatus) => void;
  clearProgress: () => void;

  startTour: (tour: TourDefinition) => void;
  next: () => void;
  /**
   * Step back. `pathname` is where the user is now: a step pinned to a dynamic
   * route can only be replayed while they are still on it, and the store has no
   * router of its own. Omitted, it falls back to the browser's own location.
   */
  back: (pathname?: string) => void;
  /** Graceful skip: the current step's anchor never appeared. */
  skip: () => void;
  /**
   * Deliberate omission: the step's `requires` is not met for this user. Unlike
   * `skip` this is not degradation, so it does not count toward the
   * "some steps were skipped" outro.
   */
  omit: () => void;
  /** Advance the "Done" affordance: may show the skipped outro before completing. */
  finish: () => void;
  endTour: (reason: TourStatus) => void;
  setPhase: (phase: TourPhase) => void;
  setExpectedRoute: (route: string | null) => void;
}

/** True on viewports narrower than the `sm` breakpoint (640px). */
function isMobileViewport(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return !window.matchMedia('(min-width: 640px)').matches;
}

/** Steps that survive start-time mobile filtering. */
function filterSteps(
  steps: readonly TourStep[],
  mobile: boolean,
): readonly TourStep[] {
  if (!mobile) return steps;
  return steps.filter((step) => !step.skipOnMobile);
}

export const useTourStore = create<TourState>((set, get) => ({
  active: null,
  progress: {},
  progressLoaded: false,

  setProgress: (progress) => set({ progress, progressLoaded: true }),

  markProgress: (tourId, status) => {
    set((state) => ({
      progress: {
        ...state.progress,
        [tourId]: { status, updatedAt: new Date().toISOString() },
      },
    }));
    // Optimistic + fire-and-forget: a failed save never blocks the UI.
    toursApi.saveProgress(tourId, status).catch(logger.debug);
  },

  clearProgress: () => set({ progress: {} }),

  startTour: (tour) => {
    const steps = filterSteps(tour.steps, isMobileViewport());
    if (steps.length === 0) return;
    set({
      active: {
        tour,
        steps,
        stepIndex: 0,
        phase: 'navigating',
        skippedCount: 0,
        showSkippedOutro: false,
        expectedRoute: null,
        fastForward: false,
      },
    });
  },

  next: () => {
    const { active } = get();
    if (!active || active.showSkippedOutro) return;
    if (active.stepIndex >= active.steps.length - 1) return;
    set({
      active: {
        ...active,
        stepIndex: active.stepIndex + 1,
        phase: 'navigating',
        expectedRoute: null,
        fastForward: false,
      },
    });
  },

  back: (pathname) => {
    const { active } = get();
    if (!active || active.showSkippedOutro) return;
    // Not simply stepIndex - 1: steps that live inside UI the user has since
    // closed -- or on a route the engine cannot navigate back to -- cannot be
    // shown again, and landing on one strands the tour.
    const target = backTargetIndex(active.steps, active.stepIndex, pathname);
    if (target === null) return;
    set({
      active: {
        ...active,
        stepIndex: target,
        phase: 'navigating',
        expectedRoute: null,
        fastForward: false,
      },
    });
  },

  skip: () => {
    const { active } = get();
    if (!active || active.showSkippedOutro) return;
    const skippedCount = active.skippedCount + 1;
    if (active.stepIndex >= active.steps.length - 1) {
      // Skipped the final step: fall through to the outro/complete decision.
      set({ active: { ...active, skippedCount } });
      get().finish();
      return;
    }
    set({
      active: {
        ...active,
        skippedCount,
        stepIndex: active.stepIndex + 1,
        phase: 'navigating',
        expectedRoute: null,
        fastForward: true,
      },
    });
  },

  omit: () => {
    const { active } = get();
    if (!active || active.showSkippedOutro) return;
    // Omitting the last step just ends the tour on the normal terms.
    if (active.stepIndex >= active.steps.length - 1) {
      get().finish();
      return;
    }
    set({
      active: {
        ...active,
        stepIndex: active.stepIndex + 1,
        phase: 'navigating',
        expectedRoute: null,
        // A run of omitted steps should not each wait out an anchor timeout.
        fastForward: true,
      },
    });
  },

  finish: () => {
    const { active } = get();
    if (!active) return;
    if (active.skippedCount > 0 && !active.showSkippedOutro) {
      // Some steps were skipped: show a generic "tour finished" card so the
      // degradation stays visible instead of the tour vanishing.
      set({ active: { ...active, showSkippedOutro: true, phase: 'active' } });
      return;
    }
    get().endTour('completed');
  },

  endTour: (reason) => {
    const { active } = get();
    if (!active) return;
    get().markProgress(active.tour.id, reason);
    set({ active: null });
  },

  setPhase: (phase) => {
    const { active } = get();
    if (!active) return;
    // Landing on a real step ends the fast-forward: the run of unreachable
    // steps is over, so later waits get the normal grace period again.
    const fastForward = phase === 'active' ? false : active.fastForward;
    set({ active: { ...active, phase, fastForward } });
  },

  setExpectedRoute: (route) => {
    const { active } = get();
    if (!active) return;
    set({ active: { ...active, expectedRoute: route } });
  },
}));

/**
 * Whether the running tour asks the transaction form to disable its Split
 * controls, so the walkthrough keeps to one path. False when no tour is running.
 */
export function useDisableTransactionSplit(): boolean {
  return useTourStore((s) => !!s.active?.tour.disableTransactionSplit);
}

/**
 * Whether the step showing right now asks Quick Add to disable its Full Form
 * button (see `TourStep.disableQuickAddFullForm`). False when no tour is
 * running, and on the skipped-steps outro.
 */
export function useDisableQuickAddFullForm(): boolean {
  return useTourStore((s) => {
    const active = s.active;
    if (!active || active.showSkippedOutro) return false;
    return !!active.steps[active.stepIndex]?.disableQuickAddFullForm;
  });
}

/**
 * Whether a running tour wants the tab bar's + on the Transactions page to
 * open Quick Add: the tour as a whole (`TourDefinition.plusOpensQuickAdd`) or
 * the step showing right now (`TourStep.plusOpensQuickAdd`). Null when no tour
 * is running, so the reader's own choice applies.
 */
export function useTourPlusOpensQuickAdd(): boolean | null {
  return useTourStore((s) => {
    const active = s.active;
    if (!active) return null;
    if (active.tour.plusOpensQuickAdd === true) return true;
    return !active.showSkippedOutro && active.steps[active.stepIndex]?.plusOpensQuickAdd === true;
  });
}

/**
 * Whether the step showing right now wants the header's Tools dropdown open,
 * so it can describe the menu's contents instead of a closed button.
 */
export function useTourOpensToolsMenu(): boolean {
  return useTourStore((s) => {
    const active = s.active;
    if (!active || active.showSkippedOutro) return false;
    return !!active.steps[active.stepIndex]?.openToolsMenu;
  });
}

/**
 * Whether the step showing right now wants the header's Action History panel
 * open, so it can point at something inside the panel.
 */
export function useTourOpensActionHistory(): boolean {
  return useTourStore((s) => {
    const active = s.active;
    if (!active || active.showSkippedOutro) return false;
    return !!active.steps[active.stepIndex]?.openActionHistory;
  });
}

/**
 * Whether the step showing right now wants the header's notification panel
 * open, so it can describe the panel's contents instead of a closed bell.
 */
export function useTourOpensNotificationBell(): boolean {
  return useTourStore((s) => {
    const active = s.active;
    if (!active || active.showSkippedOutro) return false;
    return !!active.steps[active.stepIndex]?.openNotificationBell;
  });
}
