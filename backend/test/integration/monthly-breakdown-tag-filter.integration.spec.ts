import type { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";
import { MonthlyCategoryBreakdownService } from "@/built-in-reports/monthly-category-breakdown.service";
import { ReportCurrencyService } from "@/built-in-reports/report-currency.service";
import { withUserContext } from "@/common/db/with-context";
import {
  Transaction,
  TransactionStatus,
} from "@/transactions/entities/transaction.entity";
import { TransactionSplit } from "@/transactions/entities/transaction-split.entity";
import { SplitKind } from "@/transactions/entities/split-kind.enum";
import { TransactionsModule } from "@/transactions/transactions.module";
import {
  cleanTables,
  createIntegrationModule,
  createTestUserDirect,
} from "../helpers/integration-setup";
import {
  createTestAccount,
  createTestCategory,
} from "../helpers/test-factories";

/**
 * The Monthly Breakdown's tag value filter
 * (`docs/specs/report-tag-key-breakdown.md` section 11.5.1, its truth table)
 * against a real PostgreSQL database. The unit spec can only assert the text of
 * the SQL; here the key/value parsing, the transaction- vs split-level reads and
 * the transfer branches are evaluated by the planner.
 *
 * March: groceries -40 tagged `cc:home`, fuel -60 tagged `cc:car`, a split of
 * -30 / -20 with `cc:home` on the -30 line only, salary +1,000 untagged, and a
 * 200 transfer Chequing -> Savings with both legs tagged `cc:home`.
 */
describe("Monthly Breakdown tag value filter (integration)", () => {
  let app: TestingModule;
  let db: DataSource;
  let breakdown: MonthlyCategoryBreakdownService;
  let userId: string;
  let chequing: string;
  let savings: string;
  let groceries: string;
  let fuel: string;
  let salary: string;

  const START = "2026-03-01";
  const END = "2026-03-31";
  const DAY = "2026-03-10";

  beforeAll(async () => {
    app = await createIntegrationModule([TransactionsModule]);
    db = app.get(DataSource);
    // Every row is USD: no rate is looked up.
    breakdown = new MonthlyCategoryBreakdownService(
      db,
      new ReportCurrencyService(db, {
        getRateIndex: async () => new Map(),
      } as never),
    );
  });
  afterAll(async () => {
    await app?.close();
  });

  const row = (overrides: Partial<Transaction>): Promise<Transaction> =>
    db.manager.save(
      db.manager.create(Transaction, {
        userId,
        accountId: chequing,
        transactionDate: DAY,
        currencyCode: "USD",
        exchangeRate: 1,
        status: TransactionStatus.UNRECONCILED,
        isSplit: false,
        isTransfer: false,
        ...overrides,
      } as Partial<Transaction>),
    );

  /** One tag per name, as `idx_tags_user_name` keeps it. */
  async function tagId(name: string): Promise<string> {
    const [existing] = await db.query(
      `SELECT id FROM tags WHERE user_id = $1 AND LOWER(name) = LOWER($2)`,
      [userId, name],
    );
    if (existing) return existing.id;
    const [created] = await db.query(
      `INSERT INTO tags (user_id, name) VALUES ($1, $2) RETURNING id`,
      [userId, name],
    );
    return created.id;
  }

  async function tagTransaction(id: string, name: string): Promise<void> {
    await db.query(
      `INSERT INTO transaction_tags (transaction_id, tag_id) VALUES ($1, $2)`,
      [id, await tagId(name)],
    );
  }

  async function tagSplit(id: string, name: string): Promise<void> {
    await db.query(
      `INSERT INTO transaction_split_tags (transaction_split_id, tag_id) VALUES ($1, $2)`,
      [id, await tagId(name)],
    );
  }

  beforeEach(async () => {
    await cleanTables(db, [
      "transaction_split_tags",
      "transaction_tags",
      "tags",
      "investment_transactions",
      "transaction_splits",
      "transactions",
      "monthly_account_balances",
      "accounts",
      "categories",
      "users",
    ]);
    await db.query(
      `INSERT INTO currencies (code, name, symbol, decimal_places)
       VALUES ('USD', 'US Dollar', '$', 2) ON CONFLICT DO NOTHING`,
    );
    userId = (await createTestUserDirect(db)).id;
    const account = async (name: string) =>
      (await createTestAccount(db, userId, { name, currencyCode: "USD" })).id;
    chequing = await account("Chequing");
    savings = await account("Savings");
    const category = async (name: string, isIncome: boolean) =>
      (await createTestCategory(db, userId, { name, isIncome })).id;
    groceries = await category("Groceries", false);
    fuel = await category("Fuel", false);
    salary = await category("Salary", true);

    const grocery = await row({ amount: -40, categoryId: groceries });
    await tagTransaction(grocery.id, "cc:home");
    const gas = await row({ amount: -60, categoryId: fuel });
    await tagTransaction(gas.id, "cc:car");
    const split = await row({ amount: -50, isSplit: true, categoryId: null });
    const [homeLine] = await db.manager.save([
      db.manager.create(TransactionSplit, {
        transactionId: split.id,
        kind: SplitKind.CATEGORY,
        categoryId: groceries,
        amount: -30,
      }),
      db.manager.create(TransactionSplit, {
        transactionId: split.id,
        kind: SplitKind.CATEGORY,
        categoryId: groceries,
        amount: -20,
      }),
    ]);
    await tagSplit(homeLine.id, "cc:home");
    await row({ amount: 1000, categoryId: salary });

    const out = await row({ amount: -200, isTransfer: true });
    const into = await row({
      accountId: savings,
      amount: 200,
      isTransfer: true,
      linkedTransactionId: out.id,
    });
    await db.manager.update(Transaction, out.id, {
      linkedTransactionId: into.id,
    });
    await tagTransaction(out.id, "cc:home");
    await tagTransaction(into.id, "cc:home");
  });

  const report = (tagKey?: string, tagValue?: string) =>
    withUserContext(userId, () =>
      breakdown.getMonthlyCategoryBreakdown(userId, START, END, {
        tagKey,
        tagValue,
      }),
    );

  const transferRows = (
    result: Awaited<ReturnType<typeof report>>,
  ): (string | number | null)[][] =>
    result.transfers
      .map((r) => [r.accountName, r.direction, r.total])
      .sort((a, b) => `${a[0]}${a[1]}`.localeCompare(`${b[0]}${b[1]}`));

  it("without a filter, counts every row (today's report)", async () => {
    const result = await report();

    expect(result.summary.expenses.total).toBe(150);
    expect(result.summary.income.total).toBe(1000);
    expect(transferRows(result)).toEqual([
      ["Chequing", "from", 200],
      ["Savings", "to", -200],
    ]);
  });

  it("keeps only the rows and split lines carrying the value, and its transfers", async () => {
    const result = await report("cc", "home");

    expect(result.summary.expenses.total).toBe(70);
    expect(result.summary.income.total).toBe(0);
    expect(result.data.map((r) => [r.categoryId, r.withdrawalTotal])).toEqual([
      [groceries, 70],
    ]);
    expect(transferRows(result)).toEqual([
      ["Chequing", "from", 200],
      ["Savings", "to", -200],
    ]);
  });

  it("matches the key without regard to case or surrounding spaces in the tag", async () => {
    await tagTransaction(
      (await row({ amount: -5, categoryId: fuel })).id,
      " CC : car ",
    );

    const result = await report("cc", "car");

    expect(result.summary.expenses.total).toBe(65);
    expect(transferRows(result)).toEqual([]);
  });

  it("counts a value tagged on both the transaction and its split line once", async () => {
    const both = await row({ amount: -10, isSplit: true, categoryId: null });
    const [line] = await db.manager.save([
      db.manager.create(TransactionSplit, {
        transactionId: both.id,
        kind: SplitKind.CATEGORY,
        categoryId: fuel,
        amount: -10,
      }),
    ]);
    await tagTransaction(both.id, "cc:car");
    await tagSplit(line.id, "cc:car");

    const result = await report("cc", "car");

    expect(result.summary.expenses.total).toBe(70);
  });

  it("filters a split's transfer line by its own tag", async () => {
    const parent = await row({ amount: -25, isSplit: true, categoryId: null });
    const [line] = await db.manager.save([
      db.manager.create(TransactionSplit, {
        transactionId: parent.id,
        kind: SplitKind.TRANSFER,
        transferAccountId: savings,
        amount: -25,
      }),
    ]);
    await tagSplit(line.id, "cc:car");

    const result = await report("cc", "car");

    expect(result.summary.expenses.total).toBe(60);
    expect(transferRows(result)).toEqual([["Chequing", "from", 25]]);
  });

  it("shows only the leg of a transfer that carries the value", async () => {
    const out = await row({ amount: -80, isTransfer: true });
    const into = await row({
      accountId: savings,
      amount: 80,
      isTransfer: true,
      linkedTransactionId: out.id,
    });
    await db.manager.update(Transaction, out.id, {
      linkedTransactionId: into.id,
    });
    await tagTransaction(out.id, "cc:car");

    const result = await report("cc", "car");

    expect(transferRows(result)).toEqual([["Chequing", "from", 80]]);
  });

  it("leaves a VOID tagged row out", async () => {
    const voided = await row({
      amount: -500,
      categoryId: groceries,
      status: TransactionStatus.VOID,
    });
    await tagTransaction(voided.id, "cc:home");

    expect((await report("cc", "home")).summary.expenses.total).toBe(70);
  });

  it("shows nothing for a value no row carries", async () => {
    const result = await report("cc", "none-such");

    expect(result.data).toEqual([]);
    expect(result.transfers).toEqual([]);
    // The window is still the columns: March reads nothing.
    expect(result.months).toEqual(["2026-03"]);
  });

  it("is today's report when only one of the two is given", async () => {
    const unfiltered = await report();

    expect(await report("cc")).toEqual(unfiltered);
    expect(await report(undefined, "home")).toEqual(unfiltered);
  });
});
