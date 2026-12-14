import type { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";
import {
  ActionHistoryService,
  settlePendingHistoryWrites,
} from "@/action-history/action-history.service";
import { withUserContext } from "@/common/db/with-context";
import { Currency } from "@/currencies/entities/currency.entity";
import { Tag } from "@/tags/entities/tag.entity";
import type { BulkUpdateDto } from "@/transactions/dto/bulk-update.dto";
import { TransactionsModule } from "@/transactions/transactions.module";
import { TransactionsService } from "@/transactions/transactions.service";
import {
  createIntegrationModule,
  createTestUserDirect,
} from "../helpers/integration-setup";
import {
  createTestAccount,
  createTestCategory,
} from "../helpers/test-factories";

/**
 * A bulk tag change through a filter that lists a split by some of its lines
 * tags those lines, not the split parent (issue #3031,
 * docs/specs/split-bulk-update.md decision 4), and its undo and redo put the
 * line tags back exactly. Against PostgreSQL, so the line read
 * (`readShownSplitLineTags`) and the undo's line-tag restore run as written.
 */
describe("Bulk tags on split transactions reach the lines the register shows", () => {
  let app: TestingModule;
  let db: DataSource;
  let service: TransactionsService;
  let history: ActionHistoryService;
  let userId: string;
  let accountId: string;

  const asUser = <T>(fn: () => Promise<T>) => withUserContext(userId, fn);

  beforeAll(async () => {
    app = await createIntegrationModule([TransactionsModule]);
    db = app.get(DataSource);
    service = app.get(TransactionsService);
    history = app.get(ActionHistoryService, { strict: false });
    await db
      .getRepository(Currency)
      .save([{ code: "EUR", name: "Euro", symbol: "€", decimalPlaces: 2 }]);
  });
  afterAll(async () => {
    await app?.close();
  });
  beforeEach(async () => {
    userId = (await createTestUserDirect(db)).id;
    accountId = (await createTestAccount(db, userId, { currencyCode: "EUR" }))
      .id;
  });

  async function newTag(name: string): Promise<string> {
    return (await db.getRepository(Tag).save({ userId, name })).id;
  }

  async function tagParent(transactionId: string, tagId: string) {
    await db.query(
      "INSERT INTO transaction_tags (transaction_id, tag_id) VALUES ($1,$2)",
      [transactionId, tagId],
    );
  }

  async function tagLine(splitId: string, tagId: string) {
    await db.query(
      "INSERT INTO transaction_split_tags (transaction_split_id, tag_id) VALUES ($1,$2)",
      [splitId, tagId],
    );
  }

  async function parentTags(transactionId: string): Promise<string[]> {
    const rows: { tag_id: string }[] = await db.query(
      "SELECT tag_id FROM transaction_tags WHERE transaction_id = $1 ORDER BY tag_id",
      [transactionId],
    );
    return rows.map((row) => row.tag_id);
  }

  async function lineTags(splitId: string): Promise<string[]> {
    const rows: { tag_id: string }[] = await db.query(
      "SELECT tag_id FROM transaction_split_tags WHERE transaction_split_id = $1 ORDER BY tag_id",
      [splitId],
    );
    return rows.map((row) => row.tag_id);
  }

  async function lineIn(
    transactionId: string,
    categoryId: string,
  ): Promise<string> {
    const [row]: { id: string }[] = await db.query(
      "SELECT id FROM transaction_splits WHERE transaction_id = $1 AND category_id = $2",
      [transactionId, categoryId],
    );
    return row.id;
  }

  async function createSplit(
    lines: {
      amount: number;
      categoryId?: string;
      transferAccountId?: string;
    }[],
  ): Promise<string> {
    const amount = lines.reduce((sum, line) => sum + line.amount, 0);
    const row = await service.create(userId, {
      accountId,
      amount,
      currencyCode: "EUR",
      transactionDate: "2026-11-02",
      splits: lines,
    });
    return row.id;
  }

  /** A split with a Groceries and a Fuel line, a plain Groceries row. */
  async function seedGroceries() {
    const groceries = (
      await createTestCategory(db, userId, { name: "Groceries" })
    ).id;
    const fuel = (await createTestCategory(db, userId, { name: "Fuel" })).id;
    const split = await createSplit([
      { amount: -10, categoryId: groceries },
      { amount: -20, categoryId: fuel },
    ]);
    const plain = (
      await service.create(userId, {
        accountId,
        amount: -5,
        currencyCode: "EUR",
        transactionDate: "2026-11-02",
        categoryId: groceries,
      })
    ).id;
    const groceriesLine = await lineIn(split, groceries);
    const fuelLine = await lineIn(split, fuel);
    const parentTag = await newTag("Household");
    const groceriesTag = await newTag("Weekly");
    const fuelTag = await newTag("Car");
    await tagParent(split, parentTag);
    await tagLine(groceriesLine, groceriesTag);
    await tagLine(fuelLine, fuelTag);
    return {
      groceries,
      split,
      plain,
      groceriesLine,
      fuelLine,
      parentTag,
      groceriesTag,
      fuelTag,
    };
  }

  it.each(["ids", "filter"] as const)(
    "tags only the split line in the filtered category, and the plain row (%s mode)",
    async (mode) => {
      await asUser(async () => {
        const seeded = await seedGroceries();
        const trip = await newTag("Trip");
        const dto: BulkUpdateDto =
          mode === "ids"
            ? {
                mode,
                transactionIds: [seeded.split, seeded.plain],
                categoryFilterIds: [seeded.groceries],
                tagIds: [trip],
              }
            : {
                mode,
                filters: {
                  accountIds: [accountId],
                  categoryIds: [seeded.groceries],
                },
                categoryFilterIds: [seeded.groceries],
                tagIds: [trip],
              };

        const result = await service.bulkUpdate(userId, dto);

        expect(result.updated).toBe(2);
        expect(await lineTags(seeded.groceriesLine)).toEqual([trip]);
        expect(await lineTags(seeded.fuelLine)).toEqual([seeded.fuelTag]);
        expect(await parentTags(seeded.split)).toEqual([seeded.parentTag]);
        expect(await parentTags(seeded.plain)).toEqual([trip]);
      });
    },
  );

  it("undoes and redoes the line tags exactly", async () => {
    const seeded = await asUser(() => seedGroceries());
    const trip = await asUser(() => newTag("Trip"));
    await asUser(() =>
      service.bulkUpdate(userId, {
        mode: "ids",
        transactionIds: [seeded.split, seeded.plain],
        categoryFilterIds: [seeded.groceries],
        tagIds: [trip],
      }),
    );

    await settlePendingHistoryWrites();
    await asUser(() => history.undo(userId));

    expect(await lineTags(seeded.groceriesLine)).toEqual([seeded.groceriesTag]);
    expect(await lineTags(seeded.fuelLine)).toEqual([seeded.fuelTag]);
    expect(await parentTags(seeded.split)).toEqual([seeded.parentTag]);
    expect(await parentTags(seeded.plain)).toEqual([]);
    // The line's category was not recorded, so the undo left it alone.
    const [line]: { category_id: string }[] = await db.query(
      "SELECT category_id FROM transaction_splits WHERE id = $1",
      [seeded.groceriesLine],
    );
    expect(line.category_id).toBe(seeded.groceries);

    await settlePendingHistoryWrites();
    await asUser(() => history.redo(userId));

    expect(await lineTags(seeded.groceriesLine)).toEqual([trip]);
    expect(await lineTags(seeded.fuelLine)).toEqual([seeded.fuelTag]);
    expect(await parentTags(seeded.split)).toEqual([seeded.parentTag]);
    expect(await parentTags(seeded.plain)).toEqual([trip]);
  });

  it("refuses the undo, writing nothing, once a tag a line held is deleted", async () => {
    const seeded = await asUser(() => seedGroceries());
    const trip = await asUser(() => newTag("Trip"));
    await asUser(() =>
      service.bulkUpdate(userId, {
        mode: "ids",
        transactionIds: [seeded.split, seeded.plain],
        categoryFilterIds: [seeded.groceries],
        tagIds: [trip],
      }),
    );
    await db.query("DELETE FROM tags WHERE id = $1", [seeded.groceriesTag]);

    await settlePendingHistoryWrites();
    await expect(asUser(() => history.undo(userId))).rejects.toThrow(
      /deleted since/,
    );

    expect(await lineTags(seeded.groceriesLine)).toEqual([trip]);
    expect(await parentTags(seeded.plain)).toEqual([trip]);
  });

  it("under a tag filter, clears the tag from a parent that carries it and from a line that does", async () => {
    await asUser(async () => {
      const food = (await createTestCategory(db, userId, { name: "Food" })).id;
      const fun = (await createTestCategory(db, userId, { name: "Fun" })).id;
      const filtered = await newTag("Holiday");
      const other = await newTag("Receipt");
      // Listed because the PARENT carries the filtered tag.
      const parentTagged = await createSplit([
        { amount: -10, categoryId: food },
        { amount: -20, categoryId: fun },
      ]);
      await tagParent(parentTagged, filtered);
      const parentTaggedFun = await lineIn(parentTagged, fun);
      await tagLine(parentTaggedFun, other);
      // Listed because ONE LINE carries the filtered tag.
      const lineTagged = await createSplit([
        { amount: -30, categoryId: food },
        { amount: -40, categoryId: fun },
      ]);
      await tagParent(lineTagged, other);
      const lineTaggedFood = await lineIn(lineTagged, food);
      const lineTaggedFun = await lineIn(lineTagged, fun);
      await tagLine(lineTaggedFood, filtered);
      await tagLine(lineTaggedFun, other);

      await service.bulkUpdate(userId, {
        mode: "filter",
        filters: { accountIds: [accountId], tagIds: [filtered] },
        tagFilterIds: [filtered],
        tagIds: [],
      });

      // The parent took the change; its lines kept theirs.
      expect(await parentTags(parentTagged)).toEqual([]);
      expect(await lineTags(parentTaggedFun)).toEqual([other]);
      // Only the line the filter showed took it; the parent kept its tag.
      expect(await lineTags(lineTaggedFood)).toEqual([]);
      expect(await lineTags(lineTaggedFun)).toEqual([other]);
      expect(await parentTags(lineTagged)).toEqual([other]);
    });
  });

  it("tags the whole split under the Transfers filter, which shows no category line", async () => {
    await asUser(async () => {
      const savings = (
        await createTestAccount(db, userId, {
          name: "Savings",
          currencyCode: "EUR",
        })
      ).id;
      const food = (await createTestCategory(db, userId, { name: "Food" })).id;
      const split = await createSplit([
        { amount: -10, categoryId: food },
        { amount: -20, transferAccountId: savings },
      ]);
      const foodLine = await lineIn(split, food);
      const trip = await newTag("Trip");

      await service.bulkUpdate(userId, {
        mode: "ids",
        transactionIds: [split],
        categoryFilterIds: ["transfer"],
        tagIds: [trip],
      });

      expect(await parentTags(split)).toEqual([trip]);
      expect(await lineTags(foodLine)).toEqual([]);
    });
  });
});
