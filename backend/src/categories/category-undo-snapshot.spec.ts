import { EntityManager } from "typeorm";
import {
  categoryAttributeSnapshot,
  withLiveCategoryReferences,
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
      return (live.forms ?? []).includes(params[0] as string) ? [{}] : [];
    }
    if (sql.includes("FROM tax_form_lines")) {
      return (live.lines ?? []).some(
        (l) => l.id === params[0] && l.formId === params[1],
      )
        ? [{}]
        : [];
    }
    if (sql.includes("FROM payees")) {
      // Folded on both sides, as the SQL folds.
      const wanted = (params[1] as string[]).map((w) => w.toLowerCase());
      return (live.payeeAbbreviations ?? [])
        .filter((a) => wanted.includes(a.toLowerCase()))
        .map((abbreviation) => ({ name: "A payee", abbreviation }));
    }
    if (sql.includes("FROM categories")) {
      // Folded on both sides, as the SQL folds.
      const wanted = (params[1] as string[]).map((w) => w.toLowerCase());
      return (live.takenAbbreviations ?? [])
        .filter((a) => wanted.includes(a.toLowerCase()))
        .map((abbreviation) => ({ name: "A category", abbreviation }));
    }
    throw new Error(`unexpected query: ${sql}`);
  });
  return { query } as unknown as EntityManager;
}

const full = {
  name: "Rent",
  categoryGroupId: "g1",
  abbreviation: "RN",
  taxFormId: "f1",
  taxFormLineId: "l1",
};

describe("categoryAttributeSnapshot", () => {
  it("carries every group, mark, abbreviation and tax column", () => {
    expect(
      Object.keys(
        categoryAttributeSnapshot({
          categoryGroupId: "g1",
          budgetMark: "NEED",
          abbreviation: "RN",
          taxInclude: true,
          taxTreatment: "DEDUCTIBLE",
          taxPercentage: 50,
          taxFormId: "f1",
          taxFormLineId: "l1",
          taxFormCopy: "2",
        }),
      ).sort(),
    ).toEqual(
      [
        "abbreviation",
        "budgetMark",
        "categoryGroupId",
        "taxFormCopy",
        "taxFormId",
        "taxFormLineId",
        "taxInclude",
        "taxPercentage",
        "taxTreatment",
      ].sort(),
    );
  });
});

describe("withLiveCategoryReferences", () => {
  it("keeps every reference that still resolves", async () => {
    const m = managerWith({
      groups: ["g1"],
      forms: ["f1"],
      lines: [{ id: "l1", formId: "f1" }],
    });
    await expect(
      withLiveCategoryReferences(m, "u1", "c1", full),
    ).resolves.toEqual(full);
  });

  it("drops a deleted group, and a deleted form together with its line (CT-2)", async () => {
    const m = managerWith({ lines: [{ id: "l1", formId: "f1" }] });
    await expect(
      withLiveCategoryReferences(m, "u1", "c1", full),
    ).resolves.toEqual({
      ...full,
      categoryGroupId: null,
      taxFormId: null,
      taxFormLineId: null,
    });
  });

  it("drops only the line when the form survives", async () => {
    const m = managerWith({ groups: ["g1"], forms: ["f1"] });
    await expect(
      withLiveCategoryReferences(m, "u1", "c1", full),
    ).resolves.toEqual({ ...full, taxFormLineId: null });
  });

  it("drops an abbreviation another category has taken since, ignoring case", async () => {
    const m = managerWith({
      groups: ["g1"],
      forms: ["f1"],
      lines: [{ id: "l1", formId: "f1" }],
      takenAbbreviations: ["rn"],
    });
    await expect(
      withLiveCategoryReferences(m, "u1", "c1", full),
    ).resolves.toEqual({ ...full, abbreviation: null });
  });

  it("drops an abbreviation a payee has taken since (PAYEE-ABBR-1), ignoring case", async () => {
    const m = managerWith({
      groups: ["g1"],
      forms: ["f1"],
      lines: [{ id: "l1", formId: "f1" }],
      payeeAbbreviations: ["rn"],
    });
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
