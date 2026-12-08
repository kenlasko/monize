import type { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";
import { withUserContext } from "@/common/db/with-context";
import { Currency } from "@/currencies/entities/currency.entity";
import type { BulkUpdateFilterDto } from "@/transactions/dto/bulk-update.dto";
import { TransactionSplit } from "@/transactions/entities/transaction-split.entity";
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
 * INV-REPORT-006: a split line reads as the whole row it stands for, in the
 * register and in what a select-all does to it.
 *
 * Chequing holds a split S of -100 EUR: Groceries -60 and a -40 line to
 * Savings, and a plain Groceries row R of -70. The Transfers filter and the
 * `is:transfer` search list S by its transfer line alone; a bulk
 * recategorization through either view reaches S but leaves its Groceries
 * line alone. Under a category or transfer filter an amount range reads the
 * shown line, not the parent's -100, in the listing, its filtered balance,
 * the export and the select-all.
 */
describe("a split's transfer line in the register and its bulk commands (integration)", () => {
  let app: TestingModule;
  let db: DataSource;
  let service: TransactionsService;
  let userId: string;
  let chequing: string;
  let savings: string;
  let groceries: string;
  let dining: string;
  let splitId: string;
  let plainId: string;

  beforeAll(async () => {
    app = await createIntegrationModule([TransactionsModule]);
    db = app.get(DataSource);
    service = app.get(TransactionsService);
    await db
      .getRepository(Currency)
      .save([{ code: "EUR", name: "Euro", symbol: "€", decimalPlaces: 2 }]);
  });
  afterAll(async () => {
    await app?.close();
  });

  const asUser = <T>(fn: () => Promise<T>): Promise<T> =>
    withUserContext(userId, fn);

  beforeEach(async () => {
    userId = (await createTestUserDirect(db)).id;
    chequing = (
      await createTestAccount(db, userId, {
        name: "Chequing",
        currencyCode: "EUR",
      })
    ).id;
    savings = (
      await createTestAccount(db, userId, {
        name: "Savings",
        currencyCode: "EUR",
      })
    ).id;
    groceries = (await createTestCategory(db, userId, { name: "Groceries" }))
      .id;
    dining = (await createTestCategory(db, userId, { name: "Dining" })).id;
    await asUser(async () => {
      splitId = (
        await service.create(userId, {
          accountId: chequing,
          transactionDate: "2026-11-02",
          amount: -100,
          currencyCode: "EUR",
          isSplit: true,
          splits: [
            { categoryId: groceries, amount: -60 },
            { transferAccountId: savings, amount: -40 },
          ],
        })
      ).id;
      plainId = (
        await service.create(userId, {
          accountId: chequing,
          transactionDate: "2026-11-03",
          amount: -70,
          currencyCode: "EUR",
          categoryId: groceries,
        })
      ).id;
    });
  });

  /** The register's page for Chequing under a filter, as the page asks. */
  function listing(options: {
    categoryIds?: string[];
    search?: string;
    amountFrom?: number;
    amountTo?: number;
  }) {
    return asUser(() =>
      service.findAll(
        userId,
        [chequing],
        undefined,
        undefined,
        options.categoryIds,
        undefined,
        1,
        50,
        false,
        options.search,
        undefined,
        options.amountFrom,
        options.amountTo,
      ),
    );
  }

  /** Each listed row with the amounts of the lines it hydrated. */
  function shown(
    rows: {
      id: string;
      splits?: { amount: number }[] | null;
    }[],
  ): Record<string, number[]> {
    return Object.fromEntries(
      rows.map((row) => [
        row.id,
        (row.splits ?? [])
          .map((line) => Number(line.amount))
          .sort((a, b) => a - b),
      ]),
    );
  }

  async function lineCategories(): Promise<(string | null)[]> {
    const lines = await db.getRepository(TransactionSplit).find({
      where: { transactionId: splitId },
      order: { amount: "ASC" },
    });
    return lines.map((line) => line.categoryId);
  }

  describe("selection", () => {
    it("lists the split by its transfer line under the Transfers filter and is:transfer alike", async () => {
      const byFilter = await listing({ categoryIds: ["transfer"] });
      const bySearch = await listing({ search: "is:transfer" });

      expect(shown(byFilter.data)).toEqual({ [splitId]: [-40] });
      expect(shown(bySearch.data)).toEqual({ [splitId]: [-40] });
      expect(byFilter.startingBalance).toBe(-40);
      // The search reads the line it shows, as the filter does.
      expect(bySearch.startingBalance).toBe(-40);
    });

    it("selects the split for a select-all through either view", async () => {
      const filters: BulkUpdateFilterDto[] = [
        { accountIds: [chequing], categoryIds: ["transfer"] },
        { accountIds: [chequing], search: "is:transfer" },
      ];
      for (const viewFilters of filters) {
        expect(
          await asUser(() =>
            service.countBulkSelection(userId, {
              mode: "filter",
              filters: viewFilters,
            }),
          ),
        ).toBe(1);
      }
    });
  });

  describe("mutation", () => {
    // A command that acts on the whole transaction reaches the whole split,
    // as under a real category filter: a select-all delete through the
    // Transfers filter removes the split, its Groceries line with it, and
    // leaves the plain Groceries row (split-bulk-update.md).
    it("deletes the whole split a select-all reaches through the Transfers filter", async () => {
      const result = await asUser(() =>
        service.bulkDelete(userId, {
          mode: "filter",
          filters: { accountIds: [chequing], categoryIds: ["transfer"] },
        }),
      );

      expect(result.deleted).toBeGreaterThanOrEqual(1);
      expect(
        await db.getRepository(TransactionSplit).count({
          where: { transactionId: splitId },
        }),
      ).toBe(0);
      expect(
        await db.query("SELECT id FROM transactions WHERE id = ANY($1)", [
          [splitId, plainId],
        ]),
      ).toEqual([{ id: plainId }]);
    });

    it("leaves the split's category line alone when the Transfers filter matched its transfer line", async () => {
      const result = await asUser(() =>
        service.bulkUpdate(userId, {
          mode: "filter",
          filters: { accountIds: [chequing], categoryIds: ["transfer"] },
          categoryFilterIds: ["transfer"],
          categoryId: dining,
        }),
      );

      expect(result.updated).toBe(0);
      expect(result.skipped).toBe(1);
      expect(await lineCategories()).toEqual([groceries, null]);
    });

    it("leaves it alone through an is:transfer search, in filter and ids mode", async () => {
      await asUser(() =>
        service.bulkUpdate(userId, {
          mode: "filter",
          filters: { accountIds: [chequing], search: "is:transfer" },
          categoryId: dining,
        }),
      );
      await asUser(() =>
        service.bulkUpdate(userId, {
          mode: "ids",
          transactionIds: [splitId],
          searchFilter: "is:transfer",
          categoryId: dining,
        }),
      );

      expect(await lineCategories()).toEqual([groceries, null]);
    });

    it("still recategorizes the line a category filter shows", async () => {
      await asUser(() =>
        service.bulkUpdate(userId, {
          mode: "ids",
          transactionIds: [splitId],
          categoryFilterIds: [groceries],
          categoryId: dining,
        }),
      );

      expect(await lineCategories()).toEqual([dining, null]);
    });
  });

  describe("amount range", () => {
    // Under a category filter the register draws a split by its in-range
    // lines, so a recategorization rewrites those and no line it hid
    // (split-bulk-update.md I2): of a split's two Groceries lines, -30 and
    // -70, a range up to -50 shows and rewrites only the -70.
    it("recategorizes only the in-range lines the register shows", async () => {
      const twoLines = await asUser(() =>
        service.create(userId, {
          accountId: chequing,
          transactionDate: "2026-11-04",
          amount: -100,
          currencyCode: "EUR",
          isSplit: true,
          splits: [
            { categoryId: groceries, amount: -30 },
            { categoryId: groceries, amount: -70 },
          ],
        }),
      );
      const shownLines = async (mode: "filter" | "ids") => {
        await asUser(() =>
          service.bulkUpdate(userId, {
            ...(mode === "filter"
              ? {
                  mode,
                  filters: {
                    accountIds: [chequing],
                    categoryIds: [groceries],
                    amountTo: -50,
                  },
                }
              : {
                  mode,
                  transactionIds: [twoLines.id],
                  categoryFilterIds: [groceries],
                  amountFilterTo: -50,
                }),
            categoryId: dining,
          }),
        );
        const lines = await db.getRepository(TransactionSplit).find({
          where: { transactionId: twoLines.id },
          order: { amount: "ASC" },
        });
        return lines.map((line) => [Number(line.amount), line.categoryId]);
      };

      expect(await shownLines("ids")).toEqual([
        [-70, dining],
        [-30, groceries],
      ]);
      await db.query(
        "UPDATE transaction_splits SET category_id = $1 WHERE transaction_id = $2",
        [groceries, twoLines.id],
      );
      expect(await shownLines("filter")).toEqual([
        [-70, dining],
        [-30, groceries],
      ]);
    });

    // A hand-picked split under a tag filter and a range: the register shows
    // its tagged line in range only, and only that line is rewritten.
    it("recategorizes only the in-range lines a tag filter shows, in ids mode", async () => {
      const parent = await asUser(() =>
        service.create(userId, {
          accountId: chequing,
          transactionDate: "2026-11-05",
          amount: -100,
          currencyCode: "EUR",
          isSplit: true,
          splits: [
            { categoryId: groceries, amount: -30 },
            { categoryId: groceries, amount: -70 },
          ],
        }),
      );
      const [{ id: tagId }] = await db.query(
        "INSERT INTO tags (user_id, name) VALUES ($1, 'trip') RETURNING id",
        [userId],
      );
      await db.query(
        "INSERT INTO transaction_tags (transaction_id, tag_id) VALUES ($1, $2)",
        [parent.id, tagId],
      );

      await asUser(() =>
        service.bulkUpdate(userId, {
          mode: "ids",
          transactionIds: [parent.id],
          tagFilterIds: [tagId],
          amountFilterTo: -50,
          categoryId: dining,
        }),
      );

      const lines = await db.getRepository(TransactionSplit).find({
        where: { transactionId: parent.id },
        order: { amount: "ASC" },
      });
      expect(lines.map((l) => [Number(l.amount), l.categoryId])).toEqual([
        [-70, dining],
        [-30, groceries],
      ]);
    });

    // With no range the tag filter alone draws a split whose parent carries
    // no tag by its tagged lines: only the tagged line is rewritten, in both
    // selection modes (INV-REPORT-006, split-bulk-update.md I2).
    it.each(["ids", "filter"] as const)(
      "recategorizes only the line carrying the tag, %s mode",
      async (mode) => {
        const parent = await asUser(() =>
          service.create(userId, {
            accountId: chequing,
            transactionDate: "2026-11-06",
            amount: -100,
            currencyCode: "EUR",
            isSplit: true,
            splits: [
              { categoryId: groceries, amount: -30 },
              { categoryId: groceries, amount: -70 },
            ],
          }),
        );
        const [{ id: tagId }] = await db.query(
          "INSERT INTO tags (user_id, name) VALUES ($1, 'trip') RETURNING id",
          [userId],
        );
        const tagged = await db.getRepository(TransactionSplit).findOneOrFail({
          where: { transactionId: parent.id, amount: -30 },
        });
        await db.query(
          "INSERT INTO transaction_split_tags (transaction_split_id, tag_id) VALUES ($1, $2)",
          [tagged.id, tagId],
        );

        await asUser(() =>
          service.bulkUpdate(userId, {
            ...(mode === "ids"
              ? { mode, transactionIds: [parent.id], tagFilterIds: [tagId] }
              : {
                  mode,
                  filters: { accountIds: [chequing], tagIds: [tagId] },
                }),
            categoryId: dining,
          }),
        );

        const lines = await db.getRepository(TransactionSplit).find({
          where: { transactionId: parent.id },
          order: { amount: "ASC" },
        });
        expect(lines.map((l) => [Number(l.amount), l.categoryId])).toEqual([
          [-70, groceries],
          [-30, dining],
        ]);
      },
    );

    it("reads the shown category line, not the parent, under a category filter", async () => {
      const lineInRange = await listing({
        categoryIds: [groceries],
        amountFrom: -65,
        amountTo: -55,
      });
      const parentInRange = await listing({
        categoryIds: [groceries],
        amountFrom: -105,
        amountTo: -95,
      });

      expect(shown(lineInRange.data)).toEqual({ [splitId]: [-60] });
      expect(lineInRange.startingBalance).toBe(-60);
      expect(parentInRange.data).toEqual([]);
    });

    it.each([
      ["the Transfers filter", { categoryIds: ["transfer"] }],
      ["an is:transfer search", { search: "is:transfer" }],
    ])("reads the shown transfer line under %s", async (_view, view) => {
      const page = await listing({ ...view, amountFrom: -45, amountTo: -35 });
      const parentRange = await listing({
        ...view,
        amountFrom: -105,
        amountTo: -95,
      });

      expect(shown(page.data)).toEqual({ [splitId]: [-40] });
      expect(page.startingBalance).toBe(-40);
      expect(parentRange.data).toEqual([]);
    });

    it("keeps reading the whole row when no filter draws the split by its lines", async () => {
      const page = await listing({ amountFrom: -105, amountTo: -95 });

      expect(shown(page.data)).toEqual({ [splitId]: [-60, -40] });
    });

    it("selects for a select-all the split the register lists for its shown line", async () => {
      const count = await asUser(() =>
        service.countBulkSelection(userId, {
          mode: "filter",
          filters: {
            accountIds: [chequing],
            categoryIds: [groceries],
            amountFrom: -65,
            amountTo: -55,
          },
        }),
      );

      expect(count).toBe(1);
      expect(plainId).toBeDefined();
    });
  });

  describe("export", () => {
    it("exports the split with only the lines the register shows", async () => {
      const base = {
        accountIds: [chequing],
        includeInvestmentBrokerage: false,
        jointAccountIds: [],
        sortBy: "date" as const,
        sortDirection: "ASC" as const,
      };
      const transfers = await asUser(() =>
        service.findRegisterExportRows(userId, {
          ...base,
          categoryIds: ["transfer"],
        }),
      );
      const ranged = await asUser(() =>
        service.findRegisterExportRows(userId, {
          ...base,
          categoryIds: [groceries],
          amountFrom: -65,
          amountTo: -55,
        }),
      );

      expect(shown(transfers)).toEqual({ [splitId]: [-40] });
      expect(shown(ranged)).toEqual({ [splitId]: [-60] });
    });
  });
});
