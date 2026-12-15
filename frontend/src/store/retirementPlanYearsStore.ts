import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';

/**
 * Which plan years the reader has opened or folded on the Retirement Accounts
 * page. Only a choice they made is kept, so a year with none follows the
 * page's own rule (the current plan year open, every other folded) and the
 * next plan year opens by itself when it begins.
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
  choices: YearChoices;
  setYearOpen: (planId: string, year: number, open: boolean) => void;
  /** Opens or folds every year of `plans`, and drops the choices of any other plan. */
  setAllOpen: (plans: readonly PlanYearList[], open: boolean) => void;
}

/** A stored map read back, keeping only what is a boolean: the rest falls to the page's rule. */
function readStoredChoices(persisted: unknown): YearChoices {
  const stored = (persisted as { choices?: unknown } | null | undefined)?.choices;
  if (!stored || typeof stored !== 'object') return {};
  const choices: YearChoices = {};
  for (const [planId, years] of Object.entries(stored)) {
    if (!years || typeof years !== 'object') continue;
    choices[planId] = Object.fromEntries(
      Object.entries(years).filter((entry): entry is [string, boolean] => typeof entry[1] === 'boolean'),
    );
  }
  return choices;
}

export const useRetirementPlanYearsStore = create<RetirementPlanYearsState>()(
  persist(
    (set) => ({
      choices: {},
      setYearOpen: (planId, year, open) =>
        set((state) => ({
          choices: { ...state.choices, [planId]: { ...state.choices[planId], [year]: open } },
        })),
      setAllOpen: (plans, open) =>
        set({
          choices: Object.fromEntries(
            plans.map(({ planId, years }) => [planId, Object.fromEntries(years.map((year) => [year, open]))]),
          ),
        }),
    }),
    {
      name: RETIREMENT_PLAN_YEARS_STORAGE_KEY,
      storage: createJSONStorage(() => localStorage),
      partialize: (state) => ({ choices: state.choices }),
      merge: (persisted, current) => ({ ...current, choices: readStoredChoices(persisted) }),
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
