import { NotFoundException } from "@nestjs/common";
import { EntityManager } from "typeorm";
import {
  CategoryTaxLineRef,
  normalizeTaxLine,
  sameTaxLines,
  taxLineCountsRow,
} from "./category-tax-line.types";
import {
  assertTaxLinesValid,
  countTaxLinesRequiringTags,
  liveTaxLines,
  replaceCategoryTaxLines,
} from "./category-tax-lines";
import { keepStoredRequiredTags } from "./category-classification";
import { taxLinesOfSnapshot } from "./category-undo-snapshot";

/**
 * The tags a category's tax form line requires (issue #3021): the pure
 * helpers, and the door's checks and writes over a manager that answers each
 * table from the ids it is given.
 */

const link = (
  taxFormId: string,
  taxFormLineId: string | null = null,
  requiredTagIds: string[] = [],
  taxFormCopy: string | null = null,
): CategoryTaxLineRef => ({
  taxFormId,
  taxFormLineId,
  taxFormCopy,
  requiredTagIds,
});

function managerWith(live: {
  forms?: string[];
  lines?: Array<{ id: string; formId: string }>;
  tags?: string[];
  inserted?: Array<{ id: string; category_id: string; position: number }>;
  counts?: Array<{ tag_id: string; count: string }>;
}): EntityManager & { query: jest.Mock } {
  const query = jest.fn(async (sql: string, params: unknown[]) => {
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
    if (sql.includes("SELECT id FROM tags")) {
      return (live.tags ?? [])
        .filter((id) => (params[1] as string[]).includes(id))
        .map((id) => ({ id }));
    }
    if (sql.includes("SELECT id FROM categories")) {
      return (params[1] as string[]).map((id) => ({ id }));
    }
    if (sql.includes("SET tax_form_id = v.tax_form_id")) return [[], 0];
    if (sql.startsWith("DELETE FROM category_tax_lines")) return [];
    if (sql.trim().startsWith("INSERT INTO category_tax_lines")) {
      return live.inserted ?? [];
    }
    if (sql.trim().startsWith("INSERT INTO category_tax_line_tags")) return [];
    if (sql.includes("FROM category_tax_line_tags")) return live.counts ?? [];
    throw new Error(`unexpected query: ${sql}`);
  });
  return { query } as unknown as EntityManager & { query: jest.Mock };
}

