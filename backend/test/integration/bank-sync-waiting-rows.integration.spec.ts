import { generateKeyPairSync } from "node:crypto";
import { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";

import { BankSyncConnectionsService } from "@/bank-sync/bank-sync-connections.service";
import { BankSyncCredentialsService } from "@/bank-sync/bank-sync-credentials.service";
import { BankSyncCronService } from "@/bank-sync/bank-sync-cron.service";
import type { BankSyncSelection } from "@/bank-sync/bank-sync-selection";
import { BankSyncModule } from "@/bank-sync/bank-sync.module";
import { BankSyncService } from "@/bank-sync/bank-sync.service";
import { BankSyncProviderError } from "@/bank-sync/providers/bank-sync-provider.errors";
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
 * #3488) while the account keeps syncing its clear rows (issue #3489), against a
 * real PostgreSQL enforcing RLS with the provider stubbed: no sync without a
 * decision about the row imports it, however long it waits, and a new link
 * starts without waiting rows and blocked until its first import is confirmed.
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

  /** The bank holds `rows` and answers, as a bank does, for the dates asked for. */
  const bankReturns = (rows: BankTransaction[]) =>
    jest
      .spyOn(provider, "fetchTransactions")
      .mockImplementation(async (_credentials, _account, window) =>
        rows.filter(
          ({ bookingDate }) =>
            bookingDate! >= window.dateFrom && bookingDate! <= window.dateTo,
        ),
      );
  const bankReads = () => jest.mocked(provider.fetchTransactions).mock.calls;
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
  /** The two answers the account view gives, and the count. */
  const answers = async () => {
    const { needsPreview, needsReview, waitingRowCount } = (
      await asAlice(() => connections.list(aliceId))
    )[0].accounts[0];
    return { needsPreview, needsReview, waitingRowCount };
  };
  const NOTHING_TO_DO = {
    needsPreview: false,
    needsReview: false,
    waitingRowCount: 0,
  };
  const toReview = (waitingRowCount: number) => ({
    needsPreview: false,
    needsReview: true,
    waitingRowCount,
  });
  const registerByHand = (amount: number, date: string) =>
    db.query(
      `INSERT INTO transactions
         (user_id, account_id, transaction_date, amount, currency_code,
          payee_name, status)
       VALUES ($1, $2, $3, $4, 'PLN', 'By hand', 'UNRECONCILED')`,
      [aliceId, accountId, date, amount],
    );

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
    expect(await answers()).toEqual(NOTHING_TO_DO);

    bankReturns([CONFIRMED, SKIPPED]);
    await confirm(() => ({}));
    await aDayPasses();
    bankReturns([CONFIRMED, SKIPPED, LATER]);
  });

  describe("a row left with Skip now", () => {
    it("waits without blocking the account, and none was held as a possible duplicate", async () => {
      expect(await answers()).toEqual(toReview(1));
      expect(await waiting()).toEqual([daysAgo(3)]);
      const [bank] = await query<{ held_duplicate_count: number }>(
        `SELECT held_duplicate_count FROM bank_sync_accounts`,
      );
      expect(bank.held_duplicate_count).toBe(0);
    });

    it("waits on while the daily sync imports the clear row, once per occurrence", async () => {
      const before = await lastSuccessAt();
      await cron.handleDailySync();

      expect(await registered()).toEqual([-50, -5]);
      expect(await answers()).toEqual(toReview(1));
      // The window moved with the sync, so the account is not owed again.
      expect((await lastSuccessAt())!.getTime()).toBeGreaterThan(
        before!.getTime(),
      );
      const reads = bankReads().length;
      await db.query(`DELETE FROM job_claims`);
      await cron.handleDailySync();
      expect(bankReads()).toHaveLength(reads);

      await aDayPasses();
      await cron.handleDailySync();
      expect(bankReads()).toHaveLength(reads + 1);
      expect(await registered()).toEqual([-50, -5]);
      expect(await waiting()).toEqual([daysAgo(3)]);
    });

    it.each([
      [
        "one connection",
        () => bankSync.syncConnection(aliceId, connectionId, null),
      ],
      ["every bank", () => bankSync.syncAll(aliceId, null)],
      [
        "the account alone",
        async () => [await bankSync.syncAccount(aliceId, bankAccountId, null)],
      ],
    ])(
      "waits on while a sync of %s imports the clear row",
      async (_label, run) => {
        await expect(asAlice(run)).resolves.toEqual([
          expect.objectContaining({ bankAccountId, imported: 1 }),
        ]);
        expect(await registered()).toEqual([-50, -5]);
        expect(await waiting()).toEqual([daysAgo(3)]);
      },
    );

    it("waits on when it looks like a duplicate later, and when it no longer does", async () => {
      await registerByHand(-20, daysAgo(4));
      await cron.handleDailySync();
      expect(await registered()).toEqual([-50, -20, -5]);
      expect(await waiting()).toEqual([daysAgo(3)]);

      await db.query(`DELETE FROM transactions WHERE payee_name = 'By hand'`);
      await aDayPasses();
      await cron.handleDailySync();
      expect(await registered()).toEqual([-50, -5]);
      expect(await waiting()).toEqual([daysAgo(3)]);
    });

    it("is not forgotten by a sync the bank did not list it in", async () => {
      bankReturns([CONFIRMED]);
      await asAlice(() => bankSync.syncAccount(aliceId, bankAccountId, null));
      expect(await waiting()).toEqual([daysAgo(3)]);
      expect(await answers()).toEqual(toReview(1));
    });

    it("refuses a preview the daily sync has overtaken, writing nothing", async () => {
      const view = await asAlice(() =>
        bankSync.previewAccount(aliceId, bankAccountId, null),
      );
      await cron.handleDailySync();
      const keys = view.rows
        .filter((r) => r.outcome === "new")
        .map((r) => r.externalKey!);
      expect(keys).toHaveLength(2);

      await expect(
        asAlice(() =>
          bankSync.syncAccount(
            aliceId,
            bankAccountId,
            null,
            view.planFingerprint,
            {
              importKeys: keys,
              excludeKeys: [],
              mergeKeys: [],
              keepKeys: [],
              replaceKeys: [],
            },
          ),
        ),
      ).rejects.toMatchObject({ status: 409 });
      expect(await registered()).toEqual([-50, -5]);
      expect(await waiting()).toEqual([daysAgo(3)]);
    });

    it.each([
      ["keeps when its wait began", "NULL", false],
      [
        "begins to wait anew when unlisted until now",
        "CURRENT_TIMESTAMP",
        true,
      ],
    ])(
      "takes the date the bank gives it now and %s",
      async (_label, unlistedAt, anew) => {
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
        // Data downloaded while it was unlisted cannot end the wait.
        if (anew)
          expect(after.created_at.getTime()).toBeGreaterThan(
            before.created_at.getTime(),
          );
        else expect(after.created_at).toEqual(before.created_at);
      },
    );

    it("waits on when the next preview is confirmed without a decision, beside a row skipped then", async () => {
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
      expect(await answers()).toEqual(NOTHING_TO_DO);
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
        await registerByHand(-20, daysAgo(4));
        await confirm((keyOn) => ({
          importKeys: [keyOn(daysAgo(1))],
          [list]: [keyOn(daysAgo(3))],
        }));
        expect(await registered()).toEqual([-50, -20, -5]);
        await dailySyncImportsTheNextRow();
      },
    );

    it("gone from the bank's answer: a preview confirmed without it ends the wait, and the row is still not imported when it is back", async () => {
      bankReturns([CONFIRMED, LATER]);
      await confirm((keyOn) => ({ importKeys: [keyOn(daysAgo(1))] }));
      expect(await waiting()).toEqual([]);
      expect(await answers()).toEqual(NOTHING_TO_DO);

      await aDayPasses();
      bankReturns([CONFIRMED, SKIPPED, LATER, AFTER]);
      await cron.handleDailySync();

      expect(await registered()).toEqual([-50, -7, -5]);
      expect(await waiting()).toEqual([daysAgo(3)]);
      expect(await answers()).toEqual(toReview(1));
    });
  });

  describe("a possible duplicate nobody decided about", () => {
    const OTHER = row("r5", "9.00", daysAgo(0));
    /** What the held-duplicates notices said, oldest first. */
    const notices = async () =>
      (
        await query<{ held: number }>(
          `SELECT (data->>'held')::int AS held FROM notifications
            WHERE alert_type = 'BANK_SYNC_DUPLICATES_HELD' ORDER BY created_at`,
        )
      ).map(({ held }) => held);
    const theNextDaily = async () => {
      await aDayPasses();
      // A notice's dedupe key names the day, which really did not pass.
      await db.query(`UPDATE notifications SET dedupe_key = id::text`);
      await cron.handleDailySync();
    };

    beforeEach(async () => {
      // The skipped row is decided first; LATER then arrives, looking like this.
      bankReturns([CONFIRMED, SKIPPED]);
      await confirm((keyOn) => ({ importKeys: [keyOn(daysAgo(3))] }));
      bankReturns([CONFIRMED, SKIPPED, LATER]);
      await registerByHand(-5, daysAgo(1));
      await aDayPasses();
    });

    it("is held while the clear row beside it is imported, and waits on after the transaction it looked like is gone", async () => {
      bankReturns([CONFIRMED, SKIPPED, LATER, OTHER]);
      await cron.handleDailySync();
      expect(await registered()).toEqual([-50, -20, -9, -5]);
      expect(await waiting()).toEqual([daysAgo(1)]);
      expect(await answers()).toEqual(toReview(1));

      await db.query(`DELETE FROM transactions WHERE payee_name = 'By hand'`);
      await theNextDaily();
      expect(await registered()).toEqual([-50, -20, -9]);
      expect(await waiting()).toEqual([daysAgo(1)]);
    });

    it("is notified about on the day it is held, and again only when another one is", async () => {
      await cron.handleDailySync();
      expect(await notices()).toEqual([1]);
      // The notice names the account it is about, and opens its review.
      expect(
        await query<{ target: string; ids: string[] }>(
          `SELECT n.target, n.data->'bankAccountIds' AS ids FROM notifications n
            WHERE n.alert_type = 'BANK_SYNC_DUPLICATES_HELD'`,
        ),
      ).toEqual(
        (await query<{ id: string }>(`SELECT id FROM bank_sync_accounts`)).map(
          ({ id }) => ({
            target: `/settings/bank-sync?review=${id}`,
            ids: [id],
          }),
        ),
      );
      await theNextDaily();
      expect(await notices()).toEqual([1]);

      await registerByHand(-9, daysAgo(0));
      bankReturns([CONFIRMED, SKIPPED, LATER, OTHER]);
      await theNextDaily();
      expect(await waiting()).toEqual([daysAgo(1), daysAgo(0)]);
      expect(await notices()).toEqual([1, 1]);
    });

    it("held by a release that did not store it, is not imported though its transaction is gone", async () => {
      await cron.handleDailySync();
      await db.query(`DELETE FROM bank_sync_waiting_rows`);
      await db.query(`UPDATE bank_sync_accounts SET waiting_row_count = 0`);
      await db.query(`DELETE FROM transactions WHERE payee_name = 'By hand'`);
      expect(await answers()).toEqual(toReview(1));

      await theNextDaily();
      expect(await registered()).toEqual([-50, -20]);
      expect(await waiting()).toEqual([daysAgo(1)]);
    });

    it("held by such a release, is told from a newer row though a sync failed in between", async () => {
      await cron.handleDailySync();
      await db.query(`DELETE FROM bank_sync_waiting_rows`);
      await db.query(
        `UPDATE bank_sync_accounts
            SET waiting_row_count = 0, last_synced_at = $1::timestamptz`,
        [`${daysAgo(1)}T12:00:00Z`],
      );
      await db.query(`DELETE FROM transactions WHERE payee_name = 'By hand'`);
      jest
        .spyOn(provider, "fetchTransactions")
        .mockRejectedValue(new BankSyncProviderError("unavailable", "down"));
      await theNextDaily();

      bankReturns([CONFIRMED, SKIPPED, LATER, OTHER]);
      await theNextDaily();
      expect(await registered()).toEqual([-50, -20, -9]);
      expect(await waiting()).toEqual([daysAgo(1)]);
    });
  });

  describe("a row that has waited 60 days", () => {
    const OLD = row("r0", "30.00", daysAgo(60));
    const NEWEST = row("r9", "3.00", daysAgo(0));

    /** Linked anew from 100 days back; the first import leaves the old row. */
    beforeEach(async () => {
      await link(accountId, daysAgo(100));
      bankReturns([OLD, CONFIRMED]);
      await confirm(() => ({}));
      await aDayPasses();
      bankReturns([OLD, CONFIRMED, NEWEST]);
      jest.mocked(provider.fetchTransactions).mockClear();
    });

    it("does not stop new rows from arriving, and the review still offers it", async () => {
      await cron.handleDailySync();
      expect(await registered()).toEqual([-50, -3]);
      expect(await waiting()).toEqual([daysAgo(60)]);
      // The sync read its own week, not two months.
      expect(bankReads()[0][2].dateFrom >= daysAgo(9)).toBe(true);

      await confirm((keyOn) => ({ importKeys: [keyOn(daysAgo(60))] }));
      expect(await registered()).toEqual([-50, -30, -3]);
      expect(await answers()).toEqual(NOTHING_TO_DO);
    });

    it("does not cost the review a newer waiting row the bank still serves", async () => {
      const MIDDLE = row("r8", "8.00", daysAgo(20));
      bankReturns([OLD, MIDDLE, CONFIRMED]);
      await confirm(() => ({}));
      expect(await waiting()).toEqual([daysAgo(60), daysAgo(20)]);
      // The bank now serves 30 days.
      jest
        .mocked(provider.fetchTransactions)
        .mockImplementation(async (_credentials, _account, window) => {
          if (window.dateFrom < daysAgo(30))
            throw new BankSyncProviderError("period_unavailable", "too old");
          return [MIDDLE, CONFIRMED].filter(
            ({ bookingDate }) => bookingDate! >= window.dateFrom,
          );
        });
      await confirm((keyOn) => ({ importKeys: [keyOn(daysAgo(20))] }));
      expect(await registered()).toEqual([-50, -8]);
      expect(await waiting()).toEqual([]);
    });

    it("can be let go of when the bank no longer serves that far back, and does not keep newer rows from the review", async () => {
      const answer = jest.mocked(provider.fetchTransactions);
      answer.mockImplementation(async (_credentials, _account, window) => {
        if (window.dateFrom < daysAgo(30))
          throw new BankSyncProviderError("period_unavailable", "too old");
        return [CONFIRMED, NEWEST];
      });
      await confirm((keyOn) => ({ importKeys: [keyOn(daysAgo(0))] }));
      expect(await registered()).toEqual([-50, -3]);
      expect(await answers()).toEqual(NOTHING_TO_DO);

      // Forgotten by the page, not by the writer.
      await aDayPasses();
      await db.query(
        `UPDATE bank_sync_accounts SET last_success_at = last_success_at - INTERVAL '60 days'`,
      );
      bankReturns([OLD, CONFIRMED, NEWEST]);
      await cron.handleDailySync();
      expect(await registered()).toEqual([-50, -3]);
      expect(await answers()).toEqual(toReview(1));
    });
  });

  describe("a first import nobody has confirmed", () => {
    const skipped = () => ({
      bankAccountId,
      error: { code: "needs_preview", message: expect.any(String) },
    });
    const BLOCKED = {
      needsPreview: true,
      needsReview: false,
      waitingRowCount: 0,
    };

    it("keeps the account out of every sync of several accounts", async () => {
      await link(accountId, daysAgo(20));
      expect(await answers()).toEqual(BLOCKED);
      jest.mocked(provider.fetchTransactions).mockClear();

      await cron.handleDailySync();
      await expect(
        asAlice(() => bankSync.syncAll(aliceId, null)),
      ).resolves.toEqual([skipped()]);
      await expect(
        asAlice(() => bankSync.syncConnection(aliceId, connectionId, null)),
      ).resolves.toEqual([skipped()]);
      expect(bankReads()).toHaveLength(0);
      expect(await registered()).toEqual([-50]);
    });

    it("is not confirmed by a direct sync that held a row", async () => {
      await link(accountId, daysAgo(20));
      await registerByHand(-20, daysAgo(4));
      await asAlice(() => bankSync.syncAccount(aliceId, bankAccountId, null));
      expect(await answers()).toEqual({
        needsPreview: true,
        needsReview: true,
        waitingRowCount: 1,
      });
      await expect(
        asAlice(() => bankSync.syncAll(aliceId, null)),
      ).resolves.toEqual([skipped()]);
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
      expect(await answers()).toEqual(toReview(1));
    });
  });
});
