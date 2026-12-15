import { BadRequestException, NotFoundException } from "@nestjs/common";
import { EntityManager } from "typeorm";
import {
  CategoryTaxLineRef,
  TaxLinePayeeMode,
  normalizeTaxLine,
  sameTaxLines,
  taxLineCountsRow,
} from "./category-tax-line.types";
import {
  assertTaxLinesValid,
  linkedPayeeNames,
  liveTaxLines,
  loadCategoryTaxLines,
  replaceCategoryTaxLines,
} from "./category-tax-lines";
import { keepStoredPayeeRules } from "./category-classification";
import { taxLinesOfSnapshot } from "./category-undo-snapshot";

/**
 * The payees a category's tax form line counts or leaves out (issue #3044):
 * the pure rule, and the door's checks and writes over a manager that answers
 * each table from the ids it is given.
 */

const link = (
  taxFormId: string,
  payeeMode: TaxLinePayeeMode = "any",
  payeeIds: string[] = [],
  requiredTagIds: string[] = [],
): CategoryTaxLineRef => ({
  taxFormId,
  taxFormLineId: null,
  taxFormCopy: null,
  requiredTagIds,
  taxTreatment: null,
  taxPercentage: null,
  payeeMode,
  payeeIds,
});

function managerWith(live: {
  forms?: string[];
  payees?: Array<{ id: string; name: string }>;
  inserted?: Array<{ id: string; category_id: string; position: number }>;
}): EntityManager & { query: jest.Mock } {
  const query = jest.fn(async (sql: string, params: unknown[]) => {
    if (sql.includes("FROM tax_forms")) {
      return (live.forms ?? [])
        .filter((id) => (params[1] as string[]).includes(id))
        .map((id) => ({ id }));
    }
    if (sql.includes("FROM payees")) {
      return (live.payees ?? []).filter((p) =>
        (params[1] as string[]).includes(p.id),
      );
    }
    if (sql.includes("SELECT id FROM categories")) {
      return (params[1] as string[]).map((id) => ({ id }));
    }
    if (sql.includes("SET tax_form_id = v.tax_form_id")) return [[], 0];
    if (sql.startsWith("DELETE FROM category_tax_lines")) return [];
    if (sql.trim().startsWith("INSERT INTO category_tax_lines")) {
      return live.inserted ?? [];
    }
    if (sql.trim().startsWith("INSERT INTO category_tax_line_payees")) {
      return [];
    }
    throw new Error(`unexpected query: ${sql}`);
  });
  return { query } as unknown as EntityManager & { query: jest.Mock };
}

