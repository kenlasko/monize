import { ConflictException, NotFoundException } from "@nestjs/common";
import { DataSource } from "typeorm";

import { AccountsModule } from "@/accounts/accounts.module";
import { AccountsService } from "@/accounts/accounts.service";
import { CategoriesModule } from "@/categories/categories.module";
import { CategoriesService } from "@/categories/categories.service";
import { withUserContext } from "@/common/db/with-context";
import { PayeeAutoMergeService } from "@/payees/payee-auto-merge.service";
import { PayeesModule } from "@/payees/payees.module";
import { PayeesService } from "@/payees/payees.service";
import {
  SavedFilterParams,
  SavedFilterSurface,
} from "@/saved-filters/saved-filter.types";
import { SavedFiltersModule } from "@/saved-filters/saved-filters.module";
import { SavedFiltersService } from "@/saved-filters/saved-filters.service";
import { TagsModule } from "@/tags/tags.module";
import { TagsService } from "@/tags/tags.service";

import {
  cleanTables,
  createEnforcedIntegrationModule,
  createTestUserDirect,
  EnforcedIntegrationHarness,
} from "../helpers/integration-setup";
import { holdLock, waitForLockWaiters } from "../helpers/race";

/**
 * Saved filters against PostgreSQL as the unprivileged runtime role: the unique
 * index that ignores case, the row-level-security policy, a payee merge that
 * moves the ids kept in the JSON (INV-PAYEE-003), and a delete that a saved
 * filter never stops. A mocked repository can show none of the four.
 */
