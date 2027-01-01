import { generateKeyPairSync } from "node:crypto";
import { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";

import { BankSyncConnectionsService } from "@/bank-sync/bank-sync-connections.service";
import { BankSyncCredentialsService } from "@/bank-sync/bank-sync-credentials.service";
import { BankSyncCronService } from "@/bank-sync/bank-sync-cron.service";
import type { BankSyncSelection } from "@/bank-sync/bank-sync-selection";
import { BankSyncModule } from "@/bank-sync/bank-sync.module";
import { BankSyncService } from "@/bank-sync/bank-sync.service";
import type { BankTransaction } from "@/bank-sync/providers/bank-sync-provider.interface";
import { EnableBankingProvider } from "@/bank-sync/providers/enable-banking/enable-banking.client";
import { addDaysYMD, todayYMD } from "@/common/date-utils";
import { withUserContext } from "@/common/db/with-context";

import {
  cleanTables,
  createEnforcedIntegrationModule,
  createTestUserDirect,
  EnforcedIntegrationHarness,
} from "../helpers/integration-setup";
import { createTestAccount } from "../helpers/test-factories";

/**
 * A bank row left for later waits for the person (INV-BANKSYNC-005, issue
 * #3488), against a real PostgreSQL enforcing RLS with the provider stubbed:
 * no sync without a decision about the row imports it, its decision releases
 * the account, and a new link starts without waiting rows.
 */
describe("Bank sync rows waiting for a decision (integration)", () => {
  jest.setTimeout(180000);

  let harness: EnforcedIntegrationHarness;
  let module: TestingModule;
  let db: DataSource;
  let bankSync: BankSyncService;
  let connections: BankSyncConnectionsService;
  let cron: BankSyncCronService;
  let provider: EnableBankingProvider;

  let aliceId: string;
  let accountId: string;
  let connectionId: string;
  let bankAccountId: string;

  const PEM = generateKeyPairSync("rsa", { modulusLength: 2048 })
    .privateKey.export({ type: "pkcs8", format: "pem" })
    .toString();
  const daysAgo = (days: number) => addDaysYMD(todayYMD(), -days);

  const row = (
    entryReference: string,
    amount: string,
    bookingDate: string,
  ): BankTransaction => ({
    entryReference,
    transactionId: null,
    bankReference: null,
    amount,
    currencyCode: "PLN",
    direction: "debit",
    booked: true,
    bookingDate,
    valueDate: null,
    transactionDate: null,
    counterpartyName: `Shop ${entryReference}`,
    remittance: ["Purchase"],
    operation: {
      code: null,
      subCode: null,
      description: null,
      remittanceCode: null,
    },
  });
  const CONFIRMED = row("r1", "50.00", daysAgo(6));
  const SKIPPED = row("r2", "20.00", daysAgo(3));
  const LATER = row("r3", "5.00", daysAgo(1));

  const query = <T = Record<string, unknown>>(
    sql: string,
    params?: unknown[],
  ) => db.query(sql, params) as Promise<T[]>;
  const asAlice = <T>(fn: () => Promise<T>) => withUserContext(aliceId, fn);

  const bankReturns = (rows: BankTransaction[]) =>
    jest.spyOn(provider, "fetchTransactions").mockResolvedValue(rows);
  /** The day passes: the next daily sync is unclaimed, and owed again. */
  const aDayPasses = async () => {
    await db.query(`DELETE FROM job_claims`);
    await db.query(
      `UPDATE bank_sync_accounts
          SET last_success_at = last_success_at - INTERVAL '1 day 1 hour'`,
    );
  };

  /** The transactions the register holds, by amount. */
  const registered = async (): Promise<number[]> =>
    (
      await query<{ amount: string }>(
        `SELECT amount FROM transactions ORDER BY amount`,
      )
    ).map((t) => Number(t.amount));
  /** The dates of the rows that hold the account, and the count the account carries for them. */
  const waiting = async () => {
    const rows = await query<{ booking_date: string }>(
      `SELECT TO_CHAR(booking_date, 'YYYY-MM-DD') AS booking_date
         FROM bank_sync_waiting_rows
        WHERE bank_account_id = $1 AND unlisted_at IS NULL
        ORDER BY booking_date`,
      [bankAccountId],
    );
    const [bank] = await query<{ waiting_row_count: number }>(
      `SELECT waiting_row_count FROM bank_sync_accounts WHERE id = $1`,
      [bankAccountId],
    );
    expect(bank.waiting_row_count).toBe(rows.length);
    return rows.map((r) => r.booking_date);
  };
  const lastSuccessAt = async () =>
    (
      await query<{ last_success_at: Date | null }>(
        `SELECT last_success_at FROM bank_sync_accounts WHERE id = $1`,
        [bankAccountId],
      )
    )[0].last_success_at;
  const needsPreview = async () =>
    (await asAlice(() => connections.list(aliceId)))[0].accounts[0]
      .needsPreview;

  /** Preview, then confirm it with a decision about the named rows alone. */
  const confirm = async (
    decide: (keyOn: (date: string) => string) => Partial<BankSyncSelection>,
  ) => {
    const view = await asAlice(() =>
      bankSync.previewAccount(aliceId, bankAccountId, null),
    );
    const keyOn = (date: string) =>
      view.rows.find((r) => r.transactionDate === date)!.externalKey!;
    return asAlice(() =>
      bankSync.syncAccount(aliceId, bankAccountId, null, view.planFingerprint, {
        importKeys: [],
        excludeKeys: [],
        mergeKeys: [],
        keepKeys: [],
        replaceKeys: [],
        ...decide(keyOn),
      }),
    );
  };
  const link = (to: string | null, syncFromDate?: string) =>
    asAlice(() =>
      bankSync.linkAccount(aliceId, bankAccountId, {
        accountId: to,
        ...(syncFromDate ? { syncFromDate } : {}),
      }),
    );

  beforeAll(async () => {
    process.env.ENCRYPTION_KEY = "integration-test-encryption-key-0123456789";
    harness = await createEnforcedIntegrationModule([BankSyncModule]);
    module = harness.module;
    db = harness.owner;
    bankSync = module.get(BankSyncService);
    connections = module.get(BankSyncConnectionsService);
    cron = module.get(BankSyncCronService);
    provider = module.get(EnableBankingProvider);
  });

  afterAll(async () => {
    await harness.close();
    delete process.env.ENCRYPTION_KEY;
  });

  /** An account that synced before, and then one new row left with "Skip now". */
  beforeEach(async () => {
    jest.restoreAllMocks();
    await cleanTables(db, [
      "notifications",
      "deleted_transactions",
      "bank_sync_imported_transactions",
      "bank_sync_accounts",
      "bank_sync_connections",
      "bank_sync_credentials",
      "job_claims",
      "action_history",
      "transactions",
      "monthly_account_balances",
      "accounts",
      "payees",
      "users",
    ]);
    await db.query(
      `INSERT INTO currencies (code, name, symbol, decimal_places) VALUES
         ('PLN', 'Zloty', 'zl', 2)
       ON CONFLICT DO NOTHING`,
    );
    aliceId = (await createTestUserDirect(db, { firstName: "Alice" })).id;
    accountId = (
      await createTestAccount(db, aliceId, {
        name: "Checking",
        currencyCode: "PLN",
        openingBalance: 1000,
        currentBalance: 1000,
      })
    ).id;
    [{ id: connectionId }] = await query<{ id: string }>(
      `INSERT INTO bank_sync_connections
         (user_id, provider, institution_name, institution_country, psu_type,
          status, external_session_id, valid_until)
       VALUES ($1, 'enable_banking', 'Test Bank', 'PL', 'personal', 'active',
               'session-1', CURRENT_TIMESTAMP + interval '60 days')
       RETURNING id`,
      [aliceId],
    );
    [{ id: bankAccountId }] = await query<{ id: string }>(
      `INSERT INTO bank_sync_accounts
         (user_id, connection_id, external_account_id, identification_hash,
          display_name, currency_code)
       VALUES ($1, $2, 'ext-1', 'hash-1', 'Main account', 'PLN')
       RETURNING id`,
      [aliceId, connectionId],
    );
    await link(accountId, daysAgo(30));
    await asAlice(() =>
      module.get(BankSyncCredentialsService).save(aliceId, {
        applicationId: "app-1",
        privateKey: PEM,
      }),
    );
    jest.spyOn(provider, "fetchBalance").mockResolvedValue({
      amount: "1000.00",
      currencyCode: "PLN",
      referenceDate: daysAgo(0),
      balanceType: "CLBD",
    });

    bankReturns([CONFIRMED]);
    await confirm((keyOn) => ({ importKeys: [keyOn(daysAgo(6))] }));
    await aDayPasses();
    expect(await needsPreview()).toBe(false);

    bankReturns([CONFIRMED, SKIPPED]);
    await confirm(() => ({}));
    await aDayPasses();
    bankReturns([CONFIRMED, SKIPPED, LATER]);
  });

  describe("a row left with Skip now", () => {
    it("waits: the account needs its preview, and none was held as a possible duplicate", async () => {
      expect(await needsPreview()).toBe(true);
      expect(await waiting()).toEqual([daysAgo(3)]);
      const [bank] = await query<{ held_duplicate_count: number }>(
        `SELECT held_duplicate_count FROM bank_sync_accounts`,
      );
      expect(bank.held_duplicate_count).toBe(0);
    });

    it("is not imported by the daily sync", async () => {
      await cron.handleDailySync();
      expect(await registered()).toEqual([-50]);
    });

    it("is not imported by Sync all, for one connection or for every bank", async () => {
      const skipped = {
        bankAccountId,
        error: { code: "needs_preview", message: expect.any(String) },
      };
      await expect(
        asAlice(() => bankSync.syncAll(aliceId, null)),
      ).resolves.toEqual([skipped]);
      await expect(
        asAlice(() => bankSync.syncConnection(aliceId, connectionId, null)),
      ).resolves.toEqual([skipped]);
      expect(await registered()).toEqual([-50]);
    });

    it("is not imported by a Sync now that says nothing about it, which also leaves the window where it was", async () => {
      const before = await lastSuccessAt();

      await expect(
        asAlice(() => bankSync.syncAccount(aliceId, bankAccountId, null)),
      ).resolves.toMatchObject({ imported: 1 });

      // The row nobody skipped goes in; the one that waits does not.
      expect(await registered()).toEqual([-50, -5]);
      expect(await waiting()).toEqual([daysAgo(3)]);
      expect(await lastSuccessAt()).toEqual(before);
    });

    it("is not forgotten by a Sync now the bank did not list it in", async () => {
      bankReturns([CONFIRMED]);
      const before = await lastSuccessAt();

      await asAlice(() => bankSync.syncAccount(aliceId, bankAccountId, null));

      expect(await waiting()).toEqual([daysAgo(3)]);
      expect(await lastSuccessAt()).toEqual(before);
      expect(await needsPreview()).toBe(true);
    });

    it.each([
      ["still waiting", "NULL"],
      ["unlisted until now", "CURRENT_TIMESTAMP"],
    ])(
      "takes the date the bank gives it now and keeps when it first waited (%s)",
      async (_label, unlistedAt) => {
        const [before] = await query<{ created_at: Date }>(
          `UPDATE bank_sync_waiting_rows
              SET booking_date = $1, unlisted_at = ${unlistedAt},
                  created_at = created_at - INTERVAL '2 days'
           RETURNING created_at`,
          [daysAgo(5)],
        ).then((result) => result.flat() as { created_at: Date }[]);

        await asAlice(() => bankSync.syncAccount(aliceId, bankAccountId, null));

        expect(await waiting()).toEqual([daysAgo(3)]);
        const [after] = await query<{ created_at: Date }>(
          `SELECT created_at FROM bank_sync_waiting_rows`,
        );
        expect(after.created_at).toEqual(before.created_at);
      },
    );

    it("waits on when the next preview is confirmed without it, beside a row skipped then", async () => {
      await confirm(() => ({}));
      expect(await waiting()).toEqual([daysAgo(3), daysAgo(1)]);
      expect(await registered()).toEqual([-50]);
    });
  });

  describe("deciding the last waiting row", () => {
    const AFTER = row("r4", "7.00", daysAgo(0));
    /** The daily sync runs again: it brings in a row the bank adds afterwards. */
    const dailySyncImportsTheNextRow = async () => {
      expect(await waiting()).toEqual([]);
      expect(await needsPreview()).toBe(false);
      await aDayPasses();
      bankReturns([CONFIRMED, SKIPPED, LATER, AFTER]);
      await cron.handleDailySync();
      expect(await registered()).toContain(-7);
    };

    it("imported", async () => {
      await confirm((keyOn) => ({
        importKeys: [keyOn(daysAgo(3)), keyOn(daysAgo(1))],
      }));
      expect(await registered()).toEqual([-50, -20, -5]);
      await dailySyncImportsTheNextRow();
    });

    it("added to the exceptions, which the daily sync then leaves out", async () => {
      await confirm((keyOn) => ({
        importKeys: [keyOn(daysAgo(1))],
        excludeKeys: [keyOn(daysAgo(3))],
      }));
      await dailySyncImportsTheNextRow();
      expect(await registered()).toEqual([-50, -7, -5]);
    });

    it.each([
      ["merged", "mergeKeys"],
      ["kept", "keepKeys"],
      ["replaced", "replaceKeys"],
    ] as const)(
      "%s, once the same payment is in the register",
      async (_label, list) => {
        await db.query(
          `INSERT INTO transactions
             (user_id, account_id, transaction_date, amount, currency_code,
              payee_name, status)
           VALUES ($1, $2, $3, -20, 'PLN', 'By hand', 'UNRECONCILED')`,
          [aliceId, accountId, daysAgo(4)],
        );
        await confirm((keyOn) => ({
          importKeys: [keyOn(daysAgo(1))],
          [list]: [keyOn(daysAgo(3))],
        }));
        expect(await registered()).toEqual([-50, -20, -5]);
        await dailySyncImportsTheNextRow();
      },
    );

    it("gone from the bank's answer: a preview confirmed without it releases the account, and the row is still not imported when it is back", async () => {
      bankReturns([CONFIRMED, LATER]);
      await confirm((keyOn) => ({ importKeys: [keyOn(daysAgo(1))] }));
      expect(await waiting()).toEqual([]);
      expect(await needsPreview()).toBe(false);

      await aDayPasses();
      bankReturns([CONFIRMED, SKIPPED, LATER, AFTER]);
      await cron.handleDailySync();

      expect(await registered()).toEqual([-50, -7, -5]);
      expect(await waiting()).toEqual([daysAgo(3)]);
      expect(await needsPreview()).toBe(true);
    });
  });

  describe("a possible duplicate nobody decided about", () => {
    it("waits like a skipped row, also after the transaction it looked like is gone", async () => {
      await confirm((keyOn) => ({ importKeys: [keyOn(daysAgo(3))] }));
      await db.query(
        `INSERT INTO transactions
           (user_id, account_id, transaction_date, amount, currency_code,
            payee_name, status)
         VALUES ($1, $2, $3, -5, 'PLN', 'By hand', 'UNRECONCILED')`,
        [aliceId, accountId, daysAgo(1)],
      );
      await expect(
        asAlice(() => bankSync.syncAccount(aliceId, bankAccountId, null)),
      ).resolves.toMatchObject({ imported: 0, heldDuplicates: 1 });
      expect(await waiting()).toEqual([daysAgo(1)]);

      await db.query(`DELETE FROM transactions WHERE payee_name = 'By hand'`);
      await asAlice(() => bankSync.syncAccount(aliceId, bankAccountId, null));

      expect(await registered()).toEqual([-50, -20]);
      expect(await waiting()).toEqual([daysAgo(1)]);
      expect(await needsPreview()).toBe(true);
    });
  });

  describe("re-linking the account", () => {
    afterEach(async () => {
      // Every stored row, those that no longer hold the account included.
      const [{ n }] = await query<{ n: number }>(
        `SELECT COUNT(*)::int AS n FROM bank_sync_waiting_rows`,
      );
      expect(n).toBe((await waiting()).length);
    });

    it("to a new cut-off date leaves no waiting row behind", async () => {
      await link(accountId, daysAgo(20));
      expect(await waiting()).toEqual([]);
    });

    it("after an unlink, and to another account, leaves no waiting row behind", async () => {
      const other = await createTestAccount(db, aliceId, {
        name: "Savings",
        currencyCode: "PLN",
      });
      await link(null);
      await link(other.id);
      expect(await waiting()).toEqual([]);
    });

    it("with nothing changed keeps the waiting row", async () => {
      await link(accountId);
      expect(await waiting()).toEqual([daysAgo(3)]);
      expect(await needsPreview()).toBe(true);
    });
  });
});
