import { ConflictException, NotFoundException } from "@nestjs/common";
import type { DataSource } from "typeorm";
import { Account } from "../accounts/entities/account.entity";
import type { EncryptionService } from "../common/encryption/encryption.service";
import { createScopedDbMocks } from "../test-helpers/scoped-db-testing";
import {
  BankSyncDownloadsService,
  type PlannedDownload,
} from "./bank-sync-downloads.service";
import {
  ACCOUNT_ID,
  BANK_ACCOUNT_ID,
  bankAccountRow,
  bankTransaction,
  connectionRow,
  testEncryption,
  USER_ID,
} from "./bank-sync-testing";
import { explainBankImport } from "./bank-transaction-planner";
import { BankSyncAccount } from "./entities/bank-sync-account.entity";
import { BankSyncConnection } from "./entities/bank-sync-connection.entity";

jest.mock("../common/db/scoped-db", () =>
  jest.requireActual("../test-helpers/scoped-db-testing").scopedDbMockModule(),
);

const FETCHED_AT = "2026-09-30T12:00:00.000Z";
const WINDOW = { dateFrom: "2026-08-01", dateTo: "2026-09-30" };
/** The planner's key of `bankTransaction({ entryReference })` with its defaults. */
const keyOf = (reference: string) => `ref:${reference}|2026-09-10|-12.3400:0`;

