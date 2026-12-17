import { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";
import { ComparisonReportsService } from "@/built-in-reports/comparison-reports.service";
import { ReportCurrencyService } from "@/built-in-reports/report-currency.service";
import { withUserContext } from "@/common/db/with-context";
import { Transaction } from "@/transactions/entities/transaction.entity";
import { TransactionSplit } from "@/transactions/entities/transaction-split.entity";
import {
  cleanTables,
  createIntegrationModule,
  createTestUserDirect,
} from "../helpers/integration-setup";
import {
  createTestAccount,
  createTestCategory,
} from "../helpers/test-factories";

describe("Weekend vs Weekday Spending on signed postings", () => {
  const friday = "2026-03-06";
  const saturday = "2026-03-07";
  const monday = "2026-03-09";
  const nextFriday = "2026-03-13";
  let module: TestingModule;
  let db: DataSource;
  let reports: ComparisonReportsService;
  let userId: string;
  let accountId: string;
  let expenseId: string;
  let incomeId: string;

  beforeAll(async () => {
    module = await createIntegrationModule([]);
    db = module.get(DataSource);
    const currency = new ReportCurrencyService(db, {
      getRateIndex: async () => new Map(),
    } as never);
    reports = new ComparisonReportsService(db, currency);
  });
  afterAll(async () => {
    await module.close();
  });
  beforeEach(async () => {
    await cleanTables(db, [
      "transaction_splits",
      "transactions",
      "accounts",
      "categories",
      "users",
    ]);
    await db.query(
      "INSERT INTO currencies (code, name, symbol, decimal_places) VALUES ('USD', 'Dollar', '$', 2), ('XZZ', 'Test currency', 'X', 2) ON CONFLICT DO NOTHING",
    );
    userId = (await createTestUserDirect(db)).id;
    accountId = (await createTestAccount(db, userId, { currencyCode: "USD" }))
      .id;
    expenseId = (await createTestCategory(db, userId, { name: "Food" })).id;
    incomeId = (
      await createTestCategory(db, userId, {
        name: "Salary",
        categoryType: "income",
      })
    ).id;
  });

  function post(
    date: string,
    amount: number,
    overrides: Partial<Transaction> = {},
  ) {
    return db.manager.save(
      db.manager.create(Transaction, {
        userId,
        accountId,
        transactionDate: date,
        amount,
        categoryId: expenseId,
        currencyCode: "USD",
        ...overrides,
      }),
    );
  }
  function report(start = friday, end = nextFriday) {
    return withUserContext(userId, () =>
      reports.getWeekendVsWeekday(userId, start, end),
    );
  }

  it.each([nextFriday, monday])(
    "keeps a refund on %s when selecting disjoint periods",
    async (refundDate) => {
      await post(friday, -100);
      await post(refundDate, 30);
      expect((await report(friday, friday)).summary.weekdayTotal).toBe(100);
      expect((await report(refundDate, refundDate)).summary.weekdayTotal).toBe(
        -30,
      );
      expect((await report()).summary.weekdayTotal).toBe(70);
    },
  );

  it("keeps a weekend refund and excludes an income reversal", async () => {
    await post(friday, -100);
    await post(saturday, 150);
    await post("2026-03-08", -45, { categoryId: incomeId });
    const data = await report();
    expect(data.summary).toMatchObject({
      weekdayTotal: 100,
      weekendTotal: -150,
      weekendCount: 1,
    });
    expect(data.byCategory.map((row) => row.categoryId)).toEqual([expenseId]);
    expect((await report(saturday, saturday)).summary.weekendTotal).toBe(-150);
  });

  it.each([friday, saturday])(
    "preserves activity after a full refund on %s",
    async (refundDate) => {
      await post(friday, -100);
      await post(refundDate, 100);
      const data = await report();
      if (refundDate === friday) {
        expect(data.byDay[5]).toMatchObject({ total: 0, count: 2 });
        expect(data.byCategory).toHaveLength(1);
      } else {
        expect(data.summary).toMatchObject({
          weekdayTotal: 100,
          weekendTotal: -100,
          weekdayCount: 1,
          weekendCount: 1,
        });
      }
    },
  );

  it("shows both signed subcategories and rolls them up once to the parent", async () => {
    const groceries = await createTestCategory(db, userId, {
      name: "Groceries",
      parentId: expenseId,
    });
    const dining = await createTestCategory(db, userId, {
      name: "Dining",
      parentId: expenseId,
    });
    await post(saturday, -100, { categoryId: groceries.id });
    await post(saturday, 30, { categoryId: dining.id });
    const data = await report();
    expect(data.summary.weekendTotal).toBe(70);
    expect(data.byCategory).toEqual([
      {
        categoryId: expenseId,
        categoryName: "Food",
        weekendTotal: 70,
        weekdayTotal: 0,
        breakdown: [
          {
            categoryId: dining.id,
            categoryName: "Dining",
            weekendTotal: -30,
            weekdayTotal: 0,
          },
          {
            categoryId: groceries.id,
            categoryName: "Groceries",
            weekendTotal: 100,
            weekdayTotal: 0,
          },
        ],
      },
    ]);
  });

  it("converts a foreign refund using its recorded value", async () => {
    const foreign = await createTestAccount(db, userId, {
      currencyCode: "XZZ",
    });
    await post(saturday, -100);
    await post(saturday, 60, {
      accountId: foreign.id,
      currencyCode: "XZZ",
      originalCurrencyCode: "USD",
      originalAmount: 30,
      exchangeRate: 2,
    });
    const data = await report();
    expect(data.summary.weekendTotal).toBe(70);
    expect(data.missingCurrencies).toEqual([]);
  });

  it("counts only the outflows of uncategorized postings (#2710 L-22)", async () => {
    await post(saturday, -15, { categoryId: null });
    // An uncategorized inflow is income, never a refund of the 15.
    await post(saturday, 25, { categoryId: null });
    await post(friday, -20, { categoryId: null });
    const data = await report();
    expect(data.summary).toMatchObject({
      weekdayTotal: 20,
      weekendTotal: 15,
      weekendCount: 1,
    });
  });

  it("withholds the full totals for a qualifying refund with no rate", async () => {
    const foreign = await createTestAccount(db, userId, {
      currencyCode: "XZZ",
    });
    await post(friday, -100);
    await post(saturday, 30, { accountId: foreign.id, currencyCode: "XZZ" });
    const data = await report();
    expect(data.summary).toMatchObject({
      weekdayTotal: null,
      weekendTotal: null,
      knownWeekdayTotal: 100,
    });
    expect(data.missingCurrencies).toEqual(["XZZ"]);
  });

  it("only requests rates for postings that enter spending", async () => {
    const foreign = await createTestAccount(db, userId, {
      currencyCode: "XZZ",
    });
    await post(friday, -100);
    await post(saturday, -45, {
      accountId: foreign.id,
      currencyCode: "XZZ",
      categoryId: incomeId,
    });
    const data = await report();
    expect(data.summary).toMatchObject({ weekdayTotal: 100, weekendTotal: 0 });
    expect(data.missingCurrencies).toEqual([]);
  });

  it("classifies each split line independently of the net direction of the transaction", async () => {
    const parent = await post(saturday, 105, {
      isSplit: true,
      categoryId: null,
    });
    await db.manager.save(TransactionSplit, [
      { transactionId: parent.id, categoryId: expenseId, amount: 150 },
      { transactionId: parent.id, categoryId: incomeId, amount: -45 },
    ]);
    const data = await report();
    expect(data.byDay[6]).toMatchObject({ total: -150, count: 1 });
  });
});
