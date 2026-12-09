/** One line of the demo budget. Exactly one of the three targets is set. */
export interface DemoBudgetLine {
  /** A category line: the category's path (`Parent` or `Parent > Child`). */
  categoryPath?: string;
  /** A transfer line: money moved into this demo account. */
  transferAccountKey?: string;
  /** The float: spending no other line counts (`docs/specs/budget-float-line.md`). */
  isFloat?: boolean;
  /** Per month, in the budget's currency. */
  amount: number;
  isIncome?: boolean;
  categoryGroup?: "NEED" | "WANT" | "SAVING";
  /** A parent line that also counts its subcategories' rows. */
  includeSubcategories?: boolean;
  rolloverType?: "MONTHLY";
  rolloverCap?: number;
  flexGroup?: string;
  notes?: string;
}

export interface DemoBudget {
  name: string;
  description: string;
  strategy: "FIFTY_THIRTY_TWENTY";
  /** Expected monthly income: the gross salary and the average freelance. */
  baseIncome: number;
  lines: DemoBudgetLine[];
}

/**
 * The demo's household budget: a 50/30/20 budget over the demo ledger's own
 * categories, its amounts near the ledger's monthly averages so some lines
 * come in under and some over (the summer trip and the TV purchase overrun
 * theirs), with rollover on the lines a person saves up in, two flex lines,
 * savings transfers and a float. The seed opens it on the ledger's first day
 * and closes each month through the budget period service.
 */
export const demoBudget: DemoBudget = {
  name: "Household Budget",
  description: "Monthly 50/30/20 plan for the household",
  strategy: "FIFTY_THIRTY_TWENTY",
  baseIncome: 6500,
  lines: [
    { categoryPath: "Salary", amount: 6000, isIncome: true },
    { categoryPath: "Freelance", amount: 500, isIncome: true },
    {
      categoryPath: "Payroll Taxes",
      amount: 1490,
      includeSubcategories: true,
      notes: "Deducted at source: CPP and EI stop at their yearly maximums",
    },
    {
      categoryPath: "Housing > Mortgage Interest",
      amount: 1650,
      categoryGroup: "NEED",
    },
    {
      categoryPath: "Bills & Utilities",
      amount: 400,
      categoryGroup: "NEED",
      includeSubcategories: true,
    },
    {
      categoryPath: "Food > Groceries",
      amount: 400,
      categoryGroup: "NEED",
      rolloverType: "MONTHLY",
      rolloverCap: 200,
    },
    {
      categoryPath: "Transportation",
      amount: 450,
      categoryGroup: "NEED",
      includeSubcategories: true,
    },
    {
      categoryPath: "Health",
      amount: 130,
      categoryGroup: "NEED",
      includeSubcategories: true,
    },
    {
      categoryPath: "Food > Restaurants",
      amount: 180,
      categoryGroup: "WANT",
      flexGroup: "Eating out",
    },
    {
      categoryPath: "Food > Coffee Shops",
      amount: 25,
      categoryGroup: "WANT",
      flexGroup: "Eating out",
    },
    {
      categoryPath: "Entertainment",
      amount: 60,
      categoryGroup: "WANT",
      includeSubcategories: true,
    },
    {
      categoryPath: "Shopping",
      amount: 400,
      categoryGroup: "WANT",
      includeSubcategories: true,
      rolloverType: "MONTHLY",
      rolloverCap: 800,
    },
    {
      categoryPath: "Travel",
      amount: 150,
      categoryGroup: "WANT",
      rolloverType: "MONTHLY",
      notes: "Sinking fund for the summer trip",
    },
    {
      categoryPath: "Gifts & Donations",
      amount: 40,
      categoryGroup: "WANT",
      rolloverType: "MONTHLY",
    },
    { transferAccountKey: "savings", amount: 500, categoryGroup: "SAVING" },
    { transferAccountKey: "vacation", amount: 200, categoryGroup: "SAVING" },
    { isFloat: true, amount: 100, rolloverType: "MONTHLY" },
  ],
};
