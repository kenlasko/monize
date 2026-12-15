import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from "@nestjs/common";
import { CategoryToolPrepService } from "./category-tool-prep.service";
import { Category } from "./entities/category.entity";
import { CategoryGroup } from "./entities/category-group.entity";
import { CategoryTaxLine } from "./entities/category-tax-line.entity";
import { TaxForm } from "../tax-forms/entities/tax-form.entity";
import { TaxFormLine } from "../tax-forms/entities/tax-form-line.entity";
import { createScopedDbMocks } from "../test-helpers/scoped-db-testing";
import { categoryCommitRow, categoryPreviewRow } from "./category-tool.types";

jest.mock("../common/db/scoped-db", () =>
  jest.requireActual("../test-helpers/scoped-db-testing").scopedDbMockModule(),
);

describe("CategoryToolPrepService", () => {
  const userId = "user-1";
  const category = (
    id: string,
    name: string,
    extra: Partial<Category> = {},
  ): Category =>
    ({
      id,
      userId,
      name,
      parentId: null,
      description: null,
      icon: null,
      color: null,
      categoryType: "expense",
      autoSign: null,
      isSystem: false,
      categoryGroupId: null,
      budgetMark: null,
      abbreviation: null,
      taxInclude: false,
      taxTreatment: null,
      taxPercentage: null,
      ...extra,
    }) as Category;

  const bills = category("cat-bills", "Bills");
  const business = category("cat-biz", "Business");
  const billsPhone = category("cat-bphone", "Cell Phone", {
    parentId: "cat-bills",
  });
  const bizPhone = category("cat-zphone", "Cell Phone", {
    parentId: "cat-biz",
  });
  const medical = category("cat-med", "Medical", {
    taxInclude: true,
    taxTreatment: "DEDUCTIBLE",
    taxPercentage: 50,
  });
  const salary = category("cat-salary", "Salary", {
    categoryType: "income",
    budgetMark: "REGULAR_INCOME",
    abbreviation: "SAL",
  });

  const t1 = { id: "form-t1", userId, name: "T1 General" } as TaxForm;
  const medLine = {
    id: "line-med",
    userId,
    taxFormId: "form-t1",
    lineNumber: "33099",
    name: "Medical expenses",
  } as TaxFormLine;
  const donLine = {
    id: "line-don",
    userId,
    taxFormId: "form-t1",
    lineNumber: "34900",
    name: "Donations",
  } as TaxFormLine;
  const essentials = {
    id: "grp-ess",
    userId,
    name: "Essentials",
  } as CategoryGroup;

  let service: CategoryToolPrepService;
  let categoryRepo: Record<string, jest.Mock>;
  let storedLines: {
    categoryId: string;
    taxFormId: string;
    taxFormLineId: string | null;
    taxFormCopy: string | null;
    taxTreatment?: string | null;
    taxPercentage?: number | null;
  }[];
  let categoriesService: {
    getUsage: jest.Mock;
    assertReassignTargetFitsFor: jest.Mock;
  };
  let query: jest.Mock;

  beforeEach(() => {
    storedLines = [
      {
        categoryId: "cat-med",
        taxFormId: "form-t1",
        taxFormLineId: "line-med",
        taxFormCopy: null,
      },
    ];
    categoryRepo = {
      find: jest
        .fn()
        .mockResolvedValue([
          bills,
          business,
          billsPhone,
          bizPhone,
          medical,
          salary,
        ]),
      count: jest.fn(
        async ({ where }: { where: { parentId: string } }) =>
          [billsPhone, bizPhone].filter((c) => c.parentId === where.parentId)
            .length,
      ),
    };
    let wanted = "";
    const qb: Record<string, jest.Mock> = {};
    qb.where = jest.fn(() => qb);
    qb.andWhere = jest.fn((_sql: string, params: { name: string }) => {
      wanted = params.name;
      return qb;
    });
    qb.getOne = jest.fn(async () =>
      t1.name.toLowerCase() === wanted.toLowerCase() ? t1 : null,
    );
    const mocks = createScopedDbMocks([
      [Category, categoryRepo],
      [CategoryGroup, { find: jest.fn().mockResolvedValue([essentials]) }],
      [
        CategoryTaxLine,
        {
          find: jest.fn(async () => storedLines),
        },
      ],
      [
        TaxForm,
        {
          createQueryBuilder: jest.fn(() => qb),
          find: jest.fn().mockResolvedValue([t1]),
        },
      ],
      [TaxFormLine, { find: jest.fn().mockResolvedValue([medLine, donLine]) }],
    ]);
    query = mocks.manager.query;
    query.mockImplementation(async (sql: string) => {
      if (sql.includes("FROM tax_forms")) return [{ id: "form-t1" }];
      if (sql.includes("FROM tax_form_lines")) {
        return [
          { id: "line-med", tax_form_id: "form-t1" },
          { id: "line-don", tax_form_id: "form-t1" },
        ];
      }
      // No other holder of an abbreviation.
      return [];
    });
    categoriesService = {
      getUsage: jest.fn().mockResolvedValue({ count: 0, movableCount: 0 }),
      assertReassignTargetFitsFor: jest.fn().mockResolvedValue(undefined),
    };
    service = new CategoryToolPrepService(
      mocks.dataSource as never,
      categoriesService as never,
    );
  });

  describe("create", () => {
    it("previews a subcategory with its parent's type and every attribute", async () => {
      const preview = await service.prepareOne(userId, "create", {
        category: " Internet <b>",
        parent: "bills",
        color: "#112233",
        group: "essentials",
        markAs: "NEED",
        abbreviation: " NET ",
        taxInclude: true,
        addTaxLines: [{ form: "t1 general", line: "33099", copy: "2" }],
      });
      expect(preview).toEqual({
        type: "create_category",
        name: "Internet b",
        parentId: "cat-bills",
        parentName: "Bills",
        categoryType: "expense",
        description: null,
        color: "#112233",
        icon: null,
        autoSign: null,
        categoryGroupId: "grp-ess",
        groupName: "Essentials",
        budgetMark: "NEED",
        abbreviation: "NET",
        taxInclude: true,
        taxTreatment: "DEDUCTIBLE",
        taxPercentage: null,
        taxLines: [
          {
            taxFormId: "form-t1",
            taxFormLineId: "line-med",
            taxFormCopy: "2",
            payeeMode: "any",
            payeeIds: [],
            requiredTagIds: [],
            // An added line given no treatment starts with the category's
            // (issue #3047).
            taxTreatment: "DEDUCTIBLE",
            taxPercentage: null,
          },
        ],
        taxLineNames: [
          { form: "T1 General", line: "33099 Medical expenses", copy: "2" },
        ],
      });
      expect(categoryPreviewRow(preview)).toMatchObject({
        name: "Internet b",
        categoryParent: "Bills",
        categoryGroup: "Essentials",
        categoryBudgetMark: "NEED",
        categoryTaxInclude: true,
      });
    });

    it("refuses a subcategory of another type than its parent's", async () => {
      await expect(
        service.prepareOne(userId, "create", {
          category: "Bonus",
          parent: "Bills",
          type: "income",
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it("refuses a name a sibling already has, ignoring case", async () => {
      await expect(
        service.prepareOne(userId, "create", {
          category: "cell phone",
          parent: "Bills",
        }),
      ).rejects.toThrow(ConflictException);
      await expect(
        service.prepareOne(userId, "create", { category: "BILLS" }),
      ).rejects.toThrow(ConflictException);
    });

    it("refuses a budget mark the type does not take", async () => {
      await expect(
        service.prepareOne(userId, "create", {
          category: "Bonus",
          type: "income",
          markAs: "NEED",
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it("refuses an unknown group with the closest one", async () => {
      await expect(
        service.prepareOne(userId, "create", {
          category: "Rent",
          group: "Esentials",
        }),
      ).rejects.toThrow(/Essentials/);
    });

    it("refuses an abbreviation another category or payee holds", async () => {
      query.mockImplementation(async (sql: string) =>
        sql.includes("FROM categories")
          ? [{ name: "Salary", abbreviation: "SAL" }]
          : [],
      );
      await expect(
        service.prepareOne(userId, "create", {
          category: "Rent",
          abbreviation: "sal",
        }),
      ).rejects.toThrow(ConflictException);
    });
  });

  describe("update", () => {
    it("names a category by its qualified name and refuses a bare shared one", async () => {
      await expect(
        service.prepareOne(userId, "update", {
          category: "Cell Phone",
          color: "#000000",
        }),
      ).rejects.toThrow(/Bills: Cell Phone, Business: Cell Phone/);
      await expect(
        service.prepareOne(userId, "update", {
          category: "Business: Cell Phone",
          color: "#000000",
        }),
      ).resolves.toMatchObject({ categoryId: "cat-zphone", color: "#000000" });
    });

    it("refuses an unknown category with the closest names", async () => {
      await expect(
        service.prepareOne(userId, "update", {
          category: "Medicl",
          color: "#000000",
        }),
      ).rejects.toThrow(NotFoundException);
    });

    it("carries only what changes: group, mark and abbreviation", async () => {
      const preview = await service.prepareOne(userId, "update", {
        category: "Salary",
        group: "Essentials",
        markAs: "REGULAR_INCOME",
        abbreviation: "",
      });
      expect(preview).toEqual({
        type: "update_category",
        categoryId: "cat-salary",
        currentName: "Salary",
        currentParentName: null,
        currentParentId: null,
        currentLeafName: "Salary",
        currentType: "income",
        categoryGroupId: "grp-ess",
        groupName: "Essentials",
        abbreviation: null,
      });
      expect(categoryCommitRow(preview)).toEqual({
        categoryId: "cat-salary",
        categoryGroupId: "grp-ess",
        abbreviation: null,
      });
    });

    it("refuses an edit that changes nothing", async () => {
      await expect(
        service.prepareOne(userId, "update", {
          category: "Salary",
          abbreviation: "SAL",
        }),
      ).rejects.toThrow(/already has these values/);
    });

    it("adds and removes tax form lines and signs the list it read", async () => {
      const preview = await service.prepareOne(userId, "update", {
        category: "Medical",
        removeTaxLines: [{ form: "T1 General" }],
        addTaxLines: [{ form: "T1 General", line: "Donations" }],
      });
      expect(preview).toMatchObject({
        taxLines: [
          {
            taxFormId: "form-t1",
            taxFormLineId: "line-don",
            taxFormCopy: null,
          },
        ],
        expectedTaxLines: [
          {
            taxFormId: "form-t1",
            taxFormLineId: "line-med",
            taxFormCopy: null,
          },
        ],
        addedTaxLines: [
          { form: "T1 General", line: "34900 Donations", copy: null },
        ],
        removedTaxLines: [
          { form: "T1 General", line: "33099 Medical expenses", copy: null },
        ],
      });
      expect(preview).not.toHaveProperty("taxTreatment");
    });

    it("adds a tax form line with its own treatment (#3047)", async () => {
      const preview = await service.prepareOne(userId, "update", {
        category: "Medical",
        addTaxLines: [
          {
            form: "T1 General",
            line: "Donations",
            taxTreatment: "INFORMATIONAL",
          },
        ],
      });
      expect(preview).toMatchObject({
        taxLines: [
          { taxFormLineId: "line-med" },
          { taxFormLineId: "line-don", taxTreatment: "INFORMATIONAL" },
        ],
        addedTaxLines: [
          {
            form: "T1 General",
            line: "34900 Donations",
            copy: null,
            treatment: "INFORMATIONAL",
          },
        ],
      });
    });

    it("refuses an added line's treatment the category's type does not take", async () => {
      await expect(
        service.prepareOne(userId, "update", {
          category: "Medical",
          addTaxLines: [
            {
              form: "T1 General",
              line: "Donations",
              taxTreatment: "TAXABLE_INCOME",
            },
          ],
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it("refuses removing a line the category is not on, and adding one it is on", async () => {
      await expect(
        service.prepareOne(userId, "update", {
          category: "Medical",
          removeTaxLines: [{ form: "T1 General", line: "34900" }],
        }),
      ).rejects.toThrow(/not reported on/);
      await expect(
        service.prepareOne(userId, "update", {
          category: "Medical",
          addTaxLines: [{ form: "T1 General", line: "33099" }],
        }),
      ).rejects.toThrow(/already reported on/);
    });

    it("clears the percentage when the treatment moves away from it", async () => {
      await expect(
        service.prepareOne(userId, "update", {
          category: "Medical",
          taxTreatment: "INFORMATIONAL",
        }),
      ).resolves.toMatchObject({
        taxTreatment: "INFORMATIONAL",
        taxPercentage: null,
      });
    });

    it("moves a category and takes its new parent's type, clearing an unfit mark", async () => {
      await expect(
        service.prepareOne(userId, "update", {
          category: "Salary",
          parent: "Bills",
        }),
      ).resolves.toMatchObject({
        parentId: "cat-bills",
        parentName: "Bills",
        categoryType: "expense",
        budgetMark: null,
      });
    });

    it("shows a line treatment the new type does not take cleared, as the write clears it (#3047)", async () => {
      storedLines = [
        {
          categoryId: "cat-med",
          taxFormId: "form-t1",
          taxFormLineId: "line-med",
          taxFormCopy: null,
          taxTreatment: "CREDIT",
          taxPercentage: 15,
        },
      ];
      const preview = await service.prepareOne(userId, "update", {
        category: "Medical",
        parent: "Salary",
      });
      expect(preview).toMatchObject({
        taxLines: [
          {
            taxFormLineId: "line-med",
            taxTreatment: null,
            taxPercentage: null,
          },
        ],
        expectedTaxLines: [
          {
            taxFormLineId: "line-med",
            taxTreatment: "CREDIT",
            taxPercentage: 15,
          },
        ],
      });
    });

    it("starts a line added beside a move with no treatment the new type does not take (#3047)", async () => {
      const preview = await service.prepareOne(userId, "update", {
        category: "Medical",
        parent: "Salary",
        addTaxLines: [{ form: "T1 General", line: "Donations" }],
      });
      const lines = (preview as { taxLines: unknown[] }).taxLines;
      expect(lines).toEqual([
        expect.objectContaining({
          taxFormLineId: "line-med",
          taxTreatment: null,
        }),
        expect.objectContaining({
          taxFormLineId: "line-don",
          taxTreatment: null,
          taxPercentage: null,
        }),
      ]);
    });

    it("shows a treatment the new type does not take cleared, with its percentage", async () => {
      const preview = await service.prepareOne(userId, "update", {
        category: "Medical",
        parent: "Salary",
      });
      expect(preview).toMatchObject({
        categoryType: "income",
        taxTreatment: null,
        taxPercentage: null,
      });
      expect(preview).not.toHaveProperty("taxInclude");
    });

    it("refuses moving a category under itself or its own subcategory", async () => {
      await expect(
        service.prepareOne(userId, "update", {
          category: "Bills",
          parent: "Bills: Cell Phone",
        }),
      ).rejects.toThrow(/Circular/);
    });

    it("makes a subcategory top-level with an empty parent", async () => {
      await expect(
        service.prepareOne(userId, "update", {
          category: "Bills: Cell Phone",
          parent: "",
          newName: "Phone",
        }),
      ).resolves.toMatchObject({
        parentId: null,
        parentName: null,
        name: "Phone",
      });
    });
  });

  describe("delete", () => {
    it("deletes an unused category", async () => {
      await expect(
        service.prepareOne(userId, "delete", { category: "Medical" }),
      ).resolves.toEqual({
        type: "delete_category",
        categoryId: "cat-med",
        name: "Medical",
        usageCount: 0,
      });
    });

    it("refuses a category with subcategories", async () => {
      await expect(
        service.prepareOne(userId, "delete", { category: "Bills" }),
      ).rejects.toThrow(/subcategories/);
    });

    it("asks where a used category's records go", async () => {
      categoriesService.getUsage.mockResolvedValue({
        count: 4,
        movableCount: 4,
      });
      await expect(
        service.prepareOne(userId, "delete", { category: "Medical" }),
      ).rejects.toThrow(/reassignTo/);
    });

    it("moves a used category's records to another category or to Uncategorized", async () => {
      categoriesService.getUsage.mockResolvedValue({
        count: 4,
        movableCount: 4,
      });
      await expect(
        service.prepareOne(userId, "delete", {
          category: "Medical",
          reassignTo: "Business",
        }),
      ).resolves.toMatchObject({
        usageCount: 4,
        reassignTo: "cat-biz",
        reassignToName: "Business",
      });
      expect(
        categoriesService.assertReassignTargetFitsFor,
      ).toHaveBeenCalledWith(userId, "cat-med", "cat-biz");
      const preview = await service.prepareOne(userId, "delete", {
        category: "Medical",
        reassignTo: "uncategorized",
      });
      expect(categoryCommitRow(preview)).toEqual({
        categoryId: "cat-med",
        reassignTo: "uncategorized",
      });
      expect(categoryPreviewRow(preview)).toMatchObject({
        categoryReassignTo: null,
        categoryUsageCount: 4,
      });
    });

    it("names the records no reassign moves first, even without reassignTo", async () => {
      // Only a budget uses it: asking for reassignTo would not help.
      categoriesService.getUsage.mockResolvedValue({
        count: 1,
        movableCount: 0,
      });
      await expect(
        service.prepareOne(userId, "delete", { category: "Medical" }),
      ).rejects.toThrow(/a reassign does not move/);
    });

    it("refuses a delete a reassign cannot clear", async () => {
      categoriesService.getUsage.mockResolvedValue({
        count: 5,
        movableCount: 4,
      });
      await expect(
        service.prepareOne(userId, "delete", {
          category: "Medical",
          reassignTo: "Business",
        }),
      ).rejects.toThrow(ConflictException);
    });
  });

  it("refuses a name holding the separator, which would read as a path", async () => {
    await expect(
      service.prepareOne(userId, "create", { category: "Bills: Internet" }),
    ).rejects.toThrow(/cannot contain ":"/);
    await expect(
      service.prepareOne(userId, "update", {
        category: "Medical",
        newName: "Health: Medical",
      }),
    ).rejects.toThrow(/cannot contain ":"/);
  });

  it("counts the subcategories a type change re-types", async () => {
    await expect(
      service.prepareOne(userId, "update", {
        category: "Bills",
        type: "income",
      }),
    ).resolves.toMatchObject({
      categoryType: "income",
      subcategoriesRetyped: 1,
    });
  });

  it("shows a cleared group on a subcategory as its parent's", async () => {
    categoryRepo.find.mockResolvedValue([
      bills,
      { ...billsPhone, categoryGroupId: "grp-ess" },
    ]);
    const preview = await service.prepareOne(userId, "update", {
      category: "Bills: Cell Phone",
      group: "",
    });
    expect(categoryPreviewRow(preview)).toMatchObject({
      categoryGroup: null,
      categoryGroupInherited: true,
    });
  });

  it("says a cleared mark takes the parent's only on a subcategory", async () => {
    categoryRepo.find.mockResolvedValue([
      bills,
      { ...billsPhone, budgetMark: "NEED" },
      { ...business, budgetMark: "WANT" },
    ]);
    const child = await service.prepareOne(userId, "update", {
      category: "Bills: Cell Phone",
      markAs: "",
    });
    expect(categoryPreviewRow(child)).toMatchObject({
      categoryBudgetMark: null,
      categoryBudgetMarkInherited: true,
    });
    const top = await service.prepareOne(userId, "update", {
      category: "Business",
      markAs: "",
    });
    expect(categoryPreviewRow(top)).toMatchObject({ categoryBudgetMark: null });
    expect(categoryPreviewRow(top)).not.toHaveProperty(
      "categoryBudgetMarkInherited",
    );
  });

  it("skips a batch row editing inside a subtree another row re-types, in either order", async () => {
    // Setting a mark on "Bills: Cell Phone" and re-typing "Bills" in one
    // batch: the re-type would clear the mark the first card promised.
    const markFirst = await service.prepareMany(userId, "update", [
      { category: "Bills: Cell Phone", markAs: "WANT" },
      { category: "Bills", type: "income" },
    ]);
    expect(markFirst.okIndex).toEqual([0]);
    expect(markFirst.skipped.map((s) => s.index)).toEqual([1]);
    const retypeFirst = await service.prepareMany(userId, "update", [
      { category: "Bills", type: "income" },
      { category: "Bills: Cell Phone", markAs: "WANT" },
    ]);
    expect(retypeFirst.okIndex).toEqual([0]);
    expect(retypeFirst.skipped.map((s) => s.index)).toEqual([1]);
  });

  it("skips a batch row changing the parent another row moves a category under", async () => {
    const result = await service.prepareMany(userId, "update", [
      { category: "Medical", parent: "Business" },
      { category: "Business", type: "income" },
    ]);
    expect(result.okIndex).toEqual([0]);
    expect(result.skipped.map((s) => s.index)).toEqual([1]);
  });

  it("never signs or shows the descendants a type change claims", async () => {
    const preview = await service.prepareOne(userId, "update", {
      category: "Bills",
      type: "income",
    });
    expect(categoryCommitRow(preview)).not.toHaveProperty(
      "retypedDescendantIds",
    );
    expect(categoryPreviewRow(preview)).not.toHaveProperty(
      "retypedDescendantIds",
    );
  });

  it("skips a batch row giving a sibling the name an earlier row gives it", async () => {
    const result = await service.prepareMany(userId, "update", [
      { category: "Medical", newName: "Health" },
      { category: "Salary", newName: "health" },
    ]);
    expect(result.okIndex).toEqual([0]);
    expect(result.skipped.map((s) => s.index)).toEqual([1]);
  });

  it("skips a batch delete of a category an earlier delete moves records to", async () => {
    categoriesService.getUsage.mockResolvedValue({
      count: 2,
      movableCount: 2,
    });
    const result = await service.prepareMany(userId, "delete", [
      { category: "Medical", reassignTo: "Salary" },
      { category: "Salary", reassignTo: "Uncategorized" },
      { category: "Business: Cell Phone", reassignTo: "Salary" },
    ]);
    expect(result.okIndex).toEqual([0, 2]);
    expect(result.skipped.map((s) => s.index)).toEqual([1]);
  });

  it("skips a batch row acting on a category an earlier row acts on", async () => {
    const result = await service.prepareMany(userId, "update", [
      { category: "Medical", color: "#000000" },
      { category: "medical", icon: "pill" },
      { category: "Nope", icon: "x" },
    ]);
    expect(result.okIndex).toEqual([0]);
    expect(result.skipped.map((s) => s.index)).toEqual([1, 2]);
    expect(result.previewRows.map((r) => r.status)).toEqual([
      "ok",
      "error",
      "error",
    ]);
  });
});
