import { InvestmentTransactionCharge } from "../securities/entities/investment-transaction-charge.entity";
import { InvestmentTransaction } from "../securities/entities/investment-transaction.entity";
import { Category } from "../categories/entities/category.entity";
import { TransactionSplit } from "../transactions/entities/transaction-split.entity";
import { Test, TestingModule } from "@nestjs/testing";
import { Currency } from "../currencies/entities/currency.entity";
import { currencyPlacesRepoMock } from "../test-helpers/currency-places-testing";
import {
  BadRequestException,
  NotFoundException,
  ConflictException,
  Logger,
} from "@nestjs/common";
import { DataSource } from "typeorm";
import { createScopedDbMocks } from "../test-helpers/scoped-db-testing";
import {
  currencyKindRows,
  isCurrencyKindRead,
} from "../test-helpers/currency-kind-testing";
import {
  ActionHistoryService,
  settlePendingHistoryWrites,
} from "./action-history.service";
import { ActionHistory } from "./entities/action-history.entity";
import { Transaction } from "../transactions/entities/transaction.entity";
import { UserPreference } from "../users/entities/user-preference.entity";
import { Tag } from "../tags/entities/tag.entity";
import { Security } from "../securities/entities/security.entity";
import { SecuritySplit } from "../securities/entities/security-split.entity";
import { Account } from "../accounts/entities/account.entity";
import { LockScope } from "../common/db/locks";
import { BondPriceService } from "../bonds/bond-price.service";
import { TermDepositsService } from "../term-deposits/term-deposits.service";
import { SecurityPriceService } from "../securities/security-price.service";
import { HoldingsService } from "../securities/holdings.service";
import { NetWorthService } from "../net-worth/net-worth.service";
import { requestContextStorage } from "../common/request-context";

jest.mock("../common/db/scoped-db", () =>
  jest.requireActual("../test-helpers/scoped-db-testing").scopedDbMockModule(),
);

/**
 * `manager.query` for the row locks a create-undo takes (investment rows, then
 * transaction rows), by statement; any other statement answers `fallback`.
 */
function lockQueries(
  fallback: unknown,
  rows: {
    investment?: Record<string, unknown>[];
    transactions?: Record<string, unknown>[];
    /** Ids the system-context existence read sees (other owners' included). */
    existing?: string[];
  },
) {
  return async (sql: string, params?: unknown[]) => {
    if (/SELECT id FROM transactions WHERE id = ANY/.test(sql)) {
      return (rows.existing ?? []).map((id) => ({ id }));
    }
    if (/FROM investment_transactions[\s\S]*FOR UPDATE/.test(sql)) {
      return (rows.investment ?? []).filter((row) => row.id === params?.[0]);
    }
    if (/FROM transactions[\s\S]*FOR UPDATE/.test(sql)) {
      return rows.transactions ?? [];
    }
    return fallback;
  };
}

const lockedTx = (id: string, accountId: string) => ({
  id,
  account_id: accountId,
  amount: "0",
  transaction_date: "2024-01-01",
  status: "UNRECONCILED",
  is_split: false,
  linked_transaction_id: null,
  parent_transaction_id: null,
  payee_id: null,
  payee_name: null,
});

const invEntity = (
  id: string,
  accountId: string,
  cashId: string | null,
  extra: Record<string, unknown> = {},
) => ({
  id,
  userId: "user-1",
  accountId,
  securityId: null,
  fundingAccountId: null,
  transactionId: cashId,
  transactionSplitId: null,
  linkedTransactionId: null,
  action: "BUY",
  transactionDate: "2024-01-15",
  quantity: 1,
  price: 1,
  commission: 0,
  totalAmount: 1,
  exchangeRate: 1,
  status: "UNRECONCILED",
  ...extra,
});

const lockedInv = (
  id: string,
  accountId: string,
  cashId: string | null,
  extra: Record<string, unknown> = {},
) => ({
  id,
  account_id: accountId,
  security_id: null,
  funding_account_id: null,
  transaction_id: cashId,
  transaction_split_id: null,
  linked_transaction_id: null,
  action: "BUY",
  transaction_date: "2024-01-15",
  quantity: "1",
  price: "1",
  commission: "0",
  total_amount: "1",
  exchange_rate: "1",
  status: "UNRECONCILED",
  ...extra,
});

