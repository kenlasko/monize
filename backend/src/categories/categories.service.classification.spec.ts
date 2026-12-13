import { CategoryTaxLine } from "./entities/category-tax-line.entity";
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from "@nestjs/common";
import { QueryFailedError } from "typeorm";
import { CategoriesService } from "./categories.service";
import { Category } from "./entities/category.entity";
import { CategoryGroup } from "./entities/category-group.entity";
import { CategoryType } from "./category-type.util";
import { BUDGET_MARKS, BudgetMark } from "./category-tax.types";
import { CATEGORY_TAX_DEFAULTS } from "../test-helpers/category-testing";
import {
  createScopedDbMocks,
  ManagerMock,
} from "../test-helpers/scoped-db-testing";

jest.mock("../common/db/scoped-db", () =>
  jest.requireActual("../test-helpers/scoped-db-testing").scopedDbMockModule(),
);

/**
 * Category groups, budget marks and abbreviations on the category writes
 * (docs/specs/category-tax-groups.md sections 6 to 8.1: CT-1, CT-5,
 * effective values). The database half -- the unique index, the composite
 * foreign key and the type-change clear against real rows -- is
 * `test/integration/category-groups.integration.spec.ts`.
 */

const USER = "user-1";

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

function uniqueViolation(constraint: string): QueryFailedError {
  const error = new QueryFailedError("INSERT", [], new Error("duplicate"));
  Object.assign(error, { driverError: { code: "23505", constraint } });
  return error;
}

/** Section 6, row by row: which marks each type takes. */
const FITS: Record<CategoryType, readonly BudgetMark[]> = {
  expense: ["NEED", "WANT", "SAVING"],
  transfer: ["NEED", "WANT", "SAVING"],
  income: ["REGULAR_INCOME", "IRREGULAR_INCOME"],
};
const CELLS = (["expense", "transfer", "income"] as const).flatMap((type) =>
  BUDGET_MARKS.map((mark) => [type, mark, FITS[type].includes(mark)] as const),
);

