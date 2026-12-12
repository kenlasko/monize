import { ConflictException, NotFoundException } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";
import { CategoriesModule } from "@/categories/categories.module";
import { CategoriesService } from "@/categories/categories.service";
import { CategoryGroupsService } from "@/categories/category-groups.service";
import { withUserContext } from "@/common/db/with-context";
import {
  createIntegrationModule,
  cleanTables,
  createTestUserDirect,
} from "../helpers/integration-setup";

// docs/specs/category-tax-groups.md task B2: category groups, budget
// marks and abbreviations through the services, against the real unique
// indexes, the composite foreign key and the type triggers (CT-1, CT-5).
describe("Category groups, marks and abbreviations (integration)", () => {
  jest.setTimeout(60000);

  let module: TestingModule;
  let db: DataSource;
  let categories: CategoriesService;
  let groups: CategoryGroupsService;
  let userId: string;
  let otherUserId: string;

  const asUser = <T>(fn: () => Promise<T>) => withUserContext(userId, fn);
  const createCategory = (dto: Parameters<CategoriesService["create"]>[1]) =>
    asUser(() => categories.create(userId, dto));
  const updateCategory = (
    id: string,
    dto: Parameters<CategoriesService["update"]>[2],
  ) => asUser(() => categories.update(userId, id, dto));
  const createGroup = (name: string) =>
    asUser(() => groups.create(userId, { name }));
  const stored = async (id: string) =>
    (
      await db.query(
        `SELECT category_type AS "type", budget_mark AS "mark",
                category_group_id AS "groupId", abbreviation
           FROM categories WHERE id = $1`,
        [id],
      )
    )[0];
  const count = async (table: string) =>
    Number(
      (
        await db.query(
          `SELECT COUNT(*)::int AS n FROM ${table} WHERE user_id = $1`,
          [userId],
        )
      )[0].n,
    );

  beforeAll(async () => {
    module = await createIntegrationModule([CategoriesModule]);
    db = module.get(DataSource);
    categories = module.get(CategoriesService);
    groups = module.get(CategoryGroupsService);
  });

  afterAll(async () => {
    await module.close();
  });

  beforeEach(async () => {
    await cleanTables(db, [
      "action_history",
      "custom_reports",
      "categories",
      "category_groups",
      "users",
    ]);
    userId = (await createTestUserDirect(db)).id;
    otherUserId = (await createTestUserDirect(db)).id;
  });

  describe("groups", () => {
    it("answers 409 for a name that differs only in case, and stores one group", async () => {
      await createGroup("Kids");

      await expect(createGroup("KIDS")).rejects.toBeInstanceOf(
        ConflictException,
      );
      expect(await count("category_groups")).toBe(1);
    });

    it("leaves the unique index the last word on a write that skips the service", async () => {
      await createGroup("Kids");

      await expect(
        db.query(
          `INSERT INTO category_groups (user_id, name) VALUES ($1, 'kIDs')`,
          [userId],
        ),
      ).rejects.toMatchObject({
        driverError: { constraint: "uq_category_groups_user_name" },
      });
    });

    it("lets another user have a group of the same name", async () => {
      await createGroup("Kids");

      await withUserContext(otherUserId, () =>
        groups.create(otherUserId, { name: "kids" }),
      );
    });

    it("lists each group with its own categories' count, and a delete clears them", async () => {
      const kids = await createGroup("Kids");
      const pets = await createGroup("Pets");
      const daycare = await createCategory({
        name: "Daycare",
        categoryGroupId: kids.id,
      });
      const school = await createCategory({
        name: "School",
        categoryGroupId: kids.id,
      });

      const listed = await asUser(() => groups.findAll(userId));
      expect(listed.map((g) => [g.name, g.categoryCount])).toEqual([
        ["Kids", 2],
        ["Pets", 0],
      ]);

      await expect(
        asUser(() => groups.remove(userId, kids.id)),
      ).resolves.toEqual({ categoriesCleared: 2, customReportsCleared: 0 });
      expect((await stored(daycare.id)).groupId).toBeNull();
      expect((await stored(school.id)).groupId).toBeNull();
      expect(await count("categories")).toBe(2);
      await expect(
        asUser(() => groups.remove(userId, pets.id)),
      ).resolves.toEqual({ categoriesCleared: 0, customReportsCleared: 0 });
    });

    // A report's `filters.categoryGroupIds` has no foreign key: the delete
    // counts the reports naming the group under their row locks, asks
    // (409) before leaving a dead id, and scrubs it when told to.
    describe("saved custom reports filtering on the group", () => {
      const report = async (owner: string, filters: object) =>
        (
          await db.query(
            `INSERT INTO custom_reports (user_id, name, filters)
             VALUES ($1, 'Report', $2::jsonb) RETURNING id`,
            [owner, JSON.stringify(filters)],
          )
        )[0].id as string;
      const filtersOf = async (id: string) =>
        (
          await db.query(`SELECT filters FROM custom_reports WHERE id = $1`, [
            id,
          ])
        )[0].filters;

      it("lists each group's report count, refuses the delete with 409, and scrubs the id with clearReferences", async () => {
        const kids = await createGroup("Kids");
        const pets = await createGroup("Pets");
        // The other user's report naming this group's id is not this user's
        // reference: neither counted nor touched.
        const theirs = await report(otherUserId, {
          categoryGroupIds: [kids.id],
        });
        const both = await report(userId, {
          categoryGroupIds: [kids.id.toUpperCase(), pets.id],
          accountIds: [],
        });
        const only = await report(userId, {
          categoryGroupIds: [kids.id],
          searchText: "rent",
        });
        await report(userId, { categoryGroupIds: [pets.id] });

        const listed = await asUser(() => groups.findAll(userId));
        expect(listed.map((g) => [g.name, g.customReportCount])).toEqual([
          ["Kids", 2],
          ["Pets", 2],
        ]);

        await expect(
          asUser(() => groups.remove(userId, kids.id)),
        ).rejects.toBeInstanceOf(ConflictException);
        expect(await count("category_groups")).toBe(2);
        expect((await filtersOf(both)).categoryGroupIds).toHaveLength(2);

        await expect(
          asUser(() => groups.remove(userId, kids.id, true)),
        ).resolves.toEqual({ categoriesCleared: 0, customReportsCleared: 2 });
        expect(await filtersOf(both)).toEqual({
          categoryGroupIds: [pets.id],
          accountIds: [],
        });
        // Nothing left: the key goes, so the report reads as unfiltered by
        // group rather than as a filter matching nothing.
        expect(await filtersOf(only)).toEqual({ searchText: "rent" });
        expect(await filtersOf(theirs)).toEqual({
          categoryGroupIds: [kids.id],
        });
        expect(await count("category_groups")).toBe(1);
      });

      it("deletes without asking when no report names the group", async () => {
        const kids = await createGroup("Kids");
        await report(userId, { categoryGroupIds: ["none"] });

        await expect(
          asUser(() => groups.remove(userId, kids.id)),
        ).resolves.toEqual({ categoriesCleared: 0, customReportsCleared: 0 });
      });
    });

    it("refuses another user's group on a category, with nothing written", async () => {
      const theirs = await withUserContext(otherUserId, () =>
        groups.create(otherUserId, { name: "Theirs" }),
      );

      await expect(
        createCategory({ name: "Daycare", categoryGroupId: theirs.id }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(await count("categories")).toBe(0);
    });
  });

  describe("budget marks (CT-1)", () => {
    it("clears the marks a type-changing move leaves unfit, a descendant's too, and lists them", async () => {
      const salary = await createCategory({ name: "Salary", type: "income" });
      const home = await createCategory({ name: "Home", budgetMark: "NEED" });
      const repairs = await createCategory({
        name: "Repairs",
        parentId: home.id,
        budgetMark: "WANT",
      });
      const tools = await createCategory({
        name: "Tools",
        parentId: repairs.id,
      });

      const moved = await updateCategory(home.id, { parentId: salary.id });

      expect(moved.categoryType).toBe("income");
      expect(moved.budgetMark).toBeNull();
      expect(
        moved.clearedValues.map((c) => [c.name, c.field, c.previous]).sort(),
      ).toEqual([
        ["Home", "budgetMark", "NEED"],
        ["Repairs", "budgetMark", "WANT"],
      ]);
      expect(await stored(home.id)).toMatchObject({
        type: "income",
        mark: null,
      });
      expect(await stored(repairs.id)).toMatchObject({
        type: "income",
        mark: null,
      });
      expect(await stored(tools.id)).toMatchObject({ type: "income" });
    });

    it("keeps marks a transfer type still takes", async () => {
      const savings = await createCategory({
        name: "Savings",
        budgetMark: "SAVING",
      });

      const retyped = await updateCategory(savings.id, { type: "transfer" });

      expect(retyped.clearedValues).toEqual([]);
      expect(await stored(savings.id)).toMatchObject({
        type: "transfer",
        mark: "SAVING",
      });
    });

    it("reads the effective mark and group through two ancestors", async () => {
      const kids = await createGroup("Kids");
      const family = await createCategory({
        name: "Family",
        categoryGroupId: kids.id,
        budgetMark: "NEED",
      });
      const school = await createCategory({
        name: "School",
        parentId: family.id,
      });
      const trips = await createCategory({
        name: "Trips",
        parentId: school.id,
      });

      const expected = {
        effectiveCategoryGroupId: kids.id,
        effectiveCategoryGroupName: "Kids",
        effectiveBudgetMark: "NEED",
      };
      const listed = await asUser(() => categories.findAll(userId));
      expect(listed.find((c) => c.id === trips.id)).toMatchObject({
        categoryGroupId: null,
        budgetMark: null,
        ...expected,
      });
      await expect(
        asUser(() => categories.findOne(userId, trips.id)),
      ).resolves.toMatchObject(expected);
      const ofType = await asUser(() =>
        categories.findByCategoryType(userId, "expense"),
      );
      expect(ofType.find((c) => c.id === trips.id)).toMatchObject(expected);
    });
  });

  describe("abbreviations (CT-5)", () => {
    it("answers 409 for one another category holds in any case, and allows its own in a new case", async () => {
      const groceries = await createCategory({
        name: "Groceries",
        abbreviation: " GR ",
      });
      expect((await stored(groceries.id)).abbreviation).toBe("GR");

      await expect(
        createCategory({ name: "Gas", abbreviation: "gr" }),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(await count("categories")).toBe(1);

      await updateCategory(groceries.id, { abbreviation: "gr" });
      expect((await stored(groceries.id)).abbreviation).toBe("gr");

      await updateCategory(groceries.id, { abbreviation: "" });
      expect((await stored(groceries.id)).abbreviation).toBeNull();
    });
  });
});
