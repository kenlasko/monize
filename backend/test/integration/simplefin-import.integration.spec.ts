import {
  requestContextStorage,
  getRequestTimezone,
} from "@/common/request-context";
import { BankSyncConnectionsService } from "@/bank-sync/bank-sync-connections.service";
import { NetWorthService } from "@/net-worth/net-worth.service";
import { BankSyncModule } from "@/bank-sync/bank-sync.module";
import { BankSyncService } from "@/bank-sync/bank-sync.service";
import type { BankSyncPreviewView } from "@/bank-sync/bank-sync.types";
import { BankSyncCronService } from "@/bank-sync/bank-sync-cron.service";
import { SimplefinDiscoveryService } from "@/bank-sync/simplefin-discovery.service";
import { SimplefinCredentialsService } from "@/bank-sync/simplefin-credentials.service";
import { SimplefinClient } from "@/bank-sync/providers/simplefin/simplefin.client";
import { SimplefinTransportError } from "@/bank-sync/providers/simplefin/simplefin.transport";
import { AccountType } from "@/accounts/entities/account.entity";
import { withUserContext } from "@/common/db/with-context";
import { addDaysYMD, todayYMD } from "@/common/date-utils";
import { simplefinAccessUrl } from "@/bank-sync/bank-sync-testing";
import { createTestAccount } from "../helpers/test-factories";
import {
  cleanTables,
  createEnforcedIntegrationModule,
  createTestUserDirect,
  type EnforcedIntegrationHarness,
} from "../helpers/integration-setup";

