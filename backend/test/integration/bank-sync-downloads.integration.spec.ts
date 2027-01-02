import { generateKeyPairSync } from "node:crypto";
import { TestingModule } from "@nestjs/testing";
import { Client } from "pg";
import { DataSource } from "typeorm";

import { BankSyncConnectionsService } from "@/bank-sync/bank-sync-connections.service";
import { BankSyncCredentialsService } from "@/bank-sync/bank-sync-credentials.service";
import { BankSyncDownloadsService } from "@/bank-sync/bank-sync-downloads.service";
import type { BankSyncSelection } from "@/bank-sync/bank-sync-selection";
import { BankSyncModule } from "@/bank-sync/bank-sync.module";
import { explainBankImport } from "@/bank-sync/bank-transaction-planner";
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
import { waitForLockWaiters } from "../helpers/race";
import { createTestAccount } from "../helpers/test-factories";

/**
 * "Downloaded transactions" (docs/specs/bank-sync.md section 7c, issue #3493)
 * against a real PostgreSQL enforcing RLS with the provider stubbed: the list
 * names what happened to each row, opening it changes no table and asks the bank
 * nothing, and an exception taken back waits for a decision (INV-BANKSYNC-005).
 */
describe("Downloaded transactions of a bank account (integration)", () => {
  jest.setTimeout(180000);

  let harness: EnforcedIntegrationHarness;
  let module: TestingModule;
  let db: DataSource;
  let bankSync: BankSyncService;
  let downloads: BankSyncDownloadsService;
  let connections: BankSyncConnectionsService;
  let provider: EnableBankingProvider;

  let aliceId: string;
  let bobId: string;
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
    over: Partial<BankTransaction> = {},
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
    ...over,
  });
  const ROWS = [
    row("imported", "10.00", daysAgo(1)),
    row("merged", "20.00", daysAgo(2)),
    row("kept", "30.00", daysAgo(3)),
    row("replaced", "40.00", daysAgo(4)),
    row("excepted", "50.00", daysAgo(5)),
    row("skipped", "60.00", daysAgo(6)),
    row("foreign", "70.00", daysAgo(6), { currencyCode: "EUR" }),
    row("unbooked", "80.00", daysAgo(0), { booked: false }),
  ];

  const query = <T = Record<string, unknown>>(
    sql: string,
    params?: unknown[],
  ) => db.query(sql, params) as Promise<T[]>;
  const asAlice = <T>(fn: () => Promise<T>) => withUserContext(aliceId, fn);

  const bankReturns = (rows: BankTransaction[]) =>
    jest
      .spyOn(provider, "fetchTransactions")
      .mockImplementation(async (_credentials, _account, window) =>
        rows.filter(
          ({ bookingDate }) =>
            bookingDate! >= window.dateFrom && bookingDate! <= window.dateTo,
        ),
      );
  const bankReads = () =>
    jest.mocked(provider.fetchTransactions).mock.calls.length +
    jest.mocked(provider.fetchBalance).mock.calls.length;
  const registerByHand = (amount: number, date: string) =>
    db.query(
      `INSERT INTO transactions
         (user_id, account_id, transaction_date, amount, currency_code,
          payee_name, status)
       VALUES ($1, $2, $3, $4, 'PLN', 'By hand', 'UNRECONCILED')`,
      [aliceId, accountId, date, amount],
    );
  const sync = () =>
    asAlice(() => bankSync.syncAccount(aliceId, bankAccountId, null));
  const list = () => asAlice(() => downloads.view(aliceId, bankAccountId));
  const preview = () =>
    asAlice(() => bankSync.previewAccount(aliceId, bankAccountId, null));
  /** Preview, then confirm it with a decision about the named rows alone. */
  const confirm = async (
    decide: (
      keyOf: (reference: string) => string,
    ) => Partial<BankSyncSelection>,
  ) => {
    const view = await preview();
    const keyOf = (reference: string) =>
      view.rows.find((r) => r.externalKey?.startsWith(`ref:${reference}|`))!
        .externalKey!;
    return asAlice(() =>
      bankSync.syncAccount(aliceId, bankAccountId, null, view.planFingerprint, {
        importKeys: [],
        excludeKeys: [],
        mergeKeys: [],
        keepKeys: [],
        replaceKeys: [],
        ...decide(keyOf),
      }),
    );
  };
  /** The outcome of each listed row by the bank's own reference. */
  const outcomes = async () => {
    const { download } = await list();
    return Object.fromEntries(
      download!.rows.map((r) => [
        r.payeeText!.replace("Shop ", ""),
        r.transactionDeleted ? `${r.outcome}, deleted` : r.outcome,
      ]),
    );
  };
  const DECIDED = {
    imported: "imported",
    merged: "merged",
    kept: "kept",
    replaced: "replaced",
    excepted: "excluded",
    skipped: "waiting",
    foreign: "refused",
  };
  /** Every row of every table, so a write anywhere shows. */
  const snapshot = async () => {
    const tables = await query<{ name: string }>(
      `SELECT format('%I', tablename) AS name FROM pg_tables
        WHERE schemaname = 'public' ORDER BY tablename`,
    );
    const contents: Record<string, unknown> = {};
    for (const { name } of tables) {
      const [{ hash }] = await query<{ hash: string | null }>(
        `SELECT md5(string_agg(t::text, '|' ORDER BY t::text)) AS hash
           FROM ${name} t`,
      );
      contents[name] = hash;
    }
    return contents;
  };
  const link = (to: string | null) =>
    asAlice(() =>
      bankSync.linkAccount(aliceId, bankAccountId, {
        accountId: to,
        ...(to === null ? {} : { syncFromDate: daysAgo(30) }),
      }),
    );
  const storedLists = async () =>
    (await query(`SELECT 1 FROM bank_sync_last_downloads`)).length;

  beforeAll(async () => {
    process.env.ENCRYPTION_KEY = "integration-test-encryption-key-0123456789";
    harness = await createEnforcedIntegrationModule([BankSyncModule]);
    module = harness.module;
    db = harness.owner;
    bankSync = module.get(BankSyncService);
    downloads = module.get(BankSyncDownloadsService);
    connections = module.get(BankSyncConnectionsService);
    provider = module.get(EnableBankingProvider);
  });

  afterAll(async () => {
    await harness.close();
    delete process.env.ENCRYPTION_KEY;
  });

  /** An account whose first import was confirmed with one decision of each kind. */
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
    bobId = (await createTestUserDirect(db, { firstName: "Bob" })).id;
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
    await link(accountId);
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
    bankReturns(ROWS);
    await registerByHand(-20, daysAgo(2));
    await registerByHand(-30, daysAgo(3));
    await registerByHand(-40, daysAgo(4));
    expect(await list()).toMatchObject({ download: null, missing: "none" });
    await confirm((keyOf) => ({
      importKeys: [keyOf("imported")],
      mergeKeys: [keyOf("merged")],
      keepKeys: [keyOf("kept")],
      replaceKeys: [keyOf("replaced")],
      excludeKeys: [keyOf("excepted")],
    }));
  });

  it("names what happened to each row, and still does after the next sync", async () => {
    expect(await outcomes()).toEqual(DECIDED);
    const { download } = await list();
    expect(download).toMatchObject({ pending: 1, dateTo: daysAgo(0) });
    await sync();
    expect(await outcomes()).toEqual(DECIDED);
  });

  it("changes nothing in the database and asks nothing of the bank, also while a sync runs", async () => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    const reading = new Promise<void>((started) => {
      jest.spyOn(provider, "fetchTransactions").mockImplementation(async () => {
        started();
        await held;
        return ROWS;
      });
    });
    const running = sync();
    await reading;
    try {
      const before = await snapshot();
      const reads = bankReads();
      expect(await outcomes()).toEqual(DECIDED);
      expect(bankReads()).toBe(reads);
      expect(await snapshot()).toEqual(before);
    } finally {
      release();
      await running;
    }
  });

  it("says that a transaction was deleted since, and never guesses an outcome nobody recorded", async () => {
    await db.query(`DELETE FROM transactions WHERE amount = -10`);
    await db.query(
      `UPDATE bank_sync_imported_transactions SET outcome = NULL
        WHERE external_key LIKE 'ref:merged|%'`,
    );
    expect(await outcomes()).toEqual({
      ...DECIDED,
      imported: "imported, deleted",
      merged: "in_monize",
    });
  });

  it("is replaced by what a preview downloads, and a new row in it is not imported yet", async () => {
    bankReturns([row("later", "5.00", daysAgo(0))]);
    const view = await preview();
    expect(await outcomes()).toEqual({ later: "not_imported" });
    // Any sync imports it, so a review of this account does not list it; the
    // skipped row the bank stopped listing is what confirming forgets.
    expect(view.rows.map((r) => r.needsDecision)).toEqual([false]);
    expect(view.waitingAbsent).toEqual({ notListed: 1, later: 0 });
    await sync();
    expect(await outcomes()).toEqual({ later: "imported" });
  });

  it("marks only the undecided rows for a review", async () => {
    const view = await preview();
    expect(
      view.rows.filter((r) => r.needsDecision).map((r) => r.payeeText),
    ).toEqual(["Shop skipped"]);
  });

  it("makes an exception taken back wait, so the next sync does not import it unasked", async () => {
    const { download } = await list();
    const [key] = download!.rows.flatMap((r) => r.exceptionKey ?? []);
    await expect(
      asAlice(() => downloads.removeExceptions(aliceId, bankAccountId, [key])),
    ).resolves.toEqual({ removed: 1, waiting: 1 });
    expect(await outcomes()).toEqual({ ...DECIDED, excepted: "waiting" });
    const [bank] = (await asAlice(() => connections.list(aliceId)))[0].accounts;
    expect(bank).toMatchObject({ needsReview: true, waitingRowCount: 2 });

    await sync();
    expect(await outcomes()).toEqual({ ...DECIDED, excepted: "waiting" });
    expect(
      await query(`SELECT 1 FROM transactions WHERE amount = -50`),
    ).toEqual([]);

    await confirm((keyOf) => ({
      importKeys: [keyOf("excepted"), keyOf("skipped")],
    }));
    expect(await outcomes()).toEqual({
      ...DECIDED,
      excepted: "imported",
      skipped: "imported",
    });
  });

  it("refuses to take back an exception a newer, shorter download no longer lists, changing nothing", async () => {
    const [key] = (await list()).download!.rows.flatMap(
      (r) => r.exceptionKey ?? [],
    );
    bankReturns([row("later", "5.00", daysAgo(0))]);
    await sync();
    const before = await snapshot();
    await expect(
      asAlice(() => downloads.removeExceptions(aliceId, bankAccountId, [key])),
    ).rejects.toMatchObject({ status: 409 });
    expect(await snapshot()).toEqual(before);
  });

  it("is replaced by the same download only for days the list lacks", async () => {
    const [link] = await query<{ user_id: string; account_id: string }>(
      `SELECT user_id, account_id FROM bank_sync_accounts`,
    );
    const { fetchedAt } = (await list()).download!;
    const record = (at: string, dateFrom: string, dateTo: string) =>
      asAlice(() =>
        downloads.record({
          link: {
            id: bankAccountId,
            userId: link.user_id,
            accountId: link.account_id,
          },
          explained: explainBankImport([], {
            accountCurrencyCode: "PLN",
            syncFromDate: daysAgo(40),
            today: daysAgo(0),
          }),
          pending: 0,
          window: { dateFrom, dateTo },
          fetchedAt: at,
        }),
      );
    const rows = async () => (await list()).download!.rows.length;
    const older = new Date(Date.parse(fetchedAt) - 1000).toISOString();

    await record(older, daysAgo(40), daysAgo(0));
    await record(fetchedAt, daysAgo(7), daysAgo(0));
    expect(await rows()).toBe(7);
    await record(fetchedAt, daysAgo(40), daysAgo(0));
    expect(await rows()).toBe(0);
  });

  /**
   * SimpleFIN discovery holds the users row FOR UPDATE and then updates each bank
   * account. A write that locked the bank account first, and reached the users
   * row only through its INSERT's foreign key, closed a cycle with it: 40P01 on
   * either side.
   */
  it.each([
    [
      "stores a first list",
      async () => {
        await db.query(`DELETE FROM bank_sync_last_downloads`);
        return async () => {
          await downloads.record({
            link: { id: bankAccountId, userId: aliceId, accountId },
            explained: explainBankImport([], {
              accountCurrencyCode: "PLN",
              syncFromDate: daysAgo(30),
              today: daysAgo(0),
            }),
            pending: 0,
            window: { dateFrom: daysAgo(7), dateTo: daysAgo(0) },
            fetchedAt: new Date().toISOString(),
          });
          // A failure to store is logged, never thrown.
          return storedLists();
        };
      },
      1,
    ],
    [
      "makes an exception taken back wait",
      async () => {
        const keys = (await list()).download!.rows.flatMap(
          (r) => r.exceptionKey ?? [],
        );
        return () => downloads.removeExceptions(aliceId, bankAccountId, keys);
      },
      { removed: 1, waiting: 1 },
    ],
  ])(
    "%s without deadlocking with a SimpleFIN discovery",
    async (_label, prepare, expected) => {
      const write = await prepare();
      const discovery = new Client({
        host: process.env.DATABASE_HOST,
        port: Number(process.env.DATABASE_PORT),
        user: process.env.DATABASE_USER,
        password: process.env.DATABASE_PASSWORD,
        database: process.env.DATABASE_NAME,
      });
      await discovery.connect();
      try {
        await discovery.query("BEGIN");
        await discovery.query("SELECT id FROM users WHERE id = $1 FOR UPDATE", [
          aliceId,
        ]);
        const writing = asAlice<unknown>(write);
        writing.catch(() => undefined);
        await waitForLockWaiters(db, 1);
        await discovery.query(
          "UPDATE bank_sync_accounts SET display_name = 'Found' WHERE id = $1",
          [bankAccountId],
        );
        await discovery.query("COMMIT");
        await expect(writing).resolves.toEqual(expected);
      } finally {
        await discovery.query("ROLLBACK").catch(() => undefined);
        await discovery.end();
      }
    },
  );

  it("is the owner's alone", async () => {
    await expect(
      withUserContext(bobId, () => downloads.view(bobId, bankAccountId)),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      withUserContext(bobId, () => downloads.view(aliceId, bankAccountId)),
    ).rejects.toMatchObject({ status: 404 });
  });

  it("is deleted with an unlink, with a link to another account and with a disconnect", async () => {
    expect(await storedLists()).toBe(1);
    await link(null);
    expect(await storedLists()).toBe(0);

    await link(accountId);
    await preview();
    expect(await storedLists()).toBe(1);
    const other = await createTestAccount(db, aliceId, {
      name: "Savings",
      currencyCode: "PLN",
      openingBalance: 0,
      currentBalance: 0,
    });
    await link(other.id);
    expect(await storedLists()).toBe(0);
    await preview();
    expect(await storedLists()).toBe(1);
    await db.query(`DELETE FROM bank_sync_connections WHERE id = $1`, [
      connectionId,
    ]);
    expect(await storedLists()).toBe(0);
  });
});
