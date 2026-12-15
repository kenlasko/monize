import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from "@nestjs/common";
import { CategoriesService } from "./categories.service";
import { Category } from "./entities/category.entity";
import { CategoryType } from "./category-type.util";
import {
  TAX_TREATMENTS,
  TAX_TREATMENTS_BY_CATEGORY_TYPE,
  TaxTreatment,
} from "./category-tax.types";
import { CATEGORY_TAX_DEFAULTS } from "../test-helpers/category-testing";
import type { CategoryTaxLineRef } from "./category-tax-line.types";
import { CategoryTaxLine } from "./entities/category-tax-line.entity";
import {
  createScopedDbMocks,
  ManagerMock,
} from "../test-helpers/scoped-db-testing";

jest.mock("../common/db/scoped-db", () =>
  jest.requireActual("../test-helpers/scoped-db-testing").scopedDbMockModule(),
);

/**
 * Tax fields on the category writes (docs/specs/category-tax-groups.md
 * sections 3, 6 to 8.1: CT-1 to CT-4, `applyTaxToDescendants`). The database
 * half is `test/integration/tax-forms.integration.spec.ts`.
 */

const USER = "user-1";
const FORM = "11111111-1111-4111-8111-111111111111";
const OTHER_FORM = "22222222-2222-4222-8222-222222222222";
const LINE = "33333333-3333-4333-8333-333333333333";
const OTHER_LINE = "44444444-4444-4444-8444-444444444444";

const category = (over: Partial<Category> = {}): Category => ({
  id: "cat-1",
  userId: USER,
  parentId: null,
  parent: null,
  children: [],
  name: "Groceries",
  description: null,
  icon: null,
  color: null,
  categoryType: "expense",
  autoSign: null,
  isSystem: false,
  ...CATEGORY_TAX_DEFAULTS,
  createdAt: new Date("2026-01-01"),
  ...over,
});

/** Section 6, row by row: the treatments each type takes. */
const TYPES = ["expense", "transfer", "income"] as const;
const CELLS = TYPES.flatMap((type) =>
  TAX_TREATMENTS.map(
    (treatment) =>
      [
        type,
        treatment,
        TAX_TREATMENTS_BY_CATEGORY_TYPE[type].includes(treatment),
      ] as const,
  ),
);

