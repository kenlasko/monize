import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';

/**
 * Which plans show every plan year on the Retirement Accounts page, and which
 * years the reader has opened or folded. Only a choice they made is kept: a
 * plan with none shows its current plan year alone, and a year with none
 * follows the page's own rule (the current plan year open, every other
 * folded), so the next plan year takes over by itself when it begins.
 *
 * Browser-local, as a folded Settings section is: a fact about the screen. It
 * holds plan ids, years and booleans, never a name or a figure.
 */
export const RETIREMENT_PLAN_YEARS_STORAGE_KEY = 'monize-retirement-plan-years';

/** Plan id -> tax year -> open. */
type YearChoices = Record<string, Record<string, boolean>>;

/** The years one plan shows. */
export interface PlanYearList {
  planId: string;
  years: readonly number[];
}

interface RetirementPlanYearsState {
  /** Plan id -> whether the years other than the current one are shown. */
  othersShown: Record<string, boolean>;
  choices: YearChoices;
  setOthersShown: (planId: string, shown: boolean) => void;
  setYearOpen: (planId: string, year: number, open: boolean) => void;
  /**
   * Opens or folds every year of `plans`, and drops the choices of any other
   * plan. Opening shows the other years too; folding leaves them as they are.
   */
  setAllOpen: (plans: readonly PlanYearList[], open: boolean) => void;
}

/** A stored record, or an empty one when it is anything else. */
function storedEntries(value: unknown): [string, unknown][] {
  return value && typeof value === 'object' ? Object.entries(value) : [];
}

function booleansOf(value: unknown): Record<string, boolean> {
  return Object.fromEntries(
    storedEntries(value).filter((entry): entry is [string, boolean] => typeof entry[1] === 'boolean'),
  );
}

/** The stored state read back, keeping only what is a boolean: the rest falls to the page's rule. */
function readStored(persisted: unknown): Pick<RetirementPlanYearsState, 'choices' | 'othersShown'> {
  const stored = (persisted ?? {}) as { choices?: unknown; othersShown?: unknown };
  return {
    choices: Object.fromEntries(storedEntries(stored.choices).map(([planId, years]) => [planId, booleansOf(years)])),
    othersShown: booleansOf(stored.othersShown),
  };
}

export const useRetirementPlanYearsStore = create<RetirementPlanYearsState>()(
  persist(
    (set) => ({
      othersShown: {},
      choices: {},
      setOthersShown: (planId, shown) =>
        set((state) => ({ othersShown: { ...state.othersShown, [planId]: shown } })),
      setYearOpen: (planId, year, open) =>
        set((state) => ({
          choices: { ...state.choices, [planId]: { ...state.choices[planId], [year]: open } },
        })),
      setAllOpen: (plans, open) =>
        set((state) => ({
          choices: Object.fromEntries(
            plans.map(({ planId, years }) => [planId, Object.fromEntries(years.map((year) => [year, open]))]),
          ),
          othersShown: Object.fromEntries(
            plans.map(({ planId }) => [planId, open || state.othersShown[planId] === true]),
          ),
        })),
    }),
    {
      name: RETIREMENT_PLAN_YEARS_STORAGE_KEY,
      storage: createJSONStorage(() => localStorage),
      partialize: ({ choices, othersShown }) => ({ choices, othersShown }),
      merge: (persisted, current) => ({ ...current, ...readStored(persisted) }),
    },
  ),
);

/** Whether a plan year is open: the reader's choice, else only the current plan year is. */
export function isPlanYearOpen(
  choices: YearChoices,
  planId: string,
  year: number,
  currentYear: number,
): boolean {
  return choices[planId]?.[year] ?? year === currentYear;
}
