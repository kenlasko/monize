import {
  moneyTaxForms,
  moneyTaxLines,
} from "../../import/mny/model/money-tax-lines";
import type {
  BudgetMark,
  TaxTreatment,
} from "../../categories/category-tax.types";

/**
 * The demo's category groups, budget marks, abbreviations and Canadian tax
 * settings (docs/specs/category-tax-groups.md). Paths are the demo category
 * paths (`Parent` or `Parent > Child`); a child with no entry of its own
 * inherits its parent's group and mark, as the app resolves them. The form and
 * its lines are the app's own T1 General catalogue
 * (`import/mny/model/money-tax-lines.ts`), so the names a picture shows are the
 * ones the import writes. `category-tax.spec.ts` holds the data to CT-1..CT-5.
 */

export interface DemoCategoryGroup {
  name: string;
  description: string;
}

export const demoCategoryGroups: DemoCategoryGroup[] = [
  { name: "Home", description: "The house and what it costs to run" },
  { name: "Car", description: "Everything the car costs" },
  { name: "Kids", description: "Schooling and the children's costs" },
  { name: "Wellbeing", description: "Health, fitness and personal care" },
  { name: "Leisure", description: "Entertainment and travel" },
  { name: "Giving", description: "Gifts and charitable donations" },
];

/** The T1 General lines the demo's categories file under, by Money refnum. */
const DEMO_LINE_REFNUMS = [
  702, 711, 720, 738, 748, 767, 769, 777, 778,
] as const;

export interface DemoTaxLine {
  lineNumber: string;
  name: string;
  externalRef: string;
}

export interface DemoTaxForm {
  name: string;
  jurisdiction: string;
  externalRef: string;
  lines: DemoTaxLine[];
}

/** The one demo form, with the lines the categories use. */
export const demoTaxForms: DemoTaxForm[] = (() => {
  const form = moneyTaxForms("CA").find((f) => f.name === "T1 General");
  if (!form) throw new Error("The Canadian catalogue has no T1 General form");
  const lines = moneyTaxLines("CA").filter((l) =>
    (DEMO_LINE_REFNUMS as readonly number[]).includes(l.refnum),
  );
  return [
    {
      name: form.name,
      jurisdiction: form.jurisdiction,
      externalRef: form.externalRef,
      lines: lines.map((l) => ({
        lineNumber: l.lineNumber ?? "",
        name: l.name,
        externalRef: l.externalRef,
      })),
    },
  ];
})();

export interface DemoCategoryTax {
  treatment: TaxTreatment;
  /** Of the amount counted, for a deductible or credit treatment. */
  percentage?: number;
  /** A form of `demoTaxForms`, by name. */
  form: string;
  /** One of that form's lines, by line number. */
  lineNumber?: string;
}

export interface DemoCategoryClassification {
  path: string;
  group?: string;
  mark?: BudgetMark;
  abbreviation?: string;
  tax?: DemoCategoryTax;
}

const T1 = "T1 General";

/**
 * The marks follow the demo budget's NEED/WANT lines (`budgets.ts`), so a
 * budget line with no group of its own would land where the explicit one does.
 * Payroll Taxes carries none: its budget line has no group.
 */
export const demoCategoryClassifications: DemoCategoryClassification[] = [
  // Income
  {
    path: "Salary",
    mark: "REGULAR_INCOME",
    abbreviation: "SAL",
    tax: { treatment: "TAXABLE_INCOME", form: T1, lineNumber: "10100" },
  },
  {
    path: "Freelance",
    mark: "IRREGULAR_INCOME",
    tax: { treatment: "TAXABLE_INCOME", form: T1, lineNumber: "13500" },
  },
  {
    path: "Investment Income",
    mark: "IRREGULAR_INCOME",
    tax: { treatment: "TAXABLE_INCOME", form: T1, lineNumber: "12100" },
  },
  { path: "Other Income", mark: "IRREGULAR_INCOME" },

  // Housing and bills
  { path: "Housing", group: "Home", mark: "NEED" },
  { path: "Bills & Utilities", group: "Home", mark: "NEED" },
  {
    // The home-office share of the internet bill.
    path: "Bills & Utilities > Internet",
    tax: {
      treatment: "DEDUCTIBLE",
      percentage: 40,
      form: T1,
      lineNumber: "22900",
    },
  },
  { path: "Shopping", mark: "WANT" },
  // A child in a group of its own while its parent has none.
  { path: "Shopping > Home Goods", group: "Home" },

  // Car
  { path: "Transportation", group: "Car", mark: "NEED" },

  // Food: the parent is a need, the eating out a want, as the budget lines are.
  { path: "Food", mark: "NEED" },
  { path: "Food > Groceries", abbreviation: "GRO" },
  { path: "Food > Restaurants", mark: "WANT" },
  { path: "Food > Coffee Shops", mark: "WANT" },

  // Health
  { path: "Health", group: "Wellbeing", mark: "NEED" },
  {
    path: "Health > Doctor Visits",
    tax: { treatment: "CREDIT", form: T1, lineNumber: "33000" },
  },
  {
    path: "Health > Pharmacy",
    tax: { treatment: "CREDIT", form: T1, lineNumber: "33000" },
  },
  { path: "Personal Care", group: "Wellbeing", mark: "WANT" },

  { path: "Education", group: "Kids", mark: "NEED" },

  { path: "Entertainment", group: "Leisure", mark: "WANT" },
  { path: "Travel", group: "Leisure", mark: "WANT" },
  {
    path: "Gifts & Donations",
    group: "Giving",
    mark: "WANT",
    abbreviation: "DON",
    tax: { treatment: "CREDIT", form: T1, lineNumber: "34900" },
  },
  { path: "Miscellaneous", mark: "WANT" },

  // Withheld at source. Income tax has a form and no line, so the report
  // shows a line-less bucket.
  {
    path: "Payroll Taxes > Income Tax",
    tax: { treatment: "TAX_PAID", form: T1 },
  },
  {
    path: "Payroll Taxes > CPP",
    tax: { treatment: "CREDIT", form: T1, lineNumber: "30800" },
  },
  {
    path: "Payroll Taxes > EI",
    tax: { treatment: "CREDIT", form: T1, lineNumber: "31200" },
  },

  // Transfers
  { path: "Transfers > Savings Contributions", mark: "SAVING" },
  { path: "Transfers > Investment Contributions", mark: "SAVING" },
  {
    path: "Transfers > RRSP Contributions",
    mark: "SAVING",
    abbreviation: "RRSP",
    tax: { treatment: "DEDUCTIBLE", form: T1, lineNumber: "20800" },
  },
];
