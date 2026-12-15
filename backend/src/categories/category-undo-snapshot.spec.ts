import { EntityManager } from "typeorm";
import {
  categoryAttributeSnapshot,
  restoreCategoryTaxLines,
  taxLinesOfSnapshot,
  withLiveCategoryReferences,
  withoutTaxLineKeys,
} from "./category-undo-snapshot";

/** A manager whose `query` answers each table from the ids it is given. */
function managerWith(live: {
  groups?: string[];
  forms?: string[];
  lines?: Array<{ id: string; formId: string }>;
  takenAbbreviations?: string[];
  payeeAbbreviations?: string[];
}): EntityManager {
  const query = jest.fn(async (sql: string, params: unknown[]) => {
    if (sql.includes("FROM category_groups")) {
      return (live.groups ?? []).includes(params[0] as string) ? [{}] : [];
    }
    if (sql.includes("FROM tax_forms")) {
      return (live.forms ?? [])
        .filter((id) => (params[1] as string[]).includes(id))
        .map((id) => ({ id }));
    }
    if (sql.includes("FROM tax_form_lines")) {
      return (live.lines ?? [])
        .filter((l) => (params[1] as string[]).includes(l.id))
        .map((l) => ({ id: l.id, tax_form_id: l.formId }));
    }
    if (sql.includes("FROM payees")) {
      // Folded on both sides, as the SQL folds.
      const wanted = (params[1] as string[]).map((w) => w.toLowerCase());
      return (live.payeeAbbreviations ?? [])
        .filter((a) => wanted.includes(a.toLowerCase()))
        .map((abbreviation) => ({ name: "A payee", abbreviation }));
    }
    if (sql.includes("SET tax_form_id = v.tax_form_id")) return [[], 0];
    if (sql.includes("SELECT id FROM categories")) {
      return (params[1] as string[]).map((id) => ({ id }));
    }
    if (sql.includes("FROM categories")) {
      // Folded on both sides, as the SQL folds.
      const wanted = (params[1] as string[]).map((w) => w.toLowerCase());
      return (live.takenAbbreviations ?? [])
        .filter((a) => wanted.includes(a.toLowerCase()))
        .map((abbreviation) => ({ name: "A category", abbreviation }));
    }
    if (sql.includes("category_tax_lines")) return [];
    throw new Error(`unexpected query: ${sql}`);
  });
  return { query } as unknown as EntityManager;
}

const full = {
  name: "Rent",
  categoryGroupId: "g1",
  abbreviation: "RN",
};

const link = (
  taxFormId: string,
  taxFormLineId: string | null = null,
  taxFormCopy: string | null = null,
  requiredTagIds: string[] = [],
) => ({
  taxFormId,
  taxFormLineId,
  taxFormCopy,
  requiredTagIds,
  taxTreatment: null,
  taxPercentage: null,
  payeeMode: "any" as const,
  payeeIds: [] as string[],
});

describe("categoryAttributeSnapshot", () => {
  it("carries every group, mark, abbreviation and tax field", () => {
    const snapshot = categoryAttributeSnapshot({
      categoryGroupId: "g1",
      budgetMark: "NEED",
      abbreviation: "RN",
      taxInclude: true,
      taxTreatment: "DEDUCTIBLE",
      taxPercentage: 50,
      taxLines: [link("f1", "l1", "2"), link("f2")],
    });
    expect(Object.keys(snapshot).sort()).toEqual(
      [
        "abbreviation",
        "budgetMark",
        "categoryGroupId",
        "taxInclude",
        "taxLines",
        "taxPercentage",
        "taxTreatment",
      ].sort(),
    );
    expect(snapshot.taxLines).toEqual([link("f1", "l1", "2"), link("f2")]);
  });

  it("records an empty list for a category on no line", () => {
    expect(
      categoryAttributeSnapshot({
        categoryGroupId: null,
        budgetMark: null,
        abbreviation: null,
        taxInclude: false,
        taxTreatment: null,
        taxPercentage: null,
      }).taxLines,
    ).toEqual([]);
  });
});

