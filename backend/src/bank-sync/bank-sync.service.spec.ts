import {
  BadRequestException,
  ConflictException,
  HttpException,
  NotFoundException,
} from "@nestjs/common";
import { Test, TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";
import {
  Account,
  AccountSubType,
  AccountType,
} from "../accounts/entities/account.entity";
import { JobClaimService } from "../common/jobs/job-claim.service";
import { repriceSettledLoanTemplates } from "../loan-installments/reprice-template";
import { NetWorthService } from "../net-worth/net-worth.service";
import { RateHistoryCatchUpService } from "../currencies/rate-history-catch-up.service";
import { createScopedDbMocks } from "../test-helpers/scoped-db-testing";
import {
  createJobClaimMock,
  TEST_LEASE_TOKEN,
} from "../test-helpers/job-claim-testing";
import { BankSyncCredentialsService } from "./bank-sync-credentials.service";
import {
  BankSyncAlreadyRunningException,
  BankSyncCredentialsUnavailableException,
} from "./bank-sync-errors";
import {
  BankSyncService,
  normalizeBankBalance,
  syncWindow,
} from "./bank-sync.service";
import { BankSyncDownloadsService } from "./bank-sync-downloads.service";
import { BankSyncPreviewService } from "./bank-sync-preview.service";
import { SimplefinProvider } from "./providers/simplefin/simplefin.provider";
import {
  BankSyncPlanChangedException,
  BankSyncWriterService,
} from "./bank-sync-writer.service";
import { BankSyncSelectionRefusedException } from "./bank-sync-selection";
import {
  ACCOUNT_ID,
  BANK_ACCOUNT_ID,
  bankAccountRow,
  bankTransaction,
  CONNECTION_ID,
  connectionRow,
  fakeProvider,
  fakeRegistry,
  OTHER_USER_ID,
  USER_ID,
} from "./bank-sync-testing";
import { BankSyncAccount } from "./entities/bank-sync-account.entity";
import { BankSyncConnection } from "./entities/bank-sync-connection.entity";
import {
  BankSyncProviderError,
  BankSyncProviderErrorKind,
} from "./providers/bank-sync-provider.errors";
import { BankSyncProviderRegistry } from "./providers/bank-sync-provider.registry";

jest.mock("../loan-installments/reprice-template", () => ({
  repriceSettledLoanTemplates: jest.fn().mockResolvedValue(undefined),
}));
jest.mock("../common/db/scoped-db", () =>
  jest.requireActual("../test-helpers/scoped-db-testing").scopedDbMockModule(),
);

/** Fake `Date` only: a fake `nextTick` or timer would deadlock the awaits below. */
const NOW = new Date("2026-09-30T12:00:00.000Z");
function pinClock() {
  jest.useFakeTimers({
    now: NOW,
    doNotFake: [
      "nextTick",
      "queueMicrotask",
      "setImmediate",
      "clearImmediate",
      "setInterval",
      "clearInterval",
      "setTimeout",
      "clearTimeout",
      "hrtime",
      "performance",
    ],
  });
}

describe("syncWindow", () => {
  const today = "2026-09-30";

  it("starts at the cut-off before the first success", () => {
    expect(
      syncWindow({ syncFromDate: "2026-08-01", lastSuccessAt: null }, today),
    ).toEqual({ dateFrom: "2026-08-01", dateTo: today });
  });

  it("starts a week before the last success when that is later than the cut-off", () => {
    expect(
      syncWindow(
        {
          syncFromDate: "2026-08-01",
          lastSuccessAt: new Date("2026-09-20T23:59:00.000Z"),
        },
        today,
      ),
    ).toEqual({ dateFrom: "2026-09-13", dateTo: today });
  });

  it("never starts before the cut-off", () => {
    expect(
      syncWindow(
        {
          syncFromDate: "2026-09-19",
          lastSuccessAt: new Date("2026-09-20T00:00:00.000Z"),
        },
        today,
      ).dateFrom,
    ).toBe("2026-09-19");
  });

  it("clamps a future cut-off to today so the request is never inverted", () => {
    expect(
      syncWindow({ syncFromDate: "2026-12-01", lastSuccessAt: null }, today),
    ).toEqual({ dateFrom: today, dateTo: today });
  });

  it("starts today for a link with no cut-off", () => {
    expect(
      syncWindow({ syncFromDate: null, lastSuccessAt: null }, today).dateFrom,
    ).toBe(today);
  });
});

describe("normalizeBankBalance", () => {
  it("is null when the bank reported none", () => {
    expect(normalizeBankBalance(null)).toBeNull();
  });

  it("rounds to money precision and upper-cases the currency", () => {
    expect(
      normalizeBankBalance({
        amount: " -1234.56789 ",
        currencyCode: "pln",
        referenceDate: "2026-09-29",
        balanceType: "CLBD",
      }),
    ).toEqual({
      amount: -1234.5679,
      currencyCode: "PLN",
      referenceDate: "2026-09-29",
    });
  });

  it("keeps a zero balance: zero is a fact, unlike a missing one", () => {
    expect(
      normalizeBankBalance({
        amount: "0",
        currencyCode: "PLN",
        referenceDate: null,
        balanceType: null,
      })?.amount,
    ).toBe(0);
  });

  it.each(["abc", "1,5", "", "1e3", "99999999999999999"])(
    "treats the amount %p as not reported",
    (amount) => {
      expect(
        normalizeBankBalance({
          amount,
          currencyCode: "PLN",
          referenceDate: null,
          balanceType: null,
        }),
      ).toBeNull();
    },
  );

  it("treats a currency that is not three letters as not reported", () => {
    expect(
      normalizeBankBalance({
        amount: "1",
        currencyCode: "PL",
        referenceDate: null,
        balanceType: null,
      }),
    ).toBeNull();
  });

  it("drops a reference date that is not a calendar day", () => {
    expect(
      normalizeBankBalance({
        amount: "1",
        currencyCode: "PLN",
        referenceDate: "2026-02-30",
        balanceType: null,
      })?.referenceDate,
    ).toBeNull();
  });
});

describe("BankSyncService", () => {
  const provider = fakeProvider();
  const registry = fakeRegistry(provider);
  const credentials: jest.Mocked<
    Pick<BankSyncCredentialsService, "resolveCredentials">
  > = { resolveCredentials: jest.fn() };
  const writer: jest.Mocked<
    Pick<BankSyncWriterService, "write" | "dispatchAfterCommit">
  > = {
    write: jest.fn(),
    dispatchAfterCommit: jest.fn(),
  };
  const previewer: jest.Mocked<Pick<BankSyncPreviewService, "build">> = {
    build: jest.fn(),
  };
  const downloads: jest.Mocked<Pick<BankSyncDownloadsService, "record">> = {
    record: jest.fn(),
  };
  const jobClaims = createJobClaimMock();
  const netWorth: jest.Mocked<Pick<NetWorthService, "triggerDebouncedRecalc">> =
    { triggerDebouncedRecalc: jest.fn() };
  const rateHistoryCatchUp: jest.Mocked<
    Pick<RateHistoryCatchUpService, "start">
  > = { start: jest.fn() };
  // Records whether a read ran inside `withStoredReads`: only a preview and
  // its confirmation may be answered from a stored download (issue #3134).
  let readsMayReuse = false;
  const readReuse: boolean[] = [];
  const simplefin: jest.Mocked<
    Pick<SimplefinProvider, "withStoredReads" | "withReadContext">
  > = {
    withStoredReads: jest.fn(),
    withReadContext: jest.fn(),
  };
  const linkRepo = { findOne: jest.fn(), find: jest.fn(), save: jest.fn() };
  const connectionRepo = { findOne: jest.fn(), find: jest.fn() };
  const accountRepo = { findOne: jest.fn() };
  const { manager, dataSource } = createScopedDbMocks([
    [BankSyncAccount, linkRepo],
    [BankSyncConnection, connectionRepo],
    [Account, accountRepo],
  ]);

  const CREDS = { applicationId: "app-1", privateKeyPem: "PEM" };
  const OTHER_ACCOUNT_ID = "a0a0a0a0-0000-4000-8000-000000000002";

  let service: BankSyncService;

  const account = (over: Partial<Account> = {}): Account =>
    ({
      id: ACCOUNT_ID,
      userId: USER_ID,
      currencyCode: "PLN",
      isClosed: false,
      accountSubType: null,
      ...over,
    }) as Account;

  const statements = (needle: string) =>
    manager.query.mock.calls.filter((call) => String(call[0]).includes(needle));

  beforeEach(async () => {
    pinClock();
    jest.clearAllMocks();
    credentials.resolveCredentials.mockResolvedValue(CREDS);
    jobClaims.claimLease.mockResolvedValue(TEST_LEASE_TOKEN);
    linkRepo.findOne.mockResolvedValue(bankAccountRow());
    linkRepo.find.mockResolvedValue([]);
    linkRepo.save.mockImplementation(async (row: unknown) => row);
    connectionRepo.findOne.mockResolvedValue(connectionRow());
    accountRepo.findOne.mockResolvedValue(account());
    manager.query.mockResolvedValue([]);
    readsMayReuse = false;
    readReuse.length = 0;
    simplefin.withStoredReads.mockImplementation(async (run) => {
      readsMayReuse = true;
      try {
        return await run();
      } finally {
        readsMayReuse = false;
      }
    });
    simplefin.withReadContext.mockImplementation((_user, _ids, run) => run());
    provider.fetchTransactions.mockImplementation(async () => {
      readReuse.push(readsMayReuse);
      return [];
    });
    provider.fetchBalance.mockResolvedValue(null);
    writer.write.mockResolvedValue({
      imported: 0,
      skipped: 0,
      excluded: 0,
      merged: 0,
      kept: 0,
      replaced: 0,
      heldDuplicates: 0,
      newlyHeldDuplicates: 0,
      touchedSecurityIds: [],
      affectedAccountIds: [],
      settledScheduleIds: [],
      writtenDates: [],
    });

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        BankSyncService,
        { provide: DataSource, useValue: dataSource },
        { provide: BankSyncCredentialsService, useValue: credentials },
        { provide: BankSyncProviderRegistry, useValue: registry },
        { provide: BankSyncWriterService, useValue: writer },
        { provide: BankSyncPreviewService, useValue: previewer },
        { provide: BankSyncDownloadsService, useValue: downloads },
        { provide: JobClaimService, useValue: jobClaims },
        { provide: NetWorthService, useValue: netWorth },
        { provide: RateHistoryCatchUpService, useValue: rateHistoryCatchUp },
        { provide: SimplefinProvider, useValue: simplefin },
      ],
    }).compile();
    service = module.get(BankSyncService);
    // Expected failures are logged by design; keep the run quiet.
    jest.spyOn(service["logger"], "warn").mockImplementation(() => undefined);
    jest.spyOn(service["logger"], "error").mockImplementation(() => undefined);
    jest.spyOn(service["logger"], "log").mockImplementation(() => undefined);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  describe("linkAccount", () => {
    const link = (
      dto: { accountId: string | null; syncFromDate?: string | null },
      userId = USER_ID,
    ) => service.linkAccount(userId, BANK_ACCOUNT_ID, dto);

    beforeEach(() => {
      linkRepo.findOne.mockResolvedValue(
        bankAccountRow({ accountId: null, syncFromDate: null }),
      );
      manager.query.mockImplementation(async (sql: string) =>
        String(sql).includes("MAX(t.transaction_date)")
          ? [{ newest: null }]
          : [],
      );
    });

    const newestTransaction = (newest: string | null) =>
      manager.query.mockImplementation(async (sql: string) =>
        String(sql).includes("MAX(t.transaction_date)") ? [{ newest }] : [],
      );

    it("is 404 for a bank account that is not the caller's", async () => {
      linkRepo.findOne.mockResolvedValue(null);
      await expect(
        link({ accountId: ACCOUNT_ID }, OTHER_USER_ID),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(linkRepo.findOne).toHaveBeenCalledWith({
        where: { id: BANK_ACCOUNT_ID, userId: OTHER_USER_ID },
        lock: { mode: "pessimistic_write" },
      });
      expect(linkRepo.save).not.toHaveBeenCalled();
    });

    it("links, defaulting the cut-off to DEFAULT_CUTOFF_LOOKBACK_DAYS ago for an empty account", async () => {
      const view = await link({ accountId: ACCOUNT_ID });
      expect(view.accountId).toBe(ACCOUNT_ID);
      expect(view.syncFromDate).toBe("2026-07-03");
    });

    it("defaults the cut-off to the day after the newest transaction", async () => {
      newestTransaction("2026-09-10");
      expect((await link({ accountId: ACCOUNT_ID })).syncFromDate).toBe(
        "2026-09-11",
      );
    });

    it("counts only rows that move money: the default reads the shared ledger predicate", async () => {
      await link({ accountId: ACCOUNT_ID });
      const [sql, params] = statements("MAX(t.transaction_date)")[0];
      expect(String(sql)).toContain("status != 'VOID'");
      expect(String(sql)).toContain("parent_transaction_id IS NULL");
      expect(params).toEqual([ACCOUNT_ID, USER_ID]);
    });

    it("caps a default that a future-dated row would push past today", async () => {
      newestTransaction("2026-12-24");
      expect((await link({ accountId: ACCOUNT_ID })).syncFromDate).toBe(
        "2026-09-30",
      );
    });

    it("honours the cut-off the user chose", async () => {
      expect(
        (await link({ accountId: ACCOUNT_ID, syncFromDate: "2026-01-15" }))
          .syncFromDate,
      ).toBe("2026-01-15");
    });

    it("treats a blank or null date as not chosen", async () => {
      expect(
        (await link({ accountId: ACCOUNT_ID, syncFromDate: "" })).syncFromDate,
      ).toBe("2026-07-03");
      expect(
        (await link({ accountId: ACCOUNT_ID, syncFromDate: null }))
          .syncFromDate,
      ).toBe("2026-07-03");
    });

    it("unlinks without touching the accounts table", async () => {
      linkRepo.findOne.mockResolvedValue(bankAccountRow());
      const view = await link({ accountId: null });
      expect(view.accountId).toBeNull();
      expect(accountRepo.findOne).not.toHaveBeenCalled();
    });

    it("refuses an account the caller does not own, writing nothing", async () => {
      accountRepo.findOne.mockResolvedValue(null);
      await expect(
        link({ accountId: OTHER_ACCOUNT_ID }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(accountRepo.findOne).toHaveBeenCalledWith({
        where: { id: OTHER_ACCOUNT_ID, userId: USER_ID },
      });
      expect(linkRepo.save).not.toHaveBeenCalled();
    });

    it("refuses a closed account", async () => {
      accountRepo.findOne.mockResolvedValue(account({ isClosed: true }));
      await expect(link({ accountId: ACCOUNT_ID })).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(linkRepo.save).not.toHaveBeenCalled();
    });

    it("refuses an investment brokerage account", async () => {
      accountRepo.findOne.mockResolvedValue(
        account({ accountSubType: AccountSubType.INVESTMENT_BROKERAGE }),
      );
      await expect(link({ accountId: ACCOUNT_ID })).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(linkRepo.save).not.toHaveBeenCalled();
    });

    it("refuses a CRYPTO wallet (crypto-accounts spec decision 7)", async () => {
      accountRepo.findOne.mockResolvedValue(
        account({ accountType: AccountType.CRYPTO }),
      );
      await expect(link({ accountId: ACCOUNT_ID })).rejects.toThrow(
        /cryptocurrency wallet cannot receive bank transactions/,
      );
      expect(linkRepo.save).not.toHaveBeenCalled();
    });

    it("refuses an account whose currency differs from the bank account's known currency", async () => {
      accountRepo.findOne.mockResolvedValue(account({ currencyCode: "EUR" }));
      await expect(link({ accountId: ACCOUNT_ID })).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(linkRepo.save).not.toHaveBeenCalled();
    });

    it("links across currency spellings, and when the bank account's currency is unknown", async () => {
      accountRepo.findOne.mockResolvedValue(account({ currencyCode: "pln" }));
      await expect(link({ accountId: ACCOUNT_ID })).resolves.toBeDefined();

      linkRepo.findOne.mockResolvedValue(
        bankAccountRow({
          accountId: null,
          syncFromDate: null,
          currencyCode: null,
        }),
      );
      accountRepo.findOne.mockResolvedValue(account({ currencyCode: "EUR" }));
      await expect(link({ accountId: ACCOUNT_ID })).resolves.toBeDefined();
    });

    it("refuses an account already linked to another bank account", async () => {
      manager.query.mockImplementation(async (sql: string) =>
        String(sql).includes("SELECT 1 FROM bank_sync_accounts")
          ? [{ "?column?": 1 }]
          : [],
      );
      await expect(link({ accountId: ACCOUNT_ID })).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(linkRepo.save).not.toHaveBeenCalled();
    });

    it("translates the partial unique index violation into the same 400", async () => {
      linkRepo.save.mockRejectedValue(
        Object.assign(new Error("duplicate key"), {
          driverError: { code: "23505" },
        }),
      );
      const error = await link({ accountId: ACCOUNT_ID }).catch(
        (e: unknown) => e,
      );
      expect(error).toBeInstanceOf(BadRequestException);
      expect((error as BadRequestException).message).toMatch(/already linked/i);
    });

    it("rethrows any other write failure", async () => {
      linkRepo.save.mockRejectedValue(new Error("connection reset"));
      await expect(link({ accountId: ACCOUNT_ID })).rejects.toThrow(
        "connection reset",
      );
    });

    describe("what a changed mapping forgets", () => {
      const synced = () =>
        bankAccountRow({
          lastSuccessAt: new Date("2026-09-20T00:00:00.000Z"),
          lastSyncedAt: new Date("2026-09-20T00:00:00.000Z"),
          lastSyncStatus: "succeeded",
          lastImportedCount: 5,
          lastSkippedCount: 2,
          lastRefusedCount: 1,
          waitingRowCount: 2,
        });
      /** The bank accounts whose waiting rows were cleared. */
      const clearedWaitingRows = () =>
        manager.query.mock.calls
          .filter((call) =>
            String(call[0]).includes("DELETE FROM bank_sync_waiting_rows"),
          )
          .map((call) => call[1]);

      /** The bank accounts whose list of the last download was deleted. */
      const clearedDownloads = () =>
        statements("DELETE FROM bank_sync_last_downloads").map(
          (call) => call[1],
        );

      it("deletes the list of the last download with an unlink or another account, and keeps it when only the cut-off moves", async () => {
        linkRepo.findOne.mockResolvedValue(synced());
        await link({ accountId: ACCOUNT_ID, syncFromDate: "2026-01-01" });
        expect(clearedDownloads()).toEqual([]);

        accountRepo.findOne.mockResolvedValue(
          account({ id: OTHER_ACCOUNT_ID }),
        );
        await link({ accountId: OTHER_ACCOUNT_ID });
        expect(clearedDownloads()).toEqual([[BANK_ACCOUNT_ID, USER_ID]]);
        await link({ accountId: null });
        expect(clearedDownloads()).toHaveLength(2);
      });

      it("forgets the last success when the Monize account changes, so the window starts at the cut-off", async () => {
        const row = synced();
        linkRepo.findOne.mockResolvedValue(row);
        accountRepo.findOne.mockResolvedValue(
          account({ id: OTHER_ACCOUNT_ID }),
        );
        await link({ accountId: OTHER_ACCOUNT_ID });
        expect(row).toMatchObject({
          accountId: OTHER_ACCOUNT_ID,
          lastSuccessAt: null,
          lastSyncedAt: null,
          lastSyncStatus: null,
          lastImportedCount: 0,
          waitingRowCount: 0,
        });
        expect(clearedWaitingRows()).toEqual([[BANK_ACCOUNT_ID, USER_ID]]);
      });

      it("forgets it when the cut-off moves, so an earlier date is read", async () => {
        const row = synced();
        linkRepo.findOne.mockResolvedValue(row);
        await link({ accountId: ACCOUNT_ID, syncFromDate: "2026-01-01" });
        expect(row.syncFromDate).toBe("2026-01-01");
        expect(row.lastSuccessAt).toBeNull();
        expect(row.waitingRowCount).toBe(0);
        expect(clearedWaitingRows()).toHaveLength(1);
      });

      it("keeps everything when the same account and the same date are sent again", async () => {
        const row = synced();
        linkRepo.findOne.mockResolvedValue(row);
        await link({ accountId: ACCOUNT_ID, syncFromDate: row.syncFromDate });
        await link({ accountId: ACCOUNT_ID });
        expect(row.waitingRowCount).toBe(2);
        expect(clearedWaitingRows()).toEqual([]);
        expect(row.lastSuccessAt).toEqual(new Date("2026-09-20T00:00:00.000Z"));
        expect(row.lastImportedCount).toBe(5);
        expect(row.syncFromDate).toBe("2026-08-01");
      });
    });
  });

  describe("syncAccount", () => {
    const sync = (
      psu: { ipAddress: string; userAgent: string } | null = null,
    ) => service.syncAccount(USER_ID, BANK_ACCOUNT_ID, psu);

    it("reprices the schedules a settlement rule claimed on, after the write has committed", async () => {
      provider.fetchTransactions.mockResolvedValue([
        bankTransaction({ entryReference: "ref-1" }),
      ]);
      const order: string[] = [];
      writer.write.mockImplementation(async () => {
        order.push("write");
        return {
          imported: 1,
          skipped: 0,
          excluded: 0,
          merged: 0,
          kept: 0,
          replaced: 0,
          heldDuplicates: 0,
          newlyHeldDuplicates: 0,
          touchedSecurityIds: [],
          affectedAccountIds: [],
          settledScheduleIds: ["st-loan"],
          writtenDates: [],
        };
      });
      (repriceSettledLoanTemplates as jest.Mock).mockImplementation(
        async () => {
          order.push("reprice");
        },
      );

      await sync();

      expect(repriceSettledLoanTemplates).toHaveBeenCalledWith(
        expect.anything(),
        ["st-loan"],
      );
      expect(order).toEqual(["write", "reprice"]);
    });

    it("dispatches the net-worth recompute for every account a rule moved money into, after the write, and the synced account once (INV-CACHE-001)", async () => {
      provider.fetchTransactions.mockResolvedValue([
        bankTransaction({ entryReference: "ref-1" }),
      ]);
      const order: string[] = [];
      writer.write.mockImplementation(async () => {
        order.push("write");
        return {
          imported: 1,
          skipped: 0,
          excluded: 0,
          merged: 0,
          kept: 0,
          replaced: 0,
          heldDuplicates: 0,
          newlyHeldDuplicates: 0,
          touchedSecurityIds: [],
          affectedAccountIds: ["loan-1", ACCOUNT_ID, "loan-1"],
          settledScheduleIds: [],
          writtenDates: [],
        };
      });
      netWorth.triggerDebouncedRecalc.mockImplementation((accountId) => {
        order.push(`recalc:${accountId}`);
      });

      await sync();

      expect(order).toEqual(["write", `recalc:${ACCOUNT_ID}`, "recalc:loan-1"]);
      expect(netWorth.triggerDebouncedRecalc).toHaveBeenCalledWith(
        "loan-1",
        USER_ID,
      );
    });

    it("reads the bank, plans, writes once and reports the result", async () => {
      provider.fetchTransactions.mockResolvedValue([
        bankTransaction({ entryReference: "ref-1" }),
        bankTransaction({ entryReference: "ref-2", currencyCode: "EUR" }),
        bankTransaction({ entryReference: "ref-3", booked: false }),
        bankTransaction({ entryReference: "ref-4", bookingDate: "2026-07-01" }),
      ]);
      provider.fetchBalance.mockResolvedValue({
        amount: "1500.5",
        currencyCode: "PLN",
        referenceDate: "2026-09-29",
        balanceType: "CLBD",
      });
      writer.write.mockResolvedValue({
        imported: 1,
        skipped: 0,
        excluded: 0,
        merged: 0,
        kept: 0,
        replaced: 0,
        heldDuplicates: 0,
        newlyHeldDuplicates: 0,
        touchedSecurityIds: [],
        affectedAccountIds: [],
        settledScheduleIds: [],
        writtenDates: [],
      });

      const result = await sync();

      expect(result).toEqual({
        bankAccountId: BANK_ACCOUNT_ID,
        imported: 1,
        skipped: 0,
        excluded: 0,
        merged: 0,
        kept: 0,
        replaced: 0,
        heldDuplicates: 0,
        newlyHeldDuplicates: 0,
        refused: {
          missing_identity: 0,
          missing_date: 0,
          future_date: 0,
          invalid_amount: 0,
          unknown_direction: 0,
          currency_mismatch: 1,
        },
        pending: 1,
        beforeCutoff: 1,
        bankBalance: {
          amount: "1500.5000",
          currencyCode: "PLN",
          referenceDate: "2026-09-29",
        },
      });
      expect(writer.write).toHaveBeenCalledTimes(1);
      const written = writer.write.mock.calls[0][0];
      expect(written).toMatchObject({
        userId: USER_ID,
        bankAccountId: BANK_ACCOUNT_ID,
        accountId: ACCOUNT_ID,
        // The cut-off read at step 1, for the write to compare under its lock.
        plannedSyncFromDate: "2026-08-01",
        plannedCurrencyCode: "PLN",
        balance: { amount: 1500.5, currencyCode: "PLN" },
      });
      // Only the booked, in-currency, in-window row is planned.
      expect(written.plan.planned.map((p) => p.externalKey)).toEqual([
        "ref:ref-1|2026-09-10|-12.3400:0",
      ]);
    });

    it("asks the bank for the window from the cut-off to today, forwarding the PSU context", async () => {
      const psu = { ipAddress: "203.0.113.4", userAgent: "Mozilla/5.0" };
      await sync(psu);
      expect(provider.fetchTransactions).toHaveBeenCalledWith(
        CREDS,
        "ext-1",
        { dateFrom: "2026-08-01", dateTo: "2026-09-30" },
        psu,
      );
      expect(provider.fetchBalance).toHaveBeenCalledWith(CREDS, "ext-1", psu);
    });

    it("sends no PSU context for the unattended daily sync", async () => {
      await sync(null);
      expect(provider.fetchTransactions.mock.calls[0][3]).toBeNull();
    });

    it("re-reads a week before the last success", async () => {
      linkRepo.findOne.mockResolvedValue(
        bankAccountRow({ lastSuccessAt: new Date("2026-09-25T08:00:00.000Z") }),
      );
      await sync();
      expect(provider.fetchTransactions.mock.calls[0][2]).toEqual({
        dateFrom: "2026-09-18",
        dateTo: "2026-09-30",
      });
    });

    it("takes the lease before it talks to the bank and gives it back after", async () => {
      const order: string[] = [];
      jobClaims.claimLease.mockImplementation(async () => {
        order.push("lease");
        return TEST_LEASE_TOKEN;
      });
      provider.fetchTransactions.mockImplementation(async () => {
        order.push("fetch");
        return [];
      });
      writer.write.mockImplementation(async () => {
        order.push("write");
        return {
          imported: 0,
          skipped: 0,
          excluded: 0,
          merged: 0,
          kept: 0,
          replaced: 0,
          heldDuplicates: 0,
          newlyHeldDuplicates: 0,
          touchedSecurityIds: [],
          affectedAccountIds: [],
          settledScheduleIds: [],
          writtenDates: [],
        };
      });
      jobClaims.releaseLease.mockImplementation(async () => {
        order.push("release");
      });

      await sync();

      expect(order).toEqual(["lease", "fetch", "write", "release"]);
      expect(jobClaims.claimLease).toHaveBeenCalledWith(
        "bank_sync_account",
        USER_ID,
        BANK_ACCOUNT_ID,
        30 * 60 * 1000,
      );
      expect(jobClaims.releaseLease).toHaveBeenCalledWith(
        "bank_sync_account",
        USER_ID,
        BANK_ACCOUNT_ID,
        TEST_LEASE_TOKEN,
      );
    });

    it("asks nothing of the bank inside a transaction", async () => {
      let open = 0;
      dataSource.transaction.mockImplementation(
        async (fn: (m: unknown) => Promise<unknown>) => {
          open += 1;
          try {
            return await fn(manager);
          } finally {
            open -= 1;
          }
        },
      );
      const seen: number[] = [];
      provider.fetchTransactions.mockImplementation(async () => {
        seen.push(open);
        return [];
      });
      provider.fetchBalance.mockImplementation(async () => {
        seen.push(open);
        return null;
      });
      await sync();
      expect(seen).toEqual([0, 0]);
    });

    it("drops the derived balance state after the commit, only when something was created", async () => {
      writer.write.mockResolvedValue({
        imported: 2,
        skipped: 0,
        excluded: 0,
        merged: 0,
        kept: 0,
        replaced: 0,
        heldDuplicates: 0,
        newlyHeldDuplicates: 0,
        touchedSecurityIds: [],
        affectedAccountIds: [],
        settledScheduleIds: [],
        writtenDates: [],
      });
      await sync();
      expect(netWorth.triggerDebouncedRecalc).toHaveBeenCalledWith(
        ACCOUNT_ID,
        USER_ID,
      );

      netWorth.triggerDebouncedRecalc.mockClear();
      writer.write.mockResolvedValue({
        imported: 0,
        skipped: 3,
        excluded: 0,
        merged: 0,
        kept: 0,
        replaced: 0,
        heldDuplicates: 0,
        newlyHeldDuplicates: 0,
        touchedSecurityIds: [],
        affectedAccountIds: [],
        settledScheduleIds: [],
        writtenDates: [],
      });
      await sync();
      expect(netWorth.triggerDebouncedRecalc).not.toHaveBeenCalled();
    });

    it("pulls the rate history the synced rows reach back to, after the write, as an import does", async () => {
      const order: string[] = [];
      writer.write.mockImplementation(async () => {
        order.push("write");
        return {
          imported: 2,
          skipped: 0,
          excluded: 0,
          merged: 0,
          kept: 0,
          replaced: 0,
          heldDuplicates: 0,
          newlyHeldDuplicates: 0,
          touchedSecurityIds: [],
          affectedAccountIds: ["loan-1", ACCOUNT_ID, "loan-1"],
          settledScheduleIds: [],
          writtenDates: [],
        };
      });
      rateHistoryCatchUp.start.mockImplementation(() => {
        order.push("catch-up");
      });

      await sync();

      expect(order).toEqual(["write", "catch-up"]);
      expect(rateHistoryCatchUp.start).toHaveBeenCalledTimes(1);
      const [userId, accountIds, label, onStored] =
        rateHistoryCatchUp.start.mock.calls[0];
      expect(userId).toBe(USER_ID);
      expect(accountIds).toEqual([ACCOUNT_ID, "loan-1"]);
      expect(label).toBe("Post-sync");

      // Rates that landed re-dispatch the snapshots converted without them.
      netWorth.triggerDebouncedRecalc.mockClear();
      onStored();
      expect(netWorth.triggerDebouncedRecalc).toHaveBeenCalledWith(
        ACCOUNT_ID,
        USER_ID,
      );
      expect(netWorth.triggerDebouncedRecalc).toHaveBeenCalledWith(
        "loan-1",
        USER_ID,
      );
    });

    it("pulls no rate history when the sync wrote nothing new", async () => {
      writer.write.mockResolvedValue({
        imported: 0,
        skipped: 3,
        excluded: 0,
        merged: 0,
        kept: 0,
        replaced: 0,
        heldDuplicates: 0,
        newlyHeldDuplicates: 0,
        touchedSecurityIds: [],
        affectedAccountIds: [],
        settledScheduleIds: [],
        writtenDates: [],
      });

      await sync();

      expect(rateHistoryCatchUp.start).not.toHaveBeenCalled();
    });

    it("does not recompute after a failed write", async () => {
      writer.write.mockRejectedValue(new Error("boom"));
      await expect(sync()).rejects.toThrow("boom");
      expect(netWorth.triggerDebouncedRecalc).not.toHaveBeenCalled();
      expect(rateHistoryCatchUp.start).not.toHaveBeenCalled();
    });

    it("leaves the stored balance alone when the balance read fails, and says the sync succeeded", async () => {
      provider.fetchBalance.mockRejectedValue(
        new BankSyncProviderError("unavailable", "balance endpoint down"),
      );
      const result = await sync();
      expect(result.bankBalance).toBeNull();
      expect(result).not.toHaveProperty("balanceFailure");
      expect(service["logger"].warn).toHaveBeenCalledWith(
        expect.stringContaining(
          "could not be read: unavailable: balance endpoint down",
        ),
      );
      expect(service["logger"].warn).toHaveBeenCalledWith(
        expect.stringContaining(BANK_ACCOUNT_ID),
      );
      expect(writer.write.mock.calls[0][0].balance).toBeNull();
    });

    it("treats an unusable balance as not reported", async () => {
      provider.fetchBalance.mockResolvedValue({
        amount: "n/a",
        currencyCode: "PLN",
        referenceDate: null,
        balanceType: null,
      });
      expect((await sync()).bankBalance).toBeNull();
    });

    describe("refusals before the bank is asked", () => {
      const nothingAsked = () => {
        expect(jobClaims.claimLease).not.toHaveBeenCalled();
        expect(provider.fetchTransactions).not.toHaveBeenCalled();
        expect(writer.write).not.toHaveBeenCalled();
      };

      it("is 404 for a bank account that is not the caller's", async () => {
        linkRepo.findOne.mockResolvedValue(null);
        await expect(
          service.syncAccount(OTHER_USER_ID, BANK_ACCOUNT_ID, null),
        ).rejects.toBeInstanceOf(NotFoundException);
        nothingAsked();
      });

      it("is 409 for an unlinked bank account", async () => {
        linkRepo.findOne.mockResolvedValue(bankAccountRow({ accountId: null }));
        await expect(sync()).rejects.toBeInstanceOf(ConflictException);
        nothingAsked();
      });

      it("is 409 when the linked Monize account is gone", async () => {
        accountRepo.findOne.mockResolvedValue(null);
        await expect(sync()).rejects.toBeInstanceOf(ConflictException);
        nothingAsked();
      });

      it("is 404 when the connection is gone", async () => {
        connectionRepo.findOne.mockResolvedValue(null);
        await expect(sync()).rejects.toBeInstanceOf(NotFoundException);
        nothingAsked();
      });

      it.each(["pending", "expired", "revoked", "failed"] as const)(
        "refuses a %s connection, recording it on the bank account",
        async (status) => {
          connectionRepo.findOne.mockResolvedValue(connectionRow({ status }));
          await expect(sync()).rejects.toBeInstanceOf(ConflictException);
          nothingAsked();
          expect(statements("last_sync_status = 'failed'")).toHaveLength(1);
        },
      );

      it("marks a lapsed consent expired in the same transaction as the read, and asks to renew it", async () => {
        connectionRepo.findOne.mockResolvedValue(
          connectionRow({ validUntil: new Date("2026-09-30T11:59:59.000Z") }),
        );

        const error = await sync().catch((e: unknown) => e);

        expect(error).toBeInstanceOf(ConflictException);
        expect((error as ConflictException).message).toMatch(/renew/i);
        const expire = statements("SET status = 'expired'")[0];
        expect(String(expire[0])).toContain("status = 'active'");
        expect(expire[1]).toEqual([CONNECTION_ID, USER_ID]);
        nothingAsked();
      });

      it("refuses a closed account and an investment brokerage account", async () => {
        accountRepo.findOne.mockResolvedValue(account({ isClosed: true }));
        await expect(sync()).rejects.toBeInstanceOf(BadRequestException);
        accountRepo.findOne.mockResolvedValue(
          account({ accountSubType: AccountSubType.INVESTMENT_BROKERAGE }),
        );
        await expect(sync()).rejects.toBeInstanceOf(BadRequestException);
        nothingAsked();
      });

      it("refuses a CRYPTO wallet linked before it was re-typed", async () => {
        accountRepo.findOne.mockResolvedValue(
          account({ accountType: AccountType.CRYPTO }),
        );
        await expect(sync()).rejects.toThrow(
          /cryptocurrency wallet cannot receive bank transactions/,
        );
        nothingAsked();
      });

      it("records a credentials failure and never takes the lease", async () => {
        credentials.resolveCredentials.mockRejectedValue(
          new BadRequestException("Enter your credentials"),
        );
        await expect(sync()).rejects.toBeInstanceOf(BadRequestException);
        nothingAsked();
        const failed = statements("last_sync_status = 'failed'")[0];
        expect(failed[1]).toEqual([
          BANK_ACCOUNT_ID,
          USER_ID,
          "Enter your credentials",
        ]);
      });
    });

    describe("the lease", () => {
      it("is a 409 when another sync of the account holds it, and asks nothing of the bank", async () => {
        jobClaims.claimLease.mockResolvedValue(null);

        const error = await sync().catch((e: unknown) => e);

        expect(error).toBeInstanceOf(ConflictException);
        expect(error).toBeInstanceOf(BankSyncAlreadyRunningException);
        expect((error as ConflictException).message).toMatch(
          /already running/i,
        );
        expect(provider.fetchTransactions).not.toHaveBeenCalled();
        expect(writer.write).not.toHaveBeenCalled();
        // Not a failure of the account, and not ours to release.
        expect(statements("last_sync_status = 'failed'")).toHaveLength(0);
        expect(jobClaims.releaseLease).not.toHaveBeenCalled();
      });

      it("does not mask the result when the release fails", async () => {
        jobClaims.releaseLease.mockRejectedValue(new Error("db gone"));
        await expect(sync()).resolves.toMatchObject({ imported: 0 });
      });
    });

    describe("a failure after the lease", () => {
      const cases: Array<[BankSyncProviderErrorKind, number]> = [
        ["unauthorized", 400],
        ["session_expired", 409],
        ["rate_limited", 429],
        ["bad_request", 400],
        ["unavailable", 503],
        ["invalid_response", 502],
      ];

      it.each(cases)(
        "maps a %s provider failure to HTTP %i, records it and releases the lease",
        async (kind, status) => {
          provider.fetchTransactions.mockRejectedValue(
            new BankSyncProviderError(kind, `provider said ${kind}`, 500),
          );

          const error = await sync().catch((e: unknown) => e);

          expect((error as HttpException).getStatus()).toBe(status);
          const failed = statements("last_sync_status = 'failed'")[0];
          expect(failed[1]).toEqual([
            BANK_ACCOUNT_ID,
            USER_ID,
            `provider said ${kind}`,
          ]);
          expect(jobClaims.releaseLease).toHaveBeenCalledTimes(1);
          expect(writer.write).not.toHaveBeenCalled();
        },
      );

      it("marks the connection expired only when the provider says the consent is gone", async () => {
        provider.fetchTransactions.mockRejectedValue(
          new BankSyncProviderError("session_expired", "HTTP 401", 401),
        );
        await expect(sync()).rejects.toBeInstanceOf(ConflictException);
        const expire = statements("SET status = 'expired', last_error")[0];
        expect(String(expire[0])).toContain("status = 'active'");
        expect(expire[1]).toEqual([CONNECTION_ID, USER_ID, "HTTP 401"]);

        manager.query.mockClear();
        provider.fetchTransactions.mockRejectedValue(
          new BankSyncProviderError("unavailable", "down"),
        );
        await expect(sync()).rejects.toBeDefined();
        expect(statements("SET status = 'expired'")).toHaveLength(0);
      });

      it("records a refusal from the write and raises it, leaving the lease released", async () => {
        writer.write.mockRejectedValue(
          new ConflictException("linked to a different account"),
        );
        await expect(sync()).rejects.toBeInstanceOf(ConflictException);
        expect(statements("last_sync_status = 'failed'")[0][1]).toEqual([
          BANK_ACCOUNT_ID,
          USER_ID,
          "linked to a different account",
        ]);
        expect(jobClaims.releaseLease).toHaveBeenCalledTimes(1);
      });

      it("stores a fixed sentence, not the text, of an unexpected error", async () => {
        writer.write.mockRejectedValue(
          new Error("insert failed: password=hunter2"),
        );
        await expect(sync()).rejects.toThrow("hunter2");
        const stored = statements("last_sync_status = 'failed'")[0][1][2];
        expect(stored).not.toContain("hunter2");
      });

      it("still raises the original error when recording it fails", async () => {
        provider.fetchTransactions.mockRejectedValue(
          new BankSyncProviderError("unavailable", "down"),
        );
        manager.query.mockRejectedValue(new Error("db gone"));
        await expect(sync()).rejects.toBeInstanceOf(HttpException);
      });
    });
  });

  describe("linkDefaults", () => {
    const defaults = (accountId = ACCOUNT_ID, userId = USER_ID) =>
      service.linkDefaults(userId, BANK_ACCOUNT_ID, accountId);

    const newestTransaction = (newest: string | null) =>
      manager.query.mockImplementation(async (sql: string) =>
        String(sql).includes("MAX(t.transaction_date)") ? [{ newest }] : [],
      );

    it("answers the newest transaction and the day after it", async () => {
      newestTransaction("2026-09-10");
      await expect(defaults()).resolves.toEqual({
        newestTransactionDate: "2026-09-10",
        defaultSyncFromDate: "2026-09-11",
      });
    });

    it("answers no newest transaction and the lookback date for an empty account", async () => {
      newestTransaction(null);
      await expect(defaults()).resolves.toEqual({
        newestTransactionDate: null,
        defaultSyncFromDate: "2026-07-03",
      });
    });

    it("is the date a link without a chosen date gets: one definition", async () => {
      linkRepo.findOne.mockResolvedValue(
        bankAccountRow({ accountId: null, syncFromDate: null }),
      );
      newestTransaction("2026-09-10");
      const shown = await defaults();
      const linked = await service.linkAccount(USER_ID, BANK_ACCOUNT_ID, {
        accountId: ACCOUNT_ID,
      });
      expect(linked.syncFromDate).toBe(shown.defaultSyncFromDate);
    });

    it("writes nothing and reads only the caller's rows", async () => {
      newestTransaction("2026-09-10");
      await defaults();
      expect(linkRepo.save).not.toHaveBeenCalled();
      expect(linkRepo.findOne).toHaveBeenCalledWith({
        where: { id: BANK_ACCOUNT_ID, userId: USER_ID },
      });
      expect(accountRepo.findOne).toHaveBeenCalledWith({
        where: { id: ACCOUNT_ID, userId: USER_ID },
      });
      expect(statements("MAX(t.transaction_date)")[0][1]).toEqual([
        ACCOUNT_ID,
        USER_ID,
      ]);
    });

    it("is 404 for a bank account that is not the caller's", async () => {
      linkRepo.findOne.mockResolvedValue(null);
      await expect(defaults(ACCOUNT_ID, OTHER_USER_ID)).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(statements("MAX(t.transaction_date)")).toHaveLength(0);
    });

    it("is 400 for an account that is not the caller's", async () => {
      accountRepo.findOne.mockResolvedValue(null);
      await expect(defaults(OTHER_ACCOUNT_ID)).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(statements("MAX(t.transaction_date)")).toHaveLength(0);
    });
  });

  describe("previewAccount", () => {
    const PREVIEW = { planFingerprint: "f".repeat(64) } as never;
    const preview = (
      psu: { ipAddress: string; userAgent: string } | null = null,
    ) => service.previewAccount(USER_ID, BANK_ACCOUNT_ID, psu);

    beforeEach(() => {
      previewer.build.mockResolvedValue(PREVIEW);
    });

    it("plans exactly what a sync plans and hands it to the previewer, writing nothing", async () => {
      provider.fetchTransactions.mockResolvedValue([
        bankTransaction({ entryReference: "ref-1" }),
        bankTransaction({ entryReference: "ref-2", currencyCode: "EUR" }),
        bankTransaction({ entryReference: "ref-3", booked: false }),
        bankTransaction({ entryReference: "ref-4", bookingDate: "2026-07-01" }),
      ]);
      provider.fetchBalance.mockResolvedValue({
        amount: "1500.5",
        currencyCode: "PLN",
        referenceDate: "2026-09-29",
        balanceType: "CLBD",
      });

      await expect(preview()).resolves.toBe(PREVIEW);

      expect(writer.write).not.toHaveBeenCalled();
      expect(netWorth.triggerDebouncedRecalc).not.toHaveBeenCalled();
      const input = previewer.build.mock.calls[0][0];
      expect(input).toMatchObject({
        userId: USER_ID,
        bankAccountId: BANK_ACCOUNT_ID,
        accountId: ACCOUNT_ID,
        plannedSyncFromDate: "2026-08-01",
        plannedCurrencyCode: "PLN",
        balance: { amount: 1500.5, currencyCode: "PLN" },
      });
      expect(input.explained.plan.planned.map((p) => p.externalKey)).toEqual([
        "ref:ref-1|2026-09-10|-12.3400:0",
      ]);
      expect(input.explained.entries.map((e) => e.outcome)).toEqual([
        "planned",
        "refused",
        "pending",
        "before_cutoff",
      ]);
    });

    describe("the possible duplicates it found (issue #3486)", () => {
      const view = {
        currencyCode: "PLN",
        rows: [
          {
            outcome: "possible_duplicate",
            externalKey: "ref:held",
            transactionDate: "2026-09-10",
            amount: "-12.3400",
            payeeText: "Shop",
            description: null,
            referenceNumber: "R1",
          },
          {
            outcome: "new",
            externalKey: "ref:new",
            transactionDate: "2026-09-11",
            amount: "-5.0000",
            payeeText: null,
            description: null,
            referenceNumber: null,
          },
        ],
      } as never;
      const stored = () => statements("INSERT INTO bank_sync_waiting_rows");
      /** The database, with one of the rows waiting and one in the ledger. */
      const holding = (waitingKey: string | null, claimedKey: string | null) =>
        manager.query.mockImplementation(async (sql: unknown) => {
          const text = String(sql);
          if (text.includes("SELECT w.external_key"))
            return waitingKey === null ? [] : [{ external_key: waitingKey }];
          if (text.includes("SELECT external_key"))
            return claimedKey === null ? [] : [{ external_key: claimedKey }];
          return [];
        });

      beforeEach(() => {
        previewer.build.mockResolvedValue(view);
        holding(null, null);
        linkRepo.findOne.mockResolvedValue(
          bankAccountRow({ lastSuccessAt: null }),
        );
      });

      it("are kept as waiting rows, and nothing else is", async () => {
        await expect(preview()).resolves.toBe(view);
        expect(stored()).toHaveLength(1);
        expect(stored()[0][1]).toEqual([
          USER_ID,
          BANK_ACCOUNT_ID,
          "PLN",
          ["ref:held"],
          ["2026-09-10"],
          [-12.34],
          ["Shop"],
          [null],
          ["R1"],
        ]);
        expect(statements("SET waiting_row_count")).toHaveLength(1);
      });

      it("refresh a skipped row that waits already, and leave out one the ledger holds by now", async () => {
        holding("ref:new", "ref:held");
        await preview();
        expect((stored()[0][1] as unknown[])[3]).toEqual(["ref:new"]);
      });

      it("refreshes a waiting row of an account that syncs, unless the bank moved it out of the dates read", async () => {
        linkRepo.findOne.mockResolvedValue(
          bankAccountRow({
            lastSuccessAt: new Date("2026-09-25T12:00:00.000Z"),
            waitingRowCount: 1,
          }),
        );
        const waitingSince = (booking_date: string) =>
          manager.query.mockImplementation(async (sql: unknown) => {
            const text = String(sql);
            return text.includes("SELECT w.external_key")
              ? [{ external_key: "ref:new", listed: true, booking_date }]
              : [];
          });
        // The review read back to the 8th; the row is on the 11th now, and a
        // confirmation that read back to that day alone would show another plan.
        waitingSince("2026-09-08");
        await preview();
        expect(stored()).toHaveLength(0);
        waitingSince("2026-09-11");
        await preview();
        expect((stored()[0][1] as unknown[])[3]).toEqual(["ref:new"]);
      });

      it.each([
        ["2026-09-10T12:00:00.000Z", ["ref:held"]],
        ["2026-09-11T12:00:00.000Z", ["ref:held", "ref:new"]],
      ])(
        "are kept with the rows skipped beside them, for held rows counted but never stored (synced %s)",
        async (lastSyncedAt, keys) => {
          linkRepo.findOne.mockResolvedValue(
            bankAccountRow({
              lastSuccessAt: new Date("2026-09-05T12:00:00.000Z"),
              lastSyncedAt: new Date(lastSyncedAt),
              heldDuplicateCount: 1,
              waitingRowCount: 0,
            }),
          );
          await preview();
          expect((stored()[0][1] as unknown[])[3]).toEqual(keys);
        },
      );

      it("are not kept for an account the daily sync reads: looking changes nothing it imports", async () => {
        linkRepo.findOne.mockResolvedValue(
          bankAccountRow({
            lastSuccessAt: new Date("2026-09-29T00:00:00.000Z"),
            heldDuplicateCount: 0,
            waitingRowCount: 0,
            backfillThrough: null,
          }),
        );
        await expect(preview()).resolves.toBe(view);
        expect(stored()).toHaveLength(0);
      });

      it("are not kept when the link changed while the preview was built", async () => {
        previewer.build.mockImplementation(async () => {
          linkRepo.findOne.mockResolvedValue(
            bankAccountRow({ syncFromDate: "2026-09-01" }),
          );
          return view;
        });
        await expect(preview()).resolves.toBe(view);
        expect(stored()).toHaveLength(0);
      });

      it("failing to be kept never fails the preview", async () => {
        manager.query.mockRejectedValue(new Error("disk full"));
        await expect(preview()).resolves.toBe(view);
      });
    });

    it("is a user-present read of the same window as a sync", async () => {
      const psu = { ipAddress: "203.0.113.4", userAgent: "Mozilla/5.0" };
      await preview(psu);
      expect(provider.fetchTransactions).toHaveBeenCalledWith(
        CREDS,
        "ext-1",
        { dateFrom: "2026-08-01", dateTo: "2026-09-30" },
        psu,
      );
      expect(provider.fetchBalance).toHaveBeenCalledWith(CREDS, "ext-1", psu);
    });

    it("takes the sync's lease, so a preview during a sync is a 409, and gives it back", async () => {
      jobClaims.claimLease.mockResolvedValue(null);
      await expect(preview()).rejects.toBeInstanceOf(ConflictException);
      expect(provider.fetchTransactions).not.toHaveBeenCalled();
      expect(jobClaims.claimLease).toHaveBeenCalledWith(
        "bank_sync_account",
        USER_ID,
        BANK_ACCOUNT_ID,
        30 * 60 * 1000,
      );

      jobClaims.claimLease.mockResolvedValue(TEST_LEASE_TOKEN);
      await preview();
      expect(jobClaims.releaseLease).toHaveBeenCalledWith(
        "bank_sync_account",
        USER_ID,
        BANK_ACCOUNT_ID,
        TEST_LEASE_TOKEN,
      );
    });

    it("records no failure on the bank account, even when the bank fails", async () => {
      provider.fetchTransactions.mockRejectedValue(
        new BankSyncProviderError("unavailable", "down"),
      );
      await expect(preview()).rejects.toBeInstanceOf(HttpException);
      expect(statements("last_sync_status = 'failed'")).toHaveLength(0);
      expect(jobClaims.releaseLease).toHaveBeenCalledTimes(1);
    });

    it("refuses an unlinked bank account and a connection that cannot be read, asking nothing", async () => {
      linkRepo.findOne.mockResolvedValue(bankAccountRow({ accountId: null }));
      await expect(preview()).rejects.toBeInstanceOf(ConflictException);

      linkRepo.findOne.mockResolvedValue(bankAccountRow());
      connectionRepo.findOne.mockResolvedValue(
        connectionRow({ status: "expired" }),
      );
      await expect(preview()).rejects.toBeInstanceOf(ConflictException);
      expect(jobClaims.claimLease).not.toHaveBeenCalled();
      expect(provider.fetchTransactions).not.toHaveBeenCalled();
      expect(statements("last_sync_status = 'failed'")).toHaveLength(0);
    });

    it("asks nothing of the bank inside a transaction", async () => {
      let open = 0;
      dataSource.transaction.mockImplementation(
        async (fn: (m: unknown) => Promise<unknown>) => {
          open += 1;
          try {
            return await fn(manager);
          } finally {
            open -= 1;
          }
        },
      );
      const seen: number[] = [];
      provider.fetchTransactions.mockImplementation(async () => {
        seen.push(open);
        return [];
      });
      await preview();
      expect(seen).toEqual([0]);
    });
  });

  describe("the dates read while a row waits (spec section 7)", () => {
    const REFUSED = new BankSyncProviderError("period_unavailable", "too old");
    const SYNC = { dateFrom: "2026-09-22", dateTo: "2026-09-30" };
    const asked = () =>
      provider.fetchTransactions.mock.calls.map((call) => call[2]);

    beforeEach(() => {
      previewer.build.mockResolvedValue({ planFingerprint: "f" } as never);
      linkRepo.findOne.mockResolvedValue(
        bankAccountRow({
          syncFromDate: "2026-01-01",
          lastSuccessAt: new Date("2026-09-29T12:00:00.000Z"),
          waitingRowCount: 1,
        }),
      );
      // Rows that wait were booked 110 and 20 days ago.
      manager.query.mockImplementation(async (sql: string) =>
        String(sql).includes("SELECT w.external_key")
          ? [
              { external_key: "k110", booking_date: "2026-06-12" },
              { external_key: "k20", booking_date: "2026-09-10" },
            ]
          : [],
      );
    });

    it("a sync that decides nothing reads its own window only", async () => {
      await service.syncAccountEntry(USER_ID, BANK_ACCOUNT_ID, null);
      expect(asked()).toEqual([SYNC]);
      expect(writer.write.mock.calls[0][0].window).toEqual(SYNC);
    });

    it("a preview and the write that confirms it read back to the waiting row", async () => {
      await service.previewAccount(USER_ID, BANK_ACCOUNT_ID, null);
      await service.syncAccount(USER_ID, BANK_ACCOUNT_ID, null, "a".repeat(64));
      const review = { dateFrom: "2026-06-05", dateTo: "2026-09-30" };
      expect(asked()).toEqual([review, review]);
      expect(writer.write.mock.calls[0][0].window).toEqual(review);
    });

    it("asks a bank that refuses that period for the widest it serves, and still answers for the whole of it", async () => {
      // This bank serves 30 days: the row of 20 days ago is still listed.
      provider.fetchTransactions.mockImplementation(
        async (_credentials, _account, { dateFrom }) => {
          if (dateFrom < "2026-08-31") throw REFUSED;
          return [];
        },
      );
      await service.syncAccount(USER_ID, BANK_ACCOUNT_ID, null, "a".repeat(64));
      expect(asked().map(({ dateFrom }) => dateFrom)).toEqual([
        "2026-06-05",
        "2026-09-10",
        "2026-06-12",
      ]);
      // The bank refused the older row's own date, so nobody can decide it.
      expect(writer.write.mock.calls[0][0].window.dateFrom).toBe("2026-06-05");
    });

    it("plans the widest range the bank served, not the last one asked for", async () => {
      provider.fetchTransactions.mockImplementation(
        async (_credentials, _account, { dateFrom }) => {
          if (dateFrom < "2026-08-31") throw REFUSED;
          return [
            bankTransaction({
              entryReference: "r20",
              bookingDate: "2026-09-10",
            }),
          ];
        },
      );
      await service.syncAccount(USER_ID, BANK_ACCOUNT_ID, null, "a".repeat(64));
      expect(writer.write.mock.calls[0][0].plan.planned).toHaveLength(1);
    });

    it("gives up on any other failure, and on a refusal of the sync's own window", async () => {
      provider.fetchTransactions.mockRejectedValueOnce(
        new BankSyncProviderError("unavailable", "down"),
      );
      await expect(
        service.previewAccount(USER_ID, BANK_ACCOUNT_ID, null),
      ).rejects.toBeInstanceOf(HttpException);
      expect(asked()).toHaveLength(1);

      provider.fetchTransactions.mockClear();
      provider.fetchTransactions.mockRejectedValue(REFUSED);
      await expect(
        service.previewAccount(USER_ID, BANK_ACCOUNT_ID, null),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(asked()).toHaveLength(3);
    });
  });

  describe("what Downloaded transactions is told of a read (spec section 7c)", () => {
    const recorded = () =>
      downloads.record.mock.calls.map(
        ([{ window, pending, fetchedAt, explained }]) => ({
          window,
          pending,
          fetchedAt,
          outcomes: explained.entries.map((entry) => entry.outcome),
        }),
      );
    const SYNC = { dateFrom: "2026-08-01", dateTo: "2026-09-30" };

    beforeEach(() => {
      previewer.build.mockResolvedValue({ planFingerprint: "f" } as never);
      provider.fetchTransactions.mockResolvedValue([
        bankTransaction({ entryReference: "ref-1" }),
        bankTransaction({ entryReference: "ref-3", booked: false }),
      ]);
    });

    it("is every sync and preview, with the rows, the days and how many are pending", async () => {
      await service.syncAccountEntry(USER_ID, BANK_ACCOUNT_ID, null);
      await service.previewAccount(USER_ID, BANK_ACCOUNT_ID, null);
      const expected = {
        window: SYNC,
        pending: 1,
        fetchedAt: NOW.toISOString(),
        outcomes: ["planned", "pending"],
      };
      expect(recorded()).toEqual([expected, expected]);
    });

    it("comes before the write, so a sync whose write is refused is listed too", async () => {
      writer.write.mockRejectedValue(new ConflictException("refused"));
      await expect(
        service.syncAccount(USER_ID, BANK_ACCOUNT_ID, null),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(downloads.record).toHaveBeenCalledTimes(1);
    });

    it("is nothing when the bank did not answer", async () => {
      provider.fetchTransactions.mockRejectedValue(
        new BankSyncProviderError("unavailable", "down"),
      );
      await expect(
        service.syncAccount(USER_ID, BANK_ACCOUNT_ID, null),
      ).rejects.toBeInstanceOf(HttpException);
      expect(downloads.record).not.toHaveBeenCalled();
    });

    it("names the narrower days a bank served instead of those a review asked for", async () => {
      linkRepo.findOne.mockResolvedValue(
        bankAccountRow({
          syncFromDate: "2026-01-01",
          lastSuccessAt: new Date("2026-09-29T12:00:00.000Z"),
          waitingRowCount: 1,
        }),
      );
      manager.query.mockImplementation(async (sql: string) =>
        String(sql).includes("SELECT w.external_key")
          ? [{ external_key: "k110", booking_date: "2026-06-12" }]
          : [],
      );
      provider.fetchTransactions.mockImplementation(
        async (_credentials, _account, { dateFrom }) => {
          if (dateFrom < "2026-08-31") {
            throw new BankSyncProviderError("period_unavailable", "too old");
          }
          return [];
        },
      );
      await service.previewAccount(USER_ID, BANK_ACCOUNT_ID, null);
      expect(recorded()[0].window).toEqual({
        dateFrom: "2026-09-22",
        dateTo: "2026-09-30",
      });
    });
  });

  describe("which reads may reuse a stored download (issue #3134)", () => {
    beforeEach(() => {
      previewer.build.mockResolvedValue({ planFingerprint: "f" } as never);
    });

    it("lets a preview reuse one, and hands the previewer when the data was downloaded", async () => {
      await service.previewAccount(USER_ID, BANK_ACCOUNT_ID, null);
      expect(readReuse).toEqual([true]);
      expect(simplefin.withStoredReads.mock.calls[0][1]).toEqual({});
      expect(previewer.build.mock.calls[0][0].download).toBeNull();
    });

    it("downloads again when the person asks", async () => {
      await service.previewAccount(USER_ID, BANK_ACCOUNT_ID, null, true);
      expect(readReuse).toEqual([false]);
      expect(simplefin.withStoredReads).not.toHaveBeenCalled();
    });

    it("lets the confirmation of a preview's plan read what the preview read", async () => {
      await service.syncAccount(USER_ID, BANK_ACCOUNT_ID, null, "a".repeat(64));
      expect(readReuse).toEqual([true]);
      expect(simplefin.withStoredReads.mock.calls[0][1]).toEqual({
        confirmation: true,
        shown: undefined,
      });
    });

    it("always downloads for a manual or scheduled sync", async () => {
      await service.syncAccount(USER_ID, BANK_ACCOUNT_ID, null);
      await service.syncAccountEntry(USER_ID, BANK_ACCOUNT_ID, null);
      expect(readReuse).toEqual([false, false]);
      expect(simplefin.withStoredReads).not.toHaveBeenCalled();
    });
  });

  describe("a review answered by the stored SimpleFIN download (issue #3491)", () => {
    const FINGERPRINT = "a".repeat(64);
    const FETCHED = "2026-09-28T12:00:00.000Z";
    const key = (digit: string) => `simplefin:v1:${digit.repeat(64)}`;
    /** What the bank listed, and the download it was read from. */
    let download: { fetchedAt: string; reused: boolean };
    const readAccount = jest.fn();
    const liveReader = registry.getReadProvider("enable_banking");
    /** A row that waits; the database has its content unless `over` removes it. */
    const waitingRow = (
      digit: string,
      booking_date: string,
      over: Record<string, unknown> = {},
    ) => ({
      external_key: key(digit),
      booking_date,
      created_at: new Date("2026-09-28T12:00:01.000Z"),
      amount: "-12.50000000",
      currency_code: "PLN",
      payee_text: "Cafe Example",
      description: null,
      reference_number: null,
      ...over,
    });
    const holdsRows = (...rows: ReturnType<typeof waitingRow>[]) =>
      manager.query.mockImplementation(async (sql: unknown) =>
        String(sql).includes("SELECT w.external_key") ? rows : [],
      );
    const useOf = (call = 0) => simplefin.withStoredReads.mock.calls[call][1];
    const plannedKeys = () =>
      previewer.build.mock.calls[0][0].explained.plan.planned.map(
        (row) => row.externalKey,
      );

    beforeEach(() => {
      previewer.build.mockResolvedValue({
        planFingerprint: "f",
        rows: [],
      } as never);
      connectionRepo.findOne.mockResolvedValue(
        connectionRow({ provider: "simplefin" }),
      );
      linkRepo.findOne.mockResolvedValue(
        bankAccountRow({
          syncFromDate: "2026-01-01",
          lastSuccessAt: new Date(FETCHED),
          waitingRowCount: 1,
        }),
      );
      holdsRows(waitingRow("b", "2026-08-20"));
      download = { fetchedAt: FETCHED, reused: true };
      readAccount.mockReset().mockImplementation(async () => ({
        currencyCode: "PLN",
        transactions: [],
        balance: null,
        pending: 0,
        download,
        ...(download.reused
          ? { storedDays: { dateFrom: "2026-09-20", dateTo: "2026-09-28" } }
          : {}),
      }));
      registry.getReadProvider.mockReturnValue({ readAccount });
    });
    afterEach(() => registry.getReadProvider.mockReturnValue(liveReader));

    it("asks for a download of the days no sync has read, and takes the older row from what was stored about it", async () => {
      await service.previewAccount(USER_ID, BANK_ACCOUNT_ID, null);
      expect(useOf()).toEqual({
        review: { dateFrom: "2026-09-21", dateTo: "2026-09-30" },
      });
      expect(plannedKeys()).toEqual([key("b")]);
      expect(readAccount).toHaveBeenCalledTimes(1);
      // The list of the last download is told what the download held: not the
      // older row added to the review, and only the days it has.
      expect(downloads.record).toHaveBeenCalledTimes(1);
      const [told] = downloads.record.mock.calls[0];
      expect(told.explained.plan.planned).toEqual([]);
      expect(told).toMatchObject({
        fetchedAt: FETCHED,
        window: { dateFrom: "2026-09-20", dateTo: "2026-09-28" },
      });
    });

    it("tells the list of the last download nothing when the download holds none of the days read", async () => {
      // The only waiting row is over 88 days old, so the review ends long ago.
      holdsRows(waitingRow("b", "2026-03-01"));
      await service.previewAccount(USER_ID, BANK_ACCOUNT_ID, null);
      expect(previewer.build.mock.calls[0][0].window.dateTo).toBe("2026-03-08");
      expect(downloads.record).not.toHaveBeenCalled();
    });

    it("names the first day the download holds only when the review begins before it", async () => {
      const shown = () => previewer.build.mock.lastCall![0].download;
      await service.previewAccount(USER_ID, BANK_ACCOUNT_ID, null);
      expect(shown()).toEqual({ ...download, coversFrom: "2026-09-20" });

      // The waiting row is dated in the sync's own days, which it holds whole.
      holdsRows(waitingRow("b", "2026-09-27"));
      await service.previewAccount(USER_ID, BANK_ACCOUNT_ID, null);
      expect(shown()).toEqual(download);

      holdsRows(waitingRow("b", "2026-08-20"));
      download = { fetchedAt: FETCHED, reused: false };
      await service.previewAccount(USER_ID, BANK_ACCOUNT_ID, null, true);
      expect(shown()).toEqual(download);
    });

    it("confirms the same plan, from the download the preview names", async () => {
      await service.syncAccount(
        USER_ID,
        BANK_ACCOUNT_ID,
        null,
        FINGERPRINT,
        undefined,
        FETCHED,
      );
      expect(useOf()).toEqual({
        confirmation: true,
        shown: FETCHED,
        review: { dateFrom: "2026-09-21", dateTo: "2026-09-30" },
      });
      const written = writer.write.mock.calls[0][0];
      expect(written.plan.planned.map((row) => row.externalKey)).toEqual([
        key("b"),
      ]);
      expect(written.fetchedAt).toBe(FETCHED);
    });

    it("downloads when a sync held a row since and its own download is not there, and still confirms what was shown", async () => {
      holdsRows(
        waitingRow("c", "2026-09-27", {
          created_at: new Date("2026-09-29T12:00:00.000Z"),
        }),
      );
      readAccount.mockImplementationOnce(async () => ({
        currencyCode: "PLN",
        transactions: [],
        balance: null,
        pending: 0,
        download,
        storedDays: { dateFrom: "2026-09-20", dateTo: "2026-09-28" },
      }));
      await service.syncAccount(USER_ID, BANK_ACCOUNT_ID, null, FINGERPRINT);
      expect(readAccount).toHaveBeenCalledTimes(1);

      await service.previewAccount(USER_ID, BANK_ACCOUNT_ID, null);
      // The stored one, then a new one outside `withStoredReads`.
      expect(readAccount).toHaveBeenCalledTimes(3);
      expect(simplefin.withStoredReads).toHaveBeenCalledTimes(2);
    });

    it.each([
      ["no row waits", { waitingRowCount: 0 }, {}],
      ["the content of a row was never stored", {}, { amount: null }],
      ["a row is in another currency", {}, { currency_code: "EUR" }],
      [
        "an older release held rows it did not store",
        { heldDuplicateCount: 2, lastSyncedAt: new Date(FETCHED) },
        {},
      ],
    ])(
      "asks for a download of every day of the review when %s",
      async (_why, link, row) => {
        linkRepo.findOne.mockResolvedValue(
          bankAccountRow({
            syncFromDate: "2026-01-01",
            lastSuccessAt: new Date(FETCHED),
            waitingRowCount: 1,
            ...link,
          }),
        );
        holdsRows(waitingRow("b", "2026-08-20", row));
        await service.previewAccount(USER_ID, BANK_ACCOUNT_ID, null);
        expect(useOf()).toEqual({});
      },
    );

    it("never for Enable Banking, which stores no download", async () => {
      connectionRepo.findOne.mockResolvedValue(connectionRow());
      await service.previewAccount(USER_ID, BANK_ACCOUNT_ID, null);
      expect(useOf()).toEqual({});
    });
  });

  describe("a sync that carries the preview's fingerprint", () => {
    const FINGERPRINT = "a".repeat(64);

    it("hands it to the write, which recomputes the plan under the row lock", async () => {
      await service.syncAccount(USER_ID, BANK_ACCOUNT_ID, null, FINGERPRINT);
      expect(writer.write.mock.calls[0][0].expectedFingerprint).toBe(
        FINGERPRINT,
      );
    });

    it("sends none when the caller has none (the daily sync)", async () => {
      await service.syncAccount(USER_ID, BANK_ACCOUNT_ID, null);
      expect(writer.write.mock.calls[0][0].expectedFingerprint).toBeUndefined();
    });

    it("answers the write's 409 as it is, and records no failed sync: nothing was attempted", async () => {
      writer.write.mockRejectedValue(
        new BankSyncPlanChangedException("the bank's data changed"),
      );
      await expect(
        service.syncAccount(USER_ID, BANK_ACCOUNT_ID, null, FINGERPRINT),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(statements("last_sync_status = 'failed'")).toHaveLength(0);
      expect(jobClaims.releaseLease).toHaveBeenCalledTimes(1);
    });
  });

  describe("a sync that carries the person's selection (spec section 7b)", () => {
    const FINGERPRINT = "a".repeat(64);
    const SELECTION = {
      importKeys: ["ref:a"],
      excludeKeys: ["ref:b"],
      mergeKeys: [],
      keepKeys: [],
      replaceKeys: [],
    };

    it("hands the selection to the write beside the fingerprint", async () => {
      await service.syncAccount(
        USER_ID,
        BANK_ACCOUNT_ID,
        null,
        FINGERPRINT,
        SELECTION,
      );
      const input = writer.write.mock.calls[0][0];
      expect(input.expectedFingerprint).toBe(FINGERPRINT);
      expect(input.selection).toEqual(SELECTION);
    });

    it("sends none when the caller has none: every new row is imported, as it always was", async () => {
      await service.syncAccount(USER_ID, BANK_ACCOUNT_ID, null, FINGERPRINT);
      expect(writer.write.mock.calls[0][0].selection).toBeUndefined();
    });

    it("refuses a key in both lists with 400 before the bank is read or the lease taken", async () => {
      await expect(
        service.syncAccount(USER_ID, BANK_ACCOUNT_ID, null, FINGERPRINT, {
          importKeys: ["ref:a"],
          excludeKeys: ["ref:a"],
          mergeKeys: [],
          keepKeys: [],
          replaceKeys: [],
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(provider.fetchTransactions).not.toHaveBeenCalled();
      expect(jobClaims.claimLease).not.toHaveBeenCalled();
      expect(writer.write).not.toHaveBeenCalled();
    });

    it("answers the write's 400 for a key outside the plan as it is, and records no failed sync: nothing was attempted", async () => {
      writer.write.mockRejectedValue(
        new BankSyncSelectionRefusedException("not a new row"),
      );
      await expect(
        service.syncAccount(
          USER_ID,
          BANK_ACCOUNT_ID,
          null,
          FINGERPRINT,
          SELECTION,
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(statements("last_sync_status = 'failed'")).toHaveLength(0);
      expect(jobClaims.releaseLease).toHaveBeenCalledTimes(1);
    });

    it("reports the rows it added to the exceptions", async () => {
      writer.write.mockResolvedValue({
        imported: 1,
        skipped: 0,
        excluded: 3,
        merged: 0,
        kept: 0,
        replaced: 0,
        heldDuplicates: 0,
        newlyHeldDuplicates: 0,
        touchedSecurityIds: [],
        affectedAccountIds: [],
        settledScheduleIds: [],
        writtenDates: [],
      });
      const result = await service.syncAccount(
        USER_ID,
        BANK_ACCOUNT_ID,
        null,
        FINGERPRINT,
        SELECTION,
      );
      expect(result).toMatchObject({ imported: 1, excluded: 3 });
    });

    it("still drops what depends on the balance only when a row was imported", async () => {
      writer.write.mockResolvedValue({
        imported: 0,
        skipped: 0,
        excluded: 2,
        merged: 0,
        kept: 0,
        replaced: 0,
        heldDuplicates: 0,
        newlyHeldDuplicates: 0,
        touchedSecurityIds: [],
        affectedAccountIds: [],
        settledScheduleIds: [],
        writtenDates: [],
      });
      await service.syncAccount(
        USER_ID,
        BANK_ACCOUNT_ID,
        null,
        FINGERPRINT,
        SELECTION,
      );
      expect(netWorth.triggerDebouncedRecalc).not.toHaveBeenCalled();
    });
  });

  describe("tagging with the bank's operation type (spec section 7b)", () => {
    it.each([true, false])(
      "gives the write the connection's setting (%p), for the user's sync and the daily one alike",
      async (tagOperationType) => {
        connectionRepo.findOne.mockResolvedValue(
          connectionRow({ tagOperationType }),
        );
        await service.syncAccount(USER_ID, BANK_ACCOUNT_ID, null);
        await service.syncAccountEntry(USER_ID, BANK_ACCOUNT_ID, null);
        expect(
          writer.write.mock.calls.map((call) => call[0].tagOperationType),
        ).toEqual([tagOperationType, tagOperationType]);
      },
    );

    it.each([true, false])(
      "gives the preview the connection's setting (%p)",
      async (tagOperationType) => {
        connectionRepo.findOne.mockResolvedValue(
          connectionRow({ tagOperationType }),
        );
        previewer.build.mockResolvedValue({} as never);
        await service.previewAccount(USER_ID, BANK_ACCOUNT_ID, null);
        expect(previewer.build.mock.calls[0][0].tagOperationType).toBe(
          tagOperationType,
        );
      },
    );
  });

  describe("the institution's profile (docs/future-plans/source-profiles.md)", () => {
    it.each([
      ["PKO Bank Polski", "PL", "pl/pko-bp"],
      ["  pko BANK   polski ", "pl", "pl/pko-bp"],
      ["Test Bank", "PL", "default"],
      ["PKO Bank Polski", "DE", "default"],
    ])(
      "hands the write and the preview the profile of %p (%s): %s",
      async (institutionName, institutionCountry, profileId) => {
        connectionRepo.findOne.mockResolvedValue(
          connectionRow({ institutionName, institutionCountry }),
        );
        previewer.build.mockResolvedValue({} as never);
        await service.syncAccount(USER_ID, BANK_ACCOUNT_ID, null);
        await service.syncAccountEntry(USER_ID, BANK_ACCOUNT_ID, null);
        await service.previewAccount(USER_ID, BANK_ACCOUNT_ID, null);
        expect([
          ...writer.write.mock.calls.map((call) => call[0].profile.id),
          previewer.build.mock.calls[0][0].profile.id,
        ]).toEqual([profileId, profileId, profileId]);
      },
    );
  });

  describe("syncAccountEntry", () => {
    const attempt = () =>
      jest.spyOn(
        service as unknown as {
          attemptAccountSync: BankSyncService["syncAccount"];
        },
        "attemptAccountSync",
      );

    it("answers the result of a sync that worked", async () => {
      const result = { bankAccountId: BANK_ACCOUNT_ID, imported: 2 };
      attempt().mockResolvedValue(result as never);
      await expect(
        service.syncAccountEntry(USER_ID, BANK_ACCOUNT_ID, null),
      ).resolves.toBe(result);
    });

    it("answers a failure as data with the provider's own kind as the code, never throwing", async () => {
      attempt().mockRejectedValue(
        new BankSyncProviderError("session_expired", "gone", 401),
      );
      const entry = await service.syncAccountEntry(
        USER_ID,
        BANK_ACCOUNT_ID,
        null,
      );
      // The HTTP mapping of the same failure is a 409 that loses the kind.
      expect(entry).toMatchObject({
        bankAccountId: BANK_ACCOUNT_ID,
        error: { code: "session_expired" },
      });
    });

    it("names a lost lease 'sync_running' and records nothing on the account", async () => {
      jobClaims.claimLease.mockResolvedValue(null);
      const entry = await service.syncAccountEntry(
        USER_ID,
        BANK_ACCOUNT_ID,
        null,
      );
      expect(entry).toMatchObject({
        bankAccountId: BANK_ACCOUNT_ID,
        error: { code: "sync_running" },
      });
      expect(provider.fetchTransactions).not.toHaveBeenCalled();
      expect(statements("last_sync_status = 'failed'")).toHaveLength(0);
    });

    it("names unreadable credentials 'credentials', not a generic refusal", async () => {
      credentials.resolveCredentials.mockRejectedValue(
        new BankSyncCredentialsUnavailableException("no credentials"),
      );
      const entry = await service.syncAccountEntry(
        USER_ID,
        BANK_ACCOUNT_ID,
        null,
      );
      expect(entry).toMatchObject({ error: { code: "credentials" } });
    });
  });

  describe("syncConnection", () => {
    // A bank account whose first import has been confirmed (it has a success):
    // the ones that still need their preview are built explicitly below.
    const linked = (id: string) =>
      bankAccountRow({
        id,
        connectionId: CONNECTION_ID,
        lastSuccessAt: new Date("2026-09-20T05:00:00.000Z"),
      });
    const unconfirmed = (id: string) =>
      bankAccountRow({ id, connectionId: CONNECTION_ID, lastSuccessAt: null });
    const ID_A = "b0b0b0b0-0000-4000-8000-00000000000a";
    const ID_B = "b0b0b0b0-0000-4000-8000-00000000000b";
    const ID_C = "b0b0b0b0-0000-4000-8000-00000000000c";

    /** `syncConnection` reports failures as data, so it calls the raw attempt. */
    const attempt = () =>
      jest.spyOn(
        service as unknown as {
          attemptAccountSync: BankSyncService["syncAccount"];
        },
        "attemptAccountSync",
      );

    function resultOf(id: string) {
      return {
        bankAccountId: id,
        imported: 1,
        skipped: 0,
        excluded: 0,
        merged: 0,
        kept: 0,
        replaced: 0,
        heldDuplicates: 0,
        newlyHeldDuplicates: 0,
        refused: {
          missing_identity: 0,
          missing_date: 0,
          future_date: 0,
          invalid_amount: 0,
          unknown_direction: 0,
          currency_mismatch: 0,
        },
        pending: 0,
        beforeCutoff: 0,
        bankBalance: null,
      };
    }

    it("is 404 for a connection that is not the caller's", async () => {
      connectionRepo.findOne.mockResolvedValue(null);
      await expect(
        service.syncConnection(OTHER_USER_ID, CONNECTION_ID, null),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it("syncs each linked bank account in turn and skips unlinked ones", async () => {
      linkRepo.find.mockResolvedValue([
        linked(ID_A),
        bankAccountRow({ id: ID_B, accountId: null }),
        linked(ID_C),
      ]);
      const spy = attempt().mockImplementation(async (_user, id) =>
        resultOf(id),
      );

      const results = await service.syncConnection(
        USER_ID,
        CONNECTION_ID,
        null,
      );

      expect(spy.mock.calls.map((call) => call[1])).toEqual([ID_A, ID_C]);
      expect(results.map((r) => r.bankAccountId)).toEqual([ID_A, ID_C]);
    });

    it("carries on after one account fails and answers one entry per linked account", async () => {
      linkRepo.find.mockResolvedValue([linked(ID_A), linked(ID_C)]);
      attempt().mockImplementation(async (_u, id) => {
        if (id === ID_A) throw new ConflictException("busy");
        return resultOf(id);
      });
      const results = await service.syncConnection(
        USER_ID,
        CONNECTION_ID,
        null,
      );
      expect(results).toEqual([
        {
          bankAccountId: ID_A,
          error: { code: "refused", message: "busy" },
        },
        resultOf(ID_C),
      ]);
    });

    it("keeps the provider's error kind as the code and the HTTP mapping's translated message, end to end", async () => {
      linkRepo.find.mockResolvedValue([linked(ID_A)]);
      provider.fetchTransactions.mockRejectedValue(
        new BankSyncProviderError("rate_limited", "429 from the bank", 429),
      );
      const [failed] = await service.syncConnection(
        USER_ID,
        CONNECTION_ID,
        null,
      );
      expect(failed).toEqual({
        bankAccountId: ID_A,
        error: {
          code: "rate_limited",
          message:
            "The bank or the provider limited how often this account can be read. Banks allow only a few unattended reads a day; try again later.",
        },
      });
      // The failure is still recorded on the bank account.
      expect(statements("last_sync_status = 'failed'")).toHaveLength(1);
    });

    it("reports a raw provider error under its kind", async () => {
      linkRepo.find.mockResolvedValue([linked(ID_A)]);
      attempt().mockRejectedValue(
        new BankSyncProviderError("unavailable", "gateway down", 502),
      );
      const [failed] = await service.syncConnection(
        USER_ID,
        CONNECTION_ID,
        null,
      );
      expect(failed).toEqual({
        bankAccountId: ID_A,
        error: {
          code: "unavailable",
          message:
            "The bank sync provider did not answer. Nothing was changed; try again later.",
        },
      });
    });

    it("never puts an unexpected error's own text in the answer", async () => {
      linkRepo.find.mockResolvedValue([linked(ID_A)]);
      attempt().mockRejectedValue(new Error("password=hunter2 at 10.0.0.1"));
      const [failed] = await service.syncConnection(
        USER_ID,
        CONNECTION_ID,
        null,
      );
      expect(failed).toEqual({
        bankAccountId: ID_A,
        error: {
          code: "unexpected",
          message:
            "The sync failed unexpectedly. The server log has the details.",
        },
      });
      expect(JSON.stringify(failed)).not.toContain("hunter2");
    });

    it("answers every failure as an entry when nothing succeeded, never as nothing new and never as a throw", async () => {
      linkRepo.find.mockResolvedValue([linked(ID_A), linked(ID_C)]);
      attempt().mockRejectedValue(new ConflictException("consent expired"));
      const results = await service.syncConnection(
        USER_ID,
        CONNECTION_ID,
        null,
      );
      expect(results).toEqual([
        {
          bankAccountId: ID_A,
          error: { code: "refused", message: "consent expired" },
        },
        {
          bankAccountId: ID_C,
          error: { code: "refused", message: "consent expired" },
        },
      ]);
    });

    it("throws before any account is attempted when the connection is not active", async () => {
      linkRepo.find.mockResolvedValue([linked(ID_A), linked(ID_C)]);
      connectionRepo.findOne.mockResolvedValue(
        connectionRow({ status: "failed" }),
      );
      const spy = attempt();
      await expect(
        service.syncConnection(USER_ID, CONNECTION_ID, null),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(spy).not.toHaveBeenCalled();
    });

    it("throws before any account is attempted when the consent has lapsed, recording the lapse", async () => {
      linkRepo.find.mockResolvedValue([linked(ID_A)]);
      connectionRepo.findOne.mockResolvedValue(
        connectionRow({ validUntil: new Date(Date.now() - 1000) }),
      );
      const spy = attempt();
      await expect(
        service.syncConnection(USER_ID, CONNECTION_ID, null),
      ).rejects.toThrow(/expired or was withdrawn/);
      expect(spy).not.toHaveBeenCalled();
      expect(statements("SET status = 'expired'")).toHaveLength(1);
    });

    it("throws before any account is attempted when the credentials cannot be read", async () => {
      linkRepo.find.mockResolvedValue([linked(ID_A), linked(ID_C)]);
      credentials.resolveCredentials.mockRejectedValue(
        new BadRequestException("no credentials"),
      );
      const spy = attempt();
      await expect(
        service.syncConnection(USER_ID, CONNECTION_ID, null),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(spy).not.toHaveBeenCalled();
    });

    describe("a bank account that still needs its preview (spec section 7a)", () => {
      it("is reported as needs_preview and not synced, read or recorded", async () => {
        linkRepo.find.mockResolvedValue([
          linked(ID_A),
          unconfirmed(ID_B),
          linked(ID_C),
        ]);
        const spy = attempt().mockImplementation(async (_user, id) =>
          resultOf(id),
        );

        const results = await service.syncConnection(
          USER_ID,
          CONNECTION_ID,
          null,
        );

        // The others sync, in order; the unconfirmed one is never attempted.
        expect(spy.mock.calls.map((call) => call[1])).toEqual([ID_A, ID_C]);
        expect(results).toEqual([
          resultOf(ID_A),
          {
            bankAccountId: ID_B,
            error: {
              code: "needs_preview",
              message: expect.stringContaining("preview"),
            },
          },
          resultOf(ID_C),
        ]);
        expect(provider.fetchTransactions).not.toHaveBeenCalled();
        // Nothing was attempted, so nothing is recorded as a failed sync.
        expect(statements("last_sync_status = 'failed'")).toHaveLength(0);
      });

      it("is not one with rows waiting for a decision: that one syncs", async () => {
        linkRepo.find.mockResolvedValue([
          bankAccountRow({
            ...linked(ID_A),
            waitingRowCount: 2,
            heldDuplicateCount: 1,
          }),
        ]);
        const spy = attempt().mockImplementation(async (_user, id) =>
          resultOf(id),
        );
        await expect(
          service.syncConnection(USER_ID, CONNECTION_ID, null),
        ).resolves.toEqual([resultOf(ID_A)]);
        expect(spy).toHaveBeenCalledTimes(1);
      });

      it("reads nothing from the bank when every linked account needs its preview", async () => {
        linkRepo.find.mockResolvedValue([unconfirmed(ID_A), unconfirmed(ID_B)]);
        const spy = attempt();
        const results = await service.syncConnection(
          USER_ID,
          CONNECTION_ID,
          null,
        );
        expect(results.map((r) => "error" in r && r.error.code)).toEqual([
          "needs_preview",
          "needs_preview",
        ]);
        expect(spy).not.toHaveBeenCalled();
        // Nothing to sync, so the credentials are not even resolved.
        expect(credentials.resolveCredentials).not.toHaveBeenCalled();
        expect(provider.fetchTransactions).not.toHaveBeenCalled();
      });

      it("still imports the account when the person confirms it through the single-account sync", async () => {
        // The confirmation is `POST /bank-sync/accounts/:id/sync`, which is
        // `syncAccount`: only the connection-wide route and the daily sync skip.
        const spy = attempt().mockImplementation(async (_user, id) =>
          resultOf(id),
        );
        await expect(service.syncAccount(USER_ID, ID_B, null)).resolves.toEqual(
          resultOf(ID_B),
        );
        expect(spy).toHaveBeenCalledWith(
          USER_ID,
          ID_B,
          null,
          undefined,
          undefined,
          undefined,
        );
      });
    });

    describe("syncAll", () => {
      const OTHER_CONNECTION_ID = "c0c0c0c0-0000-4000-8000-0000000000ff";

      it("reads the linked accounts of every active connection in one shared read context", async () => {
        connectionRepo.find.mockResolvedValue([
          connectionRow(),
          connectionRow({ id: OTHER_CONNECTION_ID }),
        ]);
        linkRepo.find.mockResolvedValue([
          linked(ID_A),
          unconfirmed(ID_B),
          bankAccountRow({ accountId: null }),
          bankAccountRow({
            ...linked(ID_C),
            connectionId: OTHER_CONNECTION_ID,
          }),
        ]);
        const shared = jest.spyOn(service, "withReadContext");
        const spy = attempt().mockImplementation(async (_u, id) => {
          if (id === ID_A) throw new ConflictException("consent expired");
          return resultOf(id);
        });

        await expect(service.syncAll(USER_ID, null)).resolves.toEqual([
          {
            bankAccountId: ID_A,
            error: { code: "refused", message: "consent expired" },
          },
          {
            bankAccountId: ID_B,
            error: expect.objectContaining({ code: "needs_preview" }),
          },
          resultOf(ID_C),
        ]);

        expect(connectionRepo.find).toHaveBeenCalledWith(
          expect.objectContaining({
            where: { userId: USER_ID, status: "active" },
          }),
        );
        expect(shared).toHaveBeenCalledTimes(1);
        expect(shared).toHaveBeenCalledWith(
          USER_ID,
          [ID_A, ID_C],
          expect.any(Function),
        );
        expect(spy.mock.calls.map((call) => call[1])).toEqual([ID_A, ID_C]);
      });

      it("answers an empty list with no active connection, and reads no accounts", async () => {
        connectionRepo.find.mockResolvedValue([]);
        linkRepo.find.mockClear();
        await expect(service.syncAll(USER_ID, null)).resolves.toEqual([]);
        expect(linkRepo.find).not.toHaveBeenCalled();
      });
    });

    it("answers an empty list for a connection with no linked account", async () => {
      linkRepo.find.mockResolvedValue([bankAccountRow({ accountId: null })]);
      await expect(
        service.syncConnection(USER_ID, CONNECTION_ID, null),
      ).resolves.toEqual([]);
    });
  });
});