describe("category tax line payees (#3044)", () => {
  describe("normalizeTaxLine", () => {
    it("stores the payees distinct and sorted under their mode", () => {
      expect(
        normalizeTaxLine({
          taxFormId: "f1",
          payeeMode: "only",
          payeeIds: ["b", "a", "b"],
        }),
      ).toMatchObject({ payeeMode: "only", payeeIds: ["a", "b"] });
    });

    it("reads a mode naming no payee, and an absent one, as any", () => {
      expect(
        normalizeTaxLine({ taxFormId: "f1", payeeMode: "only", payeeIds: [] }),
      ).toMatchObject({ payeeMode: "any", payeeIds: [] });
      expect(
        normalizeTaxLine({
          taxFormId: "f1",
          payeeMode: "any",
          payeeIds: ["a"],
        }),
      ).toMatchObject({ payeeMode: "any", payeeIds: [] });
      expect(normalizeTaxLine({ taxFormId: "f1" })).toMatchObject({
        payeeMode: "any",
        payeeIds: [],
      });
    });
  });

  describe("taxLineCountsRow", () => {
    const none = new Set<string>();

    it("counts every payee, and a row with none, on a line naming no payee", () => {
      expect(taxLineCountsRow(link("f1"), none, "p1")).toBe(true);
      expect(taxLineCountsRow(link("f1"), none, null)).toBe(true);
    });

    it("counts only the named payees on an only-these line, never a row with none", () => {
      const only = link("f1", "only", ["p1", "p2"]);
      expect(taxLineCountsRow(only, none, "p2")).toBe(true);
      expect(taxLineCountsRow(only, none, "p3")).toBe(false);
      expect(taxLineCountsRow(only, none, null)).toBe(false);
    });

    it("counts every payee but the named ones on an all-but line, and a row with none", () => {
      const except = link("f1", "except", ["p1"]);
      expect(taxLineCountsRow(except, none, "p1")).toBe(false);
      expect(taxLineCountsRow(except, none, "p2")).toBe(true);
      expect(taxLineCountsRow(except, none, null)).toBe(true);
    });

    it("counts a row only when both its tags and its payee admit it", () => {
      const both = link("f1", "only", ["p1"], ["family"]);
      expect(taxLineCountsRow(both, new Set(["family"]), "p1")).toBe(true);
      expect(taxLineCountsRow(both, new Set(), "p1")).toBe(false);
      expect(taxLineCountsRow(both, new Set(["family"]), "p2")).toBe(false);
    });
  });

  describe("sameTaxLines", () => {
    it("tells two lists apart by the payee rule", () => {
      expect(
        sameTaxLines(
          [link("f1", "only", ["a"])],
          [link("f1", "except", ["a"])],
        ),
      ).toBe(false);
      expect(
        sameTaxLines([link("f1", "only", ["a"])], [link("f1", "only", ["b"])]),
      ).toBe(false);
      expect(
        sameTaxLines([link("f1", "only", ["a"])], [link("f1", "only", ["a"])]),
      ).toBe(true);
    });
  });

  describe("keepStoredPayeeRules", () => {
    const stored = [link("f1", "except", ["p1"]), link("f2")];

    it("keeps the stored rule of a link resent without payeeMode", () => {
      expect(keepStoredPayeeRules([{ taxFormId: "f1" }], stored)[0]).toEqual({
        taxFormId: "f1",
        payeeMode: "except",
        payeeIds: ["p1"],
      });
    });

    it("clears it on an explicit any, and gives a new link none", () => {
      const [cleared, added] = keepStoredPayeeRules(
        [{ taxFormId: "f1", payeeMode: "any" }, { taxFormId: "f3" }],
        stored,
      );
      expect(cleared.payeeMode).toBe("any");
      expect(added).toMatchObject({ payeeMode: "any", payeeIds: [] });
    });

    it("refuses payeeIds sent without payeeMode rather than dropping them", () => {
      expect(() =>
        keepStoredPayeeRules([{ taxFormId: "f1", payeeIds: ["p2"] }], stored),
      ).toThrow(BadRequestException);
      // A new link is refused the same way, not saved as any.
      expect(() =>
        keepStoredPayeeRules([{ taxFormId: "f3", payeeIds: ["p2"] }], stored),
      ).toThrow(/payeeMode/);
    });
  });

  describe("assertTaxLinesValid", () => {
    it("refuses a payee that is not the caller's before any write", async () => {
      const m = managerWith({
        forms: ["f1"],
        payees: [{ id: "mine", name: "Mine" }],
      });
      await expect(
        assertTaxLinesValid(m, "u1", [link("f1", "only", ["mine", "theirs"])]),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(
        m.query.mock.calls.some(([sql]) => String(sql).includes("INSERT")),
      ).toBe(false);
    });

    it("looks no payee up when no link names one", async () => {
      const m = managerWith({ forms: ["f1"] });
      await assertTaxLinesValid(m, "u1", [link("f1")]);
      expect(
        m.query.mock.calls.some(([sql]) => String(sql).includes("payees")),
      ).toBe(false);
    });
  });

  describe("liveTaxLines", () => {
    it("drops a payee gone since, and widens a link left with none to any", async () => {
      const m = managerWith({
        forms: ["f1", "f2"],
        payees: [{ id: "kept", name: "Kept" }],
      });
      await expect(
        liveTaxLines(m, "u1", [
          link("f1", "only", ["gone", "kept"]),
          link("f2", "only", ["gone"]),
        ]),
      ).resolves.toEqual([link("f1", "only", ["kept"]), link("f2")]);
    });
  });

  describe("replaceCategoryTaxLines", () => {
    it("writes each link's payees on the list its mode names", async () => {
      const m = managerWith({
        inserted: [
          { id: "link-a", category_id: "c1", position: 0 },
          { id: "link-b", category_id: "c1", position: 1 },
          { id: "link-c", category_id: "c2", position: 0 },
        ],
      });
      await replaceCategoryTaxLines(m, "u1", [
        {
          categoryId: "c1",
          lines: [link("f1", "only", ["p2", "p1"]), link("f2")],
        },
        { categoryId: "c2", lines: [link("f1", "except", ["p3"])] },
      ]);
      const insert = m.query.mock.calls.find(([sql]) =>
        String(sql).trim().startsWith("INSERT INTO category_tax_line_payees"),
      );
      expect(insert?.[1]).toEqual([
        "u1",
        ["link-a", "link-a", "link-c"],
        ["p1", "p2", "p3"],
        [false, false, true],
      ]);
    });

    it("writes no payee row when no link names one", async () => {
      const m = managerWith({
        inserted: [{ id: "link-a", category_id: "c1", position: 0 }],
      });
      await replaceCategoryTaxLines(m, "u1", [
        { categoryId: "c1", lines: [link("f1")] },
      ]);
      expect(
        m.query.mock.calls.some(([sql]) =>
          String(sql).includes("category_tax_line_payees"),
        ),
      ).toBe(false);
    });
  });

  describe("loadCategoryTaxLines", () => {
    it("reads a link's mode from its stored rows", async () => {
      const find = jest.fn().mockResolvedValue([
        {
          categoryId: "c1",
          taxFormId: "f1",
          taxFormLineId: null,
          taxFormCopy: null,
          requiredTags: [],
          payees: [
            { payeeId: "p2", excluded: true },
            { payeeId: "p1", excluded: true },
          ],
        },
        {
          categoryId: "c1",
          taxFormId: "f2",
          taxFormLineId: null,
          taxFormCopy: null,
          requiredTags: [],
          payees: [{ payeeId: "p3", excluded: false }],
        },
        {
          categoryId: "c1",
          taxFormId: "f3",
          taxFormLineId: null,
          taxFormCopy: null,
          requiredTags: [],
          payees: [],
        },
      ]);
      const m = {
        getRepository: () => ({ find }),
      } as unknown as EntityManager;
      const links = (await loadCategoryTaxLines(m, "u1")).get("c1");
      expect(links).toEqual([
        link("f1", "except", ["p1", "p2"]),
        link("f2", "only", ["p3"]),
        link("f3"),
      ]);
      expect(find.mock.calls[0][0].relations).toMatchObject({ payees: true });
    });
  });

  describe("linkedPayeeNames", () => {
    it("names only the payees a link names, and reads nothing when none does", async () => {
      const m = managerWith({
        payees: [
          { id: "p1", name: "Red Cross" },
          { id: "p9", name: "Unrelated" },
        ],
      });
      const names = await linkedPayeeNames(m, "u1", [
        [link("f1", "only", ["p1"])],
      ]);
      expect([...names]).toEqual([["p1", "Red Cross"]]);
      const bare = managerWith({});
      await linkedPayeeNames(bare, "u1", [[link("f1")]]);
      expect(bare.query).not.toHaveBeenCalled();
    });
  });

  describe("taxLinesOfSnapshot", () => {
    it("reads the payee rule a snapshot recorded, and any from one recorded before it", () => {
      expect(
        taxLinesOfSnapshot({
          taxLines: [
            { taxFormId: "f1", payeeMode: "except", payeeIds: ["b", "a", 7] },
            { taxFormId: "f2", payeeMode: "bogus", payeeIds: ["a"] },
            { taxFormId: "f3" },
          ],
        }),
      ).toEqual([link("f1", "except", ["a", "b"]), link("f2"), link("f3")]);
    });
  });
});
