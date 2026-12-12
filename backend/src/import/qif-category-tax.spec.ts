import { EntityManager } from "typeorm";
import { Category } from "../categories/entities/category.entity";
import { writeQifCategoryTax } from "./qif-category-tax";

type Stored = {
  id: string;
  category_type: "income" | "expense" | "transfer";
  tax_include: boolean;
  tax_treatment: string | null;
  tax_form_id: string | null;
};

const stored = (over: Partial<Stored> = {}): Stored => ({
  id: "c1",
  category_type: "expense",
  tax_include: false,
  tax_treatment: null,
  tax_form_id: null,
  ...over,
});

/** A manager whose queries answer by statement; tracks the inserts. */
function makeManager(rows: Stored[]) {
  const inserts: Array<{ table: string; params: unknown[] }> = [];
  const update = jest.fn().mockResolvedValue(undefined);
  const query = jest.fn(async (sql: string, params: unknown[]) => {
    if (sql.includes("FROM categories")) return rows;
    if (sql.includes("SELECT id, name FROM tax_forms")) return [];
    if (sql.includes("SELECT id, tax_form_id")) return [];
    if (sql.includes("INSERT INTO tax_forms")) {
      inserts.push({ table: "tax_forms", params });
      return [{ id: `form-${inserts.length}` }];
    }
    if (sql.includes("INSERT INTO tax_form_lines")) {
      inserts.push({ table: "tax_form_lines", params });
      return [{ id: `line-${inserts.length}` }];
    }
    throw new Error(`unexpected statement: ${sql}`);
  });
  const manager = {
    query,
    getRepository: (entity: unknown) => {
      expect(entity).toBe(Category);
      return { update };
    },
  } as unknown as EntityManager;
  return { manager, inserts, update };
}

const target = (taxRelated: boolean, taxSchedule: string, id = "c1") => ({
  categoryId: id,
  taxRelated,
  taxSchedule,
});

