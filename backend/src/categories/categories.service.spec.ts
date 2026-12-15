import { Test, TestingModule } from "@nestjs/testing";
import { CategoryTaxLine } from "./entities/category-tax-line.entity";
import {
  NotFoundException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from "@nestjs/common";
import { DataSource } from "typeorm";
import { CategoriesService } from "./categories.service";
import { ActionHistoryService } from "../action-history/action-history.service";
import { Category } from "./entities/category.entity";
import { CategoryGroup } from "./entities/category-group.entity";
import { TaxForm } from "../tax-forms/entities/tax-form.entity";
import { TaxFormLine } from "../tax-forms/entities/tax-form-line.entity";
import { Tag } from "../tags/entities/tag.entity";
import { Transaction } from "../transactions/entities/transaction.entity";
import { TransactionSplit } from "../transactions/entities/transaction-split.entity";
import { Payee } from "../payees/entities/payee.entity";
import { ScheduledTransaction } from "../scheduled-transactions/entities/scheduled-transaction.entity";
import { ScheduledTransactionSplit } from "../scheduled-transactions/entities/scheduled-transaction-split.entity";
import { UserPreference } from "../users/entities/user-preference.entity";
import { I18nService } from "nestjs-i18n";
import {
  createScopedDbMocks,
  ManagerMock,
  DataSourceMock,
} from "../test-helpers/scoped-db-testing";
import { CATEGORY_TAX_DEFAULTS } from "../test-helpers/category-testing";

jest.mock("../common/db/scoped-db", () =>
  jest.requireActual("../test-helpers/scoped-db-testing").scopedDbMockModule(),
);

describe("CategoriesService", () => {
  let service: CategoriesService;
  let categoriesRepository: Record<string, jest.Mock>;
  let transactionsRepository: Record<string, jest.Mock>;
  let splitsRepository: Record<string, jest.Mock>;
  let payeesRepository: Record<string, jest.Mock>;
  let scheduledTransactionsRepository: Record<string, jest.Mock>;
  let scheduledSplitsRepository: Record<string, jest.Mock>;
  let preferencesRepository: Record<string, jest.Mock>;
  let mockDataSource: DataSourceMock;
  let txManager: ManagerMock;
  const groupsFind = jest.fn();
  const taxFormsFind = jest.fn();
  const taxFormLinesFind = jest.fn();
  const tagsFind = jest.fn().mockResolvedValue([]);

  const mockCategory: Category = {
    id: "cat-1",
    userId: "user-1",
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
    createdAt: new Date("2025-01-01"),
  };

  const mockChildCategory: Category = {
    id: "cat-2",
    userId: "user-1",
    parentId: "cat-1",
    parent: null,
    children: [],
    name: "Organic",
    description: null,
    icon: null,
    color: null,
    categoryType: "expense",
    autoSign: null,
    isSystem: false,
    ...CATEGORY_TAX_DEFAULTS,
    createdAt: new Date("2025-01-02"),
  };

  const mockSystemCategory: Category = {
    ...mockCategory,
    id: "cat-sys",
    name: "System Category",
    isSystem: true,
  };

  const createMockQueryBuilder = (
    overrides: Record<string, jest.Mock> = {},
  ) => ({
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    leftJoin: jest.fn().mockReturnThis(),
    innerJoin: jest.fn().mockReturnThis(),
    select: jest.fn().mockReturnThis(),
    addSelect: jest.fn().mockReturnThis(),
    groupBy: jest.fn().mockReturnThis(),
    getMany: jest.fn().mockResolvedValue([]),
    getRawMany: jest.fn().mockResolvedValue([]),
    getCount: jest.fn().mockResolvedValue(0),
    update: jest.fn().mockReturnThis(),
    set: jest.fn().mockReturnThis(),
    execute: jest.fn().mockResolvedValue({ affected: 0 }),
    ...overrides,
  });

  beforeEach(async () => {
    categoriesRepository = {
      create: jest
        .fn()
        .mockImplementation((data) => ({ ...data, id: "new-cat" })),
      save: jest
        .fn()
        .mockImplementation((data) => ({ ...data, id: data.id || "new-cat" })),
      findOne: jest.fn(),
      find: jest.fn(),
      remove: jest.fn(),
      count: jest.fn().mockResolvedValue(0),
      update: jest.fn(),
      createQueryBuilder: jest.fn(() => createMockQueryBuilder()),
    };

    transactionsRepository = {
      count: jest.fn().mockResolvedValue(0),
      update: jest.fn().mockResolvedValue({ affected: 0 }),
      createQueryBuilder: jest.fn(() => createMockQueryBuilder()),
    };

    splitsRepository = {
      count: jest.fn().mockResolvedValue(0),
      createQueryBuilder: jest.fn(() => createMockQueryBuilder()),
    };

    payeesRepository = {
      update: jest.fn(),
    };

    scheduledTransactionsRepository = {
      count: jest.fn().mockResolvedValue(0),
      update: jest.fn().mockResolvedValue({ affected: 0 }),
      createQueryBuilder: jest.fn(() => createMockQueryBuilder()),
    };

    scheduledSplitsRepository = {
      createQueryBuilder: jest.fn(() => createMockQueryBuilder()),
    };

    preferencesRepository = {
      findOne: jest.fn().mockResolvedValue(null),
    };

    ({ manager: txManager, dataSource: mockDataSource } = createScopedDbMocks([
      [Category, categoriesRepository],
      [CategoryTaxLine, { find: jest.fn().mockResolvedValue([]) }],
      [Transaction, transactionsRepository],
      [TransactionSplit, splitsRepository],
      [Payee, payeesRepository],
      [ScheduledTransaction, scheduledTransactionsRepository],
      [ScheduledTransactionSplit, scheduledSplitsRepository],
      [UserPreference, preferencesRepository],
      [CategoryGroup, { find: groupsFind }],
      [TaxForm, { find: taxFormsFind }],
      [TaxFormLine, { find: taxFormLinesFind }],
      [Tag, { find: tagsFind }],
    ]));
    // The list's usage counts (`countCategoryUsage`) read raw rows.
    txManager.query.mockResolvedValue([]);
    txManager.update.mockResolvedValue({ affected: 0 });
    txManager.find.mockResolvedValue([]);
    // Mirror real TypeORM: save/remove require an explicit entity target
    // when the value is a plain object (as findOne returns here). Return
    // the data arg (2nd) so a single-arg call yields undefined and fails
    // loudly, matching production's CannotDetermineEntityError.
    txManager.remove.mockImplementation(
      (_target: unknown, entity: unknown) => entity,
    );
    txManager.save.mockImplementation(
      (_target: unknown, data: unknown) => data,
    );
    txManager.createQueryBuilder.mockImplementation((..._args: unknown[]) =>
      createMockQueryBuilder(),
    );

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        CategoriesService,
        { provide: DataSource, useValue: mockDataSource },
        {
          provide: ActionHistoryService,
          useValue: { record: jest.fn().mockResolvedValue(null) },
        },
        {
          provide: I18nService,
          useValue: {
            translate: jest.fn(
              (_key: string, opts?: { defaultValue?: string }) =>
                opts?.defaultValue,
            ),
          },
        },
      ],
    }).compile();

    service = module.get<CategoriesService>(CategoriesService);
  });

  describe("create", () => {
    it("creates a category without parent", async () => {
      const dto = { name: "Food" };
      categoriesRepository.save.mockResolvedValue({
        ...dto,
        id: "new-cat",
        userId: "user-1",
      });

      const result = await service.create("user-1", dto);

      expect(categoriesRepository.create).toHaveBeenCalledWith({
        ...dto,
        categoryType: "expense",
        userId: "user-1",
      });
      expect(categoriesRepository.save).toHaveBeenCalled();
      expect(result.name).toBe("Food");
    });

    it("runs beforeWrite before the INSERT, and a refusal there writes nothing", async () => {
      const order: string[] = [];
      categoriesRepository.save.mockImplementation(() => {
        order.push("save");
        return Promise.resolve({ id: "new-cat", name: "Food" });
      });
      const beforeWrite = jest.fn().mockImplementation(() => {
        order.push("beforeWrite");
        return Promise.resolve();
      });

      await service.create("user-1", { name: "Food" }, { beforeWrite });
      expect(order).toEqual(["beforeWrite", "save"]);
      // The INSERT's own manager: a hook run on any other transaction would
      // take its FOR SHARE locks where the write cannot see them.
      expect(beforeWrite).toHaveBeenCalledWith(txManager);

      categoriesRepository.save.mockClear();
      const refusal = new Error("revoked");
      await expect(
        service.create(
          "user-1",
          { name: "Food" },
          { beforeWrite: jest.fn().mockRejectedValue(refusal) },
        ),
      ).rejects.toBe(refusal);
      expect(categoriesRepository.save).not.toHaveBeenCalled();
    });

    it("creates a subcategory when parentId is specified and parent exists", async () => {
      const dto = { name: "Organic", parentId: "cat-1" };
      categoriesRepository.findOne.mockResolvedValue(mockCategory);
      categoriesRepository.save.mockResolvedValue({
        ...dto,
        id: "new-cat",
        userId: "user-1",
        categoryType: "expense",
      });

      await service.create("user-1", dto);

      expect(categoriesRepository.findOne).toHaveBeenCalledWith({
        where: { id: "cat-1", userId: "user-1" },
        relations: ["children"],
      });
      expect(categoriesRepository.create).toHaveBeenCalledWith({
        ...dto,
        categoryType: "expense",
        userId: "user-1",
      });
    });

    it("gives a subcategory its parent's type when the request names none", async () => {
      const incomeParent = {
        ...mockCategory,
        id: "income-parent",
        categoryType: "income" as const,
      };
      categoriesRepository.findOne.mockResolvedValue(incomeParent);
      categoriesRepository.save.mockImplementation((data) => data);

      await service.create("user-1", {
        name: "Bonus",
        parentId: "income-parent",
      });

      expect(categoriesRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({ categoryType: "income" }),
      );
    });

    it("keeps an explicit autoSign on a subcategory instead of inheriting it like the type", async () => {
      // Contrast with the test above: the type is forced to the parent's
      // value, autoSign is the subcategory's own choice and is never forced.
      const incomeParent = {
        ...mockCategory,
        id: "income-parent",
        categoryType: "income" as const,
        autoSign: true,
      };
      categoriesRepository.findOne.mockResolvedValue(incomeParent);
      categoriesRepository.save.mockImplementation((data) => data);

      const result = await service.create("user-1", {
        name: "Refunds",
        parentId: "income-parent",
        autoSign: false,
      });

      expect(categoriesRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({ categoryType: "income", autoSign: false }),
      );
      expect(result.autoSign).toBe(false);
    });

    it("throws NotFoundException when parent category does not exist", async () => {
      const dto = { name: "Organic", parentId: "nonexistent" };
      categoriesRepository.findOne.mockResolvedValue(null);

      await expect(service.create("user-1", dto)).rejects.toThrow(
        NotFoundException,
      );
    });

    it("throws NotFoundException when parent belongs to different user", async () => {
      const dto = { name: "Organic", parentId: "cat-1" };
      categoriesRepository.findOne.mockResolvedValue(null);

      await expect(service.create("user-1", dto)).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe("category type", () => {
    it("creates a Transfer category from `type`, writing the type alone", async () => {
      categoriesRepository.save.mockImplementation((data) => data);

      await service.create("user-1", { name: "Savings", type: "transfer" });

      expect(categoriesRepository.create).toHaveBeenCalledWith({
        name: "Savings",
        categoryType: "transfer",
        userId: "user-1",
      });
    });

    it("creates an Income category from `type`", async () => {
      categoriesRepository.save.mockImplementation((data) => data);

      await service.create("user-1", { name: "Salary", type: "income" });

      expect(categoriesRepository.create).toHaveBeenCalledWith({
        name: "Salary",
        categoryType: "income",
        userId: "user-1",
      });
    });

    it("gives a subcategory its parent's type, Transfer included", async () => {
      categoriesRepository.findOne.mockResolvedValue({
        ...mockCategory,
        categoryType: "transfer",
      });
      categoriesRepository.save.mockImplementation((data) => data);

      await service.create("user-1", { name: "Brokerage", parentId: "cat-1" });

      expect(categoriesRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({ categoryType: "transfer" }),
      );
    });

    it("refuses a subcategory whose request names another type than its parent's", async () => {
      categoriesRepository.findOne.mockResolvedValue({
        ...mockCategory,
        categoryType: "expense",
      });

      await expect(
        service.create("user-1", {
          name: "Brokerage",
          parentId: "cat-1",
          type: "transfer",
        }),
      ).rejects.toThrow(BadRequestException);
      expect(categoriesRepository.save).not.toHaveBeenCalled();
    });

    it("takes the category-owner lock exclusive before a type change, then writes the type", async () => {
      categoriesRepository.findOne.mockResolvedValue({ ...mockCategory });
      txManager.find.mockResolvedValue([]);
      txManager.query.mockResolvedValue([]);
      categoriesRepository.find.mockResolvedValue([
        { ...mockCategory, categoryType: "expense", parentId: null },
      ]);

      const result = await service.update("user-1", "cat-1", {
        type: "transfer",
      });

      expect(txManager.query.mock.calls[0]).toEqual([
        "SELECT pg_advisory_xact_lock($1::int, hashtext($2))",
        [10, "user-1"],
      ]);
      expect(txManager.save).toHaveBeenCalledWith(
        Category,
        expect.objectContaining({ categoryType: "transfer" }),
      );
      expect(result.categoryType).toBe("transfer");
    });

    it("takes no lock for an edit that cannot change the type", async () => {
      categoriesRepository.findOne.mockResolvedValue({ ...mockCategory });

      await service.update("user-1", "cat-1", { name: "Renamed" });

      expect(txManager.query).not.toHaveBeenCalled();
    });

    it("refuses a change to Transfer while a category row holds the category or a descendant", async () => {
      categoriesRepository.findOne.mockResolvedValue({ ...mockCategory });
      categoriesRepository.find.mockResolvedValue([
        { id: "cat-1", parentId: null, name: "Groceries" },
        { id: "cat-2", parentId: "cat-1", name: "Organic" },
      ]);
      txManager.query.mockImplementation(async (sql: string) =>
        sql.includes("category_held_by_category_row") ? [{ id: "cat-2" }] : [],
      );

      await expect(
        service.update("user-1", "cat-1", { type: "transfer" }),
      ).rejects.toThrow(BadRequestException);
      expect(txManager.save).not.toHaveBeenCalled();
    });

    it("refuses a type change that would strand an investment charge line's category, or a descendant's (INV-CHARGE-004)", async () => {
      // mockCategory is an Expense category; a charge line holds its child.
      categoriesRepository.findOne.mockResolvedValue({ ...mockCategory });
      categoriesRepository.find.mockResolvedValue([
        { id: "cat-1", parentId: null, name: "Groceries" },
        { id: "cat-2", parentId: "cat-1", name: "Organic" },
      ]);
      txManager.query.mockImplementation(async (sql: string) =>
        sql.includes("category_held_as_investment_charge")
          ? [{ id: "cat-2" }]
          : [],
      );

      await expect(
        service.update("user-1", "cat-1", { type: "income" }),
      ).rejects.toMatchObject({
        constructor: BadRequestException,
        message: expect.stringContaining("must stay an Expense category"),
      });
      expect(txManager.save).not.toHaveBeenCalled();
    });

    it("refuses a type change that would strand a distribution's income category", async () => {
      categoriesRepository.findOne.mockResolvedValue({
        ...mockCategory,
        categoryType: "income",
      });
      categoriesRepository.find.mockResolvedValue([
        { id: "cat-1", parentId: null, name: "Dividends" },
      ]);
      txManager.query.mockImplementation(async (sql: string) =>
        sql.includes("category_held_as_investment_income")
          ? [{ id: "cat-1" }]
          : [],
      );

      await expect(
        service.update("user-1", "cat-1", { type: "expense" }),
      ).rejects.toMatchObject({
        constructor: BadRequestException,
        message: expect.stringContaining("must stay an Income category"),
      });
      // An Expense category is never asked whether a charge line holds it.
      expect(
        txManager.query.mock.calls.some(([sql]) =>
          String(sql).includes("category_held_as_investment_charge"),
        ),
      ).toBe(false);
      expect(txManager.save).not.toHaveBeenCalled();
    });

    it("allows a Transfer category to become Income or Expense without asking for holders", async () => {
      categoriesRepository.findOne.mockResolvedValue({
        ...mockCategory,
        categoryType: "transfer",
      });
      txManager.find.mockResolvedValue([]);

      await service.update("user-1", "cat-1", { type: "expense" });

      expect(
        txManager.query.mock.calls.some(([sql]) =>
          String(sql).includes("category_held_by_category_row"),
        ),
      ).toBe(false);
      expect(txManager.save).toHaveBeenCalledWith(
        Category,
        expect.objectContaining({ categoryType: "expense" }),
      );
    });

    it("cascades a type change to every descendant, writing the type", async () => {
      categoriesRepository.findOne.mockResolvedValue({ ...mockCategory });
      txManager.find
        .mockResolvedValueOnce([{ id: "child-1" }])
        .mockResolvedValueOnce([]);

      await service.update("user-1", "cat-1", { type: "income" });

      expect(txManager.update).toHaveBeenCalledWith(
        Category,
        { id: "child-1", userId: "user-1" },
        { categoryType: "income" },
      );
    });

    it("keeps an existing child's own type when only its name changes", async () => {
      // The child, then its parent for the colour and icon walk.
      categoriesRepository.findOne
        .mockResolvedValueOnce({
          ...mockChildCategory,
          categoryType: "income",
        })
        .mockResolvedValueOnce({
          ...mockCategory,
          color: "#112233",
          icon: "x",
        });

      await service.update("user-1", "cat-2", { name: "Renamed" });

      expect(txManager.save).toHaveBeenCalledWith(
        Category,
        expect.objectContaining({ categoryType: "income" }),
      );
    });

    it("lists the transfer categories and counts them in the stats", async () => {
      categoriesRepository.find.mockResolvedValue([]);
      await service.findByCategoryType("user-1", "transfer");
      expect(categoriesRepository.find).toHaveBeenCalledWith({
        where: { userId: "user-1", categoryType: "transfer" },
        order: { name: "ASC" },
      });

      jest.spyOn(service, "findAll").mockResolvedValue([
        { ...mockCategory, categoryType: "income" },
        { ...mockCategory, categoryType: "expense" },
        { ...mockCategory, categoryType: "transfer" },
      ] as never);
      const stats = await service.getStats("user-1");
      expect(stats).toMatchObject({
        incomeCategories: 1,
        expenseCategories: 1,
        transferCategories: 1,
      });
    });

    it("filters the assistant listing by type and names it on every entry", async () => {
      jest.spyOn(service, "findAll").mockResolvedValue([
        { ...mockCategory, id: "e", name: "Food", transactionCount: 1 },
        {
          ...mockCategory,
          id: "t",
          name: "Savings",
          categoryType: "transfer",
          transactionCount: 2,
        },
      ] as never);

      const result = await service.getLlmCategories("user-1", {
        type: "transfer",
      });

      expect(result.categories).toEqual([
        expect.objectContaining({
          id: "t",
          type: "transfer",
        }),
      ]);
      expect(result.categories[0]).not.toHaveProperty("isIncome");
    });
  });

  describe("findAll", () => {
    it("returns empty array when user has no categories", async () => {
      const qb = createMockQueryBuilder({
        getMany: jest.fn().mockResolvedValue([]),
      });
      categoriesRepository.createQueryBuilder.mockReturnValue(qb);

      const result = await service.findAll("user-1");

      expect(result).toEqual([]);
    });

    it("returns categories with transaction counts merged", async () => {
      const categories = [
        { ...mockCategory, id: "cat-1" },
        { ...mockChildCategory, id: "cat-2" },
      ];
      const catQb = createMockQueryBuilder({
        getMany: jest.fn().mockResolvedValue(categories),
      });
      categoriesRepository.createQueryBuilder.mockReturnValue(catQb);

      const directCountsQb = createMockQueryBuilder({
        getRawMany: jest
          .fn()
          .mockResolvedValue([{ categoryId: "cat-1", count: "3" }]),
      });
      const splitCountsQb = createMockQueryBuilder({
        getRawMany: jest
          .fn()
          .mockResolvedValue([{ categoryId: "cat-1", count: "2" }]),
      });
      transactionsRepository.createQueryBuilder.mockReturnValue(directCountsQb);
      splitsRepository.createQueryBuilder.mockReturnValue(splitCountsQb);

      // Every reference the delete refuses for is summed into usageCount.
      txManager.query.mockResolvedValueOnce([{ id: "cat-2", count: 4 }]);

      const result = await service.findAll("user-1", false, {
        withUsage: true,
      });

      expect(result).toHaveLength(2);
      expect(result[0].transactionCount).toBe(5);
      expect(result[1].transactionCount).toBe(0);
      expect(result[0].usageCount).toBe(0);
      expect(result[1].usageCount).toBe(4);
    });

    it("leaves usageCount and its queries out unless the list asks", async () => {
      const catQb = createMockQueryBuilder({
        getMany: jest
          .fn()
          .mockResolvedValue([{ ...mockCategory, id: "cat-1" }]),
      });
      categoriesRepository.createQueryBuilder.mockReturnValue(catQb);
      transactionsRepository.createQueryBuilder.mockReturnValue(
        createMockQueryBuilder({ getRawMany: jest.fn().mockResolvedValue([]) }),
      );
      splitsRepository.createQueryBuilder.mockReturnValue(
        createMockQueryBuilder({ getRawMany: jest.fn().mockResolvedValue([]) }),
      );
      txManager.query.mockClear();

      const result = await service.findAll("user-1");

      expect(result[0]).not.toHaveProperty("usageCount");
      expect(txManager.query).not.toHaveBeenCalled();
    });

    it("filters out system categories by default", async () => {
      const qb = createMockQueryBuilder({
        getMany: jest.fn().mockResolvedValue([]),
      });
      categoriesRepository.createQueryBuilder.mockReturnValue(qb);

      await service.findAll("user-1");

      expect(qb.andWhere).toHaveBeenCalledWith(
        "category.isSystem = :isSystem",
        { isSystem: false },
      );
    });

    it("includes system categories when includeSystem is true", async () => {
      const qb = createMockQueryBuilder({
        getMany: jest.fn().mockResolvedValue([]),
      });
      categoriesRepository.createQueryBuilder.mockReturnValue(qb);

      await service.findAll("user-1", true);

      expect(qb.andWhere).not.toHaveBeenCalled();
    });
  });

  describe("effectiveColor resolution", () => {
    const setupFindAll = (categories: Category[]) => {
      const catQb = createMockQueryBuilder({
        getMany: jest.fn().mockResolvedValue(categories),
      });
      categoriesRepository.createQueryBuilder.mockReturnValue(catQb);
      transactionsRepository.createQueryBuilder.mockReturnValue(
        createMockQueryBuilder(),
      );
      splitsRepository.createQueryBuilder.mockReturnValue(
        createMockQueryBuilder(),
      );
    };

    it("returns own color as effectiveColor when category has explicit color", async () => {
      setupFindAll([{ ...mockCategory, id: "c1", color: "#ef4444" }]);

      const result = await service.findAll("user-1");

      expect((result[0] as any).effectiveColor).toBe("#ef4444");
    });

    it("inherits effectiveColor from parent when child color is null", async () => {
      setupFindAll([
        { ...mockCategory, id: "p1", parentId: null, color: "#3b82f6" },
        { ...mockChildCategory, id: "c1", parentId: "p1", color: null },
      ]);

      const result = await service.findAll("user-1");
      const child = result.find((c) => c.id === "c1");

      expect((child as any).effectiveColor).toBe("#3b82f6");
    });

    it("returns null effectiveColor for top-level category without color", async () => {
      setupFindAll([{ ...mockCategory, id: "c1", color: null }]);

      const result = await service.findAll("user-1");

      expect((result[0] as any).effectiveColor).toBeNull();
    });

    it("child with explicit color overrides parent color", async () => {
      setupFindAll([
        { ...mockCategory, id: "p1", parentId: null, color: "#ef4444" },
        {
          ...mockChildCategory,
          id: "c1",
          parentId: "p1",
          color: "#3b82f6",
        },
      ]);

      const result = await service.findAll("user-1");
      const child = result.find((c) => c.id === "c1");

      expect((child as any).effectiveColor).toBe("#3b82f6");
    });

    it("grandchild inherits color through parent chain", async () => {
      setupFindAll([
        { ...mockCategory, id: "gp", parentId: null, color: "#22c55e" },
        { ...mockCategory, id: "p", parentId: "gp", color: null },
        { ...mockCategory, id: "c", parentId: "p", color: null },
      ]);

      const result = await service.findAll("user-1");
      const grandchild = result.find((c) => c.id === "c");
      const parent = result.find((c) => c.id === "p");

      expect((grandchild as any).effectiveColor).toBe("#22c55e");
      expect((parent as any).effectiveColor).toBe("#22c55e");
    });

    it("grandchild stops at nearest ancestor with explicit color", async () => {
      setupFindAll([
        { ...mockCategory, id: "gp", parentId: null, color: "#ef4444" },
        { ...mockCategory, id: "p", parentId: "gp", color: "#3b82f6" },
        { ...mockCategory, id: "c", parentId: "p", color: null },
      ]);

      const result = await service.findAll("user-1");
      const grandchild = result.find((c) => c.id === "c");

      expect((grandchild as any).effectiveColor).toBe("#3b82f6");
    });

    it("orphaned child returns null effectiveColor when parent not in set", async () => {
      setupFindAll([
        { ...mockCategory, id: "o1", parentId: "missing", color: null },
      ]);

      const result = await service.findAll("user-1");

      expect((result[0] as any).effectiveColor).toBeNull();
    });
  });

  describe("findOne effectiveColor", () => {
    it("resolves effectiveColor from parent via DB lookup", async () => {
      const child = {
        ...mockChildCategory,
        id: "c1",
        parentId: "p1",
        color: null,
      };
      const parent = {
        ...mockCategory,
        id: "p1",
        color: "#ef4444",
        parentId: null,
      };

      categoriesRepository.findOne
        .mockResolvedValueOnce(child) // findOne: load child
        .mockResolvedValueOnce(parent); // findOne: parent chain lookup

      const result = await service.findOne("user-1", "c1");

      expect(result.effectiveColor).toBe("#ef4444");
    });

    it("returns own color as effectiveColor for category with explicit color", async () => {
      const cat = { ...mockCategory, id: "c1", color: "#22c55e" };
      categoriesRepository.findOne.mockResolvedValue(cat);

      const result = await service.findOne("user-1", "c1");

      expect(result.effectiveColor).toBe("#22c55e");
    });

    it("returns null effectiveColor for top-level category without color", async () => {
      categoriesRepository.findOne.mockResolvedValue(mockCategory);

      const result = await service.findOne("user-1", "cat-1");

      expect(result.effectiveColor).toBeNull();
    });

    it("walks multiple parents to find color", async () => {
      const grandchild = {
        ...mockCategory,
        id: "gc",
        parentId: "p",
        color: null,
      };
      const parent = { ...mockCategory, id: "p", parentId: "gp", color: null };
      const grandparent = {
        ...mockCategory,
        id: "gp",
        parentId: null,
        color: "#8b5cf6",
      };

      categoriesRepository.findOne
        .mockResolvedValueOnce(grandchild) // findOne: load grandchild
        .mockResolvedValueOnce(parent) // parent chain: first hop
        .mockResolvedValueOnce(grandparent); // parent chain: second hop

      const result = await service.findOne("user-1", "gc");

      expect(result.effectiveColor).toBe("#8b5cf6");
      // Parent chain lookups must include userId for user isolation
      expect(categoriesRepository.findOne).toHaveBeenNthCalledWith(2, {
        where: { id: "p", userId: "user-1" },
        select: ["id", "color", "icon", "autoSign", "parentId"],
      });
      expect(categoriesRepository.findOne).toHaveBeenNthCalledWith(3, {
        where: { id: "gp", userId: "user-1" },
        select: ["id", "color", "icon", "autoSign", "parentId"],
      });
    });
  });

  describe("effective auto-sign resolution", () => {
    const setupFindAll = (categories: Category[]) => {
      const catQb = createMockQueryBuilder({
        getMany: jest.fn().mockResolvedValue(categories),
      });
      categoriesRepository.createQueryBuilder.mockReturnValue(catQb);
      transactionsRepository.createQueryBuilder.mockReturnValue(
        createMockQueryBuilder(),
      );
      splitsRepository.createQueryBuilder.mockReturnValue(
        createMockQueryBuilder(),
      );
    };

    it("treats a root with no explicit value as on", async () => {
      setupFindAll([{ ...mockCategory, id: "r", autoSign: null }]);

      const result = await service.findAll("user-1");

      expect((result[0] as any).effectiveAutoSign).toBe(true);
      expect(result[0].autoSign).toBeNull();
    });

    it("inherits an explicit off from the parent when the child has none", async () => {
      setupFindAll([
        { ...mockCategory, id: "r", parentId: null, autoSign: false },
        { ...mockChildCategory, id: "c", parentId: "r", autoSign: null },
      ]);

      const result = await service.findAll("user-1");
      const child = result.find((c) => c.id === "c");

      expect((child as any).effectiveAutoSign).toBe(false);
      // The stored value is untouched; only the computed one is inherited.
      expect(child!.autoSign).toBeNull();
    });

    it("lets a child's explicit on win over its parent's off", async () => {
      setupFindAll([
        { ...mockCategory, id: "r", parentId: null, autoSign: false },
        { ...mockChildCategory, id: "c", parentId: "r", autoSign: true },
      ]);

      const result = await service.findAll("user-1");
      const child = result.find((c) => c.id === "c");

      expect((child as any).effectiveAutoSign).toBe(true);
      expect(child!.autoSign).toBe(true);
    });

    it("inherits through several levels with no explicit value", async () => {
      setupFindAll([
        { ...mockCategory, id: "r", parentId: null, autoSign: false },
        { ...mockCategory, id: "p", parentId: "r", autoSign: null },
        { ...mockCategory, id: "g", parentId: "p", autoSign: null },
      ]);

      const result = await service.findAll("user-1");

      expect((result.find((c) => c.id === "p") as any).effectiveAutoSign).toBe(
        false,
      );
      expect((result.find((c) => c.id === "g") as any).effectiveAutoSign).toBe(
        false,
      );
    });

    it("stops at the nearest explicit value", async () => {
      setupFindAll([
        { ...mockCategory, id: "r", parentId: null, autoSign: false },
        { ...mockCategory, id: "p", parentId: "r", autoSign: null },
        { ...mockCategory, id: "g", parentId: "p", autoSign: true },
      ]);

      const result = await service.findAll("user-1");

      expect((result.find((c) => c.id === "g") as any).effectiveAutoSign).toBe(
        true,
      );
      expect((result.find((c) => c.id === "p") as any).effectiveAutoSign).toBe(
        false,
      );
    });

    it("treats an orphaned child with no explicit value as on", async () => {
      setupFindAll([
        { ...mockCategory, id: "o", parentId: "missing", autoSign: null },
      ]);

      const result = await service.findAll("user-1");

      expect((result[0] as any).effectiveAutoSign).toBe(true);
    });
  });

  describe("findOne effectiveAutoSign", () => {
    it("resolves effectiveAutoSign from parent via DB lookup", async () => {
      const child = { ...mockChildCategory, id: "c1", parentId: "p1" };
      const parent = {
        ...mockCategory,
        id: "p1",
        parentId: null,
        autoSign: false,
      };
      categoriesRepository.findOne
        .mockResolvedValueOnce(child) // findOne: load child
        .mockResolvedValueOnce(parent); // findOne: parent chain lookup

      const result = await service.findOne("user-1", "c1");

      expect(result.effectiveAutoSign).toBe(false);
      expect(result.autoSign).toBeNull();
    });

    it("keeps walking for autoSign after colour and icon are resolved", async () => {
      const child = {
        ...mockChildCategory,
        id: "c1",
        parentId: "p1",
        color: "#ef4444",
        icon: "cart",
        autoSign: null,
      };
      const parent = {
        ...mockCategory,
        id: "p1",
        parentId: null,
        autoSign: false,
      };
      categoriesRepository.findOne
        .mockResolvedValueOnce(child)
        .mockResolvedValueOnce(parent);

      const result = await service.findOne("user-1", "c1");

      expect(result.effectiveAutoSign).toBe(false);
      expect(categoriesRepository.findOne).toHaveBeenNthCalledWith(2, {
        where: { id: "p1", userId: "user-1" },
        select: ["id", "color", "icon", "autoSign", "parentId"],
      });
    });

    it("returns the category's own explicit value without walking up", async () => {
      const child = {
        ...mockChildCategory,
        id: "c1",
        parentId: "p1",
        color: "#ef4444",
        icon: "cart",
        autoSign: false,
      };
      categoriesRepository.findOne.mockResolvedValueOnce(child);

      const result = await service.findOne("user-1", "c1");

      expect(result.effectiveAutoSign).toBe(false);
      expect(categoriesRepository.findOne).toHaveBeenCalledTimes(1);
    });

    it("defaults to on for a root with no explicit value", async () => {
      categoriesRepository.findOne.mockResolvedValue(mockCategory);

      const result = await service.findOne("user-1", "cat-1");

      expect(result.effectiveAutoSign).toBe(true);
    });

    it("defaults to on when no ancestor sets a value", async () => {
      categoriesRepository.findOne
        .mockResolvedValueOnce({ ...mockChildCategory, id: "c1" })
        .mockResolvedValueOnce({ ...mockCategory, id: "cat-1" });

      const result = await service.findOne("user-1", "c1");

      expect(result.effectiveAutoSign).toBe(true);
    });
  });

  describe("inherited icons", () => {
    it("carries a parent's icon down to a child that sets none", async () => {
      const child = { ...mockCategory, id: "c1", parentId: "p1", icon: null };
      const parent = {
        ...mockCategory,
        id: "p1",
        parentId: null,
        icon: "shopping-cart",
      };
      categoriesRepository.findOne
        .mockResolvedValueOnce(child)
        .mockResolvedValueOnce(parent);

      const result = await service.findOne("user-1", "c1");

      expect(result.effectiveIcon).toBe("shopping-cart");
      // The child's own column is untouched -- inheritance is a read-time
      // resolution, not a write.
      expect(result.icon).toBeNull();
    });

    it("lets a child's own icon win over its parent's", async () => {
      const child = { ...mockCategory, id: "c1", parentId: "p1", icon: "home" };
      categoriesRepository.findOne.mockResolvedValueOnce(child);

      const result = await service.findOne("user-1", "c1");

      expect(result.effectiveIcon).toBe("home");
    });

    it("resolves icon and colour in a single walk up the ancestry", async () => {
      // The two attributes can come from different ancestors, and the walk
      // stops only once neither is still outstanding.
      const grandchild = {
        ...mockCategory,
        id: "gc",
        parentId: "p",
        color: null,
        icon: null,
      };
      const parent = {
        ...mockCategory,
        id: "p",
        parentId: "gp",
        color: null,
        icon: "tag",
      };
      const grandparent = {
        ...mockCategory,
        id: "gp",
        parentId: null,
        color: "#8b5cf6",
        icon: null,
      };
      categoriesRepository.findOne
        .mockResolvedValueOnce(grandchild)
        .mockResolvedValueOnce(parent)
        .mockResolvedValueOnce(grandparent);

      const result = await service.findOne("user-1", "gc");

      expect(result.effectiveIcon).toBe("tag");
      expect(result.effectiveColor).toBe("#8b5cf6");
    });

    it("inherits icons down a list in one pass", async () => {
      const parent = {
        ...mockCategory,
        id: "p1",
        parentId: null,
        icon: "home",
        color: null,
      };
      const child = {
        ...mockCategory,
        id: "c1",
        parentId: "p1",
        icon: null,
        color: null,
      };
      const ownIcon = {
        ...mockCategory,
        id: "c2",
        parentId: "p1",
        icon: "car",
        color: null,
      };
      categoriesRepository.find.mockResolvedValue([parent, child, ownIcon]);

      const result = await service.findByType("user-1", false);

      expect(result.map((c) => c.effectiveIcon)).toEqual([
        "home",
        "home",
        "car",
      ]);
    });
  });

  describe("getTree", () => {
    it("builds hierarchical tree from flat categories", async () => {
      const parent = { ...mockCategory, id: "p1", parentId: null };
      const child = { ...mockChildCategory, id: "c1", parentId: "p1" };
      const catQb = createMockQueryBuilder({
        getMany: jest.fn().mockResolvedValue([parent, child]),
      });
      categoriesRepository.createQueryBuilder.mockReturnValue(catQb);
      transactionsRepository.createQueryBuilder.mockReturnValue(
        createMockQueryBuilder(),
      );
      splitsRepository.createQueryBuilder.mockReturnValue(
        createMockQueryBuilder(),
      );

      const result = await service.getTree("user-1");

      expect(result).toHaveLength(1);
      expect(result[0].id).toBe("p1");
      expect(result[0].children).toHaveLength(1);
      expect(result[0].children[0].id).toBe("c1");
    });

    it("treats orphaned children as roots", async () => {
      const orphan = {
        ...mockChildCategory,
        id: "o1",
        parentId: "missing-parent",
      };
      const catQb = createMockQueryBuilder({
        getMany: jest.fn().mockResolvedValue([orphan]),
      });
      categoriesRepository.createQueryBuilder.mockReturnValue(catQb);
      transactionsRepository.createQueryBuilder.mockReturnValue(
        createMockQueryBuilder(),
      );
      splitsRepository.createQueryBuilder.mockReturnValue(
        createMockQueryBuilder(),
      );

      const result = await service.getTree("user-1");

      expect(result).toHaveLength(1);
      expect(result[0].id).toBe("o1");
    });

    it("returns empty array when no categories exist", async () => {
      const catQb = createMockQueryBuilder({
        getMany: jest.fn().mockResolvedValue([]),
      });
      categoriesRepository.createQueryBuilder.mockReturnValue(catQb);

      const result = await service.getTree("user-1");

      expect(result).toEqual([]);
    });
  });

  describe("findByType", () => {
    it("returns income categories", async () => {
      const incomeCategories = [
        { ...mockCategory, categoryType: "income" as const, name: "Salary" },
      ];
      categoriesRepository.find.mockResolvedValue(incomeCategories);

      const result = await service.findByType("user-1", true);

      expect(categoriesRepository.find).toHaveBeenCalledWith({
        where: { userId: "user-1", categoryType: "income" },
        order: { name: "ASC" },
      });
      expect(result).toEqual(
        incomeCategories.map((c) => ({
          ...c,
          effectiveColor: null,
          effectiveIcon: null,
        })),
      );
    });

    it("returns expense categories", async () => {
      categoriesRepository.find.mockResolvedValue([mockCategory]);

      const result = await service.findByType("user-1", false);

      expect(categoriesRepository.find).toHaveBeenCalledWith({
        where: { userId: "user-1", categoryType: "expense" },
        order: { name: "ASC" },
      });
      expect(result).toEqual([
        { ...mockCategory, effectiveColor: null, effectiveIcon: null },
      ]);
    });
  });

  describe("getLlmCategories", () => {
    const expense1 = {
      ...mockCategory,
      id: "c1",
      name: "Food",
      parentId: null,
      transactionCount: 5,
    } as any;
    const expense2 = {
      ...mockCategory,
      id: "c2",
      name: "Groceries",
      parentId: "c1",
      transactionCount: 3,
    } as any;
    const expense3 = {
      ...mockCategory,
      id: "c3",
      name: "Rent",
      parentId: null,
      transactionCount: 1,
    } as any;
    const income1 = {
      ...mockCategory,
      id: "c4",
      name: "Salary",
      parentId: null,
      categoryType: "income",
      transactionCount: 2,
    } as any;

    const allCategories = [expense1, expense2, expense3, income1];

    const stubFindAll = () => {
      jest.spyOn(service, "findAll").mockResolvedValue(allCategories as any);
    };

    it("defaults to type='all' and no search", async () => {
      stubFindAll();

      const result = await service.getLlmCategories("user-1");

      expect(result.totalCount).toBe(4);
      const names = result.categories.map((c) => c.name);
      expect(names).toContain("Food");
      expect(names).toContain("Groceries");
      expect(names).toContain("Rent");
      expect(names).toContain("Salary");
    });

    it("includes parentName for subcategories", async () => {
      stubFindAll();

      const result = await service.getLlmCategories("user-1");

      const groceries = result.categories.find((c) => c.name === "Groceries");
      expect(groceries?.parentName).toBe("Food");
      const food = result.categories.find((c) => c.name === "Food");
      expect(food?.parentName).toBeNull();
    });

    it("gives each category the qualified name other tools accept", async () => {
      // `name` alone is ambiguous the moment two parents share a child name,
      // and this list is where the model learns what to type.
      stubFindAll();

      const result = await service.getLlmCategories("user-1");

      const groceries = result.categories.find((c) => c.name === "Groceries");
      expect(groceries?.qualifiedName).toBe("Food: Groceries");
      const food = result.categories.find((c) => c.name === "Food");
      expect(food?.qualifiedName).toBe("Food");
    });

    it("filters by expense type", async () => {
      stubFindAll();

      const result = await service.getLlmCategories("user-1", {
        type: "expense",
      });

      expect(result.totalCount).toBe(3);
      expect(result.categories.every((c) => c.type === "expense")).toBe(true);
    });

    it("filters by income type", async () => {
      stubFindAll();

      const result = await service.getLlmCategories("user-1", {
        type: "income",
      });

      expect(result.totalCount).toBe(1);
      expect(result.categories[0].name).toBe("Salary");
    });

    it("search includes matched subcategory's parent", async () => {
      stubFindAll();

      const result = await service.getLlmCategories("user-1", {
        search: "groceries",
      });

      const names = result.categories.map((c) => c.name);
      expect(names).toEqual(expect.arrayContaining(["Food", "Groceries"]));
      expect(names).not.toContain("Rent");
    });

    it("search ignores punctuation in the query", async () => {
      stubFindAll();

      const result = await service.getLlmCategories("user-1", {
        search: "r.e.n.t",
      });

      expect(result.categories.map((c) => c.name)).toEqual(["Rent"]);
    });

    it("search is case-insensitive", async () => {
      stubFindAll();

      const result = await service.getLlmCategories("user-1", {
        search: "RENT",
      });

      expect(result.categories.map((c) => c.name)).toEqual(["Rent"]);
    });
  });

  describe("getLlmCategories classification fields", () => {
    const base = {
      ...mockCategory,
      parentId: null,
      transactionCount: 0,
      effectiveCategoryGroupId: null,
      effectiveCategoryGroupName: null,
      effectiveBudgetMark: null,
    } as any;

    it("names the effective group, flags an inherited one and carries mark and abbreviation", async () => {
      const parent = {
        ...base,
        id: "p",
        name: "Home",
        categoryGroupId: "g1",
        effectiveCategoryGroupId: "g1",
        effectiveCategoryGroupName: "Essentials",
        effectiveBudgetMark: "NEED",
        budgetMark: "NEED",
        abbreviation: "HM",
      };
      const child = {
        ...base,
        id: "c",
        name: "Rent",
        parentId: "p",
        effectiveCategoryGroupId: "g1",
        effectiveCategoryGroupName: "Essentials",
        effectiveBudgetMark: "NEED",
      };
      jest.spyOn(service, "findAll").mockResolvedValue([parent, child]);

      const { categories } = await service.getLlmCategories("user-1");

      const home = categories.find((c) => c.name === "Home")!;
      expect(home).toMatchObject({
        group: "Essentials",
        groupInherited: false,
        budgetMark: "NEED",
        abbreviation: "HM",
      });
      expect(home.tax).toBeUndefined();
      const rent = categories.find((c) => c.name === "Rent")!;
      expect(rent).toMatchObject({ group: "Essentials", groupInherited: true });
    });

    it("resolves every tax form and line to names, not ids", async () => {
      const taxed = {
        ...base,
        id: "t",
        name: "Donations",
        taxInclude: true,
        taxTreatment: "CREDIT",
        taxPercentage: null,
        taxLines: [
          {
            taxFormId: "f1",
            taxFormLineId: "l1",
            taxFormCopy: "A",
            requiredTagIds: ["tag-family", "tag-gone"],
            taxTreatment: null,
            taxPercentage: null,
            payeeMode: "only",
            payeeIds: ["payee-cross"],
          },
          {
            taxFormId: "f1",
            taxFormLineId: null,
            taxFormCopy: null,
            requiredTagIds: [],
            taxTreatment: "INFORMATIONAL",
            taxPercentage: null,
            payeeMode: "any",
            payeeIds: [],
          },
        ],
      };
      txManager.query.mockImplementation(async (sql: string) =>
        sql.includes("FROM payees")
          ? [{ id: "payee-cross", name: "Red Cross" }]
          : [],
      );
      jest.spyOn(service, "findAll").mockResolvedValue([taxed]);
      taxFormsFind.mockResolvedValue([{ id: "f1", name: "T1" }]);
      taxFormLinesFind.mockResolvedValue([
        { id: "l1", lineNumber: "34900", name: "Donations" },
      ]);
      tagsFind.mockResolvedValue([{ id: "tag-family", name: "Family" }]);

      const { categories } = await service.getLlmCategories("user-1");

      expect(categories[0].tax).toEqual({
        include: true,
        treatment: "CREDIT",
        percentage: null,
        lines: [
          {
            form: "T1",
            line: "34900 Donations",
            copy: "A",
            requiredTags: ["Family"],
            treatment: "CREDIT",
            percentage: null,
            payeeMode: "only",
            payees: ["Red Cross"],
          },
          {
            form: "T1",
            line: null,
            copy: null,
            requiredTags: [],
            treatment: "INFORMATIONAL",
            percentage: null,
          },
        ],
      });
      expect(JSON.stringify(categories)).not.toContain("f1");
      expect(JSON.stringify(categories)).not.toContain("tag-family");
      expect(JSON.stringify(categories)).not.toContain("payee-cross");
    });
  });

  describe("resolveCategoryGroupNames", () => {
    beforeEach(() => {
      groupsFind.mockResolvedValue([
        { id: "g1", name: "Essentials" },
        { id: "g2", name: "Fun" },
      ]);
    });

    it("matches case-insensitively and maps No group to none", async () => {
      await expect(
        service.resolveCategoryGroupNames("user-1", [
          " essentials ",
          "FUN",
          "no group",
          "Fun",
        ]),
      ).resolves.toEqual(["g1", "g2", "none"]);
    });

    it("refuses an unknown name without listing the user's groups", async () => {
      const err = await service
        .resolveCategoryGroupNames("user-1", ["Nope"])
        .catch((e) => e);
      expect(err).toBeInstanceOf(BadRequestException);
      expect(err.message).toContain('"Nope"');
      expect(err.message).not.toContain("Essentials");
    });
  });

  describe("findOne", () => {
    it("returns category when found and belongs to user", async () => {
      categoriesRepository.findOne.mockResolvedValue(mockCategory);

      const result = await service.findOne("user-1", "cat-1");

      expect(result).toEqual({
        ...mockCategory,
        effectiveColor: null,
        effectiveIcon: null,
        effectiveAutoSign: true,
        effectiveCategoryGroupId: null,
        effectiveCategoryGroupName: null,
        effectiveBudgetMark: null,
      });
      expect(categoriesRepository.findOne).toHaveBeenCalledWith({
        where: { id: "cat-1", userId: "user-1" },
        relations: ["children"],
      });
    });

    it("throws NotFoundException when category not found", async () => {
      categoriesRepository.findOne.mockResolvedValue(null);

      await expect(service.findOne("user-1", "nonexistent")).rejects.toThrow(
        NotFoundException,
      );
    });

    it("throws NotFoundException when category belongs to different user", async () => {
      categoriesRepository.findOne.mockResolvedValue(null);

      await expect(service.findOne("user-1", "cat-1")).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe("update", () => {
    it("updates category fields", async () => {
      categoriesRepository.findOne.mockResolvedValue({ ...mockCategory });
      categoriesRepository.save.mockImplementation((data) => data);
      categoriesRepository.find.mockResolvedValue([]); // no children to cascade

      const result = await service.update("user-1", "cat-1", {
        name: "Updated Name",
        description: "New desc",
        icon: "cart",
        color: "#FF5733",
        type: "income",
      });

      expect(result.name).toBe("Updated Name");
      expect(result.description).toBe("New desc");
      expect(result.icon).toBe("cart");
      expect(result.color).toBe("#FF5733");
      expect(result.categoryType).toBe("income");
      expect(result).not.toHaveProperty("isIncome");
    });

    it("updates parentId when provided", async () => {
      const parentCat = { ...mockCategory, id: "parent-1" };
      categoriesRepository.findOne
        .mockResolvedValueOnce({ ...mockCategory })
        .mockResolvedValueOnce(parentCat)
        .mockResolvedValueOnce(parentCat);
      categoriesRepository.find.mockResolvedValue([
        { id: "cat-1", parentId: null },
        { id: "parent-1", parentId: null },
      ]);
      categoriesRepository.save.mockImplementation((data) => data);

      const result = await service.update("user-1", "cat-1", {
        parentId: "parent-1",
      });

      expect(result.parentId).toBe("parent-1");
    });

    it("inherits the type from the parent when parentId is set on update", async () => {
      const incomeParent = {
        ...mockCategory,
        id: "income-parent",
        categoryType: "income" as const,
      };
      categoriesRepository.findOne
        .mockResolvedValueOnce({ ...mockCategory })
        .mockResolvedValueOnce(incomeParent)
        .mockResolvedValueOnce(incomeParent);
      categoriesRepository.find.mockResolvedValue([
        { id: "cat-1", parentId: null },
        { id: "income-parent", parentId: null },
      ]);
      categoriesRepository.save.mockImplementation((data) => data);

      const result = await service.update("user-1", "cat-1", {
        parentId: "income-parent",
      });

      expect(result.categoryType).toBe("income");
    });

    it("throws BadRequestException for system categories", async () => {
      categoriesRepository.findOne.mockResolvedValue({ ...mockSystemCategory });

      await expect(
        service.update("user-1", "cat-sys", { name: "Renamed" }),
      ).rejects.toThrow(BadRequestException);
    });

    it("throws BadRequestException when setting parentId to self", async () => {
      categoriesRepository.findOne.mockResolvedValue({ ...mockCategory });

      await expect(
        service.update("user-1", "cat-1", { parentId: "cat-1" }),
      ).rejects.toThrow(BadRequestException);
    });

    it("throws BadRequestException for circular parent reference", async () => {
      // Setup: cat-1 -> cat-2 -> cat-3, and we try to set cat-1's parent to cat-3
      // This would create: cat-1 -> cat-3 -> cat-2 -> cat-1 (cycle)
      const cat3 = { ...mockCategory, id: "cat-3" };
      categoriesRepository.findOne
        .mockResolvedValueOnce({ ...mockCategory, id: "cat-1" }) // findOne: load cat-1
        .mockResolvedValueOnce(cat3); // findOne: validate cat-3 exists
      categoriesRepository.find.mockResolvedValue([
        { id: "cat-1", parentId: null },
        { id: "cat-2", parentId: "cat-1" },
        { id: "cat-3", parentId: "cat-2" },
      ]);

      await expect(
        service.update("user-1", "cat-1", { parentId: "cat-3" }),
      ).rejects.toThrow("Circular parent reference detected");
    });

    it("throws NotFoundException when category does not exist", async () => {
      categoriesRepository.findOne.mockResolvedValue(null);

      await expect(
        service.update("user-1", "cat-1", { name: "New" }),
      ).rejects.toThrow(NotFoundException);
    });

    it("does not overwrite fields that are not in the dto", async () => {
      const original = {
        ...mockCategory,
        name: "Original",
        description: "Keep me",
      };
      categoriesRepository.findOne.mockResolvedValue(original);
      categoriesRepository.save.mockImplementation((data) => data);

      const result = await service.update("user-1", "cat-1", {
        name: "Changed",
      });

      expect(result.name).toBe("Changed");
      expect(result.description).toBe("Keep me");
    });

    it("cascades a type change to descendant subcategories", async () => {
      // Parent category changing from Expense to Income
      categoriesRepository.findOne.mockResolvedValue({
        ...mockCategory,
      });
      categoriesRepository.save.mockImplementation((data) => data);

      // The cascade runs inside the update transaction via the transaction
      // manager. First call: direct children of cat-1; subsequent calls:
      // grandchildren (none).
      const manager = txManager;
      manager.find
        .mockResolvedValueOnce([{ id: "child-1" }, { id: "child-2" }])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([]);

      await service.update("user-1", "cat-1", { type: "income" });

      expect(manager.update).toHaveBeenCalledWith(
        Category,
        { id: "child-1", userId: "user-1" },
        { categoryType: "income" },
      );
      expect(manager.update).toHaveBeenCalledWith(
        Category,
        { id: "child-2", userId: "user-1" },
        { categoryType: "income" },
      );
    });

    it("does not cascade when the type is not changed", async () => {
      categoriesRepository.findOne.mockResolvedValue({
        ...mockCategory,
      });

      await service.update("user-1", "cat-1", { name: "Renamed" });

      // update should not be called for children
      expect(txManager.update).not.toHaveBeenCalled();
    });

    it("stores a child's explicit autoSign instead of forcing it like the type", async () => {
      const parentCat = {
        ...mockCategory,
        id: "cat-1",
        autoSign: false,
      };
      categoriesRepository.findOne
        .mockResolvedValueOnce({ ...mockChildCategory, autoSign: null }) // load child
        .mockResolvedValueOnce(parentCat) // child's ancestor walk
        .mockResolvedValueOnce(parentCat); // update: load parent for the type
      categoriesRepository.save.mockImplementation((data) => data);

      const result = await service.update("user-1", "cat-2", {
        autoSign: true,
      });

      expect(result.autoSign).toBe(true);
      expect(txManager.save).toHaveBeenCalledWith(
        Category,
        expect.objectContaining({ id: "cat-2", autoSign: true }),
      );
    });

    it("does not cascade an autoSign change to descendants", async () => {
      categoriesRepository.findOne.mockResolvedValue({
        ...mockCategory,
        autoSign: null,
      });

      const result = await service.update("user-1", "cat-1", {
        autoSign: false,
      });

      expect(result.autoSign).toBe(false);
      // The type cascade reads children through manager.find and writes
      // them through manager.update; neither runs for autoSign.
      expect(txManager.find).not.toHaveBeenCalled();
      expect(txManager.update).not.toHaveBeenCalled();
    });

    it("clears autoSign when the dto sets it to null", async () => {
      categoriesRepository.findOne.mockResolvedValue({
        ...mockCategory,
        autoSign: false,
      });

      const result = await service.update("user-1", "cat-1", {
        autoSign: null,
      });

      expect(result.autoSign).toBeNull();
      expect(txManager.save).toHaveBeenCalledWith(
        Category,
        expect.objectContaining({ autoSign: null }),
      );
    });

    it("leaves autoSign alone when the dto omits it", async () => {
      categoriesRepository.findOne.mockResolvedValue({
        ...mockCategory,
        autoSign: false,
      });

      const result = await service.update("user-1", "cat-1", {
        name: "Renamed",
      });

      expect(result.autoSign).toBe(false);
    });
  });

  describe("remove", () => {
    it("removes category and clears payee defaults", async () => {
      categoriesRepository.findOne.mockResolvedValue({ ...mockCategory });
      categoriesRepository.count.mockResolvedValue(0);
      txManager.query.mockImplementation((sql: string) =>
        Promise.resolve(
          sql.startsWith("SELECT id FROM accounts") ? [] : [{ count: 0 }],
        ),
      );

      await service.remove("user-1", "cat-1");

      const manager = txManager;
      // The row is locked before the references are counted.
      expect(categoriesRepository.findOne).toHaveBeenLastCalledWith({
        where: { id: "cat-1", userId: "user-1" },
        lock: { mode: "pessimistic_write" },
      });
      expect(manager.update).toHaveBeenCalledWith(
        Payee,
        { userId: "user-1", defaultCategoryId: "cat-1" },
        { defaultCategoryId: null },
      );
      // Must pass the explicit entity target: findOne returns a plain object
      // (spread with effectiveColor), so the single-arg form throws
      // CannotDetermineEntityError against real TypeORM.
      expect(manager.remove).toHaveBeenCalledWith(
        Category,
        expect.objectContaining({ id: "cat-1" }),
      );
    });

    it("refuses with 409 RECORD_IN_USE naming the counts, and writes nothing", async () => {
      categoriesRepository.findOne.mockResolvedValue({ ...mockCategory });
      categoriesRepository.count.mockResolvedValue(0);
      txManager.query.mockImplementation((sql: string) =>
        Promise.resolve(
          sql.includes("FROM transactions WHERE")
            ? [{ count: 3 }]
            : sql.startsWith("SELECT id FROM accounts")
              ? [{ id: "loan-1" }]
              : [{ count: 0 }],
        ),
      );

      const error = await service
        .remove("user-1", "cat-1")
        .catch((e: unknown) => e);

      expect(error).toBeInstanceOf(ConflictException);
      expect((error as ConflictException).getResponse()).toMatchObject({
        errorCode: "RECORD_IN_USE",
        errors: [
          { kind: "transactions", count: 3 },
          { kind: "loanAccounts", count: 1, ids: ["loan-1"] },
        ],
      });
      expect(txManager.update).not.toHaveBeenCalled();
      expect(txManager.remove).not.toHaveBeenCalled();
    });

    describe("with reassignTo", () => {
      const calls = () =>
        txManager.query.mock.calls.map(([sql]) => sql as string);

      beforeEach(() => {
        categoriesRepository.findOne.mockImplementation(
          ({ where }: { where: { id: string } }) =>
            Promise.resolve({ ...mockCategory, id: where.id }),
        );
        categoriesRepository.count.mockResolvedValue(0);
        txManager.update.mockResolvedValue({ affected: 0 });
        txManager.createQueryBuilder.mockImplementation(() =>
          createMockQueryBuilder({
            getMany: jest.fn().mockResolvedValue([]),
          }),
        );
      });

      it("reassigns, moves override rows and deletes on one manager", async () => {
        txManager.query.mockImplementation((sql: string) =>
          Promise.resolve(
            sql.startsWith("SELECT id FROM accounts") ? [] : [{ count: 0 }],
          ),
        );

        await service.remove("user-1", "cat-1", "cat-2");

        const sqls = calls();
        expect(sqls.some((q) => q.includes("SET category_id = $1"))).toBe(true);
        expect(txManager.query).toHaveBeenCalledWith(
          expect.stringContaining("SET category_id = $1"),
          ["cat-2", "user-1", "cat-1"],
        );
        expect(txManager.query).toHaveBeenCalledWith(
          expect.stringContaining("SET splits = replace"),
          ['"cat-2"', "user-1", "cat-1"],
        );
        // The move runs before the in-use count, inside the same transaction.
        const moveAt = sqls.findIndex((q) => q.includes("SET category_id"));
        // The reference count, not the investment holders read before the
        // moves to fit the target.
        const countAt = sqls.findIndex(
          (q) =>
            q.includes("count(*)") &&
            !q.includes("investment_transaction_charges"),
        );
        expect(moveAt).toBeLessThan(countAt);
        expect(txManager.remove).toHaveBeenCalled();
      });

      it("moves the investment charge lines and income categories with the rest (spec 8)", async () => {
        txManager.query.mockImplementation((sql: string) =>
          Promise.resolve(
            sql.startsWith("SELECT id FROM accounts")
              ? []
              : sql.includes("AS charges")
                ? [{ charges: 2, income: 0 }]
                : [{ count: 0 }],
          ),
        );

        await service.remove("user-1", "cat-1", "cat-2");

        expect(txManager.query).toHaveBeenCalledWith(
          expect.stringContaining(
            "UPDATE investment_transaction_charges SET category_id = $1",
          ),
          ["cat-2", "user-1", "cat-1"],
        );
        expect(txManager.query).toHaveBeenCalledWith(
          expect.stringContaining(
            "UPDATE investment_transactions SET income_category_id = $1",
          ),
          ["cat-2", "user-1", "cat-1"],
        );
      });

      it.each([
        ["charge lines", { charges: 1, income: 0 }, "income"],
        ["distributions", { charges: 0, income: 1 }, "expense"],
      ])(
        "refuses a target of the wrong type for %s and moves nothing",
        async (_label, held, targetType) => {
          categoriesRepository.findOne.mockImplementation(
            ({ where }: { where: { id: string } }) =>
              Promise.resolve({
                ...mockCategory,
                id: where.id,
                categoryType: where.id === "cat-2" ? targetType : "expense",
              }),
          );
          txManager.query.mockImplementation((sql: string) =>
            Promise.resolve(
              sql.startsWith("SELECT id FROM accounts")
                ? []
                : sql.includes("AS charges")
                  ? [held]
                  : [{ count: 0 }],
            ),
          );

          await expect(
            service.remove("user-1", "cat-1", "cat-2"),
          ).rejects.toBeInstanceOf(BadRequestException);
          expect(calls().some((q) => q.includes("SET category_id"))).toBe(
            false,
          );
          expect(txManager.remove).not.toHaveBeenCalled();
        },
      );

      it("moves and matches by the lowercase id when the request sent uppercase", async () => {
        txManager.query.mockImplementation((sql: string) =>
          Promise.resolve(
            sql.startsWith("SELECT id FROM accounts") ? [] : [{ count: 0 }],
          ),
        );

        await service.remove("user-1", "cat-1", "CAT-2");

        expect(txManager.query).toHaveBeenCalledWith(
          expect.stringContaining("SET splits = replace"),
          ['"cat-2"', "user-1", "cat-1"],
        );
      });

      it("locks the target category FOR SHARE before moving rows", async () => {
        txManager.query.mockImplementation((sql: string) =>
          Promise.resolve(
            sql.startsWith("SELECT id FROM accounts") ? [] : [{ count: 0 }],
          ),
        );

        await service.remove("user-1", "cat-1", "cat-2");

        expect(categoriesRepository.findOne).toHaveBeenCalledWith({
          where: { id: "cat-2", userId: "user-1" },
          lock: { mode: "pessimistic_read" },
        });
      });

      it("locks a lower-id target before the source, so crossing deletes cannot deadlock", async () => {
        txManager.query.mockImplementation((sql: string) =>
          Promise.resolve(
            sql.startsWith("SELECT id FROM accounts") ? [] : [{ count: 0 }],
          ),
        );
        categoriesRepository.findOne.mockClear();

        await service.remove("user-1", "cat-2", "cat-1");

        const locks = categoriesRepository.findOne.mock.calls
          .map(([opts]) => opts)
          .filter((opts) => opts?.lock)
          .map((opts) => [opts.where.id, opts.lock.mode]);
        expect(locks.slice(0, 2)).toEqual([
          ["cat-1", "pessimistic_read"],
          ["cat-2", "pessimistic_write"],
        ]);
      });

      it("moves a KMyMoney sync's mapping to the target, and leaves it on uncategorized", async () => {
        txManager.query.mockImplementation((sql: string) =>
          Promise.resolve(
            sql.startsWith("SELECT id FROM accounts") ? [] : [{ count: 0 }],
          ),
        );

        await service.remove("user-1", "cat-1", "cat-2");
        expect(txManager.query).toHaveBeenCalledWith(
          expect.stringContaining(
            "UPDATE kmy_sync_entities SET category_id = $1",
          ),
          ["cat-2", "user-1", "cat-1"],
        );

        txManager.query.mockClear();
        await service.remove("user-1", "cat-1", "uncategorized");
        expect(calls().some((sql) => sql.includes("kmy_sync_entities"))).toBe(
          false,
        );
      });

      // A kind's matcher counts its category and every descendant, so it
      // moves only to a target with no subcategory and no row of its own
      // (docs/specs/retirement-accounts.md 6.4); anywhere else it would count
      // the target's rows too, and is cleared instead.
      describe("a retirement plan kind on the deleted category", () => {
        const answerTakes = (takes: boolean) =>
          txManager.query.mockImplementation((sql: string) =>
            Promise.resolve(
              sql.startsWith("SELECT id FROM accounts")
                ? []
                : sql.includes('AS "takes"')
                  ? [{ takes }]
                  : [{ count: 0 }],
            ),
          );
        const kindMoves = () =>
          txManager.query.mock.calls.filter(([sql]: [string]) =>
            sql.includes("UPDATE retirement_plan_kinds SET category_id = $1"),
          );

        it("moves to a target with no subcategory and no row, read before the rows move", async () => {
          answerTakes(true);

          await service.remove("user-1", "cat-1", "cat-2");

          expect(kindMoves().map(([, p]) => p)).toEqual([
            ["cat-2", "user-1", "cat-1"],
          ]);
          const sqls = calls();
          const check = sqls.findIndex((q) => q.includes('AS "takes"'));
          const [checkSql, checkParams] = txManager.query.mock.calls[check];
          // Subcategories other than the one being deleted, the target's
          // transactions and split lines, whatever their status.
          expect(checkSql).toContain("c.parent_id = $2 AND c.id <> $3");
          expect(checkSql).toContain("FROM transactions t");
          expect(checkSql).toContain("FROM transaction_splits s");
          expect(checkSql).not.toContain("VOID");
          expect(checkParams).toEqual(["user-1", "cat-2", "cat-1"]);
          expect(check).toBeLessThan(
            sqls.findIndex((q) =>
              q.includes("UPDATE transactions SET category_id = $1"),
            ),
          );
        });

        it("clears it when the target has a subcategory or a row of its own", async () => {
          answerTakes(false);

          await service.remove("user-1", "cat-1", "cat-2");

          expect(kindMoves().map(([, p]) => p)).toEqual([
            [null, "user-1", "cat-1"],
          ]);
        });

        it("clears it on uncategorized, with no target to check", async () => {
          answerTakes(true);

          await service.remove("user-1", "cat-1", "uncategorized");

          expect(kindMoves().map(([, p]) => p)).toEqual([
            [null, "user-1", "cat-1"],
          ]);
          expect(calls().some((q) => q.includes('AS "takes"'))).toBe(false);
        });
      });

      it("uncategorized clears the categories with null", async () => {
        txManager.query.mockImplementation((sql: string) =>
          Promise.resolve(
            sql.startsWith("SELECT id FROM accounts") ? [] : [{ count: 0 }],
          ),
        );

        await service.remove("user-1", "cat-1", "uncategorized");

        expect(txManager.query).toHaveBeenCalledWith(
          expect.stringContaining("SET splits = replace"),
          ["null", "user-1", "cat-1"],
        );
        expect(txManager.query).toHaveBeenCalledWith(
          expect.stringContaining("UPDATE transactions SET category_id = $1"),
          [null, "user-1", "cat-1"],
        );
      });

      it("a refusal after the reassignment throws inside the same transaction, so nothing commits", async () => {
        txManager.query.mockImplementation((sql: string) =>
          Promise.resolve(
            sql.includes("FROM budget_categories")
              ? [{ count: 2 }]
              : sql.startsWith("SELECT id FROM accounts")
                ? []
                : [{ count: 0 }],
          ),
        );

        await expect(
          service.remove("user-1", "cat-1", "cat-2"),
        ).rejects.toBeInstanceOf(ConflictException);

        // The move did run, on the manager whose transaction the throw aborts.
        expect(txManager.query).toHaveBeenCalledWith(
          expect.stringContaining("UPDATE transactions SET category_id = $1"),
          ["cat-2", "user-1", "cat-1"],
        );
        expect(txManager.remove).not.toHaveBeenCalled();
      });

      describe("history entry", () => {
        const recorded = () =>
          (service as any).actionHistoryService.record.mock.calls[0][1];

        const answer = (moved: boolean) =>
          txManager.query.mockImplementation((sql: string) => {
            if (sql.startsWith("SELECT id FROM accounts"))
              return Promise.resolve([]);
            if (sql.includes("count(*)"))
              return Promise.resolve([{ count: 0 }]);
            if (!moved) return Promise.resolve([[], 0]);
            if (sql.includes("WITH old AS")) {
              return Promise.resolve([
                [
                  {
                    id: "o2",
                    before: [{ categoryId: "cat-1" }],
                    after: [{ categoryId: "cat-2" }],
                  },
                ],
                1,
              ]);
            }
            if (sql.includes("UPDATE transactions SET")) {
              return Promise.resolve([[{ id: "t1" }, { id: "t2" }], 2]);
            }
            return Promise.resolve([[], 0]);
          });

        it("records the moved ids and override JSON in the delete's beforeData", async () => {
          answer(true);

          await service.remove("user-1", "cat-1", "cat-2");

          expect(recorded().beforeData.movedRows).toEqual({
            to: "cat-2",
            transactions: ["t1", "t2"],
            transactionSplits: [],
            scheduled: [],
            scheduledSplits: [],
            overrides: [],
            overrideSplits: [
              {
                id: "o2",
                before: [{ categoryId: "cat-1" }],
                after: [{ categoryId: "cat-2" }],
              },
            ],
            investmentCharges: [],
            investmentIncome: [],
            retirementPlanKinds: [],
            retirementPlanKindsCleared: [],
          });
        });

        // The kinds' ids are what the undo moves back (and the redo moves
        // again): without them an undone delete left every kind on the
        // target, or on no category at all.
        it("records the retirement plan kinds a reassign moves or clears and a plain delete clears", async () => {
          let takes = true;
          const kindsAnswer = (sql: string) => {
            if (sql.startsWith("SELECT id FROM accounts"))
              return Promise.resolve([]);
            if (sql.includes('AS "takes"')) return Promise.resolve([{ takes }]);
            if (sql.includes("count(*)"))
              return Promise.resolve([{ count: 0 }]);
            if (sql.includes("UPDATE retirement_plan_kinds"))
              return Promise.resolve([[{ id: "kind-1" }], 1]);
            return Promise.resolve([[], 0]);
          };
          txManager.query.mockImplementation(kindsAnswer);

          await service.remove("user-1", "cat-1", "cat-2");
          expect(recorded().beforeData.movedRows).toMatchObject({
            to: "cat-2",
            transactions: [],
            retirementPlanKinds: ["kind-1"],
            retirementPlanKindsCleared: [],
          });

          // Cleared rather than moved: listed apart, so the undo restores it
          // from null and not from the target.
          takes = false;
          (service as any).actionHistoryService.record.mockClear();
          await service.remove("user-1", "cat-1", "cat-2");
          expect(recorded().beforeData.movedRows).toMatchObject({
            to: "cat-2",
            retirementPlanKinds: [],
            retirementPlanKindsCleared: ["kind-1"],
          });

          (service as any).actionHistoryService.record.mockClear();
          await service.remove("user-1", "cat-1");
          expect(txManager.query).toHaveBeenCalledWith(
            expect.stringContaining(
              "UPDATE retirement_plan_kinds SET category_id = $1",
            ),
            [null, "user-1", "cat-1"],
          );
          expect(recorded().beforeData.movedRows).toMatchObject({
            to: null,
            investmentCharges: [],
            retirementPlanKinds: ["kind-1"],
          });
        });

        it("records the investment rows a plain delete clears, so the undo restores them (spec 8)", async () => {
          txManager.query.mockImplementation((sql: string) => {
            if (sql.startsWith("SELECT id FROM accounts"))
              return Promise.resolve([]);
            if (sql.includes("count(*)"))
              return Promise.resolve([{ count: 0 }]);
            if (sql.includes("UPDATE investment_transaction_charges"))
              return Promise.resolve([[{ id: "line-1" }], 1]);
            return Promise.resolve([[], 0]);
          });

          await service.remove("user-1", "cat-1");

          expect(txManager.query).toHaveBeenCalledWith(
            expect.stringContaining(
              "UPDATE investment_transaction_charges SET category_id = $1",
            ),
            [null, "user-1", "cat-1"],
          );
          expect(recorded().beforeData.movedRows).toMatchObject({
            to: null,
            transactions: [],
            investmentCharges: ["line-1"],
            investmentIncome: [],
          });
        });

        it("refuses, clearing nothing, a plain delete an AI card showed unused once an investment row holds it", async () => {
          txManager.query.mockImplementation((sql: string) => {
            if (sql.includes("FROM investment_transaction_charges"))
              return Promise.resolve([{ charges: 1, income: 0 }]);
            return Promise.resolve([[], 0]);
          });

          await expect(
            service.remove("user-1", "cat-1", undefined, {
              refuseInvestmentHolders: true,
            }),
          ).rejects.toThrow(ConflictException);

          expect(
            txManager.query.mock.calls.filter(([sql]: [string]) =>
              sql.includes("UPDATE investment_transaction_charges"),
            ),
          ).toHaveLength(0);
          expect(
            (service as any).actionHistoryService.record,
          ).not.toHaveBeenCalled();
        });

        describe("by an acting delegate (retirement plans are owner-only)", () => {
          const kindsNaming = (count: number) =>
            txManager.query.mockImplementation((sql: string) => {
              if (sql.includes("FROM retirement_plan_kinds"))
                return Promise.resolve([{ count }]);
              if (sql.startsWith("SELECT id FROM accounts"))
                return Promise.resolve([]);
              if (sql.includes("count(*)"))
                return Promise.resolve([{ count: 0 }]);
              return Promise.resolve([[], 0]);
            });
          const writes = () =>
            txManager.query.mock.calls.filter(([sql]: [string]) =>
              /^\s*(UPDATE|DELETE|INSERT)/.test(sql),
            );

          it("refuses (403), writing nothing, a category a retirement plan kind names", async () => {
            kindsNaming(1);

            const error = await service
              .remove("user-1", "cat-1", undefined, { byDelegate: true })
              .catch((e: unknown) => e);

            expect(error).toBeInstanceOf(ForbiddenException);
            expect((error as ForbiddenException).message).toBe(
              "The owner's retirement plans use this, so only the owner can delete it",
            );
            expect(txManager.query).toHaveBeenCalledWith(
              expect.stringContaining("FROM retirement_plan_kinds"),
              ["user-1", "cat-1"],
            );
            // Counted under the delete's own row lock.
            expect(categoriesRepository.findOne).toHaveBeenCalledWith(
              expect.objectContaining({ lock: { mode: "pessimistic_write" } }),
            );
            expect(writes()).toHaveLength(0);
            expect(txManager.update).not.toHaveBeenCalled();
            expect(txManager.remove).not.toHaveBeenCalled();
            expect(
              (service as any).actionHistoryService.record,
            ).not.toHaveBeenCalled();
          });

          it("deletes a category no kind names", async () => {
            kindsNaming(0);

            await service.remove("user-1", "cat-1", undefined, {
              byDelegate: true,
            });

            expect(txManager.remove).toHaveBeenCalledWith(
              Category,
              expect.objectContaining({ id: "cat-1" }),
            );
          });

          it("leaves the owner's delete uncounted: it clears the kind and records it", async () => {
            kindsNaming(1);

            await service.remove("user-1", "cat-1");

            expect(txManager.query).not.toHaveBeenCalledWith(
              expect.stringContaining(
                "SELECT COUNT(*)::int AS count FROM retirement_plan_kinds",
              ),
              expect.anything(),
            );
            expect(txManager.query).toHaveBeenCalledWith(
              expect.stringContaining(
                "UPDATE retirement_plan_kinds SET category_id = $1",
              ),
              [null, "user-1", "cat-1"],
            );
            expect(txManager.remove).toHaveBeenCalled();
          });
        });

        it("records null as the target for uncategorized", async () => {
          answer(true);

          await service.remove("user-1", "cat-1", "uncategorized");

          expect(recorded().beforeData.movedRows.to).toBeNull();
        });

        it("records nothing extra when reassignTo moved no row", async () => {
          answer(false);

          await service.remove("user-1", "cat-1", "cat-2");

          expect(recorded().beforeData).not.toHaveProperty("movedRows");
        });

        it("records nothing extra without reassignTo", async () => {
          answer(true);

          await service.remove("user-1", "cat-1");

          expect(recorded().beforeData).not.toHaveProperty("movedRows");
        });
      });

      it("refuses to reassign to the category itself", async () => {
        await expect(
          service.remove("user-1", "cat-1", "cat-1"),
        ).rejects.toBeInstanceOf(BadRequestException);
        expect(txManager.remove).not.toHaveBeenCalled();
      });

      it("refuses a target that is not the user's own", async () => {
        categoriesRepository.findOne.mockImplementation(
          ({ where }: { where: { id: string } }) =>
            Promise.resolve(where.id === "cat-1" ? { ...mockCategory } : null),
        );

        await expect(
          service.remove("user-1", "cat-1", "foreign"),
        ).rejects.toBeInstanceOf(NotFoundException);
        expect(txManager.remove).not.toHaveBeenCalled();
      });
    });
  });

  describe("remove", () => {
    it("removes category and clears payee defaults", async () => {
      categoriesRepository.findOne.mockResolvedValue({ ...mockCategory });
      categoriesRepository.count.mockResolvedValue(0);

      txManager.query.mockImplementation((sql: string) =>
        Promise.resolve(
          sql.startsWith("SELECT id FROM accounts") ? [] : [{ count: 0 }],
        ),
      );

      await service.remove("user-1", "cat-1");

      const manager = txManager;
      expect(manager.update).toHaveBeenCalledWith(
        Payee,
        { userId: "user-1", defaultCategoryId: "cat-1" },
        { defaultCategoryId: null },
      );
      // Must pass the explicit entity target: findOne returns a plain object
      // (spread with effectiveColor), so the single-arg form throws
      // CannotDetermineEntityError against real TypeORM.
      expect(manager.remove).toHaveBeenCalledWith(
        Category,
        expect.objectContaining({ id: "cat-1" }),
      );
    });

    it("throws BadRequestException for system categories", async () => {
      categoriesRepository.findOne.mockResolvedValue({ ...mockSystemCategory });

      await expect(service.remove("user-1", "cat-sys")).rejects.toThrow(
        BadRequestException,
      );
    });

    it("throws BadRequestException when category has children", async () => {
      categoriesRepository.findOne.mockResolvedValue({ ...mockCategory });
      categoriesRepository.count.mockResolvedValue(3);

      await expect(service.remove("user-1", "cat-1")).rejects.toThrow(
        BadRequestException,
      );
      expect(categoriesRepository.count).toHaveBeenCalledWith({
        where: { parentId: "cat-1", userId: "user-1" },
      });
    });

    it("throws NotFoundException when category does not exist", async () => {
      categoriesRepository.findOne.mockResolvedValue(null);

      await expect(service.remove("user-1", "nonexistent")).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe("getUsage", () => {
    it("sums every kind the delete guard counts, subcategories aside", async () => {
      categoriesRepository.findOne.mockResolvedValue(mockCategory);
      // Each guard query answers by its SQL: transactions, a budget, children.
      txManager.query.mockImplementation((sql: string) => {
        if (sql.includes("FROM transactions WHERE")) {
          return Promise.resolve([{ count: 5 }]);
        }
        if (sql.includes("FROM budget_categories")) {
          return Promise.resolve([{ count: 2 }]);
        }
        if (sql.includes("parent_id = $2")) {
          return Promise.resolve([{ count: 9 }]);
        }
        return Promise.resolve([]);
      });

      const result = await service.getUsage("user-1", "CAT-1");

      // Transactions (5) move on a reassign; the budget line (2) does not.
      expect(result).toEqual({ count: 7, movableCount: 5 });
      expect(txManager.query).toHaveBeenCalledWith(
        expect.stringContaining("FROM budget_categories"),
        ["user-1", "cat-1"],
      );
    });

    it("counts investment charge lines and distributions as what a reassign moves (spec 8)", async () => {
      categoriesRepository.findOne.mockResolvedValue(mockCategory);
      txManager.query.mockImplementation((sql: string) =>
        Promise.resolve(
          sql.includes("AS charges") ? [{ charges: 3, income: 1 }] : [],
        ),
      );

      // Used only by investment rows: the dialog offers a target, and a delete
      // without one clears them rather than refusing.
      expect(await service.getUsage("user-1", "cat-1")).toEqual({
        count: 4,
        movableCount: 4,
      });
    });

    it("counts a category used only by a budget line", async () => {
      categoriesRepository.findOne.mockResolvedValue(mockCategory);
      txManager.query.mockImplementation((sql: string) =>
        Promise.resolve(
          sql.includes("FROM budget_categories") ? [{ count: 1 }] : [],
        ),
      );

      // Nothing a reassign could move: the dialog must not offer a target.
      expect(await service.getUsage("user-1", "cat-1")).toEqual({
        count: 1,
        movableCount: 0,
      });
    });

    it("throws NotFoundException for nonexistent category", async () => {
      categoriesRepository.findOne.mockResolvedValue(null);

      await expect(service.getUsage("user-1", "nope")).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe("assertReassignTargetFitsFor", () => {
    it("refuses a target an investment charge cannot move to, in its own transaction", async () => {
      categoriesRepository.findOne.mockResolvedValue({
        ...mockCategory,
        id: "cat-income",
        name: "Bonus",
        categoryType: "income",
      });
      const mockManager = {
        getRepository: jest.fn(() => categoriesRepository),
        query: jest
          .fn()
          .mockImplementation((sql: string) =>
            Promise.resolve(
              sql.includes("EXISTS")
                ? [{ held: false }]
                : sql.includes("investment_transaction_charges")
                  ? [{ charges: 2, income: 0 }]
                  : [],
            ),
          ),
      };
      mockDataSource.transaction.mockImplementation(
        async (fn: (m: unknown) => unknown) => fn(mockManager),
      );

      await expect(
        service.assertReassignTargetFitsFor("user-1", "cat-1", "cat-income"),
      ).rejects.toThrow(/fee or a tax on an investment transaction/);
    });

    it("accepts Uncategorized, which every row takes", async () => {
      const mockManager = {
        getRepository: jest.fn(() => categoriesRepository),
        query: jest.fn().mockResolvedValue([{ held: true }]),
      };
      mockDataSource.transaction.mockImplementation(
        async (fn: (m: unknown) => unknown) => fn(mockManager),
      );

      await expect(
        service.assertReassignTargetFitsFor("user-1", "cat-1", null),
      ).resolves.toBeUndefined();
    });
  });

  describe("reassignTransactions", () => {
    it("reassigns transactions from one category to another, by joins and lowercase ids", async () => {
      categoriesRepository.findOne
        .mockResolvedValueOnce(mockCategory)
        .mockResolvedValueOnce({ ...mockCategory, id: "cat-target" });
      const mockManager = {
        getRepository: jest.fn(() => categoriesRepository),
        createQueryBuilder: jest.fn(),
        // A raw UPDATE ... RETURNING answers [rows, rowCount].
        query: jest.fn().mockImplementation((sql: string) => {
          const rows = sql.includes("UPDATE transaction_splits")
            ? [{ id: "s1" }, { id: "s2" }]
            : sql.includes("UPDATE transactions")
              ? [
                  { id: "t1" },
                  { id: "t2" },
                  { id: "t3" },
                  { id: "t4" },
                  { id: "t5" },
                ]
              : sql.includes("UPDATE scheduled_transactions")
                ? [{ id: "st1" }]
                : [];
          return Promise.resolve([rows, rows.length]);
        }),
      };
      mockDataSource.transaction.mockImplementation(
        async (fn: (m: unknown) => unknown) => fn(mockManager),
      );

      const result = await service.reassignTransactions(
        "user-1",
        "CAT-1-ABC",
        "CAT-TARGET",
      );

      expect(result).toEqual({
        transactionsUpdated: 5,
        splitsUpdated: 2,
        scheduledUpdated: 1,
        investmentChargesUpdated: 0,
        investmentIncomeUpdated: 0,
      });
      // No id list is loaded and bound: that fails above 65535 parameters.
      expect(mockManager.createQueryBuilder).not.toHaveBeenCalled();
      expect(mockManager.query).toHaveBeenCalledWith(
        expect.stringContaining("UPDATE transaction_splits"),
        ["cat-target", "user-1", "cat-1-abc"],
      );
      expect(mockManager.query).toHaveBeenCalledWith(
        expect.stringContaining("UPDATE scheduled_transaction_splits"),
        ["cat-target", "user-1", "cat-1-abc"],
      );
      expect(mockManager.query).toHaveBeenCalledWith(
        expect.stringContaining("UPDATE transactions SET category_id = $1"),
        ["cat-target", "user-1", "cat-1-abc"],
      );
    });

    it("refuses a reassign that would rewrite a reconciled row under the strict lock, writing nothing", async () => {
      categoriesRepository.findOne.mockResolvedValue(mockCategory);
      const mockManager = {
        getRepository: jest.fn((entity: unknown) =>
          entity === UserPreference
            ? {
                findOne: jest
                  .fn()
                  .mockResolvedValue({ lockReconciledTransactions: true }),
              }
            : categoriesRepository,
        ),
        query: jest
          .fn()
          .mockImplementation((sql: string) =>
            Promise.resolve(
              sql.includes("bool_or") ? [{ reconciled: true }] : [[], 0],
            ),
          ),
      };
      mockDataSource.transaction.mockImplementation(
        async (fn: (m: unknown) => unknown) => fn(mockManager),
      );

      await expect(
        service.reassignTransactions("user-1", "cat-1", "cat-2"),
      ).rejects.toThrow(ConflictException);

      expect(
        mockManager.query.mock.calls.filter(([sql]) =>
          String(sql).trimStart().startsWith("UPDATE"),
        ),
      ).toHaveLength(0);
    });

    it("reassigns when the reconciled row is not under the strict lock", async () => {
      categoriesRepository.findOne.mockResolvedValue(mockCategory);
      const mockManager = {
        getRepository: jest.fn((entity: unknown) =>
          entity === UserPreference
            ? {
                findOne: jest
                  .fn()
                  .mockResolvedValue({ lockReconciledTransactions: false }),
              }
            : categoriesRepository,
        ),
        query: jest
          .fn()
          .mockImplementation((sql: string) =>
            Promise.resolve(
              sql.includes("bool_or") ? [{ reconciled: true }] : [[], 0],
            ),
          ),
      };
      mockDataSource.transaction.mockImplementation(
        async (fn: (m: unknown) => unknown) => fn(mockManager),
      );

      await service.reassignTransactions("user-1", "cat-1", "cat-2");

      expect(mockManager.query).toHaveBeenCalledWith(
        expect.stringContaining("UPDATE transactions SET category_id = $1"),
        ["cat-2", "user-1", "cat-1"],
      );
    });

    it("reassigns to null category", async () => {
      categoriesRepository.findOne.mockResolvedValue(mockCategory);
      const mockManager = {
        getRepository: jest.fn(() => categoriesRepository),
        query: jest
          .fn()
          .mockImplementation((sql: string) =>
            Promise.resolve(
              sql.includes("UPDATE transactions")
                ? [[{ id: "t1" }, { id: "t2" }, { id: "t3" }], 3]
                : [[], 0],
            ),
          ),
      };
      mockDataSource.transaction.mockImplementation(
        async (fn: (m: unknown) => unknown) => fn(mockManager),
      );

      const result = await service.reassignTransactions(
        "user-1",
        "cat-1",
        null,
      );

      expect(result).toEqual({
        transactionsUpdated: 3,
        splitsUpdated: 0,
        scheduledUpdated: 0,
        investmentChargesUpdated: 0,
        investmentIncomeUpdated: 0,
      });
    });

    it("throws NotFoundException when source category does not exist", async () => {
      categoriesRepository.findOne.mockResolvedValue(null);

      await expect(
        service.reassignTransactions("user-1", "nonexistent", "cat-target"),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe("getStats", () => {
    it("calculates category statistics", async () => {
      const categories = [
        {
          ...mockCategory,
          id: "c1",
          categoryType: "expense" as const,
          parentId: null,
        },
        {
          ...mockCategory,
          id: "c2",
          categoryType: "income" as const,
          parentId: null,
        },
        {
          ...mockCategory,
          id: "c3",
          categoryType: "expense" as const,
          parentId: "c1",
        },
        {
          ...mockCategory,
          id: "c4",
          categoryType: "income" as const,
          parentId: "c2",
        },
        {
          ...mockCategory,
          id: "c5",
          categoryType: "expense" as const,
          parentId: "c1",
        },
      ];
      const catQb = createMockQueryBuilder({
        getMany: jest.fn().mockResolvedValue(categories),
      });
      categoriesRepository.createQueryBuilder.mockReturnValue(catQb);
      transactionsRepository.createQueryBuilder.mockReturnValue(
        createMockQueryBuilder(),
      );
      splitsRepository.createQueryBuilder.mockReturnValue(
        createMockQueryBuilder(),
      );

      const result = await service.getStats("user-1");

      expect(result.totalCategories).toBe(5);
      expect(result.incomeCategories).toBe(2);
      expect(result.expenseCategories).toBe(3);
      expect(result.subcategories).toBe(3);
    });

    it("returns zeroes when no categories exist", async () => {
      const catQb = createMockQueryBuilder({
        getMany: jest.fn().mockResolvedValue([]),
      });
      categoriesRepository.createQueryBuilder.mockReturnValue(catQb);

      const result = await service.getStats("user-1");

      expect(result).toEqual({
        totalCategories: 0,
        incomeCategories: 0,
        expenseCategories: 0,
        transferCategories: 0,
        subcategories: 0,
      });
    });
  });

  describe("findByName", () => {
    it("finds a top-level category by name", async () => {
      categoriesRepository.findOne.mockResolvedValue(mockCategory);

      const result = await service.findByName("user-1", "Groceries");

      expect(categoriesRepository.findOne).toHaveBeenCalledWith({
        where: { userId: "user-1", name: "Groceries" },
      });
      expect(result).toEqual(mockCategory);
    });

    it("returns null when category is not found", async () => {
      categoriesRepository.findOne.mockResolvedValue(null);

      const result = await service.findByName("user-1", "Nonexistent");

      expect(result).toBeNull();
    });

    it("finds a child category under a specific parent", async () => {
      const parent = { ...mockCategory, id: "parent-1", name: "Food" };
      categoriesRepository.findOne
        .mockResolvedValueOnce(parent)
        .mockResolvedValueOnce(mockChildCategory);

      const result = await service.findByName("user-1", "Organic", "Food");

      expect(categoriesRepository.findOne).toHaveBeenNthCalledWith(1, {
        where: { userId: "user-1", name: "Food", parentId: expect.anything() },
      });
      expect(categoriesRepository.findOne).toHaveBeenNthCalledWith(2, {
        where: { userId: "user-1", name: "Organic", parentId: "parent-1" },
      });
      expect(result).toEqual(mockChildCategory);
    });

    it("returns null when parent name is not found", async () => {
      categoriesRepository.findOne.mockResolvedValue(null);

      const result = await service.findByName("user-1", "Organic", "NoParent");

      expect(result).toBeNull();
      expect(categoriesRepository.findOne).toHaveBeenCalledTimes(1);
    });
  });

  describe("importDefaults", () => {
    it("imports default categories when user has none", async () => {
      categoriesRepository.count.mockResolvedValue(0);
      let idCounter = 0;
      const qrRepo = categoriesRepository;
      qrRepo.create.mockImplementation((data: unknown) => ({
        ...(data as Record<string, unknown>),
        id: `gen-${++idCounter}`,
      }));
      qrRepo.save.mockImplementation((data: unknown) => Promise.resolve(data));

      const result = await service.importDefaults("user-1");

      expect(result.categoriesCreated).toBeGreaterThan(100);
      expect(qrRepo.create).toHaveBeenCalled();
      expect(qrRepo.save).toHaveBeenCalled();
    });

    it("seeds the short Transfer set under one parent, typed as Transfer", async () => {
      categoriesRepository.count.mockResolvedValue(0);
      let idCounter = 0;
      categoriesRepository.create.mockImplementation((data: unknown) => ({
        ...(data as Record<string, unknown>),
        id: `gen-${++idCounter}`,
      }));
      categoriesRepository.save.mockImplementation((data: unknown) =>
        Promise.resolve(data),
      );

      await service.importDefaults("user-1");

      const created = categoriesRepository.create.mock.calls.map(
        (c: unknown[]) => c[0] as Record<string, unknown>,
      );
      const transfers = created.filter((c) => c.categoryType === "transfer");
      const parent = transfers.filter((c) => !c.parentId);
      expect(parent.map((c) => c.name)).toEqual(["Transfers"]);
      expect(transfers.length).toBe(6);
      expect(created.every((c) => !("isIncome" in c))).toBe(true);
      expect(transfers.filter((c) => c.parentId).map((c) => c.name)).toContain(
        "Savings Contributions",
      );
    });

    it("throws BadRequestException when user already has categories", async () => {
      categoriesRepository.count.mockResolvedValue(5);

      await expect(service.importDefaults("user-1")).rejects.toThrow(
        BadRequestException,
      );
    });

    it("creates both income and expense parent categories", async () => {
      categoriesRepository.count.mockResolvedValue(0);
      let idCounter = 0;
      const qrRepo = categoriesRepository;
      qrRepo.create.mockImplementation((data: unknown) => ({
        ...(data as Record<string, unknown>),
        id: `gen-${++idCounter}`,
      }));
      qrRepo.save.mockImplementation((data: unknown) => Promise.resolve(data));

      await service.importDefaults("user-1");

      const createCalls = qrRepo.create.mock.calls.map((c: unknown[]) => c[0]);
      const incomeParents = createCalls.filter(
        (c: Record<string, unknown>) =>
          c.categoryType === "income" && !c.parentId,
      );
      const expenseParents = createCalls.filter(
        (c: Record<string, unknown>) =>
          c.categoryType === "expense" && !c.parentId,
      );

      expect(incomeParents.length).toBeGreaterThan(0);
      expect(expenseParents.length).toBeGreaterThan(0);
    });

    it("sets correct parentId on subcategories", async () => {
      categoriesRepository.count.mockResolvedValue(0);
      let idCounter = 0;
      const qrRepo = categoriesRepository;
      qrRepo.create.mockImplementation((data: unknown) => ({
        ...(data as Record<string, unknown>),
        id: `gen-${++idCounter}`,
      }));
      qrRepo.save.mockImplementation((data: unknown) => Promise.resolve(data));

      await service.importDefaults("user-1");

      const createCalls = qrRepo.create.mock.calls.map((c: unknown[]) => c[0]);
      const subcategories = createCalls.filter(
        (c: Record<string, unknown>) => c.parentId,
      );

      expect(subcategories.length).toBeGreaterThan(0);
      subcategories.forEach((sub: Record<string, unknown>) => {
        expect(sub.parentId).toMatch(/^gen-/);
      });
    });

    const importedNames = async (options?: {
      country?: string;
      language?: string;
    }): Promise<string[]> => {
      categoriesRepository.count.mockResolvedValue(0);
      let idCounter = 0;
      const qrRepo = categoriesRepository;
      qrRepo.create.mockImplementation((data: unknown) => ({
        ...(data as Record<string, unknown>),
        id: `gen-${++idCounter}`,
      }));
      qrRepo.save.mockImplementation((data: unknown) => Promise.resolve(data));

      await service.importDefaults("user-1", options);

      return qrRepo.create.mock.calls.map(
        (c: unknown[]) => (c[0] as { name: string }).name,
      );
    };

    it("imports the country-neutral catalog when no country is given", async () => {
      const names = await importedNames();

      expect(names).toContain("Income Tax");
      expect(names).not.toContain("CPP/QPP Contributions");
      expect(names).not.toContain("Council Tax");
    });

    it("layers the selected country's additions over the baseline", async () => {
      const names = await importedNames({ country: "CA" });

      expect(names).toContain("CPP/QPP Contributions");
      expect(names).toContain("EI Premiums");
      expect(names).not.toContain("Income Tax");
    });

    it("falls back to the generic catalog for an unknown country", async () => {
      const names = await importedNames({ country: "ZZ" });

      expect(names).toContain("Income Tax");
      expect(names).not.toContain("Council Tax");
    });

    it("seeds names in the requested language", async () => {
      const i18n = (service as unknown as { i18n: { translate: jest.Mock } })
        .i18n;

      await importedNames({ language: "fr" });

      expect(i18n.translate).toHaveBeenCalledWith(
        "categories.defaults.taxes.name",
        expect.objectContaining({ lang: "fr" }),
      );
      // The stored preference is not consulted when a language is supplied.
      expect(preferencesRepository.findOne).not.toHaveBeenCalled();
    });

    it("falls back to the stored preference language when none is requested", async () => {
      preferencesRepository.findOne.mockResolvedValue({ language: "de" });
      const i18n = (service as unknown as { i18n: { translate: jest.Mock } })
        .i18n;

      await importedNames({ country: "US" });

      expect(preferencesRepository.findOne).toHaveBeenCalledWith({
        where: { userId: "user-1" },
      });
      expect(i18n.translate).toHaveBeenCalledWith(
        "categories.defaults.taxes.name",
        expect.objectContaining({ lang: "de" }),
      );
    });

    it("ignores an unsupported language and uses the stored preference", async () => {
      preferencesRepository.findOne.mockResolvedValue({ language: "es" });
      const i18n = (service as unknown as { i18n: { translate: jest.Mock } })
        .i18n;

      await importedNames({ language: "klingon" });

      expect(i18n.translate).toHaveBeenCalledWith(
        "categories.defaults.taxes.name",
        expect.objectContaining({ lang: "es" }),
      );
    });
  });

  describe("cross-user data isolation", () => {
    it("getUsage split count query joins through transaction to filter by userId", async () => {
      categoriesRepository.findOne.mockResolvedValue(mockCategory);
      txManager.query.mockResolvedValue([{ count: 0 }]);

      await service.getUsage("user-1", "cat-1");

      expect(txManager.query).toHaveBeenCalledWith(
        expect.stringMatching(
          /FROM transaction_splits s JOIN transactions t .*t\.user_id = \$1/,
        ),
        ["user-1", "cat-1"],
      );
    });

    it("findAll split count query joins through transaction to filter by userId", async () => {
      const categories = [{ ...mockCategory, id: "cat-1" }];
      const catQb = createMockQueryBuilder({
        getMany: jest.fn().mockResolvedValue(categories),
      });
      categoriesRepository.createQueryBuilder.mockReturnValue(catQb);

      const directCountsQb = createMockQueryBuilder({
        getRawMany: jest.fn().mockResolvedValue([]),
      });
      transactionsRepository.createQueryBuilder.mockReturnValue(directCountsQb);

      const splitCountsQb = createMockQueryBuilder({
        getRawMany: jest.fn().mockResolvedValue([]),
      });
      splitsRepository.createQueryBuilder.mockReturnValue(splitCountsQb);

      await service.findAll("user-1");

      // Verify split count in findAll joins through transaction for user isolation
      expect(splitCountsQb.innerJoin).toHaveBeenCalledWith(
        "s.transaction",
        "t",
      );
      expect(splitCountsQb.where).toHaveBeenCalledWith("t.user_id = :userId", {
        userId: "user-1",
      });
    });
  });
});