describe("BankSyncDownloadsService (spec section 7c)", () => {
  const linkRepo = { findOne: jest.fn() };
  const accountRepo = { findOne: jest.fn() };
  const connectionRepo = { findOne: jest.fn() };
  const { manager, dataSource } = createScopedDbMocks([
    [BankSyncAccount, linkRepo],
    [BankSyncConnection, connectionRepo],
    [Account, accountRepo],
  ]);
  const encryption = testEncryption();
  /** What each kind of statement answers. */
  let stored: Record<string, unknown>[];
  let ledger: Record<string, unknown>[];
  let waitingRows: Record<string, unknown>[];
  let removed: { external_key: string; booking_date: string }[];
  let service: BankSyncDownloadsService;
  let warn: jest.SpyInstance;

  const statements = (needle: string) =>
    manager.query.mock.calls.filter((call) => String(call[0]).includes(needle));
  const writes = () =>
    manager.query.mock.calls.filter(
      (call) => !/^\s*SELECT/i.test(String(call[0])),
    );

  const create = (crypto: EncryptionService = encryption) => {
    const created = new BankSyncDownloadsService(
      dataSource as unknown as DataSource,
      crypto,
    );
    warn = jest
      .spyOn(created["logger"], "warn")
      .mockImplementation(() => undefined);
    return created;
  };

  const download = (
    rows = [bankTransaction({ entryReference: "r1" })],
    over: Partial<PlannedDownload> = {},
  ): PlannedDownload => ({
    link: bankAccountRow(),
    explained: explainBankImport(rows, {
      accountCurrencyCode: "PLN",
      syncFromDate: "2026-08-01",
      today: "2026-09-30",
    }),
    pending: 2,
    window: WINDOW,
    fetchedAt: FETCHED_AT,
    ...over,
  });

  /** Record the rows, then answer reads with what was stored. */
  const storeRows = async (...references: string[]) => {
    await service.record(
      download(
        references.map((entryReference) => bankTransaction({ entryReference })),
      ),
    );
    const params = statements("INSERT INTO bank_sync_last_downloads")[0][1];
    stored = [
      {
        id: "d1",
        fetched_at: new Date(params[2]),
        date_from: params[3],
        date_to: params[4],
        pending_count: params[5],
        rows_enc: params[6],
      },
    ];
    manager.query.mockClear();
  };
  const ledgerRow = (
    reference: string,
    over: Record<string, unknown> = {},
  ) => ({
    external_key: keyOf(reference),
    booking_date: "2026-09-10",
    excluded: false,
    outcome: null,
    has_transaction: true,
    ...over,
  });
  const exception = (reference: string) =>
    ledgerRow(reference, { excluded: true, has_transaction: false });
  const waitingRow = (reference: string) => ({
    id: `w-${reference}`,
    external_key: keyOf(reference),
    listed: true,
    booking_date: "2026-09-10",
    created_at: new Date(FETCHED_AT),
  });
  const view = () => service.view(USER_ID, BANK_ACCOUNT_ID);

  beforeEach(() => {
    jest.clearAllMocks();
    [stored, ledger, waitingRows, removed] = [[], [], [], []];
    linkRepo.findOne.mockResolvedValue(bankAccountRow());
    connectionRepo.findOne.mockResolvedValue(connectionRow());
    accountRepo.findOne.mockResolvedValue({
      id: ACCOUNT_ID,
      currencyCode: "PLN",
    });
    manager.query.mockImplementation(async (sql: string) => {
      const text = String(sql);
      if (text.includes("FROM bank_sync_last_downloads d")) return stored;
      if (text.includes("SELECT external_key")) return ledger;
      if (text.includes("SELECT w.external_key")) return waitingRows;
      if (text.includes("DELETE FROM bank_sync_imported_transactions")) {
        return removed;
      }
      return [];
    });
    service = create();
  });

  describe("record", () => {
    it("replaces the one list of the account, encrypted, under its row lock and only by a newer download", async () => {
      await service.record(
        download([bankTransaction({ counterpartyName: "Corner Shop" })]),
      );
      expect(linkRepo.findOne).toHaveBeenCalledWith({
        where: { id: BANK_ACCOUNT_ID, userId: USER_ID },
        lock: { mode: "pessimistic_write" },
      });
      const [[sql, params]] = statements("bank_sync_last_downloads");
      expect(String(sql)).toContain("ON CONFLICT (bank_account_id)");
      expect(String(sql)).toContain(
        "WHERE bank_sync_last_downloads.fetched_at < EXCLUDED.fetched_at",
      );
      expect(params.slice(0, 6)).toEqual([
        USER_ID,
        BANK_ACCOUNT_ID,
        FETCHED_AT,
        "2026-08-01",
        "2026-09-30",
        2,
      ]);
      expect(params[6]).not.toContain("Corner Shop");
      expect(JSON.parse(encryption.decrypt(params[6]))).toEqual([
        expect.objectContaining({ payeeText: "Corner Shop", amount: -12.34 }),
      ]);
    });

    it.each([
      ["unlinked", bankAccountRow({ accountId: null })],
      ["linked to another account", bankAccountRow({ accountId: "other" })],
      ["gone", null],
    ])(
      "stores nothing for a bank account that is %s by now",
      async (_label, current) => {
        linkRepo.findOne.mockResolvedValue(current);
        await service.record(download());
        expect(manager.query).not.toHaveBeenCalled();
      },
    );

    it("stores nothing when the connection was stopped while the bank was read", async () => {
      connectionRepo.findOne.mockResolvedValue(
        connectionRow({ status: "revoked" }),
      );
      await service.record(download());
      expect(manager.query).not.toHaveBeenCalled();
    });

    it("never fails the sync it belongs to, and logs no bank data", async () => {
      manager.query.mockRejectedValue(new Error("secret payee"));
      await expect(service.record(download())).resolves.toBeUndefined();
      service = create(testEncryption(false));
      await expect(service.record(download())).resolves.toBeUndefined();
      expect(warn).toHaveBeenCalledTimes(1);
      expect(String(warn.mock.calls[0][0])).not.toContain("secret payee");
    });
  });

  describe("view", () => {
    it("names what happened to each row", async () => {
      await storeRows("a", "b", "c", "d", "e", "f", "g", "h", "i");
      ledger = [
        ledgerRow("a", { outcome: "imported" }),
        ledgerRow("b", { outcome: "merged" }),
        ledgerRow("c", { outcome: "kept" }),
        ledgerRow("d", { outcome: "replaced" }),
        ledgerRow("e"),
        exception("f"),
        ledgerRow("g", { outcome: "imported", has_transaction: false }),
      ];
      waitingRows = [waitingRow("h")];

      const { download: shown, ...rest } = await view();
      expect(rest).toEqual({
        bankAccountId: BANK_ACCOUNT_ID,
        currencyCode: "PLN",
        missing: null,
      });
      expect(shown).toMatchObject({
        fetchedAt: FETCHED_AT,
        ...WINDOW,
        pending: 2,
      });
      expect(shown!.rows.map((r) => [r.outcome, r.transactionDeleted])).toEqual(
        [
          ["imported", false],
          ["merged", false],
          ["kept", false],
          ["replaced", false],
          // Recorded before the outcome was: never guessed.
          ["in_monize", false],
          ["excluded", false],
          // Its transaction was deleted since: said so, never shown as waiting.
          ["imported", true],
          ["waiting", false],
          ["not_imported", false],
        ],
      );
      expect(shown!.rows.map((r) => r.exceptionKey).filter(Boolean)).toEqual([
        keyOf("f"),
      ]);
      expect(shown!.rows[0]).toMatchObject({
        transactionDate: "2026-09-10",
        amount: "-12.3400",
        currencyCode: "PLN",
      });
    });

    it("lists refused rows with the reason and rows before the cut-off, newest first, and only counts pending ones", async () => {
      await service.record(
        download([
          bankTransaction({ entryReference: "old", bookingDate: "2026-07-01" }),
          bankTransaction({ entryReference: "pending", booked: false }),
          bankTransaction({ entryReference: "eur", currencyCode: "EUR" }),
          bankTransaction({ entryReference: "new", bookingDate: "2026-09-20" }),
        ]),
      );
      const [, params] = statements("INSERT INTO bank_sync_last_downloads")[0];
      stored = [
        {
          id: "d1",
          fetched_at: new Date(FETCHED_AT),
          date_from: "2026-08-01",
          date_to: "2026-09-30",
          pending_count: 1,
          rows_enc: params[6],
        },
      ];
      const { download: shown } = await view();
      expect(
        shown!.rows.map((r) => [r.outcome, r.refusalReason, r.currencyCode]),
      ).toEqual([
        ["not_imported", null, "PLN"],
        ["refused", "currency_mismatch", "EUR"],
        ["before_cutoff", null, "PLN"],
      ]);
      expect(shown!.pending).toBe(1);
    });

    it("goes by the cut-off as it is now", async () => {
      await storeRows("a");
      linkRepo.findOne.mockResolvedValue(
        bankAccountRow({ syncFromDate: "2026-09-15" }),
      );
      expect((await view()).download!.rows[0].outcome).toBe("before_cutoff");
    });

    it("says why there is nothing to show", async () => {
      await expect(view()).resolves.toMatchObject({
        download: null,
        missing: "none",
      });
      await storeRows("a");
      stored = [{ ...stored[0], rows_enc: "damaged" }];
      await expect(view()).resolves.toMatchObject({
        download: null,
        missing: "unreadable",
      });
    });

    it("writes nothing and takes no row lock", async () => {
      await storeRows("a");
      linkRepo.findOne.mockClear();
      await view();
      expect(writes()).toEqual([]);
      for (const [options] of linkRepo.findOne.mock.calls) {
        expect(options).not.toHaveProperty("lock");
      }
      expect(
        manager.query.mock.calls.some((call) =>
          /FOR (UPDATE|SHARE)/.test(String(call[0])),
        ),
      ).toBe(false);
    });

    it("is 404 for a bank account that is not the caller's and 409 for one not linked", async () => {
      linkRepo.findOne.mockResolvedValueOnce(null);
      await expect(view()).rejects.toBeInstanceOf(NotFoundException);
      linkRepo.findOne.mockResolvedValueOnce(
        bankAccountRow({ accountId: null }),
      );
      await expect(view()).rejects.toBeInstanceOf(ConflictException);
      accountRepo.findOne.mockResolvedValueOnce(null);
      await expect(view()).rejects.toBeInstanceOf(ConflictException);
    });
  });

  describe("removeExceptions (spec section 7b)", () => {
    const take = (...keys: string[]) =>
      service.removeExceptions(USER_ID, BANK_ACCOUNT_ID, keys);
    const taken = (reference: string) => ({
      external_key: keyOf(reference),
      booking_date: "2026-09-10",
    });
    const syncing = (over: Partial<BankSyncAccount> = {}) =>
      linkRepo.findOne.mockResolvedValue(
        bankAccountRow({
          lastSuccessAt: new Date("2026-09-29T12:00:00.000Z"),
          ...over,
        }),
      );

    it("deletes only the ledger rows that are exceptions, each key once, under the bank account's lock", async () => {
      removed = ["ref:a", "ref:b"].map((external_key) => ({
        external_key,
        booking_date: "2026-09-10",
      }));
      await expect(take("ref:a", "ref:a", "ref:b")).resolves.toEqual({
        removed: 2,
        waiting: 0,
      });
      expect(linkRepo.findOne).toHaveBeenCalledWith({
        where: { id: BANK_ACCOUNT_ID, userId: USER_ID },
        lock: { mode: "pessimistic_write" },
      });
      const [[sql, params]] = statements(
        "DELETE FROM bank_sync_imported_transactions",
      );
      expect(String(sql)).toContain("excluded_at IS NOT NULL");
      expect(String(sql)).toContain("transaction_id IS NULL");
      expect(params).toEqual([USER_ID, ACCOUNT_ID, ["ref:a", "ref:b"]]);
    });

    it("makes a row taken back wait on an account that syncs, from what the list says about it", async () => {
      await storeRows("a", "b");
      syncing();
      ledger = [exception("a"), exception("b")];
      removed = [taken("a")];
      await expect(take(keyOf("a"))).resolves.toEqual({
        removed: 1,
        waiting: 1,
      });
      const inserts = statements("INSERT INTO bank_sync_waiting_rows");
      expect(inserts).toHaveLength(1);
      expect(JSON.stringify(inserts[0][1])).toContain(keyOf("a"));
      expect(JSON.stringify(inserts[0][1])).not.toContain(keyOf("b"));
      expect(statements("waiting_row_count")).not.toHaveLength(0);
      expect(statements("held_duplicate_count = $3")).toHaveLength(1);
    });

    it.each([
      [
        "blocked account, whose preview offers every row",
        { lastSuccessAt: null },
      ],
      [
        "count from before rows were stored",
        {
          heldDuplicateCount: 1,
          lastSyncedAt: new Date("2026-09-29T12:00:00.000Z"),
        },
      ],
      ["row before the cut-off", { syncFromDate: "2026-09-15" }],
    ])("stores nothing that waits for a %s", async (_label, over) => {
      await storeRows("a");
      syncing(over);
      ledger = [exception("a")];
      removed = [taken("a")];
      await expect(take(keyOf("a"))).resolves.toEqual({
        removed: 1,
        waiting: 0,
      });
      expect(statements("INSERT INTO bank_sync_waiting_rows")).toEqual([]);
    });

    it("refuses one that has to wait and is not in the list any more, so it cannot vanish", async () => {
      await storeRows("b");
      syncing();
      removed = [taken("a")];
      await expect(take(keyOf("a"))).rejects.toBeInstanceOf(ConflictException);
      expect(statements("INSERT INTO bank_sync_waiting_rows")).toEqual([]);
    });

    it("goes by the date the list has, which the bank can have moved out of a confirmed batch", async () => {
      await storeRows("a");
      syncing({ backfillThrough: "2026-09-05" });
      ledger = [exception("a")];
      removed = [{ ...taken("a"), booking_date: "2026-09-04" }];
      await expect(take(keyOf("a"))).resolves.toEqual({
        removed: 1,
        waiting: 0,
      });
    });

    it.each([
      ["confirmed already, so it waits", "2026-09-10", 1],
      ["still to come, so its preview offers it", "2026-09-09", 0],
    ])(
      "in a SimpleFIN history, a row of a batch %s",
      async (_label, backfillThrough, waits) => {
        await storeRows("a");
        syncing({ backfillThrough });
        ledger = [exception("a")];
        removed = [taken("a")];
        await expect(take(keyOf("a"))).resolves.toEqual({
          removed: 1,
          waiting: waits,
        });
      },
    );

    it("stores nothing for a key that is not an exception", async () => {
      await storeRows("a");
      syncing();
      ledger = [ledgerRow("a", { outcome: "imported" })];
      await expect(take(keyOf("a"))).resolves.toEqual({
        removed: 0,
        waiting: 0,
      });
      expect(statements("INSERT INTO bank_sync_waiting_rows")).toEqual([]);
    });

    it("is 404 for a bank account that is not the caller's and 409 for one not linked, deleting nothing", async () => {
      linkRepo.findOne.mockResolvedValueOnce(null);
      await expect(take("ref:a")).rejects.toBeInstanceOf(NotFoundException);
      linkRepo.findOne.mockResolvedValueOnce(
        bankAccountRow({ accountId: null }),
      );
      await expect(take("ref:a")).rejects.toBeInstanceOf(ConflictException);
      expect(manager.query).not.toHaveBeenCalled();
    });
  });
});
