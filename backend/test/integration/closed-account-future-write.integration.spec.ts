import { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";

import { settlePendingHistoryWrites } from "@/action-history/action-history.service";
import { withUserContext } from "@/common/db/with-context";
import { TransactionConversionService } from "@/transactions/transaction-conversion.service";
import { TransactionsModule } from "@/transactions/transactions.module";
import { TransactionsService } from "@/transactions/transactions.service";

import {
  cleanTables,
  createEnforcedIntegrationModule,
  createTestUserDirect,
  EnforcedIntegrationHarness,
} from "../helpers/integration-setup";
import { createTestAccount } from "../helpers/test-factories";
import { raceTwo } from "../helpers/race";

/**
 * INV-BALANCE-001: a write that puts a future-dated row into an account
 * checks that the account is open under the balance-write lock the write
 * takes, so an account closed while the write runs never receives it.
 *
 * The close is a real one on its own connection: it row-locks the account
 * (`FOR UPDATE`, as `AccountsService.close` does) and marks it closed, then
 * commits while the write waits on that lock. The write read the account as
 * open before it; a future-dated row's balance is a recomputation
 * (`recalculateCurrentBalance`), not the delta that refuses a closed account,
 * so without the check under the lock the row and its balance landed in the
 * closed account. Each write kind that adds a row to an account is raced.
 */
describe("A future-dated write into an account closed meanwhile (integration)", () => {
  jest.setTimeout(240000);

  const FUTURE = "2999-01-01";
  const TODAY = new Date().toISOString().slice(0, 10);

  let harness: EnforcedIntegrationHarness;
  let module: TestingModule;
  let db: DataSource;
  let transactions: TransactionsService;
  let conversion: TransactionConversionService;

  let aliceId: string;
  let checkingId: string;
  let savingsId: string;
  let otherId: string;

  const asAlice = <T>(fn: () => Promise<T>) => withUserContext(aliceId, fn);

  const createRow = (accountId: string, over: Record<string, unknown> = {}) =>
    asAlice(() =>
      transactions.create(aliceId, {
        accountId,
        transactionDate: FUTURE,
        amount: -100,
        currencyCode: "PLN",
        payeeName: "Shop",
        ...over,
      } as never),
    );

  const createSplitRow = () =>
    createRow(checkingId, {
      splits: [
        { amount: -60, memo: "one" },
        { amount: -40, memo: "two" },
      ],
    });

  /** The write, raced against the close of `savingsId`. */
  const whileClosingSavings = <T>(write: () => Promise<T>) =>
    raceTwo(db, write, async () => undefined, {
      gate: {
        sql: `WITH locked AS (
                SELECT id FROM accounts WHERE id = $1 FOR UPDATE
              )
              UPDATE accounts a SET is_closed = true, closed_date = $2
                FROM locked WHERE a.id = locked.id`,
        params: [savingsId, TODAY],
        parked: 1,
      },
    });

  const rowsIn = async (accountId: string): Promise<number> =>
    Number(
      (
        await db.query(
          `SELECT COUNT(*) AS n FROM transactions WHERE account_id = $1`,
          [accountId],
        )
      )[0].n,
    );

  const expectRefusedAndSavingsUntouched = async (
    outcome: Awaited<ReturnType<typeof whileClosingSavings>>,
  ) => {
    expect(outcome.a.status).toBe("rejected");
    expect((outcome.a as PromiseRejectedResult).reason).toMatchObject({
      status: 400,
      message: expect.stringContaining("closed account"),
    });
    expect(await rowsIn(savingsId)).toBe(0);
    const [savings] = await db.query(
      `SELECT is_closed, current_balance FROM accounts WHERE id = $1`,
      [savingsId],
    );
    expect(savings.is_closed).toBe(true);
    expect(Number(savings.current_balance)).toBe(0);
  };

  beforeAll(async () => {
    harness = await createEnforcedIntegrationModule([TransactionsModule]);
    module = harness.module;
    db = harness.owner;
    transactions = module.get(TransactionsService);
    conversion = module.get(TransactionConversionService);
  });

  afterAll(async () => {
    await settlePendingHistoryWrites();
    await harness.close();
  });

  beforeEach(async () => {
    await settlePendingHistoryWrites();
    await cleanTables(db, [
      "action_history",
      "user_preferences",
      "transaction_splits",
      "transactions",
      "monthly_account_balances",
      "payees",
      "accounts",
      "categories",
      "users",
    ]);
    await db.query(
      `INSERT INTO currencies (code, name, symbol, decimal_places) VALUES ('PLN', 'Zloty', 'zl', 2) ON CONFLICT DO NOTHING`,
    );
    aliceId = (await createTestUserDirect(db, { firstName: "Alice" })).id;
    const account = async (name: string) =>
      (
        await createTestAccount(db, aliceId, {
          name,
          currencyCode: "PLN",
          openingBalance: 0,
          currentBalance: 0,
        })
      ).id;
    checkingId = await account("Checking");
    savingsId = await account("Savings");
    otherId = await account("Other");
  });

  it("refuses a create of a future-dated row in it", async () => {
    await expectRefusedAndSavingsUntouched(
      await whileClosingSavings(() => createRow(savingsId)),
    );
  });

  it("refuses a create whose split transfer line targets it", async () => {
    const outcome = await whileClosingSavings(() =>
      createRow(checkingId, {
        splits: [
          { amount: -60, transferAccountId: savingsId },
          { amount: -40, memo: "rest" },
        ],
      }),
    );
    await expectRefusedAndSavingsUntouched(outcome);
    expect(await rowsIn(checkingId)).toBe(0);
  });

  it("refuses a future-dated transfer into it", async () => {
    const outcome = await whileClosingSavings(() =>
      asAlice(() =>
        transactions.createTransfer(aliceId, {
          fromAccountId: checkingId,
          toAccountId: savingsId,
          transactionDate: FUTURE,
          amount: 100,
        } as never),
      ),
    );
    await expectRefusedAndSavingsUntouched(outcome);
    expect(await rowsIn(checkingId)).toBe(0);
  });

  it("refuses an edit that moves a future-dated row into it", async () => {
    const row = await createRow(checkingId);
    const outcome = await whileClosingSavings(() =>
      asAlice(() =>
        transactions.update(aliceId, row.id, {
          accountId: savingsId,
        } as never),
      ),
    );
    await expectRefusedAndSavingsUntouched(outcome);
    expect(await rowsIn(checkingId)).toBe(1);
  });

  it("refuses a transfer edit that moves its future-dated leg into it", async () => {
    const transfer = await asAlice(() =>
      transactions.createTransfer(aliceId, {
        fromAccountId: checkingId,
        toAccountId: otherId,
        transactionDate: FUTURE,
        amount: 100,
      } as never),
    );
    const outcome = await whileClosingSavings(() =>
      asAlice(() =>
        transactions.updateTransfer(aliceId, transfer.fromTransaction.id, {
          toAccountId: savingsId,
        }),
      ),
    );
    await expectRefusedAndSavingsUntouched(outcome);
    expect(await rowsIn(otherId)).toBe(1);
  });

  it("refuses a split save whose new transfer line targets it", async () => {
    const row = await createSplitRow();
    const outcome = await whileClosingSavings(() =>
      asAlice(() =>
        transactions.updateSplits(aliceId, row.id, [
          { amount: -60, transferAccountId: savingsId },
          { amount: -40, memo: "rest" },
        ] as never),
      ),
    );
    await expectRefusedAndSavingsUntouched(outcome);
  });

  it("refuses an added split line that transfers into it", async () => {
    const row = await createRow(checkingId, {
      splits: [
        { amount: -60, memo: "one" },
        { amount: -40, memo: "two" },
      ],
    });
    const outcome = await whileClosingSavings(() =>
      asAlice(() =>
        transactions.addSplit(aliceId, row.id, {
          amount: -10,
          transferAccountId: savingsId,
        } as never),
      ),
    );
    await expectRefusedAndSavingsUntouched(outcome);
  });

  it("refuses converting a future-dated row into a transfer to it", async () => {
    const row = await createRow(checkingId);
    const outcome = await whileClosingSavings(() =>
      asAlice(() =>
        conversion.convertToTransfer(aliceId, row.id, {
          fromAccountId: checkingId,
          toAccountId: savingsId,
          transactionDate: FUTURE,
          amount: 100,
        } as never),
      ),
    );
    await expectRefusedAndSavingsUntouched(outcome);
    expect(await rowsIn(checkingId)).toBe(1);
  });
});
