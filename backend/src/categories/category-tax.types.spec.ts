import { readFileSync } from "fs";
import { join } from "path";
import {
  BUDGET_MARKS,
  PERCENTAGE_TAX_TREATMENTS,
  TAX_TREATMENTS,
} from "./category-tax.types";

/**
 * The budget-mark and tax-treatment lists are the CHECKs on `categories` in
 * `database/schema.sql`, written once in TypeScript and held to the schema in
 * both directions, so neither side can gain a value the other refuses.
 */
const schema = readFileSync(
  join(__dirname, "..", "..", "..", "database", "schema.sql"),
  "utf8",
);

function checkValues(constraint: string, column: string): string[] {
  const match = new RegExp(
    `CONSTRAINT ${constraint}\\s+CHECK \\(${column}(?: IS NULL OR \\(tax_treatment IS NOT NULL AND tax_treatment)? IN \\(([^)]*)\\)\\)`,
  ).exec(schema);
  if (!match) throw new Error(`${constraint} not found in schema.sql`);
  return [...match[1].matchAll(/'([A-Z_]+)'/g)].map((m) => m[1]);
}

describe("category tax types <-> schema.sql", () => {
  it("lists exactly the budget marks the schema accepts", () => {
    expect(checkValues("chk_categories_budget_mark", "budget_mark")).toEqual([
      ...BUDGET_MARKS,
    ]);
  });

  it("lists exactly the tax treatments the schema accepts", () => {
    expect(
      checkValues("chk_categories_tax_treatment", "tax_treatment"),
    ).toEqual([...TAX_TREATMENTS]);
  });

  it("lists exactly the treatments the schema lets carry a percentage", () => {
    expect(
      checkValues("chk_categories_tax_percentage_treatment", "tax_percentage"),
    ).toEqual([...PERCENTAGE_TAX_TREATMENTS]);
  });
});