describe("CategoriesService: groups, marks and abbreviations", () => {
  let service: CategoriesService;
  let categories: Record<string, jest.Mock>;
  let groups: Record<string, jest.Mock>;
  let manager: ManagerMock;
  let rows: Map<string, Category>;
  /** What the abbreviation pre-check finds. */
  let abbreviationHolder: { name: string } | null;
  let payeeAbbreviationHolder: { name: string; abbreviation: string } | null;
  /** The subtree rows `clearUnfitBudgetMarks` reads. */
  let markedSubtree: Array<{
    id: string;
    name: string;
    category_type: CategoryType;
    budget_mark: BudgetMark;
  }>;
  let record: jest.Mock;

  beforeEach(() => {
    rows = new Map();
    abbreviationHolder = null;
    payeeAbbreviationHolder = null;
    markedSubtree = [];
    categories = {
      create: jest.fn((data) => ({ ...data })),
      save: jest.fn((data) => Promise.resolve({ id: "new-cat", ...data })),
      findOne: jest.fn(({ where }) =>
        Promise.resolve(rows.get(where.id) ?? null),
      ),
      find: jest.fn(() => Promise.resolve([...rows.values()])),
      createQueryBuilder: jest.fn(),
    };
    groups = {
      findOne: jest.fn(({ where }) =>
        Promise.resolve(
          where.userId === USER && where.id === "g-own"
            ? { id: "g-own" }
            : null,
        ),
      ),
    };
    const scoped = createScopedDbMocks([
      [Category, categories],
      [CategoryTaxLine, { find: jest.fn().mockResolvedValue([]) }],
      [CategoryGroup, groups],
    ]);
    manager = scoped.manager;
    manager.query.mockImplementation((sql: string) => {
      // The namespace holder lookup (PAYEE-ABBR-1): payees first, then
      // categories.
      if (sql.includes("FROM payees p, unnest(p.abbreviations)")) {
        return Promise.resolve(
          payeeAbbreviationHolder ? [payeeAbbreviationHolder] : [],
        );
      }
      if (sql.includes("lower(abbreviation) IN (SELECT lower(c)")) {
        return Promise.resolve(
          abbreviationHolder
            ? [{ ...abbreviationHolder, abbreviation: "x" }]
            : [],
        );
      }
      if (sql.includes("FOR UPDATE OF c")) {
        return Promise.resolve(markedSubtree);
      }
      if (sql.startsWith("UPDATE categories SET budget_mark = NULL")) {
        return Promise.resolve([[], 1]);
      }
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

  describe("section 6: the marks each type takes (CT-1)", () => {
    it.each(CELLS)(
      "create: a %s category with %s is accepted: %s",
      async (type, mark, fits) => {
        const create = service.create(USER, {
          name: "X",
          type,
          budgetMark: mark,
        });
        if (fits) {
          await expect(create).resolves.toEqual(
            expect.objectContaining({ budgetMark: mark, categoryType: type }),
          );
        } else {
          await expect(create).rejects.toBeInstanceOf(BadRequestException);
          expect(writes()).toBe(0);
        }
      },
    );

    it.each(CELLS)(
      "update: a %s category given %s is accepted: %s",
      async (type, mark, fits) => {
        rows.set("cat-1", category({ categoryType: type }));
        const update = service.update(USER, "cat-1", { budgetMark: mark });
        if (fits) {
          await expect(update).resolves.toEqual(
            expect.objectContaining({ budgetMark: mark, clearedValues: [] }),
          );
        } else {
          await expect(update).rejects.toBeInstanceOf(BadRequestException);
          expect(writes()).toBe(0);
        }
      },
    );

    it("checks a subcategory's mark against its parent's type, not the request's default", async () => {
      rows.set(
        "income-root",
        category({ id: "income-root", categoryType: "income" }),
      );

      await expect(
        service.create(USER, {
          name: "Bonus",
          parentId: "income-root",
          budgetMark: "NEED",
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      await expect(
        service.create(USER, {
          name: "Bonus",
          parentId: "income-root",
          budgetMark: "IRREGULAR_INCOME",
        }),
      ).resolves.toEqual(
        expect.objectContaining({ budgetMark: "IRREGULAR_INCOME" }),
      );
    });

    it("clears a mark with null", async () => {
      rows.set("cat-1", category({ budgetMark: "NEED" }));

      const saved = await service.update(USER, "cat-1", { budgetMark: null });

      expect(saved.budgetMark).toBeNull();
    });
  });

  describe("a move or a type change (CT-1)", () => {
    beforeEach(() => {
      rows.set("cat-1", category({ budgetMark: "NEED" }));
      rows.set(
        "child",
        category({
          id: "child",
          parentId: "cat-1",
          name: "Organic",
          budgetMark: "WANT",
        }),
      );
      rows.set(
        "salary",
        category({ id: "salary", name: "Salary", categoryType: "income" }),
      );
    });

    it("clears the marks the new type does not take, a descendant's too, and lists them", async () => {
      // As the rows stand after the move re-typed the subtree.
      markedSubtree = [
        {
          id: "cat-1",
          name: "Groceries",
          category_type: "income",
          budget_mark: "NEED",
        },
        {
          id: "child",
          name: "Organic",
          category_type: "income",
          budget_mark: "WANT",
        },
      ];

      const saved = await service.update(USER, "cat-1", { parentId: "salary" });

      expect(saved.categoryType).toBe("income");
      expect(saved.budgetMark).toBeNull();
      expect(saved.clearedValues).toEqual([
        {
          categoryId: "cat-1",
          name: "Groceries",
          field: "budgetMark",
          previous: "NEED",
        },
        {
          categoryId: "child",
          name: "Organic",
          field: "budgetMark",
          previous: "WANT",
        },
      ]);
      const clears = manager.query.mock.calls.filter(([sql]) =>
        String(sql).startsWith("UPDATE categories SET budget_mark = NULL"),
      );
      expect(clears.map(([, params]) => params)).toEqual([
        ["cat-1", USER, "NEED"],
        ["child", USER, "WANT"],
      ]);
      // The read locks the subtree's rows, keyed on the moved category.
      const read = manager.query.mock.calls.find(([sql]) =>
        String(sql).includes("FOR UPDATE OF c"),
      );
      expect(read?.[1]).toEqual([USER, "cat-1"]);
    });

    it("keeps a mark the new type still takes", async () => {
      markedSubtree = [
        {
          id: "cat-1",
          name: "Groceries",
          category_type: "transfer",
          budget_mark: "NEED",
        },
      ];

      const saved = await service.update(USER, "cat-1", { type: "transfer" });

      expect(saved.clearedValues).toEqual([]);
      expect(saved.budgetMark).toBe("NEED");
    });

    it("clears, rather than refuses, the stored mark a form resends beside the move", async () => {
      markedSubtree = [
        {
          id: "cat-1",
          name: "Groceries",
          category_type: "income",
          budget_mark: "NEED",
        },
      ];

      const saved = await service.update(USER, "cat-1", {
        parentId: "salary",
        budgetMark: "NEED",
      });

      expect(saved.budgetMark).toBeNull();
      expect(saved.clearedValues).toHaveLength(1);
    });

    it("refuses a changed mark the new type does not take, before writing", async () => {
      await expect(
        service.update(USER, "cat-1", {
          parentId: "salary",
          budgetMark: "SAVING",
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(writes()).toBe(0);
    });

    it("takes a new mark that fits the new type in the same request", async () => {
      const saved = await service.update(USER, "cat-1", {
        parentId: "salary",
        budgetMark: "REGULAR_INCOME",
      });

      expect(saved.budgetMark).toBe("REGULAR_INCOME");
    });

    it("does not look for unfit marks on an edit that neither moves nor re-types", async () => {
      await service.update(USER, "cat-1", { name: "Food" });

      expect(
        manager.query.mock.calls.some(([sql]) =>
          String(sql).includes("FOR UPDATE OF c"),
        ),
      ).toBe(false);
    });
  });

  describe("group", () => {
    it("takes one of the caller's groups", async () => {
      await expect(
        service.create(USER, { name: "X", categoryGroupId: "g-own" }),
      ).resolves.toEqual(expect.objectContaining({ categoryGroupId: "g-own" }));
      expect(groups.findOne).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: "g-own", userId: USER } }),
      );
    });

    it("refuses another user's group on create, before writing", async () => {
      await expect(
        service.create(USER, { name: "X", categoryGroupId: "g-theirs" }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(writes()).toBe(0);
    });

    it("refuses another user's group on update, before writing", async () => {
      rows.set("cat-1", category());

      await expect(
        service.update(USER, "cat-1", { categoryGroupId: "g-theirs" }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(writes()).toBe(0);
    });

    it("clears the group with null without a lookup", async () => {
      rows.set("cat-1", category({ categoryGroupId: "g-own" }));

      const saved = await service.update(USER, "cat-1", {
        categoryGroupId: null,
      });

      expect(saved.categoryGroupId).toBeNull();
      expect(groups.findOne).not.toHaveBeenCalled();
    });

    it("does not look up a group resent unchanged", async () => {
      rows.set("cat-1", category({ categoryGroupId: "g-own" }));

      await service.update(USER, "cat-1", { categoryGroupId: "g-own" });

      expect(groups.findOne).not.toHaveBeenCalled();
    });
  });

  describe("abbreviation (CT-5)", () => {
    it("stores it trimmed", async () => {
      await expect(
        service.create(USER, { name: "Groceries", abbreviation: "  GR " }),
      ).resolves.toEqual(expect.objectContaining({ abbreviation: "GR" }));
    });

    it("answers 409 naming the category that holds it, before writing", async () => {
      abbreviationHolder = { name: "Gas" };

      await expect(
        service.create(USER, { name: "Groceries", abbreviation: "gr" }),
      ).rejects.toThrow(ConflictException);
      expect(writes()).toBe(0);
      const check = manager.query.mock.calls.find(([sql]) =>
        String(sql).includes("lower(abbreviation)"),
      );
      expect(check?.[1]).toEqual([USER, ["gr"], null]);
    });

    it("answers 409 when a concurrent write wins the unique index", async () => {
      categories.save.mockRejectedValue(
        uniqueViolation("uq_categories_user_abbreviation"),
      );

      await expect(
        service.create(USER, { name: "Groceries", abbreviation: "gr" }),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it("answers 409 naming a payee that holds it (PAYEE-ABBR-1), before writing", async () => {
      payeeAbbreviationHolder = { name: "Home Depot", abbreviation: "hd" };

      const error = await service
        .create(USER, { name: "Hardware", abbreviation: "HD" })
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ConflictException);
      expect((error as ConflictException).getResponse()).toEqual({
        message: expect.stringContaining("Home Depot"),
        errorCode: "CATEGORY_ABBREVIATION_TAKEN",
      });
      expect(writes()).toBe(0);
    });

    it("answers 409 when a payee wins the namespace trigger", async () => {
      categories.save.mockRejectedValue(
        uniqueViolation("abbreviation_namespace"),
      );

      await expect(
        service.create(USER, { name: "Hardware", abbreviation: "hd" }),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it("excludes the category itself on update, and clears with an empty value", async () => {
      rows.set("cat-1", category({ abbreviation: "gr" }));

      await service.update(USER, "cat-1", { abbreviation: "GR" });
      const check = manager.query.mock.calls.find(([sql]) =>
        String(sql).includes("lower(abbreviation)"),
      );
      expect(check?.[1]).toEqual([USER, ["GR"], "cat-1"]);
      // The namespace trigger's lock, first, before any row lock.
      expect(manager.query.mock.calls[0][1]).toEqual([13, USER]);

      const cleared = await service.update(USER, "cat-1", {
        abbreviation: " ",
      });
      expect(cleared.abbreviation).toBeNull();
    });

    it("answers 409 on update when another category holds it", async () => {
      rows.set("cat-1", category());
      abbreviationHolder = { name: "Gas" };

      await expect(
        service.update(USER, "cat-1", { abbreviation: "g" }),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(writes()).toBe(0);
    });
  });

  describe("effective values on the reads (section 8.1)", () => {
    it("findAll adds them through two ancestors, with one query for the names", async () => {
      const list = [
        category({
          id: "grand",
          name: "Home",
          categoryGroupId: "g-own",
          budgetMark: "NEED",
        }),
        category({ id: "parent", parentId: "grand", name: "Utilities" }),
        category({ id: "child", parentId: "parent", name: "Power" }),
      ];
      const qb = {
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        getMany: jest.fn().mockResolvedValue(list),
      };
      categories.createQueryBuilder.mockReturnValue(qb);
      const counts = {
        createQueryBuilder: jest.fn(() => ({
          select: jest.fn().mockReturnThis(),
          addSelect: jest.fn().mockReturnThis(),
          innerJoin: jest.fn().mockReturnThis(),
          where: jest.fn().mockReturnThis(),
          andWhere: jest.fn().mockReturnThis(),
          groupBy: jest.fn().mockReturnThis(),
          getRawMany: jest.fn().mockResolvedValue([]),
        })),
      };
      const links = { find: jest.fn().mockResolvedValue([]) };
      manager.getRepository.mockImplementation((entity: unknown) =>
        entity === Category
          ? categories
          : entity === CategoryTaxLine
            ? links
            : counts,
      );
      manager.query.mockImplementation((sql: string) =>
        Promise.resolve(
          sql.includes("FROM category_groups")
            ? [{ id: "g-own", name: "Household" }]
            : [],
        ),
      );

      const result = await service.findAll(USER);

      const child = result.find((c) => c.id === "child");
      expect(child).toEqual(
        expect.objectContaining({
          categoryGroupId: null,
          budgetMark: null,
          effectiveCategoryGroupId: "g-own",
          effectiveCategoryGroupName: "Household",
          effectiveBudgetMark: "NEED",
        }),
      );
      const groupReads = manager.query.mock.calls.filter(([sql]) =>
        String(sql).includes("FROM category_groups"),
      );
      expect(groupReads).toHaveLength(1);
    });

    it("findOne adds them from one ancestry query", async () => {
      rows.set("child", category({ id: "child", parentId: "parent" }));
      manager.query.mockImplementation((sql: string) =>
        Promise.resolve(
          sql.includes("WITH RECURSIVE chain")
            ? [
                {
                  id: "child",
                  parent_id: "parent",
                  category_group_id: null,
                  budget_mark: null,
                  group_name: null,
                },
                {
                  id: "parent",
                  parent_id: "grand",
                  category_group_id: null,
                  budget_mark: "SAVING",
                  group_name: null,
                },
                {
                  id: "grand",
                  parent_id: null,
                  category_group_id: "g-own",
                  budget_mark: "NEED",
                  group_name: "Household",
                },
              ]
            : [],
        ),
      );

      const result = await service.findOne(USER, "child");

      expect(result).toEqual(
        expect.objectContaining({
          effectiveCategoryGroupId: "g-own",
          effectiveCategoryGroupName: "Household",
          effectiveBudgetMark: "SAVING",
        }),
      );
    });
  });
});
