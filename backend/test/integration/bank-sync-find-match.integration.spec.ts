import { generateKeyPairSync } from "node:crypto";
import { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";

import { BankSyncCredentialsService } from "@/bank-sync/bank-sync-credentials.service";
import {
  checkHandPicks,
  transactionVersion,
  type HandPickAction,
} from "@/bank-sync/bank-sync-hand-picks";
import {
  BankSyncRegisterEntriesService,
  type RegisterEntriesQuery,
} from "@/bank-sync/bank-sync-register-entries.service";
import {
  BankSyncSelectionRefusedException,
  type BankSyncSelection,
} from "@/bank-sync/bank-sync-selection";
import { BankSyncPlanChangedException } from "@/bank-sync/bank-sync-writer.service";
import { BankSyncModule } from "@/bank-sync/bank-sync.module";
import { BankSyncService } from "@/bank-sync/bank-sync.service";
import type { BankTransaction } from "@/bank-sync/providers/bank-sync-provider.interface";
import { EnableBankingProvider } from "@/bank-sync/providers/enable-banking/enable-banking.client";
import { addDaysYMD, todayYMD } from "@/common/date-utils";
import { withUserContext } from "@/common/db/with-context";
import type { TransactionStatus } from "@/transactions/entities/transaction.entity";

import {
  cleanTables,
  createEnforcedIntegrationModule,
  createTestUserDirect,
  EnforcedIntegrationHarness,
} from "../helpers/integration-setup";
import { createTestAccount } from "../helpers/test-factories";

/**
 * "Find a match" (docs/specs/import-duplicate-review.md section 4a, issue #3496)
 * against a real PostgreSQL enforcing RLS with the provider stubbed: what the
 * list holds, what a pair picked by hand writes, and that each refusal wrote
 * nothing (INV-IMPORT-004).
 */
describe("Matching a bank row to the register by hand (integration)", () => {
  jest.setTimeout(180000);

  let harness: EnforcedIntegrationHarness;
  let module: TestingModule;
  let db: DataSource;
  let bankSync: BankSyncService;
  let register: BankSyncRegisterEntriesService;
  let provider: EnableBankingProvider;

  let aliceId: string;
  let bobId: string;
  let accountId: string;
  let otherAccountId: string;
  let bobAccountId: string;
  let bankAccountId: string;

  const PEM = generateKeyPairSync("rsa", { modulusLength: 2048 })
    .privateKey.export({ type: "pkcs8", format: "pem" })
    .toString();
  const daysAgo = (days: number) => addDaysYMD(todayYMD(), -days);
  /** The bank row most cases match: 23.00 paid twenty days ago. */
  const DAY = daysAgo(20);
  const around = (days: number) => addDaysYMD(DAY, days);

  const bankRow = (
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

  /** A transaction typed by hand; its id. */
  const entry = async (
    payee: string,
    amount: number,
    date: string,
    over: Record<string, unknown> = {},
  ): Promise<string> => {
    const values: Record<string, unknown> = {
      user_id: aliceId,
      account_id: accountId,
      transaction_date: date,
      amount,
      currency_code: "PLN",
      payee_name: payee,
      status: "UNRECONCILED",
      ...over,
    };
    const columns = Object.keys(values);
    const [{ id }] = await query<{ id: string }>(
      `INSERT INTO transactions (${columns.join(", ")})
       VALUES (${columns.map((_, i) => `$${i + 1}`).join(", ")})
       RETURNING id`,
      Object.values(values),
    );
    return id;
  };
  const cashLegOfTrade = (transactionId: string) =>
    query(
      `INSERT INTO investment_transactions
         (user_id, account_id, transaction_id, action, transaction_date, total_amount)
       VALUES ($1, $2, $3, 'INTEREST', $4, 23)`,
      [aliceId, accountId, transactionId, DAY],
    );
  const matched = (transactionId: string, key: string) =>
    query(
      `INSERT INTO bank_sync_imported_transactions
         (user_id, account_id, external_key, transaction_id, booking_date)
       VALUES ($1, $2, $3, $4, $5)`,
      [aliceId, accountId, key, transactionId, DAY],
    );

  /**
   * Gives the transaction a posting, as a booking from Shared expenses does.
   * One statement batch, so the restore scope the trigger honours ends with it.
   */
  const bookInSharedExpenses = (transactionId: string) =>
    db.query(`
      SET LOCAL app.preserve_timestamps = 'on';
      WITH g AS (INSERT INTO shared_groups (owner_user_id, name, currency_code)
                 VALUES ('${aliceId}', 'Trip', 'PLN') RETURNING id),
           me AS (INSERT INTO shared_participants (group_id, name)
                  SELECT id, 'Me' FROM g RETURNING id, group_id),
           friend AS (INSERT INTO shared_participants (group_id, name)
                      SELECT id, 'Friend' FROM g RETURNING id),
           e AS (INSERT INTO shared_entries
                   (group_id, type, title, entry_date, original_amount,
                    original_currency_code, group_amount, fx_rate, rounding_seed,
                    from_participant_id, to_participant_id)
                 SELECT me.group_id, 'REPAYMENT', 'Settle up', '${DAY}',
                        23, 'PLN', 23, 1, 'seed', me.id, friend.id
                   FROM me, friend RETURNING id),
           i AS (INSERT INTO shared_integrations
                   (user_id, group_id, participant_id, account_id)
                 SELECT '${aliceId}', me.group_id, me.id, '${accountId}'
                   FROM me RETURNING id),
           p AS (INSERT INTO shared_postings
                   (user_id, group_id, entry_id, integration_id,
                    accepted_revision, input_fingerprint, accepted_snapshot)
                 SELECT '${aliceId}', g.id, e.id, i.id, 1, 'fp', '{}'
                   FROM g, e, i RETURNING id)
      UPDATE transactions SET shared_expense_posting_id = (SELECT id FROM p)
       WHERE id = '${transactionId}';
    `);

  const list = (over: Partial<RegisterEntriesQuery> = {}) =>
    asAlice(() =>
      register.list(aliceId, bankAccountId, {
        date: DAY,
        amount: -23,
        ...over,
      }),
    );
  const payees = async (over: Partial<RegisterEntriesQuery> = {}) =>
    (await list(over)).items.map(({ payeeName }) => payeeName);
  const preview = () =>
    asAlice(() => bankSync.previewAccount(aliceId, bankAccountId, null));
  const sync = () =>
    asAlice(() => bankSync.syncAccount(aliceId, bankAccountId, null));
  const keyOf = (
    view: Awaited<ReturnType<typeof preview>>,
    reference: string,
  ) =>
    view.rows.find((r) => r.externalKey?.startsWith(`ref:${reference}|`))!
      .externalKey!;
  /** The pick as the dialog sends it: the entry as the list shows it now. */
  const pick = async (
    key: string,
    transactionId: string,
    action: HandPickAction,
    over: Partial<RegisterEntriesQuery> = {},
    bankDate = DAY,
  ) => {
    const shown = (await list(over)).items.find(
      ({ id }) => id === transactionId,
    )!;
    return {
      key,
      bankDate,
      transactionId,
      version: shown.version,
      action,
    };
  };
  const confirm = (
    planFingerprint: string,
    selection: Partial<BankSyncSelection>,
  ) =>
    asAlice(() =>
      bankSync.syncAccount(aliceId, bankAccountId, null, planFingerprint, {
        importKeys: [],
        excludeKeys: [],
        mergeKeys: [],
        keepKeys: [],
        replaceKeys: [],
        ...selection,
      }),
    );
  const transaction = async (id: string) =>
    (
      await query<{ date: string; amount: string; status: string }>(
        `SELECT TO_CHAR(transaction_date, 'YYYY-MM-DD') AS date,
                amount::numeric(12,2)::text AS amount, status
           FROM transactions WHERE id = $1`,
        [id],
      )
    )[0];
  const ledgerOf = async (key: string) =>
    (
      await query(
        `SELECT transaction_id, outcome FROM bank_sync_imported_transactions
          WHERE account_id = $1 AND external_key = $2`,
        [accountId, key],
      )
    )[0];
  const balance = async () =>
    Number(
      (
        await query<{ current_balance: string }>(
          `SELECT current_balance FROM accounts WHERE id = $1`,
          [accountId],
        )
      )[0].current_balance,
    );
  const recomputeBalance = () =>
    query(
      `UPDATE accounts a SET current_balance = a.opening_balance +
         COALESCE((SELECT SUM(t.amount) FROM transactions t
                    WHERE t.account_id = a.id
                      AND (t.status IS NULL OR t.status <> 'VOID')
                      AND t.parent_transaction_id IS NULL
                      AND t.transaction_date <= $2::date), 0)
        WHERE a.id = $1`,
      [accountId, todayYMD()],
    );
  /** Every row a refused confirmation could have written. */
  const snapshot = async () => {
    const contents: Record<string, unknown> = {};
    for (const table of [
      "transactions",
      "accounts",
      "payees",
      "bank_sync_imported_transactions",
      "bank_sync_waiting_rows",
      "bank_sync_accounts",
    ]) {
      contents[table] = await query(
        `SELECT t::text AS row FROM ${table} t ORDER BY 1`,
      );
    }
    return contents;
  };

  beforeAll(async () => {
    process.env.ENCRYPTION_KEY = "integration-test-encryption-key-0123456789";
    harness = await createEnforcedIntegrationModule([BankSyncModule]);
    module = harness.module;
    db = harness.owner;
    bankSync = module.get(BankSyncService);
    register = module.get(BankSyncRegisterEntriesService);
    provider = module.get(EnableBankingProvider);
  });

  afterAll(async () => {
    await harness.close();
    delete process.env.ENCRYPTION_KEY;
  });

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
      "investment_transactions",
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
    const open = (userId: string, name: string) =>
      createTestAccount(db, userId, {
        name,
        currencyCode: "PLN",
        openingBalance: 1000,
        currentBalance: 1000,
      });
    accountId = (await open(aliceId, "Checking")).id;
    otherAccountId = (await open(aliceId, "Savings")).id;
    bobAccountId = (await open(bobId, "Checking")).id;
    const [{ id: connectionId }] = await query<{ id: string }>(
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
    await asAlice(() =>
      bankSync.linkAccount(aliceId, bankAccountId, {
        accountId,
        syncFromDate: daysAgo(60),
      }),
    );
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
  });

  describe("the list", () => {
    it("holds 14 days either side and no more, the closest amount first and then the closest date", async () => {
      await entry("edge before", -60, around(-14));
      await entry("too early", -23, around(-15));
      await entry("edge after", -50, around(14));
      await entry("too late", -23, around(15));
      await entry("same amount, far", -23, around(9));
      await entry("same amount, near", -23, around(-2));
      await entry("a tip off", -20, DAY);
      await entry("money in", 23, DAY);

      const view = await list();
      expect(view.window).toEqual({
        dateFrom: around(-14),
        dateTo: around(14),
      });
      expect(view.items.map(({ payeeName }) => payeeName)).toEqual([
        "same amount, near",
        "same amount, far",
        "a tip off",
        "edge after",
        "edge before",
        "money in",
      ]);
      expect(view.nextOffset).toBeNull();
    });

    it("leaves out what is matched, picked for another row, or cannot be matched", async () => {
      const parent = await entry("split parent", -23, DAY, { is_split: true });
      await entry("split child", -23, DAY, { parent_transaction_id: parent });
      await entry("void", -23, DAY, { status: "VOID" });
      await cashLegOfTrade(await entry("cash leg", -23, DAY));
      await matched(await entry("matched", -23, DAY), "ref:old");
      const picked = await entry("picked already", -23, DAY);
      await entry("other account", -23, DAY, { account_id: otherAccountId });
      await entry("somebody else's", -23, DAY, {
        user_id: bobId,
        account_id: bobAccountId,
      });
      await entry("reconciled", -23, DAY, { status: "RECONCILED" });

      const { items } = await list({ excludeTransactionIds: [picked] });
      expect(items.map(({ payeeName }) => payeeName).sort()).toEqual([
        "reconciled",
        "split parent",
      ]);
      expect(
        items.find(({ payeeName }) => payeeName === "reconciled")!.actions,
      ).toEqual(["keep"]);
    });

    it("searches every date, and still leaves out what cannot be matched", async () => {
      await entry("Corner shop", -99, daysAgo(400));
      await entry("Corner shop, void", -23, DAY, { status: "VOID" });
      await entry("Bakery", -23, DAY);

      expect(await payees()).toEqual(["Bakery"]);
      expect(await payees({ search: "corner" })).toEqual(["Corner shop"]);
      expect((await list({ search: "corner" })).window).toBeNull();
    });

    it("pages on the server, each entry once", async () => {
      for (let i = 0; i < 25; i += 1) await entry(`entry ${i}`, -23, DAY);
      const first = await list();
      expect(first.items).toHaveLength(20);
      expect(first.nextOffset).toBe(20);
      const second = await list({ offset: first.nextOffset! });
      expect(second.nextOffset).toBeNull();
      expect(
        new Set([...first.items, ...second.items].map(({ id }) => id)).size,
      ).toBe(25);
    });

    it("answers only for the user's own bank account, and changes nothing", async () => {
      await entry("Bakery", -23, DAY);
      const before = await snapshot();
      await list({ search: "bakery" });
      expect(await snapshot()).toEqual(before);
      await expect(
        withUserContext(bobId, () =>
          register.list(bobId, bankAccountId, { date: DAY, amount: -23 }),
        ),
      ).rejects.toMatchObject({ status: 404 });
    });
  });

  describe("the confirmation", () => {
    beforeEach(() => {
      bankReturns([bankRow("r1", "23.00", DAY)]);
    });

    it("merges into an entry of another amount two weeks away: its amount stays, its date moves, and the bank row never comes back", async () => {
      const id = await entry("Corner shop", -20, around(-13));
      await recomputeBalance();
      const view = await preview();
      const key = keyOf(view, "r1");
      const shown = (await list()).items[0];
      expect(shown).toMatchObject({
        mergeMovesDate: true,
        mergeBalanceEffect: "0.0000",
      });

      await expect(
        confirm(view.planFingerprint, {
          handPicks: [await pick(key, id, "merge")],
        }),
      ).resolves.toMatchObject({ imported: 0, merged: 1, heldDuplicates: 0 });

      expect(await transaction(id)).toEqual({
        date: DAY,
        amount: "-20.00",
        status: "CLEARED",
      });
      expect(await ledgerOf(key)).toEqual({
        transaction_id: id,
        outcome: "merged",
      });
      expect(await balance()).toBe(980);

      await expect(sync()).resolves.toMatchObject({ imported: 0 });
      expect(await query(`SELECT 1 FROM transactions`)).toHaveLength(1);
    });

    it("counts an entry made ahead at its own amount once a merge brings it to the bank's date", async () => {
      bankReturns([bankRow("r1", "23.00", daysAgo(1))]);
      const id = await entry("Corner shop", -20, addDaysYMD(todayYMD(), 5));
      await recomputeBalance();
      expect(await balance()).toBe(1000);
      const view = await preview();
      const near = { date: daysAgo(1) };
      const shown = (await list(near)).items[0];
      expect(shown.mergeBalanceEffect).toBe("-20.0000");
      await confirm(view.planFingerprint, {
        handPicks: [
          await pick(keyOf(view, "r1"), id, "merge", near, near.date),
        ],
      });
      // The balance the review shows: the account's, plus the effect the list gave.
      expect(await balance()).toBe(
        Number(view.monizeBalance) + Number(shown.mergeBalanceEffect),
      );
    });

    it("keeps mine: nothing on the entry changes, and the bank row never comes back", async () => {
      const id = await entry("Corner shop", -20, around(-13), {
        status: "RECONCILED",
      });
      const view = await preview();
      const key = keyOf(view, "r1");
      await expect(
        confirm(view.planFingerprint, {
          handPicks: [await pick(key, id, "keep")],
        }),
      ).resolves.toMatchObject({ imported: 0, kept: 1 });
      expect(await transaction(id)).toEqual({
        date: around(-13),
        amount: "-20.00",
        status: "RECONCILED",
      });
      expect(await ledgerOf(key)).toEqual({
        transaction_id: id,
        outcome: "kept",
      });
      await expect(sync()).resolves.toMatchObject({ imported: 0 });
      expect(await query(`SELECT 1 FROM transactions`)).toHaveLength(1);
    });

    it("does not move the date of a split", async () => {
      const id = await entry("Corner shop", -20, around(-3), {
        is_split: true,
      });
      const view = await preview();
      expect((await list()).items[0].mergeMovesDate).toBe(false);
      await confirm(view.planFingerprint, {
        handPicks: [await pick(keyOf(view, "r1"), id, "merge")],
      });
      expect(await transaction(id)).toMatchObject({
        date: around(-3),
        status: "CLEARED",
      });
    });

    it("leaves the row an entry was taken from waiting, and no later sync imports it", async () => {
      bankReturns([
        bankRow("r1", "23.00", DAY),
        bankRow("r2", "21.50", around(1)),
      ]);
      const id = await entry("Corner shop", -23, DAY);
      const view = await preview();
      expect(
        view.rows.find((r) => r.externalKey === keyOf(view, "r1")),
      ).toMatchObject({
        outcome: "possible_duplicate",
        existingTransaction: { id },
      });

      await expect(
        confirm(view.planFingerprint, {
          handPicks: [await pick(keyOf(view, "r2"), id, "keep", {}, around(1))],
        }),
      ).resolves.toMatchObject({ imported: 0, kept: 1, heldDuplicates: 0 });

      expect(
        await query(
          `SELECT waiting_row_count, held_duplicate_count
             FROM bank_sync_accounts WHERE id = $1`,
          [bankAccountId],
        ),
      ).toEqual([{ waiting_row_count: 1, held_duplicate_count: 0 }]);
      await expect(sync()).resolves.toMatchObject({ imported: 0 });
      expect(await query(`SELECT 1 FROM transactions`)).toHaveLength(1);
      // It can still be decided, now as a row that looks like nothing.
      const again = await preview();
      expect(
        again.rows.find((r) => r.externalKey === keyOf(view, "r1")),
      ).toMatchObject({ outcome: "new", needsDecision: true });
    });
  });

  describe("refusals write nothing", () => {
    let id: string;
    let view: Awaited<ReturnType<typeof preview>>;
    let key: string;

    beforeEach(async () => {
      bankReturns([
        bankRow("r1", "23.00", DAY),
        bankRow("r2", "80.00", daysAgo(3)),
      ]);
      id = await entry("Corner shop", -20, around(-5));
      view = await preview();
      key = keyOf(view, "r1");
    });

    /** A confirmation that also imports another row, so a partial write would show. */
    const refused = async (selection: Partial<BankSyncSelection>) => {
      const before = await snapshot();
      const error: unknown = await confirm(view.planFingerprint, {
        importKeys: [keyOf(view, "r2")],
        ...selection,
      }).catch((thrown: unknown) => thrown);
      expect(error).toBeInstanceOf(BankSyncSelectionRefusedException);
      expect(await snapshot()).toEqual(before);
      return error as BankSyncSelectionRefusedException;
    };

    /**
     * The version of a transaction as it is stored now, whoever owns it and
     * whatever it has become: sent with a pick, it leaves the check a test is
     * about as the only one that can refuse.
     */
    const versionNow = async (transactionId: string) => {
      const [row] = await query<{
        date: string;
        amount: string;
        reference_number: string | null;
        status: TransactionStatus;
        is_transfer: boolean;
        is_split: boolean;
        updated_at_epoch: string;
      }>(
        `SELECT TO_CHAR(transaction_date, 'YYYY-MM-DD') AS date,
                amount::text AS amount, reference_number, status,
                is_transfer, is_split,
                EXTRACT(EPOCH FROM updated_at)::text AS updated_at_epoch
           FROM transactions WHERE id = $1`,
        [transactionId],
      );
      return transactionVersion({
        transaction: {
          id: transactionId,
          transactionDate: row.date,
          amount: Number(row.amount),
          payeeName: null,
          categoryName: null,
          description: null,
          referenceNumber: row.reference_number,
          status: row.status,
          isTransfer: row.is_transfer,
          isSplit: row.is_split,
          transferAccountName: null,
          transferAccountId: null,
          externalId: null,
        },
        updatedAtEpoch: row.updated_at_epoch,
        sharedManaged: false,
      });
    };

    it.each<[string, () => Promise<unknown>]>([
      [
        "edited",
        () =>
          query(
            `UPDATE transactions SET description = 'typed since', updated_at = now() WHERE id = $1`,
            [id],
          ),
      ],
      ["deleted", () => query(`DELETE FROM transactions WHERE id = $1`, [id])],
    ])("an entry %s since it was shown", async (_what, change) => {
      const picked = await pick(key, id, "merge");
      await change();
      const error = await refused({ handPicks: [picked] });
      expect(error.getResponse()).toMatchObject({
        errorCode: "BANK_SYNC_HAND_PICK_CHANGED",
        errors: [{ key }],
      });
    });

    // Every UPDATE moves updated_at (a trigger), and with it the version, so
    // each of these is sent the version the entry has after the change.
    it.each<[string, () => Promise<unknown>]>([
      [
        "VOID",
        () =>
          query(`UPDATE transactions SET status = 'VOID' WHERE id = $1`, [id]),
      ],
      [
        "in another account",
        () =>
          query(`UPDATE transactions SET account_id = $2 WHERE id = $1`, [
            id,
            otherAccountId,
          ]),
      ],
      [
        "a split child",
        async () =>
          query(
            `UPDATE transactions SET parent_transaction_id = $2 WHERE id = $1`,
            [id, await entry("parent", -60, DAY, { is_split: true })],
          ),
      ],
      ["the cash leg of a trade", () => cashLegOfTrade(id)],
      ["matched to a bank row", () => matched(id, "ref:other")],
    ])("an entry that is %s, whatever its version", async (_what, change) => {
      const picked = await pick(key, id, "merge");
      await change();
      const error = await refused({
        handPicks: [{ ...picked, version: await versionNow(id) }],
      });
      expect(error.getResponse()).toMatchObject({
        errorCode: "BANK_SYNC_HAND_PICK_CHANGED",
        errors: [{ key }],
      });
    });

    it("another user's entry", async () => {
      const picked = await pick(key, id, "merge");
      const theirs = await entry("Corner shop", -20, around(-5), {
        user_id: bobId,
        account_id: bobAccountId,
      });
      // Worked out here as the server does, so the version is not what refuses.
      expect(await versionNow(id)).toBe(picked.version);
      const pickOfTheirs = {
        ...picked,
        transactionId: theirs,
        version: await versionNow(theirs),
      };
      const changed = {
        errorCode: "BANK_SYNC_HAND_PICK_CHANGED",
        errors: [{ key }],
      };
      const error = await refused({ handPicks: [pickOfTheirs] });
      expect(error.getResponse()).toMatchObject(changed);
      // Row-level security hides the row above. The owner's connection is exempt
      // from it, and there the owner named in the query is what refuses.
      await expect(
        checkHandPicks(db.manager, aliceId, bobAccountId, [pickOfTheirs]),
      ).rejects.toMatchObject({ response: changed });
      await expect(
        checkHandPicks(db.manager, bobId, bobAccountId, [pickOfTheirs]),
      ).resolves.toHaveProperty("size", 1);
    });

    it("a merge into a reconciled entry", async () => {
      await query(
        `UPDATE transactions SET status = 'RECONCILED' WHERE id = $1`,
        [id],
      );
      await refused({ handPicks: [await pick(key, id, "merge")] });
    });

    it("a merge into an entry booked in Shared expenses, which can be kept", async () => {
      await bookInSharedExpenses(id);
      await refused({ handPicks: [await pick(key, id, "merge")] });
      await confirm(view.planFingerprint, {
        handPicks: [await pick(key, id, "keep")],
      });
    });

    it("a row the bank dates another day than was shown, as a changed plan", async () => {
      const picked = await pick(key, id, "merge", {}, around(-1));
      const before = await snapshot();
      await expect(
        confirm(view.planFingerprint, { handPicks: [picked] }),
      ).rejects.toBeInstanceOf(BankSyncPlanChangedException);
      expect(await snapshot()).toEqual(before);
    });

    it("an entry used for two bank rows", async () => {
      const picked = await pick(key, id, "merge");
      const before = await snapshot();
      await expect(
        confirm(view.planFingerprint, {
          handPicks: [picked, { ...picked, key: keyOf(view, "r2") }],
        }),
      ).rejects.toMatchObject({ status: 400 });
      expect(await snapshot()).toEqual(before);
    });

    it("an entry picked for one row and merged into another by its own pair", async () => {
      const both = await entry("Gym", -80, daysAgo(3));
      view = await preview();
      const picked = await pick(key, both, "keep", {
        date: daysAgo(3),
        amount: -80,
      });
      await refused({
        importKeys: [],
        mergeKeys: [keyOf(view, "r2")],
        handPicks: [picked],
      });
    });
  });
});
