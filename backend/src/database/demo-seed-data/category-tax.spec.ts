import { demoCategories } from "./categories";
import {
  demoCategoryClassifications,
  demoCategoryGroups,
  demoTaxForms,
} from "./category-tax";
import { demoBudget } from "./budgets";
import { demoCategoryPaths } from "./categories";
import { generateTransactions } from "./transactions";
import {
  budgetMarkFits,
  taxTreatmentFits,
  treatmentTakesPercentage,
} from "../../categories/category-tax.types";
import type { CategoryType } from "../../categories/category-type.util";

const typeOf = (path: string): CategoryType =>
  demoCategories.find((c) => c.name === path.split(" > ")[0])!.type;

describe("demo category groups, marks and tax settings", () => {
  it("names only categories, groups, forms and lines the demo defines", () => {
    const paths = demoCategoryPaths();
    const groups = new Set(demoCategoryGroups.map((g) => g.name));
    const lines = new Set(
      demoTaxForms.flatMap((f) =>
        f.lines.map((l) => `${f.name}|${l.lineNumber}`),
      ),
    );
    const forms = new Set(demoTaxForms.map((f) => f.name));
    for (const c of demoCategoryClassifications) {
      expect(paths.has(c.path)).toBe(true);
      if (c.group) expect(groups.has(c.group)).toBe(true);
      if (c.tax) {
        expect(forms.has(c.tax.form)).toBe(true);
        if (c.tax.lineNumber)
          expect(lines.has(`${c.tax.form}|${c.tax.lineNumber}`)).toBe(true);
      }
    }
    // Each category once, each group used, each form line used.
    const classified = demoCategoryClassifications.map((c) => c.path);
    expect(new Set(classified).size).toBe(classified.length);
    for (const g of groups)
      expect(demoCategoryClassifications.some((c) => c.group === g)).toBe(true);
    for (const l of lines)
      expect(
        demoCategoryClassifications.some(
          (c) => c.tax?.lineNumber && `${c.tax.form}|${c.tax.lineNumber}` === l,
        ),
      ).toBe(true);
  });

  it("keeps marks and treatments to the category's type (CT-1) and percentages to deductible or credit (CT-3)", () => {
    for (const c of demoCategoryClassifications) {
      const type = typeOf(c.path);
      if (c.mark) expect(budgetMarkFits(c.mark, type)).toBe(true);
      if (c.tax) {
        expect(taxTreatmentFits(c.tax.treatment, type)).toBe(true);
        if (c.tax.percentage !== undefined) {
          expect(treatmentTakesPercentage(c.tax.treatment)).toBe(true);
          expect(c.tax.percentage).toBeGreaterThan(0);
          expect(c.tax.percentage).toBeLessThanOrEqual(100);
        }
      }
    }
  });

  it("gives abbreviations that are unique and short (CT-5)", () => {
    const abbreviations = demoCategoryClassifications
      .map((c) => c.abbreviation?.toLowerCase())
      .filter((a): a is string => !!a);
    expect(abbreviations.length).toBeGreaterThanOrEqual(2);
    expect(new Set(abbreviations).size).toBe(abbreviations.length);
    for (const a of abbreviations) expect(a.length).toBeLessThanOrEqual(20);
  });

  it("marks each budget line's category as the line's own group says", () => {
    const marks = new Map(
      demoCategoryClassifications.map((c) => [c.path, c.mark]),
    );
    const effective = (path: string) => {
      for (let p: string | undefined = path; p;) {
        if (marks.get(p)) return marks.get(p);
        p = p.includes(" > ") ? p.split(" > ")[0] : undefined;
      }
      return undefined;
    };
    for (const line of demoBudget.lines) {
      if (!line.categoryPath || !line.categoryGroup) continue;
      expect([line.categoryPath, effective(line.categoryPath)]).toEqual([
        line.categoryPath,
        line.categoryGroup,
      ]);
    }
  });

  it("leaves tax-year ledger activity on every tax-included category kind", () => {
    const rows = generateTransactions(new Date());
    const used = new Set([
      ...rows.map((t) => t.categoryPath),
      ...rows.flatMap((t) => (t.splits ?? []).map((s) => s.categoryPath)),
    ]);
    const taxed = demoCategoryClassifications.filter((c) => c.tax);
    const hit = taxed.filter((c) => used.has(c.path));
    // The report shows income, credits, a deduction and tax paid.
    for (const treatment of [
      "TAXABLE_INCOME",
      "CREDIT",
      "DEDUCTIBLE",
      "TAX_PAID",
    ]) {
      expect(hit.some((c) => c.tax!.treatment === treatment)).toBe(true);
    }
  });
});