describe("Saved filters (integration)", () => {
  jest.setTimeout(240000);

  let harness: EnforcedIntegrationHarness;
  /** The table owner: seeds and inspects. Never the connection under test. */
  let db: DataSource;
  let savedFilters: SavedFiltersService;
  let userId: string;
  let otherUserId: string;

  const asUser = <T>(fn: () => Promise<T>, id = userId): Promise<T> =>
    withUserContext(id, fn);
  const create = (
    name: string,
    {
      surface = "transactions" as SavedFilterSurface,
      filters = { timePeriod: "THIS_MONTH" } as SavedFilterParams,
      owner = userId,
    } = {},
  ) =>
    asUser(() => savedFilters.create(owner, { surface, name, filters }), owner);
  const filtersOf = async (id: string) =>
    (await db.query(`SELECT filters FROM saved_filters WHERE id = $1`, [id]))[0]
      ?.filters;
  const insert = async (sql: string, params: unknown[]): Promise<string> =>
    (await db.query(sql, params))[0].id;
  const seedPayee = (name: string) =>
    insert(`INSERT INTO payees (user_id, name) VALUES ($1, $2) RETURNING id`, [
      userId,
      name,
    ]);

  beforeAll(async () => {
    harness = await createEnforcedIntegrationModule([
      SavedFiltersModule,
      PayeesModule,
      TagsModule,
      CategoriesModule,
      AccountsModule,
    ]);
    db = harness.owner;
    savedFilters = harness.module.get(SavedFiltersService);
    await db.query(
      `INSERT INTO currencies (code, name, symbol, decimal_places)
       VALUES ('USD', 'US Dollar', '$', 2) ON CONFLICT DO NOTHING`,
    );
  });

  afterAll(async () => {
    if (harness) await harness.close();
  });

  beforeEach(async () => {
    await cleanTables(db, [
      "saved_filters",
      "accounts",
      "categories",
      "tags",
      "payee_aliases",
      "payees",
      "users",
    ]);
    userId = (await createTestUserDirect(db)).id;
    otherUserId = (await createTestUserDirect(db)).id;
  });

  it("stores what was sent with its ids as lists, lists by name ignoring case, and never says whose it is", async () => {
    const filters = {
      search: "50% off, café 'x'; --",
      payeeIds: "a,b",
      tagIds: ["c"],
      excludePayeeIds: "",
    };
    const rent = await create("rent", { filters });
    await create("Zoo");
    await create("Bills");
    await create("Trades", { surface: "investmentTrades" });

    expect(Object.keys(rent).sort()).toEqual(
      ["createdAt", "filters", "id", "name", "surface", "updatedAt"].sort(),
    );
    const listed = await asUser(() =>
      savedFilters.list(userId, "transactions"),
    );
    expect(listed.map((f) => f.name)).toEqual(["Bills", "rent", "Zoo"]);
    expect(listed[1]).toEqual(rent);
    expect(listed[1].filters).toEqual({ ...filters, payeeIds: ["a", "b"] });
  });

  it("keeps the account filters every picker offers as a list of their own", async () => {
    await create("Cards");
    const cards = await create("Cards", {
      surface: "accounts",
      filters: {
        accountTypes: ["CREDIT_CARD"],
        institutionIds: "a,b",
        accountStatus: "active",
      },
    });

    const listed = await asUser(() => savedFilters.list(userId, "accounts"));
    expect(listed).toEqual([cards]);
    expect(cards.filters).toEqual({
      accountTypes: ["CREDIT_CARD"],
      institutionIds: ["a", "b"],
      accountStatus: "active",
    });
  });

  describe("a name", () => {
    it("is taken in any case on the same page, and free on another or for another person", async () => {
      await create("Groceries");

      await expect(create("GROCERIES")).rejects.toThrow(
        new ConflictException(
          'This page already has a saved filter named "GROCERIES". Choose another name.',
        ),
      );
      await expect(
        create("groceries", { surface: "bills" }),
      ).resolves.toBeDefined();
      await expect(
        create("groceries", { owner: otherUserId }),
      ).resolves.toBeDefined();
    });

    it("cannot be taken twice by two requests at once", async () => {
      const results = await Promise.allSettled([
        create("Groceries"),
        create("groceries"),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([
        "fulfilled",
        "rejected",
      ]);
      const refused = results.find((r) => r.status === "rejected");
      expect((refused as PromiseRejectedResult).reason).toBeInstanceOf(
        ConflictException,
      );
    });

    it("can change to its own in another case, and not to another filter's", async () => {
      await create("Groceries");
      const rent = await create("rent", { filters: { search: "rent" } });

      const renamed = await asUser(() =>
        savedFilters.update(userId, rent.id, { name: "Rent" }),
      );
      expect(renamed).toMatchObject({
        id: rent.id,
        name: "Rent",
        filters: { search: "rent" },
      });
      expect(renamed.updatedAt.getTime()).toBeGreaterThan(
        rent.updatedAt.getTime(),
      );
      await expect(
        asUser(() =>
          savedFilters.update(userId, rent.id, { name: "gROCERIES" }),
        ),
      ).rejects.toBeInstanceOf(ConflictException);
    });
  });

  it("replaces the filters whole, not key by key", async () => {
    const saved = await create("Rent", {
      filters: { search: "rent", timePeriod: "ALL" },
    });
    await asUser(() =>
      savedFilters.update(userId, saved.id, { filters: { tagIds: ["x"] } }),
    );
    expect(await filtersOf(saved.id)).toEqual({ tagIds: ["x"] });
  });

  it("keeps one person's filters from another", async () => {
    const mine = await create("Mine");

    await expect(
      asUser(() => savedFilters.list(otherUserId, "transactions"), otherUserId),
    ).resolves.toEqual([]);
    await expect(
      asUser(
        () => savedFilters.update(otherUserId, mine.id, { name: "Theirs" }),
        otherUserId,
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      asUser(() => savedFilters.remove(otherUserId, mine.id), otherUserId),
    ).rejects.toBeInstanceOf(NotFoundException);
    // The policy alone, without the service's own `userId`: a query that asks
    // for somebody else's rows by name finds none.
    await expect(
      asUser(() => savedFilters.list(userId, "transactions"), otherUserId),
    ).resolves.toEqual([]);

    await expect(
      asUser(() => savedFilters.remove(userId, mine.id)),
    ).resolves.toBeUndefined();
    expect(await filtersOf(mine.id)).toBeUndefined();
  });

  describe("a payee merge", () => {
    it("moves the payee in a list and in a joined list, and drops it from the hidden ones", async () => {
      const target = await seedPayee("Costco");
      const source = await seedPayee("Costco Wholesale");
      const bystander = await seedPayee("Walmart");
      const list = await create("list", {
        filters: { payeeIds: [source, bystander], search: "tea, milk" },
      });
      const joined = await create("joined", {
        filters: { payeeIds: `${source},${target}` },
      });
      // An id a client sent in capitals is the same payee.
      const capitals = await create("capitals", {
        filters: { payeeIds: [source.toUpperCase()] },
      });
      const hidden = await create("hidden", {
        filters: { excludePayeeIds: `${source},${bystander}` },
      });
      const untouched = await create("untouched", {
        filters: { payeeIds: `${bystander},${target}` },
      });
      // Another person's row naming the same id is not this person's.
      const theirs = await create("theirs", {
        filters: { payeeIds: [source] },
        owner: otherUserId,
      });

      const result = await asUser(() =>
        harness.module.get(PayeesService).mergePayees(userId, {
          targetPayeeId: target,
          sourcePayeeId: source,
          addAsAlias: false,
        }),
      );
      expect(result).toBeDefined();

      expect(await filtersOf(list.id)).toEqual({
        payeeIds: [target, bystander],
        search: "tea, milk",
      });
      expect(await filtersOf(joined.id)).toEqual({ payeeIds: [target] });
      expect(await filtersOf(capitals.id)).toEqual({ payeeIds: [target] });
      expect(await filtersOf(hidden.id)).toEqual({
        excludePayeeIds: [bystander],
      });
      expect(await filtersOf(untouched.id)).toEqual({
        payeeIds: [bystander, target],
      });
      expect(await filtersOf(theirs.id)).toEqual({ payeeIds: [source] });
    });

    it("waits for a save in progress and keeps what it wrote", async () => {
      const from = await seedPayee("Costco #12");
      const to = await seedPayee("Costco");
      const saved = await create("Shop", { filters: { payeeIds: [from] } });
      // Another device's Replace, written and not yet committed. A merge that
      // read the row without its lock would put the old filters back over it.
      const saving = await holdLock(
        db,
        `UPDATE saved_filters SET filters = $1::jsonb WHERE id = $2`,
        [JSON.stringify({ payeeIds: [from], search: "fuel" }), saved.id],
      );
      const merging = asUser(() =>
        harness.module.get(PayeesService).mergePayees(userId, {
          sourcePayeeId: from,
          targetPayeeId: to,
          addAsAlias: false,
        }),
      );
      try {
        await waitForLockWaiters(db, 1, { blockedBy: saving });
      } finally {
        await saving.release();
      }
      await merging;
      expect(await filtersOf(saved.id)).toEqual({
        payeeIds: [to],
        search: "fuel",
      });
    });

    it("moves it through Auto-Merge as well", async () => {
      const target = await seedPayee("Costco");
      const source = await seedPayee("COSTCO WHOLESALE #123");
      const saved = await create("Costco", { filters: { payeeIds: source } });

      const result = await asUser(() =>
        harness.module
          .get(PayeeAutoMergeService)
          .applyAutoMerge(userId, [
            { canonicalPayeeId: target, sourcePayeeIds: [source] },
          ]),
      );
      expect(result.failures).toEqual([]);
      expect(await filtersOf(saved.id)).toEqual({ payeeIds: target });
    });
  });

  it("never stops the records it names from being deleted, and keeps their ids", async () => {
    const payee = await seedPayee("Costco");
    const tag = await insert(
      `INSERT INTO tags (user_id, name) VALUES ($1, 'Trip') RETURNING id`,
      [userId],
    );
    const category = await insert(
      `INSERT INTO categories (user_id, name) VALUES ($1, 'Food') RETURNING id`,
      [userId],
    );
    const account = await insert(
      `INSERT INTO accounts (user_id, name, account_type, currency_code,
                             current_balance, opening_balance)
       VALUES ($1, 'Chequing', 'CHEQUING', 'USD', 0, 0) RETURNING id`,
      [userId],
    );
    const filters = {
      payeeIds: [payee],
      tagIds: [tag],
      categoryIds: [category],
      accountIds: [account],
    };
    const saved = await create("Everything", { filters });

    const { module } = harness;
    await asUser(() => module.get(PayeesService).remove(userId, payee));
    await asUser(() => module.get(TagsService).remove(userId, tag));
    await asUser(() => module.get(CategoriesService).remove(userId, category));
    await asUser(() => module.get(AccountsService).delete(userId, account));

    for (const [table, id] of [
      ["payees", payee],
      ["tags", tag],
      ["categories", category],
      ["accounts", account],
    ]) {
      expect(
        await db.query(`SELECT id FROM ${table} WHERE id = $1`, [id]),
      ).toEqual([]);
    }
    expect(await filtersOf(saved.id)).toEqual(filters);
  });

  it("refuses a page the API does not know at the database as well", async () => {
    await expect(
      db.query(
        `INSERT INTO saved_filters (user_id, surface, name, filters)
         VALUES ($1, 'reports', 'x', '{}'::jsonb)`,
        [userId],
      ),
    ).rejects.toThrow(/saved_filters_surface_check/);
  });
});