describe("taxLinesOfSnapshot", () => {
  it("reads the list a snapshot carries", () => {
    expect(
      taxLinesOfSnapshot({
        taxLines: [link("f1", "l1"), link("f2", null, " 2 ")],
      }),
    ).toEqual([link("f1", "l1"), link("f2", null, "2")]);
  });

  it("reads the one link a snapshot from before #3016 holds", () => {
    expect(
      taxLinesOfSnapshot({
        taxFormId: "f1",
        taxFormLineId: "l1",
        taxFormCopy: "2",
      }),
    ).toEqual([link("f1", "l1", "2")]);
    expect(
      taxLinesOfSnapshot({
        taxFormId: null,
        taxFormLineId: null,
        taxFormCopy: null,
      }),
    ).toEqual([]);
  });

  it("is null for a snapshot from before tax reporting", () => {
    expect(taxLinesOfSnapshot({ name: "Rent" })).toBeNull();
    expect(taxLinesOfSnapshot(null)).toBeNull();
  });

  it("drops an entry with no form", () => {
    expect(
      taxLinesOfSnapshot({ taxLines: [{ taxFormLineId: "l1" }, link("f1")] }),
    ).toEqual([link("f1")]);
  });
});

describe("withoutTaxLineKeys", () => {
  it("strips the list and the old single-link fields, keeping the rest", () => {
    expect(
      withoutTaxLineKeys({
        name: "Rent",
        taxInclude: true,
        taxLines: [],
        taxFormId: "f1",
        taxFormLineId: "l1",
        taxFormCopy: null,
      }),
    ).toEqual({ name: "Rent", taxInclude: true });
  });
});

describe("restoreCategoryTaxLines", () => {
  it("writes back only the links whose form and line still exist", async () => {
    const m = managerWith({
      forms: ["f1", "f2"],
      lines: [{ id: "l1", formId: "f1" }],
    });
    await restoreCategoryTaxLines(m, "u1", "c1", [
      link("f1", "l1"),
      link("gone"),
      link("f1", "gone-line"),
      link("f2", "l1"),
      link("f2", null, "2"),
    ]);
    const query = m.query as unknown as jest.Mock;
    const insert = query.mock.calls.find(([sql]) =>
      String(sql).startsWith("INSERT INTO category_tax_lines"),
    );
    expect(insert?.[1]).toEqual([
      "u1",
      ["c1", "c1"],
      ["f1", "f2"],
      ["l1", null],
      [null, "2"],
      [0, 1],
      [null, null],
      [null, null],
    ]);
    // The previous release's columns mirror the first link written.
    const mirror = query.mock.calls.find(([sql]) =>
      String(sql).includes("SET tax_form_id = v.tax_form_id"),
    );
    expect(mirror?.[1]).toEqual(["u1", ["c1"], ["f1"], ["l1"], [null]]);
    // The stored links are replaced, never merged with.
    expect(
      query.mock.calls.some(([sql]) =>
        String(sql).startsWith("DELETE FROM category_tax_lines"),
      ),
    ).toBe(true);
  });
});

describe("withLiveCategoryReferences", () => {
  it("keeps every reference that still resolves", async () => {
    const m = managerWith({ groups: ["g1"] });
    await expect(
      withLiveCategoryReferences(m, "u1", "c1", full),
    ).resolves.toEqual(full);
  });

  it("drops a deleted group", async () => {
    const m = managerWith({});
    await expect(
      withLiveCategoryReferences(m, "u1", "c1", full),
    ).resolves.toEqual({ ...full, categoryGroupId: null });
  });

  it("drops an abbreviation another category has taken since, ignoring case", async () => {
    const m = managerWith({ groups: ["g1"], takenAbbreviations: ["rn"] });
    await expect(
      withLiveCategoryReferences(m, "u1", "c1", full),
    ).resolves.toEqual({ ...full, abbreviation: null });
  });

  it("drops an abbreviation a payee has taken since (PAYEE-ABBR-1), ignoring case", async () => {
    const m = managerWith({ groups: ["g1"], payeeAbbreviations: ["rn"] });
    await expect(
      withLiveCategoryReferences(m, "u1", "c1", full),
    ).resolves.toEqual({ ...full, abbreviation: null });
  });

  it("passes a snapshot from before these columns through untouched", async () => {
    const m = managerWith({});
    const old = { name: "Rent", parentId: null };
    await expect(
      withLiveCategoryReferences(m, "u1", "c1", old),
    ).resolves.toEqual(old);
    expect(m.query).not.toHaveBeenCalled();
  });
});