describe("CategoriesService: tax fields", () => {
  let service: CategoriesService;
  let categories: Record<string, jest.Mock>;
  let manager: ManagerMock;
  let rows: Map<string, Category>;
  /** tax_forms.id the caller owns. */
  let ownedForms: Set<string>;
  /** tax_form_lines the caller owns: id -> its form. */
  let ownedLines: Map<string, string>;
  let treatedSubtree: Array<{
    id: string;
    name: string;
    category_type: CategoryType;
    tax_treatment: TaxTreatment;
    tax_percentage?: string | null;
  }>;
  let descendants: Array<Record<string, unknown>>;
  /** The subtree's links holding a treatment, as `clearUnfitLinkTreatments` reads them. */
  let treatedLinks: Array<{
    id: string;
    category_id?: string;
    name?: string;
    category_type: CategoryType;
    tax_form_id?: string;
    tax_form_line_id?: string | null;
    tax_form_copy?: string | null;
    tax_treatment: TaxTreatment;
    tax_percentage?: string | null;
  }>;
  /** category_tax_lines by category, in order. */
  let links: Map<string, CategoryTaxLineRef[]>;
  let record: jest.Mock;

  beforeEach(() => {
    rows = new Map();
    ownedForms = new Set([FORM, OTHER_FORM]);
    ownedLines = new Map([
      [LINE, FORM],
      [OTHER_LINE, OTHER_FORM],
    ]);
    treatedSubtree = [];
    treatedLinks = [];
    descendants = [];
    links = new Map();
    categories = {
      create: jest.fn((data) => ({ ...data })),
      save: jest.fn((data) => Promise.resolve({ id: "new-cat", ...data })),
      findOne: jest.fn(({ where }) =>
        Promise.resolve(rows.get(where.id) ?? null),
      ),
      find: jest.fn(() => Promise.resolve([...rows.values()])),
      createQueryBuilder: jest.fn(),
    };
    const taxLineRepository = {
      find: jest.fn(({ where }: { where: { categoryId?: unknown } }) => {
        const ids = (where.categoryId as { value?: string[] } | undefined)
          ?.value ?? [...links.keys()];
        return Promise.resolve(
          ids.flatMap((id) =>
            (links.get(id) ?? []).map((stored, position) => ({
              categoryId: id,
              position,
              taxFormId: stored.taxFormId,
              taxFormLineId: stored.taxFormLineId,
              taxFormCopy: stored.taxFormCopy,
              requiredTags: stored.requiredTagIds.map((tagId) => ({ tagId })),
              taxTreatment: stored.taxTreatment,
              taxPercentage: stored.taxPercentage,
            })),
          ),
        );
      }),
    };
    const scoped = createScopedDbMocks([
      [Category, categories],
      [CategoryTaxLine, taxLineRepository as never],
    ]);
    manager = scoped.manager;
    manager.query.mockImplementation((sql: string, params: unknown[]) => {
      if (sql.includes("FROM tax_forms WHERE user_id = $1 AND id = ANY")) {
        return Promise.resolve(
          (params[1] as string[])
            .filter((id) => ownedForms.has(id))
            .map((id) => ({ id })),
        );
      }
      if (sql.includes("FROM tax_form_lines")) {
        return Promise.resolve(
          (params[1] as string[]).flatMap((id) => {
            const form = ownedLines.get(id);
            return form ? [{ id, tax_form_id: form }] : [];
          }),
        );
      }
      if (sql.includes("SELECT id FROM categories")) {
        return Promise.resolve((params[1] as string[]).map((id) => ({ id })));
      }
      if (sql.includes("SELECT id FROM tags")) {
        return Promise.resolve(
          (params[1] as string[])
            .filter((id) => id === "tag-1")
            .map((id) => ({ id })),
        );
      }
      if (sql.startsWith("INSERT INTO category_tax_lines")) {
        const [
          ,
          categoryIds,
          formIds,
          lineIds,
          copies,
          ,
          treatments,
          percentages,
        ] = params as [
          string,
          string[],
          string[],
          (string | null)[],
          (string | null)[],
          number[],
          (TaxTreatment | null)[],
          (number | null)[],
        ];
        for (const [index, id] of categoryIds.entries()) {
          links.set(id, [
            ...(links.get(id) ?? []),
            {
              taxFormId: formIds[index],
              taxFormLineId: lineIds[index],
              taxFormCopy: copies[index],
              requiredTagIds: [],
              taxTreatment: treatments[index] ?? null,
              taxPercentage: percentages[index] ?? null,
              payeeMode: "any",
              payeeIds: [],
            },
          ]);
        }
        return Promise.resolve([]);
      }
      if (sql.startsWith("DELETE FROM category_tax_lines")) {
        for (const id of params[1] as string[]) links.delete(id);
        return Promise.resolve([]);
      }
      if (sql.includes("c.tax_treatment IS NOT NULL")) {
        return Promise.resolve(treatedSubtree);
      }
      if (sql.includes("l.tax_treatment IS NOT NULL")) {
        return Promise.resolve(treatedLinks);
      }
      if (sql.includes("c.id <> $2")) return Promise.resolve(descendants);
      if (sql.startsWith("UPDATE categories")) return Promise.resolve([[], 1]);
      return Promise.resolve([]);
    });
    manager.find.mockResolvedValue([]);
    manager.update.mockResolvedValue({ affected: 1 });
    manager.save.mockImplementation((_target: unknown, data: unknown) =>
      Promise.resolve(data),
    );
    record = jest.fn();
    service = new CategoriesService(
      scoped.dataSource as never,
      { record } as never,
      {} as never,
    );
  });

  const writes = () =>
    categories.save.mock.calls.length + manager.save.mock.calls.length;
  const sqlCalls = (fragment: string) =>
    manager.query.mock.calls.filter(([sql]) => String(sql).includes(fragment));
  const link = (
    taxFormId: string,
    taxFormLineId: string | null = null,
    taxFormCopy: string | null = null,
    requiredTagIds: string[] = [],
  ): CategoryTaxLineRef => ({
    taxFormId,
    taxFormLineId,
    taxFormCopy,
    requiredTagIds,
    taxTreatment: null,
    taxPercentage: null,
    payeeMode: "any",
    payeeIds: [],
  });
  /** A stored category with its links, as the read attaches them. */
  const stored = (over: Partial<Category> = {}) => {
    const row = category(over);
    rows.set(row.id, row);
    links.set(row.id, [...(over.taxLines ?? [])]);
    return row;
  };

  describe("section 6: the treatments each type takes (CT-1)", () => {
    it.each(CELLS)(
      "create: a %s category with %s is accepted: %s",
      async (type, treatment, fits) => {
        const create = service.create(USER, {
          name: "X",
          type,
          taxInclude: true,
          taxTreatment: treatment,
        });
        if (fits) {
          await expect(create).resolves.toEqual(
            expect.objectContaining({
              taxTreatment: treatment,
              categoryType: type,
            }),
          );
        } else {
          await expect(create).rejects.toBeInstanceOf(BadRequestException);
          expect(writes()).toBe(0);
        }
      },
    );

    it.each(CELLS)(
      "update: a %s category given %s is accepted: %s",
      async (type, treatment, fits) => {
        rows.set("cat-1", category({ categoryType: type }));
        const update = service.update(USER, "cat-1", {
          taxTreatment: treatment,
        });
        if (fits) {
          await expect(update).resolves.toEqual(
            expect.objectContaining({
              taxTreatment: treatment,
              clearedValues: [],
            }),
          );
        } else {
          await expect(update).rejects.toBeInstanceOf(BadRequestException);
          expect(writes()).toBe(0);
        }
      },
    );

    it("checks a subcategory's treatment against its parent's type", async () => {
      rows.set(
        "income-root",
        category({ id: "income-root", categoryType: "income" }),
      );
      await expect(
        service.create(USER, {
          name: "Bonus",
          parentId: "income-root",
          taxTreatment: "DEDUCTIBLE",
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      await expect(
        service.create(USER, {
          name: "Bonus",
          parentId: "income-root",
          taxTreatment: "TAXABLE_INCOME",
        }),
      ).resolves.toEqual(
        expect.objectContaining({ taxTreatment: "TAXABLE_INCOME" }),
      );
    });
  });

  describe("defaulting the treatment", () => {
    it("defaults an income category to TAXABLE_INCOME when taxInclude is ticked", async () => {
      await expect(
        service.create(USER, { name: "Pay", type: "income", taxInclude: true }),
      ).resolves.toEqual(
        expect.objectContaining({
          taxInclude: true,
          taxTreatment: "TAXABLE_INCOME",
        }),
      );
    });

    it.each(["expense", "transfer"] as const)(
      "defaults a %s category to DEDUCTIBLE",
      async (type) => {
        await expect(
          service.create(USER, { name: "X", type, taxInclude: true }),
        ).resolves.toEqual(
          expect.objectContaining({ taxTreatment: "DEDUCTIBLE" }),
        );
      },
    );

    it("defaults on update against the stored type", async () => {
      rows.set("cat-1", category({ categoryType: "income" }));
      const saved = await service.update(USER, "cat-1", { taxInclude: true });
      expect(saved.taxTreatment).toBe("TAXABLE_INCOME");
    });

    it("keeps a treatment the request names", async () => {
      const saved = await service.create(USER, {
        name: "X",
        taxInclude: true,
        taxTreatment: "CREDIT",
      });
      expect(saved.taxTreatment).toBe("CREDIT");
    });

    it("sets nothing while taxInclude stays off", async () => {
      const saved = await service.create(USER, { name: "X" });
      expect(saved.taxInclude ?? false).toBe(false);
      expect(saved.taxTreatment ?? null).toBeNull();
    });
  });

  describe("the percentage (CT-3)", () => {
    it.each(["DEDUCTIBLE", "CREDIT"] as const)(
      "accepts a percentage with %s",
      async (treatment) => {
        const saved = await service.create(USER, {
          name: "Meals",
          taxTreatment: treatment,
          taxPercentage: 50,
        });
        expect(saved.taxPercentage).toBe(50);
      },
    );

    it.each(["TAX_PAID", "INFORMATIONAL"] as const)(
      "refuses a percentage with %s",
      async (treatment) => {
        await expect(
          service.create(USER, {
            name: "X",
            taxTreatment: treatment,
            taxPercentage: 50,
          }),
        ).rejects.toBeInstanceOf(BadRequestException);
        expect(writes()).toBe(0);
      },
    );

    it("refuses a percentage with no treatment", async () => {
      await expect(
        service.create(USER, { name: "X", taxPercentage: 50 }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it("clears the percentage when the treatment changes away", async () => {
      rows.set(
        "cat-1",
        category({ taxTreatment: "DEDUCTIBLE", taxPercentage: 50 }),
      );
      const saved = await service.update(USER, "cat-1", {
        taxTreatment: "INFORMATIONAL",
      });
      expect(saved.taxPercentage).toBeNull();
    });

    it("drops the stored percentage a form resends beside a treatment change", async () => {
      rows.set(
        "cat-1",
        category({ taxTreatment: "DEDUCTIBLE", taxPercentage: 50 }),
      );
      const saved = await service.update(USER, "cat-1", {
        taxTreatment: "INFORMATIONAL",
        taxPercentage: 50,
      });
      expect(saved.taxPercentage).toBeNull();
    });

    it("keeps the percentage while the treatment stays deductible", async () => {
      rows.set(
        "cat-1",
        category({ taxTreatment: "DEDUCTIBLE", taxPercentage: 50 }),
      );
      const saved = await service.update(USER, "cat-1", {
        taxTreatment: "CREDIT",
      });
      expect(saved.taxPercentage).toBe(50);
    });

    it("clears it with null", async () => {
      rows.set(
        "cat-1",
        category({ taxTreatment: "DEDUCTIBLE", taxPercentage: 50 }),
      );
      const saved = await service.update(USER, "cat-1", {
        taxPercentage: null,
      });
      expect(saved.taxPercentage).toBeNull();
    });

    it("clears it when the treatment is cleared", async () => {
      rows.set(
        "cat-1",
        category({ taxTreatment: "DEDUCTIBLE", taxPercentage: 50 }),
      );
      const saved = await service.update(USER, "cat-1", { taxTreatment: null });
      expect(saved.taxPercentage).toBeNull();
    });
  });

  describe("tax form lines (CT-2, #3016)", () => {
    const linkInserts = () => sqlCalls("INSERT INTO category_tax_lines");

    it("accepts a line of the form named beside it", async () => {
      const saved = await service.create(USER, {
        name: "X",
        taxLines: [{ taxFormId: FORM, taxFormLineId: LINE }],
      });
      expect(saved.taxLines).toEqual([link(FORM, LINE)]);
      expect(links.get("new-cat")).toEqual([link(FORM, LINE)]);
    });

    it("stores several lines, on one form or on several, in order", async () => {
      const saved = await service.create(USER, {
        name: "X",
        taxLines: [
          { taxFormId: OTHER_FORM, taxFormLineId: OTHER_LINE },
          { taxFormId: FORM, taxFormLineId: LINE },
          { taxFormId: FORM, taxFormCopy: "2" },
        ],
      });
      const expected = [
        link(OTHER_FORM, OTHER_LINE),
        link(FORM, LINE),
        link(FORM, null, "2"),
      ];
      expect(saved.taxLines).toEqual(expected);
      expect(links.get("new-cat")).toEqual(expected);
      const [insert] = linkInserts();
      expect(insert[1][5]).toEqual([0, 1, 2]);
    });

    it("refuses a line of another form before any write", async () => {
      await expect(
        service.create(USER, {
          name: "X",
          taxLines: [
            { taxFormId: FORM, taxFormLineId: LINE },
            { taxFormId: FORM, taxFormLineId: OTHER_LINE },
          ],
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(writes()).toBe(0);
      expect(linkInserts()).toHaveLength(0);
    });

    it("refuses the same form, line and copy listed twice", async () => {
      await expect(
        service.create(USER, {
          name: "X",
          taxLines: [
            { taxFormId: FORM, taxFormLineId: LINE, taxFormCopy: "2" },
            { taxFormId: FORM, taxFormLineId: LINE, taxFormCopy: " 2 " },
          ],
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(writes()).toBe(0);
    });

    it("accepts one line twice on two copies of the form", async () => {
      const saved = await service.create(USER, {
        name: "X",
        taxLines: [
          { taxFormId: FORM, taxFormLineId: LINE },
          { taxFormId: FORM, taxFormLineId: LINE, taxFormCopy: "2" },
        ],
      });
      expect(saved.taxLines).toHaveLength(2);
    });

    it("refuses another owner's form and line with a 404", async () => {
      ownedForms.clear();
      await expect(
        service.create(USER, { name: "X", taxLines: [{ taxFormId: FORM }] }),
      ).rejects.toBeInstanceOf(NotFoundException);
      ownedForms.add(FORM);
      ownedLines.clear();
      await expect(
        service.create(USER, {
          name: "X",
          taxLines: [{ taxFormId: FORM, taxFormLineId: LINE }],
        }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(writes()).toBe(0);
      expect(linkInserts()).toHaveLength(0);
    });

    it("writes no link for a category created with none", async () => {
      const saved = await service.create(USER, { name: "X" });
      expect(saved.taxLines).toEqual([]);
      expect(linkInserts()).toHaveLength(0);
    });

    it("replaces the stored lines with the list sent", async () => {
      stored({ taxLines: [link(FORM, LINE)] });
      const saved = await service.update(USER, "cat-1", {
        taxLines: [
          { taxFormId: OTHER_FORM, taxFormLineId: OTHER_LINE },
          { taxFormId: FORM, taxFormLineId: LINE },
        ],
      });
      const expected = [link(OTHER_FORM, OTHER_LINE), link(FORM, LINE)];
      expect(saved.taxLines).toEqual(expected);
      expect(links.get("cat-1")).toEqual(expected);
      // The category is locked before its links are replaced.
      expect(sqlCalls("SELECT id FROM categories")[0][1]).toEqual([
        USER,
        ["cat-1"],
      ]);
    });

    describe("required tags (#3021)", () => {
      it("keeps a link's stored tags when the request does not name them", async () => {
        stored({ taxLines: [link(FORM, LINE, null, ["tag-1"])] });
        const saved = await service.update(USER, "cat-1", {
          taxLines: [
            { taxFormId: FORM, taxFormLineId: LINE },
            { taxFormId: OTHER_FORM },
          ],
        });
        expect(saved.taxLines).toEqual([
          link(FORM, LINE, null, ["tag-1"]),
          link(OTHER_FORM),
        ]);
      });

      it("refuses a tag that is not the caller's, writing nothing", async () => {
        stored({ taxLines: [] });
        await expect(
          service.update(USER, "cat-1", {
            taxLines: [{ taxFormId: FORM, requiredTagIds: ["tag-theirs"] }],
          }),
        ).rejects.toBeInstanceOf(NotFoundException);
        expect(sqlCalls("DELETE FROM category_tax_lines")).toHaveLength(0);
        expect(record).not.toHaveBeenCalled();
      });

      it("writes when the stored lines are the ones the card read", async () => {
        stored({ taxLines: [link(FORM, LINE)] });
        await service.update(
          USER,
          "cat-1",
          { taxLines: [{ taxFormId: FORM, taxFormLineId: LINE }] },
          { expectedTaxLines: [link(FORM, LINE)] },
        );
        expect(record).toHaveBeenCalled();
      });

      it("takes the expected lines from the request too, as the Tax forms & lines screen sends them", async () => {
        stored({ taxLines: [link(FORM, LINE, null, ["tag-1"])] });
        await expect(
          service.update(USER, "cat-1", {
            taxLines: [
              { taxFormId: FORM, taxFormLineId: LINE, requiredTagIds: [] },
            ],
            expectedTaxLines: [{ taxFormId: FORM, taxFormLineId: LINE }],
          }),
        ).rejects.toBeInstanceOf(ConflictException);
        expect(sqlCalls("DELETE FROM category_tax_lines")).toHaveLength(0);
      });

      it("refuses, writing nothing, when the stored lines changed since the card", async () => {
        stored({ taxLines: [link(FORM, LINE, null, ["tag-1"])] });
        await expect(
          service.update(
            USER,
            "cat-1",
            { taxLines: [] },
            { expectedTaxLines: [link(FORM, LINE)] },
          ),
        ).rejects.toBeInstanceOf(ConflictException);
        expect(links.get("cat-1")).toEqual([link(FORM, LINE, null, ["tag-1"])]);
        expect(sqlCalls("DELETE FROM category_tax_lines")).toHaveLength(0);
        expect(record).not.toHaveBeenCalled();
      });
    });

    it("clears every line with an empty list", async () => {
      stored({ taxLines: [link(FORM, LINE), link(OTHER_FORM)] });
      const saved = await service.update(USER, "cat-1", { taxLines: [] });
      expect(saved.taxLines).toEqual([]);
      expect(links.get("cat-1")).toBeUndefined();
    });

    it("keeps the stored lines when the request names none", async () => {
      stored({ taxLines: [link(FORM, LINE)] });
      const saved = await service.update(USER, "cat-1", { name: "Food" });
      expect(saved.taxLines).toEqual([link(FORM, LINE)]);
      expect(sqlCalls("DELETE FROM category_tax_lines")).toHaveLength(0);
    });

    it("looks nothing up and writes nothing when the stored lines are resent", async () => {
      stored({ taxLines: [link(FORM, LINE, "2")] });
      await service.update(USER, "cat-1", {
        taxLines: [{ taxFormId: FORM, taxFormLineId: LINE, taxFormCopy: "2" }],
      });
      expect(sqlCalls("FROM tax_forms")).toHaveLength(0);
      expect(sqlCalls("FROM tax_form_lines")).toHaveLength(0);
      expect(sqlCalls("DELETE FROM category_tax_lines")).toHaveLength(0);
    });

    it("refuses a bad list on update before any write", async () => {
      stored({ taxLines: [link(FORM, LINE)] });
      await expect(
        service.update(USER, "cat-1", {
          taxLines: [{ taxFormId: OTHER_FORM, taxFormLineId: LINE }],
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(writes()).toBe(0);
      expect(links.get("cat-1")).toEqual([link(FORM, LINE)]);
    });

    it("refuses an AI card's edit when the stored lines changed since it read them, writing nothing", async () => {
      stored({ taxLines: [link(FORM, LINE), link(OTHER_FORM)] });
      await expect(
        service.update(
          USER,
          "cat-1",
          { taxLines: [{ taxFormId: FORM, taxFormLineId: LINE }] },
          { expectedTaxLines: [link(FORM, LINE)] },
        ),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(writes()).toBe(0);
      expect(links.get("cat-1")).toEqual([link(FORM, LINE), link(OTHER_FORM)]);
      // The row is locked before the stored list is compared.
      expect(categories.findOne).toHaveBeenCalledWith(
        expect.objectContaining({ lock: { mode: "pessimistic_write" } }),
      );
    });

    it("applies an AI card's edit when the stored lines are the ones it read", async () => {
      stored({ taxLines: [link(FORM, LINE)] });
      const saved = await service.update(
        USER,
        "cat-1",
        { taxLines: [] },
        { expectedTaxLines: [{ taxFormId: FORM, taxFormLineId: LINE }] },
      );
      expect(saved.taxLines).toEqual([]);
      expect(links.get("cat-1")).toBeUndefined();
    });

    it("trims the copy and stores an empty one as null", async () => {
      expect(
        (
          await service.create(USER, {
            name: "X",
            taxLines: [{ taxFormId: FORM, taxFormCopy: "  2 " }],
          })
        ).taxLines,
      ).toEqual([link(FORM, null, "2")]);
      expect(
        (
          await service.create(USER, {
            name: "X",
            taxLines: [{ taxFormId: FORM, taxFormCopy: "  " }],
          })
        ).taxLines,
      ).toEqual([link(FORM)]);
    });

    it("keeps the lines in the undo entry on both sides", async () => {
      stored({ taxLines: [link(FORM, LINE)] });
      await service.update(USER, "cat-1", {
        taxLines: [{ taxFormId: FORM }, { taxFormId: OTHER_FORM }],
      });
      const [, entry] = record.mock.calls[0];
      expect(entry.beforeData.taxLines).toEqual([link(FORM, LINE)]);
      expect(entry.afterData.taxLines).toEqual([link(FORM), link(OTHER_FORM)]);
    });
  });

  describe("each line's treatment (#3047)", () => {
    const linkInserts = () => sqlCalls("INSERT INTO category_tax_lines");
    const treated = (
      line: CategoryTaxLineRef,
      taxTreatment: TaxTreatment | null,
      taxPercentage: number | null = null,
    ): CategoryTaxLineRef => ({ ...line, taxTreatment, taxPercentage });

    it("starts a line sent without a treatment with the category's", async () => {
      stored({ taxInclude: true, taxTreatment: "CREDIT", taxPercentage: 15 });
      const saved = await service.update(USER, "cat-1", {
        taxLines: [{ taxFormId: FORM, taxFormLineId: LINE }],
      });
      expect(saved.taxLines).toEqual([treated(link(FORM, LINE), "CREDIT", 15)]);
      expect(links.get("cat-1")).toEqual(saved.taxLines);
    });

    it("keeps a stored line's treatment when the request does not name it", async () => {
      stored({
        taxInclude: true,
        taxTreatment: "CREDIT",
        taxLines: [treated(link(FORM, LINE), "DEDUCTIBLE", 30)],
      });
      const saved = await service.update(USER, "cat-1", {
        taxLines: [{ taxFormId: FORM, taxFormLineId: LINE }],
      });
      expect(saved.taxLines).toEqual([
        treated(link(FORM, LINE), "DEDUCTIBLE", 30),
      ]);
    });

    it("claims a percentage sent alone under the treatment the line keeps", async () => {
      stored({
        taxInclude: true,
        taxTreatment: "CREDIT",
        taxLines: [
          treated(link(FORM, LINE), "DEDUCTIBLE", 30),
          treated(link(OTHER_FORM), null),
        ],
      });
      const saved = await service.update(USER, "cat-1", {
        taxLines: [
          { taxFormId: FORM, taxFormLineId: LINE, taxPercentage: 50 },
          { taxFormId: OTHER_FORM, taxPercentage: 20 },
        ],
      });
      expect(saved.taxLines).toEqual([
        treated(link(FORM, LINE), "DEDUCTIBLE", 50),
        // A line following its category claims under the category's.
        treated(link(OTHER_FORM), "CREDIT", 20),
      ]);
    });

    it("refuses a percentage sent alone on a line whose treatment takes none", async () => {
      stored({
        taxInclude: true,
        taxTreatment: "TAX_PAID",
        taxLines: [treated(link(FORM), "TAX_PAID")],
      });
      await expect(
        service.update(USER, "cat-1", {
          taxLines: [{ taxFormId: FORM, taxPercentage: 50 }],
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(writes()).toBe(0);
    });

    it("stores a different treatment on each line", async () => {
      stored({ taxInclude: true, taxTreatment: "DEDUCTIBLE" });
      const saved = await service.update(USER, "cat-1", {
        taxLines: [
          {
            taxFormId: FORM,
            taxFormLineId: LINE,
            taxTreatment: "DEDUCTIBLE",
            taxPercentage: 30,
          },
          { taxFormId: OTHER_FORM, taxTreatment: "INFORMATIONAL" },
        ],
      });
      expect(saved.taxLines).toEqual([
        treated(link(FORM, LINE), "DEDUCTIBLE", 30),
        treated(link(OTHER_FORM), "INFORMATIONAL"),
      ]);
    });

    it("leaves the lines alone when only the category's treatment changes", async () => {
      stored({
        taxInclude: true,
        taxTreatment: "DEDUCTIBLE",
        taxLines: [treated(link(FORM), "DEDUCTIBLE")],
      });
      const saved = await service.update(USER, "cat-1", {
        taxTreatment: "CREDIT",
      });
      expect(saved.taxTreatment).toBe("CREDIT");
      expect(saved.taxLines).toEqual([treated(link(FORM), "DEDUCTIBLE")]);
      expect(linkInserts()).toHaveLength(0);
    });

    it("refuses a line treatment the type does not take, writing nothing", async () => {
      stored({ taxInclude: true, taxTreatment: "DEDUCTIBLE" });
      await expect(
        service.update(USER, "cat-1", {
          taxLines: [{ taxFormId: FORM, taxTreatment: "TAXABLE_INCOME" }],
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(writes()).toBe(0);
      expect(linkInserts()).toHaveLength(0);
    });

    it("refuses a percentage sent beside a line treatment that takes none", async () => {
      stored({ taxInclude: true, taxTreatment: "DEDUCTIBLE" });
      await expect(
        service.update(USER, "cat-1", {
          taxLines: [
            { taxFormId: FORM, taxTreatment: "TAX_PAID", taxPercentage: 50 },
          ],
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(linkInserts()).toHaveLength(0);
    });

    it("drops a stored percentage when the line's treatment changes to one that takes none", async () => {
      stored({
        taxInclude: true,
        taxTreatment: "DEDUCTIBLE",
        taxLines: [treated(link(FORM), "DEDUCTIBLE", 50)],
      });
      const saved = await service.update(USER, "cat-1", {
        taxLines: [{ taxFormId: FORM, taxTreatment: "INFORMATIONAL" }],
      });
      expect(saved.taxLines).toEqual([treated(link(FORM), "INFORMATIONAL")]);
    });

    it("compares an expected list that names no treatment on the rest", async () => {
      stored({
        taxInclude: true,
        taxTreatment: "DEDUCTIBLE",
        taxLines: [treated(link(FORM, LINE), "DEDUCTIBLE", 50)],
      });
      await expect(
        service.update(
          USER,
          "cat-1",
          { taxLines: [] },
          {
            expectedTaxLines: [
              { taxFormId: FORM, taxFormLineId: LINE, requiredTagIds: [] },
            ],
          },
        ),
      ).resolves.toMatchObject({ taxLines: [] });
    });

    it("clears a line treatment a type change leaves unfit", async () => {
      stored({
        taxInclude: true,
        taxTreatment: "DEDUCTIBLE",
        taxLines: [treated(link(FORM), "TAX_PAID")],
      });
      rows.set(
        "salary",
        category({ id: "salary", name: "Salary", categoryType: "income" }),
      );
      treatedLinks = [
        { id: "link-1", category_type: "income", tax_treatment: "TAX_PAID" },
        {
          id: "link-2",
          category_type: "income",
          tax_treatment: "TAXABLE_INCOME",
        },
      ];
      await service.update(USER, "cat-1", { parentId: "salary" });
      const [clear] = sqlCalls("UPDATE category_tax_lines l");
      expect(clear[1]).toEqual([USER, ["link-1"], ["TAX_PAID"]]);
    });

    it("answers with the lines as the clear left them and keeps the descendants' for the undo", async () => {
      stored({
        taxInclude: true,
        taxTreatment: "INFORMATIONAL",
        taxLines: [treated(link(FORM, LINE), "DEDUCTIBLE", 30)],
      });
      rows.set(
        "salary",
        category({ id: "salary", name: "Salary", categoryType: "income" }),
      );
      treatedLinks = [
        {
          id: "link-1",
          category_id: "cat-1",
          name: "Groceries",
          category_type: "income",
          tax_form_id: FORM,
          tax_form_line_id: LINE,
          tax_form_copy: null,
          tax_treatment: "DEDUCTIBLE",
          tax_percentage: "30.00",
        },
        {
          id: "link-2",
          category_id: "dental",
          name: "Dental",
          category_type: "income",
          tax_form_id: OTHER_FORM,
          tax_form_line_id: null,
          tax_form_copy: "2",
          tax_treatment: "CREDIT",
          tax_percentage: "15.00",
        },
      ];

      const saved = await service.update(USER, "cat-1", {
        parentId: "salary",
      });

      expect(saved.taxLines).toEqual([link(FORM, LINE)]);
      // Each category whose lines lost a treatment is named once.
      expect(saved.clearedValues).toEqual([
        {
          categoryId: "cat-1",
          name: "Groceries",
          field: "taxLineTreatment",
          previous: "DEDUCTIBLE",
        },
        {
          categoryId: "dental",
          name: "Dental",
          field: "taxLineTreatment",
          previous: "CREDIT",
        },
      ]);
      const [, entry] = record.mock.calls[0];
      expect(entry.afterData.taxLines).toEqual([link(FORM, LINE)]);
      expect(entry.beforeData.clearedDescendants).toEqual([
        {
          id: "dental",
          field: "taxLineTreatment",
          previous: "CREDIT",
          previousPercentage: 15,
          taxLine: {
            taxFormId: OTHER_FORM,
            taxFormLineId: null,
            taxFormCopy: "2",
          },
        },
      ]);
    });

    it("starts a line added beside a move with the category's treatment as the move leaves it", async () => {
      stored({ taxInclude: true, taxTreatment: "DEDUCTIBLE" });
      rows.set(
        "salary",
        category({ id: "salary", name: "Salary", categoryType: "income" }),
      );
      const saved = await service.update(USER, "cat-1", {
        parentId: "salary",
        taxLines: [{ taxFormId: FORM, taxFormLineId: LINE }],
      });
      expect(links.get("cat-1")).toEqual([link(FORM, LINE)]);
      expect(saved.taxLines).toEqual([link(FORM, LINE)]);
    });
  });

  describe("unticking keeps every field (CT-4)", () => {
    it("changes only taxInclude", async () => {
      stored({
        taxInclude: true,
        taxTreatment: "DEDUCTIBLE",
        taxPercentage: 50,
        taxLines: [link(FORM, LINE, "2"), link(OTHER_FORM)],
      });
      const saved = await service.update(USER, "cat-1", { taxInclude: false });
      expect(saved).toEqual(
        expect.objectContaining({
          taxInclude: false,
          taxTreatment: "DEDUCTIBLE",
          taxPercentage: 50,
          taxLines: [link(FORM, LINE, "2"), link(OTHER_FORM)],
        }),
      );
      expect(links.get("cat-1")).toEqual([
        link(FORM, LINE, "2"),
        link(OTHER_FORM),
      ]);
    });
  });

  describe("a move or type change (CT-1)", () => {
    beforeEach(() => {
      stored({
        taxInclude: true,
        taxTreatment: "TAX_PAID",
        taxLines: [link(FORM)],
      });
      rows.set(
        "salary",
        category({ id: "salary", name: "Salary", categoryType: "income" }),
      );
    });

    it("clears the treatments the new type does not take, with their percentage, and lists them", async () => {
      treatedSubtree = [
        {
          id: "cat-1",
          name: "Groceries",
          category_type: "income",
          tax_treatment: "TAX_PAID",
        },
        {
          id: "child",
          name: "Organic",
          category_type: "income",
          tax_treatment: "DEDUCTIBLE",
        },
        {
          id: "ok",
          name: "Bonus",
          category_type: "income",
          tax_treatment: "TAXABLE_INCOME",
        },
      ];

      const saved = await service.update(USER, "cat-1", { parentId: "salary" });

      expect(saved.taxTreatment).toBeNull();
      expect(saved.taxPercentage).toBeNull();
      // Lines and tick stay (CT-4).
      expect(saved.taxLines).toEqual([link(FORM)]);
      expect(saved.taxInclude).toBe(true);
      expect(saved.clearedValues).toEqual([
        {
          categoryId: "cat-1",
          name: "Groceries",
          field: "taxTreatment",
          previous: "TAX_PAID",
        },
        {
          categoryId: "child",
          name: "Organic",
          field: "taxTreatment",
          previous: "DEDUCTIBLE",
        },
      ]);
      const clears = sqlCalls("UPDATE categories SET tax_treatment = NULL");
      expect(clears.map(([, params]) => params)).toEqual([
        ["cat-1", USER, "TAX_PAID"],
        ["child", USER, "DEDUCTIBLE"],
      ]);
    });

    it("keeps each descendant's cleared treatment and percentage in the undo entry, not its own", async () => {
      treatedSubtree = [
        {
          id: "cat-1",
          name: "Groceries",
          category_type: "income",
          tax_treatment: "TAX_PAID",
        },
        {
          id: "dental",
          name: "Dental",
          category_type: "income",
          tax_treatment: "DEDUCTIBLE",
          tax_percentage: "50.00",
        },
        {
          id: "vision",
          name: "Vision",
          category_type: "income",
          tax_treatment: "INFORMATIONAL",
          tax_percentage: null,
        },
      ];

      await service.update(USER, "cat-1", { parentId: "salary" });

      const [, entry] = record.mock.calls[0];
      // INFORMATIONAL fits income, so Vision is not cleared; the category's
      // own treatment is in its snapshot already.
      expect(entry.beforeData.clearedDescendants).toEqual([
        {
          id: "dental",
          field: "taxTreatment",
          previous: "DEDUCTIBLE",
          previousPercentage: 50,
        },
      ]);
      expect(entry.beforeData.taxTreatment).toBe("TAX_PAID");
      expect(entry.afterData).not.toHaveProperty("clearedDescendants");
    });

    it("adds no cleared list when a move clears nothing below", async () => {
      await service.update(USER, "cat-1", { parentId: "salary" });
      const [, entry] = record.mock.calls[0];
      expect(entry.beforeData).not.toHaveProperty("clearedDescendants");
    });

    it("clears, rather than refuses, the stored treatment a form resends beside the move", async () => {
      treatedSubtree = [
        {
          id: "cat-1",
          name: "Groceries",
          category_type: "income",
          tax_treatment: "TAX_PAID",
        },
      ];
      const saved = await service.update(USER, "cat-1", {
        parentId: "salary",
        taxTreatment: "TAX_PAID",
      });
      expect(saved.taxTreatment).toBeNull();
      expect(saved.clearedValues).toHaveLength(1);
    });

    it("refuses a different misfit treatment beside the move", async () => {
      await expect(
        service.update(USER, "cat-1", {
          parentId: "salary",
          taxTreatment: "DEDUCTIBLE",
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it("keeps a treatment the new type still takes", async () => {
      rows.set("cat-1", category({ taxTreatment: "DEDUCTIBLE" }));
      treatedSubtree = [
        {
          id: "cat-1",
          name: "Groceries",
          category_type: "transfer",
          tax_treatment: "DEDUCTIBLE",
        },
      ];
      const saved = await service.update(USER, "cat-1", { type: "transfer" });
      expect(saved.clearedValues).toEqual([]);
      expect(saved.taxTreatment).toBe("DEDUCTIBLE");
    });
  });

  describe("applyTaxToDescendants", () => {
    const descendant = (id: string, type: CategoryType, over = {}) => ({
      id,
      category_type: type,
      tax_include: false,
      tax_treatment: null,
      tax_percentage: null,
      ...over,
    });

    beforeEach(() => {
      rows.set("cat-1", category());
    });

    /** A line as the source's resent list leaves it: the category's treatment (issue #3047). */
    const deductible50 = (line: CategoryTaxLineRef): CategoryTaxLineRef => ({
      ...line,
      taxTreatment: "DEDUCTIBLE",
      taxPercentage: 50,
    });

    it("copies the tax fields and lines to the descendants the treatment fits, and skips the rest", async () => {
      descendants = [
        descendant("expense-child", "expense"),
        descendant("income-child", "income"),
        descendant("same", "expense", {
          tax_include: true,
          tax_treatment: "DEDUCTIBLE",
          tax_percentage: "50.00",
        }),
      ];
      links.set("same", [
        deductible50(link(FORM, LINE, "2")),
        deductible50(link(OTHER_FORM)),
      ]);
      links.set("expense-child", [link(OTHER_FORM, OTHER_LINE)]);

      const saved = await service.update(USER, "cat-1", {
        taxInclude: true,
        taxTreatment: "DEDUCTIBLE",
        taxPercentage: 50,
        taxLines: [
          { taxFormId: FORM, taxFormLineId: LINE, taxFormCopy: "2" },
          { taxFormId: OTHER_FORM },
        ],
        applyTaxToDescendants: true,
      });

      expect(saved.taxAppliedToDescendants).toEqual({
        changed: 1,
        skippedCategoryIds: ["income-child"],
      });
      const [update] = sqlCalls("SET tax_include = $3");
      expect(update[1]).toEqual([
        USER,
        ["expense-child"],
        true,
        "DEDUCTIBLE",
        50,
      ]);
      expect(links.get("expense-child")).toEqual([
        deductible50(link(FORM, LINE, "2")),
        deductible50(link(OTHER_FORM)),
      ]);
      expect(links.get("income-child")).toBeUndefined();
      // The category itself is saved once, not through the descendant copy.
      expect(manager.save).toHaveBeenCalledTimes(1);
    });

    it("copies an empty treatment to every descendant", async () => {
      descendants = [
        descendant("income-child", "income", {
          tax_include: true,
          tax_treatment: "TAXABLE_INCOME",
        }),
      ];
      const saved = await service.update(USER, "cat-1", {
        taxInclude: false,
        applyTaxToDescendants: true,
      });
      expect(saved.taxAppliedToDescendants).toEqual({
        changed: 1,
        skippedCategoryIds: [],
      });
    });

    it("keeps each changed descendant's old and new fields in the undo entry", async () => {
      descendants = [
        descendant("kid-1", "expense", {
          tax_include: true,
          tax_treatment: "INFORMATIONAL",
        }),
        descendant("kid-2", "expense", {
          tax_include: true,
          tax_treatment: "CREDIT",
          tax_percentage: "15.00",
        }),
        descendant("skipped", "income"),
      ];
      links.set("kid-1", [link(OTHER_FORM, OTHER_LINE, "1")]);
      links.set("kid-2", [link(FORM)]);

      await service.update(USER, "cat-1", {
        taxInclude: true,
        taxTreatment: "DEDUCTIBLE",
        taxPercentage: 50,
        taxLines: [{ taxFormId: FORM, taxFormLineId: LINE, taxFormCopy: "2" }],
        applyTaxToDescendants: true,
      });

      const [, entry] = record.mock.calls[0];
      expect(entry.beforeData.descendantTax).toEqual([
        {
          id: "kid-1",
          taxInclude: true,
          taxTreatment: "INFORMATIONAL",
          taxPercentage: null,
          taxLines: [link(OTHER_FORM, OTHER_LINE, "1")],
        },
        {
          id: "kid-2",
          taxInclude: true,
          taxTreatment: "CREDIT",
          taxPercentage: 15,
          taxLines: [link(FORM)],
        },
      ]);
      const applied = {
        taxInclude: true,
        taxTreatment: "DEDUCTIBLE",
        taxPercentage: 50,
        taxLines: [deductible50(link(FORM, LINE, "2"))],
      };
      expect(entry.afterData.descendantTax).toEqual([
        { id: "kid-1", ...applied },
        { id: "kid-2", ...applied },
      ]);
    });

    it("adds no descendant list to the undo entry when nothing below changed", async () => {
      await service.update(USER, "cat-1", {
        taxInclude: true,
        applyTaxToDescendants: true,
      });
      const [, entry] = record.mock.calls[0];
      expect(entry.beforeData).not.toHaveProperty("descendantTax");
      expect(entry.afterData).not.toHaveProperty("descendantTax");
    });

    it("locks the descendants and reports nothing when not asked", async () => {
      const saved = await service.update(USER, "cat-1", { taxInclude: true });
      expect(saved.taxAppliedToDescendants).toBeUndefined();
      expect(sqlCalls("c.id <> $2")).toHaveLength(0);
    });

    it("writes nothing when every descendant already matches", async () => {
      const saved = await service.update(USER, "cat-1", {
        applyTaxToDescendants: true,
      });
      expect(saved.taxAppliedToDescendants).toEqual({
        changed: 0,
        skippedCategoryIds: [],
      });
      expect(sqlCalls("SET tax_include = $3")).toHaveLength(0);
    });
  });
});