describe("writeQifCategoryTax", () => {
  it("does nothing for a category with neither T nor R", async () => {
    const { manager, update } = makeManager([stored()]);
    const counts = await writeQifCategoryTax(manager, "u1", [
      target(false, ""),
    ]);
    expect(counts).toEqual({
      linesFromCatalogue: 0,
      neutralLines: 0,
      includeSet: 0,
      kept: 0,
    });
    expect(update).not.toHaveBeenCalled();
  });

  it("T ticks tax_include with the type's default treatment", async () => {
    const { manager, update, inserts } = makeManager([stored()]);
    const counts = await writeQifCategoryTax(manager, "u1", [target(true, "")]);
    expect(counts.includeSet).toBe(1);
    expect(inserts).toEqual([]);
    expect(update).toHaveBeenCalledWith(
      { id: "c1", userId: "u1" },
      { taxInclude: true, taxTreatment: "DEDUCTIBLE" },
    );
  });

  it("T on an income category takes taxable income", async () => {
    const { manager, update } = makeManager([
      stored({ category_type: "income" }),
    ]);
    await writeQifCategoryTax(manager, "u1", [target(true, "")]);
    expect(update).toHaveBeenCalledWith(
      { id: "c1", userId: "u1" },
      { taxInclude: true, taxTreatment: "TAXABLE_INCOME" },
    );
  });

  it("R resolves to the catalogue form and line, as a pair", async () => {
    const { manager, update, inserts } = makeManager([stored()]);
    const counts = await writeQifCategoryTax(manager, "u1", [
      target(false, "271"),
    ]);
    expect(counts.linesFromCatalogue).toBe(1);
    expect(counts.neutralLines).toBe(0);
    expect(inserts.map((i) => i.table)).toEqual([
      "tax_forms",
      "tax_form_lines",
    ]);
    expect(inserts[0].params.slice(1, 3)).toEqual(["Schedule A", "US"]);
    expect(update).toHaveBeenCalledWith(
      { id: "c1", userId: "u1" },
      {
        taxTreatment: "DEDUCTIBLE",
        taxFormId: "form-1",
        taxFormLineId: "line-2",
      },
    );
  });

  it("an R naming a form header sets the form with no line", async () => {
    const { manager, update, inserts } = makeManager([stored()]);
    await writeQifCategoryTax(manager, "u1", [target(false, "270")]);
    expect(inserts.map((i) => i.table)).toEqual(["tax_forms"]);
    expect(update).toHaveBeenCalledWith(
      { id: "c1", userId: "u1" },
      { taxTreatment: "DEDUCTIBLE", taxFormId: "form-1", taxFormLineId: null },
    );
  });

  it("a Canadian refnum resolves against the Canadian catalogue", async () => {
    const { manager, update, inserts } = makeManager([
      stored({ category_type: "income" }),
    ]);
    const counts = await writeQifCategoryTax(manager, "u1", [
      target(false, "702"),
    ]);
    expect(counts.linesFromCatalogue).toBe(1);
    expect(counts.neutralLines).toBe(0);
    expect(inserts[0].params.slice(1, 2)).toEqual(["T1 General"]);
    expect(inserts[1].params).toContain("MNY:702");
    expect(update).toHaveBeenCalledWith(
      { id: "c1", userId: "u1" },
      {
        taxTreatment: "TAXABLE_INCOME",
        taxFormId: "form-1",
        taxFormLineId: "line-2",
      },
    );
  });

  it("a refnum in neither catalogue, between the US and Canadian ranges, is neutral", async () => {
    const { manager, inserts } = makeManager([stored()]);
    const counts = await writeQifCategoryTax(manager, "u1", [
      target(false, "700"),
    ]);
    expect(counts.neutralLines).toBe(1);
    expect(counts.linesFromCatalogue).toBe(0);
    expect(inserts[1].params).toContain("QIF:700");
  });

  it("an unknown R goes onto a neutral line and is counted", async () => {
    const { manager, update, inserts } = makeManager([stored()]);
    const counts = await writeQifCategoryTax(manager, "u1", [
      target(false, "99999"),
    ]);
    expect(counts.neutralLines).toBe(1);
    expect(counts.linesFromCatalogue).toBe(0);
    expect(inserts[0].params.slice(1, 3)).toEqual([
      "Microsoft Money tax lines",
      null,
    ]);
    expect(inserts[1].params.slice(2, 5)).toEqual([
      null,
      "Line 99999",
      "QIF:99999",
    ]);
    expect(update).toHaveBeenCalledWith(
      { id: "c1", userId: "u1" },
      {
        taxTreatment: "DEDUCTIBLE",
        taxFormId: "form-1",
        taxFormLineId: "line-2",
      },
    );
  });

  it("names the neutral form and line with the translator it is given, the user's stored language, never the request's", async () => {
    const { manager, inserts } = makeManager([stored()]);
    const translate = jest.fn(
      (key: string, fallback: string) =>
        ({
          "categories.moneyTaxLines.neutralForm":
            "Lignes fiscales Microsoft Money",
          "categories.moneyTaxLines.neutralLine": "Ligne 99999",
        })[key] ?? fallback,
    );
    await writeQifCategoryTax(
      manager,
      "u1",
      [target(false, "99999")],
      translate,
    );
    expect(inserts[0].params[1]).toBe("Lignes fiscales Microsoft Money");
    expect(inserts[1].params[3]).toBe("Ligne 99999");
    expect(translate).toHaveBeenCalledWith(
      "categories.moneyTaxLines.neutralLine",
      "Line 99999",
      { number: "99999" },
    );
  });

  it("a non-numeric R is neutral too, never guessed", async () => {
    const { manager } = makeManager([stored()]);
    const counts = await writeQifCategoryTax(manager, "u1", [
      target(false, "Schedule A"),
    ]);
    expect(counts.neutralLines).toBe(1);
  });

  it("keeps an existing category's values", async () => {
    const { manager, update, inserts } = makeManager([
      stored({
        tax_include: true,
        tax_treatment: "CREDIT",
        tax_form_id: "own-form",
      }),
    ]);
    const counts = await writeQifCategoryTax(manager, "u1", [
      target(true, "270"),
    ]);
    expect(counts.kept).toBe(1);
    expect(counts.includeSet).toBe(0);
    expect(inserts).toEqual([]);
    expect(update).not.toHaveBeenCalled();
  });

  it("sets a line only where the category has no form", async () => {
    const { manager, update } = makeManager([
      stored({ tax_form_id: "own-form", tax_treatment: "DEDUCTIBLE" }),
    ]);
    await writeQifCategoryTax(manager, "u1", [target(false, "270")]);
    expect(update).not.toHaveBeenCalled();
  });

  it("withholding on a W-2 expense line is TAX_PAID", async () => {
    // 461: W-2 box 2, federal income tax withheld.
    const { manager, update } = makeManager([stored()]);
    await writeQifCategoryTax(manager, "u1", [target(false, "461")]);
    expect(update.mock.calls[0][1]).toMatchObject({ taxTreatment: "TAX_PAID" });
  });

  it("gives a transfer category no treatment its type refuses", async () => {
    const { manager, update } = makeManager([
      stored({ category_type: "transfer" }),
    ]);
    await writeQifCategoryTax(manager, "u1", [target(true, "")]);
    const patch = update.mock.calls[0][1] as { taxTreatment: string };
    expect(patch.taxTreatment).not.toBe("TAX_PAID");
    expect(patch.taxTreatment).not.toBe("TAXABLE_INCOME");
  });

  it("an income category never takes TAX_PAID, even on a withholding line", async () => {
    const { manager, update } = makeManager([
      stored({ category_type: "income" }),
    ]);
    await writeQifCategoryTax(manager, "u1", [target(false, "461")]);
    const patch = update.mock.calls[0][1] as { taxTreatment: string };
    expect(patch.taxTreatment).toBe("TAXABLE_INCOME");
  });

  it("merges two records for one category: any T, first R", async () => {
    const { manager, update } = makeManager([stored()]);
    await writeQifCategoryTax(manager, "u1", [
      target(false, "271"),
      target(true, "285"),
    ]);
    expect(update).toHaveBeenCalledTimes(1);
    expect(update.mock.calls[0][1]).toMatchObject({ taxInclude: true });
  });
});
