import { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";
import { InvestmentTransactionsService } from "@/securities/investment-transactions.service";
import { SecuritiesModule } from "@/securities/securities.module";
import { SecuritiesService } from "@/securities/securities.service";
import { TransactionsModule } from "@/transactions/transactions.module";
import { TransactionsService } from "@/transactions/transactions.service";
import { TransactionConversionService } from "@/transactions/transaction-conversion.service";
import { DeletedTransactionsService } from "@/transactions/deleted-transactions.service";
import {
  ActionHistoryService,
  settlePendingHistoryWrites,
} from "@/action-history/action-history.service";
import {
  Account,
  AccountSubType,
  AccountType,
} from "@/accounts/entities/account.entity";
import { InvestmentAction } from "@/securities/entities/investment-transaction.entity";
import { withUserContext } from "@/common/db/with-context";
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
 * Issue #777: a replace is not a deletion. Capture stays on for every delete; a
 * record whose row was replaced in the same operation carries `superseded_by`
 * and is hidden from the list unless asked for, while a leg that is dropped
 * stays a deletion.
 */
describe("Deleted transactions audit: replaces (integration)", () => {
  jest.setTimeout(120000);

  let module: TestingModule;
  let db: DataSource;
  let transactions: TransactionsService;
  let conversion: TransactionConversionService;
  let investments: InvestmentTransactionsService;
  let history: ActionHistoryService;
  let deleted: DeletedTransactionsService;
  let userId: string;
  let aId: string;
  let bId: string;
  let cId: string;
  let categoryId: string;

  beforeAll(async () => {
    module = await createIntegrationModule([
      TransactionsModule,
      SecuritiesModule,
    ]);
    db = module.get(DataSource);
    transactions = module.get(TransactionsService);
    conversion = module.get(TransactionConversionService);
    investments = module.get(InvestmentTransactionsService);
    history = module.get(ActionHistoryService, { strict: false });
    deleted = module.get(DeletedTransactionsService);
  });

  afterAll(async () => {
    await settlePendingHistoryWrites();
    await module.close();
  });

  beforeEach(async () => {
    await settlePendingHistoryWrites();
    await cleanTables(db, [
      "action_history",
      "deleted_transactions",
      "holdings",
      "securities",
      "investment_transactions",
      "transaction_splits",
      "transactions",
      "accounts",
      "categories",
      "monthly_account_balances",
      "users",
    ]);
    await db.query(
      `INSERT INTO currencies (code, name, symbol, decimal_places)
       VALUES ('USD', 'US Dollar', '$', 2) ON CONFLICT DO NOTHING`,
    );
    userId = (await createTestUserDirect(db)).id;
    aId = (await createTestAccount(db, userId, { name: "Chequing" })).id;
    bId = (await createTestAccount(db, userId, { name: "Savings" })).id;
    cId = (await createTestAccount(db, userId, { name: "Other" })).id;
    categoryId = (
      await createTestCategory(db, userId, {
        name: "Groceries",
        isIncome: false,
      })
    ).id;
  });

  const asUser = <T>(fn: () => Promise<T>) => withUserContext(userId, fn);

  const records = (): Promise<Record<string, any>[]> =>
    db.query(
      "SELECT * FROM deleted_transactions WHERE user_id = $1 ORDER BY deleted_at, id",
      [userId],
    );

  const listed = async (includeSuperseded = false) =>
    (await asUser(() => deleted.list(userId, { includeSuperseded }))).data;

  const createSplit = (second: Record<string, unknown>) =>
    asUser(() =>
      transactions.create(userId, {
        accountId: aId,
        transactionDate: "2026-02-12",
        amount: -100,
        currencyCode: "USD",
        payeeName: "Market",
        splits: [{ amount: -60, categoryId }, second],
      } as never),
    );

  const legsOf = async (parentId: string): Promise<string[]> =>
    (
      await db.query(
        "SELECT id FROM transactions WHERE user_id = $1 AND id <> $2",
        [userId, parentId],
      )
    ).map((r: { id: string }) => r.id);

  it("hides the old leg of an edited split and marks it superseded", async () => {
    const parent = await createSplit({ amount: -40, transferAccountId: bId });
    const [oldLeg] = await legsOf(parent.id);

    await asUser(() =>
      transactions.update(userId, parent.id, {
        splits: [
          { amount: -50, categoryId },
          { amount: -50, transferAccountId: bId },
        ],
      } as never),
    );

    const [newLeg] = await legsOf(parent.id);
    expect(newLeg).not.toBe(oldLeg);
    const rows = await records();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      transaction_id: oldLeg,
      superseded_by: newLeg,
    });
    expect(await listed()).toEqual([]);
    expect((await listed(true)).map((r) => r.transactionId)).toEqual([oldLeg]);
    expect((await listed(true))[0].superseded).toBe(true);
  });

  it("lists the leg of a transfer line the edit drops", async () => {
    const parent = await asUser(() =>
      transactions.create(userId, {
        accountId: aId,
        transactionDate: "2026-02-12",
        amount: -100,
        currencyCode: "USD",
        payeeName: "Market",
        splits: [
          { amount: -60, transferAccountId: bId },
          { amount: -40, transferAccountId: cId },
        ],
      } as never),
    );
    const before = await legsOf(parent.id);
    expect(before).toHaveLength(2);

    await asUser(() =>
      transactions.update(userId, parent.id, {
        splits: [
          { amount: -60, transferAccountId: bId },
          { amount: -40, categoryId },
        ],
      } as never),
    );

    const rows = await records();
    expect(rows).toHaveLength(2);
    const dropped = rows.filter((r) => r.superseded_by === null);
    expect(dropped).toHaveLength(1);
    expect(dropped[0].account_id).toBe(cId);
    const shown = await listed();
    expect(shown.map((r) => r.accountId)).toEqual([cId]);
  });

  it("supersedes through updateSplits as well", async () => {
    const parent = await createSplit({ amount: -40, transferAccountId: bId });
    const [oldLeg] = await legsOf(parent.id);

    await asUser(() =>
      transactions.updateSplits(userId, parent.id, [
        { amount: -45, categoryId },
        { amount: -55, transferAccountId: bId },
      ] as never),
    );

    const rows = await records();
    expect(rows).toHaveLength(1);
    expect(rows[0].transaction_id).toBe(oldLeg);
    expect(rows[0].superseded_by).not.toBeNull();
    expect(await listed()).toEqual([]);
  });

  it("supersedes the old leg when a split converts to a transfer", async () => {
    const parent = await createSplit({ amount: -40, transferAccountId: bId });
    const [oldLeg] = await legsOf(parent.id);

    await asUser(() =>
      conversion.convertToTransfer(userId, parent.id, {
        fromAccountId: aId,
        toAccountId: bId,
        transactionDate: "2026-02-12",
        amount: 100,
        fromCurrencyCode: "USD",
      } as never),
    );

    const rows = await records();
    const old = rows.find((r) => r.transaction_id === oldLeg);
    expect(old?.superseded_by).not.toBeNull();
    expect(await listed()).toEqual([]);
  });

  it("keeps the cash leg row of an investment edit that moves the cash account, so nothing is deleted", async () => {
    const brokerage = await createTestAccount(db, userId, {
      name: "Brokerage",
      openingBalance: 0,
      currentBalance: 0,
    });
    await db.manager.update(Account, brokerage.id, {
      accountType: AccountType.INVESTMENT,
      accountSubType: AccountSubType.INVESTMENT_BROKERAGE,
    });
    const security = await asUser(() =>
      module.get(SecuritiesService).create(userId, {
        symbol: "AAPL",
        name: "Apple Inc.",
        securityType: "STOCK" as any,
        currencyCode: "USD",
      } as any),
    );
    const buy = await asUser(() =>
      investments.create(userId, {
        accountId: brokerage.id,
        action: InvestmentAction.BUY,
        transactionDate: "2026-01-10",
        securityId: security.id,
        fundingAccountId: aId,
        quantity: 1,
        price: 10,
        commission: 0,
      } as any),
    );

    await asUser(() =>
      investments.update(userId, buy.id, { fundingAccountId: bId } as any),
    );

    // The cash leg is rewritten in place (`updateCashTransactionInTransaction`),
    // so there is no delete-then-recreate here and no record at all.
    expect(await records()).toEqual([]);
  });

  it("pairs an unchanged line with its own leg when another line's amount changes", async () => {
    const parent = await asUser(() =>
      transactions.create(userId, {
        accountId: aId,
        transactionDate: "2026-02-12",
        amount: -60,
        currencyCode: "USD",
        payeeName: "Market",
        splits: [
          { amount: -10, transferAccountId: bId },
          { amount: -50, transferAccountId: bId },
        ],
      } as never),
    );
    const legAmounts = async () =>
      new Map<string, number>(
        (
          await db.query(
            `SELECT linked_transaction_id AS leg, amount FROM transaction_splits
              WHERE transaction_id = $1`,
            [parent.id],
          )
        ).map((r: { leg: string; amount: string }) => [
          r.leg,
          Number(r.amount),
        ]),
      );
    const before = await legAmounts();

    await asUser(() =>
      transactions.update(userId, parent.id, {
        amount: -65,
        splits: [
          { amount: -10, transferAccountId: bId },
          { amount: -55, transferAccountId: bId },
        ],
      } as never),
    );

    const after = await legAmounts();
    const byOldAmount = new Map<number, string>(
      [...before].map(([leg, amount]) => [amount, leg]),
    );
    const byNewAmount = new Map<number, string>(
      [...after].map(([leg, amount]) => [amount, leg]),
    );
    const rows = await records();
    const supersededBy = (old: string) =>
      rows.find((r) => r.transaction_id === old)?.superseded_by;
    // The 10 line pairs with the new 10 leg, the 50 line with the 55 leg.
    expect(supersededBy(byOldAmount.get(-10)!)).toBe(byNewAmount.get(-10));
    expect(supersededBy(byOldAmount.get(-50)!)).toBe(byNewAmount.get(-55));
  });

  it("keeps the splits in the snapshot when an undo removes a split create", async () => {
    const parent = await createSplit({ amount: -40, categoryId });
    await settlePendingHistoryWrites();

    await asUser(() => history.undo(userId));

    const rows = (await records()).filter(
      (r) => r.transaction_id === parent.id,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].snapshot.splits).toHaveLength(2);
  });
});
