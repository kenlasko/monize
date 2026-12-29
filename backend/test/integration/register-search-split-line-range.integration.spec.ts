import type { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";
import { withUserContext } from "@/common/db/with-context";
import { Currency } from "@/currencies/entities/currency.entity";
import type { AmountDirection } from "@/transactions/amount-range.util";
import type { BulkUpdateDto } from "@/transactions/dto/bulk-update.dto";
import type { CreateTransactionDto } from "@/transactions/dto/create-transaction.dto";
import { TransactionStatus } from "@/transactions/entities/transaction.entity";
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
 * INV-REPORT-006: a search draws a split by its matching lines, so an amount
 * range beside it compares each shown line's own amount, as it does under a
 * category or tag filter: in the listing, its balance, the filtered totals,
 * the export, the select-all and the lines a recategorization rewrites.
 *
 * Chequing holds a split S of -100 EUR: Groceries -60 with the memo "coffee"
 * and Household -40 with the memo "rent". The search "coffee" shows S by its
 * -60 line, so a range of -70 to -50 holds the line while the parent's -100
 * falls outside it, and a range of -105 to -95 holds the parent and no line.
 *
 * The same surfaces agree under an amount direction, which reads the bounds as
 * sizes, and under a status filter.
 */
describe("an amount range beside a search reads the shown split line (integration)", () => {
  let app: TestingModule;
  let db: DataSource;
  let service: TransactionsService;
  let userId: string;
  let chequing: string;
  let groceries: string;
  let household: string;
  let dining: string;
  let splitId: string;

  const LINE_RANGE = { amountFrom: -70, amountTo: -50 };
  const PARENT_RANGE = { amountFrom: -105, amountTo: -95 };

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
    groceries = (await createTestCategory(db, userId, { name: "Groceries" }))
      .id;
    household = (await createTestCategory(db, userId, { name: "Household" }))
      .id;
    dining = (await createTestCategory(db, userId, { name: "Dining" })).id;
    splitId = (
      await asUser(() =>
        service.create(userId, {
          accountId: chequing,
          transactionDate: "2026-11-02",
          amount: -100,
          currencyCode: "EUR",
          isSplit: true,
          splits: [
            { categoryId: groceries, amount: -60, memo: "coffee" },
            { categoryId: household, amount: -40, memo: "rent" },
          ],
        }),
      )
    ).id;
  });

  type Range = { amountFrom?: number; amountTo?: number };

  function listing(search: string, range: Range) {
    return asUser(() =>
      service.findAll(
        userId,
        [chequing],
        undefined,
        undefined,
        undefined,
        undefined,
        1,
        50,
        false,
        search,
        undefined,
        range.amountFrom,
        range.amountTo,
      ),
    );
  }

  function shown(
    rows: { id: string; splits?: { amount: number }[] | null }[],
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

  function totals(search: string, range: Range) {
    return asUser(() =>
      service.getSummary(
        userId,
        [chequing],
        undefined,
        undefined,
        undefined,
        undefined,
        search,
        range.amountFrom,
        range.amountTo,
      ),
    );
  }

  function exported(search: string, range: Range) {
    return asUser(() =>
      service.findRegisterExportRows(userId, {
        accountIds: [chequing],
        includeInvestmentBrokerage: false,
        jointAccountIds: [],
        sortBy: "date",
        sortDirection: "ASC",
        search,
        ...range,
      }),
    );
  }

  function selected(search: string, range: Range) {
    return asUser(() =>
      service.countBulkSelection(userId, {
        mode: "filter",
        filters: { accountIds: [chequing], search, ...range },
      }),
    );
  }

  async function lines(): Promise<[number, string | null][]> {
    const rows = await db.getRepository(TransactionSplit).find({
      where: { transactionId: splitId },
      order: { amount: "ASC" },
    });
    return rows.map((line) => [Number(line.amount), line.categoryId]);
  }

  it("lists, sums, totals, exports and selects the split by its in-range line", async () => {
    const page = await listing("coffee", LINE_RANGE);
    const summary = await totals("coffee", LINE_RANGE);

    expect(shown(page.data)).toEqual({ [splitId]: [-60] });
    expect(page.startingBalance).toBe(-60);
    expect(summary.totalExpenses).toBe(60);
    expect(summary.transactionCount).toBe(1);
    expect(shown(await exported("coffee", LINE_RANGE))).toEqual({
      [splitId]: [-60],
    });
    expect(await selected("coffee", LINE_RANGE)).toBe(1);
  });

  it("leaves the split out everywhere when only its parent is in range", async () => {
    const page = await listing("coffee", PARENT_RANGE);
    const summary = await totals("coffee", PARENT_RANGE);

    expect(page.data).toEqual([]);
    expect(summary.totalExpenses).toBe(0);
    expect(summary.transactionCount).toBe(0);
    expect(await exported("coffee", PARENT_RANGE)).toEqual([]);
    expect(await selected("coffee", PARENT_RANGE)).toBe(0);
  });

  it("never lists a line the search did not match because it is in range", async () => {
    // "rent" matches the -40 line only; the -60 line is in range but hidden.
    const page = await listing("rent", LINE_RANGE);

    expect(page.data).toEqual([]);
    expect((await totals("rent", LINE_RANGE)).totalExpenses).toBe(0);
    expect(await selected("rent", LINE_RANGE)).toBe(0);
  });

  it("sums the lines the search shows, with no range", async () => {
    const page = await listing("coffee", {});

    expect(shown(page.data)).toEqual({ [splitId]: [-60] });
    expect(page.startingBalance).toBe(-60);
  });

  it("still reads the whole row under a search the parent matches", async () => {
    await db.query(
      "UPDATE transactions SET description = 'market' WHERE id = $1",
      [splitId],
    );

    const page = await listing("market", LINE_RANGE);

    expect(shown(page.data)).toEqual({ [splitId]: [-60] });
    expect(shown((await listing("market", {})).data)).toEqual({
      [splitId]: [-60, -40],
    });
  });

  describe("recategorization", () => {
    const recategorize = (dto: Omit<BulkUpdateDto, "categoryId">) =>
      asUser(() => service.bulkUpdate(userId, { ...dto, categoryId: dining }));

    it("keeps the shown split lines when the same command changes the description", async () => {
      expect(shown((await listing("coffee", {})).data)).toEqual({
        [splitId]: [-60],
      });

      await recategorize({
        mode: "filter",
        filters: { accountIds: [chequing], search: "coffee" },
        description: "coffee",
      });

      expect(await lines()).toEqual([
        [-60, dining],
        [-40, household],
      ]);
    });

    it("rewrites only the in-range line the search shows, in filter mode", async () => {
      await recategorize({
        mode: "filter",
        filters: { accountIds: [chequing], search: "coffee", ...LINE_RANGE },
      });

      expect(await lines()).toEqual([
        [-60, dining],
        [-40, household],
      ]);
    });

    it("rewrites only the in-range line the search shows, in ids mode", async () => {
      await recategorize({
        mode: "ids",
        transactionIds: [splitId],
        searchFilter: "coffee",
        amountFilterFrom: LINE_RANGE.amountFrom,
        amountFilterTo: LINE_RANGE.amountTo,
      });

      expect(await lines()).toEqual([
        [-60, dining],
        [-40, household],
      ]);
    });

    it("rewrites only the line the search shows, with no range", async () => {
      await recategorize({
        mode: "ids",
        transactionIds: [splitId],
        searchFilter: "coffee",
      });

      expect(await lines()).toEqual([
        [-60, dining],
        [-40, household],
      ]);
    });
  });

  // INV-REPORT-006: with a direction the bounds are sizes, so 20..30 finds a
  // -25 and a +25 alike and the direction alone decides the sign. The list,
  // its balance, the export, the totals and the select-all read one amount.
  describe("an amount direction", () => {
    const SIZE = { amountFrom: 20, amountTo: 30 };
    let spent: string;
    let refund: string;
    let mixed: string;

    beforeEach(async () => {
      const create = async (
        dto: Pick<CreateTransactionDto, "amount" | "categoryId" | "splits">,
      ) =>
        (
          await asUser(() =>
            service.create(userId, {
              accountId: chequing,
              transactionDate: "2026-11-03",
              currencyCode: "EUR",
              ...dto,
            }),
          )
        ).id;
      spent = await create({ amount: -25, categoryId: groceries });
      refund = await create({ amount: 25, categoryId: groceries });
      // The parent leaves the account while its Groceries line comes in.
      mixed = await create({
        amount: -10,
        splits: [
          { categoryId: groceries, amount: 22 },
          { categoryId: household, amount: -32 },
        ],
      });
    });

    type View = Range & {
      amountDirection?: AmountDirection;
      categoryIds?: string[];
    };

    const list = (view: View) =>
      asUser(() =>
        service.findAll(
          userId,
          [chequing],
          undefined,
          undefined,
          view.categoryIds,
          undefined,
          1,
          50,
          false,
          undefined,
          undefined,
          view.amountFrom,
          view.amountTo,
          undefined,
          undefined,
          "date",
          "DESC",
          undefined,
          undefined,
          undefined,
          [],
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          { amountDirection: view.amountDirection },
        ),
      );

    /** The rows a view lists, checked against every surface beside the list. */
    async function listedEverywhere(view: View): Promise<string[]> {
      const page = await list(view);
      const listed = page.data.map((row) => row.id).sort();
      const rows = await asUser(() =>
        service.findRegisterExportRows(userId, {
          accountIds: [chequing],
          includeInvestmentBrokerage: false,
          jointAccountIds: [],
          sortBy: "date",
          sortDirection: "ASC",
          ...view,
        }),
      );
      const summary = await asUser(() =>
        service.getSummary(
          userId,
          [chequing],
          undefined,
          undefined,
          view.categoryIds,
          undefined,
          undefined,
          view.amountFrom,
          view.amountTo,
          undefined,
          undefined,
          false,
          undefined,
          { amountDirection: view.amountDirection },
        ),
      );
      const count = await asUser(() =>
        service.countBulkSelection(userId, {
          mode: "filter",
          filters: { accountIds: [chequing], ...view },
        }),
      );

      expect(rows.map((row) => row.id).sort()).toEqual(listed);
      expect(count).toBe(listed.length);
      expect(summary.netCashFlow).toBe(page.startingBalance);
      return listed;
    }

    it("finds both signs under any, and one each under in and out", async () => {
      expect(
        await listedEverywhere({ ...SIZE, amountDirection: "any" }),
      ).toEqual([spent, refund].sort());
      expect(
        await listedEverywhere({ ...SIZE, amountDirection: "in" }),
      ).toEqual([refund]);
      expect(
        await listedEverywhere({ ...SIZE, amountDirection: "out" }),
      ).toEqual([spent]);
    });

    it("keeps comparing the signed amount with no direction", async () => {
      expect(await listedEverywhere(SIZE)).toEqual([refund]);
      expect(
        await listedEverywhere({ amountFrom: -30, amountTo: -20 }),
      ).toEqual([spent]);
    });

    it("narrows by sign alone with no bound", async () => {
      expect(await listedEverywhere({ amountDirection: "in" })).toEqual([
        refund,
      ]);
      expect(await listedEverywhere({ amountDirection: "out" })).toEqual(
        [splitId, spent, mixed].sort(),
      );
    });

    it("reads the shown split line under a category filter, not its parent", async () => {
      const view = { ...SIZE, categoryIds: [groceries] };
      expect(
        await listedEverywhere({ ...view, amountDirection: "any" }),
      ).toEqual([spent, refund, mixed].sort());
      expect(
        await listedEverywhere({ ...view, amountDirection: "in" }),
      ).toEqual([refund, mixed].sort());
      expect(
        await listedEverywhere({ ...view, amountDirection: "out" }),
      ).toEqual([spent]);
    });

    it("deletes the rows it lists and no other", async () => {
      const view: View = { ...SIZE, amountDirection: "out" };
      const listed = await listedEverywhere(view);

      const result = await asUser(() =>
        service.bulkDelete(userId, {
          mode: "filter",
          filters: { accountIds: [chequing], ...view },
        }),
      );

      expect(result.deleted).toBe(listed.length);
      expect((await list({})).data.map((row) => row.id).sort()).toEqual(
        [splitId, refund, mixed].sort(),
      );
    });

    it.each<["filter" | "ids"]>([["filter"], ["ids"]])(
      "recategorizes only the line the direction shows, in %s mode",
      async (mode) => {
        const both = [groceries, household];
        await asUser(() =>
          service.bulkUpdate(userId, {
            ...(mode === "filter"
              ? {
                  mode,
                  filters: {
                    accountIds: [chequing],
                    categoryIds: both,
                    amountFrom: 20,
                    amountDirection: "in" as const,
                  },
                }
              : {
                  mode,
                  transactionIds: [mixed],
                  amountFilterFrom: 20,
                  amountFilterDirection: "in" as const,
                }),
            categoryFilterIds: both,
            categoryId: dining,
          }),
        );

        const written = await db.getRepository(TransactionSplit).find({
          where: { transactionId: mixed },
          order: { amount: "ASC" },
        });
        expect(
          written.map((line) => [Number(line.amount), line.categoryId]),
        ).toEqual([
          [-32, household],
          [22, dining],
        ]);
      },
    );
  });

  // The figures above the register describe the rows it lists, so a filter
  // that narrows the list narrows them.
  it("totals the rows a status filter leaves in the register", async () => {
    const create = (
      amount: number,
      transactionDate: string,
      status: TransactionStatus,
    ) =>
      asUser(() =>
        service.create(userId, {
          accountId: chequing,
          transactionDate,
          amount,
          currencyCode: "EUR",
          categoryId: groceries,
          status,
        }),
      );
    await create(-25, "2026-10-05", TransactionStatus.CLEARED);
    await create(-15, "2026-11-05", TransactionStatus.CLEARED);
    await create(40, "2026-11-06", TransactionStatus.CLEARED);
    await create(-500, "2026-11-07", TransactionStatus.UNRECONCILED);

    const statuses = [TransactionStatus.CLEARED];
    const rows = await asUser(() =>
      service.findRegisterExportRows(userId, {
        accountIds: [chequing],
        statuses,
        includeInvestmentBrokerage: false,
        jointAccountIds: [],
        sortBy: "date",
        sortDirection: "ASC",
      }),
    );
    const summary = await asUser(() =>
      service.getSummary(
        userId,
        [chequing],
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        false,
        undefined,
        { statuses },
      ),
    );
    const months = await asUser(() =>
      service.getMonthlyTotals(
        userId,
        [chequing],
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        false,
        undefined,
        undefined,
        undefined,
        { statuses },
      ),
    );

    expect(rows.map((row) => Number(row.amount))).toEqual([-25, -15, 40]);
    expect(summary.transactionCount).toBe(rows.length);
    expect(summary.netCashFlow).toBe(0);
    expect(
      months
        .map((month) => [month.month, month.total, month.count])
        .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    ).toEqual([
      ["2026-10", -25, 1],
      ["2026-11", 25, 2],
    ]);
  });
});
