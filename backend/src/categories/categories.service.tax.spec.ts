import { BadRequestException, NotFoundException } from "@nestjs/common";
import { CategoriesService } from "./categories.service";
import { Category } from "./entities/category.entity";
import { CategoryType } from "./category-type.util";
import {
  TAX_TREATMENTS,
  TAX_TREATMENTS_BY_CATEGORY_TYPE,
  TaxTreatment,
} from "./category-tax.types";
import { CATEGORY_TAX_DEFAULTS } from "../test-helpers/category-testing";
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
  let record: jest.Mock;

  beforeEach(() => {
    rows = new Map();
    ownedForms = new Set([FORM, OTHER_FORM]);
    ownedLines = new Map([
      [LINE, FORM],
      [OTHER_LINE, OTHER_FORM],
    ]);
    treatedSubtree = [];
    descendants = [];
    categories = {
      create: jest.fn((data) => ({ ...data })),
      save: jest.fn((data) => Promise.resolve({ id: "new-cat", ...data })),
      findOne: jest.fn(({ where }) =>
        Promise.resolve(rows.get(where.id) ?? null),
      ),
      find: jest.fn(() => Promise.resolve([...rows.values()])),
      createQueryBuilder: jest.fn(),
    };
    const scoped = createScopedDbMocks([[Category, categories]]);
    manager = scoped.manager;
    manager.query.mockImplementation((sql: string, params: unknown[]) => {
      if (sql.includes("FROM tax_forms WHERE id")) {
        return Promise.resolve(
          ownedForms.has(params[0] as string) ? [{ id: params[0] }] : [],
        );
      }
      if (sql.includes("FROM tax_form_lines WHERE id")) {
        const form = ownedLines.get(params[0] as string);
        return Promise.resolve(form ? [{ tax_form_id: form }] : []);
      }
      if (sql.includes("c.tax_treatment IS NOT NULL")) {
        return Promise.resolve(treatedSubtree);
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

  describe("form and line (CT-2)", () => {
    it("accepts a line of the category's form", async () => {
      const saved = await service.create(USER, {
        name: "X",
        taxFormId: FORM,
        taxFormLineId: LINE,
      });
      expect(saved).toEqual(
        expect.objectContaining({ taxFormId: FORM, taxFormLineId: LINE }),
      );
    });

    it("refuses a line of another form before any write", async () => {
      await expect(
        service.create(USER, {
          name: "X",
          taxFormId: FORM,
          taxFormLineId: OTHER_LINE,
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(writes()).toBe(0);
    });

    it("refuses a line with no form", async () => {
      await expect(
        service.create(USER, { name: "X", taxFormLineId: LINE }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it("refuses another owner's form and line with a 404", async () => {
      ownedForms.clear();
      await expect(
        service.create(USER, { name: "X", taxFormId: FORM }),
      ).rejects.toBeInstanceOf(NotFoundException);
      ownedForms.add(FORM);
      ownedLines.clear();
      await expect(
        service.create(USER, {
          name: "X",
          taxFormId: FORM,
          taxFormLineId: LINE,
        }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(writes()).toBe(0);
    });

    it("clears the line when the form changes without a line", async () => {
      rows.set("cat-1", category({ taxFormId: FORM, taxFormLineId: LINE }));
      const saved = await service.update(USER, "cat-1", {
        taxFormId: OTHER_FORM,
      });
      expect(saved.taxFormId).toBe(OTHER_FORM);
      expect(saved.taxFormLineId).toBeNull();
    });

    it("refuses the old line resent beside a changed form", async () => {
      rows.set("cat-1", category({ taxFormId: FORM, taxFormLineId: LINE }));
      await expect(
        service.update(USER, "cat-1", {
          taxFormId: OTHER_FORM,
          taxFormLineId: LINE,
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(writes()).toBe(0);
    });

    it("clears the line with the form", async () => {
      rows.set("cat-1", category({ taxFormId: FORM, taxFormLineId: LINE }));
      const saved = await service.update(USER, "cat-1", { taxFormId: null });
      expect(saved.taxFormId).toBeNull();
      expect(saved.taxFormLineId).toBeNull();
    });

    it("looks nothing up when the stored form and line are resent", async () => {
      rows.set("cat-1", category({ taxFormId: FORM, taxFormLineId: LINE }));
      await service.update(USER, "cat-1", {
        taxFormId: FORM,
        taxFormLineId: LINE,
      });
      expect(sqlCalls("FROM tax_forms WHERE id")).toHaveLength(0);
      expect(sqlCalls("FROM tax_form_lines WHERE id")).toHaveLength(0);
    });

    it("trims the copy and stores an empty one as null", async () => {
      expect(
        (await service.create(USER, { name: "X", taxFormCopy: "  2 " }))
          .taxFormCopy,
      ).toBe("2");
      expect(
        (await service.create(USER, { name: "X", taxFormCopy: "  " }))
          .taxFormCopy ?? null,
      ).toBeNull();
    });
  });

  describe("unticking keeps every field (CT-4)", () => {
    it("changes only taxInclude", async () => {
      rows.set(
        "cat-1",
        category({
          taxInclude: true,
          taxTreatment: "DEDUCTIBLE",
          taxPercentage: 50,
          taxFormId: FORM,
          taxFormLineId: LINE,
          taxFormCopy: "2",
        }),
      );
      const saved = await service.update(USER, "cat-1", { taxInclude: false });
      expect(saved).toEqual(
        expect.objectContaining({
          taxInclude: false,
          taxTreatment: "DEDUCTIBLE",
          taxPercentage: 50,
          taxFormId: FORM,
          taxFormLineId: LINE,
          taxFormCopy: "2",
        }),
      );
    });
  });

  describe("a move or type change (CT-1)", () => {
    beforeEach(() => {
      rows.set(
        "cat-1",
        category({
          taxInclude: true,
          taxTreatment: "TAX_PAID",
          taxFormId: FORM,
        }),
      );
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
      // Form and tick stay (CT-4).
      expect(saved.taxFormId).toBe(FORM);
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
      tax_form_id: null,
      tax_form_line_id: null,
      tax_form_copy: null,
      ...over,
    });

    beforeEach(() => {
      rows.set("cat-1", category());
    });

    it("copies the six fields to the descendants the treatment fits, and skips the rest", async () => {
      descendants = [
        descendant("expense-child", "expense"),
        descendant("income-child", "income"),
        descendant("same", "expense", {
          tax_include: true,
          tax_treatment: "DEDUCTIBLE",
          tax_percentage: "50.00",
          tax_form_id: FORM,
          tax_form_line_id: LINE,
          tax_form_copy: "2",
        }),
      ];

      const saved = await service.update(USER, "cat-1", {
        taxInclude: true,
        taxTreatment: "DEDUCTIBLE",
        taxPercentage: 50,
        taxFormId: FORM,
        taxFormLineId: LINE,
        taxFormCopy: "2",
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
        FORM,
        LINE,
        "2",
      ]);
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
          tax_form_id: OTHER_FORM,
          tax_form_line_id: OTHER_LINE,
          tax_form_copy: "1",
        }),
        descendant("kid-2", "expense", {
          tax_include: true,
          tax_treatment: "CREDIT",
          tax_percentage: "15.00",
          tax_form_id: FORM,
        }),
        descendant("skipped", "income"),
      ];

      await service.update(USER, "cat-1", {
        taxInclude: true,
        taxTreatment: "DEDUCTIBLE",
        taxPercentage: 50,
        taxFormId: FORM,
        taxFormLineId: LINE,
        taxFormCopy: "2",
        applyTaxToDescendants: true,
      });

      const [, entry] = record.mock.calls[0];
      expect(entry.beforeData.descendantTax).toEqual([
        {
          id: "kid-1",
          taxInclude: true,
          taxTreatment: "INFORMATIONAL",
          taxPercentage: null,
          taxFormId: OTHER_FORM,
          taxFormLineId: OTHER_LINE,
          taxFormCopy: "1",
        },
        {
          id: "kid-2",
          taxInclude: true,
          taxTreatment: "CREDIT",
          taxPercentage: 15,
          taxFormId: FORM,
          taxFormLineId: null,
          taxFormCopy: null,
        },
      ]);
      const applied = {
        taxInclude: true,
        taxTreatment: "DEDUCTIBLE",
        taxPercentage: 50,
        taxFormId: FORM,
        taxFormLineId: LINE,
        taxFormCopy: "2",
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