describe("ActionHistoryService", () => {
  let service: ActionHistoryService;
  let mockRepository: Record<string, jest.Mock>;
  let chargeRepository: Record<string, jest.Mock>;
  let findSplits: jest.Mock;
  /**
   * The employee option grant `sec-grant` (stock-options spec 8) and the rows
   * the grant guard and the type rule read for it; every other security is
   * untyped, as no security row at all.
   */
  let grantLedger: Record<string, unknown>[];
  let mockQueryRunner: Record<string, any>;
  let mockDataSource: Record<string, any>;
  let holdings: { rebuildAccountsFromTransactions: jest.Mock };
  let netWorth: { triggerDebouncedRecalc: jest.Mock };
  let securityPrices: { repriceAfterEdit: jest.Mock };
  let termDeposits: { restore: jest.Mock };
  let bondPrices: {
    clearEnginePrices: jest.Mock;
    publishClearedPrices: jest.Mock;
    recomputeLinkedSecurities: jest.Mock;
  };

  const userId = "user-1";
  const mockAction: Partial<ActionHistory> = {
    id: "action-1",
    userId,
    entityType: "tag",
    entityId: "entity-1",
    action: "create",
    beforeData: null,
    afterData: { id: "entity-1", name: "Test Tag" },
    relatedEntities: null,
    isUndone: false,
    description: 'Created tag "Test Tag"',
    createdAt: new Date(),
  };

  /**
   * The row-lock `SELECT ... FOR UPDATE` over `transactions` answers with the
   * rows given (by id); every other query answers like the balance recompute.
   */
  const mockLockedRows = (
    rows: Record<
      string,
      {
        account_id: string;
        amount: string;
        linked_transaction_id?: string | null;
        status?: string;
        transaction_date?: string;
      }
    >,
  ) => {
    mockQueryRunner.query.mockImplementation(
      async (sql: string, params: unknown[]) => {
        if (/FROM transactions/.test(sql) && /FOR UPDATE/.test(sql)) {
          return (params[0] as string[])
            .filter((id) => rows[id] !== undefined)
            .map((id) => ({
              id,
              status: "UNRECONCILED",
              transaction_date: "2020-01-15",
              is_split: false,
              linked_transaction_id: null,
              parent_transaction_id: null,
              payee_id: null,
              payee_name: null,
              ...rows[id],
            }));
        }
        return [{ opening_balance: "0", tx_sum: "0" }];
      },
    );
  };

  beforeEach(async () => {
    mockRepository = {
      create: jest.fn(),
      save: jest.fn(),
      find: jest.fn(),
      findOne: jest.fn(),
      delete: jest.fn(),
      count: jest.fn(),
      createQueryBuilder: jest.fn(),
    };

    // The service now runs every write through `withScopedDb`, so the former
    // QueryRunner is the transaction's EntityManager: `queryRunner.query` and
    // `queryRunner.manager.*` are the same jest.fn()s the manager exposes, which
    // keeps the assertions below pointed at the same calls they always were.
    chargeRepository = {
      delete: jest.fn().mockResolvedValue({ affected: 0 }),
      insert: jest.fn().mockResolvedValue({}),
    };
    findSplits = jest.fn().mockResolvedValue([]);
    const scoped = createScopedDbMocks([
      [ActionHistory, mockRepository],
      // `decimal_places` per currency, for the replay's precision refusal.
      [Currency, currencyPlacesRepoMock({ BTC: 8 })],
      // A re-inserted investment row's charge lines and the categories they
      // name (`restoreInvestmentCharges`, INV-CHARGE-001).
      [InvestmentTransactionCharge, chargeRepository],
      [Category, { find: jest.fn().mockResolvedValue([]) }],
      [SecuritySplit, { find: findSplits }],
      [
        Security,
        {
          findOne: jest.fn(async ({ where }: { where: { id: string } }) =>
            where.id === "sec-grant"
              ? {
                  id: "sec-grant",
                  symbol: "ACME ESO",
                  securityType: "EMPLOYEE_OPTION",
                  expirationDate: null,
                }
              : null,
          ),
        },
      ],
      [
        InvestmentTransaction,
        {
          find: jest.fn(
            async ({
              where,
            }: {
              where: { securityId: string; accountId: string };
            }) =>
              grantLedger.filter(
                (row) =>
                  row.securityId === where.securityId &&
                  row.accountId === where.accountId,
              ),
          ),
        },
      ],
      [UserPreference, { findOne: jest.fn().mockResolvedValue(null) }],
    ]);
    grantLedger = [];
    mockQueryRunner = {
      query: scoped.manager.query,
      manager: scoped.manager,
    };
    mockDataSource = scoped.dataSource;

    holdings = {
      rebuildAccountsFromTransactions: jest.fn().mockResolvedValue(undefined),
    };
    netWorth = { triggerDebouncedRecalc: jest.fn() };
    securityPrices = { repriceAfterEdit: jest.fn() };
    termDeposits = { restore: jest.fn().mockResolvedValue(undefined) };
    bondPrices = {
      clearEnginePrices: jest
        .fn()
        .mockResolvedValue({ deleted: 2, accountIds: ["acct-1"] }),
      publishClearedPrices: jest.fn(),
      recomputeLinkedSecurities: jest.fn().mockResolvedValue(undefined),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ActionHistoryService,
        {
          provide: DataSource,
          useValue: mockDataSource,
        },
        { provide: BondPriceService, useValue: bondPrices },
        { provide: TermDepositsService, useValue: termDeposits },
        { provide: HoldingsService, useValue: holdings },
        { provide: NetWorthService, useValue: netWorth },
        { provide: SecurityPriceService, useValue: securityPrices },
      ],
    }).compile();

    service = module.get<ActionHistoryService>(ActionHistoryService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe("record", () => {
    it("stays visible to settlePendingHistoryWrites until it has finished", async () => {
      // Every call site invokes `record` without `await`, so the write outlives
      // the request that caused it. A teardown that truncates `users` while one
      // is in flight gets a foreign key violation against a user that no longer
      // exists, and a fixture that writes several rows per test starts the next
      // test body with those chains still holding pooled connections -- which,
      // on a pool that waits forever for a free one, is a 30-second stall with
      // nothing naming the cause. Registering the promise is what lets a
      // teardown wait for it.
      let releaseSave: (value: unknown) => void = () => {};
      mockRepository.delete.mockResolvedValue({});
      mockRepository.create.mockReturnValue(mockAction);
      mockRepository.count.mockResolvedValue(0);
      mockRepository.save.mockReturnValue(
        new Promise((resolve) => {
          releaseSave = resolve;
        }),
      );

      void service.record(userId, {
        entityType: "tag",
        entityId: "entity-1",
        action: "create",
        description: 'Created tag "Test Tag"',
      });

      let settled = false;
      const settling = settlePendingHistoryWrites().then(() => {
        settled = true;
      });
      // Several microtask turns: enough for a settle that was going to resolve
      // immediately to have done so.
      await new Promise((resolve) => setImmediate(resolve));
      expect(settled).toBe(false);

      releaseSave(mockAction);
      await settling;
      expect(settled).toBe(true);
    });

    it("takes the history lock as the first query of the recording transaction, and of the prune", async () => {
      const order: string[] = [];
      mockQueryRunner.query.mockImplementation(async (sql: string) => {
        order.push(/pg_advisory_xact_lock/.test(sql) ? "lock" : "query");
        return [];
      });
      mockRepository.delete.mockImplementation(async () => {
        order.push("delete");
        return {};
      });
      mockRepository.create.mockReturnValue(mockAction);
      mockRepository.save.mockResolvedValue(mockAction);
      mockRepository.count.mockResolvedValue(0);

      await service.record(userId, {
        entityType: "tag",
        entityId: "entity-1",
        action: "create",
        description: "x",
      });

      // Record's transaction, then the prune's: each opens with the lock.
      expect(order).toEqual(["lock", "delete", "lock"]);
      expect(mockDataSource.transaction).toHaveBeenCalledTimes(2);
      expect(mockQueryRunner.query.mock.calls[0][1]).toEqual([11, userId]);
    });

    it("reports a failed recording as an error naming what cannot be undone", async () => {
      // Recording is best-effort so it cannot fail the user's operation, but the
      // operation succeeded and its undo entry did not -- the user will look for
      // an undo that is not there, so this is not a `warn` (DR-04-03).
      const errorSpy = jest
        .spyOn(Logger.prototype, "error")
        .mockImplementation();
      const warnSpy = jest.spyOn(Logger.prototype, "warn").mockImplementation();
      mockRepository.delete.mockResolvedValue({ affected: 0 });
      mockRepository.create.mockReturnValue(mockAction);
      mockRepository.save.mockRejectedValue(new Error("DB down"));

      const result = await service.record(userId, {
        entityType: "transaction",
        entityId: "tx-77",
        action: "delete",
        description: "Deleted a transaction",
      });

      expect(result).toBeNull();
      const message = String(errorSpy.mock.calls[0][0]);
      expect(message).toContain("delete");
      expect(message).toContain("transaction");
      expect(message).toContain("tx-77");
      expect(message).toContain("DB down");
      expect(warnSpy).not.toHaveBeenCalled();

      errorSpy.mockRestore();
      warnSpy.mockRestore();
    });

    it("should record an action", async () => {
      mockRepository.delete.mockResolvedValue({ affected: 0 });
      mockRepository.create.mockReturnValue(mockAction);
      mockRepository.save.mockResolvedValue(mockAction);
      mockRepository.count.mockResolvedValue(1);

      const result = await service.record(userId, {
        entityType: "tag",
        entityId: "entity-1",
        action: "create",
        afterData: { id: "entity-1", name: "Test Tag" },
        description: 'Created tag "Test Tag"',
      });

      expect(result).toEqual(mockAction);
      expect(mockRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          userId,
          entityType: "tag",
          entityId: "entity-1",
          action: "create",
        }),
      );
      expect(mockRepository.save).toHaveBeenCalled();
    });

    it("should persist the localization key and params", async () => {
      mockRepository.delete.mockResolvedValue({ affected: 0 });
      mockRepository.create.mockReturnValue(mockAction);
      mockRepository.save.mockResolvedValue(mockAction);
      mockRepository.count.mockResolvedValue(1);

      await service.record(userId, {
        entityType: "payee",
        entityId: "payee-1",
        action: "create",
        description: 'Created payee "Acme"',
        descriptionKey: "createdPayee",
        descriptionParams: { name: "Acme" },
      });

      expect(mockRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          descriptionKey: "createdPayee",
          descriptionParams: { name: "Acme" },
        }),
      );
    });

    it("should default localization fields to null when omitted", async () => {
      mockRepository.delete.mockResolvedValue({ affected: 0 });
      mockRepository.create.mockReturnValue(mockAction);
      mockRepository.save.mockResolvedValue(mockAction);
      mockRepository.count.mockResolvedValue(1);

      await service.record(userId, {
        entityType: "tag",
        entityId: "entity-1",
        action: "create",
        description: "test",
      });

      expect(mockRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          descriptionKey: null,
          descriptionParams: null,
        }),
      );
    });

    it("should clear redo stack when recording new action", async () => {
      mockRepository.delete.mockResolvedValue({ affected: 2 });
      mockRepository.create.mockReturnValue(mockAction);
      mockRepository.save.mockResolvedValue(mockAction);
      mockRepository.count.mockResolvedValue(1);

      await service.record(userId, {
        entityType: "tag",
        entityId: "entity-1",
        action: "create",
        description: "test",
      });

      expect(mockRepository.delete).toHaveBeenCalledWith({
        userId,
        isUndone: true,
      });
    });

    it("should skip recording if JSONB payload exceeds size limit", async () => {
      const largeData = { data: "x".repeat(600 * 1024) };

      const result = await service.record(userId, {
        entityType: "tag",
        entityId: "entity-1",
        action: "create",
        afterData: largeData,
        description: "test",
      });

      expect(result).toBeNull();
      expect(mockRepository.save).not.toHaveBeenCalled();
    });

    it("should not throw if recording fails", async () => {
      mockRepository.delete.mockRejectedValue(new Error("DB error"));

      const result = await service.record(userId, {
        entityType: "tag",
        entityId: "entity-1",
        action: "create",
        description: "test",
      });

      expect(result).toBeNull();
    });
  });

  describe("getHistory", () => {
    it("should return history for user", async () => {
      const mockHistory = [mockAction];
      mockRepository.find.mockResolvedValue(mockHistory);

      const result = await service.getHistory(userId, 50);

      expect(result).toEqual(mockHistory);
      expect(mockRepository.find).toHaveBeenCalledWith({
        where: { userId },
        order: { createdAt: "DESC" },
        take: 50,
      });
    });
  });

  describe("undo", () => {
    it("should throw NotFoundException if nothing to undo", async () => {
      mockRepository.findOne.mockResolvedValue(null);

      await expect(service.undo(userId)).rejects.toThrow(NotFoundException);
    });

    it("should undo a simple entity create (tag)", async () => {
      const createAction = {
        ...mockAction,
        action: "create",
        entityType: "tag",
        entityId: "tag-1",
        afterData: { id: "tag-1", name: "Test Tag" },
      };
      mockRepository.findOne.mockResolvedValue(createAction);
      mockQueryRunner.manager.delete.mockResolvedValue({ affected: 1 });
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });

      const result = await service.undo(userId);

      expect(result.description).toContain("Undone");
      expect(mockDataSource.transaction).toHaveBeenCalled();
      expect(mockQueryRunner.manager.delete).toHaveBeenCalled();
    });

    it("undoing a tag create strips its id from the schedules' tag_ids before the delete", async () => {
      mockRepository.findOne.mockResolvedValue({
        ...mockAction,
        action: "create",
        entityType: "tag",
        entityId: "TAG-1",
        afterData: { id: "TAG-1", name: "Test Tag" },
      });
      mockQueryRunner.manager.delete.mockResolvedValue({ affected: 1 });
      mockQueryRunner.query.mockImplementation(async (sql: string) =>
        String(sql).includes("FOR UPDATE") ? [{ name: "Test Tag" }] : [],
      );

      await service.undo(userId);

      const strip = mockQueryRunner.query.mock.calls.findIndex(([sql]) =>
        String(sql).includes("UPDATE scheduled_transactions"),
      );
      expect(strip).toBeGreaterThanOrEqual(0);
      expect(mockQueryRunner.query.mock.calls[strip][1]).toEqual([
        "tag-1",
        userId,
      ]);
      expect(
        mockQueryRunner.query.mock.invocationCallOrder[strip],
      ).toBeLessThan(
        mockQueryRunner.manager.delete.mock.invocationCallOrder[0],
      );
    });

    it("undoing a tag delete requires it again of the tax form lines it left (#3021)", async () => {
      mockRepository.findOne.mockResolvedValue({
        ...mockAction,
        action: "delete",
        entityType: "tag",
        entityId: "tag-1",
        beforeData: {
          id: "tag-1",
          name: "Family",
          color: null,
          icon: null,
          taxLineIds: ["link-1", "link-2"],
        },
      });
      mockQueryRunner.query.mockResolvedValue([]);

      await service.undo(userId);

      const calls = mockQueryRunner.query.mock.calls.map(([sql]) =>
        String(sql),
      );
      const reinsert = calls.findIndex((sql) =>
        sql.includes(`INSERT INTO "tags"`),
      );
      const restore = calls.findIndex((sql) =>
        sql.includes("INSERT INTO category_tax_line_tags"),
      );
      expect(reinsert).toBeGreaterThanOrEqual(0);
      expect(restore).toBeGreaterThan(reinsert);
      expect(mockQueryRunner.query.mock.calls[restore][1]).toEqual([
        userId,
        "tag-1",
        ["link-1", "link-2"],
      ]);
      // The snapshot's link ids are not a column of tags.
      expect(calls[reinsert]).not.toContain("tax_line_ids");
    });

    it("undoing a loan's creation clears the loan's link, then deletes its schedule", async () => {
      mockRepository.findOne.mockResolvedValue({
        ...mockAction,
        action: "create",
        entityType: "scheduled_transaction",
        entityId: "st-1",
        afterData: { id: "st-1", name: "Loan payment" },
      });
      mockQueryRunner.manager.delete.mockResolvedValue({ affected: 1 });
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });
      // Only the row lock answers; the schedule has no other reference.
      mockQueryRunner.query.mockImplementation(async (sql: string) =>
        String(sql).includes("FOR UPDATE") ? [{ name: "Loan payment" }] : [],
      );

      await service.undo(userId);

      expect(mockQueryRunner.manager.update).toHaveBeenCalledWith(
        Account,
        { userId, scheduledTransactionId: "st-1" },
        { scheduledTransactionId: null },
      );
      expect(
        mockQueryRunner.manager.update.mock.invocationCallOrder[0],
      ).toBeLessThan(
        mockQueryRunner.manager.delete.mock.invocationCallOrder[0],
      );
    });

    it("undoing a security create deletes its zero-quantity holdings first", async () => {
      mockRepository.findOne.mockResolvedValue({
        ...mockAction,
        action: "create",
        entityType: "security",
        entityId: "sec-1",
        afterData: { id: "sec-1", symbol: "ABC" },
      });
      mockQueryRunner.manager.delete.mockResolvedValue({ affected: 1 });
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });
      mockQueryRunner.query.mockImplementation(async (sql: string) =>
        String(sql).includes("FOR UPDATE") ? [{ name: "ABC" }] : [],
      );

      await service.undo(userId);

      const calls: [string][] = mockQueryRunner.query.mock.calls;
      const holdingsAt = calls.findIndex(([sql]) =>
        String(sql).includes("DELETE FROM holdings"),
      );
      expect(holdingsAt).toBeGreaterThanOrEqual(0);
      expect(
        mockQueryRunner.query.mock.invocationCallOrder[holdingsAt],
      ).toBeLessThan(
        mockQueryRunner.manager.delete.mock.invocationCallOrder[0],
      );
    });

    it("undoing a security edit restores its asset class and country split with its type (#3436)", async () => {
      const assetWeightings = [{ name: "Fixed Income", weight: 1 }];
      const countryWeightings = [{ name: "Canada", weight: 1 }];
      mockRepository.findOne.mockResolvedValue({
        ...mockAction,
        action: "update",
        entityType: "security",
        entityId: "sec-1",
        beforeData: {
          id: "sec-1",
          securityType: "GIC",
          assetWeightings,
          countryWeightings,
        },
        afterData: { id: "sec-1", securityType: "STOCK" },
      });
      mockQueryRunner.query.mockResolvedValue([]);
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });

      await service.undo(userId);

      expect(mockQueryRunner.manager.update).toHaveBeenCalledWith(
        Security,
        "sec-1",
        { securityType: "GIC", assetWeightings, countryWeightings },
      );
      // The type moved, so the contract terms are settled with it.
      expect(termDeposits.restore).toHaveBeenCalledWith(
        expect.anything(),
        userId,
        "sec-1",
        undefined,
      );
    });

    it("re-inserts a security's JSONB arrays as JSON, not as PostgreSQL arrays (#3436)", async () => {
      const assetWeightings = [{ name: "Fixed Income", weight: 1 }];
      mockRepository.findOne.mockResolvedValue({
        ...mockAction,
        action: "delete",
        entityType: "security",
        entityId: "sec-1",
        beforeData: { id: "sec-1", symbol: "GIC1", assetWeightings },
      });
      mockQueryRunner.query.mockResolvedValue([]);

      await service.undo(userId);

      const insert = mockQueryRunner.query.mock.calls.find(([sql]: [string]) =>
        String(sql).includes('INSERT INTO "securities"'),
      );
      expect(insert[0]).toContain('"asset_weightings"');
      expect(insert[1]).toContain(JSON.stringify(assetWeightings));
    });

    it("undoing a security create records the split history that goes with it", async () => {
      const entry = {
        id: "split-1",
        splitDate: "2020-08-31",
        newShares: 4,
        oldShares: 1,
        source: "MANUAL",
      };
      findSplits.mockResolvedValueOnce([entry]);
      mockRepository.findOne.mockResolvedValue({
        ...mockAction,
        action: "create",
        entityType: "security",
        entityId: "sec-1",
        afterData: { id: "sec-1", symbol: "ABC" },
      });
      mockQueryRunner.manager.delete.mockResolvedValue({ affected: 1 });
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });
      mockQueryRunner.query.mockImplementation(async (sql: string) =>
        String(sql).includes("FOR UPDATE") ? [{ name: "ABC" }] : [],
      );

      await service.undo(userId);

      expect(mockQueryRunner.manager.update).toHaveBeenCalledWith(
        ActionHistory,
        mockAction.id,
        {
          isUndone: true,
          afterData: { id: "sec-1", symbol: "ABC", splitHistory: [entry] },
        },
      );
    });

    it("should undo a simple entity delete (tag)", async () => {
      const deleteAction = {
        ...mockAction,
        action: "delete",
        entityType: "tag",
        entityId: "tag-1",
        beforeData: { id: "tag-1", name: "Test Tag", userId },
        afterData: null,
      };
      mockRepository.findOne.mockResolvedValue(deleteAction);
      mockQueryRunner.query.mockResolvedValue([]);
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });

      const result = await service.undo(userId);

      expect(result.description).toContain("Undone");
      expect(mockDataSource.transaction).toHaveBeenCalled();
      // Should have called query to re-insert
      expect(mockQueryRunner.query).toHaveBeenCalled();
    });

    it("should skip disallowed columns in beforeData during re-insert", async () => {
      const deleteAction = {
        ...mockAction,
        action: "delete",
        entityType: "tag",
        entityId: "tag-1",
        beforeData: {
          id: "tag-1",
          name: "Test Tag",
          userId,
          "'; DROP TABLE users; --": "evil",
        },
        afterData: null,
      };
      mockRepository.findOne.mockResolvedValue(deleteAction);
      mockQueryRunner.query.mockResolvedValue([]);
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });

      const result = await service.undo(userId);

      expect(result.description).toContain("Undone");
      expect(mockDataSource.transaction).toHaveBeenCalled();
      // The INSERT query should not contain the malicious column
      const insertCall = mockQueryRunner.query.mock.calls.find(
        (call: any[]) =>
          typeof call[0] === "string" && call[0].includes("INSERT INTO"),
      );
      expect(insertCall).toBeDefined();
      expect(insertCall[0]).not.toContain("DROP TABLE");
    });

    it("should undo a simple entity create (custom_report)", async () => {
      const createAction = {
        ...mockAction,
        action: "create",
        entityType: "custom_report",
        entityId: "report-1",
        afterData: { id: "report-1", name: "Monthly Expenses" },
      };
      mockRepository.findOne.mockResolvedValue(createAction);
      mockQueryRunner.manager.delete.mockResolvedValue({ affected: 1 });
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });

      const result = await service.undo(userId);

      expect(result.description).toContain("Undone");
      expect(mockDataSource.transaction).toHaveBeenCalled();
      expect(mockQueryRunner.manager.delete).toHaveBeenCalled();
    });

    it("should undo a simple entity delete (custom_report)", async () => {
      const deleteAction = {
        ...mockAction,
        action: "delete",
        entityType: "custom_report",
        entityId: "report-1",
        beforeData: {
          id: "report-1",
          name: "Monthly Expenses",
          userId,
          viewType: "BAR_CHART",
          timeframeType: "LAST_3_MONTHS",
          groupBy: "CATEGORY",
        },
        afterData: null,
      };
      mockRepository.findOne.mockResolvedValue(deleteAction);
      mockQueryRunner.query.mockResolvedValue([]);
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });

      const result = await service.undo(userId);

      expect(result.description).toContain("Undone");
      expect(mockDataSource.transaction).toHaveBeenCalled();
      expect(mockQueryRunner.query).toHaveBeenCalledWith(
        expect.stringContaining('INSERT INTO "custom_reports"'),
        expect.any(Array),
      );
    });

    it("should undo a simple entity update (custom_report)", async () => {
      const updateAction = {
        ...mockAction,
        action: "update",
        entityType: "custom_report",
        entityId: "report-1",
        beforeData: {
          id: "report-1",
          name: "Old Name",
          userId,
        },
        afterData: {
          id: "report-1",
          name: "New Name",
          userId,
        },
      };
      mockRepository.findOne.mockResolvedValue(updateAction);
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });

      const result = await service.undo(userId);

      expect(result.description).toContain("Undone");
      expect(mockDataSource.transaction).toHaveBeenCalled();
      expect(mockQueryRunner.manager.update).toHaveBeenCalledWith(
        expect.any(Function),
        "report-1",
        expect.objectContaining({ name: "Old Name" }),
      );
    });

    it("should throw ConflictException for unsupported table in re-insert", async () => {
      const deleteAction = {
        ...mockAction,
        action: "delete",
        entityType: "unsupported_entity",
        entityId: "entity-1",
        beforeData: { id: "entity-1", name: "test" },
        afterData: null,
      };
      mockRepository.findOne.mockResolvedValue(deleteAction);

      await expect(service.undo(userId)).rejects.toThrow(ConflictException);
      expect(mockDataSource.transaction).toHaveBeenCalled();
    });

    it("should rollback on error", async () => {
      const createAction = {
        ...mockAction,
        action: "create",
        entityType: "tag",
        entityId: "tag-1",
      };
      mockRepository.findOne.mockResolvedValue(createAction);
      mockQueryRunner.manager.delete.mockRejectedValue(new Error("DB error"));

      await expect(service.undo(userId)).rejects.toThrow("DB error");
      expect(mockDataSource.transaction).toHaveBeenCalled();
      expect(mockDataSource.transaction).toHaveBeenCalled();
    });
  });

  describe("undo and redo transaction and lock (#2709)", () => {
    const advisoryOnly = (calls: any[][]) =>
      calls.filter(([sql]) => /pg_advisory_xact_lock/.test(sql));

    it.each(["undo", "redo"] as const)(
      "%s reads, executes and marks in one transaction, the history lock first",
      async (which) => {
        mockRepository.findOne.mockResolvedValue({
          ...mockAction,
          isUndone: which === "redo",
          action: "create",
          entityType: "tag",
          entityId: "tag-1",
          afterData: { id: "tag-1", name: "T" },
        });
        mockQueryRunner.manager.delete.mockResolvedValue({ affected: 1 });
        mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });
        mockQueryRunner.query.mockResolvedValue([{ name: "T" }]);
        const order: string[] = [];
        mockQueryRunner.query.mockImplementation(async (sql: string) => {
          order.push(/pg_advisory_xact_lock/.test(sql) ? "lock" : "query");
          return [{ name: "T" }];
        });
        mockRepository.findOne.mockImplementation(async () => {
          order.push("read");
          return {
            ...mockAction,
            isUndone: which === "redo",
            action: "create",
            entityType: "tag",
            entityId: "tag-1",
            afterData: { id: "tag-1", name: "T" },
          };
        });
        mockQueryRunner.manager.update.mockImplementation(async () => {
          order.push("mark");
          return { affected: 1 };
        });

        await service[which](userId);

        expect(mockDataSource.transaction).toHaveBeenCalledTimes(1);
        // A peek at the entry, then the history lock, then the read it
        // replays; a tag's replay takes no abbreviation-namespace lock.
        expect(order.slice(0, 3)).toEqual(["read", "lock", "read"]);
        expect(order[order.length - 1]).toBe("mark");
        const advisory = advisoryOnly(mockQueryRunner.query.mock.calls);
        expect(advisory).toHaveLength(1);
        expect(advisory[0][1]).toEqual([11, userId]);
      },
    );

    it("takes the lock before it finds there is nothing to undo", async () => {
      mockRepository.findOne.mockResolvedValue(null);
      await expect(service.undo(userId)).rejects.toThrow(NotFoundException);
      expect(advisoryOnly(mockQueryRunner.query.mock.calls)).toHaveLength(1);
    });

    it.each(["payee", "category"])(
      "takes the abbreviation-namespace lock before the history lock to replay a %s",
      async (entityType) => {
        mockRepository.findOne.mockResolvedValueOnce({ id: "a1", entityType });
        mockRepository.findOne.mockResolvedValueOnce(null);
        await expect(service.undo(userId)).rejects.toThrow(NotFoundException);
        const advisory = advisoryOnly(mockQueryRunner.query.mock.calls);
        expect(advisory.map(([, params]) => params)).toEqual([
          [13, userId],
          [11, userId],
        ]);
      },
    );
  });

  describe("status restore of an edit undone later (#2709 M-3, M-17)", () => {
    const editAction = (before: object, after: object) => ({
      ...mockAction,
      entityType: "transaction",
      action: "update",
      entityId: "tx-1",
      beforeData: { accountId: "acc-1", ...before },
      afterData: { accountId: "acc-1", ...after },
    });
    const arrangeRow = (action: unknown, status: string) => {
      mockRepository.findOne.mockResolvedValue(action);
      mockQueryRunner.manager.findOne.mockResolvedValue({
        id: "tx-1",
        userId,
        accountId: "acc-1",
        status,
      });
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });
      mockQueryRunner.query.mockResolvedValue([
        { opening_balance: "0", tx_sum: "0" },
      ]);
    };
    const writtenKeys = () =>
      mockQueryRunner.manager.update.mock.calls
        .filter(([entity]: any[]) => entity === Transaction)
        .flatMap(([, , fields]: any[]) => Object.keys(fields));

    it("leaves a VOID done after an edit that did not change the status", async () => {
      arrangeRow(
        editAction(
          { status: "UNRECONCILED", description: "old" },
          { status: "UNRECONCILED", description: "new" },
        ),
        "VOID",
      );
      await service.undo(userId);
      expect(writtenKeys()).toContain("description");
      expect(writtenKeys()).not.toContain("status");
    });

    it("leaves the status when the edit's after snapshot holds none", async () => {
      arrangeRow(
        editAction(
          { status: "CLEARED", description: "old" },
          { description: "new" },
        ),
        "VOID",
      );
      await service.undo(userId);
      expect(writtenKeys()).not.toContain("status");
    });

    it("refuses before any write when the status moved after the edit that set it", async () => {
      arrangeRow(
        editAction({ status: "UNRECONCILED" }, { status: "CLEARED" }),
        "VOID",
      );
      await expect(service.undo(userId)).rejects.toMatchObject({
        response: expect.objectContaining({
          errorCode: "UNDO_STATUS_CHANGED_SINCE",
        }),
      });
      expect(mockQueryRunner.manager.update).not.toHaveBeenCalled();
    });

    it("writes no status and refuses nothing when the row already holds the old status", async () => {
      arrangeRow(
        editAction(
          { status: "UNRECONCILED", description: "old" },
          { status: "CLEARED", description: "new" },
        ),
        "UNRECONCILED",
      );
      await service.undo(userId);
      expect(writtenKeys()).toContain("description");
      expect(writtenKeys()).not.toContain("status");
    });

    it("restores the status the edit changed while the row still holds the edit's result", async () => {
      arrangeRow(
        editAction({ status: "UNRECONCILED" }, { status: "CLEARED" }),
        "CLEARED",
      );
      await service.undo(userId);
      expect(writtenKeys()).toContain("status");
    });

    describe("bulk update", () => {
      const bulk = (before: object[], after: object[]) => ({
        ...mockAction,
        entityType: "bulk_transaction",
        action: "bulk_update",
        entityId: null,
        beforeData: { transactions: before },
        afterData: { transactions: after },
      });
      const arrangeBulk = (
        action: unknown,
        rows: Record<string, any>,
        {
          parents = [] as string[],
          investmentParents = [] as string[],
          transferParents = [] as string[],
        } = {},
      ) => {
        mockRepository.findOne.mockResolvedValue(action);
        mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });
        mockLockedRows(rows);
        const answer = mockQueryRunner.query.getMockImplementation()!;
        mockQueryRunner.query.mockImplementation(
          async (sql: string, params: unknown[]) => {
            if (/is_split = true/.test(sql)) {
              return parents.map((id) => ({ id }));
            }
            if (/FROM transaction_splits/.test(sql)) {
              // Each kind answers only a query that asks for it.
              return [
                ...(/kind = 'investment'/.test(sql) ? investmentParents : []),
                ...(/transfer_account_id|linked_transaction_id/.test(sql)
                  ? transferParents
                  : []),
              ].map((id) => ({ id }));
            }
            return answer(sql, params);
          },
        );
      };

      it("restores only the rows whose status the batch changed", async () => {
        arrangeBulk(
          bulk(
            [
              { id: "tx-1", accountId: "acc-1", status: "UNRECONCILED" },
              { id: "tx-2", accountId: "acc-1", status: "CLEARED" },
            ],
            [
              {
                id: "tx-1",
                accountId: "acc-1",
                status: "CLEARED",
                description: "x",
              },
              { id: "tx-2", accountId: "acc-1", description: "x" },
            ],
          ),
          {
            "tx-1": { account_id: "acc-1", amount: "1", status: "CLEARED" },
            "tx-2": { account_id: "acc-1", amount: "1", status: "VOID" },
          },
        );
        await service.undo(userId);
        const byId = Object.fromEntries(
          mockQueryRunner.manager.update.mock.calls
            .filter(([entity]: any[]) => entity === Transaction)
            .map(([, id, fields]: any[]) => [id, fields]),
        );
        expect(byId["tx-1"]).toEqual({
          accountId: "acc-1",
          status: "UNRECONCILED",
        });
        expect(byId["tx-2"]).toEqual({ accountId: "acc-1" });
      });

      it("refuses the whole batch before the first write when one row's status moved", async () => {
        arrangeBulk(
          bulk(
            [
              { id: "tx-1", accountId: "acc-1", status: "UNRECONCILED" },
              { id: "tx-2", accountId: "acc-1", status: "UNRECONCILED" },
            ],
            [
              {
                id: "tx-1",
                accountId: "acc-1",
                status: "CLEARED",
                description: "x",
              },
              {
                id: "tx-2",
                accountId: "acc-1",
                status: "CLEARED",
                description: "x",
              },
            ],
          ),
          {
            "tx-1": { account_id: "acc-1", amount: "1", status: "CLEARED" },
            "tx-2": { account_id: "acc-1", amount: "1", status: "VOID" },
          },
        );
        await expect(service.undo(userId)).rejects.toMatchObject({
          response: expect.objectContaining({
            errorCode: "UNDO_STATUS_CHANGED_SINCE",
          }),
        });
        expect(mockQueryRunner.manager.update).not.toHaveBeenCalled();
      });

      const voidParent = (lines: {
        investmentParents?: string[];
        transferParents?: string[];
      }) =>
        arrangeBulk(
          bulk(
            [{ id: "p-1", accountId: "acc-1", status: "UNRECONCILED" }],
            [{ id: "p-1", accountId: "acc-1", status: "VOID" }],
          ),
          {
            "p-1": {
              account_id: "acc-1",
              amount: "-100",
              status: "VOID",
              is_split: true,
            },
          },
          { parents: ["p-1"], ...lines },
        );

      it("refuses to un-VOID a split parent that holds an investment line, before any write", async () => {
        voidParent({ investmentParents: ["p-1"] });
        await expect(service.undo(userId)).rejects.toMatchObject({
          response: expect.objectContaining({
            errorCode: "UNDO_VOID_WITH_LEGS",
          }),
        });
        expect(mockQueryRunner.manager.update).not.toHaveBeenCalled();
      });

      it("restores a split parent whose lines are all categories", async () => {
        voidParent({});
        await service.undo(userId);
        expect(mockQueryRunner.manager.update).toHaveBeenCalledWith(
          Transaction,
          "p-1",
          { accountId: "acc-1", status: "UNRECONCILED" },
        );
      });

      it("restores a split parent holding a transfer line with its counterpart, which the snapshot holds", async () => {
        arrangeBulk(
          bulk(
            [
              { id: "p-1", accountId: "acc-1", status: "UNRECONCILED" },
              { id: "c-1", accountId: "acc-2", status: "UNRECONCILED" },
            ],
            [
              { id: "p-1", accountId: "acc-1", status: "VOID" },
              { id: "c-1", accountId: "acc-2", status: "VOID" },
            ],
          ),
          {
            "p-1": {
              account_id: "acc-1",
              amount: "-100",
              status: "VOID",
              is_split: true,
            },
            "c-1": { account_id: "acc-2", amount: "40", status: "VOID" },
          },
          { parents: ["p-1"], transferParents: ["p-1"] },
        );
        await service.undo(userId);
        for (const id of ["p-1", "c-1"]) {
          expect(mockQueryRunner.manager.update).toHaveBeenCalledWith(
            Transaction,
            id,
            expect.objectContaining({ status: "UNRECONCILED" }),
          );
        }
      });

      it("restores a status carried by an entry followed by a partner entry of the same id", async () => {
        arrangeBulk(
          bulk(
            [{ id: "tx-1", accountId: "acc-1", status: "UNRECONCILED" }],
            [
              {
                id: "tx-1",
                accountId: "acc-1",
                status: "CLEARED",
                description: "x",
              },
              { id: "tx-1", accountId: "acc-1", categoryId: "cat-1" },
            ],
          ),
          { "tx-1": { account_id: "acc-1", amount: "1", status: "CLEARED" } },
        );
        await service.undo(userId);
        expect(mockQueryRunner.manager.update).toHaveBeenCalledWith(
          Transaction,
          "tx-1",
          expect.objectContaining({ status: "UNRECONCILED" }),
        );
      });

      describe("a status-only row (a leg dragged in by its pair)", () => {
        // Leg A was selected and set to CLEARED; its VOID pair B was dragged
        // in and the batch wrote it UNRECONCILED, which the entry records.
        const draggedPair = (bStatusNow: string) =>
          arrangeBulk(
            bulk(
              [
                { id: "a", accountId: "acc-1", status: "VOID" },
                { id: "b", accountId: "acc-2", status: "VOID" },
              ],
              [
                { id: "a", accountId: "acc-1", status: "CLEARED" },
                { id: "b", accountId: "acc-2", status: "UNRECONCILED" },
              ],
            ),
            {
              a: { account_id: "acc-1", amount: "-5", status: "CLEARED" },
              b: { account_id: "acc-2", amount: "5", status: bStatusNow },
            },
          );

        it("restores both legs to VOID, the dragged leg from the status the batch wrote it", async () => {
          draggedPair("UNRECONCILED");
          await service.undo(userId);
          for (const id of ["a", "b"]) {
            expect(mockQueryRunner.manager.update).toHaveBeenCalledWith(
              Transaction,
              id,
              expect.objectContaining({ status: "VOID" }),
            );
          }
        });

        it("refuses before any write when the row's VOID-ness moved since", async () => {
          arrangeBulk(
            bulk(
              [{ id: "b", accountId: "acc-2", status: "CLEARED" }],
              [{ id: "b", accountId: "acc-2", status: "RECONCILED" }],
            ),
            { b: { account_id: "acc-2", amount: "5", status: "VOID" } },
          );
          await expect(service.undo(userId)).rejects.toMatchObject({
            response: expect.objectContaining({
              errorCode: "UNDO_STATUS_CHANGED_SINCE",
            }),
          });
          expect(mockQueryRunner.manager.update).not.toHaveBeenCalled();
        });
      });

      describe("a selected row of a status-only update", () => {
        const statusOnly = (current: string) =>
          arrangeBulk(
            bulk(
              [{ id: "tx-1", accountId: "acc-1", status: "UNRECONCILED" }],
              [{ id: "tx-1", accountId: "acc-1", status: "CLEARED" }],
            ),
            { "tx-1": { account_id: "acc-1", amount: "1", status: current } },
          );

        it("restores the status the edit wrote over (mark as Cleared, undone)", async () => {
          statusOnly("CLEARED");
          await service.undo(userId);
          expect(mockQueryRunner.manager.update).toHaveBeenCalledWith(
            Transaction,
            "tx-1",
            expect.objectContaining({ status: "UNRECONCILED" }),
          );
        });

        it("writes no status and refuses nothing when the row already holds the old one", async () => {
          statusOnly("UNRECONCILED");
          await service.undo(userId);
          expect(
            mockQueryRunner.manager.update.mock.calls
              .filter(([entity]: any[]) => entity === Transaction)
              .flatMap(([, , fields]: any[]) => Object.keys(fields)),
          ).not.toContain("status");
        });

        it.each(["VOID"])(
          "refuses a row changed to %s since, before any write",
          async (current) => {
            statusOnly(current);
            await expect(service.undo(userId)).rejects.toMatchObject({
              response: expect.objectContaining({
                errorCode: "UNDO_STATUS_CHANGED_SINCE",
              }),
            });
            expect(mockQueryRunner.manager.update).not.toHaveBeenCalled();
          },
        );
      });
    });
  });

  describe("redo", () => {
    it("should throw NotFoundException if nothing to redo", async () => {
      mockRepository.findOne.mockResolvedValue(null);

      await expect(service.redo(userId)).rejects.toThrow(NotFoundException);
    });

    it("should redo an undone action", async () => {
      const undoneAction = {
        ...mockAction,
        action: "delete",
        entityType: "tag",
        entityId: "tag-1",
        isUndone: true,
        beforeData: { id: "tag-1", name: "Test Tag", userId },
        afterData: null,
      };
      mockRepository.findOne.mockResolvedValue(undoneAction);
      mockQueryRunner.manager.delete.mockResolvedValue({ affected: 1 });
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });

      const result = await service.redo(userId);

      expect(result.description).toContain("Redone");
      expect(mockDataSource.transaction).toHaveBeenCalled();
    });
  });

  describe("a category delete that moved rows (reassignTo)", () => {
    const moved = {
      to: "cat-2",
      transactions: ["t1"],
      transactionSplits: [],
      scheduled: ["s1"],
      scheduledSplits: [],
      overrides: [],
      overrideSplits: [
        { id: "o1", before: [{ c: "cat-1" }], after: [{ c: "cat-2" }] },
      ],
    };
    const deleteAction = (isUndone: boolean) => ({
      ...mockAction,
      action: "delete",
      entityType: "category",
      entityId: "cat-1",
      isUndone,
      beforeData: { id: "cat-1", name: "Food", movedRows: moved },
      afterData: null,
    });
    const sqls = () =>
      mockQueryRunner.query.mock.calls.map(([sql]: [string]) => String(sql));

    it("undo re-inserts the category without movedRows, then moves back only rows still on the target", async () => {
      mockRepository.findOne.mockResolvedValue(deleteAction(false));
      mockQueryRunner.query.mockResolvedValue([]);
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });

      await service.undo(userId);

      const insert = mockQueryRunner.query.mock.calls.find(([sql]: [string]) =>
        String(sql).includes(`INSERT INTO "categories"`),
      );
      expect(insert[0]).not.toContain("moved_rows");
      expect(insert[1]).not.toContainEqual(moved);
      const back = mockQueryRunner.query.mock.calls.find(([sql]: [string]) =>
        String(sql).startsWith("UPDATE transactions x"),
      );
      // CAS guard: only rows that still point at the target move back.
      expect(back[0]).toContain("x.category_id IS NOT DISTINCT FROM $4::uuid");
      expect(back[0]).toContain("x.user_id = $2");
      expect(back[1]).toEqual(["cat-1", userId, ["t1"], "cat-2"]);
      expect(
        sqls().some((q) => q.startsWith("UPDATE scheduled_transactions x")),
      ).toBe(true);
      // The re-insert comes first.
      expect(
        sqls().findIndex((q) => q.includes(`INSERT INTO "categories"`)),
      ).toBeLessThan(
        sqls().findIndex((q) => q.startsWith("UPDATE transactions x")),
      );
    });

    it("undo restores override JSON only where it still equals what the delete wrote", async () => {
      mockRepository.findOne.mockResolvedValue(deleteAction(false));
      mockQueryRunner.query.mockResolvedValue([]);
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });

      await service.undo(userId);

      const call = mockQueryRunner.query.mock.calls.find(([sql]: [string]) =>
        String(sql).includes("jsonb_to_recordset"),
      );
      expect(call[0]).toContain("o.splits = r.expect");
      expect(JSON.parse(call[1][0])).toEqual([
        { id: "o1", set: [{ c: "cat-1" }], expect: [{ c: "cat-2" }] },
      ]);
    });

    it("undo of a delete without movedRows moves nothing", async () => {
      mockRepository.findOne.mockResolvedValue({
        ...deleteAction(false),
        beforeData: { id: "cat-1", name: "Food" },
      });
      mockQueryRunner.query.mockResolvedValue([]);
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });

      await service.undo(userId);

      expect(sqls().some((q) => q.startsWith("UPDATE "))).toBe(false);
    });

    it("redo moves the same rows to the target again before the reference check and delete", async () => {
      mockRepository.findOne.mockResolvedValue(deleteAction(true));
      mockQueryRunner.query.mockImplementation(async (sql: string) =>
        String(sql).startsWith("SELECT id FROM categories")
          ? [{ id: "x" }]
          : String(sql).includes("FOR UPDATE")
            ? [{ name: "Food" }]
            : [],
      );
      mockQueryRunner.manager.delete.mockResolvedValue({ affected: 1 });
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });

      await service.redo(userId);

      const move = mockQueryRunner.query.mock.calls.find(([sql]: [string]) =>
        String(sql).startsWith("UPDATE transactions x"),
      );
      // From the restored category to the target.
      expect(move[1]).toEqual(["cat-2", userId, ["t1"], "cat-1"]);
      const locks = mockQueryRunner.query.mock.calls
        .filter(([sql]: [string]) =>
          String(sql).startsWith("SELECT id FROM categories"),
        )
        .map(([, p]: [string, string[]]) => p[0]);
      // Lock order by id: cat-1 before cat-2.
      expect(locks.slice(0, 2)).toEqual(["cat-1", "cat-2"]);
      expect(
        mockQueryRunner.query.mock.invocationCallOrder[
          mockQueryRunner.query.mock.calls.indexOf(move)
        ],
      ).toBeLessThan(
        mockQueryRunner.manager.delete.mock.invocationCallOrder[0],
      );
      expect(mockQueryRunner.manager.delete).toHaveBeenCalled();
    });

    it("redo refuses when the target category no longer exists, and deletes nothing", async () => {
      mockRepository.findOne.mockResolvedValue(deleteAction(true));
      mockQueryRunner.query.mockImplementation(
        async (sql: string, p: string[]) =>
          String(sql).startsWith("SELECT id FROM categories")
            ? p[0] === "cat-2"
              ? []
              : [{ id: "cat-1" }]
            : [],
      );

      await expect(service.redo(userId)).rejects.toThrow(NotFoundException);

      expect(sqls().some((q) => q.startsWith("UPDATE "))).toBe(false);
      expect(mockQueryRunner.manager.delete).not.toHaveBeenCalled();
    });
  });

  // A delete moves a retirement plan kind's category to the reassign target,
  // or clears it on a plain delete; the entry lists the kinds, so the undo
  // puts each back on the restored category and the redo repeats the delete.
  describe("a category delete that moved or cleared retirement plan kinds", () => {
    const movedKinds = (to: string | null) => ({
      to,
      transactions: [],
      transactionSplits: [],
      scheduled: [],
      scheduledSplits: [],
      overrides: [],
      overrideSplits: [],
      investmentCharges: [],
      investmentIncome: [],
      retirementPlanKinds: ["kind-1"],
    });
    const deleteAction = (isUndone: boolean, to: string | null) => ({
      ...mockAction,
      action: "delete",
      entityType: "category",
      entityId: "cat-1",
      isUndone,
      beforeData: { id: "cat-1", name: "Food", movedRows: movedKinds(to) },
      afterData: null,
    });
    const kindMoves = () =>
      mockQueryRunner.query.mock.calls.filter(([sql]: [string]) =>
        String(sql).startsWith("UPDATE retirement_plan_kinds"),
      );

    it.each([
      ["a reassigning delete", "cat-2"],
      ["a plain delete", null],
    ])(
      "undo of %s puts each listed kind back on the restored category, where it still reads what the delete wrote",
      async (_label, to) => {
        mockRepository.findOne.mockResolvedValue(deleteAction(false, to));
        mockQueryRunner.query.mockResolvedValue([]);
        mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });

        await service.undo(userId);

        const [move] = kindMoves();
        expect(move[0]).toContain("category_id IS NOT DISTINCT FROM $3::uuid");
        expect(move[0]).toContain("id = ANY($4::uuid[])");
        expect(move[1]).toEqual(["cat-1", userId, to, ["kind-1"]]);
        const sqls = mockQueryRunner.query.mock.calls.map(([sql]: [string]) =>
          String(sql),
        );
        // After the category row exists again, or its foreign key refuses.
        expect(
          sqls.findIndex((q) => q.includes(`INSERT INTO "categories"`)),
        ).toBeLessThan(
          sqls.findIndex((q) => q.startsWith("UPDATE retirement_plan_kinds")),
        );
      },
    );

    it("undo of a reassigning delete that cleared a kind puts it back from null, not from the target", async () => {
      mockRepository.findOne.mockResolvedValue({
        ...deleteAction(false, "cat-2"),
        beforeData: {
          id: "cat-1",
          name: "Food",
          movedRows: {
            ...movedKinds("cat-2"),
            retirementPlanKinds: [],
            retirementPlanKindsCleared: ["kind-1"],
          },
        },
      });
      mockQueryRunner.query.mockResolvedValue([]);
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });

      await service.undo(userId);

      expect(kindMoves().map(([, p]: [string, unknown[]]) => p)).toEqual([
        ["cat-1", userId, null, ["kind-1"]],
      ]);
    });

    // Redo reads the kinds on the category now (a kind linked to the restored
    // category after the undo included), moves or clears them by the delete's
    // rule decided again, and writes what it did into the entry, so the next
    // undo restores those and not the original delete's list.
    describe("redo", () => {
      const answer = (takes: boolean, kinds: string[]) =>
        mockQueryRunner.query.mockImplementation(async (sql: string) => {
          const q = String(sql);
          if (q.startsWith("SELECT id FROM categories")) return [{ id: "x" }];
          if (q.includes('AS "takes"')) return [{ takes }];
          if (q.startsWith("UPDATE retirement_plan_kinds")) {
            return [kinds.map((id) => ({ id })), kinds.length];
          }
          if (q.includes("FOR UPDATE")) return [{ name: "Food" }];
          return [];
        });
      const written = () =>
        mockQueryRunner.manager.update.mock.calls.find(
          ([entity]: [unknown]) => entity === ActionHistory,
        );

      beforeEach(() => {
        mockQueryRunner.manager.delete.mockResolvedValue({ affected: 1 });
        mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });
      });

      it.each([
        [
          "a target with no subcategory and no row",
          true,
          "cat-2",
          [],
          ["kind-2"],
        ],
        ["a target with rows or subcategories", false, null, ["kind-2"], []],
      ])(
        "of a reassigning delete onto %s moves or clears every kind on the category now, and records it",
        async (_label, takes, kindTo, cleared, moved) => {
          mockRepository.findOne.mockResolvedValue(deleteAction(true, "cat-2"));
          answer(takes, ["kind-2"]);

          await service.redo(userId);

          const [move] = kindMoves();
          // Every kind on the category now, not the recorded ids.
          expect(move[0]).not.toContain("ANY($4");
          expect(move[1]).toEqual([kindTo, userId, "cat-1"]);
          expect(
            mockQueryRunner.query.mock.invocationCallOrder[
              mockQueryRunner.query.mock.calls.indexOf(move)
            ],
          ).toBeLessThan(
            mockQueryRunner.manager.delete.mock.invocationCallOrder[0],
          );
          expect(written()).toEqual([
            ActionHistory,
            "action-1",
            {
              isUndone: false,
              beforeData: {
                id: "cat-1",
                name: "Food",
                movedRows: {
                  ...movedKinds("cat-2"),
                  retirementPlanKinds: moved,
                  retirementPlanKindsCleared: cleared,
                },
              },
            },
          ]);
        },
      );

      it("decides whether the target takes the kinds before the redo moves its rows onto it", async () => {
        mockRepository.findOne.mockResolvedValue({
          ...deleteAction(true, "cat-2"),
          beforeData: {
            id: "cat-1",
            name: "Food",
            movedRows: { ...movedKinds("cat-2"), transactions: ["t1"] },
          },
        });
        answer(true, ["kind-1"]);

        await service.redo(userId);

        const sqls = mockQueryRunner.query.mock.calls.map(([sql]: [string]) =>
          String(sql),
        );
        const check = sqls.findIndex((q) => q.includes('AS "takes"'));
        expect(mockQueryRunner.query.mock.calls[check][1]).toEqual([
          userId,
          "cat-2",
          "cat-1",
        ]);
        expect(check).toBeLessThan(
          sqls.findIndex((q) => q.startsWith("UPDATE transactions x")),
        );
      });

      it("of a plain delete clears every kind on the category now and records it", async () => {
        mockRepository.findOne.mockResolvedValue(deleteAction(true, null));
        answer(true, ["kind-2"]);

        await service.redo(userId);

        expect(kindMoves().map(([, p]: [string, unknown[]]) => p)).toEqual([
          [null, userId, "cat-1"],
        ]);
        expect(
          mockQueryRunner.query.mock.calls.some(([sql]: [string]) =>
            String(sql).includes('AS "takes"'),
          ),
        ).toBe(false);
        expect(written()?.[2].beforeData.movedRows).toEqual({
          ...movedKinds(null),
          retirementPlanKinds: ["kind-2"],
          retirementPlanKindsCleared: [],
        });
      });

      it("of a delete that moved nothing clears a kind linked since, and records it as a plain delete's", async () => {
        mockRepository.findOne.mockResolvedValue({
          ...deleteAction(true, null),
          beforeData: { id: "cat-1", name: "Food" },
        });
        answer(true, ["kind-2"]);

        await service.redo(userId);

        expect(kindMoves().map(([, p]: [string, unknown[]]) => p)).toEqual([
          [null, userId, "cat-1"],
        ]);
        expect(written()?.[2]).toEqual({
          isUndone: false,
          beforeData: {
            id: "cat-1",
            name: "Food",
            movedRows: {
              to: null,
              transactions: [],
              transactionSplits: [],
              scheduled: [],
              scheduledSplits: [],
              overrides: [],
              overrideSplits: [],
              retirementPlanKinds: ["kind-2"],
              retirementPlanKindsCleared: [],
            },
          },
        });
      });

      it("of a delete that moved nothing, with no kind on the category, leaves the entry as recorded", async () => {
        mockRepository.findOne.mockResolvedValue({
          ...deleteAction(true, null),
          beforeData: { id: "cat-1", name: "Food" },
        });
        answer(true, []);

        await service.redo(userId);

        expect(written()?.[2]).toEqual({ isUndone: false });
      });
    });
  });

  // A plain payee delete clears a retirement plan kind's payee itself and
  // lists the kinds, so the undo puts each back on the restored payee and the
  // redo clears them again (docs/specs/retirement-accounts.md 6.4).
  describe("a payee delete that cleared retirement plan kinds", () => {
    const deleteAction = (isUndone: boolean) => ({
      ...mockAction,
      action: "delete",
      entityType: "payee",
      entityId: "payee-1",
      isUndone,
      beforeData: {
        id: "payee-1",
        name: "Employer",
        abbreviations: [],
        retirementPlanKinds: ["kind-1"],
      },
      afterData: null,
    });
    const sqls = () =>
      mockQueryRunner.query.mock.calls.map(([sql]: [string]) => String(sql));
    const kindMoves = () =>
      mockQueryRunner.query.mock.calls.filter(([sql]: [string]) =>
        String(sql).startsWith("UPDATE retirement_plan_kinds"),
      );

    it("undo re-inserts the payee, then puts each listed kind back where it still names no payee", async () => {
      mockRepository.findOne.mockResolvedValue(deleteAction(false));
      mockQueryRunner.query.mockResolvedValue([]);

      await service.undo(userId);

      const [move] = kindMoves();
      expect(move[0]).toContain("payee_id IS NOT DISTINCT FROM $3::uuid");
      expect(move[0]).toContain("id = ANY($4::uuid[])");
      expect(move[1]).toEqual(["payee-1", userId, null, ["kind-1"]]);
      const insert = sqls().findIndex((q) =>
        q.includes(`INSERT INTO "payees"`),
      );
      expect(insert).toBeGreaterThanOrEqual(0);
      // After the payee row exists again, or its foreign key refuses.
      expect(insert).toBeLessThan(
        sqls().findIndex((q) => q.startsWith("UPDATE retirement_plan_kinds")),
      );
      // The list is not a payee column.
      expect(sqls()[insert]).not.toContain("retirement");
    });

    it("redo locks the payee, clears every kind naming it now, and records those in the entry", async () => {
      mockRepository.findOne.mockResolvedValue(deleteAction(true));
      mockQueryRunner.query.mockImplementation(async (sql: string) => {
        const q = String(sql);
        if (q.startsWith("SELECT id FROM payees")) return [{ id: "payee-1" }];
        // kind-2 was given the restored payee after the undo; kind-1 was
        // given another since and is not cleared or recorded.
        if (q.startsWith("UPDATE retirement_plan_kinds")) {
          return [[{ id: "kind-2" }], 1];
        }
        return [];
      });
      mockQueryRunner.manager.delete.mockResolvedValue({ affected: 1 });
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });

      await service.redo(userId);

      const lock = sqls().findIndex((q) =>
        q.startsWith("SELECT id FROM payees"),
      );
      expect(sqls()[lock]).toContain("FOR UPDATE");
      const [move] = kindMoves();
      expect(move[0]).not.toContain("ANY($4");
      expect(move[1]).toEqual([null, userId, "payee-1"]);
      expect(lock).toBeLessThan(mockQueryRunner.query.mock.calls.indexOf(move));
      expect(
        mockQueryRunner.query.mock.invocationCallOrder[
          mockQueryRunner.query.mock.calls.indexOf(move)
        ],
      ).toBeLessThan(
        mockQueryRunner.manager.delete.mock.invocationCallOrder[0],
      );
      expect(mockQueryRunner.manager.update).toHaveBeenCalledWith(
        ActionHistory,
        "action-1",
        {
          isUndone: false,
          beforeData: {
            ...deleteAction(true).beforeData,
            retirementPlanKinds: ["kind-2"],
          },
        },
      );
    });

    it("redo drops the entry's list when no kind names the payee now", async () => {
      mockRepository.findOne.mockResolvedValue(deleteAction(true));
      mockQueryRunner.query.mockImplementation(async (sql: string) =>
        String(sql).startsWith("SELECT id FROM payees")
          ? [{ id: "payee-1" }]
          : String(sql).startsWith("UPDATE retirement_plan_kinds")
            ? [[], 0]
            : [],
      );
      mockQueryRunner.manager.delete.mockResolvedValue({ affected: 1 });
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });

      await service.redo(userId);

      const { retirementPlanKinds: _kinds, ...before } =
        deleteAction(true).beforeData;
      expect(mockQueryRunner.manager.update).toHaveBeenCalledWith(
        ActionHistory,
        "action-1",
        { isUndone: false, beforeData: before },
      );
    });

    it("undo of a delete that cleared none moves no kind", async () => {
      const { retirementPlanKinds: _kinds, ...before } =
        deleteAction(false).beforeData;
      mockRepository.findOne.mockResolvedValue({
        ...deleteAction(false),
        beforeData: before,
      });
      mockQueryRunner.query.mockResolvedValue([]);

      await service.undo(userId);

      expect(kindMoves()).toEqual([]);
    });
  });

  // Undoing a create deletes the payee or category, and ON DELETE SET NULL
  // would clear a kind named since with nothing recorded to put it back: the
  // undo is refused while a kind names it, as for any other row using it. A
  // delete's redo is not, since the delete clears and records its kinds.
  describe("an undo of a payee or category create that a retirement plan kind names", () => {
    const createAction = (entityType: string, isUndone = false) => ({
      ...mockAction,
      action: isUndone ? "delete" : "create",
      entityType,
      entityId: `${entityType}-1`,
      isUndone,
      beforeData: isUndone ? { id: `${entityType}-1`, name: "Employer" } : null,
      afterData: isUndone ? null : { id: `${entityType}-1`, name: "Employer" },
    });
    const answerKinds = (kinds: number) =>
      mockQueryRunner.query.mockImplementation(async (sql: string) => {
        if (String(sql).includes("FOR UPDATE")) return [{ name: "Employer" }];
        if (String(sql).includes("FROM retirement_plan_kinds")) {
          return [{ count: kinds }];
        }
        return [];
      });

    it.each([
      ["payee", "payee_id"],
      ["category", "category_id"],
    ])(
      "refuses the undo of a %s create, naming the kinds, and deletes nothing",
      async (entityType, column) => {
        mockRepository.findOne.mockResolvedValue(createAction(entityType));
        answerKinds(1);

        const error = await service.undo(userId).catch((e) => e);

        expect(error).toBeInstanceOf(ConflictException);
        expect(error.getResponse()).toMatchObject({
          errorCode: "RECORD_IN_USE",
          errors: [{ kind: "retirementPlanKinds", count: 1 }],
        });
        const count = mockQueryRunner.query.mock.calls.find(([sql]: [string]) =>
          String(sql).includes("FROM retirement_plan_kinds"),
        );
        expect(count[0]).toContain(`${column} = $2`);
        expect(count[1]).toEqual([userId, `${entityType}-1`]);
        expect(mockQueryRunner.manager.delete).not.toHaveBeenCalled();
      },
    );

    it.each(["payee", "category"])(
      "allows the undo of a %s create no kind names",
      async (entityType) => {
        mockRepository.findOne.mockResolvedValue(createAction(entityType));
        answerKinds(0);
        mockQueryRunner.manager.delete.mockResolvedValue({ affected: 1 });

        await service.undo(userId);

        expect(mockQueryRunner.manager.delete).toHaveBeenCalled();
      },
    );

    it.each(["payee", "category"])(
      "does not refuse the redo of a %s delete for kinds, which the redo clears and the entry records",
      async (entityType) => {
        mockRepository.findOne.mockResolvedValue(
          createAction(entityType, true),
        );
        answerKinds(1);
        mockQueryRunner.manager.delete.mockResolvedValue({ affected: 1 });
        mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });

        await service.redo(userId);

        expect(mockQueryRunner.manager.delete).toHaveBeenCalled();
      },
    );
  });

  // An account delete cascades its retirement plan memberships and records
  // them; the undo re-inserts them, under the owner's plan lock, in the plans
  // that still exist (docs/specs/retirement-accounts.md 6.2).
  describe("an account delete that removed retirement plan memberships", () => {
    const membership = {
      id: "rpa-1",
      planId: "plan-1",
      validFrom: "2020-01-01",
      validTo: null,
    };
    const deleteAction = (isUndone: boolean, memberships?: unknown[]) => ({
      ...mockAction,
      entityType: "account",
      action: "delete",
      entityId: "acc-1",
      isUndone,
      beforeData: {
        id: "acc-1",
        name: "RRSP",
        accountType: "CHEQUING",
        currencyCode: "CAD",
        ...(memberships ? { retirementPlanAccounts: memberships } : {}),
      },
      afterData: null,
    });
    const sqls = () =>
      mockQueryRunner.query.mock.calls.map(([sql]: [string]) => String(sql));
    const restore = () =>
      mockQueryRunner.query.mock.calls.find(([sql]: [string]) =>
        String(sql).includes("INSERT INTO retirement_plan_accounts"),
      );

    it("undo re-inserts each recorded row where its plan still exists, after the account and under the plan lock", async () => {
      mockRepository.findOne.mockResolvedValue(
        deleteAction(false, [membership]),
      );
      mockQueryRunner.query.mockResolvedValue([]);
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });

      await service.undo(userId);

      const [sql, params] = restore();
      expect(sql).toContain("FROM retirement_plans p");
      expect(params).toEqual([
        userId,
        "acc-1",
        ["rpa-1"],
        ["plan-1"],
        ["2020-01-01"],
        [null],
      ]);
      const account = sqls().findIndex((q) =>
        q.includes('INSERT INTO "accounts"'),
      );
      const lock = mockQueryRunner.query.mock.calls.findIndex(
        ([q, p]: [string, unknown[]]) =>
          String(q).includes("pg_advisory_xact_lock") &&
          p?.[0] === LockScope.RetirementPlans,
      );
      const insert = sqls().findIndex((q) =>
        q.includes("INSERT INTO retirement_plan_accounts"),
      );
      expect(account).toBeGreaterThanOrEqual(0);
      expect(account).toBeLessThan(lock);
      expect(lock).toBeLessThan(insert);
      // The list is not an account column.
      expect(sqls()[account]).not.toContain("retirement");
    });

    it("undo of a delete that recorded none takes no plan lock and writes no plan row", async () => {
      mockRepository.findOne.mockResolvedValue(deleteAction(false));
      mockQueryRunner.query.mockResolvedValue([]);
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });

      await service.undo(userId);

      expect(restore()).toBeUndefined();
      expect(
        mockQueryRunner.query.mock.calls.some(
          ([, p]: [string, unknown[]]) => p?.[0] === LockScope.RetirementPlans,
        ),
      ).toBe(false);
    });

    it("redo deletes the account again, whose cascade takes the rows, and writes no plan row itself", async () => {
      mockRepository.findOne.mockResolvedValue(
        deleteAction(true, [membership]),
      );
      mockQueryRunner.query.mockImplementation(async (sql: string) =>
        String(sql).includes("FOR UPDATE") ? [{ name: "RRSP" }] : [],
      );
      mockQueryRunner.manager.delete.mockResolvedValue({ affected: 1 });

      await service.redo(userId);

      expect(mockQueryRunner.manager.delete).toHaveBeenCalledWith(Account, {
        id: "acc-1",
      });
      expect(restore()).toBeUndefined();
    });

    // The memberships as they are at redo time, dates included, go into the
    // entry before the cascade takes them, so the next undo restores those.
    it("redo records the account's memberships as they are now, read under the account lock, before deleting it", async () => {
      mockRepository.findOne.mockResolvedValue(
        deleteAction(true, [membership]),
      );
      const now = {
        id: "rpa-1",
        planId: "plan-1",
        validFrom: "2022-06-01",
        validTo: "2024-12-31",
      };
      mockQueryRunner.query.mockImplementation(async (sql: string) => {
        const q = String(sql);
        if (q.includes("FROM retirement_plan_accounts")) return [now];
        if (q.startsWith("SELECT id FROM accounts WHERE id = $1")) {
          return [{ id: "acc-1" }];
        }
        if (q.includes("FOR UPDATE")) return [{ name: "RRSP" }];
        return [];
      });
      mockQueryRunner.manager.delete.mockResolvedValue({ affected: 1 });
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });

      await service.redo(userId);

      const lock = sqls().findIndex(
        (q) =>
          q.startsWith("SELECT id FROM accounts") && q.includes("FOR UPDATE"),
      );
      const read = sqls().findIndex((q) =>
        q.includes("FROM retirement_plan_accounts"),
      );
      expect(lock).toBeGreaterThanOrEqual(0);
      expect(lock).toBeLessThan(read);
      expect(sqls()[read]).toContain("FOR UPDATE");
      expect(mockQueryRunner.query.mock.invocationCallOrder[read]).toBeLessThan(
        mockQueryRunner.manager.delete.mock.invocationCallOrder[0],
      );
      expect(mockQueryRunner.manager.update).toHaveBeenCalledWith(
        ActionHistory,
        "action-1",
        {
          isUndone: false,
          beforeData: {
            ...deleteAction(true).beforeData,
            retirementPlanAccounts: [now],
          },
        },
      );
      // The redo writes no plan row itself, and takes no plan lock.
      expect(restore()).toBeUndefined();
      expect(
        mockQueryRunner.query.mock.calls.some(
          ([, p]: [string, unknown[]]) => p?.[0] === LockScope.RetirementPlans,
        ),
      ).toBe(false);
    });
  });

  describe("undo transaction create", () => {
    it("should delete the transaction and recalculate balance", async () => {
      const txAction = {
        ...mockAction,
        entityType: "transaction",
        action: "create",
        entityId: "tx-1",
        afterData: { id: "tx-1", accountId: "acc-1", amount: 100 },
      };
      mockRepository.findOne.mockResolvedValue(txAction);

      // Mock finding the transaction
      const mockTransaction = {
        id: "tx-1",
        userId,
        accountId: "acc-1",
        amount: 100,
        status: "UNRECONCILED",
        splits: [],
      };
      mockQueryRunner.manager.findOne.mockResolvedValue(mockTransaction);
      mockQueryRunner.manager.remove.mockResolvedValue(undefined);
      mockQueryRunner.manager.delete.mockResolvedValue({ affected: 0 });
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });
      mockQueryRunner.query.mockResolvedValue([
        { opening_balance: "0", tx_sum: "-100" },
      ]);

      const result = await service.undo(userId);

      expect(result.description).toContain("Undone");
      expect(mockDataSource.transaction).toHaveBeenCalled();
    });
  });

  describe("undo transaction create with an investment line", () => {
    it("refuses before any write, because holdings would stay stale", async () => {
      const txAction = {
        ...mockAction,
        entityType: "transaction",
        action: "create",
        entityId: "tx-1",
        afterData: { id: "tx-1", accountId: "acc-1" },
      };
      mockRepository.findOne.mockResolvedValue(txAction);
      const lockedRow = {
        id: "tx-1",
        account_id: "acc-1",
        amount: "-100",
        transaction_date: "2025-01-01",
        status: "UNRECONCILED",
        is_split: true,
        linked_transaction_id: null,
        parent_transaction_id: null,
        payee_id: null,
        payee_name: null,
      };
      mockQueryRunner.manager.query.mockResolvedValue([lockedRow]);
      mockQueryRunner.manager.findOne.mockResolvedValue({
        id: "tx-1",
        userId,
        accountId: "acc-1",
        amount: -100,
        status: "UNRECONCILED",
        splits: [
          { id: "s1", amount: -60, kind: "category" },
          { id: "s2", amount: -40, kind: "investment" },
        ],
      });

      await expect(service.undo(userId)).rejects.toMatchObject({
        response: { errorCode: "UNDO_CREATE_WITH_INVESTMENT_LINE" },
      });
      expect(mockQueryRunner.manager.remove).not.toHaveBeenCalled();
    });
  });

  describe("undo transaction delete", () => {
    it("should re-insert the transaction from snapshot", async () => {
      const deleteAction = {
        ...mockAction,
        entityType: "transaction",
        action: "delete",
        entityId: "tx-1",
        beforeData: {
          id: "tx-1",
          accountId: "acc-1",
          transactionDate: "2024-01-15",
          amount: -45.5,
          currencyCode: "USD",
          payeeName: "Grocery",
          status: "UNRECONCILED",
          isSplit: false,
          isTransfer: false,
          splits: [],
          tagIds: ["tag-1"],
        },
        afterData: null,
      };
      mockRepository.findOne.mockResolvedValue(deleteAction);

      // Mock account exists
      mockQueryRunner.manager.findOne.mockResolvedValue({
        id: "acc-1",
        userId,
      });
      mockQueryRunner.query.mockResolvedValue([
        { opening_balance: "0", tx_sum: "0" },
      ]);
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });

      const result = await service.undo(userId);

      expect(result.description).toContain("Undone");
      expect(mockDataSource.transaction).toHaveBeenCalled();
      // Verify transaction was re-inserted via raw query
      expect(mockQueryRunner.query).toHaveBeenCalledWith(
        expect.stringContaining("INSERT INTO transactions"),
        expect.arrayContaining(["tx-1"]),
      );
      // Verify tags were re-inserted
      expect(mockQueryRunner.query).toHaveBeenCalledWith(
        expect.stringContaining("INSERT INTO transaction_tags"),
        ["tx-1", "tag-1"],
      );
    });
  });

  describe("undo of a foreign-currency delete restores original_amount and original_currency_code", () => {
    const fx = { originalAmount: 100, originalCurrencyCode: "EUR" };
    const txBase = {
      accountId: "acc-1",
      transactionDate: "2024-01-15",
      amount: -108,
      currencyCode: "USD",
      exchangeRate: 1.08,
    };

    const insertFor = (table: string) =>
      mockQueryRunner.query.mock.calls.find(
        (call: any[]) =>
          typeof call[0] === "string" &&
          call[0].includes(`INSERT INTO ${table} `),
      ) as [string, unknown[]] | undefined;

    const run = async (
      entityType: string,
      action: string,
      beforeData: Record<string, any>,
    ) => {
      mockRepository.findOne.mockResolvedValue({
        ...mockAction,
        entityType,
        action,
        entityId: "tx-1",
        beforeData,
        afterData: null,
      });
      mockQueryRunner.manager.findOne.mockResolvedValue({
        id: "acc-1",
        userId,
      });
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });
      mockQueryRunner.query.mockResolvedValue([
        { opening_balance: "0", tx_sum: "0" },
      ]);
      await service.undo(userId);
    };

    it("single transaction", async () => {
      await run("transaction", "delete", { id: "tx-1", ...txBase, ...fx });
      const insert = insertFor("transactions")!;
      expect(insert[0]).toContain("original_amount, original_currency_code");
      // amount_is_provisional follows the foreign entry in every column list.
      expect(insert[1].slice(-3, -1)).toEqual([100, "EUR"]);
    });

    it.each(["single", "bulk"])(
      "preserves an unknown rate on %s restore",
      async (kind) => {
        const row = {
          id: "tx-1",
          ...txBase,
          ...fx,
          originalAmount: 0,
          exchangeRate: null,
        };
        if (kind === "single") await run("transaction", "delete", row);
        else
          await run("bulk_transaction", "bulk_delete", { transactions: [row] });
        expect(insertFor("transactions")![1][6]).toBeNull();
      },
    );

    it("defaults only an absent rate in a legacy snapshot", async () => {
      await run("transaction", "delete", {
        id: "tx-1",
        ...txBase,
        exchangeRate: undefined,
      });
      expect(insertFor("transactions")![1][6]).toBe(1);
    });

    it("single transaction from a snapshot recorded before the fields existed", async () => {
      await run("transaction", "delete", { id: "tx-1", ...txBase });
      expect(insertFor("transactions")![1].slice(-3, -1)).toEqual([null, null]);
    });

    it("transfer legs", async () => {
      await run("transfer", "delete", {
        fromTransaction: { id: "tx-1", ...txBase, ...fx },
        toTransaction: { id: "tx-2", ...txBase, amount: 108 },
      });
      const inserts = mockQueryRunner.query.mock.calls.filter(
        (c: any[]) =>
          typeof c[0] === "string" &&
          c[0].includes("INSERT INTO transactions "),
      );
      expect(inserts[0][1].slice(-3, -1)).toEqual([100, "EUR"]);
      expect(inserts[1][1].slice(-3, -1)).toEqual([null, null]);
    });

    it("investment linked cash transaction", async () => {
      await run("investment_transaction", "delete", {
        id: "inv-1",
        accountId: "acc-1",
        securityId: "sec-1",
        action: "BUY",
        transactionDate: "2024-01-15",
        linkedCashTransaction: { id: "cash-1", ...txBase, ...fx },
      });
      expect(insertFor("transactions")![1].slice(-3, -1)).toEqual([100, "EUR"]);
    });

    it("bulk delete", async () => {
      await run("bulk_transaction", "bulk_delete", {
        transactions: [{ id: "tx-1", ...txBase, ...fx }],
      });
      expect(insertFor("transactions")![1].slice(-3, -1)).toEqual([100, "EUR"]);
    });
  });

  describe("undo restores amount_is_provisional (design P7)", () => {
    const leg = {
      accountId: "acc-1",
      transactionDate: "2024-01-15",
      amount: 80,
      currencyCode: "EUR",
      exchangeRate: 0.8,
      isTransfer: true,
      amountIsProvisional: true,
    };

    const transactionInserts = () =>
      mockQueryRunner.query.mock.calls.filter(
        (call: any[]) =>
          typeof call[0] === "string" &&
          call[0].includes("INSERT INTO transactions "),
      ) as [string, unknown[]][];

    const run = async (
      entityType: string,
      action: string,
      beforeData: Record<string, any>,
    ) => {
      mockRepository.findOne.mockResolvedValue({
        ...mockAction,
        entityType,
        action,
        entityId: "tx-1",
        beforeData,
        afterData: null,
      });
      mockQueryRunner.manager.findOne.mockResolvedValue({
        id: "acc-1",
        userId,
      });
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });
      mockQueryRunner.query.mockResolvedValue([
        { opening_balance: "0", tx_sum: "0" },
      ]);
      await service.undo(userId);
    };

    it("a deleted provisional row comes back provisional", async () => {
      await run("transaction", "delete", { id: "tx-1", ...leg });
      const [insert] = transactionInserts();
      expect(insert[0]).toMatch(/amount_is_provisional\)\s+VALUES/);
      expect(insert[1].slice(-1)[0]).toBe(true);
    });

    it("a snapshot recorded before the column existed comes back confirmed", async () => {
      const { amountIsProvisional: _omitted, ...legBefore } = leg;
      await run("transaction", "delete", { id: "tx-1", ...legBefore });
      expect(transactionInserts()[0][1].slice(-1)[0]).toBe(false);
    });

    it("transfer legs keep their own flags", async () => {
      await run("transfer", "delete", {
        fromTransaction: {
          id: "tx-2",
          ...leg,
          amount: -100,
          currencyCode: "USD",
          amountIsProvisional: false,
        },
        toTransaction: { id: "tx-1", ...leg },
      });
      const inserts = transactionInserts();
      expect(inserts).toHaveLength(2);
      expect(inserts[0][0]).toContain("amount_is_provisional");
      expect(inserts[0][1].slice(-1)[0]).toBe(false);
      expect(inserts[1][1].slice(-1)[0]).toBe(true);
    });

    it("investment linked cash transaction", async () => {
      await run("investment_transaction", "delete", {
        id: "inv-1",
        accountId: "acc-1",
        securityId: "sec-1",
        action: "BUY",
        transactionDate: "2024-01-15",
        linkedCashTransaction: { id: "cash-1", ...leg },
      });
      const [insert] = transactionInserts();
      expect(insert[0]).toContain("amount_is_provisional");
      expect(insert[1].slice(-1)[0]).toBe(true);
    });

    it("bulk delete", async () => {
      await run("bulk_transaction", "bulk_delete", {
        transactions: [{ id: "tx-1", ...leg }],
      });
      const [insert] = transactionInserts();
      expect(insert[0]).toContain("amount_is_provisional");
      expect(insert[1].slice(-1)[0]).toBe(true);
    });

    it("an edit that confirmed the amount is undone with its flag", async () => {
      mockRepository.findOne.mockResolvedValue({
        ...mockAction,
        entityType: "transaction",
        action: "update",
        entityId: "tx-1",
        beforeData: {
          accountId: "acc-1",
          amount: 80,
          amountIsProvisional: true,
        },
        afterData: {
          accountId: "acc-1",
          amount: 90,
          amountIsProvisional: false,
        },
      });
      mockQueryRunner.manager.findOne.mockResolvedValue({
        id: "tx-1",
        userId,
        accountId: "acc-1",
        currencyCode: "EUR",
      });
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });
      mockQueryRunner.query.mockResolvedValue([
        { opening_balance: "0", tx_sum: "80" },
      ]);

      await service.undo(userId);

      expect(mockQueryRunner.manager.update).toHaveBeenCalledWith(
        expect.any(Function),
        "tx-1",
        expect.objectContaining({ amount: 80, amountIsProvisional: true }),
      );
    });
  });

  /**
   * One fixture for every raw query but the read asking whether the row is
   * an investment's cash leg, which finds no owner: an undo that restores
   * split lines asks it (assertNoInvestmentCashLeg), and a single
   * `mockResolvedValue` would answer it with the balance fixture.
   */
  const notACashLeg =
    (rows: unknown[]) =>
    async (sql: string): Promise<unknown[]> =>
      /FROM investment_transactions WHERE transaction_id/.test(sql) ? [] : rows;

  describe("undo transaction update", () => {
    it("should restore transaction fields from beforeData", async () => {
      const updateAction = {
        ...mockAction,
        entityType: "transaction",
        action: "update",
        entityId: "tx-1",
        beforeData: {
          accountId: "acc-1",
          amount: 50,
          transactionDate: "2024-01-10",
          payeeName: "Old Payee",
          status: "UNRECONCILED",
        },
        afterData: {
          accountId: "acc-1",
          amount: 100,
          transactionDate: "2024-01-15",
          payeeName: "New Payee",
        },
      };
      mockRepository.findOne.mockResolvedValue(updateAction);
      mockQueryRunner.manager.findOne.mockResolvedValue({
        id: "tx-1",
        userId,
        accountId: "acc-1",
      });
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });
      mockQueryRunner.query.mockResolvedValue([
        { opening_balance: "0", tx_sum: "50" },
      ]);

      const result = await service.undo(userId);

      expect(result.description).toContain("Undone");
      expect(mockQueryRunner.manager.update).toHaveBeenCalledWith(
        expect.any(Function),
        "tx-1",
        expect.objectContaining({ amount: 50, payeeName: "Old Payee" }),
      );
      expect(mockDataSource.transaction).toHaveBeenCalled();
    });

    describe("an edit that added a foreign entry to a plain row (#2358)", () => {
      const plain = {
        accountId: "acc-1",
        amount: -117.5,
        currencyCode: "USD",
        exchangeRate: 1,
        originalAmount: null,
        originalCurrencyCode: null,
      };
      const foreign = {
        ...plain,
        exchangeRate: 1.175,
        originalAmount: -100,
        originalCurrencyCode: "EUR",
      };
      const stubAction = (isUndone: boolean) => {
        mockRepository.findOne.mockResolvedValue({
          ...mockAction,
          entityType: "transaction",
          action: "update",
          entityId: "tx-1",
          isUndone,
          beforeData: plain,
          afterData: foreign,
        });
        mockQueryRunner.manager.findOne.mockResolvedValue({
          id: "tx-1",
          userId,
          accountId: "acc-1",
          currencyCode: "USD",
        });
        mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });
        mockQueryRunner.query.mockResolvedValue([
          { opening_balance: "0", tx_sum: "-117.5" },
        ]);
      };

      it("clears the entry on undo, never leaving the default 1 beside EUR 100", async () => {
        stubAction(false);

        await service.undo(userId);

        expect(mockQueryRunner.manager.update).toHaveBeenCalledWith(
          expect.any(Function),
          "tx-1",
          expect.objectContaining({
            exchangeRate: 1,
            originalAmount: null,
            originalCurrencyCode: null,
          }),
        );
      });

      it("puts the entry back with its own rate on redo", async () => {
        stubAction(true);

        await service.redo(userId);

        expect(mockQueryRunner.manager.update).toHaveBeenCalledWith(
          expect.any(Function),
          "tx-1",
          expect.objectContaining({
            exchangeRate: 1.175,
            originalAmount: -100,
            originalCurrencyCode: "EUR",
          }),
        );
      });
    });

    it("refuses to put split lines back on an investment's cash leg", async () => {
      // The undo of the emptying that repaired a cash leg split before the
      // split routes refused one (INV-TRANSFER-001).
      mockRepository.findOne.mockResolvedValue({
        ...mockAction,
        entityType: "transaction",
        action: "update",
        entityId: "tx-1",
        beforeData: {
          accountId: "acc-1",
          isSplit: true,
          splits: [
            { id: "s1", categoryId: "cat-1", amount: -60, memo: null },
            { id: "s2", categoryId: "cat-2", amount: -40, memo: null },
          ],
        },
        afterData: { accountId: "acc-1", isSplit: false, splits: [] },
      });
      mockQueryRunner.manager.findOne.mockResolvedValue({
        id: "tx-1",
        userId,
        accountId: "acc-1",
      });
      mockQueryRunner.query.mockImplementation(async (sql: string) =>
        /FROM investment_transactions WHERE transaction_id/.test(sql)
          ? [{ id: "inv-1" }]
          : [{ opening_balance: "0", tx_sum: "0" }],
      );

      await expect(service.undo(userId)).rejects.toThrow(
        /cash side of an investment transaction/,
      );
      expect(mockQueryRunner.manager.delete).not.toHaveBeenCalled();
      expect(mockQueryRunner.manager.update).not.toHaveBeenCalledWith(
        expect.anything(),
        "tx-1",
        expect.anything(),
      );
    });

    it("should restore splits when beforeData contains splits", async () => {
      const updateAction = {
        ...mockAction,
        entityType: "transaction",
        action: "update",
        entityId: "tx-1",
        beforeData: {
          accountId: "acc-1",
          splits: [
            { id: "s1", categoryId: "cat-1", amount: 25, memo: "Split 1" },
            { id: "s2", categoryId: "cat-2", amount: 75, memo: null },
          ],
        },
      };
      mockRepository.findOne.mockResolvedValue(updateAction);
      mockQueryRunner.manager.findOne.mockResolvedValue({
        id: "tx-1",
        userId,
        accountId: "acc-1",
      });
      mockQueryRunner.manager.delete.mockResolvedValue({ affected: 1 });
      mockQueryRunner.manager.create.mockImplementation((_, data) => data);
      mockQueryRunner.manager.save.mockResolvedValue({});
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });
      mockQueryRunner.query.mockImplementation(
        notACashLeg([{ opening_balance: "0", tx_sum: "100" }]),
      );

      const result = await service.undo(userId);

      expect(result.description).toContain("Undone");
      // Should delete existing splits first
      expect(mockQueryRunner.manager.delete).toHaveBeenCalled();
      // Should re-create two splits
      expect(mockQueryRunner.manager.save).toHaveBeenCalledTimes(2);
    });

    describe("a split transaction with a transfer line", () => {
      const transferSplits = (linked: string) => [
        {
          id: "s1",
          kind: "category",
          categoryId: "cat-1",
          transferAccountId: null,
          linkedTransactionId: null,
          amount: -60,
          memo: null,
        },
        {
          id: "s2",
          kind: "transfer",
          categoryId: null,
          transferAccountId: "acc-2",
          linkedTransactionId: linked,
          amount: -40,
          memo: null,
        },
      ];
      const splitAction = (
        beforeSplits: unknown,
        afterSplits: unknown,
      ): Record<string, any> => ({
        ...mockAction,
        entityType: "transaction",
        action: "update",
        entityId: "tx-1",
        beforeData: {
          accountId: "acc-1",
          description: "old",
          splits: beforeSplits,
        },
        afterData: {
          accountId: "acc-1",
          description: "new",
          splits: afterSplits,
        },
      });
      const arrange = (action: unknown) => {
        mockRepository.findOne.mockResolvedValue(action);
        mockQueryRunner.manager.findOne.mockResolvedValue({
          id: "tx-1",
          userId,
          accountId: "acc-1",
        });
        mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });
        mockQueryRunner.manager.delete.mockResolvedValue({ affected: 1 });
        mockQueryRunner.manager.create.mockImplementation((_, data) => data);
        mockQueryRunner.query.mockImplementation(
          notACashLeg([{ opening_balance: "0", tx_sum: "0" }]),
        );
      };

      describe("a split-line tag change (its exact record, splitTagPlaces)", () => {
        // The reviewer's cases: the leg's own tags differ from the line's.
        const tagAction = (before: unknown[], after: unknown[]) => ({
          ...mockAction,
          entityType: "transaction",
          action: "update",
          entityId: "tx-1",
          beforeData: { accountId: "acc-1", splitTagPlaces: before },
          afterData: { accountId: "acc-1", splitTagPlaces: after },
        });
        const arrangeTags = (
          action: unknown,
          {
            lines = ["s2"],
            tags = ["t-trip", "t-old"],
            leg = {} as object,
          } = {},
        ) => {
          arrange(action);
          mockLockedRows({
            "tx-1": { account_id: "acc-1", amount: "-100" },
            "leg-1": { account_id: "acc-2", amount: "40", ...leg },
          });
          mockQueryRunner.manager.find.mockImplementation(
            (entity: unknown, opts: any) => {
              const ids: string[] = opts?.where?.id?._value ?? [];
              if (entity === Tag)
                return Promise.resolve(
                  ids.filter((id) => tags.includes(id)).map((id) => ({ id })),
                );
              return Promise.resolve(
                ids.filter((id) => lines.includes(id)).map((id) => ({ id })),
              );
            },
          );
        };
        const sqlCalls = () =>
          mockQueryRunner.query.mock.calls
            .filter(([sql]: [string]) => /_tags/.test(sql))
            .map(([sql, params]: [string, unknown[]]) => [
              sql.startsWith("INSERT") ? "insert" : "delete",
              sql.includes("transaction_split_tags") ? "line" : "leg",
              ...(params as string[]),
            ]);

        it("leaves a tag the leg carried before the edit on it", async () => {
          // Line had no Trip, the leg already did; the edit added Trip.
          const place = { splitId: "s2", legId: "leg-1", touched: ["t-trip"] };
          arrangeTags(
            tagAction(
              [{ ...place, line: [], leg: ["t-trip"] }],
              [{ ...place, line: ["t-trip"], leg: ["t-trip"] }],
            ),
          );

          await service.undo(userId);

          expect(sqlCalls()).toEqual([
            ["delete", "line", "s2", "t-trip"],
            ["insert", "leg", "leg-1", "t-trip"],
          ]);
        });

        it("puts back a tag the edit removed from the leg alone, and redoes it", async () => {
          const place = { splitId: "s2", legId: "leg-1", touched: ["t-old"] };
          const action = tagAction(
            [{ ...place, line: [], leg: ["t-old"] }],
            [{ ...place, line: [], leg: [] }],
          );
          arrangeTags(action);
          await service.undo(userId);
          expect(sqlCalls()).toContainEqual([
            "insert",
            "leg",
            "leg-1",
            "t-old",
          ]);

          mockQueryRunner.query.mockClear();
          arrangeTags({ ...action, isUndone: true });
          await service.redo(userId);
          expect(sqlCalls()).toContainEqual([
            "delete",
            "leg",
            "leg-1",
            "t-old",
          ]);
        });

        it("refuses, writing nothing, when the leg is held by the reconciled lock", async () => {
          const place = { splitId: "s2", legId: "leg-1", touched: ["t-trip"] };
          arrangeTags(
            tagAction(
              [{ ...place, line: [], leg: [] }],
              [{ ...place, line: ["t-trip"], leg: ["t-trip"] }],
            ),
            { leg: { status: "RECONCILED" } },
          );
          const routeRepository =
            mockQueryRunner.manager.getRepository.getMockImplementation();
          mockQueryRunner.manager.getRepository.mockImplementation(
            (entity: unknown) =>
              entity === UserPreference
                ? {
                    findOne: jest
                      .fn()
                      .mockResolvedValue({ lockReconciledTransactions: true }),
                  }
                : routeRepository(entity),
          );

          await expect(service.undo(userId)).rejects.toBeInstanceOf(
            ConflictException,
          );
          expect(sqlCalls()).toEqual([]);
        });

        it("refuses with a reason when the line or a tag is gone", async () => {
          const place = { splitId: "s2", legId: null, touched: ["t-trip"] };
          const action = tagAction(
            [{ ...place, line: ["t-trip"], leg: [] }],
            [{ ...place, line: [], leg: [] }],
          );
          arrangeTags(action, { lines: [] });
          await expect(service.undo(userId)).rejects.toThrow(
            /split line this change tagged/,
          );

          arrangeTags(action, { tags: [] });
          await expect(service.undo(userId)).rejects.toThrow(
            /has been deleted since/,
          );
          expect(sqlCalls()).toEqual([]);
        });
      });

      it("leaves line tags alone for an entry whose snapshots did not record them", async () => {
        arrange(splitAction(transferSplits("leg-1"), transferSplits("leg-1")));
        mockQueryRunner.manager.find.mockClear();

        await service.undo(userId);

        expect(
          mockQueryRunner.query.mock.calls.some(([sql]: [string]) =>
            sql.includes("transaction_split_tags"),
          ),
        ).toBe(false);
      });

      it("leaves the split rows alone when the edit resent the same lines", async () => {
        // The re-created lines carry new ids and new counterpart ids.
        arrange(
          splitAction(transferSplits("leg-old"), [
            ...transferSplits("leg-new").reverse(),
          ]),
        );

        await service.undo(userId);

        expect(mockQueryRunner.manager.update).toHaveBeenCalledWith(
          expect.any(Function),
          "tx-1",
          expect.objectContaining({ description: "old" }),
        );
        expect(mockQueryRunner.manager.delete).not.toHaveBeenCalled();
        expect(mockQueryRunner.manager.save).not.toHaveBeenCalled();
      });

      it("refuses, before any write, when the edit changed a transfer line", async () => {
        arrange(
          splitAction(transferSplits("leg-old"), [
            { ...transferSplits("leg-new")[0], amount: -50 },
            { ...transferSplits("leg-new")[1], amount: -50 },
          ]),
        );

        await expect(service.undo(userId)).rejects.toMatchObject({
          response: { errorCode: "UNDO_SPLIT_LEGS_CHANGED" },
        });
        expect(mockQueryRunner.manager.update).not.toHaveBeenCalled();
        expect(mockQueryRunner.manager.delete).not.toHaveBeenCalled();
        expect(mockQueryRunner.manager.save).not.toHaveBeenCalled();
      });

      const withReceived = (linked: string, receivedAmount: number) =>
        transferSplits(linked).map((split) =>
          split.transferAccountId ? { ...split, receivedAmount } : split,
        );

      it("tells BTC lines a satoshi apart and restores them (INV-MONEY-001)", async () => {
        const lines = (fee: number) => [
          { id: "s1", categoryId: "cat-1", amount: -0.005 },
          { id: "s2", categoryId: "fees", amount: fee },
        ];
        const action = splitAction(lines(-0.000025), lines(-0.00002501));
        action.beforeData.currencyCode = "BTC";
        action.afterData.currencyCode = "BTC";
        arrange(action);

        await service.undo(userId);

        // At four places the two sets would compare equal and stay as edited.
        expect(mockQueryRunner.manager.delete).toHaveBeenCalled();
        expect(mockQueryRunner.manager.save).toHaveBeenCalledWith(
          expect.objectContaining({ amount: -0.000025 }),
        );
      });

      it("refuses, before any write, to restore an amount its currency no longer carries", async () => {
        const action = splitAction(undefined, undefined);
        action.beforeData = {
          accountId: "acc-1",
          currencyCode: "USD",
          amount: -50.00001,
        };
        arrange(action);

        await expect(service.undo(userId)).rejects.toThrow(/USD carries \(4\)/);
        expect(mockQueryRunner.manager.update).not.toHaveBeenCalled();
      });

      it("refuses, before any write, when the edit changed only what a line received", async () => {
        // A cross-currency line: same CAD amount, the USD received corrected.
        arrange(
          splitAction(
            withReceived("leg-old", 29.2),
            withReceived("leg-new", 28.75),
          ),
        );

        await expect(service.undo(userId)).rejects.toMatchObject({
          response: { errorCode: "UNDO_SPLIT_LEGS_CHANGED" },
        });
        expect(mockQueryRunner.manager.update).not.toHaveBeenCalled();
        expect(mockQueryRunner.manager.delete).not.toHaveBeenCalled();
      });

      it("leaves the lines alone when the received amounts are unchanged", async () => {
        arrange(
          splitAction(
            withReceived("leg-old", 29.2),
            withReceived("leg-new", 29.2),
          ),
        );

        await service.undo(userId);

        expect(mockQueryRunner.manager.delete).not.toHaveBeenCalled();
      });

      it("does not read a received amount only one snapshot recorded as a change", async () => {
        // An entry written before snapshots carried the figure.
        arrange(
          splitAction(transferSplits("leg-old"), withReceived("leg-new", 29.2)),
        );

        await service.undo(userId);

        expect(mockQueryRunner.manager.delete).not.toHaveBeenCalled();
      });

      describe("an investment line's own figures (investment charges phase 5)", () => {
        const investmentLines = (
          incomeCategoryId: string | null,
          recorded = true,
        ) => [
          { id: "s1", categoryId: "cat-1", amount: -10 },
          {
            id: "s2",
            kind: "investment",
            amount: 8.5,
            ...(recorded
              ? {
                  investment: {
                    action: "DIVIDEND",
                    securityId: "sec-1",
                    quantity: 0,
                    commission: 1.5,
                    incomeCategoryId,
                    charges: [
                      {
                        kind: "TAX",
                        amount: 1.5,
                        categoryId: null,
                        memo: null,
                      },
                    ],
                  },
                }
              : {}),
          },
        ];

        it("refuses, before any write, when the edit changed only a line's income category or charges", async () => {
          // The line's amount is the same; its embedded row was rebuilt.
          arrange(
            splitAction(investmentLines("cat-div"), investmentLines("cat-int")),
          );

          await expect(service.undo(userId)).rejects.toMatchObject({
            response: { errorCode: "UNDO_SPLIT_LEGS_CHANGED" },
          });
          expect(mockQueryRunner.manager.update).not.toHaveBeenCalled();
          expect(mockQueryRunner.manager.delete).not.toHaveBeenCalled();
        });

        it("leaves the lines alone when the investment line is unchanged", async () => {
          arrange(
            splitAction(investmentLines("cat-div"), investmentLines("cat-div")),
          );

          await service.undo(userId);

          expect(mockQueryRunner.manager.delete).not.toHaveBeenCalled();
        });

        it("does not read an investment line only one snapshot recorded as a change", async () => {
          // An entry written before snapshots carried the line's figures.
          arrange(
            splitAction(
              investmentLines(null, false),
              investmentLines("cat-div"),
            ),
          );

          await service.undo(userId);

          expect(mockQueryRunner.manager.delete).not.toHaveBeenCalled();
        });
      });

      it("refuses the redo of an edit that added a transfer line", async () => {
        arrange(
          splitAction([transferSplits("x")[0]], transferSplits("leg-new")),
        );

        await expect(service.redo(userId)).rejects.toMatchObject({
          response: { errorCode: "UNDO_SPLIT_LEGS_CHANGED" },
        });
        expect(mockQueryRunner.manager.update).not.toHaveBeenCalled();
      });

      it.each([
        ["undo", "UNRECONCILED", "VOID"],
        ["redo", "VOID", "UNRECONCILED"],
      ])(
        "refuses the %s of a status change that voided or restored legs, before any write",
        async (which, beforeStatus, afterStatus) => {
          const action = splitAction(
            transferSplits("leg-1"),
            transferSplits("leg-1"),
          );
          action.beforeData = { ...action.beforeData, status: beforeStatus };
          action.afterData = { ...action.afterData, status: afterStatus };
          arrange(action);

          await expect(
            which === "undo" ? service.undo(userId) : service.redo(userId),
          ).rejects.toMatchObject({
            response: { errorCode: "UNDO_VOID_WITH_LEGS" },
          });
          expect(mockQueryRunner.manager.update).not.toHaveBeenCalled();
          expect(mockQueryRunner.manager.delete).not.toHaveBeenCalled();
        },
      );

      it("refuses the undo of a VOID of a split with an embedded investment line", async () => {
        const lines = [
          { amount: -60, categoryId: "cat-1", kind: "category" },
          { amount: -40, categoryId: null, kind: "investment" },
        ];
        const action = splitAction(lines as never, lines as never);
        action.beforeData = { ...action.beforeData, status: "UNRECONCILED" };
        action.afterData = { ...action.afterData, status: "VOID" };
        arrange(action);

        await expect(service.undo(userId)).rejects.toMatchObject({
          response: { errorCode: "UNDO_VOID_WITH_LEGS" },
        });
        expect(mockQueryRunner.manager.update).not.toHaveBeenCalled();
      });

      it("refuses the undo of a date edit that resent equal lines, before any write", async () => {
        const action = splitAction(
          transferSplits("leg-1"),
          transferSplits("leg-2"),
        );
        action.beforeData = {
          ...action.beforeData,
          transactionDate: "2025-01-01",
        };
        action.afterData = {
          ...action.afterData,
          transactionDate: "2025-01-05",
        };
        arrange(action);

        await expect(service.undo(userId)).rejects.toMatchObject({
          response: { errorCode: "UNDO_SPLIT_LEGS_CHANGED" },
        });
        expect(mockQueryRunner.manager.update).not.toHaveBeenCalled();
      });

      it("refuses an undo of a VOID of a transfer leg", async () => {
        const action = {
          ...splitAction(undefined, undefined),
          beforeData: {
            accountId: "acc-1",
            status: "UNRECONCILED",
            isTransfer: true,
            linkedTransactionId: "tx-2",
          },
          afterData: {
            accountId: "acc-1",
            status: "VOID",
            isTransfer: true,
            linkedTransactionId: "tx-2",
          },
        };
        arrange(action);

        await expect(service.undo(userId)).rejects.toMatchObject({
          response: { errorCode: "UNDO_VOID_WITH_LEGS" },
        });
        expect(mockQueryRunner.manager.update).not.toHaveBeenCalled();
      });

      it("refuses the undo of a conversion between a transaction and a transfer", async () => {
        const action = {
          ...splitAction(undefined, undefined),
          beforeData: {
            accountId: "acc-1",
            amount: -50,
            isTransfer: false,
            linkedTransactionId: null,
          },
          afterData: {
            accountId: "acc-1",
            amount: -50,
            isTransfer: true,
            linkedTransactionId: "tx-2",
          },
        };
        arrange(action);

        await expect(service.undo(userId)).rejects.toMatchObject({
          response: { errorCode: "UNDO_CONVERSION" },
        });
        expect(mockQueryRunner.manager.update).not.toHaveBeenCalled();
      });

      // "Confirm amount" (TransactionsService.confirmAmount): the entry
      // restores the flag alone and carries the confirmed figure to compare.
      describe("the undo of a confirmed provisional amount", () => {
        const confirmAction = {
          ...splitAction(undefined, undefined),
          beforeData: { amountIsProvisional: true, confirmedLegAmount: 80 },
          afterData: { amountIsProvisional: false, confirmedLegAmount: 80 },
        };
        const arrangeLeg = (leg: Record<string, unknown>) => {
          arrange(confirmAction);
          mockQueryRunner.manager.findOne.mockResolvedValue({
            id: "tx-1",
            userId,
            accountId: "acc-1",
            currencyCode: "EUR",
            ...leg,
          });
        };

        it("restores the flag and nothing else while the leg still holds that amount", async () => {
          arrangeLeg({ amount: "80.00000000", isTransfer: true });

          await service.undo(userId);

          expect(mockQueryRunner.manager.update).toHaveBeenCalledWith(
            Transaction,
            "tx-1",
            { amountIsProvisional: true },
          );
        });

        it.each([
          [
            "the reader has since stated another amount",
            { amount: 90, isTransfer: true },
          ],
          [
            "the leg has since become an ordinary transaction",
            { amount: 80, isTransfer: false },
          ],
        ])("refuses when %s, writing nothing", async (_label, leg) => {
          arrangeLeg(leg);

          await expect(service.undo(userId)).rejects.toMatchObject({
            response: { errorCode: "UNDO_CONFIRMED_AMOUNT_CHANGED" },
          });
          expect(mockQueryRunner.manager.update).not.toHaveBeenCalled();
        });

        it("redoes the confirmation whatever the leg holds now", async () => {
          arrange({ ...confirmAction, isUndone: true });
          mockQueryRunner.manager.findOne.mockResolvedValue({
            id: "tx-1",
            userId,
            accountId: "acc-1",
            currencyCode: "EUR",
            amount: 90,
            isTransfer: true,
          });

          await service.redo(userId);

          expect(mockQueryRunner.manager.update).toHaveBeenCalledWith(
            Transaction,
            "tx-1",
            { amountIsProvisional: false },
          );
        });
      });

      it("still undoes a VOID of a row without legs", async () => {
        const action = {
          ...splitAction(undefined, undefined),
          beforeData: { accountId: "acc-1", status: "UNRECONCILED" },
          afterData: { accountId: "acc-1", status: "VOID" },
        };
        arrange(action);
        mockQueryRunner.manager.findOne.mockResolvedValue({
          id: "tx-1",
          userId,
          accountId: "acc-1",
          status: "VOID",
        });

        await service.undo(userId);

        expect(mockQueryRunner.manager.update).toHaveBeenCalledWith(
          expect.any(Function),
          "tx-1",
          expect.objectContaining({ status: "UNRECONCILED" }),
        );
      });

      it("sets the kind of a re-created category line from the snapshot", async () => {
        arrange(
          splitAction(
            [{ id: "s1", categoryId: "cat-1", amount: 10 }],
            [{ id: "s1", categoryId: "cat-2", amount: 10 }],
          ),
        );

        await service.undo(userId);

        expect(mockQueryRunner.manager.save).toHaveBeenCalledWith(
          expect.objectContaining({ kind: "category", categoryId: "cat-1" }),
        );
      });
    });

    it("should restore tags when beforeData contains tagIds", async () => {
      const updateAction = {
        ...mockAction,
        entityType: "transaction",
        action: "update",
        entityId: "tx-1",
        beforeData: {
          accountId: "acc-1",
          tagIds: ["tag-1", "tag-2"],
        },
      };
      mockRepository.findOne.mockResolvedValue(updateAction);
      mockQueryRunner.manager.findOne.mockResolvedValue({
        id: "tx-1",
        userId,
        accountId: "acc-1",
      });
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });
      mockQueryRunner.query.mockResolvedValue([
        { opening_balance: "0", tx_sum: "0" },
      ]);

      await service.undo(userId);

      // Should delete existing tags
      expect(mockQueryRunner.query).toHaveBeenCalledWith(
        expect.stringContaining("DELETE FROM transaction_tags"),
        ["tx-1"],
      );
      // Should re-insert both tags
      expect(mockQueryRunner.query).toHaveBeenCalledWith(
        expect.stringContaining("INSERT INTO transaction_tags"),
        ["tx-1", "tag-1"],
      );
      expect(mockQueryRunner.query).toHaveBeenCalledWith(
        expect.stringContaining("INSERT INTO transaction_tags"),
        ["tx-1", "tag-2"],
      );
    });

    it("should throw ConflictException if transaction no longer exists", async () => {
      const updateAction = {
        ...mockAction,
        entityType: "transaction",
        action: "update",
        entityId: "tx-1",
        beforeData: { accountId: "acc-1", amount: 50 },
      };
      mockRepository.findOne.mockResolvedValue(updateAction);
      mockQueryRunner.manager.findOne.mockResolvedValue(null);

      await expect(service.undo(userId)).rejects.toThrow(ConflictException);
      expect(mockDataSource.transaction).toHaveBeenCalled();
    });

    it("should return early if entityId is null", async () => {
      const updateAction = {
        ...mockAction,
        entityType: "transaction",
        action: "update",
        entityId: null,
        beforeData: { accountId: "acc-1" },
      };
      mockRepository.findOne.mockResolvedValue(updateAction);
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });

      const result = await service.undo(userId);

      expect(result.description).toContain("Undone");
      // Should not try to find or update transaction
      expect(mockQueryRunner.manager.findOne).not.toHaveBeenCalled();
    });

    it("should recalculate balance for both old and new accounts when account changed", async () => {
      const updateAction = {
        ...mockAction,
        entityType: "transaction",
        action: "update",
        entityId: "tx-1",
        beforeData: {
          accountId: "acc-old",
          amount: 50,
        },
      };
      mockRepository.findOne.mockResolvedValue(updateAction);
      mockQueryRunner.manager.findOne.mockResolvedValue({
        id: "tx-1",
        userId,
        accountId: "acc-new",
      });
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });
      mockQueryRunner.query.mockResolvedValue([
        { opening_balance: "0", tx_sum: "0" },
      ]);

      await service.undo(userId);

      // Should recalculate balance for both accounts
      const balanceQueries = mockQueryRunner.query.mock.calls.filter(
        (call: any[]) =>
          typeof call[0] === "string" &&
          call[0].includes("UPDATE accounts SET current_balance"),
      );
      expect(balanceQueries.length).toBe(2);
    });

    it("should handle empty splits array in beforeData", async () => {
      const updateAction = {
        ...mockAction,
        entityType: "transaction",
        action: "update",
        entityId: "tx-1",
        beforeData: {
          accountId: "acc-1",
          splits: [],
        },
      };
      mockRepository.findOne.mockResolvedValue(updateAction);
      mockQueryRunner.manager.findOne.mockResolvedValue({
        id: "tx-1",
        userId,
        accountId: "acc-1",
      });
      mockQueryRunner.manager.delete.mockResolvedValue({ affected: 0 });
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });
      mockQueryRunner.query.mockResolvedValue([
        { opening_balance: "0", tx_sum: "0" },
      ]);

      const result = await service.undo(userId);

      expect(result.description).toContain("Undone");
      // Should delete existing splits but not create new ones
      expect(mockQueryRunner.manager.delete).toHaveBeenCalled();
      expect(mockQueryRunner.manager.save).not.toHaveBeenCalled();
    });
  });

  describe("undo transaction delete (account missing)", () => {
    it("should throw ConflictException if account no longer exists", async () => {
      const deleteAction = {
        ...mockAction,
        entityType: "transaction",
        action: "delete",
        entityId: "tx-1",
        beforeData: {
          id: "tx-1",
          accountId: "acc-1",
          transactionDate: "2024-01-15",
          amount: -45.5,
          currencyCode: "USD",
        },
        afterData: null,
      };
      mockRepository.findOne.mockResolvedValue(deleteAction);
      mockQueryRunner.manager.findOne.mockResolvedValue(null);

      await expect(service.undo(userId)).rejects.toThrow(ConflictException);
    });

    it("should re-insert transaction with splits", async () => {
      const deleteAction = {
        ...mockAction,
        entityType: "transaction",
        action: "delete",
        entityId: "tx-1",
        beforeData: {
          id: "tx-1",
          accountId: "acc-1",
          transactionDate: "2024-01-15",
          amount: -100,
          currencyCode: "USD",
          isSplit: true,
          splits: [
            { id: "s1", categoryId: "cat-1", amount: -60, memo: "Part 1" },
            { id: "s2", categoryId: "cat-2", amount: -40, memo: "Part 2" },
          ],
          tagIds: [],
        },
        afterData: null,
      };
      mockRepository.findOne.mockResolvedValue(deleteAction);
      mockQueryRunner.manager.findOne.mockResolvedValue({
        id: "acc-1",
        userId,
      });
      mockQueryRunner.query.mockResolvedValue([
        { opening_balance: "0", tx_sum: "-100" },
      ]);
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });

      const result = await service.undo(userId);

      expect(result.description).toContain("Undone");
      // Should insert transaction + 2 splits
      const insertCalls = mockQueryRunner.query.mock.calls.filter(
        (call: any[]) =>
          typeof call[0] === "string" &&
          call[0].includes("INSERT INTO transaction_splits"),
      );
      expect(insertCalls.length).toBe(2);
    });

    it("should return early if beforeData is null", async () => {
      const deleteAction = {
        ...mockAction,
        entityType: "transaction",
        action: "delete",
        entityId: "tx-1",
        beforeData: null,
        afterData: null,
      };
      mockRepository.findOne.mockResolvedValue(deleteAction);
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });

      const result = await service.undo(userId);

      expect(result.description).toContain("Undone");
      expect(mockQueryRunner.manager.findOne).not.toHaveBeenCalled();
    });

    describe("splits and transfer legs", () => {
      const arrange = (beforeData: Record<string, unknown>) => {
        mockRepository.findOne.mockResolvedValue({
          ...mockAction,
          entityType: "transaction",
          action: "delete",
          entityId: "tx-1",
          beforeData: {
            id: "tx-1",
            accountId: "acc-1",
            transactionDate: "2024-01-15",
            amount: -100,
            currencyCode: "USD",
            tagIds: [],
            ...beforeData,
          },
          afterData: null,
        });
        mockQueryRunner.manager.findOne.mockResolvedValue({
          id: "acc-1",
          userId,
        });
        mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });
        mockQueryRunner.query.mockResolvedValue([
          { opening_balance: "0", tx_sum: "0" },
        ]);
      };
      const writes = () =>
        mockQueryRunner.query.mock.calls.filter(
          (c: any[]) =>
            /^\s*(INSERT|UPDATE|DELETE)/.test(c[0]) &&
            !c[0].includes("accounts"),
        );

      it("refuses a split with a transfer line, before writing", async () => {
        arrange({
          isSplit: true,
          splits: [
            { id: "s1", categoryId: "cat-1", amount: -30 },
            {
              id: "s2",
              transferAccountId: "acc-2",
              linkedTransactionId: "leg-2",
              amount: -70,
            },
          ],
        });

        await expect(service.undo(userId)).rejects.toMatchObject({
          response: { errorCode: "UNDO_DELETED_SPLIT_HAS_TRANSFER_LINE" },
        });
        expect(writes()).toHaveLength(0);
      });

      it("writes the kind of a category-only split line", async () => {
        arrange({
          isSplit: true,
          splits: [{ id: "s1", categoryId: "cat-1", amount: -100 }],
        });

        await service.undo(userId);

        const insert = mockQueryRunner.query.mock.calls.find((c: any[]) =>
          c[0].includes("INSERT INTO transaction_splits"),
        );
        expect(insert[0]).toContain("kind");
        expect(insert[1]).toContain("category");
      });

      it("refuses a split with an investment line, before writing", async () => {
        arrange({
          isSplit: true,
          splits: [{ id: "s1", kind: "investment", amount: -100 }],
        });

        await expect(service.undo(userId)).rejects.toMatchObject({
          response: { errorCode: "UNDO_DELETED_SPLIT_HAS_TRANSFER_LINE" },
        });
        expect(writes()).toHaveLength(0);
      });

      it("refuses one deleted leg of a transfer, before writing", async () => {
        arrange({ isTransfer: true, linkedTransactionId: "tx-2" });

        await expect(service.undo(userId)).rejects.toMatchObject({
          response: { errorCode: "UNDO_TRANSFER_LEG_DELETED" },
        });
        expect(writes()).toHaveLength(0);
      });

      describe("bulk delete", () => {
        const plain = {
          id: "tx-0",
          accountId: "acc-1",
          transactionDate: "2024-01-15",
          amount: -5,
          currencyCode: "USD",
        };
        const arrangeBulk = (row: Record<string, unknown>) => {
          mockRepository.findOne.mockResolvedValue({
            ...mockAction,
            entityType: "bulk_transaction",
            action: "bulk_delete",
            entityId: null,
            // The plain row comes first: the refusal must precede every write.
            beforeData: {
              transactions: [plain, { ...plain, id: "tx-1", ...row }],
            },
          });
          mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });
          mockQueryRunner.query.mockResolvedValue([
            { opening_balance: "0", tx_sum: "0" },
          ]);
        };

        it.each([
          [
            "a transfer leg",
            { isTransfer: true, linkedTransactionId: "tx-2" },
            "UNDO_TRANSFER_LEG_DELETED",
          ],
          [
            "a split with a transfer line",
            {
              isSplit: true,
              splits: [{ id: "s1", transferAccountId: "acc-2", amount: -5 }],
            },
            "UNDO_DELETED_SPLIT_HAS_TRANSFER_LINE",
          ],
          [
            "a split (its lines are not restored)",
            {
              isSplit: true,
              splits: [{ id: "s1", categoryId: "c", amount: -5 }],
            },
            "UNDO_BULK_DELETED_SPLIT",
          ],
        ])(
          "refuses, before writing, a batch holding %s",
          async (_n, row, code) => {
            arrangeBulk(row);

            await expect(service.undo(userId)).rejects.toMatchObject({
              response: { errorCode: code },
            });
            expect(writes()).toHaveLength(0);
          },
        );
      });
    });
  });

  describe("undo transfer", () => {
    it("should undo transfer create by deleting both transactions", async () => {
      const transferAction = {
        ...mockAction,
        entityType: "transfer",
        action: "create",
        entityId: "tx-from",
        afterData: {
          fromTransactionId: "tx-from",
          toTransactionId: "tx-to",
          fromAccountId: "acc-1",
          toAccountId: "acc-2",
        },
      };
      mockRepository.findOne.mockResolvedValue(transferAction);
      mockQueryRunner.manager.findOne.mockResolvedValue({
        id: "tx-from",
        userId,
        accountId: "acc-1",
      });
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });
      mockQueryRunner.manager.delete.mockResolvedValue({ affected: 1 });
      mockQueryRunner.query.mockImplementation(
        lockQueries([{ opening_balance: "0", tx_sum: "0" }], {
          transactions: [
            lockedTx("tx-from", "acc-1"),
            lockedTx("tx-to", "acc-2"),
          ],
        }),
      );

      const result = await service.undo(userId);

      expect(result.description).toContain("Undone");
      expect(mockDataSource.transaction).toHaveBeenCalled();
    });

    const transferCreate = {
      ...mockAction,
      entityType: "transfer",
      action: "create",
      entityId: "tx-from",
      afterData: {
        fromTransactionId: "tx-from",
        toTransactionId: "tx-other",
        fromAccountId: "acc-1",
        toAccountId: "acc-2",
      },
    };

    it("refuses the undo of a transfer with a leg of another owner, deleting nothing", async () => {
      mockRepository.findOne.mockResolvedValue(transferCreate);
      mockQueryRunner.query.mockImplementation(
        lockQueries([], {
          transactions: [lockedTx("tx-from", "acc-1")],
          // acc-2 is the caller's in the snapshot, but the row now belongs to
          // another owner: it exists, and the lock does not return it.
          existing: ["tx-from", "tx-other"],
        }),
      );

      await expect(service.undo(userId)).rejects.toMatchObject({
        status: 409,
        response: { errorCode: "UNDO_CROSS_OWNER_TRANSFER_NOT_SUPPORTED" },
      });
      expect(mockQueryRunner.manager.delete).not.toHaveBeenCalled();
    });

    it("skips a transfer leg that is already gone and removes the one left", async () => {
      mockRepository.findOne.mockResolvedValue(transferCreate);
      mockQueryRunner.manager.findOne.mockResolvedValue({
        id: "tx-from",
        userId,
        accountId: "acc-1",
      });
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });
      mockQueryRunner.manager.delete.mockResolvedValue({ affected: 1 });
      mockQueryRunner.query.mockImplementation(
        lockQueries([{ opening_balance: "0", tx_sum: "0" }], {
          transactions: [lockedTx("tx-from", "acc-1")],
          existing: ["tx-from"],
        }),
      );

      const result = await service.undo(userId);

      expect(result.description).toContain("Undone");
      expect(mockQueryRunner.manager.delete).toHaveBeenCalledTimes(1);
      expect(mockQueryRunner.manager.delete).toHaveBeenCalledWith(Transaction, {
        id: "tx-from",
        userId,
      });
    });

    it("recalculates the accounts the legs sit in now, not the snapshot's", async () => {
      mockRepository.findOne.mockResolvedValue(transferCreate);
      mockQueryRunner.manager.findOne.mockResolvedValue({
        id: "tx-from",
        userId,
        accountId: "acc-1",
      });
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });
      mockQueryRunner.manager.delete.mockResolvedValue({ affected: 1 });
      mockQueryRunner.query.mockImplementation(
        lockQueries([{ opening_balance: "0", tx_sum: "0" }], {
          transactions: [
            lockedTx("tx-from", "acc-1"),
            lockedTx("tx-other", "acc-C"),
          ],
        }),
      );
      const recalc = jest.spyOn(service as any, "recalculateBalance");

      await service.undo(userId);

      const accounts = recalc.mock.calls.map((call) => call[1]);
      expect(accounts.sort()).toEqual(["acc-1", "acc-C"]);
    });

    it("treats a transfer whose legs are both gone as a no-op", async () => {
      mockRepository.findOne.mockResolvedValue(transferCreate);
      mockQueryRunner.query.mockImplementation(
        lockQueries([{ opening_balance: "0", tx_sum: "0" }], {}),
      );

      const result = await service.undo(userId);

      expect(result.description).toContain("Undone");
      expect(mockQueryRunner.manager.delete).not.toHaveBeenCalled();
    });

    it("refuses the undo of a transfer with a reconciled leg, deleting nothing", async () => {
      mockRepository.findOne.mockResolvedValue(transferCreate);
      mockQueryRunner.query.mockImplementation(
        lockQueries([], {
          transactions: [
            { ...lockedTx("tx-from", "acc-1"), status: "RECONCILED" },
            lockedTx("tx-other", "acc-2"),
          ],
        }),
      );
      mockQueryRunner.manager.getRepository.mockReturnValue({
        findOne: jest
          .fn()
          .mockResolvedValue({ userId, lockReconciledTransactions: true }),
      });

      await expect(service.undo(userId)).rejects.toMatchObject({ status: 409 });
      expect(mockQueryRunner.manager.delete).not.toHaveBeenCalled();
    });

    it("refuses the redo of a transfer create, which holds leg ids only", async () => {
      mockRepository.findOne.mockResolvedValue({
        ...mockAction,
        isUndone: true,
        entityType: "transfer",
        action: "create",
        entityId: "tx-from",
        afterData: { fromTransactionId: "tx-from", toTransactionId: "tx-to" },
      });

      await expect(service.redo(userId)).rejects.toMatchObject({
        status: 409,
        response: { errorCode: "REDO_TRANSFER_CREATE_NOT_SUPPORTED" },
      });
      expect(mockQueryRunner.manager.delete).not.toHaveBeenCalled();
    });

    it("should undo transfer delete by re-inserting both transactions", async () => {
      const transferAction = {
        ...mockAction,
        entityType: "transfer",
        action: "delete",
        entityId: "tx-from",
        beforeData: {
          fromTransaction: {
            id: "tx-from",
            accountId: "acc-1",
            transactionDate: "2024-01-15",
            amount: -100,
            currencyCode: "USD",
            isTransfer: true,
          },
          toTransaction: {
            id: "tx-to",
            accountId: "acc-2",
            transactionDate: "2024-01-15",
            amount: 100,
            currencyCode: "USD",
            isTransfer: true,
          },
        },
        afterData: null,
      };
      mockRepository.findOne.mockResolvedValue(transferAction);
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });
      mockQueryRunner.query.mockResolvedValue([
        { opening_balance: "0", tx_sum: "0" },
      ]);

      const result = await service.undo(userId);

      expect(result.description).toContain("Undone");
      // Should insert two transactions
      const insertCalls = mockQueryRunner.query.mock.calls.filter(
        (call: any[]) =>
          typeof call[0] === "string" &&
          call[0].includes("INSERT INTO transactions"),
      );
      expect(insertCalls.length).toBe(2);
      // Should re-link them
      expect(mockQueryRunner.manager.update).toHaveBeenCalledWith(
        expect.any(Function),
        "tx-from",
        { linkedTransactionId: "tx-to" },
      );
    });

    it("refuses the undo of a recorded transfer edit or status change with its own code", async () => {
      const transferAction = {
        ...mockAction,
        entityType: "transfer",
        action: "update",
        entityId: "tx-from",
        beforeData: {},
      };
      mockRepository.findOne.mockResolvedValue(transferAction);

      await expect(service.undo(userId)).rejects.toThrow(ConflictException);
      await expect(service.undo(userId)).rejects.toMatchObject({
        response: { errorCode: "UNDO_TRANSFER_CHANGE_NOT_SUPPORTED" },
      });
      expect(mockQueryRunner.manager.update).not.toHaveBeenCalled();
    });

    it("should return early if afterData is null for transfer create", async () => {
      const transferAction = {
        ...mockAction,
        entityType: "transfer",
        action: "create",
        entityId: "tx-from",
        afterData: null,
      };
      mockRepository.findOne.mockResolvedValue(transferAction);
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });

      const result = await service.undo(userId);

      expect(result.description).toContain("Undone");
      expect(mockQueryRunner.manager.findOne).not.toHaveBeenCalled();
    });

    it("should refuse, not report success, if beforeData is null for transfer delete", async () => {
      const transferAction = {
        ...mockAction,
        entityType: "transfer",
        action: "delete",
        entityId: "tx-from",
        beforeData: null,
        afterData: null,
      };
      mockRepository.findOne.mockResolvedValue(transferAction);
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });

      await expect(service.undo(userId)).rejects.toMatchObject({
        response: { errorCode: "UNDO_TRANSFER_CHANGE_NOT_SUPPORTED" },
      });
    });

    it("should refuse, not report success, if fromTransaction or toTransaction is missing", async () => {
      const transferAction = {
        ...mockAction,
        entityType: "transfer",
        action: "delete",
        entityId: "tx-from",
        beforeData: { fromTransaction: null, toTransaction: null },
        afterData: null,
      };
      mockRepository.findOne.mockResolvedValue(transferAction);
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });

      await expect(service.undo(userId)).rejects.toMatchObject({
        response: { errorCode: "UNDO_TRANSFER_CHANGE_NOT_SUPPORTED" },
      });
    });
  });

  describe("undo investment transaction", () => {
    /** `assertSecuritiesActiveIn` reads the security as deactivated (#2323). */
    const stageDeactivatedSecurity = () =>
      mockQueryRunner.query.mockImplementation(async (sql: string) => {
        const text = String(sql);
        if (
          text.includes("FROM securities") &&
          text.includes("FOR KEY SHARE")
        ) {
          return [{ symbol: "VFIAX", is_active: false }];
        }
        if (/FROM investment_transactions[\s\S]*FOR UPDATE/.test(text)) {
          return [lockedInv("inv-1", "acc-1", null, { security_id: "sec-1" })];
        }
        return [];
      });

    it("refuses to undo the create of a deactivated security's row (#2323)", async () => {
      mockRepository.findOne.mockResolvedValue({
        ...mockAction,
        entityType: "investment_transaction",
        action: "create",
        entityId: "inv-1",
        afterData: { id: "inv-1" },
      });
      mockQueryRunner.manager.findOne.mockResolvedValueOnce(
        invEntity("inv-1", "acc-1", null, { securityId: "sec-1" }),
      );
      stageDeactivatedSecurity();

      await expect(service.undo(userId)).rejects.toThrow(
        /VFIAX is deactivated/,
      );
      expect(mockQueryRunner.manager.remove).not.toHaveBeenCalled();
    });

    it("locks the stock legs' accounts of an undone option row's exercises with its own, before the row lock (SO-6)", async () => {
      mockRepository.findOne.mockResolvedValue({
        ...mockAction,
        entityType: "investment_transaction",
        action: "create",
        entityId: "inv-1",
        afterData: { id: "inv-1" },
      });
      mockQueryRunner.manager.findOne.mockResolvedValueOnce(
        invEntity("inv-1", "acc-1", null, { securityId: "sec-1" }),
      );
      stageDeactivatedSecurity();
      const staged = mockQueryRunner.query.getMockImplementation()!;
      mockQueryRunner.query.mockImplementation(
        async (sql: string, params?: unknown[]) =>
          String(sql).includes("ex.action IN ('EXERCISE', 'ASSIGNMENT')")
            ? [{ account_id: "leg-acc" }]
            : staged(sql, params),
      );

      await expect(service.undo(userId)).rejects.toThrow(
        /VFIAX is deactivated/,
      );
      const calls = mockQueryRunner.query.mock.calls as unknown[][];
      const legLookup = calls.find(([sql]) =>
        String(sql).includes("ex.action IN ('EXERCISE', 'ASSIGNMENT')"),
      );
      expect(legLookup?.[1]).toEqual([userId, ["sec-1"]]);
      const holdingsLocks = calls
        .map(([sql, params], index) => ({ sql: String(sql), params, index }))
        .filter(
          ({ sql, params }) =>
            sql.includes("pg_advisory_xact_lock") &&
            (params as unknown[])?.[0] === LockScope.Holdings,
        );
      expect(
        holdingsLocks.map(({ params }) => (params as unknown[])[1]),
      ).toEqual(["acc-1", "leg-acc"]);
      const rowLock = calls.findIndex(([sql]) =>
        /FROM investment_transactions[\s\S]*FOR UPDATE/.test(String(sql)),
      );
      expect(holdingsLocks[holdingsLocks.length - 1].index).toBeLessThan(
        rowLock,
      );
    });

    it("refuses to undo the delete of a deactivated security's row (#2323)", async () => {
      mockRepository.findOne.mockResolvedValue({
        ...mockAction,
        entityType: "investment_transaction",
        action: "delete",
        entityId: "inv-1",
        beforeData: {
          id: "inv-1",
          accountId: "acc-1",
          securityId: "sec-1",
          action: "BUY",
          transactionDate: "2024-01-15",
          quantity: 10,
          price: 100,
        },
        afterData: null,
      });
      stageDeactivatedSecurity();

      await expect(service.undo(userId)).rejects.toThrow(
        /VFIAX is deactivated/,
      );
      const inserts = (mockQueryRunner.query.mock.calls as unknown[][]).filter(
        ([sql]) => String(sql).includes("INSERT INTO investment_transactions"),
      );
      expect(inserts).toHaveLength(0);
    });

    it("should undo investment create by removing investment tx and cash tx", async () => {
      const invAction = {
        ...mockAction,
        entityType: "investment_transaction",
        action: "create",
        entityId: "inv-1",
        afterData: { id: "inv-1" },
      };
      mockRepository.findOne.mockResolvedValue(invAction);

      const mockInvTx = invEntity("inv-1", "acc-1", "cash-tx-1");
      const mockCashTx = {
        id: "cash-tx-1",
        accountId: "acc-2",
      };
      mockQueryRunner.manager.findOne
        .mockResolvedValueOnce(mockInvTx) // InvestmentTransaction
        .mockResolvedValueOnce(mockCashTx); // Cash Transaction
      mockQueryRunner.manager.remove.mockResolvedValue(undefined);
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });
      mockQueryRunner.query.mockImplementation(
        lockQueries([{ opening_balance: "0", tx_sum: "0" }], {
          investment: [lockedInv("inv-1", "acc-1", "cash-tx-1")],
          transactions: [lockedTx("cash-tx-1", "acc-2")],
        }),
      );

      const result = await service.undo(userId);

      expect(result.description).toContain("Undone");
      expect(mockQueryRunner.manager.remove).toHaveBeenCalledTimes(2);
    });

    it("refuses the undo of a BUY whose cash row is reconciled, deleting nothing", async () => {
      mockRepository.findOne.mockResolvedValue({
        ...mockAction,
        entityType: "investment_transaction",
        action: "create",
        entityId: "inv-1",
        afterData: { id: "inv-1" },
      });
      mockQueryRunner.manager.findOne.mockResolvedValueOnce(
        invEntity("inv-1", "acc-1", "cash-tx-1"),
      );
      mockQueryRunner.query.mockImplementation(
        lockQueries([], {
          investment: [lockedInv("inv-1", "acc-1", "cash-tx-1")],
          transactions: [
            { ...lockedTx("cash-tx-1", "acc-2"), status: "RECONCILED" },
          ],
        }),
      );
      mockQueryRunner.manager.getRepository.mockReturnValue({
        findOne: jest
          .fn()
          .mockResolvedValue({ userId, lockReconciledTransactions: true }),
      });

      await expect(service.undo(userId)).rejects.toMatchObject({ status: 409 });
      expect(mockQueryRunner.manager.remove).not.toHaveBeenCalled();
    });

    it("skips a cash row that is already gone and still removes the investment row", async () => {
      mockRepository.findOne.mockResolvedValue({
        ...mockAction,
        entityType: "investment_transaction",
        action: "create",
        entityId: "inv-1",
        afterData: { id: "inv-1" },
      });
      mockQueryRunner.manager.findOne.mockResolvedValueOnce(
        invEntity("inv-1", "acc-1", "cash-tx-1"),
      );
      mockQueryRunner.manager.remove.mockResolvedValue(undefined);
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });
      mockQueryRunner.query.mockImplementation(
        lockQueries([{ opening_balance: "0", tx_sum: "0" }], {
          investment: [lockedInv("inv-1", "acc-1", "cash-tx-1")],
          transactions: [],
        }),
      );

      const result = await service.undo(userId);

      expect(result.description).toContain("Undone");
      expect(mockQueryRunner.manager.remove).toHaveBeenCalledTimes(1);
    });

    it("refuses the undo of an investment row another request moved since it was read", async () => {
      mockRepository.findOne.mockResolvedValue({
        ...mockAction,
        entityType: "investment_transaction",
        action: "create",
        entityId: "inv-1",
        afterData: { id: "inv-1" },
      });
      mockQueryRunner.manager.findOne.mockResolvedValueOnce(
        invEntity("inv-1", "acc-1", null),
      );
      mockQueryRunner.query.mockImplementation(
        lockQueries([], { investment: [lockedInv("inv-1", "acc-9", null)] }),
      );

      await expect(service.undo(userId)).rejects.toMatchObject({ status: 409 });
      expect(mockQueryRunner.manager.remove).not.toHaveBeenCalled();
    });

    it("should undo investment create without cash transaction", async () => {
      const invAction = {
        ...mockAction,
        entityType: "investment_transaction",
        action: "create",
        entityId: "inv-1",
        afterData: { id: "inv-1" },
      };
      mockRepository.findOne.mockResolvedValue(invAction);

      const mockInvTx = invEntity("inv-1", "acc-1", null);
      mockQueryRunner.manager.findOne.mockResolvedValueOnce(mockInvTx);
      mockQueryRunner.manager.remove.mockResolvedValue(undefined);
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });
      mockQueryRunner.query.mockImplementation(
        lockQueries([], { investment: [lockedInv("inv-1", "acc-1", null)] }),
      );

      const result = await service.undo(userId);

      expect(result.description).toContain("Undone");
      // Should only remove inv tx, not cash tx
      expect(mockQueryRunner.manager.remove).toHaveBeenCalledTimes(1);
    });

    it("should undo investment delete by re-inserting with linked cash tx", async () => {
      const invAction = {
        ...mockAction,
        entityType: "investment_transaction",
        action: "delete",
        entityId: "inv-1",
        beforeData: {
          id: "inv-1",
          accountId: "acc-1",
          securityId: "sec-1",
          action: "BUY",
          transactionDate: "2024-01-15",
          quantity: 10,
          price: 100,
          commission: 5,
          totalAmount: 1005,
          linkedCashTransaction: {
            id: "cash-1",
            accountId: "acc-2",
            transactionDate: "2024-01-15",
            amount: -1005,
            currencyCode: "USD",
          },
        },
        afterData: null,
      };
      mockRepository.findOne.mockResolvedValue(invAction);
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });
      mockQueryRunner.query.mockResolvedValue([
        { opening_balance: "0", tx_sum: "0" },
      ]);

      const result = await service.undo(userId);

      expect(result.description).toContain("Undone");
      // Should insert investment transaction and cash transaction
      const insertCalls = mockQueryRunner.query.mock.calls.filter(
        (call: any[]) =>
          typeof call[0] === "string" && call[0].includes("INSERT INTO"),
      );
      expect(insertCalls.length).toBeGreaterThanOrEqual(2);
    });

    it("reinserts idempotently, preserving exchange_rate and a null price", async () => {
      const invAction = {
        ...mockAction,
        entityType: "investment_transaction",
        action: "delete",
        entityId: "inv-1",
        beforeData: {
          id: "inv-1",
          accountId: "acc-1",
          securityId: "sec-1",
          action: "BUY",
          transactionDate: "2024-01-15",
          quantity: 10,
          price: null,
          commission: 0,
          totalAmount: 1360,
          exchangeRate: 1.36,
        },
        afterData: null,
      };
      mockRepository.findOne.mockResolvedValue(invAction);
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });
      mockQueryRunner.query.mockResolvedValue([]);

      await service.undo(userId);

      const insert = mockQueryRunner.query.mock.calls.find(
        (call: any[]) =>
          typeof call[0] === "string" &&
          call[0].includes("INSERT INTO investment_transactions"),
      );
      expect(insert).toBeDefined();
      // Idempotent on id collision (client retry / partial residue).
      expect(insert![0]).toContain("ON CONFLICT (id) DO NOTHING");
      expect(insert![0]).toContain("exchange_rate");
      const params = insert![1] as unknown[];
      // price (param 10) preserved as null, not coerced to 0.
      expect(params[9]).toBeNull();
      // exchange_rate (param 13) restored, not reset to 1.
      expect(params[12]).toBe(1.36);
    });

    it("should undo investment delete without linked cash transaction", async () => {
      const invAction = {
        ...mockAction,
        entityType: "investment_transaction",
        action: "delete",
        entityId: "inv-1",
        beforeData: {
          id: "inv-1",
          accountId: "acc-1",
          securityId: "sec-1",
          action: "BUY",
          transactionDate: "2024-01-15",
          quantity: 10,
          price: 100,
        },
        afterData: null,
      };
      mockRepository.findOne.mockResolvedValue(invAction);
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });
      mockQueryRunner.query.mockResolvedValue([]);

      const result = await service.undo(userId);

      expect(result.description).toContain("Undone");
    });

    it("should undo a transfer create by removing both linked legs", async () => {
      const invAction = {
        ...mockAction,
        entityType: "investment_transaction",
        action: "create",
        entityId: "inv-out",
        afterData: {
          id: "inv-out",
          accountId: "acc-1",
          linkedTransferLeg: { id: "inv-in", accountId: "acc-2" },
        },
      };
      mockRepository.findOne.mockResolvedValue(invAction);

      const outLeg = invEntity("inv-out", "acc-1", null, {
        action: "TRANSFER_OUT",
        linkedTransactionId: "inv-in",
      });
      const inLeg = invEntity("inv-in", "acc-2", null, {
        action: "TRANSFER_IN",
        linkedTransactionId: "inv-out",
      });
      mockQueryRunner.manager.findOne
        .mockResolvedValueOnce(outLeg) // entity lookup
        .mockResolvedValueOnce(inLeg); // linked leg lookup
      mockQueryRunner.manager.remove.mockResolvedValue(undefined);
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });
      mockQueryRunner.query.mockImplementation(
        lockQueries([], {
          investment: [
            lockedInv("inv-in", "acc-2", null, {
              action: "TRANSFER_IN",
              linked_transaction_id: "inv-out",
            }),
            lockedInv("inv-out", "acc-1", null, {
              action: "TRANSFER_OUT",
              linked_transaction_id: "inv-in",
            }),
          ],
        }),
      );

      const result = await service.undo(userId);

      expect(result.description).toContain("Undone");
      // Both legs removed so holdings can't be left half-moved.
      expect(mockQueryRunner.manager.remove).toHaveBeenCalledTimes(2);
      // Both legs unlinked before removal to avoid a dangling self-FK.
      const unlinkCalls = mockQueryRunner.manager.update.mock.calls.filter(
        (c: any[]) => c[2] && c[2].linkedTransactionId === null,
      );
      expect(unlinkCalls).toHaveLength(2);
    });

    it("should undo a transfer delete by re-inserting both legs and relinking them", async () => {
      const invAction = {
        ...mockAction,
        entityType: "investment_transaction",
        action: "delete",
        entityId: "inv-out",
        beforeData: {
          id: "inv-out",
          accountId: "acc-1",
          securityId: "sec-1",
          action: "TRANSFER_OUT",
          transactionDate: "2024-01-15",
          quantity: 100,
          price: 1.5,
          linkedTransferLeg: {
            id: "inv-in",
            accountId: "acc-2",
            securityId: "sec-1",
            action: "TRANSFER_IN",
            transactionDate: "2024-01-15",
            quantity: 100,
            price: 1.5,
          },
        },
        afterData: null,
      };
      mockRepository.findOne.mockResolvedValue(invAction);
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });
      mockQueryRunner.query.mockResolvedValue([]);

      const result = await service.undo(userId);

      expect(result.description).toContain("Undone");
      // Both legs re-inserted.
      const insertCalls = mockQueryRunner.query.mock.calls.filter(
        (call: any[]) =>
          typeof call[0] === "string" &&
          call[0].includes("INSERT INTO investment_transactions"),
      );
      expect(insertCalls).toHaveLength(2);
      // Mutual link restored on both legs once both rows exist.
      const relinkCalls = mockQueryRunner.manager.update.mock.calls.filter(
        (c: any[]) => c[2] && typeof c[2].linkedTransactionId === "string",
      );
      expect(relinkCalls).toHaveLength(2);
    });

    // docs/specs/stock-options.md section 8: an employee exercise is one entry.
    it("undoes an employee exercise create by removing every row of it", async () => {
      const invAction = {
        ...mockAction,
        entityType: "investment_transaction",
        action: "create",
        entityId: "exo",
        afterData: { id: "exo", accountId: "acc-1" },
      };
      mockRepository.findOne.mockResolvedValue(invAction);

      const exercise = invEntity("exo", "acc-1", null, {
        action: "OPTION_EXERCISE",
        linkedTransactionId: "buy",
      });
      const buy = invEntity("buy", "acc-1", null, {
        linkedTransactionId: "exo",
      });
      const sell = invEntity("sell", "acc-1", null, {
        action: "SELL",
        linkedTransactionId: "exo",
      });
      mockQueryRunner.manager.findOne
        .mockResolvedValueOnce(exercise)
        .mockResolvedValueOnce(buy);
      const fallback =
        mockQueryRunner.manager.getRepository.getMockImplementation();
      mockQueryRunner.manager.getRepository.mockImplementation(
        (entity: unknown) =>
          entity === InvestmentTransaction
            ? {
                findOne: jest.fn().mockResolvedValue(exercise),
                find: jest.fn().mockResolvedValue([buy, sell]),
              }
            : fallback?.(entity),
      );
      mockQueryRunner.manager.remove.mockResolvedValue(undefined);
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });
      mockQueryRunner.query.mockImplementation(
        lockQueries([], {
          investment: [
            lockedInv("exo", "acc-1", null, {
              action: "OPTION_EXERCISE",
              linked_transaction_id: "buy",
            }),
            lockedInv("buy", "acc-1", null, { linked_transaction_id: "exo" }),
            lockedInv("sell", "acc-1", null, {
              action: "SELL",
              linked_transaction_id: "exo",
            }),
          ],
        }),
      );

      const result = await service.undo(userId);

      expect(result.description).toContain("Undone");
      const removed = mockQueryRunner.manager.remove.mock.calls.map(
        (c: any[]) => c[0].id ?? c[1]?.id,
      );
      expect(removed).toHaveLength(3);
      // Each link is broken before the delete, and a stock leg's mark with it.
      expect(mockQueryRunner.manager.update).toHaveBeenCalledWith(
        InvestmentTransaction,
        "buy",
        { linkedTransactionId: null, exerciseLeg: false },
      );
    });

    it("undoes an employee exercise delete by re-inserting every row and relinking them", async () => {
      const invAction = {
        ...mockAction,
        entityType: "investment_transaction",
        action: "delete",
        entityId: "sell",
        beforeData: {
          id: "sell",
          accountId: "acc-1",
          securityId: "sec-stock",
          action: "SELL",
          transactionDate: "2024-01-15",
          quantity: 500,
          price: 12,
          linkedTransactionId: "exo",
          exerciseLeg: true,
          linkedGroupLegs: [
            {
              id: "exo",
              accountId: "acc-1",
              securityId: "sec-grant",
              action: "OPTION_EXERCISE",
              transactionDate: "2024-01-15",
              quantity: 1000,
              price: 4,
              linkedTransactionId: "buy",
            },
            {
              id: "buy",
              accountId: "acc-1",
              securityId: "sec-stock",
              action: "BUY",
              transactionDate: "2024-01-15",
              quantity: 1000,
              price: 4,
              transactionId: "cash-buy",
              linkedTransactionId: "exo",
              linkedCashTransaction: {
                id: "cash-buy",
                accountId: "cash-1",
                amount: -4000,
                transactionDate: "2024-01-15",
                currencyCode: "USD",
              },
            },
          ],
        },
        afterData: null,
      };
      mockRepository.findOne.mockResolvedValue(invAction);
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });
      mockQueryRunner.query.mockResolvedValue([]);

      const result = await service.undo(userId);

      expect(result.description).toContain("Undone");
      const inserts = mockQueryRunner.query.mock.calls.filter(
        (call: any[]) =>
          typeof call[0] === "string" &&
          call[0].includes("INSERT INTO investment_transactions"),
      );
      expect(inserts).toHaveLength(3);
      // The stock legs come back marked as such (stock-options 6.3), the
      // exercise row and a snapshot without the field unmarked.
      expect(inserts.map((call: any[]) => [call[1][0], call[1][18]])).toEqual([
        ["sell", true],
        ["exo", false],
        ["buy", false],
      ]);
      expect(inserts[0][0]).toContain(
        "basis_adjustment, exercise_leg, recorded_price_currency)",
      );
      // Each row's link is set once all three exist.
      const relinks = mockQueryRunner.manager.update.mock.calls
        .filter(
          (c: any[]) => c[2] && typeof c[2].linkedTransactionId === "string",
        )
        .map((c: any[]) => [c[1].id, c[2].linkedTransactionId]);
      expect(relinks).toEqual([
        ["sell", "exo"],
        ["exo", "buy"],
        ["buy", "exo"],
      ]);
    });

    // Stock-options spec 8: the history can change between a write and its
    // undo (a status change, a grant or an import records no entry), so an
    // undo is held to "never more exercised than vested" and to the type
    // rule like any other write, inside its transaction.
    describe("an employee option grant's rows (stock-options spec 8)", () => {
      const grantRow = (over: Record<string, unknown>) => ({
        securityId: "sec-grant",
        accountId: "acc-1",
        status: "UNRECONCILED",
        ...over,
      });
      const grantOf100 = grantRow({
        id: "g",
        action: "OPTION_GRANT",
        transactionDate: "2024-01-01",
        quantity: 100,
      });

      it("refuses undoing an exercise's delete once the vest under it was voided, after the restore and before the commit", async () => {
        // Scenario A: the vest was voided after the exercise was deleted.
        grantLedger = [
          grantOf100,
          grantRow({
            id: "v",
            action: "OPTION_VEST",
            transactionDate: "2024-02-01",
            quantity: 100,
            status: "VOID",
          }),
        ];
        const exercise = grantRow({
          id: "exo",
          action: "OPTION_EXERCISE",
          transactionDate: "2024-03-01",
          quantity: 100,
          price: 4,
        });
        mockRepository.findOne.mockResolvedValue({
          ...mockAction,
          entityType: "investment_transaction",
          action: "delete",
          entityId: "exo",
          beforeData: exercise,
          afterData: null,
        });
        mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });
        mockQueryRunner.query.mockImplementation(async (sql: string) => {
          if (String(sql).includes("INSERT INTO investment_transactions")) {
            grantLedger.push(exercise);
          }
          return [];
        });

        await expect(service.undo(userId)).rejects.toThrow(
          "By 2024-03-01, 100 options of ACME ESO would be exercised in this account, but only 0 had vested.",
        );
        // Judged after the restore it refuses, which the throw rolls back.
        expect(grantLedger).toContain(exercise);
        expect(mockRepository.save).not.toHaveBeenCalled();
      });

      it("refuses undoing a vest's create once an exercise stands on it", async () => {
        // Scenario B: a VOID record-only exercise was restored after the vest.
        const vest = grantRow({
          id: "v",
          action: "OPTION_VEST",
          transactionDate: "2024-02-01",
          quantity: 50,
        });
        grantLedger = [
          grantOf100,
          vest,
          grantRow({
            id: "exo",
            action: "OPTION_EXERCISE",
            transactionDate: "2024-03-01",
            quantity: 50,
          }),
        ];
        mockRepository.findOne.mockResolvedValue({
          ...mockAction,
          entityType: "investment_transaction",
          action: "create",
          entityId: "v",
          afterData: { id: "v", accountId: "acc-1" },
        });
        mockQueryRunner.manager.findOne.mockResolvedValueOnce(
          invEntity("v", "acc-1", null, {
            securityId: "sec-grant",
            action: "OPTION_VEST",
            transactionDate: "2024-02-01",
            quantity: 50,
            price: null,
            totalAmount: 0,
          }),
        );
        mockQueryRunner.manager.remove.mockImplementation(
          async (row: { id: string }) => {
            grantLedger = grantLedger.filter((r) => r.id !== row.id);
          },
        );
        mockQueryRunner.query.mockImplementation(
          lockQueries([], {
            investment: [
              lockedInv("v", "acc-1", null, {
                security_id: "sec-grant",
                action: "OPTION_VEST",
                transaction_date: "2024-02-01",
                quantity: "50",
                price: null,
                total_amount: "0",
              }),
            ],
          }),
        );

        await expect(service.undo(userId)).rejects.toThrow(
          "By 2024-03-01, 50 options of ACME ESO would be exercised in this account, but only 0 had vested.",
        );
        expect(mockQueryRunner.manager.remove).toHaveBeenCalled();
        expect(mockRepository.save).not.toHaveBeenCalled();
      });

      it("still undoes a delete on a grant a file left over-exercised when the restore makes it no worse", async () => {
        // An imported Exercise of 500 with no vest: restoring a deleted
        // description-only row leaves the same over-exercise.
        grantLedger = [
          grantOf100,
          grantRow({
            id: "exo",
            action: "OPTION_EXERCISE",
            transactionDate: "2024-03-01",
            quantity: 50,
          }),
        ];
        const vest = grantRow({
          id: "v",
          action: "OPTION_VEST",
          transactionDate: "2024-04-01",
          quantity: 20,
        });
        mockRepository.findOne.mockResolvedValue({
          ...mockAction,
          entityType: "investment_transaction",
          action: "delete",
          entityId: "v",
          beforeData: vest,
          afterData: null,
        });
        mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });
        mockQueryRunner.query.mockImplementation(async (sql: string) => {
          if (String(sql).includes("INSERT INTO investment_transactions")) {
            grantLedger.push(vest);
          }
          return [];
        });

        const result = await service.undo(userId);
        expect(result.description).toContain("Undone");
      });

      it("refuses restoring a deleted BUY onto a security an import has since typed as an employee option, before any write", async () => {
        mockRepository.findOne.mockResolvedValue({
          ...mockAction,
          entityType: "investment_transaction",
          action: "delete",
          entityId: "inv-1",
          beforeData: {
            id: "inv-1",
            accountId: "acc-1",
            securityId: "sec-grant",
            action: "BUY",
            transactionDate: "2024-01-15",
            quantity: 10,
            price: 100,
          },
          afterData: null,
        });
        mockQueryRunner.query.mockResolvedValue([]);

        await expect(service.undo(userId)).rejects.toThrow(
          /ACME ESO is an employee stock option/,
        );
        expect(
          mockQueryRunner.query.mock.calls.some(([sql]: [string]) =>
            String(sql).includes("INSERT INTO"),
          ),
        ).toBe(false);
      });

      it("refuses undoing a transfer edit that would put a leg back on a security since typed as an employee option", async () => {
        const leg = (id: string, action: string, accountId: string) => ({
          id,
          accountId,
          securityId: "sec-grant",
          action,
          transactionDate: "2024-01-15",
          quantity: 10,
          price: 1,
        });
        mockRepository.findOne.mockResolvedValue({
          ...mockAction,
          entityType: "investment_transaction",
          action: "update",
          entityId: "inv-out",
          beforeData: {
            ...leg("inv-out", "TRANSFER_OUT", "acc-1"),
            linkedTransactionId: "inv-in",
            linkedTransferLeg: {
              ...leg("inv-in", "TRANSFER_IN", "acc-2"),
              linkedTransactionId: "inv-out",
            },
          },
          afterData: null,
        });
        mockQueryRunner.manager.findOne.mockResolvedValue(null);
        mockQueryRunner.query.mockResolvedValue([]);

        await expect(service.undo(userId)).rejects.toThrow(
          /ACME ESO is an employee stock option/,
        );
        expect(mockQueryRunner.manager.update).not.toHaveBeenCalledWith(
          InvestmentTransaction,
          expect.anything(),
          expect.anything(),
        );
      });
    });

    it("should undo a transfer update by restoring both legs to their pre-edit state", async () => {
      const invAction = {
        ...mockAction,
        entityType: "investment_transaction",
        action: "update",
        entityId: "inv-out",
        beforeData: {
          id: "inv-out",
          accountId: "acc-1",
          securityId: "sec-1",
          action: "TRANSFER_OUT",
          transactionDate: "2024-01-15",
          quantity: 100,
          price: 1.5,
          linkedTransactionId: "inv-in",
          linkedTransferLeg: {
            id: "inv-in",
            accountId: "acc-2",
            securityId: "sec-1",
            action: "TRANSFER_IN",
            transactionDate: "2024-01-15",
            quantity: 100,
            price: 1.5,
            linkedTransactionId: "inv-out",
          },
        },
        afterData: {
          id: "inv-out",
          accountId: "acc-1",
          quantity: 50,
          linkedTransferLeg: { id: "inv-in", accountId: "acc-2", quantity: 50 },
        },
      };
      mockRepository.findOne.mockResolvedValue(invAction);
      mockQueryRunner.manager.findOne.mockResolvedValue({
        id: "inv-out",
        accountId: "acc-1",
      });
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });
      mockQueryRunner.query.mockResolvedValue([]);

      const result = await service.undo(userId);

      expect(result.description).toContain("Undone");
      // Both legs restored to their pre-edit values.
      const restoreCalls = mockQueryRunner.manager.update.mock.calls.filter(
        (c: any[]) => c[2] && "quantity" in c[2],
      );
      expect(restoreCalls).toHaveLength(2);
      expect(restoreCalls.every((c: any[]) => c[2].quantity === 100)).toBe(
        true,
      );
    });

    describe("the bond series of a restored row (INV-BOND-007)", () => {
      const PROGRAM = "33333333-3333-5333-8333-333333333333";
      const SERIES = "11111111-1111-5111-8111-111111111111";
      /**
       * The statements of the restore and of the write guard's ledger reads;
       * everything else answers nothing. `ledgers` are the successive answers of
       * the ledger read (before the write, after it); the last repeats.
       */
      const bondWorld = (opts: {
        linked?: boolean;
        inProgram?: string[];
        onSale?: string[];
        ledgers?: Array<Array<Record<string, unknown>>>;
      }) => {
        let ledgerReads = 0;
        return mockQueryRunner.query.mockImplementation(
          async (sql: string, params: unknown[] = []) => {
            const text = String(sql);
            if (text.includes("bond_auto_fetch")) {
              return [
                {
                  id: "sec-1",
                  user_id: userId,
                  symbol: "EDO",
                  currency_code: "PLN",
                  bond_program_id: opts.linked === false ? null : PROGRAM,
                  bond_auto_fetch: false,
                },
              ];
            }
            if (text.includes("counterpart_account_id")) {
              const all = opts.ledgers ?? [[]];
              const rows = all[Math.min(ledgerReads, all.length - 1)];
              ledgerReads += 1;
              return rows;
            }
            if (text.includes("s.bond_program_id AS id")) {
              return [
                opts.linked === false
                  ? { id: null, program_code: null }
                  : { id: PROGRAM, program_code: "EDO" },
              ];
            }
            // restoredSeries: the snapshot's series, when it is in the program.
            if (text.includes("JOIN bond_instruments i ON")) {
              return opts.linked !== false &&
                (opts.inProgram ?? []).includes(String(params[2]))
                ? [{ "?column?": 1 }]
                : [];
            }
            if (/FROM investment_transactions[\s\S]*FOR UPDATE/.test(text)) {
              return [
                lockedInv("inv-1", "acc-1", null, { security_id: "sec-1" }),
              ];
            }
            if (text.includes("saleWindow")) {
              return (opts.onSale ?? []).map((id) => ({ id }));
            }
            return [];
          },
        );
      };
      const deleted = (before: Record<string, unknown>) => ({
        ...mockAction,
        entityType: "investment_transaction",
        action: "delete",
        entityId: "inv-1",
        beforeData: {
          id: "inv-1",
          accountId: "acc-1",
          securityId: "sec-1",
          action: "BUY",
          transactionDate: "2026-10-15",
          quantity: 10,
          price: 100,
          commission: 0,
          totalAmount: 1000,
          ...before,
        },
        afterData: null,
      });
      const insert = () =>
        mockQueryRunner.query.mock.calls.find(
          (call: any[]) =>
            typeof call[0] === "string" &&
            call[0].includes("INSERT INTO investment_transactions"),
        );

      it("reinserts a deleted row with the series its snapshot carried", async () => {
        bondWorld({ inProgram: [SERIES] });
        mockRepository.findOne.mockResolvedValue(
          deleted({ bondInstrumentId: SERIES }),
        );
        mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });
        await service.undo(userId);
        expect(insert()![0]).toContain("bond_instrument_id");
        // The sixteenth parameter, after created_at.
        expect((insert()![1] as unknown[])[15]).toBe(SERIES);
      });

      it("restores a snapshot that carries no series with NULL, never inferring one from the date", async () => {
        bondWorld({ onSale: [SERIES] });
        mockRepository.findOne.mockResolvedValue(deleted({}));
        mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });
        await service.undo(userId);
        expect((insert()![1] as unknown[])[15]).toBeNull();
      });

      it("never refuses an undo with SERIES_NOT_DETERMINED, even when no series covers the restored purchase's date", async () => {
        bondWorld({ onSale: [] });
        mockRepository.findOne.mockResolvedValue(deleted({}));
        mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });
        await expect(service.undo(userId)).resolves.toBeDefined();
        expect((insert()![1] as unknown[])[15]).toBeNull();
      });

      it("restores a series the security's current program does not hold as NULL, for the ledger to report", async () => {
        bondWorld({ inProgram: [] });
        mockRepository.findOne.mockResolvedValue(
          deleted({ bondInstrumentId: SERIES }),
        );
        mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });
        await service.undo(userId);
        expect((insert()![1] as unknown[])[15]).toBeNull();
      });

      it("refuses the undo of a delete after which a removal is not covered (OVER_REMOVAL), and does not reinsert past it", async () => {
        const sell = {
          id: "inv-1",
          action: "SELL",
          status: "UNRECONCILED",
          tx_date: "2026-10-15",
          quantity: "10",
          account_id: "acc-1",
          bond_instrument_id: null,
          counterpart_account_id: null,
        };
        bondWorld({ ledgers: [[], [sell]] });
        mockRepository.findOne.mockResolvedValue(deleted({ action: "SELL" }));
        mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });
        await expect(service.undo(userId)).rejects.toMatchObject({
          response: { errorCode: "OVER_REMOVAL" },
        });
      });

      it("refuses the undo of a create (a delete) that leaves a later removal uncovered (REMOVAL_EXCEEDS_SERIES)", async () => {
        const row = (over: Record<string, unknown>) => ({
          id: "inv-1",
          action: "BUY",
          status: "UNRECONCILED",
          tx_date: "2026-01-10",
          quantity: "10",
          account_id: "acc-1",
          bond_instrument_id: SERIES,
          counterpart_account_id: null,
          ...over,
        });
        const sell = row({
          id: "s1",
          action: "SELL",
          tx_date: "2026-02-01",
          quantity: "8",
        });
        bondWorld({ ledgers: [[row({}), sell], [sell]] });
        mockRepository.findOne.mockResolvedValue({
          ...mockAction,
          entityType: "investment_transaction",
          action: "create",
          entityId: "inv-1",
        });
        mockQueryRunner.manager.findOne.mockResolvedValue(
          invEntity("inv-1", "acc-1", null, { securityId: "sec-1" }),
        );
        await expect(service.undo(userId)).rejects.toMatchObject({
          response: { errorCode: "REMOVAL_EXCEEDS_SERIES" },
        });
      });

      it("restores a security that is no longer linked without the series", async () => {
        bondWorld({ linked: false, inProgram: [SERIES] });
        mockRepository.findOne.mockResolvedValue(
          deleted({ bondInstrumentId: SERIES }),
        );
        mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });
        await service.undo(userId);
        expect((insert()![1] as unknown[])[15]).toBeNull();
      });

      it("restores both legs of a transfer update with their series", async () => {
        bondWorld({ inProgram: [SERIES] });
        mockRepository.findOne.mockResolvedValue({
          ...mockAction,
          entityType: "investment_transaction",
          action: "update",
          entityId: "inv-out",
          beforeData: {
            id: "inv-out",
            accountId: "acc-1",
            securityId: "sec-1",
            action: "TRANSFER_OUT",
            transactionDate: "2026-11-01",
            quantity: 100,
            bondInstrumentId: SERIES,
            linkedTransferLeg: {
              id: "inv-in",
              accountId: "acc-2",
              securityId: "sec-1",
              action: "TRANSFER_IN",
              transactionDate: "2026-11-01",
              quantity: 100,
              bondInstrumentId: SERIES,
            },
          },
          afterData: { id: "inv-out", accountId: "acc-1" },
        });
        mockQueryRunner.manager.findOne.mockResolvedValue({
          id: "inv-out",
          accountId: "acc-1",
        });
        mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });
        await service.undo(userId);
        const restored = mockQueryRunner.manager.update.mock.calls.filter(
          (c: any[]) => c[2] && "bondInstrumentId" in c[2],
        );
        expect(restored.map((c: any[]) => c[2].bondInstrumentId)).toEqual([
          SERIES,
          SERIES,
        ]);
      });
    });

    it("should not undo a regular (non-transfer) investment update", async () => {
      const invAction = {
        ...mockAction,
        entityType: "investment_transaction",
        action: "update",
        entityId: "inv-1",
        beforeData: { id: "inv-1", accountId: "acc-1", quantity: 10 },
      };
      mockRepository.findOne.mockResolvedValue(invAction);

      await expect(service.undo(userId)).rejects.toThrow(ConflictException);
    });

    it("should throw ConflictException for unsupported investment action", async () => {
      const invAction = {
        ...mockAction,
        entityType: "investment_transaction",
        action: "update",
        entityId: "inv-1",
        beforeData: {},
      };
      mockRepository.findOne.mockResolvedValue(invAction);

      await expect(service.undo(userId)).rejects.toThrow(ConflictException);
    });

    it("should return early if entityId is null for investment create", async () => {
      const invAction = {
        ...mockAction,
        entityType: "investment_transaction",
        action: "create",
        entityId: null,
      };
      mockRepository.findOne.mockResolvedValue(invAction);
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });

      const result = await service.undo(userId);

      expect(result.description).toContain("Undone");
      expect(mockQueryRunner.manager.findOne).not.toHaveBeenCalled();
    });

    it("should undo investment delete with null transactionId when linkedCashTransaction is missing", async () => {
      // Older action history records may not have linkedCashTransaction captured.
      // The investment transaction should still be re-inserted with transaction_id = NULL
      // to avoid a FK violation on a deleted cash transaction.
      const invAction = {
        ...mockAction,
        entityType: "investment_transaction",
        action: "delete",
        entityId: "inv-1",
        beforeData: {
          id: "inv-1",
          accountId: "acc-1",
          securityId: "sec-1",
          transactionId: "deleted-cash-tx-1",
          action: "BUY",
          transactionDate: "2024-01-15",
          quantity: 10,
          price: 100,
          commission: 5,
          totalAmount: 1005,
        },
        afterData: null,
      };
      mockRepository.findOne.mockResolvedValue(invAction);
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });
      mockQueryRunner.query.mockResolvedValue([]);

      const result = await service.undo(userId);

      expect(result.description).toContain("Undone");
      // Should insert the investment transaction
      const insertCalls = mockQueryRunner.query.mock.calls.filter(
        (call: any[]) =>
          typeof call[0] === "string" &&
          call[0].includes("INSERT INTO investment_transactions"),
      );
      expect(insertCalls.length).toBe(1);
      // transaction_id parameter (index 3) should be null, not the stale FK
      expect(insertCalls[0][1][3]).toBeNull();
      // Should NOT insert a cash transaction
      const cashInsertCalls = mockQueryRunner.query.mock.calls.filter(
        (call: any[]) =>
          typeof call[0] === "string" &&
          call[0].includes("INSERT INTO transactions"),
      );
      expect(cashInsertCalls.length).toBe(0);
    });

    it("should insert cash transaction before investment transaction when undoing delete", async () => {
      const invAction = {
        ...mockAction,
        entityType: "investment_transaction",
        action: "delete",
        entityId: "inv-1",
        beforeData: {
          id: "inv-1",
          accountId: "acc-1",
          securityId: "sec-1",
          transactionId: "cash-1",
          action: "BUY",
          transactionDate: "2024-01-15",
          quantity: 10,
          price: 100,
          commission: 5,
          totalAmount: 1005,
          linkedCashTransaction: {
            id: "cash-1",
            accountId: "acc-2",
            transactionDate: "2024-01-15",
            amount: -1005,
            currencyCode: "USD",
          },
        },
        afterData: null,
      };
      mockRepository.findOne.mockResolvedValue(invAction);
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });
      mockQueryRunner.query.mockResolvedValue([
        { opening_balance: "0", tx_sum: "0" },
      ]);

      await service.undo(userId);

      // Verify ordering: cash transaction INSERT comes before investment transaction INSERT
      const insertCalls = mockQueryRunner.query.mock.calls
        .map((call: any[], idx: number) => ({ sql: call[0], idx }))
        .filter(
          (c: any) =>
            typeof c.sql === "string" && c.sql.includes("INSERT INTO"),
        );
      const cashInsertIdx = insertCalls.find((c: any) =>
        c.sql.includes("INSERT INTO transactions"),
      )?.idx;
      const invInsertIdx = insertCalls.find((c: any) =>
        c.sql.includes("INSERT INTO investment_transactions"),
      )?.idx;
      expect(cashInsertIdx).toBeDefined();
      expect(invInsertIdx).toBeDefined();
      expect(cashInsertIdx).toBeLessThan(invInsertIdx);
      // transaction_id should reference the restored cash tx
      const invInsertCall = mockQueryRunner.query.mock.calls.find(
        (call: any[]) =>
          typeof call[0] === "string" &&
          call[0].includes("INSERT INTO investment_transactions"),
      );
      expect(invInsertCall[1][3]).toBe("cash-1");
    });

    /**
     * A26-L21: the undo re-derives the account through the canonical fold on
     * the undo's own manager, not a second copy of it (which added a
     * DIVIDEND's total to the basis and stored the average at 6 decimals).
     * The fold's own arithmetic -- over-sells carried as negative included --
     * is holdings.service.spec.ts's; holding-undo-fold.integration.spec.ts
     * proves the stored row against the drift report.
     */
    it("re-derives the account's holdings through HoldingsService on the undo's manager", async () => {
      const invAction = {
        ...mockAction,
        entityType: "investment_transaction",
        action: "create",
        entityId: "inv-1",
        afterData: { id: "inv-1" },
      };
      mockRepository.findOne.mockResolvedValue(invAction);

      mockQueryRunner.manager.findOne.mockResolvedValueOnce(
        invEntity("inv-1", "acc-1", null),
      );
      mockQueryRunner.manager.remove.mockResolvedValue(undefined);
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });
      mockQueryRunner.query.mockImplementation(
        lockQueries([], { investment: [lockedInv("inv-1", "acc-1", null)] }),
      );

      await service.undo(userId);

      expect(holdings.rebuildAccountsFromTransactions).toHaveBeenCalledWith(
        userId,
        ["acc-1"],
        mockQueryRunner.manager,
      );
      const handRolled = mockQueryRunner.query.mock.calls.filter(
        (call: any[]) =>
          typeof call[0] === "string" &&
          /(DELETE FROM|INSERT INTO) holdings/.test(call[0]),
      );
      expect(handRolled).toEqual([]);
    });
  });

  describe("undo bulk transaction", () => {
    it("should undo bulk delete by re-inserting transactions", async () => {
      const bulkAction = {
        ...mockAction,
        entityType: "bulk_transaction",
        action: "bulk_delete",
        entityId: null,
        beforeData: {
          transactions: [
            {
              id: "tx-1",
              accountId: "acc-1",
              transactionDate: "2024-01-15",
              amount: -50,
              currencyCode: "USD",
            },
            {
              id: "tx-2",
              accountId: "acc-2",
              transactionDate: "2024-01-16",
              amount: -75,
              currencyCode: "USD",
            },
          ],
        },
      };
      mockRepository.findOne.mockResolvedValue(bulkAction);
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });
      mockQueryRunner.query.mockResolvedValue([
        { opening_balance: "0", tx_sum: "0" },
      ]);

      const result = await service.undo(userId);

      expect(result.description).toContain("Undone");
      const insertCalls = mockQueryRunner.query.mock.calls.filter(
        (call: any[]) =>
          typeof call[0] === "string" &&
          call[0].includes("INSERT INTO transactions"),
      );
      expect(insertCalls.length).toBe(2);
    });

    it("should undo bulk update by restoring original field values", async () => {
      const bulkAction = {
        ...mockAction,
        entityType: "bulk_transaction",
        action: "bulk_update",
        entityId: null,
        beforeData: {
          transactions: [
            {
              id: "tx-1",
              accountId: "acc-1",
              categoryId: "cat-old",
              tagIds: ["tag-1"],
            },
            {
              id: "tx-2",
              accountId: "acc-1",
              amount: 50,
            },
          ],
        },
      };
      mockRepository.findOne.mockResolvedValue(bulkAction);
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });
      mockQueryRunner.query.mockResolvedValue([
        { opening_balance: "0", tx_sum: "0" },
      ]);

      const result = await service.undo(userId);

      expect(result.description).toContain("Undone");
      // Should update both transactions
      expect(mockQueryRunner.manager.update).toHaveBeenCalledWith(
        expect.any(Function),
        "tx-1",
        expect.objectContaining({ categoryId: "cat-old" }),
      );
      // Should restore tags for tx-1
      expect(mockQueryRunner.query).toHaveBeenCalledWith(
        expect.stringContaining("INSERT INTO transaction_tags"),
        ["tx-1", "tag-1"],
      );
      // Backward compat: rows recorded before split snapshots existed carry no
      // `splits` key, and must not produce any transaction_splits write.
      const splitCalls = mockQueryRunner.query.mock.calls.filter(
        (call: any[]) =>
          typeof call[0] === "string" &&
          call[0].includes("UPDATE transaction_splits"),
      );
      expect(splitCalls).toHaveLength(0);
    });

    it("locks the split parents of a bulk update on their own, before the other rows", async () => {
      // A bulk category write records a split's transfer line under its
      // parent's id beside the row the line links (INV-CATEGORY-002): the
      // parent is locked first, a split parent before its legs
      // (`common/db/locks.ts`), whatever the two ids' order.
      mockRepository.findOne.mockResolvedValue({
        ...mockAction,
        entityType: "bulk_transaction",
        action: "bulk_update",
        entityId: null,
        beforeData: {
          transactions: [
            { id: "a-linked", accountId: "acc-2", categoryId: null },
            {
              id: "z-parent",
              accountId: "acc-1",
              splits: [{ id: "line-1", categoryId: null }],
            },
          ],
        },
      });
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });
      mockLockedRows({
        "a-linked": { account_id: "acc-2", amount: "100" },
        "z-parent": { account_id: "acc-1", amount: "-150" },
      });
      const answerLocks = mockQueryRunner.query.getMockImplementation()!;
      mockQueryRunner.query.mockImplementation(
        async (sql: string, params: unknown[]) =>
          /is_split = true/.test(sql)
            ? [{ id: "z-parent" }]
            : answerLocks(sql, params),
      );

      await service.undo(userId);

      const locks = mockQueryRunner.query.mock.calls
        .filter(
          ([sql]: [string]) =>
            /FROM transactions/.test(sql) && /FOR UPDATE/.test(sql),
        )
        .map(([, params]: [string, unknown[]]) => params[0]);
      expect(locks.slice(0, 2)).toEqual([["z-parent"], ["a-linked"]]);
    });

    it.each(["undo", "redo"] as const)(
      "refuses the %s of a bulk update that touches a reconciled row under the lock, before any write",
      async (which) => {
        const rows = [
          { id: "tx-1", accountId: "acc-1", status: "UNRECONCILED" },
          { id: "tx-2", accountId: "acc-1", status: "RECONCILED" },
        ];
        mockRepository.findOne.mockResolvedValue({
          ...mockAction,
          entityType: "bulk_transaction",
          action: "bulk_update",
          entityId: null,
          beforeData: { transactions: rows },
          afterData: {
            transactions: rows.map((r) => ({ ...r, status: "UNRECONCILED" })),
          },
        });
        mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });
        mockLockedRows({
          "tx-1": { account_id: "acc-1", amount: "-5" },
          "tx-2": { account_id: "acc-1", amount: "-5", status: "RECONCILED" },
        });
        const routeRepository =
          mockQueryRunner.manager.getRepository.getMockImplementation();
        mockQueryRunner.manager.getRepository.mockImplementation(
          (entity: unknown) =>
            entity === UserPreference
              ? {
                  findOne: jest
                    .fn()
                    .mockResolvedValue({ lockReconciledTransactions: true }),
                }
              : routeRepository(entity),
        );

        await expect(
          which === "undo" ? service.undo(userId) : service.redo(userId),
        ).rejects.toBeInstanceOf(ConflictException);

        expect(mockQueryRunner.manager.update).not.toHaveBeenCalled();
      },
    );

    it("should restore split-line categories through the user-scoped parent join", async () => {
      const bulkAction = {
        ...mockAction,
        entityType: "bulk_transaction",
        action: "bulk_update",
        entityId: null,
        beforeData: {
          transactions: [
            {
              id: "tx-2",
              accountId: "acc-1",
              splits: [
                { id: "split-1", categoryId: "cat-old" },
                // A null before-category must restore NULL, not a default.
                { id: "split-2", categoryId: null },
              ],
            },
          ],
        },
      };
      mockRepository.findOne.mockResolvedValue(bulkAction);
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });
      mockQueryRunner.query.mockResolvedValue([
        { opening_balance: "0", tx_sum: "0" },
      ]);

      const result = await service.undo(userId);

      expect(result.description).toContain("Undone");
      const splitCalls = mockQueryRunner.query.mock.calls.filter(
        (call: any[]) =>
          typeof call[0] === "string" &&
          call[0].includes("UPDATE transaction_splits"),
      );
      expect(splitCalls).toHaveLength(2);
      // I3: transaction_splits has no user_id, so the write is scoped through
      // its parent transaction with the acting user parameterized.
      expect(splitCalls[0][0]).toContain("EXISTS");
      expect(splitCalls[0][0]).toContain("t.user_id = $3");
      expect(splitCalls[0][1]).toEqual(["cat-old", "split-1", userId]);
      expect(splitCalls[1][1]).toEqual([null, "split-2", userId]);
    });

    it("should restore a split line's tags without touching its category when only its tags were recorded (issue #3031)", async () => {
      const bulkAction = {
        ...mockAction,
        entityType: "bulk_transaction",
        action: "bulk_update",
        entityId: null,
        beforeData: {
          transactions: [
            {
              id: "tx-2",
              accountId: "acc-1",
              splits: [
                { id: "split-1", tagIds: ["tag-old"] },
                // No tags before: the restore clears the line's tags.
                { id: "split-2", tagIds: [] },
              ],
            },
          ],
        },
      };
      mockRepository.findOne.mockResolvedValue(bulkAction);
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });
      mockQueryRunner.manager.find.mockResolvedValue([{ id: "tag-old" }]);
      mockQueryRunner.query.mockResolvedValue([
        { opening_balance: "0", tx_sum: "0" },
      ]);

      const result = await service.undo(userId);

      expect(result.description).toContain("Undone");
      const sqlCalls = (fragment: string) =>
        mockQueryRunner.query.mock.calls.filter(
          (call: any[]) =>
            typeof call[0] === "string" && call[0].includes(fragment),
        );
      // A line recorded with tags only keeps its category.
      expect(sqlCalls("UPDATE transaction_splits")).toHaveLength(0);
      // The parent's own tags were not recorded, so they are left alone.
      expect(sqlCalls("FROM transaction_tags")).toHaveLength(0);
      // I3: both writes are scoped through the line's parent transaction.
      const deletes = sqlCalls("DELETE FROM transaction_split_tags");
      expect(deletes).toHaveLength(2);
      expect(deletes[0][0]).toContain("t.user_id = $2");
      expect(deletes[0][1]).toEqual(["split-1", userId]);
      expect(deletes[1][1]).toEqual(["split-2", userId]);
      const inserts = sqlCalls("INSERT INTO transaction_split_tags");
      expect(inserts).toHaveLength(1);
      expect(inserts[0][0]).toContain("t.user_id = $2");
      expect(inserts[0][0]).toContain("tg.user_id = $2");
      expect(inserts[0][1]).toEqual(["split-1", userId, ["tag-old"]]);
    });

    it("should refuse to undo a split line's tags once one of them is deleted, before any write (issue #3031)", async () => {
      const bulkAction = {
        ...mockAction,
        entityType: "bulk_transaction",
        action: "bulk_update",
        entityId: null,
        beforeData: {
          transactions: [
            {
              id: "tx-2",
              accountId: "acc-1",
              splits: [{ id: "split-1", tagIds: ["tag-kept", "tag-gone"] }],
            },
          ],
        },
      };
      mockRepository.findOne.mockResolvedValue(bulkAction);
      mockQueryRunner.manager.find.mockResolvedValue([{ id: "tag-kept" }]);
      mockQueryRunner.query.mockResolvedValue([]);

      await expect(service.undo(userId)).rejects.toBeInstanceOf(
        ConflictException,
      );

      const splitTagWrites = mockQueryRunner.query.mock.calls.filter(
        (call: any[]) =>
          typeof call[0] === "string" &&
          call[0].includes("transaction_split_tags"),
      );
      expect(splitTagWrites).toHaveLength(0);
      expect(mockQueryRunner.manager.update).not.toHaveBeenCalled();
    });

    it("should redo a bulk update by applying the after side's split categories", async () => {
      // executeRedo swaps before/after, so redo replays afterData's splits.
      const bulkAction = {
        ...mockAction,
        entityType: "bulk_transaction",
        action: "bulk_update",
        entityId: null,
        isUndone: true,
        beforeData: {
          transactions: [
            {
              id: "tx-2",
              accountId: "acc-1",
              splits: [{ id: "split-1", categoryId: "cat-old" }],
            },
          ],
        },
        afterData: {
          transactions: [
            {
              id: "tx-2",
              accountId: "acc-1",
              splits: [{ id: "split-1", categoryId: "cat-new" }],
            },
          ],
        },
      };
      mockRepository.findOne.mockResolvedValue(bulkAction);
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });
      mockQueryRunner.query.mockResolvedValue([
        { opening_balance: "0", tx_sum: "0" },
      ]);

      const result = await service.redo(userId);

      expect(result.description).toContain("Redone");
      const splitCalls = mockQueryRunner.query.mock.calls.filter(
        (call: any[]) =>
          typeof call[0] === "string" &&
          call[0].includes("UPDATE transaction_splits"),
      );
      expect(splitCalls).toHaveLength(1);
      expect(splitCalls[0][1]).toEqual(["cat-new", "split-1", userId]);
    });

    it("should throw ConflictException for unsupported bulk action", async () => {
      const bulkAction = {
        ...mockAction,
        entityType: "bulk_transaction",
        action: "create",
        entityId: null,
      };
      mockRepository.findOne.mockResolvedValue(bulkAction);

      await expect(service.undo(userId)).rejects.toThrow(ConflictException);
    });

    it("should return early if beforeData has no transactions array", async () => {
      const bulkAction = {
        ...mockAction,
        entityType: "bulk_transaction",
        action: "bulk_delete",
        entityId: null,
        beforeData: null,
      };
      mockRepository.findOne.mockResolvedValue(bulkAction);
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });

      const result = await service.undo(userId);

      expect(result.description).toContain("Undone");
    });
  });

  /**
   * INV-CRYPTO-001 on the undo path: a replayed account or security is a write
   * like any other, so its currency kind is read now, inside the undo's
   * transaction, before anything is written (BTC is a coin here).
   */
  describe("undo and redo hold the currency kind rules", () => {
    const answerKinds = () =>
      mockQueryRunner.query.mockImplementation(
        async (sql: string, params?: unknown[]) =>
          currencyKindRows(sql, params) ?? [],
      );

    it("refuses to re-insert a deleted CHEQUING account in a coin, writing nothing", async () => {
      answerKinds();
      mockRepository.findOne.mockResolvedValue({
        ...mockAction,
        entityType: "account",
        action: "delete",
        entityId: "acc-1",
        beforeData: {
          id: "acc-1",
          name: "Chequing",
          accountType: "CHEQUING",
          currencyCode: "BTC",
        },
        afterData: null,
      });

      await expect(service.undo(userId)).rejects.toThrow(BadRequestException);

      const sqls = mockQueryRunner.query.mock.calls.map(([sql]) => String(sql));
      expect(sqls.some((sql) => isCurrencyKindRead(sql))).toBe(true);
      expect(sqls.some((sql) => sql.includes('INSERT INTO "accounts"'))).toBe(
        false,
      );
    });

    it("refuses to restore an account edit whose snapshot pairs CRYPTO with a fiat", async () => {
      answerKinds();
      mockRepository.findOne.mockResolvedValue({
        ...mockAction,
        entityType: "account",
        action: "update",
        entityId: "acc-1",
        beforeData: {
          id: "acc-1",
          name: "Wallet",
          accountType: "CRYPTO",
          currencyCode: "CAD",
        },
        afterData: { id: "acc-1", name: "Renamed" },
      });

      await expect(service.undo(userId)).rejects.toThrow(BadRequestException);
      expect(mockQueryRunner.manager.update).not.toHaveBeenCalledWith(
        expect.anything(),
        "acc-1",
        expect.anything(),
      );
    });

    it("re-inserts a deleted CRYPTO wallet in its coin", async () => {
      answerKinds();
      mockRepository.findOne.mockResolvedValue({
        ...mockAction,
        entityType: "account",
        action: "delete",
        entityId: "acc-1",
        beforeData: {
          id: "acc-1",
          name: "Wallet",
          accountType: "CRYPTO",
          currencyCode: "BTC",
        },
        afterData: null,
      });
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });

      await service.undo(userId);

      const sqls = mockQueryRunner.query.mock.calls.map(([sql]) => String(sql));
      expect(sqls.some((sql) => sql.includes('INSERT INTO "accounts"'))).toBe(
        true,
      );
    });

    it("refuses a redo that re-creates a CHEQUING account in a coin", async () => {
      answerKinds();
      mockRepository.findOne.mockResolvedValue({
        ...mockAction,
        entityType: "account",
        action: "create",
        entityId: "acc-1",
        isUndone: true,
        beforeData: null,
        afterData: {
          id: "acc-1",
          name: "Chequing",
          accountType: "CHEQUING",
          currencyCode: "BTC",
        },
      });

      await expect(service.redo(userId)).rejects.toThrow(BadRequestException);
    });

    it("reads no kind for the undo of a create, which deletes", async () => {
      answerKinds();
      mockRepository.findOne.mockResolvedValue({
        ...mockAction,
        entityType: "account",
        action: "create",
        entityId: "acc-1",
        afterData: {
          id: "acc-1",
          accountType: "CHEQUING",
          currencyCode: "BTC",
        },
      });
      mockQueryRunner.manager.delete.mockResolvedValue({ affected: 1 });
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });

      await service.undo(userId);

      expect(
        mockQueryRunner.query.mock.calls.some(([sql]) =>
          isCurrencyKindRead(sql),
        ),
      ).toBe(false);
    });

    it("refuses to re-insert a deleted security priced in a coin", async () => {
      answerKinds();
      mockRepository.findOne.mockResolvedValue({
        ...mockAction,
        entityType: "security",
        action: "delete",
        entityId: "sec-1",
        beforeData: {
          id: "sec-1",
          symbol: "XYZ",
          name: "XYZ Corp",
          currencyCode: "BTC",
        },
        afterData: null,
      });

      await expect(service.undo(userId)).rejects.toThrow(BadRequestException);
      const sqls = mockQueryRunner.query.mock.calls.map(([sql]) => String(sql));
      expect(sqls.some((sql) => sql.includes('INSERT INTO "securities"'))).toBe(
        false,
      );
    });
  });

  describe("undo simple entity (additional entity types)", () => {
    it("should undo account create", async () => {
      const action = {
        ...mockAction,
        entityType: "account",
        action: "create",
        entityId: "acc-1",
        afterData: { id: "acc-1", name: "Chequing" },
      };
      mockRepository.findOne.mockResolvedValue(action);
      mockQueryRunner.manager.delete.mockResolvedValue({ affected: 1 });
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });
      // The widget-config reference lookup: none.
      mockQueryRunner.manager.query.mockResolvedValue([]);

      const result = await service.undo(userId);

      expect(result.description).toContain("Undone");
      expect(mockQueryRunner.manager.delete).toHaveBeenCalled();
    });

    it("re-inserts a deleted account recorded before the mortgage-type contract with its type", async () => {
      // docs/specs/mortgage-types.md, task P3-B1: the snapshot carries the
      // legacy flags and a null type, which would read as ANNUITY.
      const action = {
        ...mockAction,
        entityType: "account",
        action: "delete",
        entityId: "acc-1",
        beforeData: {
          id: "acc-1",
          name: "Home",
          accountType: "MORTGAGE",
          mortgageType: null,
          isCanadianMortgage: true,
          isVariableRate: false,
        },
        afterData: null,
      };
      mockRepository.findOne.mockResolvedValue(action);
      mockQueryRunner.query.mockResolvedValue([]);
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });

      await service.undo(userId);

      const insert = mockQueryRunner.query.mock.calls.find(([sql]: [string]) =>
        sql.includes('INSERT INTO "accounts"'),
      );
      expect(insert[0]).toContain('"mortgage_type"');
      expect(insert[0]).not.toContain("is_canadian_mortgage");
      expect(insert[0]).not.toContain("is_variable_rate");
      expect(insert[1]).toContain("CANADIAN_FIXED");
    });

    it("restores the widget ids a deleted account was taken out of, and does not insert them as a column", async () => {
      const action = {
        ...mockAction,
        entityType: "account",
        action: "delete",
        entityId: "acc-1",
        beforeData: {
          id: "acc-1",
          name: "Home",
          widgetConfigRefs: [
            { widgetId: "w", key: "accountIds", index: 0, after: ["b"] },
          ],
        },
        afterData: null,
      };
      mockRepository.findOne.mockResolvedValue(action);
      mockQueryRunner.query.mockResolvedValue([]);
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });

      await service.undo(userId);

      const insert = mockQueryRunner.query.mock.calls.find(([sql]: [string]) =>
        sql.includes('INSERT INTO "accounts"'),
      );
      expect(insert[0]).not.toContain("widget_config_refs");
      const restore = mockQueryRunner.query.mock.calls.find(([sql]: [string]) =>
        sql.includes("jsonb_set"),
      );
      expect(restore[1]).toEqual([
        userId,
        "w",
        "accountIds",
        JSON.stringify(["b"]),
        JSON.stringify(["acc-1", "b"]),
      ]);
    });

    it("restores an account update recorded before the contract without a null type", async () => {
      const action = {
        ...mockAction,
        entityType: "account",
        action: "update",
        entityId: "acc-1",
        beforeData: {
          id: "acc-1",
          name: "Chequing",
          accountType: "CHEQUING",
          mortgageType: null,
          isCanadianMortgage: false,
          isVariableRate: false,
        },
        afterData: { id: "acc-1", name: "Renamed" },
      };
      mockRepository.findOne.mockResolvedValue(action);
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });

      await service.undo(userId);

      const [, , fields] = mockQueryRunner.manager.update.mock.calls.find(
        ([, id]: [unknown, string]) => id === "acc-1",
      );
      expect(fields).toMatchObject({
        name: "Chequing",
        mortgageType: "ANNUITY",
      });
      expect(fields).not.toHaveProperty("isCanadianMortgage");
    });

    it("re-inserts a deleted category recorded before 1.22.0 with the type its flag named", async () => {
      // #2478: the snapshot carries only the dropped `isIncome` flag, which
      // the column default would otherwise read as an Expense category.
      const action = {
        ...mockAction,
        entityType: "category",
        action: "delete",
        entityId: "cat-1",
        beforeData: {
          id: "cat-1",
          name: "Salary",
          parentId: null,
          isIncome: true,
          isSystem: false,
        },
        afterData: null,
      };
      mockRepository.findOne.mockResolvedValue(action);
      mockQueryRunner.query.mockResolvedValue([]);

      await service.undo(userId);

      const insert = mockQueryRunner.query.mock.calls.find(([sql]: [string]) =>
        sql.includes('INSERT INTO "categories"'),
      );
      expect(insert[0]).toContain('"category_type"');
      expect(insert[0]).not.toContain("is_income");
      expect(insert[1]).toContain("income");
    });

    it("restores a category update recorded by 1.22.0 with its type, never the dropped flag", async () => {
      const action = {
        ...mockAction,
        entityType: "category",
        action: "update",
        entityId: "cat-1",
        beforeData: {
          name: "Savings",
          isIncome: false,
          categoryType: "transfer",
          parentId: null,
        },
        afterData: { name: "Savings plan" },
      };
      mockRepository.findOne.mockResolvedValue(action);
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });

      await service.undo(userId);

      const [, , fields] = mockQueryRunner.manager.update.mock.calls.find(
        ([, id]: [unknown, string]) => id === "cat-1",
      );
      expect(fields).toMatchObject({
        name: "Savings",
        categoryType: "transfer",
      });
      expect(fields).not.toHaveProperty("isIncome");
    });

    it("clears, in the undo's transaction, a budget mark the restored type does not take (CT-1)", async () => {
      const action = {
        ...mockAction,
        entityType: "category",
        action: "update",
        entityId: "cat-1",
        beforeData: { name: "Bonus", parentId: "salary" },
        afterData: { name: "Bonus", parentId: "groceries" },
      };
      mockRepository.findOne.mockResolvedValue(action);
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });
      mockQueryRunner.query.mockImplementation((sql: string) =>
        Promise.resolve(
          String(sql).includes("FOR UPDATE OF c")
            ? [
                {
                  id: "cat-1",
                  name: "Bonus",
                  category_type: "income",
                  budget_mark: "NEED",
                },
              ]
            : [],
        ),
      );

      await service.undo(userId);

      const clear = mockQueryRunner.query.mock.calls.find(([sql]: [string]) =>
        String(sql).startsWith("UPDATE categories SET budget_mark = NULL"),
      );
      expect(clear?.[1]).toEqual(["cat-1", userId, "NEED"]);
    });

    // A snapshot recorded before #3016 holds each category's one tax form
    // link as taxFormId, taxFormLineId and taxFormCopy: replayed as a list
    // of that link.
    describe("an edit that applied its tax fields to the subcategories", () => {
      const FORM_A = "form-a";
      const LINE_A = "line-a";
      const FORM_GONE = "form-gone";
      const tax = (over: Record<string, unknown> = {}) => ({
        taxInclude: false,
        taxTreatment: null,
        taxPercentage: null,
        taxFormId: null,
        taxFormLineId: null,
        taxFormCopy: null,
        ...over,
      });
      const parentNew = tax({
        taxInclude: true,
        taxTreatment: "DEDUCTIBLE",
        taxPercentage: 50,
        taxFormId: FORM_A,
        taxFormLineId: LINE_A,
        taxFormCopy: "2",
      });
      const action = (isUndone: boolean) => ({
        ...mockAction,
        entityType: "category",
        action: "update",
        entityId: "parent",
        isUndone,
        beforeData: {
          name: "Home",
          ...tax(),
          descendantTax: [
            {
              id: "kid-1",
              ...tax({
                taxInclude: true,
                taxTreatment: "INFORMATIONAL",
                taxFormId: FORM_A,
                taxFormLineId: LINE_A,
                taxFormCopy: "1",
              }),
            },
            {
              id: "kid-2",
              ...tax({
                taxInclude: true,
                taxTreatment: "CREDIT",
                taxPercentage: 15,
                taxFormId: FORM_GONE,
                taxFormLineId: "line-gone",
              }),
            },
          ],
        },
        afterData: {
          name: "Home",
          ...parentNew,
          descendantTax: [
            { id: "kid-1", ...parentNew },
            { id: "kid-2", ...parentNew },
          ],
        },
      });
      // The batched write's columns, read back as one tuple per descendant:
      // [id, user, include, treatment, percentage].
      const descendantWrites = () =>
        mockQueryRunner.query.mock.calls
          .filter(([sql]: [string]) =>
            String(sql).includes("SET tax_include = v.tax_include"),
          )
          .flatMap(([, params]: [string, unknown[]]) => {
            const [user, ids, ...columns] = params as [
              string,
              string[],
              ...unknown[][],
            ];
            return ids.map((id, i) => [
              id,
              user,
              ...columns.map((column) => column[i]),
            ]);
          });
      // The links written back, one tuple per link: [category, form, line, copy].
      const linkWrites = () =>
        mockQueryRunner.query.mock.calls
          .filter(([sql]: [string]) =>
            String(sql).startsWith("INSERT INTO category_tax_lines"),
          )
          .flatMap(([, params]: [string, unknown[]]) => {
            const [, ids, forms, lines, copies] = params as [
              string,
              string[],
              string[],
              (string | null)[],
              (string | null)[],
            ];
            return ids.map((id, i) => [id, forms[i], lines[i], copies[i]]);
          });
      let typeOf: (id: string) => string | null = () => "expense";

      beforeEach(() => {
        typeOf = () => "expense";
        mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });
        mockQueryRunner.query.mockImplementation(
          (sql: string, params: unknown[] = []) => {
            const q = String(sql);
            if (q.startsWith("SELECT id FROM categories")) {
              return Promise.resolve(
                (params[1] as string[]).flatMap((id) =>
                  id === "parent" || typeOf(id) ? [{ id }] : [],
                ),
              );
            }
            if (q.startsWith("SELECT id, category_type FROM categories")) {
              return Promise.resolve(
                (params[1] as string[]).flatMap((id) => {
                  const type = typeOf(id);
                  return type ? [{ id, category_type: type }] : [];
                }),
              );
            }
            // The batched reads bind the user first and an id list second;
            // the category's own snapshot check binds the id first.
            if (q.includes("FROM tax_forms")) {
              const ids = Array.isArray(params[1]) ? params[1] : [params[0]];
              return Promise.resolve(
                ids.includes(FORM_A) ? [{ id: FORM_A }] : [],
              );
            }
            if (q.includes("FROM tax_form_lines")) {
              const ids = Array.isArray(params[1]) ? params[1] : [params[0]];
              return Promise.resolve(
                ids.includes(LINE_A)
                  ? [{ id: LINE_A, tax_form_id: FORM_A }]
                  : [],
              );
            }
            return Promise.resolve([]);
          },
        );
      });

      it("restores every descendant in a fixed number of statements", async () => {
        mockRepository.findOne.mockResolvedValue(action(false));
        const before = mockQueryRunner.query.mock.calls.length;

        await service.undo(userId);

        const descendantSql = mockQueryRunner.query.mock.calls
          .slice(before)
          .map(([sql]: [string]) => String(sql))
          .filter(
            (sql: string) =>
              sql.includes("= ANY($2::uuid[])") ||
              sql.includes("SET tax_include = v.tax_include"),
          );
        // The parent's own lines: a lock and a delete (it had none). The
        // descendants: one lock, one read each of the forms and lines, one
        // write of the columns, and one replace of the lines (a lock and a
        // delete counted here, and one insert of every link): eight, not
        // several per descendant.
        expect(descendantSql).toHaveLength(8);
        expect(linkWrites()).toHaveLength(1);
        expect(descendantSql[2]).toContain("ORDER BY id");
        expect(descendantSql[2]).toContain("FOR UPDATE");
      });

      it("undo restores each descendant's own fields, dropping a form deleted since", async () => {
        mockRepository.findOne.mockResolvedValue(action(false));

        await service.undo(userId);

        const [, , fields] = mockQueryRunner.manager.update.mock.calls.find(
          ([, id]: [unknown, string]) => id === "parent",
        );
        expect(fields).not.toHaveProperty("descendantTax");
        expect(fields).toMatchObject({ taxInclude: false });
        expect(fields).not.toHaveProperty("taxFormId");
        expect(descendantWrites()).toEqual([
          ["kid-1", userId, true, "INFORMATIONAL", null],
          ["kid-2", userId, true, "CREDIT", 15],
        ]);
        // kid-2's form is gone, so it is written back with no line.
        expect(linkWrites()).toEqual([["kid-1", FORM_A, LINE_A, "1"]]);
      });

      it("redo writes the category's new fields to the same descendants again", async () => {
        mockRepository.findOne.mockResolvedValue(action(true));

        await service.redo(userId);

        const [, , fields] = mockQueryRunner.manager.update.mock.calls.find(
          ([, id]: [unknown, string]) => id === "parent",
        );
        expect(fields).not.toHaveProperty("descendantTax");
        expect(fields).toMatchObject({ taxInclude: true });
        expect(fields).not.toHaveProperty("taxFormId");
        const write = (id: string) => [id, userId, true, "DEDUCTIBLE", 50];
        expect(descendantWrites()).toEqual([write("kid-1"), write("kid-2")]);
        expect(linkWrites()).toEqual([
          ["parent", FORM_A, LINE_A, "2"],
          ["kid-1", FORM_A, LINE_A, "2"],
          ["kid-2", FORM_A, LINE_A, "2"],
        ]);
      });

      it("writes back a snapshot's list of lines, dropping one whose form is gone (#3016)", async () => {
        mockRepository.findOne.mockResolvedValue({
          ...mockAction,
          entityType: "category",
          action: "update",
          entityId: "parent",
          isUndone: false,
          beforeData: {
            name: "Home",
            taxInclude: true,
            taxLines: [
              { taxFormId: FORM_A, taxFormLineId: LINE_A, taxFormCopy: null },
              { taxFormId: FORM_GONE, taxFormLineId: null, taxFormCopy: null },
              { taxFormId: FORM_A, taxFormLineId: null, taxFormCopy: "2" },
            ],
          },
          afterData: { name: "Home", taxInclude: true, taxLines: [] },
        });

        await service.undo(userId);

        const [, , fields] = mockQueryRunner.manager.update.mock.calls.find(
          ([, id]: [unknown, string]) => id === "parent",
        );
        expect(fields).not.toHaveProperty("taxLines");
        expect(linkWrites()).toEqual([
          ["parent", FORM_A, LINE_A, null],
          ["parent", FORM_A, null, "2"],
        ]);
      });

      it("skips a descendant deleted since, and clears a treatment its type no longer takes", async () => {
        mockRepository.findOne.mockResolvedValue(action(false));
        typeOf = (id) => (id === "kid-1" ? null : "income");

        await service.undo(userId);

        expect(descendantWrites()).toEqual([
          ["kid-2", userId, true, null, null],
        ]);
        expect(linkWrites()).toEqual([]);
      });
    });

    describe("a move that cleared its descendants' marks and treatments (CT-1)", () => {
      const action = (isUndone: boolean) => ({
        ...mockAction,
        entityType: "category",
        action: "update",
        entityId: "health",
        isUndone,
        beforeData: {
          name: "Health",
          parentId: null,
          categoryType: "expense",
          clearedDescendants: [
            {
              id: "dental",
              field: "taxTreatment",
              previous: "DEDUCTIBLE",
              previousPercentage: 50,
            },
            { id: "vision", field: "budgetMark", previous: "NEED" },
            { id: "gone", field: "budgetMark", previous: "WANT" },
            { id: "retyped", field: "budgetMark", previous: "SAVING" },
          ],
        },
        afterData: {
          name: "Health",
          parentId: "salary",
          categoryType: "income",
        },
      });
      const restoreWrites = () =>
        mockQueryRunner.query.mock.calls
          .filter(([sql]: [string]) =>
            String(sql).includes("SET budget_mark = CASE"),
          )
          .flatMap(([, params]: [string, unknown[]]) => {
            const [user, ids, ...columns] = params as [
              string,
              string[],
              ...unknown[][],
            ];
            return ids.map((id, i) => [
              id,
              user,
              ...columns.map((column) => column[i]),
            ]);
          });

      beforeEach(() => {
        mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });
        mockQueryRunner.query.mockImplementation(
          (sql: string, params: unknown[] = []) => {
            if (String(sql).startsWith("SELECT id, category_type FROM")) {
              return Promise.resolve(
                (params[1] as string[]).flatMap((id) =>
                  id === "gone"
                    ? []
                    : [
                        {
                          id,
                          category_type:
                            id === "retyped" ? "income" : "expense",
                        },
                      ],
                ),
              );
            }
            return Promise.resolve([]);
          },
        );
      });

      it("undo writes a descendant's cleared line treatment back to the same line, where nothing set one since (#3047)", async () => {
        mockRepository.findOne.mockResolvedValue({
          ...action(false),
          beforeData: {
            ...action(false).beforeData,
            clearedDescendants: [
              {
                id: "dental",
                field: "taxLineTreatment",
                previous: "CREDIT",
                previousPercentage: 15,
                taxLine: {
                  taxFormId: "form-1",
                  taxFormLineId: null,
                  taxFormCopy: "2",
                },
              },
              {
                id: "retyped",
                field: "taxLineTreatment",
                previous: "DEDUCTIBLE",
                previousPercentage: null,
                taxLine: {
                  taxFormId: "form-1",
                  taxFormLineId: null,
                  taxFormCopy: null,
                },
              },
            ],
          },
        });

        await service.undo(userId);

        const lineWrites = mockQueryRunner.query.mock.calls.filter(
          ([sql]: [string]) =>
            String(sql).includes("UPDATE category_tax_lines l") &&
            String(sql).includes("l.tax_treatment IS NULL"),
        );
        expect(lineWrites).toHaveLength(1);
        // Retyped to income, the deductible line does not go back (CT-1).
        expect(lineWrites[0][1]).toEqual([
          userId,
          ["dental"],
          ["form-1"],
          [null],
          ["2"],
          ["CREDIT"],
          [15],
        ]);
        expect(restoreWrites()).toEqual([]);
      });

      it("undo writes each cleared value back where the restored type takes it, with its percentage", async () => {
        mockRepository.findOne.mockResolvedValue(action(false));

        await service.undo(userId);

        const [, , fields] = mockQueryRunner.manager.update.mock.calls.find(
          ([, id]: [unknown, string]) => id === "health",
        );
        expect(fields).not.toHaveProperty("clearedDescendants");
        // [id, user, setMark, mark, setTreatment, treatment, percentage]
        expect(restoreWrites()).toEqual([
          ["dental", userId, false, null, true, "DEDUCTIBLE", 50],
          ["vision", userId, true, "NEED", false, null, null],
        ]);
      });

      it("redo writes nothing back; the move's clear runs again", async () => {
        mockRepository.findOne.mockResolvedValue(action(true));

        await service.redo(userId);

        expect(restoreWrites()).toEqual([]);
        const clears = mockQueryRunner.query.mock.calls.filter(
          ([sql]: [string]) => String(sql).includes("FOR UPDATE OF c"),
        );
        expect(clears.length).toBeGreaterThanOrEqual(2);
      });
    });

    it("undoes an account edit without writing derived or lifecycle columns back (A26-H06)", async () => {
      const action = {
        ...mockAction,
        entityType: "account",
        action: "update",
        entityId: "acc-1",
        beforeData: {
          id: "acc-1",
          name: "Chequing",
          openingBalance: 5000,
          currentBalance: 5000,
          isClosed: false,
          closedDate: null,
          linkedAccountId: null,
        },
        afterData: {
          id: "acc-1",
          name: "Renamed",
          openingBalance: 5000,
          currentBalance: 5000,
          isClosed: false,
          closedDate: null,
          linkedAccountId: null,
        },
      };
      mockRepository.findOne.mockResolvedValue(action);
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });

      await service.undo(userId);

      const accountUpdate = mockQueryRunner.manager.update.mock.calls.find(
        (call: unknown[]) => call[1] === "acc-1",
      );
      expect(accountUpdate[2]).toEqual({
        name: "Chequing",
        openingBalance: 5000,
      });
      // The opening balance did not change, so nothing is recomputed.
      expect(mockQueryRunner.query).not.toHaveBeenCalledWith(
        expect.stringContaining("SET current_balance"),
        expect.anything(),
      );
    });

    it.each([
      [
        "a method change",
        { mortgageType: "ANNUITY" },
        { mortgageType: "LINEAR" },
      ],
      [
        "an interest-category change",
        { interestCategoryId: "cat-a" },
        { interestCategoryId: "cat-b" },
      ],
    ])(
      "refuses undo of %s on a loan with a schedule, writing nothing (A26-H06)",
      async (_label, beforeLoan, afterLoan) => {
        const action = {
          ...mockAction,
          entityType: "account",
          action: "update",
          entityId: "loan-1",
          beforeData: {
            id: "loan-1",
            scheduledTransactionId: "st-1",
            ...beforeLoan,
          },
          afterData: {
            id: "loan-1",
            scheduledTransactionId: "st-1",
            ...afterLoan,
          },
        };
        mockRepository.findOne.mockResolvedValue(action);

        await expect(service.undo(userId)).rejects.toBeInstanceOf(
          ConflictException,
        );
        expect(mockQueryRunner.manager.update).not.toHaveBeenCalled();
      },
    );

    it("should undo scheduled_transaction delete", async () => {
      const action = {
        ...mockAction,
        entityType: "scheduled_transaction",
        action: "delete",
        entityId: "st-1",
        beforeData: {
          id: "st-1",
          name: "Rent",
          userId,
          accountId: "acc-1",
          amount: -1500,
          frequency: "MONTHLY",
        },
        afterData: null,
      };
      mockRepository.findOne.mockResolvedValue(action);
      mockQueryRunner.query.mockResolvedValue([]);
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });

      const result = await service.undo(userId);

      expect(result.description).toContain("Undone");
      expect(mockQueryRunner.query).toHaveBeenCalledWith(
        expect.stringContaining('INSERT INTO "scheduled_transactions"'),
        expect.any(Array),
      );
    });

    describe("a Custom schedule (docs/specs/custom-recurrence.md section 5)", () => {
      const rule = {
        unit: "WEEK",
        interval: 1,
        weekdays: [5, 1],
        weekStartsOn: 1,
      };
      const canonical = {
        unit: "WEEK",
        interval: 1,
        weekdays: [1, 5],
        weekStartsOn: 1,
      };
      const schedule = (frequency: string, extra: object = {}) => ({
        id: "st-1",
        name: "Gym",
        userId,
        accountId: "acc-1",
        amount: -20,
        frequency,
        nextDueDate: "2026-11-13",
        ...extra,
      });

      function insertedRow(): Record<string, unknown> {
        const call = mockQueryRunner.query.mock.calls.find((c: unknown[]) =>
          String(c[0]).includes('INSERT INTO "scheduled_transactions"'),
        );
        expect(call).toBeDefined();
        const columns = [...String(call![0]).matchAll(/"([a-z_]+)"/g)]
          .map((m) => m[1])
          .filter((c) => c !== "scheduled_transactions");
        return Object.fromEntries(
          columns.map((c, i) => [c, (call![1] as unknown[])[i]]),
        );
      }

      it("reinserts a deleted Custom schedule with its rule", async () => {
        mockRepository.findOne.mockResolvedValue({
          ...mockAction,
          entityType: "scheduled_transaction",
          action: "delete",
          entityId: "st-1",
          beforeData: schedule("CUSTOM", { customRecurrence: rule }),
          afterData: null,
        });
        mockQueryRunner.query.mockResolvedValue([]);

        await service.undo(userId);

        const row = insertedRow();
        expect(row.frequency).toBe("CUSTOM");
        expect(row.custom_recurrence).toEqual(canonical);
      });

      it("redoes the create of a Custom schedule with its rule", async () => {
        mockRepository.findOne.mockResolvedValue({
          ...mockAction,
          entityType: "scheduled_transaction",
          action: "create",
          entityId: "st-1",
          isUndone: true,
          beforeData: null,
          afterData: schedule("CUSTOM", { customRecurrence: rule }),
        });
        mockQueryRunner.query.mockResolvedValue([]);

        await service.redo(userId);

        expect(insertedRow().custom_recurrence).toEqual(canonical);
      });

      it("puts the rule back with CUSTOM when an edit away from it is undone", async () => {
        mockRepository.findOne.mockResolvedValue({
          ...mockAction,
          entityType: "scheduled_transaction",
          action: "update",
          entityId: "st-1",
          beforeData: schedule("CUSTOM", { customRecurrence: rule }),
          afterData: schedule("MONTHLY", { customRecurrence: null }),
        });
        mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });

        await service.undo(userId);

        expect(mockQueryRunner.manager.update).toHaveBeenCalledWith(
          expect.anything(),
          "st-1",
          expect.objectContaining({
            frequency: "CUSTOM",
            customRecurrence: canonical,
          }),
        );
      });

      it("clears the rule when an edit to CUSTOM is undone, even from a snapshot without the key", async () => {
        // A snapshot recorded before the column existed has no key at all.
        mockRepository.findOne.mockResolvedValue({
          ...mockAction,
          entityType: "scheduled_transaction",
          action: "update",
          entityId: "st-1",
          beforeData: schedule("MONTHLY"),
          afterData: schedule("CUSTOM", { customRecurrence: rule }),
        });
        mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });

        await service.undo(userId);

        expect(mockQueryRunner.manager.update).toHaveBeenCalledWith(
          expect.anything(),
          "st-1",
          expect.objectContaining({
            frequency: "MONTHLY",
            customRecurrence: null,
          }),
        );
      });

      it("refuses, writing nothing, a Custom snapshot without a walkable rule", async () => {
        mockRepository.findOne.mockResolvedValue({
          ...mockAction,
          entityType: "scheduled_transaction",
          action: "delete",
          entityId: "st-1",
          beforeData: schedule("CUSTOM"),
          afterData: null,
        });
        mockQueryRunner.query.mockResolvedValue([]);

        await expect(service.undo(userId)).rejects.toBeInstanceOf(
          ConflictException,
        );
        expect(mockQueryRunner.query).not.toHaveBeenCalledWith(
          expect.stringContaining('INSERT INTO "scheduled_transactions"'),
          expect.anything(),
        );
        expect(mockQueryRunner.manager.update).not.toHaveBeenCalled();
      });
    });

    it("should undo security update", async () => {
      const action = {
        ...mockAction,
        entityType: "security",
        action: "update",
        entityId: "sec-1",
        beforeData: {
          id: "sec-1",
          symbol: "AAPL",
          name: "Apple Inc.",
          userId,
        },
        afterData: {
          id: "sec-1",
          symbol: "AAPL",
          name: "Apple Inc. Updated",
        },
      };
      mockRepository.findOne.mockResolvedValue(action);
      const unchanged = {
        symbol: "AAPL",
        securityType: "STOCK",
        currencyCode: "USD",
        quoteProvider: null,
      };
      mockQueryRunner.manager.query.mockResolvedValue([unchanged]);
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });

      const result = await service.undo(userId);

      expect(result.description).toContain("Undone");
      expect(mockQueryRunner.manager.update).toHaveBeenCalledWith(
        expect.any(Function),
        "sec-1",
        expect.objectContaining({ symbol: "AAPL", name: "Apple Inc." }),
      );
      expect(securityPrices.repriceAfterEdit).not.toHaveBeenCalled();
    });

    describe("a security edit that touches the bond link (R4)", () => {
      const INSTRUMENT = "11111111-1111-5111-8111-111111111111";
      const edit = (before: Record<string, unknown>, after = {}) => ({
        ...mockAction,
        entityType: "security",
        action: "update",
        entityId: "sec-1",
        beforeData: { id: "sec-1", userId, symbol: "EDO1036", ...before },
        afterData: { id: "sec-1", symbol: "EDO1036", ...after },
      });
      /** The security row as it is now (locked) and the instrument's currency. */
      const answer = (
        current: Record<string, unknown>,
        instrumentCurrency: string | null = "PLN",
      ) =>
        mockQueryRunner.query.mockImplementation(async (sql: string) => {
          if (/FROM securities/.test(sql)) return [current];
          if (/FROM bond_programs/.test(sql))
            return instrumentCurrency === null
              ? []
              : [{ currency_code: instrumentCurrency }];
          return [];
        });

      it("clears the series the rows name when the restored link differs (INV-BOND-007)", async () => {
        answer({
          bond_program_id: INSTRUMENT,
          security_type: "BOND",
          currency_code: "PLN",
        });
        mockRepository.findOne.mockResolvedValue(
          edit({ bondProgramId: null, securityType: "BOND" }),
        );
        mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });
        await service.undo(userId);
        const clear = mockQueryRunner.query.mock.calls.find(
          (c: any[]) =>
            typeof c[0] === "string" &&
            c[0].includes("UPDATE investment_transactions"),
        );
        expect(clear).toBeDefined();
        expect(clear![1]).toEqual(["sec-1", userId, null]);
      });

      it("clears nothing when the restored link is the one the security has", async () => {
        answer({
          bond_program_id: INSTRUMENT,
          security_type: "BOND",
          currency_code: "PLN",
        });
        mockRepository.findOne.mockResolvedValue(
          edit({ bondProgramId: INSTRUMENT, securityType: "BOND" }),
        );
        mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });
        await service.undo(userId);
        expect(
          mockQueryRunner.query.mock.calls.some(
            (c: any[]) =>
              typeof c[0] === "string" &&
              c[0].includes("UPDATE investment_transactions"),
          ),
        ).toBe(false);
      });

      it("restores the link with the currency, deletes the engine's prices of the old link, and prices nothing for an unlink", async () => {
        answer({
          bond_program_id: INSTRUMENT,
          security_type: "BOND",
          currency_code: "PLN",
        });
        mockRepository.findOne.mockResolvedValue(
          edit({
            bondProgramId: null,
            currencyCode: "USD",
            securityType: "BOND",
          }),
        );
        mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });

        await service.undo(userId);

        expect(bondPrices.clearEnginePrices).toHaveBeenCalledWith(
          mockQueryRunner.manager,
          userId,
          "sec-1",
        );
        expect(mockQueryRunner.manager.update).toHaveBeenCalledWith(
          expect.any(Function),
          "sec-1",
          expect.objectContaining({
            bondProgramId: null,
            currencyCode: "USD",
          }),
        );
        expect(bondPrices.publishClearedPrices).toHaveBeenCalledWith(userId, [
          "acct-1",
        ]);
        expect(bondPrices.recomputeLinkedSecurities).not.toHaveBeenCalled();
      });

      it("re-links through the same validation and recomputes after the commit", async () => {
        answer({
          bond_program_id: null,
          security_type: "BOND",
          currency_code: "PLN",
        });
        mockRepository.findOne.mockResolvedValue(
          edit({
            bondProgramId: INSTRUMENT,
            currencyCode: "PLN",
            securityType: "BOND",
          }),
        );
        mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });

        await service.undo(userId);

        expect(bondPrices.recomputeLinkedSecurities).toHaveBeenCalledWith(
          userId,
          ["sec-1"],
        );
      });

      it.each([
        ["the instrument is in another currency", "EUR", "BOND", INSTRUMENT],
        ["the instrument no longer exists", null, "BOND", INSTRUMENT],
        ["the security is no longer a BOND", "PLN", "ETF", INSTRUMENT],
      ])(
        "refuses with UNDO_LINK_INVALID and writes nothing when %s",
        async (_why, instrumentCurrency, securityType, link) => {
          answer(
            {
              bond_program_id: null,
              security_type: "BOND",
              currency_code: "PLN",
            },
            instrumentCurrency,
          );
          mockRepository.findOne.mockResolvedValue(
            edit({
              bondProgramId: link,
              currencyCode: "PLN",
              securityType,
            }),
          );

          await expect(service.undo(userId)).rejects.toThrow(ConflictException);

          expect(mockQueryRunner.manager.update).not.toHaveBeenCalled();
          expect(bondPrices.clearEnginePrices).not.toHaveBeenCalled();
          expect(bondPrices.recomputeLinkedSecurities).not.toHaveBeenCalled();
        },
      );

      it("refuses restoring only the currency while the link stays to an instrument in another currency", async () => {
        answer({
          bond_program_id: INSTRUMENT,
          security_type: "BOND",
          currency_code: "PLN",
        });
        mockRepository.findOne.mockResolvedValue(
          edit({ currencyCode: "USD", bondProgramId: INSTRUMENT }),
        );

        await expect(service.undo(userId)).rejects.toThrow(ConflictException);
        expect(mockQueryRunner.manager.update).not.toHaveBeenCalled();
      });

      it("does not clear or recompute when the link is the same in another spelling", async () => {
        answer({
          bond_program_id: INSTRUMENT,
          security_type: "BOND",
          currency_code: "PLN",
        });
        mockRepository.findOne.mockResolvedValue(
          edit({
            bondProgramId: INSTRUMENT.toUpperCase(),
            currencyCode: "PLN",
            securityType: "BOND",
          }),
        );
        mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });

        await service.undo(userId);

        expect(bondPrices.clearEnginePrices).not.toHaveBeenCalled();
        expect(bondPrices.recomputeLinkedSecurities).not.toHaveBeenCalled();
      });

      it("redo applies the edit's own snapshot through the same guard", async () => {
        answer({
          bond_program_id: null,
          security_type: "BOND",
          currency_code: "USD",
        });
        mockRepository.findOne.mockResolvedValue({
          ...edit(
            { bondProgramId: null, currencyCode: "USD" },
            {
              bondProgramId: INSTRUMENT,
              currencyCode: "PLN",
              securityType: "BOND",
            },
          ),
          isUndone: true,
        });
        mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });

        await service.redo(userId);

        expect(bondPrices.recomputeLinkedSecurities).toHaveBeenCalledWith(
          userId,
          ["sec-1"],
        );
      });
    });

    it.each([
      ["undo", false],
      ["redo", true],
    ])(
      "%s of an investment transaction recomputes the engine prices of its securities after the commit",
      async (which, isUndone) => {
        mockRepository.findOne.mockResolvedValue({
          ...mockAction,
          entityType: "investment_transaction",
          action: "update",
          entityId: "itx-1",
          isUndone,
          beforeData: {
            id: "itx-1",
            securityId: "sec-1",
            linkedTransferLeg: { securityId: "sec-2" },
          },
          afterData: { id: "itx-1", securityId: "sec-1" },
        });
        jest
          .spyOn(service as any, "undoInvestmentTransaction")
          .mockResolvedValue(undefined);

        await (which === "undo" ? service.undo(userId) : service.redo(userId));

        expect(bondPrices.recomputeLinkedSecurities).toHaveBeenCalledWith(
          userId,
          ["sec-1", "sec-2"],
        );
      },
    );

    it("should undo budget delete", async () => {
      const action = {
        ...mockAction,
        entityType: "budget",
        action: "delete",
        entityId: "bud-1",
        beforeData: {
          id: "bud-1",
          name: "Monthly Budget",
          userId,
          budgetType: "MONTHLY",
        },
        afterData: null,
      };
      mockRepository.findOne.mockResolvedValue(action);
      mockQueryRunner.query.mockResolvedValue([]);
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });

      const result = await service.undo(userId);

      expect(result.description).toContain("Undone");
      expect(mockQueryRunner.query).toHaveBeenCalledWith(
        expect.stringContaining('INSERT INTO "budgets"'),
        expect.any(Array),
      );
    });

    it("should throw ConflictException for unsupported action in undoSimpleEntity", async () => {
      const action = {
        ...mockAction,
        entityType: "tag",
        action: "bulk_delete",
        entityId: "tag-1",
      };
      mockRepository.findOne.mockResolvedValue(action);

      await expect(service.undo(userId)).rejects.toThrow(ConflictException);
    });

    it("should filter out relation properties from update using ALLOWED_COLUMNS", async () => {
      const action = {
        ...mockAction,
        entityType: "tag",
        action: "update",
        entityId: "tag-1",
        beforeData: {
          id: "tag-1",
          name: "Old Name",
          userId,
          createdAt: "2024-01-01",
          updatedAt: "2024-01-01",
          // These should be filtered out (not in ALLOWED_COLUMNS for tags)
          transactions: [{ id: "tx-1" }],
          someRelation: { id: "rel-1" },
        },
      };
      mockRepository.findOne.mockResolvedValue(action);
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });

      const result = await service.undo(userId);

      expect(result.description).toContain("Undone");
      // The update should only include name (id, userId, createdAt, updatedAt are removed explicitly)
      expect(mockQueryRunner.manager.update).toHaveBeenCalledWith(
        expect.any(Function),
        "tag-1",
        expect.objectContaining({ name: "Old Name" }),
      );
      // The update should NOT include relation properties
      const updateCall = mockQueryRunner.manager.update.mock.calls.find(
        (call: any[]) => call[1] === "tag-1",
      );
      expect(updateCall[2]).not.toHaveProperty("transactions");
      expect(updateCall[2]).not.toHaveProperty("someRelation");
    });
  });

  describe("redo", () => {
    it("should redo a create action (which becomes delete)", async () => {
      const undoneCreateAction = {
        ...mockAction,
        action: "create",
        entityType: "tag",
        entityId: "tag-1",
        isUndone: true,
        beforeData: null,
        afterData: { id: "tag-1", name: "Test Tag", userId },
      };
      mockRepository.findOne.mockResolvedValue(undoneCreateAction);
      mockQueryRunner.query.mockResolvedValue([]);
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });

      const result = await service.redo(userId);

      expect(result.description).toContain("Redone");
      expect(mockDataSource.transaction).toHaveBeenCalled();
    });

    it("should rollback on redo error", async () => {
      const undoneAction = {
        ...mockAction,
        action: "create",
        entityType: "tag",
        entityId: "tag-1",
        isUndone: true,
        afterData: { id: "tag-1", name: "Test", userId },
      };
      mockRepository.findOne.mockResolvedValue(undoneAction);
      mockQueryRunner.query.mockRejectedValue(new Error("DB error"));

      await expect(service.redo(userId)).rejects.toThrow("DB error");
      expect(mockDataSource.transaction).toHaveBeenCalled();
      expect(mockDataSource.transaction).toHaveBeenCalled();
    });
  });

  describe("undo transaction create (edge cases)", () => {
    it("should return early if transaction not found", async () => {
      const txAction = {
        ...mockAction,
        entityType: "transaction",
        action: "create",
        entityId: "tx-1",
        afterData: { id: "tx-1" },
      };
      mockRepository.findOne.mockResolvedValue(txAction);
      mockQueryRunner.manager.findOne.mockResolvedValue(null);
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });

      const result = await service.undo(userId);

      expect(result.description).toContain("Undone");
      expect(mockQueryRunner.manager.remove).not.toHaveBeenCalled();
    });

    it("should leave the splits to the cascade when the transaction has splits", async () => {
      const txAction = {
        ...mockAction,
        entityType: "transaction",
        action: "create",
        entityId: "tx-1",
        afterData: { id: "tx-1", accountId: "acc-1" },
      };
      mockRepository.findOne.mockResolvedValue(txAction);

      const mockTransaction = {
        id: "tx-1",
        userId,
        accountId: "acc-1",
        amount: 100,
        splits: [
          { id: "s1", amount: 60 },
          { id: "s2", amount: 40 },
        ],
      };
      mockQueryRunner.manager.findOne.mockResolvedValue(mockTransaction);
      mockQueryRunner.manager.delete.mockResolvedValue({ affected: 2 });
      mockQueryRunner.manager.remove.mockResolvedValue(undefined);
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });
      mockLockedRows({ "tx-1": { account_id: "acc-1", amount: "100" } });

      const result = await service.undo(userId);

      expect(result.description).toContain("Undone");
      // The splits go with the parent (ON DELETE CASCADE), after the delete
      // audit has read them for its snapshot.
      expect(mockQueryRunner.manager.delete).not.toHaveBeenCalledWith(
        TransactionSplit,
        expect.anything(),
      );
      expect(mockQueryRunner.manager.remove).toHaveBeenCalled();
    });

    describe("a create that wrote legs in other accounts", () => {
      // A rule's convert_to_transfer (or split with a transfer part) writes a
      // counterpart leg in another account in the create's own transaction.
      // Undoing the create must remove it and reverse its balance.
      const createAction = (after: Record<string, unknown>) => ({
        ...mockAction,
        entityType: "transaction",
        action: "create",
        entityId: "tx-1",
        afterData: after,
      });

      it("removes the transfer counterpart and reverses its balance", async () => {
        mockRepository.findOne.mockResolvedValue(
          createAction({ id: "tx-1", accountId: "acc-1" }),
        );
        mockQueryRunner.manager.findOne.mockResolvedValue({
          id: "tx-1",
          userId,
          accountId: "acc-1",
          amount: -640.15,
          isTransfer: true,
          linkedTransactionId: "leg-1",
          splits: [],
        });
        mockQueryRunner.manager.delete.mockResolvedValue({ affected: 1 });
        mockQueryRunner.manager.remove.mockResolvedValue(undefined);
        mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });
        mockLockedRows({
          "tx-1": {
            account_id: "acc-1",
            amount: "-640.15",
            linked_transaction_id: "leg-1",
          },
          "leg-1": {
            account_id: "loan",
            amount: "640.15",
            linked_transaction_id: "tx-1",
          },
        });

        await service.undo(userId);

        expect(mockQueryRunner.manager.delete).toHaveBeenCalledWith(
          Transaction,
          { id: "leg-1", userId },
        );
        const balanceWrites = mockQueryRunner.query.mock.calls.filter(
          ([sql]: [string]) =>
            /SET current_balance = current_balance \+ \$1/.test(sql),
        );
        expect(balanceWrites).toEqual([
          [expect.any(String), [-640.15, "loan", userId]],
        ]);
        // Both accounts the undo moved get their net worth recomputed, after
        // the commit (INV-CACHE-001).
        expect(
          netWorth.triggerDebouncedRecalc.mock.calls.map(([id]) => id).sort(),
        ).toEqual(["acc-1", "loan"]);
        expect(netWorth.triggerDebouncedRecalc).toHaveBeenCalledWith(
          "loan",
          userId,
        );
      });

      it("removes the legs of transfer split lines, each reversed by its own amount", async () => {
        mockRepository.findOne.mockResolvedValue(
          createAction({ id: "tx-1", accountId: "acc-1" }),
        );
        mockQueryRunner.manager.findOne.mockResolvedValue({
          id: "tx-1",
          userId,
          accountId: "acc-1",
          amount: -1500.75,
          isSplit: true,
          splits: [
            { id: "s1", amount: -1200.5, linkedTransactionId: "leg-1" },
            { id: "s2", amount: -300.25, linkedTransactionId: null },
          ],
        });
        mockQueryRunner.manager.delete.mockResolvedValue({ affected: 1 });
        mockQueryRunner.manager.remove.mockResolvedValue(undefined);
        mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });
        mockLockedRows({
          "tx-1": { account_id: "acc-1", amount: "-1500.75" },
          "leg-1": {
            account_id: "loan",
            amount: "1200.50",
            linked_transaction_id: "tx-1",
          },
        });

        await service.undo(userId);

        expect(mockQueryRunner.manager.delete).toHaveBeenCalledWith(
          Transaction,
          { id: "leg-1", userId },
        );
        expect(
          mockQueryRunner.query.mock.calls.filter(([sql]: [string]) =>
            /SET current_balance = current_balance \+ \$1/.test(sql),
          ),
        ).toEqual([[expect.any(String), [-1200.5, "loan", userId]]]);
        expect(
          netWorth.triggerDebouncedRecalc.mock.calls.map(([id]) => id).sort(),
        ).toEqual(["acc-1", "loan"]);
      });

      it("refuses, before any write, when the counterpart is reconciled and the strict lock is on", async () => {
        mockRepository.findOne.mockResolvedValue(
          createAction({ id: "tx-1", accountId: "acc-1" }),
        );
        mockQueryRunner.manager.findOne.mockResolvedValue({
          id: "tx-1",
          userId,
          accountId: "acc-1",
          amount: -640.15,
          isTransfer: true,
          linkedTransactionId: "leg-1",
          splits: [],
        });
        mockQueryRunner.manager.delete.mockResolvedValue({ affected: 1 });
        mockQueryRunner.manager.remove.mockResolvedValue(undefined);
        mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });
        mockLockedRows({
          "tx-1": {
            account_id: "acc-1",
            amount: "-640.15",
            linked_transaction_id: "leg-1",
          },
          "leg-1": {
            account_id: "loan",
            amount: "640.15",
            status: "RECONCILED",
            linked_transaction_id: "tx-1",
          },
        });
        const routeRepository =
          mockQueryRunner.manager.getRepository.getMockImplementation();
        mockQueryRunner.manager.getRepository.mockImplementation(
          (entity: unknown) =>
            entity === UserPreference
              ? {
                  findOne: jest
                    .fn()
                    .mockResolvedValue({ lockReconciledTransactions: true }),
                }
              : routeRepository(entity),
        );

        await expect(service.undo(userId)).rejects.toBeInstanceOf(
          ConflictException,
        );

        expect(mockQueryRunner.manager.delete).not.toHaveBeenCalled();
        expect(mockQueryRunner.manager.remove).not.toHaveBeenCalled();
        expect(
          mockQueryRunner.query.mock.calls.filter(([sql]: [string]) =>
            /SET current_balance = current_balance \+ \$1/.test(sql),
          ),
        ).toEqual([]);
        expect(netWorth.triggerDebouncedRecalc).not.toHaveBeenCalled();
      });

      it("leaves a leg alone that is linked to another row, and a VOID leg moves nothing", async () => {
        mockRepository.findOne.mockResolvedValue(
          createAction({ id: "tx-1", accountId: "acc-1" }),
        );
        mockQueryRunner.manager.findOne.mockResolvedValue({
          id: "tx-1",
          userId,
          accountId: "acc-1",
          amount: -10,
          isSplit: true,
          splits: [
            { id: "s1", amount: -5, linkedTransactionId: "leg-1" },
            { id: "s2", amount: -5, linkedTransactionId: "leg-2" },
          ],
        });
        mockQueryRunner.manager.delete.mockResolvedValue({ affected: 1 });
        mockQueryRunner.manager.remove.mockResolvedValue(undefined);
        mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });
        mockLockedRows({
          "tx-1": { account_id: "acc-1", amount: "-10" },
          "leg-1": {
            account_id: "loan",
            amount: "5",
            linked_transaction_id: "someone-else",
          },
          "leg-2": {
            account_id: "loan",
            amount: "5",
            status: "VOID",
            linked_transaction_id: "tx-1",
          },
        });

        await service.undo(userId);

        const deletedLegs = mockQueryRunner.manager.delete.mock.calls
          .filter(([entity]: [unknown]) => entity === Transaction)
          .map(([, where]: [unknown, { id: string }]) => where.id);
        expect(deletedLegs).toEqual(["leg-2"]);
        expect(
          mockQueryRunner.query.mock.calls.filter(([sql]: [string]) =>
            /SET current_balance = current_balance \+ \$1/.test(sql),
          ),
        ).toEqual([]);
        // The leg linked elsewhere was not removed; the VOID leg was, so its
        // account is recomputed like the create's own (a no-op for net worth,
        // which never counts a VOID row).
        expect(
          netWorth.triggerDebouncedRecalc.mock.calls.map(([id]) => id).sort(),
        ).toEqual(["acc-1", "loan"]);
      });
    });

    describe("redo of a create that wrote legs in other accounts", () => {
      // Every statement before the refusal is the per-user history lock.
      const expectOnlyHistoryLock = () =>
        expect(
          mockQueryRunner.query.mock.calls.filter(
            ([sql]: [string]) => !/pg_advisory_xact_lock/.test(sql),
          ),
        ).toEqual([]);

      const undoneCreate = (after: Record<string, unknown>) => ({
        ...mockAction,
        entityType: "transaction",
        action: "create",
        entityId: "tx-1",
        isUndone: true,
        beforeData: null,
        afterData: after,
      });

      it("is refused for a transfer leg, before anything is written", async () => {
        mockRepository.findOne.mockResolvedValue(
          undoneCreate({
            id: "tx-1",
            accountId: "acc-1",
            isTransfer: true,
            linkedTransactionId: "leg-1",
          }),
        );
        await expect(service.redo(userId)).rejects.toMatchObject({
          response: expect.objectContaining({
            errorCode: "REDO_CREATE_WITH_LEGS",
          }),
        });
        expectOnlyHistoryLock();
        expect(mockQueryRunner.manager.update).not.toHaveBeenCalled();
      });

      it("is refused for a split with an investment line", async () => {
        mockRepository.findOne.mockResolvedValue(
          undoneCreate({
            id: "tx-1",
            accountId: "acc-1",
            splits: [{ id: "s1", kind: "investment", amount: -5 }],
          }),
        );
        await expect(service.redo(userId)).rejects.toMatchObject({
          response: expect.objectContaining({
            errorCode: "REDO_CREATE_WITH_LEGS",
          }),
        });
        expectOnlyHistoryLock();
      });

      it("is refused for a split with a linked leg", async () => {
        mockRepository.findOne.mockResolvedValue(
          undoneCreate({
            id: "tx-1",
            accountId: "acc-1",
            splits: [{ id: "s1", linkedTransactionId: "leg-1" }],
          }),
        );
        await expect(service.redo(userId)).rejects.toBeInstanceOf(
          ConflictException,
        );
      });
    });

    it("should return early if entityId is null", async () => {
      const txAction = {
        ...mockAction,
        entityType: "transaction",
        action: "create",
        entityId: null,
      };
      mockRepository.findOne.mockResolvedValue(txAction);
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });

      const result = await service.undo(userId);

      expect(result.description).toContain("Undone");
      expect(mockQueryRunner.manager.findOne).not.toHaveBeenCalled();
    });
  });

  /**
   * Every undo or redo that moves a balance or a holding queues the net-worth
   * recompute of the accounts it moved, the dispatch its forward write makes,
   * after the commit and never inside it (INV-CACHE-001).
   */
  describe("net-worth recompute after an undo or redo (INV-CACHE-001)", () => {
    let order: string[];

    beforeEach(() => {
      order = [];
      // The transaction's callback returning is its commit.
      const run = mockDataSource.transaction.getMockImplementation()!;
      mockDataSource.transaction.mockImplementation(
        async (...args: unknown[]) => {
          const result = await run(...args);
          order.push("commit");
          return result;
        },
      );
      netWorth.triggerDebouncedRecalc.mockImplementation(
        (accountId: string) => {
          order.push(`recompute:${accountId}`);
        },
      );
    });

    /**
     * Each account recomputed once, all after the undo's own commit (the last
     * one: a handler may read on a short connection of its own first).
     */
    const expectRecomputedAfterCommit = (accountIds: string[]) => {
      const commit = order.lastIndexOf("commit");
      expect(commit).toBeGreaterThanOrEqual(0);
      expect(
        order.slice(0, commit).filter((e) => e.startsWith("recompute:")),
      ).toEqual([]);
      expect(order.slice(commit + 1).sort()).toEqual(
        accountIds.map((id) => `recompute:${id}`).sort(),
      );
      for (const accountId of accountIds) {
        expect(netWorth.triggerDebouncedRecalc).toHaveBeenCalledWith(
          accountId,
          userId,
        );
      }
    };

    const balanceRow = [{ opening_balance: "0", tx_sum: "0" }];

    const transactionUpdate = {
      ...mockAction,
      entityType: "transaction",
      action: "update",
      entityId: "tx-1",
      beforeData: { accountId: "acc-1", amount: 50 },
      afterData: { accountId: "acc-2", amount: 100 },
    };

    it("a transaction edit's undo: the account it returns to and the one it leaves", async () => {
      mockRepository.findOne.mockResolvedValue(transactionUpdate);
      mockQueryRunner.manager.findOne.mockResolvedValue({
        id: "tx-1",
        userId,
        accountId: "acc-2",
      });
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });
      mockQueryRunner.query.mockResolvedValue(balanceRow);

      await service.undo(userId);

      expectRecomputedAfterCommit(["acc-1", "acc-2"]);
    });

    it("a transaction edit's redo: the same two accounts", async () => {
      mockRepository.findOne.mockResolvedValue({
        ...transactionUpdate,
        isUndone: true,
      });
      mockQueryRunner.manager.findOne.mockResolvedValue({
        id: "tx-1",
        userId,
        accountId: "acc-1",
      });
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });
      mockQueryRunner.query.mockResolvedValue(balanceRow);

      await service.redo(userId);

      expectRecomputedAfterCommit(["acc-1", "acc-2"]);
    });

    it("a transaction delete's undo: the restored row's account", async () => {
      mockRepository.findOne.mockResolvedValue({
        ...mockAction,
        entityType: "transaction",
        action: "delete",
        entityId: "tx-1",
        beforeData: {
          id: "tx-1",
          accountId: "acc-1",
          transactionDate: "2024-01-15",
          amount: -45.5,
          currencyCode: "USD",
          status: "UNRECONCILED",
          isSplit: false,
          isTransfer: false,
          splits: [],
        },
        afterData: null,
      });
      mockQueryRunner.manager.findOne.mockResolvedValue({
        id: "acc-1",
        userId,
        currencyCode: "USD",
      });
      mockQueryRunner.query.mockResolvedValue(balanceRow);

      await service.undo(userId);

      expectRecomputedAfterCommit(["acc-1"]);
    });

    it("a transfer create's undo: both legs' accounts", async () => {
      mockRepository.findOne.mockResolvedValue({
        ...mockAction,
        entityType: "transfer",
        action: "create",
        entityId: "tx-from",
        afterData: {
          fromTransactionId: "tx-from",
          toTransactionId: "tx-to",
          fromAccountId: "acc-1",
          toAccountId: "acc-2",
        },
      });
      mockQueryRunner.manager.findOne.mockResolvedValue({
        id: "tx-from",
        userId,
        accountId: "acc-1",
      });
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });
      mockQueryRunner.manager.delete.mockResolvedValue({ affected: 1 });
      mockQueryRunner.query.mockImplementation(
        lockQueries(balanceRow, {
          transactions: [
            lockedTx("tx-from", "acc-1"),
            lockedTx("tx-to", "acc-2"),
          ],
          existing: ["tx-from", "tx-to"],
        }),
      );

      await service.undo(userId);

      expectRecomputedAfterCommit(["acc-1", "acc-2"]);
    });

    it("a transfer delete's undo: both restored legs' accounts", async () => {
      const leg = {
        transactionDate: "2024-01-15",
        currencyCode: "USD",
        isTransfer: true,
      };
      mockRepository.findOne.mockResolvedValue({
        ...mockAction,
        entityType: "transfer",
        action: "delete",
        entityId: "tx-from",
        beforeData: {
          fromTransaction: {
            id: "tx-from",
            accountId: "acc-1",
            amount: -100,
            ...leg,
          },
          toTransaction: {
            id: "tx-to",
            accountId: "acc-2",
            amount: 100,
            ...leg,
          },
        },
        afterData: null,
      });
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });
      mockQueryRunner.query.mockResolvedValue(balanceRow);

      await service.undo(userId);

      expectRecomputedAfterCommit(["acc-1", "acc-2"]);
    });

    it("an investment create's undo: the brokerage and the cash account", async () => {
      mockRepository.findOne.mockResolvedValue({
        ...mockAction,
        entityType: "investment_transaction",
        action: "create",
        entityId: "inv-1",
        afterData: { id: "inv-1" },
      });
      mockQueryRunner.manager.findOne
        .mockResolvedValueOnce(invEntity("inv-1", "brokerage", "cash-tx-1"))
        .mockResolvedValueOnce({ id: "cash-tx-1", accountId: "cash" });
      mockQueryRunner.manager.remove.mockResolvedValue(undefined);
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });
      mockQueryRunner.query.mockImplementation(
        lockQueries(balanceRow, {
          investment: [lockedInv("inv-1", "brokerage", "cash-tx-1")],
          transactions: [lockedTx("cash-tx-1", "cash")],
        }),
      );

      await service.undo(userId);

      expectRecomputedAfterCommit(["brokerage", "cash"]);
    });

    it("an investment delete's undo: the brokerage and the restored cash row's account", async () => {
      mockRepository.findOne.mockResolvedValue({
        ...mockAction,
        entityType: "investment_transaction",
        action: "delete",
        entityId: "inv-1",
        beforeData: {
          id: "inv-1",
          accountId: "brokerage",
          securityId: "sec-1",
          action: "BUY",
          transactionDate: "2024-01-15",
          quantity: 10,
          price: 100,
          commission: 0,
          totalAmount: 1000,
          transactionId: "cash-1",
          linkedCashTransaction: {
            id: "cash-1",
            accountId: "cash",
            transactionDate: "2024-01-15",
            amount: -1000,
            currencyCode: "USD",
          },
        },
        afterData: null,
      });
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });
      mockQueryRunner.query.mockResolvedValue(balanceRow);

      await service.undo(userId);

      expectRecomputedAfterCommit(["brokerage", "cash"]);
    });

    it("a security transfer edit's undo: both legs' accounts, before and after", async () => {
      mockRepository.findOne.mockResolvedValue({
        ...mockAction,
        entityType: "investment_transaction",
        action: "update",
        entityId: "inv-out",
        beforeData: {
          id: "inv-out",
          accountId: "acc-1",
          securityId: "sec-1",
          action: "TRANSFER_OUT",
          transactionDate: "2024-01-15",
          quantity: 100,
          linkedTransactionId: "inv-in",
          linkedTransferLeg: {
            id: "inv-in",
            accountId: "acc-2",
            securityId: "sec-1",
            action: "TRANSFER_IN",
            transactionDate: "2024-01-15",
            quantity: 100,
            linkedTransactionId: "inv-out",
          },
        },
        afterData: { id: "inv-out", accountId: "acc-3", quantity: 50 },
      });
      // The out leg sits in acc-3 now (the edit moved it there).
      mockQueryRunner.manager.findOne.mockImplementation(
        async (_entity: unknown, options: { where: { id: string } }) =>
          options.where.id === "inv-out"
            ? { id: "inv-out", accountId: "acc-3" }
            : { id: "inv-in", accountId: "acc-2" },
      );
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });
      mockQueryRunner.query.mockResolvedValue([]);

      await service.undo(userId);

      expectRecomputedAfterCommit(["acc-1", "acc-2", "acc-3"]);
    });

    it("a bulk delete's undo: every restored row's account", async () => {
      mockRepository.findOne.mockResolvedValue({
        ...mockAction,
        entityType: "bulk_transaction",
        action: "bulk_delete",
        entityId: null,
        beforeData: {
          transactions: [
            {
              id: "tx-1",
              accountId: "acc-1",
              transactionDate: "2024-01-15",
              amount: -50,
              currencyCode: "USD",
            },
            {
              id: "tx-2",
              accountId: "acc-2",
              transactionDate: "2024-01-16",
              amount: -75,
              currencyCode: "USD",
            },
          ],
        },
      });
      mockQueryRunner.query.mockResolvedValue(balanceRow);

      await service.undo(userId);

      expectRecomputedAfterCommit(["acc-1", "acc-2"]);
    });

    it("a bulk update's undo: every restored row's account", async () => {
      mockRepository.findOne.mockResolvedValue({
        ...mockAction,
        entityType: "bulk_transaction",
        action: "bulk_update",
        entityId: null,
        beforeData: {
          transactions: [
            { id: "tx-1", accountId: "acc-1", status: "UNRECONCILED" },
            { id: "tx-2", accountId: "acc-2", status: "UNRECONCILED" },
          ],
        },
        afterData: {
          transactions: [
            { id: "tx-1", status: "VOID" },
            { id: "tx-2", status: "VOID" },
          ],
        },
      });
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });
      mockLockedRows({
        "tx-1": { account_id: "acc-1", amount: "-10", status: "VOID" },
        "tx-2": { account_id: "acc-2", amount: "-20", status: "VOID" },
      });

      await service.undo(userId);

      expectRecomputedAfterCommit(["acc-1", "acc-2"]);
    });

    const accountEdit = (
      before: Record<string, unknown>,
      after: Record<string, unknown>,
    ) => ({
      ...mockAction,
      entityType: "account",
      action: "update",
      entityId: "acc-1",
      beforeData: { id: "acc-1", name: "Chequing", ...before },
      afterData: { id: "acc-1", name: "Chequing", ...after },
    });

    it.each([
      [
        "an opening balance",
        { openingBalance: 5000 },
        { openingBalance: 7000 },
      ],
      [
        "an acquisition date",
        { dateAcquired: "2020-01-01" },
        { dateAcquired: "2022-06-01" },
      ],
    ])(
      "an account edit's undo that restores %s: the account",
      async (_label, before, after) => {
        mockRepository.findOne.mockResolvedValue(accountEdit(before, after));
        mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });
        mockQueryRunner.query.mockResolvedValue(balanceRow);

        await service.undo(userId);

        expectRecomputedAfterCommit(["acc-1"]);
      },
    );

    it("a bulk update's undo recomputes a row recorded without its account in the account it sits in", async () => {
      mockRepository.findOne.mockResolvedValue({
        ...mockAction,
        entityType: "bulk_transaction",
        action: "bulk_update",
        entityId: null,
        beforeData: {
          transactions: [{ id: "tx-1", status: "UNRECONCILED" }],
        },
        afterData: { transactions: [{ id: "tx-1", status: "VOID" }] },
      });
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });
      mockLockedRows({
        "tx-1": { account_id: "acc-9", amount: "-10", status: "VOID" },
      });

      await service.undo(userId);

      expectRecomputedAfterCommit(["acc-9"]);
      expect(mockQueryRunner.query).toHaveBeenCalledWith(
        expect.stringContaining("SET current_balance = $1"),
        [expect.anything(), "acc-9"],
      );
    });

    it("an account edit's undo compares the opening balance by value, not by its spelling", async () => {
      mockRepository.findOne.mockResolvedValue(
        accountEdit(
          { name: "Chequing", openingBalance: "5000.00000000" },
          { name: "Renamed", openingBalance: 5000 },
        ),
      );
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });

      await service.undo(userId);

      expect(netWorth.triggerDebouncedRecalc).not.toHaveBeenCalled();
      expect(mockQueryRunner.query).not.toHaveBeenCalledWith(
        expect.stringContaining("SET current_balance"),
        expect.anything(),
      );
    });

    it("an account delete's undo: the restored account, whose snapshots the delete took", async () => {
      mockRepository.findOne.mockResolvedValue({
        ...mockAction,
        entityType: "account",
        action: "delete",
        entityId: "acc-1",
        beforeData: {
          id: "acc-1",
          name: "Savings",
          accountType: "SAVINGS",
          openingBalance: 10000,
          currentBalance: 10000,
        },
        afterData: null,
      });
      mockQueryRunner.query.mockResolvedValue([]);
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });

      await service.undo(userId);

      expectRecomputedAfterCommit(["acc-1"]);
    });

    it("an account create's redo: the account the undo removed, restored by the same branch", async () => {
      mockRepository.findOne.mockResolvedValue({
        ...mockAction,
        isUndone: true,
        entityType: "account",
        action: "create",
        entityId: "acc-1",
        beforeData: null,
        afterData: {
          id: "acc-1",
          name: "Savings",
          accountType: "SAVINGS",
          openingBalance: 10000,
          currentBalance: 10000,
        },
      });
      mockQueryRunner.query.mockResolvedValue([]);
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });

      await service.redo(userId);

      expectRecomputedAfterCommit(["acc-1"]);
    });

    it("an account edit's undo that moves no figure recomputes nothing", async () => {
      mockRepository.findOne.mockResolvedValue(
        accountEdit(
          { name: "Chequing", openingBalance: 5000 },
          { name: "Renamed", openingBalance: 5000 },
        ),
      );
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });

      await service.undo(userId);

      expect(netWorth.triggerDebouncedRecalc).not.toHaveBeenCalled();
    });

    it("an undo that is refused recomputes nothing", async () => {
      mockRepository.findOne.mockResolvedValue(transactionUpdate);
      mockQueryRunner.manager.findOne.mockResolvedValue(null);

      await expect(service.undo(userId)).rejects.toBeInstanceOf(
        ConflictException,
      );
      expect(netWorth.triggerDebouncedRecalc).not.toHaveBeenCalled();
    });
  });

  describe("undo unsupported transaction action", () => {
    it("should throw ConflictException for unsupported transaction action", async () => {
      const txAction = {
        ...mockAction,
        entityType: "transaction",
        action: "bulk_delete",
        entityId: "tx-1",
      };
      mockRepository.findOne.mockResolvedValue(txAction);

      await expect(service.undo(userId)).rejects.toThrow(ConflictException);
    });
  });

  describe("recalculateBalance", () => {
    it("should handle empty result from balance query", async () => {
      const txAction = {
        ...mockAction,
        entityType: "transaction",
        action: "create",
        entityId: "tx-1",
        afterData: { id: "tx-1", accountId: "acc-1" },
      };
      mockRepository.findOne.mockResolvedValue(txAction);

      const mockTransaction = {
        id: "tx-1",
        userId,
        accountId: "acc-1",
        amount: 100,
        splits: [],
      };
      mockQueryRunner.manager.findOne.mockResolvedValue(mockTransaction);
      mockQueryRunner.manager.remove.mockResolvedValue(undefined);
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });
      // Return empty result for balance query
      mockQueryRunner.query.mockResolvedValue([]);

      const result = await service.undo(userId);

      expect(result.description).toContain("Undone");
      // Should NOT try to update balance when no result
      const balanceUpdateCalls = mockQueryRunner.query.mock.calls.filter(
        (call: any[]) =>
          typeof call[0] === "string" &&
          call[0].includes("UPDATE accounts SET current_balance"),
      );
      expect(balanceUpdateCalls.length).toBe(0);
    });

    it("bounds the recompute by the user's day, not the database server's (issue #2070)", async () => {
      const txAction = {
        ...mockAction,
        entityType: "transaction",
        action: "create",
        entityId: "tx-1",
        afterData: { id: "tx-1", accountId: "acc-1" },
      };
      mockRepository.findOne.mockResolvedValue(txAction);

      const mockTransaction = {
        id: "tx-1",
        userId,
        accountId: "acc-1",
        amount: 100,
        splits: [],
      };
      mockQueryRunner.manager.findOne.mockResolvedValue(mockTransaction);
      mockQueryRunner.manager.remove.mockResolvedValue(undefined);
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });
      mockLockedRows({ "tx-1": { account_id: "acc-1", amount: "100" } });

      // 21:00 in Toronto on Jan 1 is already 02:00 UTC on Jan 2: the database
      // server's CURRENT_DATE would be a day ahead of the user's.
      jest.useFakeTimers({ now: new Date("2026-01-02T02:00:00Z") });
      try {
        await requestContextStorage.run({ timezone: "America/Toronto" }, () =>
          service.undo(userId),
        );
      } finally {
        jest.useRealTimers();
      }

      const balanceQuery = mockQueryRunner.query.mock.calls.find(
        (call: any[]) =>
          typeof call[0] === "string" &&
          call[0].includes("COALESCE(SUM(t.amount)"),
      );
      expect(balanceQuery![1]).toEqual(["acc-1", "2026-01-01"]);
    });
  });

  describe("pruneUserHistory", () => {
    it("should prune when count exceeds limit", async () => {
      mockRepository.delete.mockResolvedValue({ affected: 0 });
      mockRepository.create.mockReturnValue(mockAction);
      mockRepository.save.mockResolvedValue(mockAction);
      mockRepository.count.mockResolvedValue(150);
      mockRepository.find.mockResolvedValue([{ id: "old-1" }, { id: "old-2" }]);

      await service.record(userId, {
        entityType: "tag",
        entityId: "entity-1",
        action: "create",
        description: "test",
      });

      // Should have called find to get old records and delete to remove them
      expect(mockRepository.find).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { userId },
          order: { createdAt: "DESC" },
          skip: 100,
          select: ["id"],
        }),
      );
      expect(mockRepository.delete).toHaveBeenCalledWith(["old-1", "old-2"]);
    });

    it("should not prune when count is within limit", async () => {
      mockRepository.delete.mockResolvedValue({ affected: 0 });
      mockRepository.create.mockReturnValue(mockAction);
      mockRepository.save.mockResolvedValue(mockAction);
      mockRepository.count.mockResolvedValue(50);

      await service.record(userId, {
        entityType: "tag",
        entityId: "entity-1",
        action: "create",
        description: "test",
      });

      // Should not try to find old records
      expect(mockRepository.find).not.toHaveBeenCalled();
    });

    it("should handle prune errors gracefully", async () => {
      mockRepository.delete.mockResolvedValue({ affected: 0 });
      mockRepository.create.mockReturnValue(mockAction);
      mockRepository.save.mockResolvedValue(mockAction);
      mockRepository.count.mockRejectedValue(new Error("DB error"));

      const result = await service.record(userId, {
        entityType: "tag",
        entityId: "entity-1",
        action: "create",
        description: "test",
      });

      // Should still return the saved action even if prune fails
      expect(result).toEqual(mockAction);
    });
  });

  describe("cleanupExpiredHistory", () => {
    it("should delete records older than 30 days", async () => {
      const mockQb = {
        delete: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        execute: jest.fn().mockResolvedValue({ affected: 5 }),
      };
      mockRepository.createQueryBuilder.mockReturnValue(mockQb);

      await service.cleanupExpiredHistory();

      expect(mockQb.delete).toHaveBeenCalled();
      expect(mockQb.where).toHaveBeenCalledWith(
        "created_at < :cutoff",
        expect.objectContaining({ cutoff: expect.any(Date) }),
      );
      expect(mockQb.execute).toHaveBeenCalled();
    });

    it("should handle cleanup when no records affected", async () => {
      const mockQb = {
        delete: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        execute: jest.fn().mockResolvedValue({ affected: 0 }),
      };
      mockRepository.createQueryBuilder.mockReturnValue(mockQb);

      await service.cleanupExpiredHistory();

      expect(mockQb.execute).toHaveBeenCalled();
    });

    it("should handle cleanup errors gracefully", async () => {
      const mockQb = {
        delete: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        execute: jest.fn().mockRejectedValue(new Error("DB error")),
      };
      mockRepository.createQueryBuilder.mockReturnValue(mockQb);

      // Should not throw
      await expect(service.cleanupExpiredHistory()).resolves.not.toThrow();
    });
  });

  describe("reinsertEntity edge cases", () => {
    it("should skip re-insert when all keys are undefined or updatedAt", async () => {
      const deleteAction = {
        ...mockAction,
        entityType: "tag",
        action: "delete",
        entityId: "tag-1",
        beforeData: { updatedAt: "2024-01-01" },
        afterData: null,
      };
      mockRepository.findOne.mockResolvedValue(deleteAction);
      mockQueryRunner.manager.update.mockResolvedValue({ affected: 1 });

      const result = await service.undo(userId);

      expect(result.description).toContain("Undone");
      // Should not insert since only updatedAt + userId left after filtering
      // userId is added but updatedAt is filtered
    });
  });
});
