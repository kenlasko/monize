import { BadRequestException } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";
import { AccountsModule } from "@/accounts/accounts.module";
import { settlePendingHistoryWrites } from "@/action-history/action-history.service";
import { withUserContext } from "@/common/db/with-context";
import { PostScheduledTransactionDto } from "@/scheduled-transactions/dto/post-scheduled-transaction.dto";
import { ScheduledTransaction } from "@/scheduled-transactions/entities/scheduled-transaction.entity";
import { ScheduledTransactionSplit } from "@/scheduled-transactions/entities/scheduled-transaction-split.entity";
import { ScheduledTransactionsModule } from "@/scheduled-transactions/scheduled-transactions.module";
import { ScheduledTransactionsService } from "@/scheduled-transactions/scheduled-transactions.service";
import { SplitKind } from "@/transactions/entities/split-kind.enum";
import { TransactionsModule } from "@/transactions/transactions.module";
import {
  createIntegrationModule,
  cleanTables,
  createTestUserDirect,
} from "../helpers/integration-setup";
import {
  createTestAccount,
  createTestCategory,
} from "../helpers/test-factories";

/**
 * A scheduled split's cross-currency transfer line credits the received amount
 * stated for the occurrence (INV-SCHEDSPLITFX-001, -002): the Post dialog's
 * figure, else the occurrence override's while its currency pair still holds,
 * else the market conversion.
 *
 * The target account is in ZZZ, a currency no rate provider quotes, so no
 * USD->ZZZ rate exists or can be fetched: a posting that falls to the market
 * rate is refused, which is what proves a stated figure -- not a rate -- is
 * what posted, and that the refusal wrote nothing.
 */
