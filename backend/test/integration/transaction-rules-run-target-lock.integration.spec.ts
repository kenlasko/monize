import { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";

import { AccountsService } from "@/accounts/accounts.service";
import { settlePendingHistoryWrites } from "@/action-history/action-history.service";
import { withUserContext } from "@/common/db/with-context";
import { CreateTransactionRuleDto } from "@/transaction-rules/dto/create-transaction-rule.dto";
import { TransactionRulesModule } from "@/transaction-rules/transaction-rules.module";
import { TransactionRulesService } from "@/transaction-rules/transaction-rules.service";
import { TransactionRulesRunService } from "@/transaction-rules/transaction-rules-run.service";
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
 * INV-RULE-001 and INV-RULE-003 on a manual rule run, against a real
 * PostgreSQL with two connections: the run's target accounts are row-locked
 * in one ascending statement before its first write, and a target closed
 * between the preview and those locks refuses the run (409 PREVIEW_CHANGED)
 * with nothing written, whatever the row's date. The run commits only the
 * plan the person previewed, so it never re-plans a skip in silence.
 */
describe("Transaction rule run: target account locks (integration)", () => {
  jest.setTimeout(240000);

  const PAST = "2025-10-05";
  const FUTURE = "2999-01-01";

  let harness: EnforcedIntegrationHarness;
  let module: TestingModule;
  let db: DataSource;
  let transactions: TransactionsService;
  let rules: TransactionRulesService;
  let run: TransactionRulesRunService;
  let accounts: AccountsService;

  let aliceId: string;
  let checkingId: string;
  let loanId: string;

  const asAlice = <T>(fn: () => Promise<T>) => withUserContext(aliceId, fn);

  const createRule = (name: string, pattern: string, actions: unknown[]) =>
    asAlice(() =>
      rules.create(aliceId, {
        name,
        triggers: ["import"],
        condition: { field: "payeeText", op: "matches", value: pattern },
        actions,
        stopProcessing: true,
      } as unknown as CreateTransactionRuleDto),
    );

  const create = (
    transactionDate: string,
    amount: number,
    payee: string,
    accountId = checkingId,
  ) =>
    asAlice(() =>
      transactions.create(aliceId, {
        accountId,
        transactionDate,
        amount,
        currencyCode: "PLN",
        payeeName: payee,
      } as never),
    );

  const balanceOf = async (accountId: string): Promise<number> =>
    Number(
      (
        await db.query(`SELECT current_balance FROM accounts WHERE id = $1`, [
          accountId,
        ])
      )[0].current_balance,
    );

  const rowsIn = async (accountId: string): Promise<number> =>
    Number(
      (
        await db.query(
          `SELECT COUNT(*) AS n FROM transactions WHERE account_id = $1`,
          [accountId],
        )
      )[0].n,
    );

  const rowOf = async (id: string) =>
    (
      await db.query(
        `SELECT is_transfer, is_split, linked_transaction_id, category_id
           FROM transactions WHERE id = $1`,
        [id],
      )
    )[0];

  beforeAll(async () => {
    harness = await createEnforcedIntegrationModule([
      TransactionsModule,
      TransactionRulesModule,
    ]);
    module = harness.module;
    db = harness.owner;
    transactions = module.get(TransactionsService);
    rules = module.get(TransactionRulesService);
    run = module.get(TransactionRulesRunService);
    accounts = module.get(AccountsService, { strict: false });
  });

  afterAll(async () => {
    await settlePendingHistoryWrites();
    await harness.close();
  });

  beforeEach(async () => {
    await settlePendingHistoryWrites();
    await cleanTables(db, [
      "transaction_rule_applications",
      "transaction_rules",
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
    checkingId = (
      await createTestAccount(db, aliceId, {
        name: "Checking",
        currencyCode: "PLN",
        openingBalance: 5000,
        currentBalance: 5000,
      })
    ).id;
    loanId = (
      await createTestAccount(db, aliceId, {
        name: "Loan account",
        accountType: "LOAN",
        currencyCode: "PLN",
        openingBalance: -20000,
        currentBalance: -20000,
      })
    ).id;
  });

  /**
   * The gate is the close itself, uncommitted on its own connection and
   * holding the target's row lock: the run plans from the committed (open)
   * account, matches the preview's fingerprint, then waits on that lock where
   * it locks its targets, and the close commits while it waits.
   */
  describe("a target account closed between the preview and the run's locks", () => {
    const runWhileClosing = (ruleId: string, fingerprint: string) =>
      raceTwo(
        db,
        () => asAlice(() => run.run(aliceId, ruleId, { fingerprint })),
        async () => undefined,
        {
          gate: {
            sql: `UPDATE accounts SET is_closed = true, closed_date = $2
                   WHERE id = $1`,
            params: [loanId, PAST],
            parked: 1,
          },
        },
      );

    const convertRule = () =>
      createRule("Principal", "PRINCIPAL *", [
        { type: "convert_to_transfer", toAccountId: loanId },
      ]);

    const expectRefusedWithNothingWritten = async (
      outcome: Awaited<ReturnType<typeof runWhileClosing>>,
      ruleId: string,
      rowId: string,
    ) => {
      expect(outcome.a.status).toBe("rejected");
      const reason = (outcome.a as PromiseRejectedResult).reason;
      expect(reason).toMatchObject({
        status: 409,
        response: expect.objectContaining({
          errorCode: "PREVIEW_CHANGED",
          reason: "target_account_unavailable",
        }),
      });
      // The 409 carries the fingerprint a preview now returns, in which the
      // closed account's action is skipped.
      const again = await asAlice(() => run.previewRun(aliceId, ruleId, {}));
      expect(reason.response.fingerprint).toBe(again.fingerprint);
      expect(again.matched).toEqual([]);
      expect(again.skipped).toEqual([
        expect.objectContaining({
          transactionId: rowId,
          reason: "transfer_account_unavailable",
        }),
      ]);
      // Nothing written: no counterpart, no loan movement, the row as it was.
      expect(await rowsIn(loanId)).toBe(0);
      expect(await balanceOf(loanId)).toBe(-20000);
      expect(await rowOf(rowId)).toMatchObject({
        is_transfer: false,
        is_split: false,
        linked_transaction_id: null,
      });
      expect(
        (
          await db.query(`SELECT is_closed FROM accounts WHERE id = $1`, [
            loanId,
          ])
        )[0].is_closed,
      ).toBe(true);
    };

    it("refuses a conversion of a past-dated row, and writes nothing", async () => {
      const row = await create(PAST, -640.15, "PRINCIPAL 640,15");
      const rule = await convertRule();
      const preview = await asAlice(() => run.previewRun(aliceId, rule.id, {}));
      expect(preview.matched).toHaveLength(1);

      const outcome = await runWhileClosing(rule.id, preview.fingerprint);

      await expectRefusedWithNothingWritten(outcome, rule.id, row.id);
      expect(await balanceOf(checkingId)).toBe(5000 - 640.15);
    });

    it("refuses a conversion of a future-dated row, and writes no counterpart into the closed account", async () => {
      const row = await create(FUTURE, -640.15, "PRINCIPAL 640,15");
      const rule = await convertRule();
      const preview = await asAlice(() => run.previewRun(aliceId, rule.id, {}));
      expect(preview.matched).toHaveLength(1);

      const outcome = await runWhileClosing(rule.id, preview.fingerprint);

      await expectRefusedWithNothingWritten(outcome, rule.id, row.id);
    });

    it("refuses a split whose transfer part targets it, and writes nothing", async () => {
      const row = await create(PAST, -300, "PAY 100,00 200,00");
      const rule = await createRule("Split", "PAY {first} {second}", [
        {
          type: "split",
          parts: [
            { amount: "{first}", transferAccountId: loanId },
            { amount: "{second}" },
          ],
        },
      ]);
      const preview = await asAlice(() => run.previewRun(aliceId, rule.id, {}));
      expect(preview.matched).toHaveLength(1);

      const outcome = await runWhileClosing(rule.id, preview.fingerprint);

      await expectRefusedWithNothingWritten(outcome, rule.id, row.id);
      expect(
        Number(
          (await db.query(`SELECT COUNT(*) AS n FROM transaction_splits`))[0].n,
        ),
      ).toBe(0);
    });
  });

  /**
   * The run's account-lock order. Two runs split their rows into the same two
   * accounts in opposite part orders. Locking each target as its write ran
   * would take them in opposite orders (one deadlocks); the run locks every
   * target in one ascending statement before its first write, so the second
   * run queues behind the first and both commit. Each run scans its own
   * source account, so their candidate rows (which a run row-locks before its
   * accounts) are disjoint and do not serialize them first. A rendezvous at
   * each run's first balance write forces the interleaving that deadlocks
   * when the targets are locked as the writes go.
   */
  describe("two runs crediting the same accounts in opposite orders", () => {
    it("both commit, with no deadlock", async () => {
      const otherId = (
        await createTestAccount(db, aliceId, {
          name: "Checking two",
          currencyCode: "PLN",
          openingBalance: 5000,
          currentBalance: 5000,
        })
      ).id;
      const [lowId, highId] = [
        (
          await createTestAccount(db, aliceId, {
            name: "Savings one",
            currencyCode: "PLN",
            openingBalance: 0,
            currentBalance: 0,
          })
        ).id,
        (
          await createTestAccount(db, aliceId, {
            name: "Savings two",
            currencyCode: "PLN",
            openingBalance: 0,
            currentBalance: 0,
          })
        ).id,
      ].sort();
      await create(PAST, -300, "UP 100,00 200,00");
      await create(PAST, -300, "DOWN 100,00 200,00", otherId);
      const upScan = { accountIds: [checkingId] };
      const downScan = { accountIds: [otherId] };
      const splitInto = (first: string, second: string) => [
        {
          type: "split",
          parts: [
            { amount: "{first}", transferAccountId: first },
            { amount: "{second}", transferAccountId: second },
          ],
        },
      ];
      const up = await createRule(
        "Up",
        "UP {first} {second}",
        splitInto(lowId, highId),
      );
      const down = await createRule(
        "Down",
        "DOWN {first} {second}",
        splitInto(highId, lowId),
      );
      const previewUp = await asAlice(() =>
        run.previewRun(aliceId, up.id, upScan),
      );
      const previewDown = await asAlice(() =>
        run.previewRun(aliceId, down.id, downScan),
      );
      expect(previewUp.matched).toHaveLength(1);
      expect(previewDown.matched).toHaveLength(1);

      // The first balance write of each run waits for the other's: each then
      // holds the account its first part credits before either writes its
      // second. The wait is bounded, because with the up-front locks the
      // second run is still queued on them and never arrives.
      let arrived = 0;
      let meet!: () => void;
      const met = new Promise<void>((resolve) => {
        meet = resolve;
      });
      const original = accounts.updateBalance.bind(accounts);
      const balanceWrites = jest
        .spyOn(accounts, "updateBalance")
        .mockImplementation(async (...args) => {
          arrived += 1;
          if (arrived <= 2) {
            if (arrived === 2) meet();
            await Promise.race([
              met,
              new Promise((resolve) => setTimeout(resolve, 1500)),
            ]);
          }
          return original(...args);
        });
      const outcome = await raceTwo(
        db,
        () =>
          asAlice(() =>
            run.run(aliceId, up.id, {
              ...upScan,
              fingerprint: previewUp.fingerprint,
            }),
          ),
        () =>
          asAlice(() =>
            run.run(aliceId, down.id, {
              ...downScan,
              fingerprint: previewDown.fingerprint,
            }),
          ),
      );
      balanceWrites.mockRestore();

      expect(outcome.reasons).toEqual([]);
      expect(outcome.fulfilled).toBe(2);
      // Each account received 100 from one run and 200 from the other.
      expect(await balanceOf(lowId)).toBe(300);
      expect(await balanceOf(highId)).toBe(300);
    });
  });
});