describe("category tax line tags (#3021)", () => {
  describe("normalizeTaxLine", () => {
    it("stores the tags distinct and sorted, and none when absent", () => {
      expect(
        normalizeTaxLine({ taxFormId: "f1", requiredTagIds: ["b", "a", "b"] })
          .requiredTagIds,
      ).toEqual(["a", "b"]);
      expect(normalizeTaxLine({ taxFormId: "f1" }).requiredTagIds).toEqual([]);
    });
  });

  describe("taxLineCountsRow", () => {
    it("counts every row on a line that requires no tag", () => {
      expect(taxLineCountsRow(link("f1"), new Set())).toBe(true);
    });

    it("counts a row carrying any of the line's tags, and no other", () => {
      const gated = link("f1", null, ["family", "kids"]);
      expect(taxLineCountsRow(gated, new Set(["kids", "other"]))).toBe(true);
      expect(taxLineCountsRow(gated, new Set(["other"]))).toBe(false);
      expect(taxLineCountsRow(gated, new Set())).toBe(false);
    });
  });

  describe("sameTaxLines", () => {
    it("tells two lists apart by the tags a link requires", () => {
      expect(
        sameTaxLines([link("f1", null, ["a"])], [link("f1", null, ["b"])]),
      ).toBe(false);
      expect(
        sameTaxLines([link("f1", null, ["a"])], [link("f1", null, ["a"])]),
      ).toBe(true);
    });
  });

  describe("keepStoredRequiredTags", () => {
    const stored = [link("f1", "l1", ["family"]), link("f2")];

    it("keeps the stored tags of a link resent without requiredTagIds", () => {
      expect(
        keepStoredRequiredTags(
          [{ taxFormId: "f1", taxFormLineId: "l1" }],
          stored,
        )[0].requiredTagIds,
      ).toEqual(["family"]);
    });

    it("clears them on an explicit empty list, and gives a new link none", () => {
      const [cleared, added] = keepStoredRequiredTags(
        [
          { taxFormId: "f1", taxFormLineId: "l1", requiredTagIds: [] },
          { taxFormId: "f3" },
        ],
        stored,
      );
      expect(cleared.requiredTagIds).toEqual([]);
      expect(added.requiredTagIds).toEqual([]);
    });
  });

  describe("assertTaxLinesValid", () => {
    it("refuses a tag that is not the caller's before any write", async () => {
      const m = managerWith({ forms: ["f1"], tags: ["mine"] });
      await expect(
        assertTaxLinesValid(m, "u1", [link("f1", null, ["mine", "theirs"])]),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(
        m.query.mock.calls.some(([sql]) => String(sql).includes("INSERT")),
      ).toBe(false);
    });

    it("accepts the caller's own tags, and looks none up when none is required", async () => {
      const m = managerWith({ forms: ["f1"], tags: ["mine"] });
      await expect(
        assertTaxLinesValid(m, "u1", [link("f1", null, ["mine"])]),
      ).resolves.toBeUndefined();
      const bare = managerWith({ forms: ["f1"] });
      await assertTaxLinesValid(bare, "u1", [link("f1")]);
      expect(
        bare.query.mock.calls.some(([sql]) =>
          String(sql).includes("FROM tags"),
        ),
      ).toBe(false);
    });
  });

  describe("liveTaxLines", () => {
    it("drops a deleted tag and keeps the link, requiring what is left", async () => {
      const m = managerWith({ forms: ["f1"], tags: ["kept"] });
      await expect(
        liveTaxLines(m, "u1", [
          link("f1", null, ["gone", "kept"]),
          link("f1", null, ["gone"], "2"),
        ]),
      ).resolves.toEqual([
        link("f1", null, ["kept"]),
        link("f1", null, [], "2"),
      ]);
    });
  });

  describe("replaceCategoryTaxLines", () => {
    it("writes each link's tags against the id its insert returned", async () => {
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
          lines: [link("f1", null, ["t2", "t1"]), link("f2")],
        },
        { categoryId: "c2", lines: [link("f1", null, ["t3"])] },
      ]);
      const insert = m.query.mock.calls.find(([sql]) =>
        String(sql).trim().startsWith("INSERT INTO category_tax_line_tags"),
      );
      expect(insert?.[1]).toEqual([
        "u1",
        ["link-a", "link-a", "link-c"],
        ["t1", "t2", "t3"],
      ]);
    });

    it("writes no tag row when no link requires one", async () => {
      const m = managerWith({
        inserted: [{ id: "link-a", category_id: "c1", position: 0 }],
      });
      await replaceCategoryTaxLines(m, "u1", [
        { categoryId: "c1", lines: [link("f1")] },
      ]);
      expect(
        m.query.mock.calls.some(([sql]) =>
          String(sql).includes("category_tax_line_tags"),
        ),
      ).toBe(false);
    });
  });

  describe("countTaxLinesRequiringTags", () => {
    it("counts the links requiring each tag, and reads nothing for none", async () => {
      const m = managerWith({ counts: [{ tag_id: "t1", count: "3" }] });
      await expect(
        countTaxLinesRequiringTags(m, "u1", ["t1", "t2"]),
      ).resolves.toEqual(new Map([["t1", 3]]));
      const idle = managerWith({});
      await expect(countTaxLinesRequiringTags(idle, "u1", [])).resolves.toEqual(
        new Map(),
      );
      expect(idle.query).not.toHaveBeenCalled();
    });
  });

  describe("taxLinesOfSnapshot", () => {
    it("reads the tags a snapshot recorded, and none from one recorded before them", () => {
      expect(
        taxLinesOfSnapshot({
          taxLines: [
            { taxFormId: "f1", requiredTagIds: ["b", "a", 7] },
            { taxFormId: "f2" },
          ],
        }),
      ).toEqual([link("f1", null, ["a", "b"]), link("f2")]);
    });
  });
});