describe("SimpleFIN through the real preview, planner, writer and scheduler", () => {
  jest.setTimeout(180000);
  let harness: EnforcedIntegrationHarness;
  let sync: BankSyncService;
  let discovery: SimplefinDiscoveryService;
  let storage: SimplefinCredentialsService;
  let client: SimplefinClient;
  let userId: string;
  let localId: string;
  let bankId: string;
  let connectionId: string;
  let oldKey: string | undefined;
  const today = todayYMD();
  const date = addDaysYMD(today, -1);
  const scope = <T>(run: () => Promise<T>) => withUserContext(userId, run);
  const accessWith = (secret: string) =>
    simplefinAccessUrl(
      "https://bridge.simplefin.org/simplefin/test",
      "writer-user",
      secret,
    );
  const access = accessWith("writer-opaque");
  const rotatedAccess = accessWith("rotated");
  const payload = () => ({
    connections: [{ conn_id: "bank", org_id: "org", name: "US Bank" }],
    accounts: ["checking", "card"].map((id) => ({
      id,
      conn_id: "bank",
      name: id,
      currency: "USD",
      balance: id === "card" ? "-60.0000" : "1200.5000",
      "balance-date": Date.parse(today + "T12:00:00Z") / 1000,
      transactions: [
        {
          id: "shared-id",
          posted: Date.parse(date + "T12:00:00Z") / 1000,
          amount: id === "card" ? "-60.0000" : "12.3456",
          description: id + " posted",
        },
        {
          id: "pending-id",
          pending: true,
          posted: 0,
          amount: "-5.00",
          description: "Pending",
        },
      ],
    })),
    errlist: [] as Array<Record<string, unknown>>,
  });
  const confirm = async (id = bankId) => {
    const preview = await scope(() => sync.previewAccount(userId, id, null));
    return scope(() =>
      sync.syncAccount(userId, id, null, preview.planFingerprint),
    );
  };
  // The preview's download is kept for its confirmation (issue #3134); a test
  // of what happens when the data changes before the confirmation forgets it,
  // as a "Download again" or 24 hours would.
  const forgetStoredReads = () =>
    harness.owner.query("DELETE FROM bank_sync_simplefin_reads");
  const count = async (table: string) =>
    Number(
      (await harness.owner.query("SELECT COUNT(*)::int AS n FROM " + table))[0]
        .n,
    );
  beforeAll(async () => {
    oldKey = process.env.ENCRYPTION_KEY;
    process.env.ENCRYPTION_KEY = "simplefin-writer-integration-key-0123456789";
    harness = await createEnforcedIntegrationModule([BankSyncModule]);
    sync = harness.module.get(BankSyncService);
    discovery = harness.module.get(SimplefinDiscoveryService);
    storage = harness.module.get(SimplefinCredentialsService);
    client = harness.module.get(SimplefinClient);
  });
  afterAll(async () => {
    if (harness) await harness.close();
    if (oldKey === undefined) delete process.env.ENCRYPTION_KEY;
    else process.env.ENCRYPTION_KEY = oldKey;
  });
  beforeEach(async () => {
    jest.restoreAllMocks();
    jest
      .spyOn(
        harness.module.get(NetWorthService, { strict: false }),
        "triggerDebouncedRecalc",
      )
      .mockImplementation(() => {});
    await cleanTables(harness.owner, [
      "bank_sync_imported_transactions",
      "bank_sync_accounts",
      "bank_sync_connections",
      "bank_sync_provider_requests",
      "bank_sync_simplefin_reads",
      "bank_sync_credentials",
      "job_claims",
      "transaction_rule_applications",
      "transaction_rules",
      "transaction_tags",
      "tags",
      "action_history",
      "transaction_splits",
      "transactions",
      "monthly_account_balances",
      "accounts",
      "categories",
      "payees",
      "users",
    ]);
    await harness.owner.query(
      "INSERT INTO currencies(code,name,symbol,decimal_places) VALUES('USD','US Dollar','$',2),('EUR','Euro','E',2) ON CONFLICT DO NOTHING",
    );
    userId = (
      await createTestUserDirect(harness.owner, {
        email: "sf-writer@example.com",
      })
    ).id;
    localId = (
      await createTestAccount(harness.owner, userId, {
        currencyCode: "USD",
        openingBalance: 100,
        currentBalance: 100,
      })
    ).id;
    jest.spyOn(client, "accounts").mockImplementation(async () => payload());
    await scope(() => storage.storeClaimedAccessUrl(userId, access));
    const found = await scope(() => discovery.discover(userId));
    connectionId = found.connections[0].id;
    bankId = found.connections[0].accounts.find(
      (a) => a.name === "checking",
    )!.id;
    await scope(() =>
      sync.linkAccount(userId, bankId, {
        accountId: localId,
        syncFromDate: addDaysYMD(today, -30),
      }),
    );
  });

  it("previews before writing, imports the confirmed plan, then imports zero duplicates", async () => {
    const preview = await scope(() =>
      sync.previewAccount(userId, bankId, null),
    );
    expect(preview.summary).toMatchObject({ new: 1, pending: 1 });
    expect(await count("transactions")).toBe(0);
    expect(preview.rows.find((r) => r.outcome === "new")?.externalKey).toMatch(
      /^simplefin:v1:[a-f0-9]{64}$/,
    );
    expect(
      await scope(() =>
        sync.syncAccount(userId, bankId, null, preview.planFingerprint),
      ),
    ).toMatchObject({ imported: 1, pending: 1 });
    expect(
      await scope(() => sync.syncAccount(userId, bankId, null)),
    ).toMatchObject({ imported: 0, skipped: 1 });
    const [row] = await harness.owner.query(
      "SELECT amount::text FROM transactions WHERE account_id=$1",
      [localId],
    );
    expect(Number(row.amount)).toBe(12.3456);
    expect(await count("bank_sync_imported_transactions")).toBe(1);
  });

  it("opens a first preview again and confirms it from its own download, spending no second request", async () => {
    jest.mocked(client.accounts).mockClear();
    const reservations = await count("bank_sync_provider_requests");
    const preview = await scope(() =>
      sync.previewAccount(userId, bankId, null),
    );
    expect(preview.download).toMatchObject({ reused: false });
    const spent = jest.mocked(client.accounts).mock.calls.length;
    expect(spent).toBeGreaterThan(0);
    // Only ordinary new rows: nothing is stored as waiting (issue #3491).
    expect(await count("bank_sync_waiting_rows")).toBe(0);
    const again = await scope(() => sync.previewAccount(userId, bankId, null));
    expect(again.download).toEqual({
      fetchedAt: preview.download!.fetchedAt,
      reused: true,
    });
    expect(again.planFingerprint).toBe(preview.planFingerprint);
    expect(
      await scope(() =>
        sync.syncAccount(userId, bankId, null, preview.planFingerprint),
      ),
    ).toMatchObject({ imported: 1 });
    expect(client.accounts).toHaveBeenCalledTimes(spent);
    expect(await count("bank_sync_provider_requests")).toBe(
      reservations + spent,
    );
    const [stored] = await harness.owner.query(
      "SELECT payload_enc FROM bank_sync_simplefin_reads",
    );
    expect(stored.payload_enc).not.toContain("checking posted");
  });

  it("reviews what a manual sync held from that sync's download, and downloads again only when asked", async () => {
    await confirm();
    jest.mocked(client.accounts).mockClear();
    // A manual sync always downloads.
    await scope(() => sync.syncAccount(userId, bankId, null));
    const synced = jest.mocked(client.accounts).mock.calls.length;
    expect(synced).toBeGreaterThan(0);
    const reused = await scope(() => sync.previewAccount(userId, bankId, null));
    expect(client.accounts).toHaveBeenCalledTimes(synced);
    expect(reused.download).toMatchObject({ reused: true });
    const fresh = await scope(() =>
      sync.previewAccount(userId, bankId, null, true),
    );
    expect(jest.mocked(client.accounts).mock.calls.length).toBeGreaterThan(
      synced,
    );
    expect(fresh.download).toMatchObject({ reused: false });
  });

  it("persists the source balance timestamp through discovery, import and later connection reads", async () => {
    const connections = harness.module.get(BankSyncConnectionsService);
    const sourceTime = today + "T12:00:00.000Z";
    const read = async () =>
      (await scope(() => connections.list(userId)))
        .find((connection) => connection.id === connectionId)!
        .accounts.find((account) => account.id === bankId)!;
    expect((await read()).bankBalanceAt).toBe(sourceTime);
    await harness.owner.query(
      "UPDATE bank_sync_accounts SET bank_balance_at=NULL WHERE id=$1",
      [bankId],
    );
    await confirm();
    expect((await read()).bankBalanceAt).toBe(sourceTime);
    const [stored] = await harness.owner.query(
      "SELECT bank_balance_at FROM bank_sync_accounts WHERE id=$1",
      [bankId],
    );
    expect(stored.bank_balance_at.toISOString()).toBe(sourceTime);
  });

  it("refuses first import without the required preview confirmation", async () => {
    await expect(
      scope(() => sync.syncAccount(userId, bankId, null)),
    ).rejects.toMatchObject({ status: 409 });
    expect(await count("transactions")).toBe(0);
  });

  /** The last success is a day old, so the daily sync is owed again. */
  const dayPasses = () =>
    harness.owner.query(
      "UPDATE bank_sync_accounts SET last_success_at = last_success_at - INTERVAL '1 day 1 hour'",
    );

  it("shares a single daily read across checking and card accounts after their first previews", async () => {
    const found = await scope(() => discovery.discover(userId));
    const card = found.connections[0].accounts.find((a) => a.name === "card")!;
    const localCard = await createTestAccount(harness.owner, userId, {
      accountType: AccountType.CREDIT_CARD,
      currencyCode: "USD",
      openingBalance: 0,
      currentBalance: 0,
    });
    await scope(() =>
      sync.linkAccount(userId, card.id, {
        accountId: localCard.id,
        syncFromDate: addDaysYMD(today, -30),
      }),
    );
    await confirm();
    await confirm(card.id);
    await harness.owner.query(
      "UPDATE bank_sync_connections SET auto_sync=true WHERE id=$1",
      [connectionId],
    );
    await dayPasses();
    jest.mocked(client.accounts).mockClear();
    await harness.module.get(BankSyncCronService).handleDailySync();
    expect(client.accounts).toHaveBeenCalledTimes(1);
    const [row] = await harness.owner.query(
      "SELECT current_balance::text FROM accounts WHERE id=$1",
      [localCard.id],
    );
    expect(Number(row.current_balance)).toBe(-60);
    expect(await count("bank_sync_imported_transactions")).toBe(2);

    // "Sync all banks" by hand shares one read the same way (issue #3207).
    jest.mocked(client.accounts).mockClear();
    const entries = await scope(() => sync.syncAll(userId, null));
    expect(entries.map((entry) => entry.bankAccountId).sort()).toEqual(
      [bankId, card.id].sort(),
    );
    expect(entries.every((entry) => "imported" in entry)).toBe(true);
    expect(client.accounts).toHaveBeenCalledTimes(1);
  });

  describe("rows waiting for a decision (issue #3489)", () => {
    const posted = (id: string, daysBack: number, amount: string) => ({
      id,
      posted: Date.parse(addDaysYMD(today, -daysBack) + "T12:00:00Z") / 1000,
      amount,
      description: id,
    });
    /** The balance the bank reports for the checking account, and since when. */
    let balance: { amount: string; daysBack: number };
    beforeEach(async () => {
      balance = { amount: "1200.5000", daysBack: 0 };
      // The daily sync reads in the zone the page last sent; here the host's,
      // as the reviews below do. A UTC read cannot answer another zone.
      await harness.owner.query(
        "INSERT INTO user_preferences(user_id, last_client_timezone) VALUES($1, $2) ON CONFLICT(user_id) DO UPDATE SET last_client_timezone = EXCLUDED.last_client_timezone",
        [userId, Intl.DateTimeFormat().resolvedOptions().timeZone],
      );
    });
    /** The bank holds `rows` on the checking account, and answers by date. */
    const bankHolds = (...rows: ReturnType<typeof posted>[]) =>
      jest.mocked(client.accounts).mockImplementation(async (_url, range) => {
        const data = payload();
        data.accounts[0].balance = balance.amount;
        data.accounts[0]["balance-date"] =
          Date.parse(addDaysYMD(today, -balance.daysBack) + "T12:00:00Z") /
          1000;
        data.accounts[0].transactions = rows.filter(
          (row) =>
            range === undefined ||
            (row.posted >= range.startDate && row.posted < range.endDate),
        );
        return data;
      });
    /** Confirm the preview, importing the rows posted on the named days alone. */
    const confirmOnly = async (...daysBack: number[]) => {
      const preview = await scope(() =>
        sync.previewAccount(userId, bankId, null, true),
      );
      const days = daysBack.map((n) => addDaysYMD(today, -n));
      await scope(() =>
        sync.syncAccount(userId, bankId, null, preview.planFingerprint, {
          importKeys: preview.rows
            .filter((row) => days.includes(row.transactionDate!))
            .map((row) => row.externalKey!),
          excludeKeys: [],
          mergeKeys: [],
          keepKeys: [],
          replaceKeys: [],
        }),
      );
      return preview;
    };
    const daily = () =>
      harness.module.get(BankSyncCronService).handleDailySync();
    const state = async () => {
      const [bank] = await harness.owner.query(
        "SELECT backfill_through::text, waiting_row_count, last_success_at > now() - INTERVAL '5 minutes' AS current FROM bank_sync_accounts WHERE id=$1",
        [bankId],
      );
      return bank;
    };
    const amounts = async () =>
      (
        await harness.owner.query(
          "SELECT amount FROM transactions ORDER BY transaction_date, amount",
        )
      ).map((row: { amount: string }) => Number(row.amount));
    const linkFrom = (daysBack: number) =>
      scope(() =>
        sync.linkAccount(userId, bankId, {
          accountId: localId,
          syncFromDate: addDaysYMD(today, -daysBack),
        }),
      );

    beforeEach(() =>
      harness.owner.query(
        "UPDATE bank_sync_connections SET auto_sync=true WHERE id=$1",
        [connectionId],
      ),
    );

    it("a row that has waited 60 days stops no new row, and is still offered by the review", async () => {
      await linkFrom(70);
      bankHolds(posted("old", 60, "-30.00"), posted("recent", 20, "-50.00"));
      // Two history batches, the old row left in the first.
      expect((await confirmOnly()).history?.remaining).toBe(true);
      expect(await state()).toMatchObject({
        backfill_through: addDaysYMD(today, -26),
        waiting_row_count: 1,
      });
      await confirmOnly(20);
      expect(await state()).toEqual({
        backfill_through: null,
        waiting_row_count: 1,
        current: true,
      });

      await dayPasses();
      bankHolds(
        posted("old", 60, "-30.00"),
        posted("recent", 20, "-50.00"),
        posted("new", 0, "-3.00"),
      );
      await daily();
      expect(await amounts()).toEqual([-50, -3]);
      expect(await state()).toEqual({
        backfill_through: null,
        waiting_row_count: 1,
        current: true,
      });

      await confirmOnly(60);
      expect(await amounts()).toEqual([-30, -50, -3]);
      expect((await state()).waiting_row_count).toBe(0);
    });

    /** What the account card shows of the last sync. */
    const card = async () => {
      const [bank] = await harness.owner.query(
        "SELECT bank_balance::float8, bank_balance_at, held_duplicate_count, waiting_row_count FROM bank_sync_accounts WHERE id=$1",
        [bankId],
      );
      return bank;
    };

    /** Confirm a preview as the page does, deciding nothing. */
    const confirmShown = (shown: BankSyncPreviewView) =>
      sync.syncAccount(
        userId,
        bankId,
        null,
        shown.planFingerprint,
        undefined,
        shown.download!.fetchedAt,
      );

    it("a review does not reuse a longer download that lacks what the daily sync found since", async () => {
      await linkFrom(30);
      balance = { amount: "1200.5000", daysBack: 1 };
      bankHolds(posted("old", 20, "-30.00"));
      await confirmOnly();
      // Opening the review stores a download that reaches back to the old row.
      const before = await scope(() =>
        sync.previewAccount(userId, bankId, null),
      );

      await dayPasses();
      await harness.owner.query(
        `INSERT INTO transactions
           (user_id, account_id, transaction_date, amount, currency_code,
            payee_name, status)
         VALUES ($1, $2, $3, -3, 'USD', 'By hand', 'UNRECONCILED')`,
        [userId, localId, today],
      );
      balance = { amount: "1197.5000", daysBack: 0 };
      bankHolds(posted("old", 20, "-30.00"), posted("held", 0, "-3.00"));
      await daily();
      const synced = await card();
      expect(synced).toEqual({
        bank_balance: 1197.5,
        bank_balance_at: new Date(today + "T12:00:00Z"),
        held_duplicate_count: 1,
        waiting_row_count: 2,
      });

      // The review still open confirms what it showed, ends no other wait, and
      // leaves what the newer download said.
      jest.mocked(client.accounts).mockClear();
      await scope(() => confirmShown(before));
      expect(await card()).toEqual(synced);

      // Opened again, it shows the daily sync's download, which is too short to
      // hold the old row: that one comes from what was stored about it.
      const preview = await scope(() =>
        sync.previewAccount(userId, bankId, null),
      );
      expect(preview.download).toMatchObject({ reused: true });
      expect(
        preview.rows.map(({ outcome, amount }) => [outcome, Number(amount)]),
      ).toEqual([
        ["possible_duplicate", -3],
        ["new", -30],
      ]);
      expect(client.accounts).not.toHaveBeenCalled();
    });

    it("a review opened while the bank left a row out does not end its wait once the daily sync listed it again", async () => {
      const old = posted("old", 20, "-30.00");
      const gone = posted("gone", 3, "-4.00");
      await linkFrom(30);
      bankHolds(old, gone);
      await confirmOnly();
      expect((await state()).waiting_row_count).toBe(2);
      bankHolds(old);
      await confirmOnly();
      expect((await state()).waiting_row_count).toBe(1);
      const open = await scope(() => sync.previewAccount(userId, bankId, null));

      await dayPasses();
      bankHolds(old, gone);
      await daily();
      expect((await state()).waiting_row_count).toBe(2);

      await scope(() => confirmShown(open));
      expect((await state()).waiting_row_count).toBe(2);
      // A read made since may find it missing again.
      bankHolds(old);
      await confirmOnly();
      expect((await state()).waiting_row_count).toBe(1);
    });

    describe("opened again later (issue #3491)", () => {
      /** Everything Monize did so far happened `days` earlier. */
      const daysPass = async (days: number) => {
        for (const sql of [
          "UPDATE bank_sync_accounts SET last_success_at = last_success_at - make_interval(days => $1), last_synced_at = last_synced_at - make_interval(days => $1)",
          "UPDATE bank_sync_waiting_rows SET created_at = created_at - make_interval(days => $1)",
          "UPDATE bank_sync_simplefin_reads SET fetched_at = fetched_at - make_interval(days => $1), date_from = date_from - $1::int, date_to = date_to - $1::int",
        ])
          await harness.owner.query(sql, [days]);
        await harness.module.get(BankSyncCronService).purgeExpiredReads();
      };
      const open = () => scope(() => sync.previewAccount(userId, bankId, null));
      const shownRows = (preview: BankSyncPreviewView) =>
        preview.rows.map(({ outcome, transactionDate, amount }) => [
          outcome,
          transactionDate,
          Number(amount),
        ]);
      const requests = () => count("bank_sync_provider_requests");
      const reads = () => count("bank_sync_simplefin_reads");
      const byHand = (amount: number, daysBack: number) =>
        harness.owner.query(
          `INSERT INTO transactions
             (user_id, account_id, transaction_date, amount, currency_code,
              payee_name, status)
           VALUES ($1, $2, $3, $4, 'USD', 'By hand', 'UNRECONCILED')`,
          [userId, localId, addDaysYMD(today, -daysBack), amount],
        );
      /** A synced account: one row held as a possible duplicate, one skipped. */
      const waitingSince = async () => {
        await linkFrom(30);
        await byHand(-3, 4);
        bankHolds(posted("held", 4, "-3.00"), posted("skipped", 5, "-7.00"));
        await confirmOnly();
        jest.mocked(client.accounts).mockClear();
      };

      it("shows the same rows two days later, and asks SimpleFIN for nothing", async () => {
        await waitingSince();
        const spent = await requests();
        const before = await open();
        await daysPass(2);
        const after = await open();
        expect(shownRows(after)).toEqual(shownRows(before));
        expect(shownRows(after).map(([outcome]) => outcome)).toEqual([
          "possible_duplicate",
          "new",
        ]);
        // It says when the data was downloaded.
        expect(after.download!.reused).toBe(true);
        expect(
          Date.now() - Date.parse(after.download!.fetchedAt),
        ).toBeGreaterThan(2 * 86_400_000 - 1000);
        expect(client.accounts).not.toHaveBeenCalled();
        expect(await requests()).toBe(spent);

        // "Download again" still downloads.
        const fresh = await scope(() =>
          sync.previewAccount(userId, bankId, null, true),
        );
        expect(fresh.download!.reused).toBe(false);
        expect(client.accounts).toHaveBeenCalled();
        expect(await requests()).toBeGreaterThan(spent);
      });

      it("expires as any other download once the last row is decided, and at 30 days whatever waits", async () => {
        await waitingSince();
        await daysPass(29);
        expect(await reads()).toBeGreaterThan(0);
        await daysPass(2);
        expect(await reads()).toBe(0);

        const fresh = await open();
        expect(fresh.download!.reused).toBe(false);
        await daysPass(2);
        expect(await reads()).toBeGreaterThan(0);
        const reopened = await open();
        await scope(() =>
          sync.syncAccount(
            userId,
            bankId,
            null,
            reopened.planFingerprint,
            {
              importKeys: [],
              excludeKeys: reopened.rows.map((row) => row.externalKey!),
              mergeKeys: [],
              keepKeys: [],
              replaceKeys: [],
            },
            reopened.download!.fetchedAt,
          ),
        );
        expect((await state()).waiting_row_count).toBe(0);
        await daysPass(0);
        expect(await reads()).toBe(0);
      });

      it("keeps the days since an old download unread: confirming it moves neither the window past them nor a newer balance back", async () => {
        balance = { amount: "1200.5000", daysBack: 1 };
        await waitingSince();
        await daysPass(10);
        // A refresh of the connection stored a newer balance meanwhile.
        balance = { amount: "900.0000", daysBack: 0 };
        bankHolds(posted("held", 4, "-3.00"));
        await scope(() => discovery.discover(userId));
        const shown = await open();
        expect(shown.download!.reused).toBe(true);
        await scope(() => confirmShown(shown));
        expect((await card()).bank_balance).toBe(900);
        const [{ read_at }] = await harness.owner.query(
          "SELECT last_success_at AS read_at FROM bank_sync_accounts WHERE id=$1",
          [bankId],
        );
        expect(read_at.toISOString()).toBe(shown.download!.fetchedAt);

        // So the next daily sync finds what the bank posted nine days ago.
        bankHolds(posted("held", 4, "-3.00"), posted("late", 9, "-8.00"));
        await daily();
        expect(await amounts()).toEqual([-8, -3]);
      });

      it("refuses a review opened days ago when the register changed since", async () => {
        await waitingSince();
        const shown = await open();
        await daysPass(3);
        // The skipped row now looks like an entry, so the pairs are not those shown.
        await byHand(-7, 5);
        await expect(
          scope(() =>
            sync.syncAccount(userId, bankId, null, shown.planFingerprint),
          ),
        ).rejects.toMatchObject({ status: 409 });
        expect(client.accounts).not.toHaveBeenCalled();
        expect((await state()).waiting_row_count).toBe(2);
      });

      it("never answers from what a replaced access URL downloaded", async () => {
        await waitingSince();
        await daysPass(2);
        await scope(() =>
          storage.storeClaimedAccessUrl(userId, rotatedAccess, true),
        );
        expect(await reads()).toBe(0);
        const preview = await open();
        expect(preview.download!.reused).toBe(false);
        expect(jest.mocked(client.accounts).mock.calls[0][0]).toBe(
          rotatedAccess,
        );
      });

      it("stays open day after day beside the daily sync, which keeps one download", async () => {
        await linkFrom(30);
        bankHolds(posted("old", 20, "-30.00"));
        await confirmOnly();
        for (const day of [1, 2, 3]) {
          await daysPass(1);
          jest.mocked(client.accounts).mockClear();
          await daily();
          expect(client.accounts).toHaveBeenCalledTimes(1);
          const review = await open();
          expect(client.accounts).toHaveBeenCalledTimes(1);
          expect(shownRows(review)).toEqual([
            ["new", addDaysYMD(today, -20), -30],
          ]);
          // The one before goes when it is a day old.
          await harness.module.get(BankSyncCronService).purgeExpiredReads();
          expect({ day, reads: await reads() }).toEqual({ day, reads: 1 });
          // One run a day claims it (`job_claims`).
          await harness.owner.query("DELETE FROM job_claims");
        }
        const review = await open();
        await scope(() =>
          sync.syncAccount(
            userId,
            bankId,
            null,
            review.planFingerprint,
            {
              importKeys: [review.rows[0].externalKey!],
              excludeKeys: [],
              mergeKeys: [],
              keepKeys: [],
              replaceKeys: [],
            },
            review.download!.fetchedAt,
          ),
        );
        expect(await amounts()).toEqual([-30]);
        expect((await state()).waiting_row_count).toBe(0);
      });

      /** The checking account's bank fails at SimpleFIN from now on. */
      const bankFails = () =>
        jest.mocked(client.accounts).mockImplementation(async () => {
          const data = payload();
          data.accounts[0].transactions = [];
          data.errlist = [
            {
              code: "act.failed",
              conn_id: "bank",
              account_id: "checking",
              msg: "Sign in again.",
            },
          ];
          return data;
        });

      it("is answered from the last download its bank was in, while the bank fails at SimpleFIN", async () => {
        await waitingSince();
        const before = await open();
        bankFails();
        for (let day = 0; day < 3; day += 1) {
          await daysPass(1);
          await daily();
          await harness.owner.query("DELETE FROM job_claims");
        }
        jest.mocked(client.accounts).mockClear();
        const after = await open();
        expect(shownRows(after)).toEqual(shownRows(before));
        expect(client.accounts).not.toHaveBeenCalled();
      });

      it("keeps that download for a first import too, however often the person downloads again", async () => {
        await byHand(-3, 4);
        bankHolds(posted("held", 4, "-3.00"));
        const before = await open();
        expect((await state()).waiting_row_count).toBe(1);
        bankFails();
        for (let attempt = 0; attempt < 3; attempt += 1)
          await expect(
            scope(() => sync.previewAccount(userId, bankId, null, true)),
          ).rejects.toMatchObject({ status: expect.any(Number) });
        jest.mocked(client.accounts).mockClear();
        const after = await open();
        expect(after.download!.fetchedAt).toBe(before.download!.fetchedAt);
        expect(shownRows(after)).toEqual(shownRows(before));
        expect(client.accounts).not.toHaveBeenCalled();
      });

      it("is answered from its own download when the row is older than a review reaches", async () => {
        await linkFrom(130);
        bankHolds(posted("old", 120, "-30.00"));
        for (let batch = 0; batch < 3; batch++) await confirmOnly();
        expect(await state()).toEqual({
          backfill_through: null,
          waiting_row_count: 1,
          current: true,
        });
        // No daily sync ran, and every download is gone.
        await daysPass(31);
        expect(await reads()).toBe(0);

        const first = await open();
        expect(first.download!.reused).toBe(false);
        expect(first.history?.dateTo).toBe(addDaysYMD(today, -113));
        const spent = await requests();
        // Its days follow the row, not today: only its age changes.
        await harness.owner.query(
          "UPDATE bank_sync_simplefin_reads SET fetched_at = fetched_at - INTERVAL '2 days'",
        );
        await daysPass(0);
        const again = await open();
        expect(shownRows(again)).toEqual(shownRows(first));
        expect(shownRows(again)).toEqual([
          ["new", addDaysYMD(today, -120), -30],
        ]);
        await scope(() => confirmShown(again));
        expect(await requests()).toBe(spent);
        expect((await state()).waiting_row_count).toBe(1);
      });

      it("does not hand an old download to an account with nothing to review", async () => {
        const found = await scope(() => discovery.discover(userId));
        const other = found.connections[0].accounts.find(
          (a) => a.name === "card",
        )!;
        const localCard = await createTestAccount(harness.owner, userId, {
          accountType: AccountType.CREDIT_CARD,
          currencyCode: "USD",
          openingBalance: 0,
          currentBalance: 0,
        });
        await scope(() =>
          sync.linkAccount(userId, other.id, {
            accountId: localCard.id,
            syncFromDate: addDaysYMD(today, -30),
          }),
        );
        await waitingSince();
        await confirm(other.id);
        await daysPass(2);
        jest.mocked(client.accounts).mockClear();
        expect((await open()).download!.reused).toBe(true);
        expect(client.accounts).not.toHaveBeenCalled();
        const preview = await scope(() =>
          sync.previewAccount(userId, other.id, null),
        );
        expect(preview.download!.reused).toBe(false);
      });
    });

    it("an account held back for 50 days by an earlier release syncs up to today, and does not become a history batch", async () => {
      bankHolds(posted("held", 25, "-30.00"));
      await linkFrom(60);
      await confirmOnly();
      await confirmOnly();
      await harness.owner.query(
        "UPDATE bank_sync_accounts SET last_success_at = now() - INTERVAL '50 days' WHERE id=$1",
        [bankId],
      );
      bankHolds(posted("held", 25, "-30.00"), posted("new", 0, "-3.00"));
      await daily();
      expect(await amounts()).toEqual([-3]);
      expect(await state()).toEqual({
        backfill_through: null,
        waiting_row_count: 1,
        current: true,
      });
    });

    it("a history batch still to confirm keeps the daily sync away, whatever waits", async () => {
      await linkFrom(70);
      bankHolds(posted("old", 60, "-30.00"), posted("recent", 20, "-50.00"));
      await confirmOnly();
      jest.mocked(client.accounts).mockClear();
      await daily();
      await expect(
        scope(() => sync.syncAll(userId, null)),
      ).resolves.toMatchObject([{ error: { code: "needs_preview" } }]);
      await expect(
        scope(() => sync.syncAccount(userId, bankId, null)),
      ).rejects.toMatchObject({ status: 409 });
      expect(client.accounts).not.toHaveBeenCalled();
      expect(await amounts()).toEqual([]);
    });
  });

  it("does not import any partial backfill or advance success when a later window fails", async () => {
    const localScope = <T>(run: () => Promise<T>) =>
      scope(() =>
        requestContextStorage.run({ userId, timezone: "America/Toronto" }, run),
      );
    await localScope(() =>
      sync.linkAccount(userId, bankId, {
        accountId: localId,
        syncFromDate: addDaysYMD(today, -120),
      }),
    );
    const preview = await localScope(() =>
      sync.previewAccount(userId, bankId, null),
    );
    await forgetStoredReads();
    jest
      .mocked(client.accounts)
      .mockReset()
      .mockResolvedValueOnce(payload())
      .mockRejectedValueOnce(new SimplefinTransportError("http", 503));
    await expect(
      localScope(() =>
        sync.syncAccount(userId, bankId, null, preview.planFingerprint),
      ),
    ).rejects.toMatchObject({ status: 503 });
    expect(await count("transactions")).toBe(0);
    const [row] = await harness.owner.query(
      "SELECT last_success_at FROM bank_sync_accounts WHERE id=$1",
      [bankId],
    );
    expect(row.last_success_at).toBeNull();
  });

  it("keeps ledger identity across token rotation and changed transaction descriptions", async () => {
    await confirm();
    await scope(() =>
      storage.storeClaimedAccessUrl(userId, rotatedAccess, true),
    );
    jest.mocked(client.accounts).mockImplementation(async () => {
      const data = payload();
      data.accounts[0].transactions[0].description = "Description changed";
      return data;
    });
    expect(
      await scope(() => sync.syncAccount(userId, bankId, null)),
    ).toMatchObject({ imported: 0, skipped: 1 });
    expect(await count("transactions")).toBe(1);
  });

  it("keeps a removed ledger transaction tombstone from being reimported", async () => {
    await confirm();
    await harness.owner.query("DELETE FROM transactions WHERE account_id=$1", [
      localId,
    ]);
    expect(
      await scope(() => sync.syncAccount(userId, bankId, null)),
    ).toMatchObject({ imported: 0, skipped: 1 });
    expect(await count("transactions")).toBe(0);
  });

  it("refuses a currency mismatch before linking an account", async () => {
    const euro = await createTestAccount(harness.owner, userId, {
      currencyCode: "EUR",
    });
    await expect(
      scope(() => sync.linkAccount(userId, bankId, { accountId: euro.id })),
    ).rejects.toMatchObject({ status: 400 });
  });
  it("refuses a changed plan after preview without writing anything", async () => {
    const view = await scope(() => sync.previewAccount(userId, bankId, null));
    await forgetStoredReads();
    jest.mocked(client.accounts).mockImplementation(async () => {
      const data = payload();
      data.accounts[0].transactions[0].amount = "99.0000";
      return data;
    });
    await expect(
      scope(() => sync.syncAccount(userId, bankId, null, view.planFingerprint)),
    ).rejects.toMatchObject({ status: 409 });
    expect(await count("transactions")).toBe(0);
  });

  it("lets only one concurrent confirmation write a ledger row", async () => {
    const view = await scope(() => sync.previewAccount(userId, bankId, null));
    const attempts = await Promise.allSettled([
      scope(() => sync.syncAccount(userId, bankId, null, view.planFingerprint)),
      scope(() => sync.syncAccount(userId, bankId, null, view.planFingerprint)),
    ]);
    expect(attempts.some((a) => a.status === "fulfilled")).toBe(true);
    expect(await count("transactions")).toBe(1);
    expect(await count("bank_sync_imported_transactions")).toBe(1);
  });
  it("does not advance success when Bridge changes the linked account currency", async () => {
    await confirm();
    const [before] = await harness.owner.query(
      "SELECT last_success_at FROM bank_sync_accounts WHERE id=$1",
      [bankId],
    );
    jest.mocked(client.accounts).mockImplementation(async () => {
      const data = payload();
      data.accounts[0].currency = "EUR";
      return data;
    });
    await expect(
      scope(() => sync.syncAccount(userId, bankId, null)),
    ).rejects.toMatchObject({ status: 400 });
    const [after] = await harness.owner.query(
      "SELECT last_success_at FROM bank_sync_accounts WHERE id=$1",
      [bankId],
    );
    expect(after.last_success_at).toEqual(before.last_success_at);
    expect(await count("transactions")).toBe(1);
  });
  it("stops an institution without deleting mappings, history or the import ledger", async () => {
    await confirm();
    expect(await count("bank_sync_last_downloads")).toBe(1);
    jest.mocked(client.accounts).mockClear();
    await scope(() =>
      harness.module
        .get(BankSyncConnectionsService)
        .disconnect(userId, connectionId),
    );
    expect(await count("bank_sync_last_downloads")).toBe(0);
    expect(client.accounts).not.toHaveBeenCalled();
    expect(await count("bank_sync_accounts")).toBe(2);
    expect(await count("bank_sync_imported_transactions")).toBe(1);
    expect(await count("transactions")).toBe(1);
    const [row] = await harness.owner.query(
      "SELECT status,auto_sync FROM bank_sync_connections WHERE id=$1",
      [connectionId],
    );
    expect(row).toMatchObject({ status: "revoked", auto_sync: false });
  });
  it("deletes the stored lists of the last downloads when SimpleFIN is disconnected", async () => {
    await confirm();
    expect(await count("bank_sync_last_downloads")).toBe(1);
    await scope(() =>
      harness.module.get(SimplefinCredentialsService).remove(userId),
    );
    expect(await count("bank_sync_last_downloads")).toBe(0);
    expect(await count("bank_sync_accounts")).toBe(2);
  });
  it("imports good rows around bad rows and keeps refusal counts visible and fingerprinted", async () => {
    const data = payload();
    data.accounts[0].transactions.push(
      { id: "bad-date", posted: 0, amount: "5.00", description: "bad date" },
      {
        id: "bad-precision",
        posted: Date.parse(date + "T12:00:00Z") / 1000,
        amount: "5.12345",
        description: "bad precision",
      },
      {
        id: "",
        posted: Date.parse(date + "T12:00:00Z") / 1000,
        amount: "5.00",
        description: "bad identity",
      },
    );
    jest.mocked(client.accounts).mockResolvedValue(data);
    const preview = await scope(() =>
      sync.previewAccount(userId, bankId, null),
    );
    expect(preview.summary).toMatchObject({
      new: 1,
      refused: 3,
      refusedByReason: {
        missing_date: 1,
        invalid_amount: 1,
        missing_identity: 1,
      },
    });
    const result = await scope(() =>
      sync.syncAccount(userId, bankId, null, preview.planFingerprint),
    );
    expect(result).toMatchObject({
      imported: 1,
      refused: { missing_date: 1, invalid_amount: 1, missing_identity: 1 },
    });
    expect((await confirm()).imported).toBe(0);
    data.accounts[0].transactions.pop();
    const changed = await scope(() =>
      sync.previewAccount(userId, bankId, null, true),
    );
    data.accounts[0].transactions.pop();
    await forgetStoredReads();
    await expect(
      scope(() =>
        sync.syncAccount(userId, bankId, null, changed.planFingerprint),
      ),
    ).rejects.toMatchObject({ status: 409 });
  });
  it("refuses confirmation if the history cursor changes during the provider read", async () => {
    await scope(() =>
      sync.linkAccount(userId, bankId, {
        accountId: localId,
        syncFromDate: addDaysYMD(today, -100),
      }),
    );
    const preview = await scope(() =>
      sync.previewAccount(userId, bankId, null),
    );
    const newerCursor = preview.history!.dateTo;
    await forgetStoredReads();
    jest.mocked(client.accounts).mockImplementationOnce(async () => {
      await harness.owner.query(
        "UPDATE bank_sync_accounts SET backfill_through=$2 WHERE id=$1",
        [bankId, newerCursor],
      );
      return payload();
    });
    await expect(
      scope(() =>
        sync.syncAccount(userId, bankId, null, preview.planFingerprint),
      ),
    ).rejects.toMatchObject({ status: 409 });
    expect(await count("transactions")).toBe(0);
    expect(await count("bank_sync_imported_transactions")).toBe(0);
    const [row] = await harness.owner.query(
      "SELECT backfill_through::text,last_success_at FROM bank_sync_accounts WHERE id=$1",
      [bankId],
    );
    expect(row.backfill_through).toBe(newerCursor);
    expect(row.last_success_at).toBeNull();
  });
  it("resumes two year-long histories after quota replenishes without restarting committed batches", async () => {
    const start = addDaysYMD(today, -365);
    const data = payload();
    for (const remote of data.accounts)
      remote.transactions = Array.from({ length: 366 }, (_, n) => ({
        id: "history-" + n,
        posted: Date.parse(addDaysYMD(start, n) + "T12:00:00Z") / 1000,
        amount: "1.0000",
        description: "History row",
      }));
    jest.mocked(client.accounts).mockResolvedValue(data);
    const card = (
      await harness.owner.query(
        "SELECT id FROM bank_sync_accounts WHERE connection_id=$1 AND id<>$2",
        [connectionId, bankId],
      )
    )[0].id;
    const cardLocal = await createTestAccount(harness.owner, userId, {
      currencyCode: "USD",
    });
    await scope(() =>
      sync.linkAccount(userId, card, {
        accountId: cardLocal.id,
        syncFromDate: start,
      }),
    );
    await scope(() =>
      sync.linkAccount(userId, bankId, {
        accountId: localId,
        syncFromDate: start,
      }),
    );
    // Most of the day's requests are already spent, so the history runs into
    // the quota and has to wait for it to replenish.
    await harness.owner.query(
      "INSERT INTO bank_sync_provider_requests(user_id,credential_id) SELECT user_id,id FROM bank_sync_credentials, generate_series(1,20) WHERE user_id=$1",
      [userId],
    );
    let replenishments = 0;
    const requestsBefore: number[] = [];
    for (const id of [bankId, card]) {
      requestsBefore.push(jest.mocked(client.accounts).mock.calls.length);
      for (let batch = 0; batch < 9; batch++) {
        const before = (
          await harness.owner.query(
            "SELECT backfill_through::text,last_success_at FROM bank_sync_accounts WHERE id=$1",
            [id],
          )
        )[0];
        let preview;
        try {
          preview = await scope(() => sync.previewAccount(userId, id, null));
        } catch {
          expect(
            (
              await harness.owner.query(
                "SELECT backfill_through::text FROM bank_sync_accounts WHERE id=$1",
                [id],
              )
            )[0].backfill_through,
          ).toBe(before.backfill_through);
          await harness.owner.query(
            "UPDATE bank_sync_provider_requests SET requested_at=clock_timestamp()-INTERVAL '25 hours' WHERE user_id=$1",
            [userId],
          );
          replenishments++;
          preview = await scope(() => sync.previewAccount(userId, id, null));
        }
        expect(preview.history?.remaining).toBe(batch < 8);
        try {
          await scope(() =>
            sync.syncAccount(userId, id, null, preview.planFingerprint),
          );
        } catch (error) {
          expect(error).toMatchObject({ status: 429 });
          expect(
            (
              await harness.owner.query(
                "SELECT backfill_through::text FROM bank_sync_accounts WHERE id=$1",
                [id],
              )
            )[0].backfill_through,
          ).toBe(before.backfill_through);
          await harness.owner.query(
            "UPDATE bank_sync_provider_requests SET requested_at=clock_timestamp()-INTERVAL '25 hours' WHERE user_id=$1",
            [userId],
          );
          replenishments++;
          await scope(() =>
            sync.syncAccount(userId, id, null, preview.planFingerprint),
          );
        }
        const row = (
          await harness.owner.query(
            "SELECT backfill_through::text,last_success_at FROM bank_sync_accounts WHERE id=$1",
            [id],
          )
        )[0];
        if (batch < 8) {
          expect(row.last_success_at).toBeNull();
          expect(row.backfill_through).toBe(preview.history!.dateTo);
        } else {
          expect(row.backfill_through).toBeNull();
          expect(row.last_success_at).not.toBeNull();
        }
      }
    }
    expect(replenishments).toBeGreaterThan(0);
    // The card's batches cover the dates the checking account's downloads
    // did, so its whole history came from those downloads (issue #3134).
    expect(jest.mocked(client.accounts).mock.calls.length).toBe(
      requestsBefore[1],
    );
    expect(await count("bank_sync_imported_transactions")).toBe(732);
    expect(await count("transactions")).toBe(732);
  });
  it("explicitly resumes a stopped institution without re-enabling daily sync", async () => {
    const connections = harness.module.get(BankSyncConnectionsService);
    await scope(() => connections.disconnect(userId, connectionId));
    await scope(() => discovery.discover(userId));
    expect(
      (
        await harness.owner.query(
          "SELECT status FROM bank_sync_connections WHERE id=$1",
          [connectionId],
        )
      )[0].status,
    ).toBe("revoked");
    await scope(() =>
      connections.updateConnection(userId, connectionId, { resume: true }),
    );
    expect(
      (
        await harness.owner.query(
          "SELECT status,auto_sync FROM bank_sync_connections WHERE id=$1",
          [connectionId],
        )
      )[0],
    ).toMatchObject({ status: "active", auto_sync: false });
  });
  it.each([true, false])(
    "cron honors preserved daily-sync preference %s after provider recovery",
    async (desired) => {
      await confirm();
      await harness.owner.query(
        "UPDATE bank_sync_connections SET auto_sync=$1 WHERE id=$2",
        [desired, connectionId],
      );
      await dayPasses();
      const failed = payload();
      failed.errlist = [
        { code: "act.failed", conn_id: "bank", account_id: "checking" },
      ];
      jest.mocked(client.accounts).mockResolvedValue(failed);
      await scope(() => discovery.discover(userId));
      jest.mocked(client.accounts).mockClear();
      await harness.module.get(BankSyncCronService).handleDailySync();
      expect(client.accounts).not.toHaveBeenCalled();
      jest.mocked(client.accounts).mockResolvedValue(payload());
      await scope(() => discovery.discover(userId));
      jest.mocked(client.accounts).mockClear();
      await harness.module.get(BankSyncCronService).handleDailySync();
      expect(jest.mocked(client.accounts).mock.calls.length > 0).toBe(desired);
    },
  );
  it("uses the same stored financial timezone in manual and scheduled reads", async () => {
    await harness.owner.query(
      "INSERT INTO user_preferences(user_id,timezone,language) VALUES($1,'America/Toronto','de') ON CONFLICT(user_id) DO UPDATE SET timezone='America/Toronto',language='de'",
      [userId],
    );
    const zones: Array<string | undefined> = [];
    jest.mocked(client.accounts).mockImplementation(async () => {
      zones.push(getRequestTimezone());
      return payload();
    });
    const local = () =>
      requestContextStorage.run(
        { userId, timezone: "America/Toronto" },
        async () => {
          const preview = await sync.previewAccount(userId, bankId, null);
          await sync.syncAccount(userId, bankId, null, preview.planFingerprint);
        },
      );
    await local();
    await harness.owner.query(
      "UPDATE bank_sync_connections SET auto_sync=true WHERE id=$1",
      [connectionId],
    );
    await dayPasses();
    await harness.module.get(BankSyncCronService).handleDailySync();
    // The preview and the daily sync download; the confirmation reads the
    // preview's download, mapped again in the same time zone.
    expect(zones.length).toBeGreaterThanOrEqual(2);
    expect(zones.every((zone) => zone === "America/Toronto")).toBe(true);
  });
});
