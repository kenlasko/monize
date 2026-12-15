import type { PlanDeadlineDefaults } from "../../retirement-plans/retirement-plan-window";
import { weekendSuggestion } from "../../retirement-plans/retirement-plan-window";

/**
 * The demo's retirement plan: an RRSP over the demo RRSP pair, whose monthly
 * transfer from the chequing account is the contribution. The deadline is the
 * Canadian one, 1 March of the next year, moved to the Monday where it falls
 * on a weekend. The limits are illustrative, not tax advice; each leaves some
 * room after a year of the demo's contributions.
 */
export interface DemoRetirementPlan {
  name: string;
  currency: string;
  deadline: PlanDeadlineDefaults;
  /** Keys of the demo account map; both halves of the pair. */
  accountKeys: string[];
  limitName: string;
  kindName: string;
  /** The category the kind matches; its demo tax line is the kind's too. */
  categoryPath: string;
  /** The deduction limit by plan year, counted back from the seed's year. */
  limits: { yearsAgo: number; amount: number }[];
}

export const demoRetirementPlan: DemoRetirementPlan = {
  name: "RRSP",
  currency: "CAD",
  deadline: { deadlineMonth: 3, deadlineDay: 1, deadlineYearOffset: 1 },
  accountKeys: ["rrsp", "rrsp_cash"],
  limitName: "RRSP deduction limit",
  kindName: "Contribution",
  categoryPath: "Transfers > RRSP Contributions",
  // Until 1 March the plan year in progress is still the previous one, so
  // both have a figure whatever day the demo is seeded.
  limits: [
    { yearsAgo: 1, amount: 3250 },
    { yearsAgo: 0, amount: 3500 },
  ],
};

export interface DemoRetirementYear {
  taxYear: number;
  /** The year's own deadline; null where the default is a weekday. */
  deadline: string | null;
  amount: number;
}

/** The plan years to store for a demo seeded in `seedYear`. */
export function demoRetirementYears(seedYear: number): DemoRetirementYear[] {
  return demoRetirementPlan.limits.map(({ yearsAgo, amount }) => {
    const taxYear = seedYear - yearsAgo;
    return {
      taxYear,
      deadline: weekendSuggestion(demoRetirementPlan.deadline, taxYear),
      amount,
    };
  });
}
