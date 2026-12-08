import type { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";
import { MonthlyCategoryBreakdownService } from "@/built-in-reports/monthly-category-breakdown.service";
import { ReportCurrencyService } from "@/built-in-reports/report-currency.service";
import {
  Account,
  AccountSubType,
  AccountType,
} from "@/accounts/entities/account.entity";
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
import { createTestAccount } from "../helpers/test-factories";

/**
 * INV-REPORT-006 / INV-SANKEY-003: the Monthly Category Breakdown reads its
 * transfer rows from whole transfer legs and a split's transfer lines, and
 * both branches leave the same investment movements out: a leg in an
 * investment account's brokerage sleeve and a leg an investment transaction
 * generated. Each is dropped from the branch it sits in, whole row or line,
 * and an ordinary transfer beside it still counts.
 *
 * Chequing sends 100 to Savings (ordinary), and 50 to the TFSA's brokerage
 * sleeve (a whole leg on each side, as an import writes it). The brokerage
 * sleeve also holds a split with a transfer line of -30 to Chequing. A
 * whole transfer leg of -20 in Chequing is the cash leg of an investment
 * transaction.
 */
describe("Monthly Category Breakdown's transfer rows leave investment legs out (integration)", () => {
  let app: TestingModule;
  let db: DataSource;
  let breakdown: MonthlyCategoryBreakdownService;
  let userId: string;
  let chequing: string;
  let savings: string;
  let brokerage: string;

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
        transactionDate: DAY,
        currencyCode: "USD",
        exchangeRate: 1,
        status: TransactionStatus.UNRECONCILED,
        isSplit: false,
        isTransfer: false,
        ...overrides,
      } as Partial<Transaction>),
    );

  /** Two linked whole legs: `amount` out of `from`, into `to`. */
  async function transfer(from: string, to: string, amount: number) {
    const out = await row({
      accountId: from,
      amount: -amount,
      isTransfer: true,
    });
    const into = await row({
      accountId: to,
      amount,
      isTransfer: true,
      linkedTransactionId: out.id,
    });
    await db.manager.update(Transaction, out.id, {
      linkedTransactionId: into.id,
    });
    return { out, into };
  }

  beforeEach(async () => {
    await cleanTables(db, [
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
    const sleeve = await account("TFSA - Cash");
    await db.manager.update(Account, sleeve, {
      accountType: AccountType.INVESTMENT,
      accountSubType: AccountSubType.INVESTMENT_CASH,
    });
    brokerage = await account("TFSA - Investments");
    await db.manager.update(Account, brokerage, {
      accountType: AccountType.INVESTMENT,
      accountSubType: AccountSubType.INVESTMENT_BROKERAGE,
      linkedAccountId: sleeve,
    });
  });

  const transferRows = async () =>
    (
      await withUserContext(userId, () =>
        breakdown.getMonthlyCategoryBreakdown(userId, START, END),
      )
    ).transfers
      .map((r) => [r.accountName, r.direction, r.total])
      .sort((a, b) => `${a[0]}${a[1]}`.localeCompare(`${b[0]}${b[1]}`));

  it("counts an ordinary transfer on both sides", async () => {
    await transfer(chequing, savings, 100);

    expect(await transferRows()).toEqual([
      ["Chequing", "from", 100],
      ["Savings", "to", -100],
    ]);
  });

  it("leaves the brokerage sleeve's whole leg out, as its line branch does", async () => {
    await transfer(chequing, savings, 100);
    await transfer(chequing, brokerage, 50);
    const parent = await row({
      accountId: brokerage,
      amount: -30,
      isSplit: true,
    });
    await db.manager.save(
      db.manager.create(TransactionSplit, {
        transactionId: parent.id,
        amount: -30,
        kind: SplitKind.TRANSFER,
        transferAccountId: chequing,
      }),
    );

    // Chequing's legs are ordinary cash; the sleeve's leg and line are not.
    expect(await transferRows()).toEqual([
      ["Chequing", "from", 150],
      ["Savings", "to", -100],
    ]);
  });

  it("leaves an investment transaction's whole cash leg out", async () => {
    await transfer(chequing, savings, 100);
    const { out } = await transfer(chequing, savings, 20);
    await db.query(
      `INSERT INTO investment_transactions
         (user_id, account_id, transaction_id, action, transaction_date,
          total_amount)
       VALUES ($1, $2, $3, 'BUY', $4, 20)`,
      [userId, brokerage, out.id, DAY],
    );

    expect(await transferRows()).toEqual([
      ["Chequing", "from", 100],
      ["Savings", "to", -120],
    ]);
  });
});