describe("Scheduled split transfer received amount (integration)", () => {
  const OPENING = 1000;
  const DUE = "2026-01-15";

  let module: TestingModule;
  let service: ScheduledTransactionsService;
  let dataSource: DataSource;
  let userId: string;
  let usdId: string;
  let foreignId: string;
  let categoryId: string;
  let scheduledId: string;

  beforeAll(async () => {
    module = await createIntegrationModule([
      AccountsModule,
      TransactionsModule,
      ScheduledTransactionsModule,
    ]);
    service = module.get(ScheduledTransactionsService);
    dataSource = module.get(DataSource);
  });

  afterAll(async () => {
    await settlePendingHistoryWrites();
    await module.close();
  });

  beforeEach(async () => {
    await settlePendingHistoryWrites();
    await cleanTables(dataSource, [
      "action_history",
      "scheduled_transaction_postings",
      "scheduled_transaction_overrides",
      "scheduled_transaction_splits",
      "scheduled_transactions",
      "transaction_splits",
      "transactions",
      "exchange_rates",
      "accounts",
      "categories",
      "payees",
      "monthly_account_balances",
      "users",
    ]);
    await dataSource.query(
      `INSERT INTO currencies (code, name, symbol, decimal_places) VALUES
         ('USD', 'US Dollar', '$', 2),
         ('ZZZ', 'Unrated Test Currency', 'Z', 2)
       ON CONFLICT DO NOTHING`,
    );
    userId = (await createTestUserDirect(dataSource)).id;
    usdId = (
      await createTestAccount(dataSource, userId, {
        name: "Chequing",
        openingBalance: OPENING,
        currentBalance: OPENING,
      })
    ).id;
    foreignId = (
      await createTestAccount(dataSource, userId, {
        name: "Foreign Savings",
        currencyCode: "ZZZ",
        openingBalance: 0,
        currentBalance: 0,
      })
    ).id;
    categoryId = (
      await createTestCategory(dataSource, userId, { name: "Groceries" })
    ).id;

    const scheduled = await dataSource.manager.save(
      dataSource.manager.create(ScheduledTransaction, {
        userId,
        accountId: usdId,
        name: "Groceries and savings",
        amount: -100,
        currencyCode: "USD",
        frequency: "MONTHLY",
        nextDueDate: DUE,
        startDate: "2020-01-01",
        isActive: true,
        autoPost: false,
        isSplit: true,
      } as Partial<ScheduledTransaction>),
    );
    scheduledId = scheduled.id;
    await dataSource.manager.save([
      dataSource.manager.create(ScheduledTransactionSplit, {
        scheduledTransactionId: scheduledId,
        kind: SplitKind.CATEGORY,
        categoryId,
        amount: -60,
      } as Partial<ScheduledTransactionSplit>),
      dataSource.manager.create(ScheduledTransactionSplit, {
        scheduledTransactionId: scheduledId,
        kind: SplitKind.TRANSFER,
        transferAccountId: foreignId,
        amount: -40,
      } as Partial<ScheduledTransactionSplit>),
    ]);
  });

  const lines = (received?: number) => [
    { categoryId, amount: -60 },
    {
      transferAccountId: foreignId,
      amount: -40,
      ...(received !== undefined && { transferTargetAmount: received }),
    },
  ];

  const post = (dto?: Partial<PostScheduledTransactionDto>) =>
    withUserContext(userId, () =>
      service.post(userId, scheduledId, dto as PostScheduledTransactionDto),
    );

  const overrideStating = (received: number) =>
    withUserContext(userId, () =>
      service.createOverride(userId, scheduledId, {
        originalDate: DUE,
        overrideDate: DUE,
        amount: -100,
        isSplit: true,
        splits: lines(received),
      }),
    );

  async function readState() {
    const counterparts: { amount: string; exchange_rate: string }[] =
      await dataSource.query(
        `SELECT amount, exchange_rate FROM transactions WHERE account_id = $1`,
        [foreignId],
      );
    const [{ c: transactions }]: { c: number }[] = await dataSource.query(
      `SELECT count(*)::int AS c FROM transactions WHERE user_id = $1`,
      [userId],
    );
    const [{ c: postings }]: { c: number }[] = await dataSource.query(
      `SELECT count(*)::int AS c FROM scheduled_transaction_postings
        WHERE scheduled_transaction_id = $1`,
      [scheduledId],
    );
    const [{ next_due_date: nextDueDate }]: { next_due_date: string }[] =
      await dataSource.query(
        `SELECT TO_CHAR(next_due_date, 'YYYY-MM-DD') AS next_due_date
           FROM scheduled_transactions WHERE id = $1`,
        [scheduledId],
      );
    const balances: { id: string; current_balance: string }[] =
      await dataSource.query(
        `SELECT id, current_balance FROM accounts WHERE id = ANY($1::uuid[])`,
        [[usdId, foreignId]],
      );
    const balanceOf = (id: string) =>
      Number(balances.find((b) => b.id === id)!.current_balance);
    return {
      counterparts: counterparts.map((c) => ({
        amount: Number(c.amount),
        exchangeRate: Number(c.exchange_rate),
      })),
      transactions,
      postings,
      nextDueDate,
      source: balanceOf(usdId),
      target: balanceOf(foreignId),
    };
  }

  function expectCredited(
    state: Awaited<ReturnType<typeof readState>>,
    received: number,
    rate: number,
  ) {
    expect(state.counterparts).toEqual([
      { amount: received, exchangeRate: rate },
    ]);
    expect(state.postings).toBe(1);
    expect(state.nextDueDate).toBe("2026-02-15");
    // 100 USD left the source whatever arrived on the other side.
    expect(state.source).toBe(OPENING - 100);
    expect(state.target).toBe(received);
  }

  function expectNothingWritten(state: Awaited<ReturnType<typeof readState>>) {
    expect(state.transactions).toBe(0);
    expect(state.postings).toBe(0);
    expect(state.nextDueDate).toBe(DUE);
    expect(state.source).toBe(OPENING);
    expect(state.target).toBe(0);
  }

  it("credits the amount the posting states, at its implied rate", async () => {
    await post({ amount: -100, isSplit: true, splits: lines(35.5) } as never);

    expectCredited(await readState(), 35.5, 0.8875);
  });

  it("refuses a posting with no figure and no rate, having written nothing", async () => {
    await expect(post()).rejects.toThrow(BadRequestException);

    expectNothingWritten(await readState());
  });

  it("stores an override's figure with the pair derived from the accounts, and posts it with no dialog", async () => {
    const override = await overrideStating(30);
    expect(override.splits?.find((s) => s.transferAccountId)).toMatchObject({
      transferTargetAmount: 30,
      transferTargetFromCurrency: "USD",
      transferTargetToCurrency: "ZZZ",
    });

    // What the auto-post cron, the assistant and MCP send: no inline lines.
    await post();

    expectCredited(await readState(), 30, 0.75);
  });

  it("ignores an override's figure once its pair is not the accounts' pair", async () => {
    const override = await overrideStating(30);
    // The figure as it would be had it been stated while the target was a
    // EUR account.
    await dataSource.query(
      `UPDATE scheduled_transaction_overrides
          SET splits = (
            SELECT jsonb_agg(
              CASE WHEN line ? 'transferTargetAmount'
                   THEN line || '{"transferTargetToCurrency":"EUR"}'::jsonb
                   ELSE line END)
            FROM jsonb_array_elements(splits) AS line)
        WHERE id = $1`,
      [override.id],
    );

    // Falls to the market rate, which USD->ZZZ does not have.
    await expect(post()).rejects.toThrow(BadRequestException);

    expectNothingWritten(await readState());
  });

  it("refuses an override whose same-currency line states another amount", async () => {
    const secondUsd = (
      await createTestAccount(dataSource, userId, { name: "Savings" })
    ).id;

    await expect(
      withUserContext(userId, () =>
        service.createOverride(userId, scheduledId, {
          originalDate: DUE,
          overrideDate: DUE,
          amount: -100,
          isSplit: true,
          splits: [
            { categoryId, amount: -60 },
            {
              transferAccountId: secondUsd,
              amount: -40,
              transferTargetAmount: 39,
            },
          ],
        }),
      ),
    ).rejects.toThrow(BadRequestException);

    const [{ c }]: { c: number }[] = await dataSource.query(
      `SELECT count(*)::int AS c FROM scheduled_transaction_overrides`,
    );
    expect(c).toBe(0);
  });
});
