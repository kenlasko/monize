import { PAGINATION_MAX_LIMIT } from "../common/dto/pagination-query.dto";
import { Test, TestingModule } from "@nestjs/testing";
import * as chargeLines from "../securities/investment-charge-lines";
import { Currency } from "../currencies/entities/currency.entity";
import { currencyPlacesRepoMock } from "../test-helpers/currency-places-testing";
import {
  NotFoundException,
  BadRequestException,
  ConflictException,
} from "@nestjs/common";
import { Brackets, DataSource, EntityManager, QueryFailedError } from "typeorm";
import { TransactionsService } from "./transactions.service";
import { readReportBulkPreview } from "./report-bulk-preview";
import type { BulkUpdateDto } from "./dto/bulk-update.dto";
import { IncomeExpenseSide } from "../common/income-expense-posting";
import { primaryAttachmentSql } from "../attachments/primary-attachment.util";
import {
  attachmentReachableFromTransactionSql,
  reachedTransactionIdSql,
  reachingWarrantyJoinSql,
} from "../attachments/attachment-parent";
import { Transaction, TransactionStatus } from "./entities/transaction.entity";
import { TransactionSplit } from "./entities/transaction-split.entity";
import { TransactionSplitTag } from "../tags/entities/transaction-split-tag.entity";
import { Category } from "../categories/entities/category.entity";
import { InvestmentTransaction } from "../securities/entities/investment-transaction.entity";
import { Payee } from "../payees/entities/payee.entity";
import { UserPreference } from "../users/entities/user-preference.entity";
import { AccountsService } from "../accounts/accounts.service";
import { PayeesService } from "../payees/payees.service";
import { NetWorthService } from "../net-worth/net-worth.service";
import { TransactionSplitService } from "./transaction-split.service";
import { TransactionTransferService } from "./transaction-transfer.service";
import { ExchangeRateService } from "../currencies/exchange-rate.service";
import { TransactionReconciliationService } from "./transaction-reconciliation.service";
import { TransactionAnalyticsService } from "./transaction-analytics.service";
import type { AmountDirection } from "./amount-range.util";
import type { RegisterTotalsFilters } from "./register-row-narrowing";
import { TransactionBulkUpdateService } from "./transaction-bulk-update.service";
import { TagsService } from "../tags/tags.service";
import { TransactionTag } from "../tags/entities/transaction-tag.entity";
import { TransactionRulesApplierService } from "../transaction-rules/transaction-rules-applier.service";
import { repriceSettledLoanTemplates } from "../loan-installments/reprice-template";
import {
  PlannableRule,
  planRuleEffects,
} from "../transaction-rules/rule-effects";
import {
  buildRuleFacts,
  RuleFactsInput,
} from "../transaction-rules/rule-facts";
import { ActionHistoryService } from "../action-history/action-history.service";
import { EXTERNAL_ID_INDEX } from "./transaction-external-id";
import { getActiveScopedManager } from "../common/db/scoped-db";
import { requestContextStorage } from "../common/request-context";
import * as sharedLinks from "../shared-expenses/shared-transaction-links";
import { isTransactionInFuture } from "../common/date-utils";
import { buildTransactionSearchWhere } from "./transaction-search.util";
import {
  parseTransactionSearch,
  SearchFormats,
} from "./transaction-search-query.util";
import { TransactionAttachment } from "../attachments/entities/transaction-attachment.entity";
import { Warranty } from "../warranties/entities/warranty.entity";
import { Delivery } from "../deliveries/entities/delivery.entity";
import { DeliveryRematchScheduler } from "../deliveries/delivery-rematch-scheduler";
import {
  DELIVERY_STATUSES,
  FINISHED_STATUSES,
} from "../deliveries/delivery-status";
import {
  lockAccountRowKeyShare,
  lockTransactionRow,
  lockTransactionRows,
} from "../common/db/locks";
import { lockedTransactionRow } from "../test-helpers/locks-testing";
import {
  createScopedDbMocks,
  DataSourceMock,
} from "../test-helpers/scoped-db-testing";

/**
 * The condition and parameters the search helper adds for `raw`, at the
 * split grain every call site uses (advanced-search plan, question 5).
 */
function expectedSearch(
  raw: string,
  aliases: { transaction: string; splits: string; paramPrefix?: string },
  formats: SearchFormats = {},
): [string, Record<string, unknown>] {
  const clause = buildTransactionSearchWhere(
    parseTransactionSearch(raw, formats).terms,
    { paramPrefix: "srch", ...aliases, grain: "split" },
  );
  if (!clause) throw new Error(`no search clause for ${raw}`);
  return [clause.sql, clause.params];
}

jest.mock("../common/db/scoped-db", () =>
  jest.requireActual("../test-helpers/scoped-db-testing").scopedDbMockModule(),
);
jest.mock("../loan-installments/reprice-template", () => ({
  repriceSettledLoanTemplates: jest.fn().mockResolvedValue(undefined),
}));

// `update` and `remove` read the values a balance delta reverses under a row
// lock inside the write transaction, not from the snapshot `findOne` returned
// (audit P4-003). The double below derives the locked row from whatever the
// transactions repository is currently returning, so every existing scenario
// keeps describing the same committed state.
jest.mock("../common/db/locks", () =>
  jest.requireActual("../test-helpers/locks-testing").locksMockModule(),
);

jest.mock("../common/date-utils", () => ({
  ...jest.requireActual("../common/date-utils"),
  isTransactionInFuture: jest.fn().mockReturnValue(false),
  todayYMD: jest.fn().mockReturnValue("2026-01-01"),
}));

const mockedIsTransactionInFuture =
  isTransactionInFuture as jest.MockedFunction<typeof isTransactionInFuture>;

describe("TransactionsService", () => {
  let service: TransactionsService;
  let splitService: TransactionSplitService;
  let transactionsRepository: Record<string, jest.Mock>;
  let splitsRepository: Record<string, jest.Mock>;
  let categoriesRepository: Record<string, jest.Mock>;
  let investmentTxRepository: Record<string, jest.Mock>;
  let userPreferenceRepository: Record<string, jest.Mock>;
  let attachmentsRepository: Record<string, jest.Mock>;
  let warrantiesRepository: Record<string, jest.Mock>;
  let deliveriesRepository: Record<string, jest.Mock>;
  let accountsService: Record<string, jest.Mock>;
  let payeesService: Record<string, jest.Mock>;
  let netWorthService: Record<string, jest.Mock>;
  let tagsService: Record<string, jest.Mock>;
  let transactionTagsRepository: Record<string, jest.Mock>;
  let rulesApplier: Record<string, jest.Mock>;
  let deliveryRematch: jest.Mocked<Pick<DeliveryRematchScheduler, "schedule">>;
  // The withScopedDb EntityManager, under the legacy `mockQueryRunner.manager`
  // shape so the pre-RLS manager assertions still read naturally.
  let mockQueryRunner: Record<string, any>;
  let mockDataSource: DataSourceMock;
  /**
   * Override for the committed row the write transaction locks. `undefined` means
   * "whatever the repository mock has returned"; see beforeEach.
   */
  let lockedRow: Record<string, unknown> | null | undefined;

  const mockAccount = {
    id: "account-1",
    userId: "user-1",
    name: "Checking",
    accountType: "CHEQUING",
    currencyCode: "USD",
    currentBalance: 1000,
    isClosed: false,
  };

  beforeEach(async () => {
    transactionsRepository = {
      create: jest.fn().mockImplementation((data) => ({ ...data, id: "tx-1" })),
      save: jest
        .fn()
        .mockImplementation((data) => ({ ...data, id: data.id || "tx-1" })),
      findOne: jest.fn(),
      find: jest.fn().mockResolvedValue([]),
      remove: jest.fn(),
      update: jest.fn(),
      count: jest.fn(),
      createQueryBuilder: jest.fn(),
    };

    splitsRepository = {
      create: jest.fn().mockImplementation((data) => data),
      save: jest.fn().mockImplementation((data) => {
        if (Array.isArray(data)) {
          return data.map((d: any, i: number) => ({
            ...d,
            id: d.id || `split-${i + 1}`,
          }));
        }
        return { ...data, id: data.id || "split-1" };
      }),
      findOne: jest.fn().mockResolvedValue(null),
      find: jest.fn().mockResolvedValue([]),
      update: jest.fn(),
      delete: jest.fn(),
      remove: jest.fn(),
    };

    categoriesRepository = {
      find: jest.fn().mockResolvedValue([]),
      findOne: jest.fn().mockResolvedValue({ id: "cat-1", userId: "user-1" }),
    };

    investmentTxRepository = {
      find: jest.fn().mockResolvedValue([]),
    };

    userPreferenceRepository = {
      findOne: jest.fn().mockResolvedValue(null),
    };

    // The attachment-count enrichment issues one grouped query builder; default
    // it to no rows so every existing findAll test yields attachmentCount 0.
    attachmentsRepository = {
      createQueryBuilder: jest.fn().mockReturnValue({
        leftJoin: jest.fn().mockReturnThis(),
        select: jest.fn().mockReturnThis(),
        addSelect: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        // The count is restricted to primaries -- a scan pair is one
        // attachment, so its hidden original must not reach the paperclip.
        andWhere: jest.fn().mockReturnThis(),
        groupBy: jest.fn().mockReturnThis(),
        getRawMany: jest.fn().mockResolvedValue([]),
      }),
    };

    // The warranty-count enrichment is the same grouped shape; no rows by
    // default, so every existing findAll test yields warrantyCount 0.
    warrantiesRepository = {
      createQueryBuilder: jest.fn().mockReturnValue({
        select: jest.fn().mockReturnThis(),
        addSelect: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        groupBy: jest.fn().mockReturnThis(),
        getRawMany: jest.fn().mockResolvedValue([]),
      }),
    };

    // Delivery summaries are one more grouped read; none by default.
    deliveriesRepository = {
      createQueryBuilder: jest.fn().mockReturnValue({
        select: jest.fn().mockReturnThis(),
        addSelect: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        setParameters: jest.fn().mockReturnThis(),
        groupBy: jest.fn().mockReturnThis(),
        getRawMany: jest.fn().mockResolvedValue([]),
      }),
    };

    accountsService = {
      findOne: jest.fn().mockResolvedValue(mockAccount),
      updateBalance: jest.fn().mockResolvedValue(mockAccount),
      recalculateCurrentBalance: jest.fn().mockResolvedValue(mockAccount),
      touchAccount: jest.fn().mockResolvedValue(undefined),
      getProjectedBalance: jest.fn().mockResolvedValue(0),
    };

    payeesService = {
      findOne: jest.fn(),
      resolveByName: jest.fn().mockResolvedValue(null),
      findOrCreate: jest.fn(),
    };

    netWorthService = {
      recalculateAccount: jest.fn().mockResolvedValue(undefined),
      triggerDebouncedRecalc: jest.fn(),
    };

    const payeesRepository = { findOne: jest.fn().mockResolvedValue(null) };
    transactionTagsRepository = { find: jest.fn().mockResolvedValue([]) };
    const tenantMocks = createScopedDbMocks([
      [TransactionTag, transactionTagsRepository],
      [TransactionSplit, splitsRepository],
      [Category, categoriesRepository],
      [InvestmentTransaction, investmentTxRepository],
      [UserPreference, userPreferenceRepository],
      [Payee, payeesRepository],
      // findAll reads attachment counts through the transaction manager.
      [TransactionAttachment, attachmentsRepository],
      [Warranty, warrantiesRepository],
      [Delivery, deliveriesRepository],
      // `decimal_places` per currency, for the precision refusals.
      [Currency, currencyPlacesRepoMock({ BTC: 8, USD: 2, EUR: 2 })],
    ]);
    mockDataSource = tenantMocks.dataSource;

    /**
     * Serve the locked readers from the rows this spec has already made
     * `transactionsRepository.findOne` return.
     *
     * `update` and `remove` read the values a balance delta reverses under a row
     * lock inside the write transaction rather than from the snapshot `findOne`
     * returned: two concurrent updates each held that snapshot, and the second
     * reversed an amount the first had already replaced (audit P4-003).
     *
     * A spec should not have to state the same committed row twice, so this reads
     * the mock's recorded *results* -- which consumes nothing, unlike calling
     * `findOne` again and eating a queued `mockResolvedValueOnce`. The
     * interesting concurrency cases, where the caller's view and the committed
     * row disagree, override `lockedRow` instead.
     */
    lockedRow = undefined;
    const toLocked = (row: Record<string, unknown>) =>
      lockedTransactionRow({
        id: String(row.id ?? "tx-1"),
        accountId: String(row.accountId ?? "account-1"),
        amount: Number(row.amount ?? 0),
        // Passed through, not defaulted: a fixture without a date must produce a
        // locked row without one, or the transfer CAS would see a difference the
        // test never described.
        transactionDate: row.transactionDate as string,
        status: (row.status as string | null) ?? null,
        isSplit: Boolean(row.isSplit),
        linkedTransactionId: (row.linkedTransactionId as string | null) ?? null,
        parentTransactionId: (row.parentTransactionId as string | null) ?? null,
        // A split's counterpart and embedded investment rows are built from the
        // parent's payee too, so the committed row has to carry it (FV4-002).
        payeeId: (row.payeeId as string | null) ?? null,
        payeeName: (row.payeeName as string | null) ?? null,
      });

    /**
     * Every transaction-shaped row the repository has returned so far, by id --
     * from `findOne` and from `find`, because a batch of transfer legs arrives
     * through the latter.
     */
    const resolvedRows = async (): Promise<
      Map<string, Record<string, unknown>>
    > => {
      const byId = new Map<string, Record<string, unknown>>();
      const record = (row: unknown) => {
        const candidate = row as Record<string, unknown> | null;
        if (candidate?.id) byId.set(String(candidate.id), candidate);
      };
      for (const mock of [
        transactionsRepository.findOne.mock,
        transactionsRepository.find.mock,
      ]) {
        for (const result of mock.results) {
          if (result.type !== "return") continue;
          try {
            const value = await result.value;
            if (Array.isArray(value)) value.forEach(record);
            else record(value);
          } catch {
            continue;
          }
        }
      }
      return byId;
    };

    (lockTransactionRow as jest.Mock).mockImplementation(
      async (_m: unknown, id: string) => {
        if (lockedRow !== undefined) {
          return lockedRow ? toLocked(lockedRow) : null;
        }
        const rows = await resolvedRows();
        if (!rows.has(id)) {
          // This row has not been read yet -- a path that locks before it reads
          // anything (a status transition), or one where the lock replaced the
          // read entirely (the split parent). Consulting the mock now is exactly
          // right: whatever the spec queued next IS what the committed row is.
          const row = (await transactionsRepository.findOne({
            where: { id },
          })) as Record<string, unknown> | null;
          return row ? toLocked(row) : null;
        }
        const row = rows.get(id);
        return row ? toLocked(row) : null;
      },
    );
    (lockTransactionRows as jest.Mock).mockImplementation(
      async (_m: unknown, ids: readonly string[]) => {
        const rows = await resolvedRows();
        // The lock replaced a batch `find`, so on paths that used to read the
        // legs first there is nothing recorded yet. Consult the mock directly for
        // the ids still missing -- safe for a `mockResolvedValue`, and a queued
        // chain would already have been drawn from by an earlier read.
        if (ids.some((id) => !rows.has(id))) {
          const batch = await transactionsRepository.find({});
          if (Array.isArray(batch)) {
            for (const row of batch as Record<string, unknown>[]) {
              if (row?.id) rows.set(String(row.id), row);
            }
          }
        }
        const found = new Map();
        for (const id of ids) {
          const row = rows.get(id);
          if (row) found.set(id, toLocked(row));
        }
        return found;
      },
    );

    const manager = tenantMocks.manager;
    // Entities without a dedicated mock fall back to the transactions repo,
    // matching the pre-RLS manager routing.
    const routedGetRepository = manager.getRepository;
    manager.getRepository = jest.fn().mockImplementation((entity: any) => {
      try {
        return routedGetRepository(entity);
      } catch {
        return transactionsRepository;
      }
    });
    manager.create.mockImplementation((_Entity: any, data: any) => {
      if (_Entity === TransactionSplit) return splitsRepository.create(data);
      return transactionsRepository.create(data);
    });
    manager.save.mockImplementation((data: any) => {
      if (Array.isArray(data)) return splitsRepository.save(data);
      if ("userId" in data) return transactionsRepository.save(data);
      return splitsRepository.save(data);
    });
    manager.update.mockImplementation((_Entity: any, id: any, data: any) => {
      if (_Entity === TransactionSplit)
        return splitsRepository.update(id, data);
      return transactionsRepository.update(id, data);
    });
    manager.delete.mockImplementation((_Entity: any, criteria: any) => {
      // Deletes are conditional now and the reversal is gated on what the
      // database actually removed, so the double has to report an affected count
      // (audit P4-003: two deletes each reversing one row's amount).
      if (_Entity === Transaction) {
        return Promise.resolve({ affected: 1 });
      }
      if (_Entity === TransactionSplit)
        return splitsRepository.delete(criteria);
      return Promise.resolve(undefined);
    });
    manager.findOne.mockImplementation((_Entity: any, opts: any) => {
      if (_Entity === TransactionSplit) return splitsRepository.findOne(opts);
      // The row gate's read of a stored default (`categoryIdForCategoryRow`):
      // the user's Expense category.
      if (_Entity === Category) {
        return Promise.resolve(
          opts?.where?.id
            ? {
                id: opts.where.id,
                name: opts.where.id,
                categoryType: "expense",
              }
            : null,
        );
      }
      return transactionsRepository.findOne(opts);
    });
    manager.find.mockImplementation((_Entity: any, opts: any) => {
      if (_Entity === Category) {
        return Promise.resolve([
          { id: "cat-1" },
          { id: "cat-2" },
          { id: "cat-3" },
        ]);
      }
      if (_Entity === TransactionSplit) return splitsRepository.find(opts);
      return transactionsRepository.find(opts);
    });
    manager.remove.mockImplementation((data: any) => {
      const item = Array.isArray(data) ? data[0] : data;
      if (item && "transactionId" in item && !("accountId" in item)) {
        return splitsRepository.remove(data);
      }
      return transactionsRepository.remove(data);
    });
    manager.query.mockResolvedValue([]);

    mockQueryRunner = { manager };

    // No rules by default: applyToNew has nothing to do and the preview has
    // no effects, which is what every spec below assumed before rules existed.
    rulesApplier = {
      applyToNew: jest.fn().mockResolvedValue([]),
      applyToNewTransfer: jest.fn().mockResolvedValue([]),
      previewForRow: jest.fn().mockResolvedValue(null),
    };

    deliveryRematch = { schedule: jest.fn() };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TransactionsService,
        { provide: DeliveryRematchScheduler, useValue: deliveryRematch },
        { provide: TransactionRulesApplierService, useValue: rulesApplier },
        { provide: AccountsService, useValue: accountsService },
        { provide: PayeesService, useValue: payeesService },
        {
          provide: TagsService,
          useValue: {
            findByIds: jest.fn().mockResolvedValue([]),
            setTransactionTags: jest.fn().mockResolvedValue(undefined),
            addTransactionTags: jest.fn().mockResolvedValue(undefined),
            setSplitTags: jest.fn().mockResolvedValue(undefined),
            removeTransactionTags: jest.fn().mockResolvedValue(undefined),
            addSplitTags: jest.fn().mockResolvedValue(undefined),
            removeSplitTags: jest.fn().mockResolvedValue(undefined),
            findByNames: jest.fn().mockResolvedValue([]),
            findOrCreateByNames: jest.fn().mockResolvedValue([]),
            // The real resolution over the double's findByNames, so the tag
            // previews below exercise what the edit would add and remove.
            previewTagChange(...args: unknown[]) {
              return (
                TagsService.prototype.previewTagChange as (
                  ...a: unknown[]
                ) => unknown
              ).apply(this, args);
            },
          },
        },
        { provide: NetWorthService, useValue: netWorthService },
        { provide: DataSource, useValue: mockDataSource },
        {
          provide: ActionHistoryService,
          useValue: { record: jest.fn().mockResolvedValue(null) },
        },
        {
          // eslint-disable-next-line @typescript-eslint/no-require-imports
          provide: require("../securities/investment-transactions.service")
            .InvestmentTransactionsService,
          useValue: {
            createEmbeddedForSplit: jest.fn().mockResolvedValue({}),
            assertPositionsNotOversold: jest.fn().mockResolvedValue(undefined),
            reverseAndRemoveEmbedded: jest.fn().mockResolvedValue(undefined),
            // The split-status propagation the update path reaches, and the
            // advisory lock it is fronted by; both return what the real methods
            // return (a set of touched accounts, and nothing).
            applyParentStatusToEmbeddedRows: jest
              .fn()
              .mockResolvedValue(new Set<string>()),
            lockEmbeddedHoldingScopes: jest.fn().mockResolvedValue(undefined),
          },
        },
        {
          // Same-owner default: every account resolves as owned by the caller,
          // mirroring the pre-cross-owner owner-scoped findOne.
          // eslint-disable-next-line @typescript-eslint/no-require-imports
          provide: require("../delegation/cross-owner-access.service")
            .CrossOwnerAccessService,
          useValue: {
            accountAccessFor: jest
              .fn()
              .mockImplementation(
                async (realUserId: string, accountId: string) => ({
                  account: {
                    userId: realUserId,
                    ...(await accountsService.findOne(realUserId, accountId)),
                  },
                  ownerUserId: realUserId,
                  via: "own",
                }),
              ),
            readableAccountIdSetFor: jest
              .fn()
              .mockImplementation(async () => new Set<string>()),
          },
        },
        TransactionSplitService,
        TransactionTransferService,
        {
          // Transfers resolve a cross-currency rate server-side (audit P5-002).
          // Nothing in this spec creates a cross-currency transfer, so no rate
          // needs to be available.
          provide: ExchangeRateService,
          useValue: {
            getRateForDate: jest.fn().mockResolvedValue(null),
            getLatestRate: jest.fn().mockResolvedValue(null),
          },
        },
        TransactionReconciliationService,
        TransactionAnalyticsService,
        TransactionBulkUpdateService,
      ],
    }).compile();

    service = module.get<TransactionsService>(TransactionsService);
    splitService = module.get<TransactionSplitService>(TransactionSplitService);
    tagsService = module.get(TagsService);
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.clearAllTimers();
  });

  describe("validateSplits (via create)", () => {
    it("rejects splits with fewer than 2 entries (non-transfer)", async () => {
      transactionsRepository.findOne.mockResolvedValue({
        id: "tx-1",
        userId: "user-1",
        splits: [],
      });

      await expect(
        service.create("user-1", {
          accountId: "account-1",
          transactionDate: "2026-01-15",
          amount: -100,
          currencyCode: "USD",
          splits: [{ amount: -100, categoryId: "cat-1" }],
        } as any),
      ).rejects.toThrow("Split transactions must have at least 2 splits");
    });

    it("rejects splits where sum does not match transaction amount", async () => {
      await expect(
        service.create("user-1", {
          accountId: "account-1",
          transactionDate: "2026-01-15",
          amount: -100,
          currencyCode: "USD",
          splits: [
            { amount: -60, categoryId: "cat-1" },
            { amount: -30, categoryId: "cat-2" },
          ],
        } as any),
      ).rejects.toThrow("Split amounts");
    });

    it("allows splits with zero amount when total matches", async () => {
      transactionsRepository.findOne.mockResolvedValue({
        id: "tx-1",
        userId: "user-1",
        splits: [],
      });

      await expect(
        service.create("user-1", {
          accountId: "account-1",
          transactionDate: "2026-01-15",
          amount: -100,
          currencyCode: "USD",
          splits: [
            { amount: 0, categoryId: "cat-1" },
            { amount: -100, categoryId: "cat-2" },
          ],
        } as any),
      ).resolves.toBeDefined();
    });

    it("allows single split for transfers (with transferAccountId)", async () => {
      transactionsRepository.findOne.mockResolvedValue({
        id: "tx-1",
        userId: "user-1",
        splits: [{ amount: -100, transferAccountId: "acc-2" }],
      });

      // Should not throw for single split with transfer
      await expect(
        service.create("user-1", {
          accountId: "account-1",
          transactionDate: "2026-01-15",
          amount: -100,
          currencyCode: "USD",
          splits: [{ amount: -100, transferAccountId: "acc-2" }],
        } as any),
      ).resolves.toBeDefined();
    });
  });

  describe("transaction rules (create and previewCreate)", () => {
    const rowInDb = {
      id: "tx-1",
      userId: "user-1",
      accountId: "account-1",
      amount: -50,
      status: TransactionStatus.UNRECONCILED,
      splits: [],
    };

    it("runs the applier inside the write transaction, after the tags and before the balance", async () => {
      transactionsRepository.findOne.mockResolvedValue(rowInDb);
      const order: string[] = [];
      tagsService.setTransactionTags.mockImplementation(async () => {
        order.push("tags");
      });
      rulesApplier.applyToNew.mockImplementation(async () => {
        order.push("rules");
        return [];
      });
      accountsService.updateBalance.mockImplementation(async () => {
        order.push("balance");
      });

      await service.create("user-1", {
        accountId: "account-1",
        transactionDate: "2026-01-15",
        amount: -50,
        currencyCode: "USD",
        tagIds: ["tag-1"],
        payeeName: "Biedronka 123",
      } as any);

      expect(order).toEqual(["tags", "rules", "balance"]);
      // Same EntityManager as the row insert, the saved id, trigger "create",
      // and the raw payee text the caller supplied.
      expect(rulesApplier.applyToNew).toHaveBeenCalledTimes(1);
      const [manager, userId, ids, source, options] =
        rulesApplier.applyToNew.mock.calls[0];
      expect(manager).toBe(mockQueryRunner.manager);
      expect(userId).toBe("user-1");
      expect(ids).toEqual(["tx-1"]);
      expect(source).toBe("create");
      expect(options.payeeTextById.get("tx-1")).toBe("Biedronka 123");
    });

    it("recalculates the accounts a structural rule moved, after the commit and not twice", async () => {
      transactionsRepository.findOne.mockResolvedValue(rowInDb);
      rulesApplier.applyToNew.mockResolvedValue([
        {
          transactionId: "tx-1",
          effects: {},
          affectedAccountIds: ["loan-account", "account-1"],
          settledScheduleIds: [],
        },
      ]);
      const order: string[] = [];
      accountsService.updateBalance.mockImplementation(async () => {
        order.push("balance");
      });
      netWorthService.triggerDebouncedRecalc.mockImplementation(
        (accountId: string) => {
          order.push(`recalc:${accountId}`);
        },
      );

      await service.create("user-1", {
        accountId: "account-1",
        transactionDate: "2026-01-15",
        amount: -50,
        currencyCode: "USD",
        payeeName: "Loan",
      } as any);

      expect(netWorthService.triggerDebouncedRecalc).toHaveBeenCalledWith(
        "loan-account",
        "user-1",
      );
      const forAccount1 =
        netWorthService.triggerDebouncedRecalc.mock.calls.filter(
          (call: string[]) => call[0] === "account-1",
        );
      expect(forAccount1).toHaveLength(1);
      // Inside the transaction the balance is written; the recompute is
      // dispatched only after it, once per account.
      expect(order).toEqual([
        "balance",
        "recalc:account-1",
        "recalc:loan-account",
      ]);
    });

    it("reprices the schedule a settlement rule claimed on, after the commit and the net-worth dispatch", async () => {
      transactionsRepository.findOne.mockResolvedValue(rowInDb);
      rulesApplier.applyToNew.mockResolvedValue([
        {
          transactionId: "tx-1",
          effects: {},
          affectedAccountIds: ["loan-account"],
          settledScheduleIds: ["st-loan"],
        },
      ]);
      const order: string[] = [];
      accountsService.updateBalance.mockImplementation(async () => {
        order.push("balance");
      });
      netWorthService.triggerDebouncedRecalc.mockImplementation(() => {
        order.push("recalc");
      });
      (repriceSettledLoanTemplates as jest.Mock).mockImplementation(
        async () => {
          order.push("reprice");
        },
      );

      await service.create("user-1", {
        accountId: "account-1",
        transactionDate: "2026-01-15",
        amount: -1333.33,
        currencyCode: "USD",
        payeeName: "ING HYPOTHEKEN",
      } as any);

      expect(repriceSettledLoanTemplates).toHaveBeenCalledWith(
        mockDataSource,
        new Set(["st-loan"]),
      );
      expect(order).toEqual(["balance", "recalc", "recalc", "reprice"]);
    });

    it("hands its recompute to a caller's deferred sets instead of dispatching inside that caller's transaction", async () => {
      transactionsRepository.findOne.mockResolvedValue(rowInDb);
      rulesApplier.applyToNew.mockResolvedValue([
        {
          transactionId: "tx-1",
          effects: {},
          affectedAccountIds: ["loan-account"],
          settledScheduleIds: ["st-loan"],
        },
      ]);
      netWorthService.triggerDebouncedRecalc.mockClear();
      (repriceSettledLoanTemplates as jest.Mock).mockClear();
      const deferred = {
        accountIds: new Set<string>(),
        securityIds: new Set<string>(),
        settledScheduleIds: new Set<string>(),
      };

      await service.create(
        "user-1",
        {
          accountId: "account-1",
          transactionDate: "2026-01-15",
          amount: -1333.33,
          currencyCode: "USD",
          payeeName: "ING HYPOTHEKEN",
        } as any,
        { deferDerivedRecompute: deferred },
      );

      expect(netWorthService.triggerDebouncedRecalc).not.toHaveBeenCalled();
      expect(repriceSettledLoanTemplates).not.toHaveBeenCalled();
      expect([...deferred.accountIds].sort()).toEqual([
        "account-1",
        "loan-account",
      ]);
      expect([...deferred.settledScheduleIds]).toEqual(["st-loan"]);

      // The caller's dispatch, after its commit, does both.
      await service.dispatchDeferredRecompute("user-1", deferred);
      expect(netWorthService.triggerDebouncedRecalc).toHaveBeenCalledWith(
        "loan-account",
        "user-1",
      );
      expect(repriceSettledLoanTemplates).toHaveBeenCalledWith(
        mockDataSource,
        new Set(["st-loan"]),
      );
    });

    it("forwards the posting flag to the rules, server-set, never from the request", async () => {
      transactionsRepository.findOne.mockResolvedValue(rowInDb);
      await service.create(
        "user-1",
        {
          accountId: "account-1",
          transactionDate: "2026-01-15",
          amount: -50,
          currencyCode: "USD",
          fromScheduledPosting: true,
        } as any,
        { fromScheduledPosting: true },
      );
      expect(rulesApplier.applyToNew.mock.calls[0][4]).toMatchObject({
        fromScheduledPosting: true,
      });

      await service.create("user-1", {
        accountId: "account-1",
        transactionDate: "2026-01-15",
        amount: -50,
        currencyCode: "USD",
        fromScheduledPosting: true,
      } as any);
      // The request's own field says nothing.
      expect(rulesApplier.applyToNew.mock.calls[1][4]).toMatchObject({
        fromScheduledPosting: false,
      });
    });

    it("hands a rule the payee's own name as payeeText when only an id was given", async () => {
      transactionsRepository.findOne.mockResolvedValue(rowInDb);
      payeesService.findOne.mockResolvedValue({
        id: "payee-1",
        name: "Biedronka",
        defaultCategoryId: null,
      });

      await service.create("user-1", {
        accountId: "account-1",
        transactionDate: "2026-01-15",
        amount: -50,
        currencyCode: "USD",
        payeeId: "payee-1",
      } as any);

      const options = rulesApplier.applyToNew.mock.calls[0][4];
      expect(options.payeeTextById.get("tx-1")).toBe("Biedronka");
    });

    it("allows structural rule actions for an owner's create and forbids them when a joint member is the actor", async () => {
      transactionsRepository.findOne.mockResolvedValue(rowInDb);
      const dto = {
        accountId: "account-1",
        transactionDate: "2026-01-15",
        amount: -50,
        currencyCode: "USD",
      } as any;

      await service.create("user-1", dto);
      expect(
        rulesApplier.applyToNew.mock.calls[0][4].structuralNotAllowed,
      ).toBe(false);

      // The option is the joint register's, set from the grant; a request field
      // of the same name is not read.
      await service.create(
        "user-1",
        { ...dto, actorIsNotOwner: false } as any,
        { actorIsNotOwner: true },
      );
      expect(
        rulesApplier.applyToNew.mock.calls[1][4].structuralNotAllowed,
      ).toBe(true);
    });

    it("does not run the applier when the request is rejected before the write", async () => {
      await expect(
        service.create("user-1", {
          accountId: "account-1",
          transactionDate: "2026-01-15",
          amount: 100,
          currencyCode: "EUR",
        } as any),
      ).rejects.toThrow(/must match the account currency/);
      expect(rulesApplier.applyToNew).not.toHaveBeenCalled();
    });

    it("with no rules the row, the tags and the balance are written exactly as before", async () => {
      transactionsRepository.findOne.mockResolvedValue(rowInDb);

      const result = await service.create("user-1", {
        accountId: "account-1",
        transactionDate: "2026-01-15",
        amount: -50,
        currencyCode: "USD",
      } as any);

      expect(result).toEqual(rowInDb);
      expect(transactionsRepository.save).toHaveBeenCalledTimes(1);
      expect(accountsService.updateBalance).toHaveBeenCalledWith(
        "account-1",
        -50,
      );
      expect(tagsService.setTransactionTags).not.toHaveBeenCalled();
      expect(transactionsRepository.update).not.toHaveBeenCalled();
    });

    it("previewCreate leaves ruleEffects out when no rule matches", async () => {
      accountsService.findOne.mockResolvedValue(mockAccount);
      const preview = await service.previewCreate("user-1", {
        accountId: "account-1",
        amount: -50,
        transactionDate: "2026-01-15",
      });
      expect("ruleEffects" in preview).toBe(false);
    });

    it("previewCreate returns the applier's plan, planned from the facts create() would build", async () => {
      accountsService.findOne.mockResolvedValue(mockAccount);
      payeesService.resolveByName.mockResolvedValue({
        id: "payee-1",
        name: "Biedronka",
        defaultCategoryId: "cat-9",
        defaultCategory: { name: "Groceries" },
      });
      const plan = {
        changes: { addTagIds: ["tag-1"], removeTagIds: [] },
        trace: [],
        aiReviewRequests: [],
        labels: { categories: {}, payees: {}, tags: {}, rules: {} },
      };
      rulesApplier.previewForRow.mockResolvedValue(plan);

      const preview = await service.previewCreate("user-1", {
        accountId: "account-1",
        amount: -50,
        transactionDate: "2026-01-15",
        payeeName: "biedronka",
        description: "milk",
      });

      expect(preview.ruleEffects).toBe(plan);
      expect(rulesApplier.previewForRow).toHaveBeenCalledWith(
        mockQueryRunner.manager,
        "user-1",
        {
          accountId: "account-1",
          currencyCode: "USD",
          amount: -50,
          isTransfer: false,
          payeeId: "payee-1",
          payeeText: "biedronka",
          // The payee default category is step 2 of design 6.4: the rules see it.
          categoryId: "cat-9",
          description: "milk",
          tagIds: [],
          hasSplits: false,
          // A new row: no reference number, the stored calendar date, the
          // entity default status and no attachment (design 10.3).
          referenceNumber: null,
          transactionDate: "2026-01-15",
          status: TransactionStatus.UNRECONCILED,
          hasAttachment: false,
        },
        "create",
        // The owner's own row: structural actions are planned.
        {},
      );
    });

    it("previewCreate for an actor who is not the owner skips structural actions, as create() does (#2953)", async () => {
      rulesApplier.previewForRow.mockResolvedValue(null);

      await service.previewCreate("user-1", {
        accountId: "account-1",
        amount: -50,
        transactionDate: "2026-01-15",
        actorIsNotOwner: true,
      });

      expect(rulesApplier.previewForRow).toHaveBeenCalledWith(
        mockQueryRunner.manager,
        "user-1",
        expect.objectContaining({ amount: -50 }),
        "create",
        { structuralNotAllowed: true },
      );
    });

    describe("previewCreate and create() plan the same effects on the X3 facts", () => {
      const TAG = {
        ref: "00000000-0000-4000-8000-000000000001",
        day: "00000000-0000-4000-8000-000000000002",
        weekday: "00000000-0000-4000-8000-000000000003",
        status: "00000000-0000-4000-8000-000000000004",
        unreconciled: "00000000-0000-4000-8000-000000000005",
        noattachment: "00000000-0000-4000-8000-000000000006",
      };
      const rules: PlannableRule[] = [
        {
          id: "r-ref",
          enabled: true,
          stopProcessing: false,
          condition: {
            all: [{ field: "referenceNumber", op: "eq", value: "CHQ-1" }],
          },
          actions: [{ type: "add_tags", tagIds: [TAG.ref] }],
        },
        {
          id: "r-day",
          enabled: true,
          stopProcessing: false,
          condition: { all: [{ field: "dayOfMonth", op: "eq", value: 15 }] },
          actions: [{ type: "add_tags", tagIds: [TAG.day] }],
        },
        {
          id: "r-weekday",
          enabled: true,
          stopProcessing: false,
          condition: { all: [{ field: "weekday", op: "eq", value: "THU" }] },
          actions: [{ type: "add_tags", tagIds: [TAG.weekday] }],
        },
        {
          id: "r-status",
          enabled: true,
          stopProcessing: false,
          condition: { all: [{ field: "status", op: "eq", value: "CLEARED" }] },
          actions: [{ type: "add_tags", tagIds: [TAG.status] }],
        },
        {
          id: "r-unreconciled",
          enabled: true,
          stopProcessing: false,
          condition: {
            all: [{ field: "status", op: "eq", value: "UNRECONCILED" }],
          },
          actions: [{ type: "add_tags", tagIds: [TAG.unreconciled] }],
        },
        {
          id: "r-noattachment",
          enabled: true,
          stopProcessing: false,
          condition: {
            all: [{ field: "hasAttachment", op: "eq", value: false }],
          },
          actions: [{ type: "add_tags", tagIds: [TAG.noattachment] }],
        },
      ];

      // The preview plans over the facts it is given; the commit plans over the
      // facts of the stored row, which the database fills with its defaults.
      const wireRealPlanner = () => {
        const planned: { preview?: string[]; commit?: string[] } = {};
        rulesApplier.previewForRow.mockImplementation(
          async (_m: unknown, _user: string, input: RuleFactsInput) => {
            planned.preview = planRuleEffects(
              buildRuleFacts(input),
              rules,
            ).changes.addTagIds.slice();
            return null;
          },
        );
        rulesApplier.applyToNew.mockImplementation(async () => {
          const stored = transactionsRepository.create.mock.calls[0][0];
          planned.commit = planRuleEffects(
            buildRuleFacts({
              accountId: stored.accountId,
              currencyCode: stored.currencyCode,
              amount: stored.amount,
              isTransfer: false,
              payeeId: stored.payeeId ?? null,
              payeeText: null,
              categoryId: stored.categoryId ?? null,
              description: stored.description ?? null,
              tagIds: [],
              hasSplits: false,
              referenceNumber: stored.referenceNumber ?? null,
              transactionDate: stored.transactionDate,
              status: stored.status ?? TransactionStatus.UNRECONCILED,
              hasAttachment: false,
            }),
            rules,
          ).changes.addTagIds.slice();
          return [];
        });
        return planned;
      };

      it.each([
        [
          "a reference number, a CLEARED status and a Thursday the 15th",
          { referenceNumber: "CHQ-1", status: TransactionStatus.CLEARED },
          [TAG.ref, TAG.day, TAG.weekday, TAG.status, TAG.noattachment],
        ],
        [
          "no reference number and no status (the entity default)",
          {},
          [TAG.day, TAG.weekday, TAG.unreconciled, TAG.noattachment],
        ],
      ])("for %s", async (_label, extra, expected) => {
        accountsService.findOne.mockResolvedValue(mockAccount);
        transactionsRepository.findOne.mockResolvedValue({
          id: "tx-1",
          userId: "user-1",
          accountId: "account-1",
          amount: -50,
          splits: [],
        });
        const planned = wireRealPlanner();
        const dto = {
          accountId: "account-1",
          transactionDate: "2026-01-15",
          amount: -50,
          currencyCode: "USD",
          ...extra,
        };

        await service.previewCreate("user-1", dto);
        await service.create("user-1", dto as any);

        expect(planned.preview).toEqual(expected);
        expect(planned.commit).toEqual(planned.preview);
      });

      it("reads the calendar date from the digits of a timestamp input, as the date column stores it", async () => {
        accountsService.findOne.mockResolvedValue(mockAccount);
        await service.previewCreate("user-1", {
          accountId: "account-1",
          amount: -50,
          transactionDate: "2026-01-15T23:30:00-05:00",
        });
        expect(rulesApplier.previewForRow.mock.calls[0][2]).toEqual(
          expect.objectContaining({ transactionDate: "2026-01-15" }),
        );
      });
    });

    it("previewCreate plans a split row without a category, as create() writes it", async () => {
      accountsService.findOne.mockResolvedValue(mockAccount);
      await service.previewCreate("user-1", {
        accountId: "account-1",
        amount: -50,
        transactionDate: "2026-01-15",
        categoryId: "cat-1",
        hasSplits: true,
      });
      expect(rulesApplier.previewForRow.mock.calls[0][2]).toEqual(
        expect.objectContaining({ categoryId: null, hasSplits: true }),
      );
    });
  });

  describe("create", () => {
    it("creates a basic transaction and updates balance", async () => {
      transactionsRepository.findOne.mockResolvedValue({
        id: "tx-1",
        userId: "user-1",
        accountId: "account-1",
        amount: -50,
        status: TransactionStatus.UNRECONCILED,
        splits: [],
      });

      await service.create("user-1", {
        accountId: "account-1",
        transactionDate: "2026-01-15",
        amount: -50,
        currencyCode: "USD",
      } as any);

      expect(transactionsRepository.create).toHaveBeenCalled();
      expect(transactionsRepository.save).toHaveBeenCalled();
      expect(accountsService.updateBalance).toHaveBeenCalledWith(
        "account-1",
        -50,
      );
    });

    it("records its own history entry unless the caller records one (issue #2165)", async () => {
      transactionsRepository.findOne.mockResolvedValue({
        id: "tx-1",
        userId: "user-1",
        accountId: "account-1",
        amount: -50,
        status: TransactionStatus.UNRECONCILED,
        splits: [],
      });
      const record = (service as any).actionHistoryService.record as jest.Mock;
      const dto = {
        accountId: "account-1",
        transactionDate: "2026-01-15",
        amount: -50,
        currencyCode: "USD",
      } as any;

      record.mockClear();
      await service.create("user-1", dto, { recordHistory: false });
      expect(record).not.toHaveBeenCalled();

      await service.create("user-1", dto);
      expect(record).toHaveBeenCalledWith(
        "user-1",
        expect.objectContaining({
          entityType: "transaction",
          action: "create",
        }),
      );
    });

    it("passes the history switch of a scheduled posting's transfer through", async () => {
      const complete = jest
        .spyOn((service as any).transferService, "completeTransfer")
        .mockResolvedValue({
          fromTransaction: { id: "a", userId: "user-1" },
          toTransaction: { id: "b", userId: "user-1" },
        });

      await service.completeTransfer({ dto: {} } as any, "a", "b", {
        recordHistory: false,
      });

      expect(complete).toHaveBeenCalledWith(
        { dto: {} },
        "a",
        "b",
        expect.any(Function),
        { recordHistory: false },
      );
    });

    describe("with a shared entry to link (SE-013, SE-014)", () => {
      const dto = {
        accountId: "account-1",
        transactionDate: "2026-01-15",
        amount: -50,
        currencyCode: "USD",
        sharedEntryId: "entry-1",
      } as any;
      let linkEntry: jest.SpyInstance;

      beforeEach(() => {
        transactionsRepository.findOne.mockResolvedValue({
          id: "tx-1",
          userId: "user-1",
          accountId: "account-1",
          amount: -50,
          status: TransactionStatus.UNRECONCILED,
          splits: [],
        });
        linkEntry = jest
          .spyOn(sharedLinks, "linkTransactionToEntry")
          .mockResolvedValue({
            id: "link",
            groupId: "group",
            entryId: "entry-1",
            transactionId: "tx-1",
          });
      });
      afterEach(() => linkEntry.mockRestore());

      it("links the saved row before the balance moves, and stores no field of it", async () => {
        linkEntry.mockImplementation(async () => {
          expect(transactionsRepository.save).toHaveBeenCalled();
          expect(accountsService.updateBalance).not.toHaveBeenCalled();
        });
        await service.create("user-1", dto);
        expect(linkEntry).toHaveBeenCalledTimes(1);
        expect(linkEntry.mock.calls[0].slice(1, 3)).toEqual([
          "user-1",
          "entry-1",
        ]);
        expect(
          transactionsRepository.create.mock.calls[0][0],
        ).not.toHaveProperty("sharedEntryId");
        expect(accountsService.updateBalance).toHaveBeenCalledTimes(1);
      });

      it("moves no balance when the link is refused", async () => {
        linkEntry.mockRejectedValue(new BadRequestException("refused"));
        await expect(service.create("user-1", dto)).rejects.toThrow("refused");
        expect(accountsService.updateBalance).not.toHaveBeenCalled();
      });

      it("links nothing when an externalId answers with an existing row, or without the field", async () => {
        const outcome = await service.createWithOutcome("user-1", {
          ...dto,
          externalId: "bank-1",
        });
        expect(outcome.created).toBe(false);
        await service.create("user-1", { ...dto, sharedEntryId: undefined });
        expect(linkEntry).not.toHaveBeenCalled();
      });

      it("refuses a delegate before reading anything", async () => {
        await requestContextStorage.run(
          { userId: "user-1", realUserId: "delegate" },
          () =>
            expect(service.create("user-1", dto)).rejects.toMatchObject({
              status: 403,
            }),
        );
        expect(accountsService.findOne).not.toHaveBeenCalled();
        expect(transactionsRepository.save).not.toHaveBeenCalled();
      });
    });

    it("refuses a future-dated transaction on a closed account", async () => {
      accountsService.findOne.mockResolvedValue({
        ...mockAccount,
        isClosed: true,
      });

      await expect(
        service.create("user-1", {
          accountId: "account-1",
          transactionDate: "2999-01-15",
          amount: -50,
          currencyCode: "USD",
        } as any),
      ).rejects.toThrow(/closed account/);

      expect(transactionsRepository.save).not.toHaveBeenCalled();
    });

    describe("amount precision is the account currency's (INV-MONEY-001)", () => {
      const wallet = {
        ...mockAccount,
        id: "wallet-1",
        accountType: "CRYPTO",
        currencyCode: "BTC",
      };
      const savedRow = (amount: number, currencyCode: string) =>
        transactionsRepository.findOne.mockResolvedValue({
          id: "tx-1",
          userId: "user-1",
          accountId: "account-1",
          amount,
          currencyCode,
          status: TransactionStatus.UNRECONCILED,
          splits: [],
        });

      it("accepts and stores a 2,500-sat BTC fee", async () => {
        accountsService.findOne.mockResolvedValue(wallet);
        savedRow(-0.000025, "BTC");

        await service.create("user-1", {
          accountId: "wallet-1",
          transactionDate: "2026-01-15",
          amount: -0.000025,
          currencyCode: "BTC",
        } as any);

        expect(transactionsRepository.create).toHaveBeenCalledWith(
          expect.objectContaining({ amount: -0.000025, currencyCode: "BTC" }),
        );
        expect(accountsService.updateBalance).toHaveBeenCalledWith(
          "wallet-1",
          -0.000025,
        );
      });

      it("refuses a BTC amount with a ninth place before writing", async () => {
        accountsService.findOne.mockResolvedValue(wallet);

        await expect(
          service.create("user-1", {
            accountId: "wallet-1",
            transactionDate: "2026-01-15",
            amount: -0.000025001,
            currencyCode: "BTC",
          } as any),
        ).rejects.toThrow(/BTC carries \(8\)/);
        expect(transactionsRepository.save).not.toHaveBeenCalled();
        expect(accountsService.updateBalance).not.toHaveBeenCalled();
      });

      it("accepts a CAD amount at three places and still refuses five", async () => {
        const cad = { ...mockAccount, currencyCode: "CAD" };
        accountsService.findOne.mockResolvedValue(cad);
        savedRow(12.345, "CAD");

        await service.create("user-1", {
          accountId: "account-1",
          transactionDate: "2026-01-15",
          amount: 12.345,
          currencyCode: "CAD",
        } as any);
        expect(transactionsRepository.save).toHaveBeenCalledTimes(1);

        await expect(
          service.create("user-1", {
            accountId: "account-1",
            transactionDate: "2026-01-15",
            amount: 12.34567,
            currencyCode: "CAD",
          } as any),
        ).rejects.toThrow(/CAD carries \(4\)/);
        expect(transactionsRepository.save).toHaveBeenCalledTimes(1);
      });

      it("refuses a BTC split a satoshi short of its parent before writing", async () => {
        accountsService.findOne.mockResolvedValue(wallet);
        categoriesRepository.findOne.mockResolvedValue({ id: "cat-1" });
        savedRow(-0.005025, "BTC");
        const split = (feeAmount: number) =>
          service.create("user-1", {
            accountId: "wallet-1",
            transactionDate: "2026-01-15",
            amount: -0.005025,
            currencyCode: "BTC",
            splits: [
              { amount: -0.005, categoryId: "cat-1" },
              { amount: feeAmount, categoryId: "cat-1" },
            ],
          } as any);

        await expect(split(-0.00002499)).rejects.toThrow(
          /must equal transaction amount/,
        );
        expect(transactionsRepository.save).not.toHaveBeenCalled();
      });
    });

    describe("primary currency must match the account (P5-003)", () => {
      it("rejects a transaction whose currencyCode differs from the account's", async () => {
        // The account is USD. A request declaring EUR used to be stored
        // verbatim while the balance was incremented by the raw numeric amount,
        // so the account moved 100 USD and the row reported 100 EUR. Both
        // fields persist, so the contradiction survived into every report and
        // into backups.
        //
        // A foreign-currency entry belongs in originalAmount /
        // originalCurrencyCode / exchangeRate, which the schema models
        // separately -- which is what shows a mismatched primary code is not an
        // alternative supported shape.
        await expect(
          service.create("user-1", {
            accountId: "account-1",
            transactionDate: "2026-01-15",
            amount: 100,
            currencyCode: "EUR",
          } as any),
        ).rejects.toThrow(/must match the account currency/);

        // Nothing was written and no balance moved.
        expect(transactionsRepository.save).not.toHaveBeenCalled();
        expect(accountsService.updateBalance).not.toHaveBeenCalled();
      });

      it("accepts the account's currency in any casing and stores it canonically", async () => {
        transactionsRepository.findOne.mockResolvedValue({
          id: "tx-1",
          userId: "user-1",
          accountId: "account-1",
          amount: -50,
          status: TransactionStatus.UNRECONCILED,
          splits: [],
        });

        await service.create("user-1", {
          accountId: "account-1",
          transactionDate: "2026-01-15",
          amount: -50,
          currencyCode: "usd",
        } as any);

        expect(transactionsRepository.create).toHaveBeenCalledWith(
          expect.objectContaining({ currencyCode: "USD" }),
        );
      });

      it("still allows a foreign entry through the original-currency fields", async () => {
        transactionsRepository.findOne.mockResolvedValue({
          id: "tx-1",
          userId: "user-1",
          accountId: "account-1",
          amount: -90,
          status: TransactionStatus.UNRECONCILED,
          splits: [],
        });

        await service.create("user-1", {
          accountId: "account-1",
          transactionDate: "2026-01-15",
          amount: -90,
          currencyCode: "USD",
          originalAmount: -100,
          originalCurrencyCode: "EUR",
          exchangeRate: 0.9,
        } as any);

        expect(transactionsRepository.create).toHaveBeenCalledWith(
          expect.objectContaining({
            currencyCode: "USD",
            originalCurrencyCode: "EUR",
            originalAmount: -100,
          }),
        );
      });
    });

    it("creates a payee from a free-text name when createPayeeIfMissing is set", async () => {
      payeesService.findOrCreate.mockResolvedValue({
        id: "payee-new",
        name: "Brand New Store",
        defaultCategoryId: null,
      });
      transactionsRepository.findOne.mockResolvedValue({
        id: "tx-1",
        userId: "user-1",
        accountId: "account-1",
        amount: -50,
        status: TransactionStatus.UNRECONCILED,
        splits: [],
      });

      await service.create(
        "user-1",
        {
          accountId: "account-1",
          transactionDate: "2026-01-15",
          amount: -50,
          currencyCode: "USD",
          payeeName: "Brand New Store",
        } as any,
        { createPayeeIfMissing: true },
      );

      expect(payeesService.findOrCreate).toHaveBeenCalledWith(
        "user-1",
        "Brand New Store",
      );
      // The persisted entity links to the new payee id and canonical name.
      expect(transactionsRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          payeeId: "payee-new",
          payeeName: "Brand New Store",
        }),
      );
    });

    it("keeps a free-text payee name when createPayeeIfMissing is not set", async () => {
      transactionsRepository.findOne.mockResolvedValue({
        id: "tx-1",
        userId: "user-1",
        accountId: "account-1",
        amount: -50,
        status: TransactionStatus.UNRECONCILED,
        splits: [],
      });

      await service.create("user-1", {
        accountId: "account-1",
        transactionDate: "2026-01-15",
        amount: -50,
        currencyCode: "USD",
        payeeName: "One Off Shop",
      } as any);

      expect(payeesService.findOrCreate).not.toHaveBeenCalled();
      expect(transactionsRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          payeeName: "One Off Shop",
          payeeId: undefined,
        }),
      );
    });

    it("does not update balance for VOID transactions", async () => {
      transactionsRepository.create.mockReturnValue({
        id: "tx-1",
        status: TransactionStatus.VOID,
      });
      transactionsRepository.save.mockResolvedValue({
        id: "tx-1",
        status: TransactionStatus.VOID,
      });
      transactionsRepository.findOne.mockResolvedValue({
        id: "tx-1",
        userId: "user-1",
        status: TransactionStatus.VOID,
        splits: [],
      });

      await service.create("user-1", {
        accountId: "account-1",
        transactionDate: "2026-01-15",
        amount: -50,
        currencyCode: "USD",
        status: TransactionStatus.VOID,
      } as any);

      expect(accountsService.updateBalance).not.toHaveBeenCalled();
    });

    it("auto-assigns category from payee default", async () => {
      payeesService.findOne.mockResolvedValue({
        id: "payee-1",
        defaultCategoryId: "cat-1",
      });
      transactionsRepository.findOne.mockResolvedValue({
        id: "tx-1",
        userId: "user-1",
        categoryId: "cat-1",
        splits: [],
        status: TransactionStatus.UNRECONCILED,
      });

      await service.create("user-1", {
        accountId: "account-1",
        transactionDate: "2026-01-15",
        amount: -50,
        currencyCode: "USD",
        payeeId: "payee-1",
      } as any);

      const createCall = transactionsRepository.create.mock.calls[0][0];
      expect(createCall.categoryId).toBe("cat-1");
    });

    it("verifies account belongs to user", async () => {
      transactionsRepository.findOne.mockResolvedValue({
        id: "tx-1",
        userId: "user-1",
        accountId: "account-1",
        amount: -50,
        status: TransactionStatus.UNRECONCILED,
        splits: [],
      });

      await service.create("user-1", {
        accountId: "account-1",
        transactionDate: "2026-01-15",
        amount: -50,
        currencyCode: "USD",
      } as any);

      expect(accountsService.findOne).toHaveBeenCalledWith(
        "user-1",
        "account-1",
      );
    });

    it("rejects payeeId not owned by user", async () => {
      payeesService.findOne.mockRejectedValue(
        new NotFoundException("Payee not found"),
      );

      await expect(
        service.create("user-1", {
          accountId: "account-1",
          transactionDate: "2026-01-15",
          amount: -50,
          currencyCode: "USD",
          payeeId: "bad-payee-id",
        } as any),
      ).rejects.toThrow(NotFoundException);
    });

    it("rejects categoryId not owned by user", async () => {
      categoriesRepository.findOne.mockResolvedValue(null);

      await expect(
        service.create("user-1", {
          accountId: "account-1",
          transactionDate: "2026-01-15",
          amount: -50,
          currencyCode: "USD",
          categoryId: "bad-cat-id",
        } as any),
      ).rejects.toThrow("Category not found");
    });
  });

  describe("getRecent", () => {
    it("filters by userId and excludes transfers, but includes splits", async () => {
      transactionsRepository.find.mockResolvedValue([]);

      await service.getRecent("user-1", 5);

      const call = transactionsRepository.find.mock.calls[0][0];
      expect(call.where).toEqual({ userId: "user-1", isTransfer: false });
      expect(call.order).toEqual({
        transactionDate: "DESC",
        createdAt: "DESC",
      });
      expect(call.take).toBe(30);
      expect(call.relations).toEqual(
        expect.arrayContaining([
          "payee",
          "category",
          "account",
          "tags",
          "splits",
          "splits.category",
          "splits.transferAccount",
          "splits.tags",
        ]),
      );
    });

    it("gives a quick-filled split's investment lines their charge lines", async () => {
      const attach = jest
        .spyOn(chargeLines, "attachInvestmentCharges")
        .mockResolvedValue(undefined);
      const embedded = { id: "inv-1", action: "DIVIDEND" };
      transactionsRepository.find.mockResolvedValue([
        {
          id: "s1",
          userId: "user-1",
          payeeId: "p1",
          isSplit: true,
          splits: [{ id: "sp1", investmentTransaction: embedded }],
        },
      ]);

      await service.getRecent("user-1", 5, { payeeId: "p1" });

      expect(attach).toHaveBeenCalledWith(expect.anything(), "user-1", [
        embedded,
      ]);
      attach.mockRestore();
    });

    it("returns split parents in the result mixed with normals", async () => {
      const rows = [
        {
          id: "s1",
          payeeId: "p1",
          payeeName: "A",
          categoryId: null,
          isSplit: true,
          transactionDate: "2026-01-04",
          splits: [{ id: "sp1", categoryId: "c1", amount: -10 }],
        },
        {
          id: "n1",
          payeeId: "p2",
          payeeName: "B",
          categoryId: "c2",
          isSplit: false,
          transactionDate: "2026-01-03",
        },
      ];
      transactionsRepository.find.mockResolvedValue(rows);

      const result = await service.getRecent("user-1", 5);

      expect(result.map((r: any) => r.id)).toEqual(["s1", "n1"]);
    });

    it("scopes to payeeId without dedup and uses limit-sized window", async () => {
      const rows = [
        {
          id: "t1",
          payeeId: "p1",
          payeeName: "A",
          categoryId: "c1",
          transactionDate: "2026-01-04",
        },
        {
          id: "t2",
          payeeId: "p1",
          payeeName: "A",
          categoryId: "c1",
          transactionDate: "2026-01-03",
        },
        {
          id: "t3",
          payeeId: "p1",
          payeeName: "A",
          categoryId: "c2",
          transactionDate: "2026-01-02",
        },
      ];
      transactionsRepository.find.mockResolvedValue(rows);

      const result = await service.getRecent("user-1", 5, { payeeId: "p1" });

      expect(transactionsRepository.find).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            userId: "user-1",
            isTransfer: false,
            payeeId: "p1",
          },
          take: 5,
        }),
      );
      expect(result.map((r: any) => r.id)).toEqual(["t1", "t2", "t3"]);
    });

    it("scopes to payeeName when payeeId is not provided", async () => {
      transactionsRepository.find.mockResolvedValue([]);

      await service.getRecent("user-1", 5, { payeeName: "Free-text Coffee" });

      expect(transactionsRepository.find).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            userId: "user-1",
            isTransfer: false,
            payeeName: "Free-text Coffee",
          },
          take: 5,
        }),
      );
    });

    it("prefers payeeId over payeeName when both are provided", async () => {
      transactionsRepository.find.mockResolvedValue([]);

      await service.getRecent("user-1", 5, {
        payeeId: "p1",
        payeeName: "ignored",
      });

      const call = transactionsRepository.find.mock.calls[0][0];
      expect(call.where).toEqual({
        userId: "user-1",
        isTransfer: false,
        payeeId: "p1",
      });
    });

    it("caps payee-scoped result at limit even when DB returns more", async () => {
      const rows = Array.from({ length: 8 }, (_, i) => ({
        id: `t${i}`,
        payeeId: "p1",
        payeeName: "A",
        categoryId: "c1",
        transactionDate: `2026-01-${String(20 - i).padStart(2, "0")}`,
      }));
      transactionsRepository.find.mockResolvedValue(rows);

      const result = await service.getRecent("user-1", 3, { payeeId: "p1" });

      expect(result.map((r: any) => r.id)).toEqual(["t0", "t1", "t2"]);
    });

    it("returns rows in DB order without modification when all distinct", async () => {
      const rows = [
        {
          id: "t1",
          payeeId: "p1",
          payeeName: "A",
          categoryId: "c1",
          transactionDate: "2026-01-03",
        },
        {
          id: "t2",
          payeeId: "p2",
          payeeName: "B",
          categoryId: "c2",
          transactionDate: "2026-01-02",
        },
        {
          id: "t3",
          payeeId: "p3",
          payeeName: "C",
          categoryId: "c1",
          transactionDate: "2026-01-01",
        },
      ];
      transactionsRepository.find.mockResolvedValue(rows);

      const result = await service.getRecent("user-1", 5);

      expect(result).toEqual(rows);
    });

    it("dedupes by payeeId+categoryId, keeping the most recent", async () => {
      const rows = [
        {
          id: "t1",
          payeeId: "p1",
          payeeName: "A",
          categoryId: "c1",
          transactionDate: "2026-01-04",
        },
        {
          id: "t2",
          payeeId: "p1",
          payeeName: "A",
          categoryId: "c1",
          transactionDate: "2026-01-03",
        },
        {
          id: "t3",
          payeeId: "p2",
          payeeName: "B",
          categoryId: "c2",
          transactionDate: "2026-01-02",
        },
        {
          id: "t4",
          payeeId: "p1",
          payeeName: "A",
          categoryId: "c1",
          transactionDate: "2026-01-01",
        },
      ];
      transactionsRepository.find.mockResolvedValue(rows);

      const result = await service.getRecent("user-1", 5);

      expect(result.map((r: any) => r.id)).toEqual(["t1", "t3"]);
    });

    it("dedupes by payeeName when payeeId is null (free-text payee)", async () => {
      const rows = [
        {
          id: "t1",
          payeeId: null,
          payeeName: "Free-text",
          categoryId: "c1",
          transactionDate: "2026-01-02",
        },
        {
          id: "t2",
          payeeId: null,
          payeeName: "Free-text",
          categoryId: "c1",
          transactionDate: "2026-01-01",
        },
      ];
      transactionsRepository.find.mockResolvedValue(rows);

      const result = await service.getRecent("user-1", 5);

      expect(result.map((r: any) => r.id)).toEqual(["t1"]);
    });

    it("treats different categories on same payee as distinct entries", async () => {
      const rows = [
        {
          id: "t1",
          payeeId: "p1",
          payeeName: "A",
          categoryId: "c1",
          transactionDate: "2026-01-02",
        },
        {
          id: "t2",
          payeeId: "p1",
          payeeName: "A",
          categoryId: "c2",
          transactionDate: "2026-01-01",
        },
      ];
      transactionsRepository.find.mockResolvedValue(rows);

      const result = await service.getRecent("user-1", 5);

      expect(result.map((r: any) => r.id)).toEqual(["t1", "t2"]);
    });

    it("caps result at limit even when more distinct rows exist", async () => {
      const rows = Array.from({ length: 10 }, (_, i) => ({
        id: `t${i}`,
        payeeId: `p${i}`,
        payeeName: `n${i}`,
        categoryId: `c${i}`,
        transactionDate: `2026-01-${String(10 - i).padStart(2, "0")}`,
      }));
      transactionsRepository.find.mockResolvedValue(rows);

      const result = await service.getRecent("user-1", 3);

      expect(result.map((r: any) => r.id)).toEqual(["t0", "t1", "t2"]);
    });

    it("clamps limit to [1, 20]", async () => {
      transactionsRepository.find.mockResolvedValue([]);

      await service.getRecent("user-1", 0);
      expect(transactionsRepository.find).toHaveBeenLastCalledWith(
        expect.objectContaining({ take: 6 }),
      );

      await service.getRecent("user-1", 999);
      expect(transactionsRepository.find).toHaveBeenLastCalledWith(
        expect.objectContaining({ take: 120 }),
      );
    });
  });

  describe("findOneForDisplay", () => {
    it("adds the register's per-row facts to the row read by id", async () => {
      const mockTx = {
        id: "tx-1",
        userId: "user-1",
        accountId: "account-1",
        amount: -50,
        splits: [],
      };
      transactionsRepository.findOne.mockResolvedValue(mockTx);
      investmentTxRepository.find.mockResolvedValue([
        { id: "inv-1", transactionId: "tx-1" },
      ]);
      const warrantyQb = {
        select: jest.fn().mockReturnThis(),
        addSelect: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        groupBy: jest.fn().mockReturnThis(),
        getRawMany: jest
          .fn()
          .mockResolvedValue([{ transactionId: "tx-1", count: "2" }]),
      };
      warrantiesRepository.createQueryBuilder.mockReturnValue(warrantyQb);

      const result = await service.findOneForDisplay("user-1", "tx-1");

      // A form opened on this row by id lists its warranties (the count is
      // what the warranties line waits on) and sends an investment's cash
      // leg to Investments, exactly as from the register.
      expect(result).toMatchObject({
        id: "tx-1",
        warrantyCount: 2,
        attachmentCount: 0,
        linkedInvestmentTransactionId: "inv-1",
      });
      expect(warrantyQb.where).toHaveBeenCalledWith(
        "w.transactionId IN (:...transactionIds)",
        { transactionIds: ["tx-1"] },
      );
    });

    it("refuses a row the caller cannot read, as findOne does", async () => {
      transactionsRepository.findOne.mockResolvedValue(null);

      await expect(service.findOneForDisplay("user-1", "tx-1")).rejects.toThrow(
        NotFoundException,
      );
      expect(warrantiesRepository.createQueryBuilder).not.toHaveBeenCalled();
    });
  });

  describe("findOne", () => {
    it("returns transaction when found and belongs to user", async () => {
      const mockTx = {
        id: "tx-1",
        userId: "user-1",
        accountId: "account-1",
        amount: -50,
        splits: [],
      };
      transactionsRepository.findOne.mockResolvedValue(mockTx);

      const result = await service.findOne("user-1", "tx-1");

      expect(result).toEqual(mockTx);
    });

    it("gives an embedded investment line its charge lines, so the split editor opens on them", async () => {
      const attach = jest
        .spyOn(chargeLines, "attachInvestmentCharges")
        .mockResolvedValue(undefined);
      const embedded = { id: "inv-1", action: "BUY" };
      transactionsRepository.findOne.mockResolvedValue({
        id: "tx-1",
        userId: "user-1",
        accountId: "account-1",
        amount: -50,
        splits: [
          { id: "sp-1", investmentTransaction: embedded },
          { id: "sp-2", investmentTransaction: null },
        ],
      });

      await service.findOne("user-1", "tx-1");

      expect(attach).toHaveBeenCalledWith(expect.anything(), "user-1", [
        embedded,
      ]);
      attach.mockRestore();
    });

    it("attaches nothing to another owner's split, which a joint reader cannot edit", async () => {
      const attach = jest
        .spyOn(chargeLines, "attachInvestmentCharges")
        .mockResolvedValue(undefined);
      transactionsRepository.findOne.mockResolvedValue({
        id: "tx-1",
        userId: "owner-2",
        accountId: "account-1",
        amount: -50,
        splits: [{ id: "sp-1", investmentTransaction: { id: "inv-1" } }],
      });

      await service.findOne("user-1", "tx-1");

      expect(attach).toHaveBeenCalledWith(expect.anything(), "user-1", []);
      attach.mockRestore();
    });

    it("throws NotFoundException when not found", async () => {
      transactionsRepository.findOne.mockResolvedValue(null);

      await expect(service.findOne("user-1", "nonexistent")).rejects.toThrow(
        NotFoundException,
      );
    });

    it("throws NotFoundException for wrong user", async () => {
      transactionsRepository.findOne.mockResolvedValue(null);

      await expect(service.findOne("user-1", "tx-1")).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe("foreign-currency entry (create)", () => {
    beforeEach(() => {
      transactionsRepository.findOne.mockResolvedValue({
        id: "tx-1",
        userId: "user-1",
        accountId: "account-1",
        amount: -50,
        status: TransactionStatus.UNRECONCILED,
        splits: [],
      });
    });

    it("stores a null rate for zero foreign units on a pinned scheduled posting", async () => {
      const posting = {
        accountId: "account-1",
        transactionDate: "2026-01-15",
        amount: -60,
        currencyCode: "USD",
        originalAmount: 0,
        originalCurrencyCode: "EUR",
        exchangeRate: null,
      } as any;
      await expect(service.create("user-1", posting)).rejects.toThrow(
        /positive exchange rate/,
      );
      await service.create("user-1", posting, { fromScheduledPosting: true });

      expect(transactionsRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          originalAmount: 0,
          originalCurrencyCode: "EUR",
          exchangeRate: null,
        }),
      );
      expect(accountsService.updateBalance).toHaveBeenCalledWith(
        "account-1",
        -60,
      );
    });

    it("persists original amount/currency and keeps the account-currency amount for the balance", async () => {
      // Account is USD; user entered EUR 100 -> USD 145.23 at rate 1.4523.
      await service.create("user-1", {
        accountId: "account-1",
        transactionDate: "2026-01-15",
        amount: -145.23,
        currencyCode: "USD",
        originalAmount: -100,
        originalCurrencyCode: "EUR",
        exchangeRate: 1.4523,
      } as any);

      expect(transactionsRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          originalAmount: -100,
          originalCurrencyCode: "EUR",
        }),
      );
      // Balance moves by the account-currency amount, not the original amount.
      expect(accountsService.updateBalance).toHaveBeenCalledWith(
        "account-1",
        -145.23,
      );
    });

    it("strips the foreign fields when the entered currency equals the account currency", async () => {
      await service.create("user-1", {
        accountId: "account-1",
        transactionDate: "2026-01-15",
        amount: -50,
        currencyCode: "USD",
        originalAmount: -50,
        originalCurrencyCode: "USD",
        exchangeRate: 1,
      } as any);

      expect(transactionsRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          originalAmount: null,
          originalCurrencyCode: null,
        }),
      );
    });

    it("rejects a foreign entry with only one of the two fields", async () => {
      await expect(
        service.create("user-1", {
          accountId: "account-1",
          transactionDate: "2026-01-15",
          amount: -50,
          currencyCode: "USD",
          originalAmount: -100,
        } as any),
      ).rejects.toThrow(BadRequestException);
    });

    it("rejects a foreign entry without a positive exchange rate", async () => {
      await expect(
        service.create("user-1", {
          accountId: "account-1",
          transactionDate: "2026-01-15",
          amount: -145.23,
          currencyCode: "USD",
          originalAmount: -100,
          originalCurrencyCode: "EUR",
        } as any),
      ).rejects.toThrow(BadRequestException);
    });

    it("rejects a foreign entry whose original amount sign differs from the amount", async () => {
      await expect(
        service.create("user-1", {
          accountId: "account-1",
          transactionDate: "2026-01-15",
          amount: -145.23,
          currencyCode: "USD",
          originalAmount: 100,
          originalCurrencyCode: "EUR",
          exchangeRate: 1.4523,
        } as any),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe("update", () => {
    const mockTx = {
      id: "tx-1",
      userId: "user-1",
      accountId: "account-1",
      amount: -50,
      status: TransactionStatus.UNRECONCILED,
      isSplit: false,
      splits: [],
    };

    it("refuses an amount change on a transfer leg before writing (A26-M10)", async () => {
      transactionsRepository.findOne.mockResolvedValue({
        ...mockTx,
        amount: 100,
        isTransfer: true,
        linkedTransactionId: "tx-2",
      });
      lockedRow = { ...mockTx, amount: 100, linkedTransactionId: "tx-2" };

      await expect(
        service.update("user-1", "tx-1", { amount: 150 } as any),
      ).rejects.toThrow(/Transfers can't be edited here/);

      expect(mockQueryRunner.manager.update).not.toHaveBeenCalled();
      expect(accountsService.updateBalance).not.toHaveBeenCalled();
    });

    describe("expectedRevision", () => {
      const revisionIs = (revision: string | null) => {
        transactionsRepository.findOne.mockResolvedValue({ ...mockTx });
        lockedRow = { ...mockTx };
        mockQueryRunner.manager.query.mockResolvedValue([{ revision }]);
      };

      it("refuses a stale revision with a 409 before writing", async () => {
        revisionIs("R2");
        await expect(
          service.update("user-1", "tx-1", { description: "x" } as any, {
            expectedRevision: "R1",
          }),
        ).rejects.toThrow(/changed after the confirmation card/);
        expect(mockQueryRunner.manager.update).not.toHaveBeenCalled();
        expect(mockQueryRunner.manager.save).not.toHaveBeenCalled();
      });

      it("refuses a null expectation against a stamped row", async () => {
        revisionIs("R2");
        await expect(
          service.update("user-1", "tx-1", { description: "x" } as any, {
            expectedRevision: null,
          }),
        ).rejects.toThrow(/changed after the confirmation card/);
      });

      it("applies with the current revision, and without the option does not check", async () => {
        revisionIs("R1");
        mockQueryRunner.manager.findOne.mockResolvedValue({ ...mockTx });
        await service.update("user-1", "tx-1", { description: "x" } as any, {
          expectedRevision: "R1",
        });
        revisionIs("R9");
        mockQueryRunner.manager.findOne.mockResolvedValue({ ...mockTx });
        await service.update("user-1", "tx-1", { description: "y" } as any);
      });
    });

    describe("unsplitInvestmentCashLeg", () => {
      it("is the register edit with an empty split array, its precondition asked inside the write", async () => {
        const update = jest
          .spyOn(service, "update")
          .mockResolvedValue({ id: "tx-1" } as any);

        await service.unsplitInvestmentCashLeg("user-1", "tx-1", {
          expectedRevision: "R1",
        });

        expect(update).toHaveBeenCalledWith(
          "user-1",
          "tx-1",
          { splits: [] },
          {
            expectedRevision: "R1",
            beforeWrite: expect.any(Function),
          },
        );
        update.mockRestore();
      });
    });

    describe("the cash leg of an investment transaction", () => {
      const cashLeg = { ...mockTx, amount: -500, isTransfer: false };
      const asCashLeg = () => {
        transactionsRepository.findOne.mockResolvedValue(cashLeg);
        lockedRow = { ...cashLeg };
        mockQueryRunner.manager.query.mockResolvedValue([{ id: "inv-1" }]);
      };

      it.each([
        ["a VOID transition", { status: TransactionStatus.VOID }],
        ["an amount change", { amount: -400 }],
        ["an account change", { accountId: "account-2" }],
        ["a date change", { transactionDate: "2001-02-03" }],
        [
          "a split set",
          {
            splits: [
              { amount: -300, categoryId: "cat-1" },
              { amount: -200, transferAccountId: "account-2" },
            ],
          },
        ],
      ])("refuses %s before writing", async (_label, dto) => {
        asCashLeg();

        await expect(
          service.update("user-1", "tx-1", dto as any),
        ).rejects.toThrow(/cash side of an investment transaction/);

        expect(mockQueryRunner.manager.update).not.toHaveBeenCalled();
        expect(mockQueryRunner.manager.delete).not.toHaveBeenCalled();
        expect(accountsService.updateBalance).not.toHaveBeenCalled();
      });

      it("accepts emptying the split set of a cash leg that is split", async () => {
        // The way back to a plain leg for one split before the split routes
        // refused it: the amount stays the trade's.
        asCashLeg();
        lockedRow = { ...cashLeg, isSplit: true };
        mockQueryRunner.manager.findOne.mockResolvedValueOnce({ ...cashLeg });

        await service.update("user-1", "tx-1", { splits: [] } as any);

        expect(accountsService.updateBalance).not.toHaveBeenCalled();
      });

      it("accepts an empty split set on a cash leg that is not split", async () => {
        asCashLeg();
        mockQueryRunner.manager.findOne.mockResolvedValueOnce({ ...cashLeg });

        await service.update("user-1", "tx-1", {
          splits: [],
          description: "x",
        } as any);

        expect(accountsService.updateBalance).not.toHaveBeenCalled();
      });

      it("accepts an edit that re-sends the unchanged amount and account", async () => {
        asCashLeg();
        mockQueryRunner.manager.findOne.mockResolvedValueOnce({ ...cashLeg });

        await service.update("user-1", "tx-1", {
          amount: -500,
          accountId: "account-1",
          description: "x",
        } as any);

        expect(accountsService.updateBalance).not.toHaveBeenCalled();
      });
    });

    it("refuses an amount with more places than the currency carries, leaving the row", async () => {
      transactionsRepository.findOne.mockResolvedValue({
        ...mockTx,
        currencyCode: "USD",
      });
      lockedRow = { ...mockTx };

      await expect(
        service.update("user-1", "tx-1", { amount: -50.00001 } as any),
      ).rejects.toThrow(/USD carries \(4\)/);

      expect(mockQueryRunner.manager.update).not.toHaveBeenCalled();
      expect(accountsService.updateBalance).not.toHaveBeenCalled();
    });

    it("moves a BTC balance by the satoshi delta of an amount edit", async () => {
      accountsService.findOne.mockResolvedValue({
        ...mockAccount,
        currencyCode: "BTC",
      });
      transactionsRepository.findOne.mockResolvedValue({
        ...mockTx,
        amount: -0.000025,
        currencyCode: "BTC",
      });
      lockedRow = { ...mockTx, amount: -0.000025 };
      mockQueryRunner.manager.findOne.mockResolvedValueOnce({
        ...mockTx,
        amount: -0.00002501,
        currencyCode: "BTC",
      });

      await service.update("user-1", "tx-1", { amount: -0.00002501 } as any);

      expect(accountsService.updateBalance).toHaveBeenCalledWith(
        "account-1",
        -0.00000001,
      );
    });

    it("refuses moving a transaction to a closed account", async () => {
      transactionsRepository.findOne.mockResolvedValue({ ...mockTx });
      lockedRow = { ...mockTx };
      accountsService.findOne.mockResolvedValue({
        ...mockAccount,
        id: "account-2",
        isClosed: true,
      });

      await expect(
        service.update("user-1", "tx-1", {
          accountId: "account-2",
          transactionDate: "2999-01-01",
        } as any),
      ).rejects.toThrow(/closed account/);

      expect(mockQueryRunner.manager.update).not.toHaveBeenCalled();
    });

    it("accepts a transfer leg edit that re-sends its unchanged amount", async () => {
      const leg = {
        ...mockTx,
        amount: 100,
        isTransfer: true,
        linkedTransactionId: "tx-2",
      };
      transactionsRepository.findOne.mockResolvedValue(leg);
      lockedRow = { ...mockTx, amount: 100, linkedTransactionId: "tx-2" };
      mockQueryRunner.manager.findOne.mockResolvedValueOnce({
        ...leg,
        description: "Rent float",
      });

      await service.update("user-1", "tx-1", {
        amount: 100,
        description: "Rent float",
      } as any);

      expect(accountsService.updateBalance).not.toHaveBeenCalled();
    });

    it("derives the balance delta from the locked row, not the caller's snapshot", async () => {
      // The regression guard for P4-003. Opening balance 100.00 and one -10.00
      // row: request A changes it to -20.00 and commits (delta -10.00), then
      // request B -- holding the pre-A snapshot of -10.00 -- changes it to
      // -30.00. Computing B's delta from that snapshot gives -20.00 and leaves
      // the stored balance at 60.00 against an authoritative 70.00.
      //
      // The locked row says -20.00, so the delta is -10.00 and the balance lands
      // on 70.00.
      transactionsRepository.findOne.mockResolvedValue({
        ...mockTx,
        amount: -10,
      });
      lockedRow = { ...mockTx, amount: -20 };
      mockQueryRunner.manager.findOne.mockResolvedValueOnce({
        ...mockTx,
        amount: -30,
      });

      await service.update("user-1", "tx-1", { amount: -30 } as any);

      expect(accountsService.updateBalance).toHaveBeenCalledWith(
        "account-1",
        -10,
      );
    });

    it("runs beforeWrite on the write's own manager after the lock and before any write", async () => {
      transactionsRepository.findOne.mockResolvedValue({ ...mockTx });
      lockedRow = { ...mockTx };
      mockQueryRunner.manager.findOne.mockResolvedValueOnce({ ...mockTx });
      const order: string[] = [];
      mockQueryRunner.manager.update.mockImplementation(async () => {
        order.push("write");
      });
      const beforeWrite = jest.fn(async (m: unknown) => {
        expect(m).toBe(mockQueryRunner.manager);
        order.push("hook");
      });

      await service.update("user-1", "tx-1", { description: "x" } as any, {
        beforeWrite,
      });

      expect(beforeWrite).toHaveBeenCalledTimes(1);
      expect(order).toEqual(["hook", "write"]);
    });

    describe("addTagNames (a proposal's tags are added, never replacing the tags a transaction has)", () => {
      const update = async (
        options: object,
        dto: object = { description: "x" },
      ) => {
        transactionsRepository.findOne.mockResolvedValue({ ...mockTx });
        lockedRow = { ...mockTx };
        mockQueryRunner.manager.findOne.mockResolvedValueOnce({ ...mockTx });
        return service.update("user-1", "tx-1", dto as any, options);
      };

      it("finds or creates the tags and links them additively, in the write's own transaction", async () => {
        tagsService.findOrCreateByNames.mockResolvedValue([
          { id: "tag-a", name: "Allegro" },
          { id: "tag-b", name: "Gifts" },
        ]);

        await update({ addTagNames: ["Allegro", "Gifts"] });

        expect(tagsService.findOrCreateByNames).toHaveBeenCalledWith(
          mockQueryRunner.manager,
          "user-1",
          ["Allegro", "Gifts"],
        );
        expect(tagsService.addTransactionTags).toHaveBeenCalledWith(
          mockQueryRunner.manager,
          "user-1",
          ["tx-1"],
          ["tag-a", "tag-b"],
        );
        // Never the replacing call: the transaction keeps the tags it has.
        expect(tagsService.setTransactionTags).not.toHaveBeenCalled();
      });

      it("removes the named tags in the write's own transaction, keeping the rest", async () => {
        await update({ removeTagIds: ["tag-r"] });

        expect(tagsService.removeTransactionTags).toHaveBeenCalledWith(
          mockQueryRunner.manager,
          "user-1",
          ["tx-1"],
          ["tag-r"],
        );
        expect(tagsService.setTransactionTags).not.toHaveBeenCalled();
      });

      it("does nothing about tags when none are asked for", async () => {
        await update({});
        await update({ addTagNames: [], removeTagIds: [] });
        expect(tagsService.findOrCreateByNames).not.toHaveBeenCalled();
        expect(tagsService.addTransactionTags).not.toHaveBeenCalled();
        expect(tagsService.removeTransactionTags).not.toHaveBeenCalled();
      });

      it("is independent of tagIds, which still replaces the whole set", async () => {
        tagsService.findOrCreateByNames.mockResolvedValue([
          { id: "tag-a", name: "A" },
        ]);
        await update(
          { addTagNames: ["A"] },
          { description: "x", tagIds: ["tag-z"] },
        );
        expect(tagsService.setTransactionTags).toHaveBeenCalledWith(
          "tx-1",
          ["tag-z"],
          "user-1",
        );
        expect(tagsService.addTransactionTags).toHaveBeenCalledWith(
          mockQueryRunner.manager,
          "user-1",
          ["tx-1"],
          ["tag-a"],
        );
      });

      it("adds the tags after the hook that marks the request applied, so a refusal creates no tag", async () => {
        const order: string[] = [];
        tagsService.findOrCreateByNames.mockImplementation(async () => {
          order.push("tags");
          return [];
        });
        await update({
          addTagNames: ["Allegro"],
          beforeWrite: async () => {
            order.push("hook");
          },
        });
        expect(order).toEqual(["hook", "tags"]);
      });
    });

    describe("splitTagChanges (tags on existing split lines)", () => {
      const update = async (options: object) => {
        transactionsRepository.findOne.mockResolvedValue({ ...mockTx });
        lockedRow = { ...mockTx };
        mockQueryRunner.manager.findOne.mockResolvedValueOnce({ ...mockTx });
        return service.update("user-1", "tx-1", {} as any, options);
      };

      it("adds and removes tags on the named line only, in the write's own transaction", async () => {
        splitsRepository.find.mockResolvedValue([
          { id: "s1", transactionId: "tx-1", linkedTransactionId: null },
        ]);
        tagsService.findOrCreateByNames.mockResolvedValue([
          { id: "tag-v", name: "Vacation" },
        ]);

        await update({
          splitTagChanges: [
            {
              splitId: "s1",
              addTagNames: ["Vacation"],
              removeTagIds: ["tag-w"],
            },
          ],
        });

        expect(splitsRepository.find).toHaveBeenCalledWith(
          expect.objectContaining({
            where: expect.objectContaining({ transactionId: "tx-1" }),
          }),
        );
        expect(tagsService.addSplitTags).toHaveBeenCalledWith(
          mockQueryRunner.manager,
          "user-1",
          ["s1"],
          ["tag-v"],
        );
        expect(tagsService.removeSplitTags).toHaveBeenCalledWith(
          mockQueryRunner.manager,
          "user-1",
          ["s1"],
          ["tag-w"],
        );
        // A plain line has no counterpart leg to mirror onto.
        expect(tagsService.addTransactionTags).toHaveBeenCalledWith(
          mockQueryRunner.manager,
          "user-1",
          [],
          ["tag-v"],
        );
        expect(tagsService.setSplitTags).not.toHaveBeenCalled();
      });

      it("mirrors a transfer line's change onto its counterpart leg when the leg is the user's", async () => {
        splitsRepository.find.mockResolvedValue([
          { id: "s1", transactionId: "tx-1", linkedTransactionId: "leg-1" },
        ]);
        const routed = (
          lockTransactionRows as jest.Mock
        ).getMockImplementation();
        (lockTransactionRows as jest.Mock).mockImplementation(
          (m: unknown, ids: readonly string[], user: string) =>
            ids.includes("leg-1")
              ? Promise.resolve(
                  new Map([["leg-1", { id: "leg-1", status: "CLEARED" }]]),
                )
              : routed!(m, ids, user),
        );

        // Not the helper: its queued row would answer the leg lookup.
        transactionsRepository.findOne.mockResolvedValue({ ...mockTx });
        lockedRow = { ...mockTx };
        await service.update("user-1", "tx-1", {} as any, {
          splitTagChanges: [{ splitId: "s1", removeTagIds: ["tag-w"] }],
        });

        expect(tagsService.removeSplitTags).toHaveBeenCalledWith(
          mockQueryRunner.manager,
          "user-1",
          ["s1"],
          ["tag-w"],
        );
        expect(tagsService.removeTransactionTags).toHaveBeenCalledWith(
          mockQueryRunner.manager,
          "user-1",
          ["leg-1"],
          ["tag-w"],
        );
        expect(lockTransactionRows).toHaveBeenCalledWith(
          mockQueryRunner.manager,
          ["leg-1"],
          "user-1",
        );
        (lockTransactionRows as jest.Mock).mockImplementation(routed!);
      });

      it("refuses the edit when the counterpart leg is held by the reconciled lock", async () => {
        splitsRepository.find.mockResolvedValue([
          { id: "s1", transactionId: "tx-1", linkedTransactionId: "leg-1" },
        ]);
        const routed = (
          lockTransactionRows as jest.Mock
        ).getMockImplementation();
        (lockTransactionRows as jest.Mock).mockImplementation(
          (m: unknown, ids: readonly string[], user: string) =>
            ids.includes("leg-1")
              ? Promise.resolve(
                  new Map([["leg-1", { id: "leg-1", status: "RECONCILED" }]]),
                )
              : routed!(m, ids, user),
        );
        // The user has the reconciled lock on.
        const repoOf =
          mockQueryRunner.manager.getRepository.getMockImplementation();
        mockQueryRunner.manager.getRepository.mockImplementation(
          (entity: any) =>
            entity === UserPreference
              ? {
                  findOne: jest
                    .fn()
                    .mockResolvedValue({ lockReconciledTransactions: true }),
                }
              : repoOf!(entity),
        );
        transactionsRepository.findOne.mockResolvedValue({ ...mockTx });
        lockedRow = { ...mockTx };

        mockQueryRunner.manager.update.mockClear();
        await expect(
          service.update("user-1", "tx-1", { description: "x" } as any, {
            splitTagChanges: [{ splitId: "s1", removeTagIds: ["tag-w"] }],
          }),
        ).rejects.toThrow(/reconcil/i);
        // Refused before the edit wrote anything, not rolled back after.
        expect(mockQueryRunner.manager.update).not.toHaveBeenCalled();
        expect(tagsService.removeSplitTags).not.toHaveBeenCalled();
        (lockTransactionRows as jest.Mock).mockImplementation(routed!);
        mockQueryRunner.manager.getRepository.mockImplementation(repoOf!);
      });

      it("records in the history entry exactly which touched tags the line and leg carried", async () => {
        splitsRepository.find.mockResolvedValue([
          { id: "s1", transactionId: "tx-1", linkedTransactionId: "leg-1" },
        ]);
        const routedFind = mockQueryRunner.manager.find.getMockImplementation();
        mockQueryRunner.manager.find.mockImplementation(
          (entity: any, opts: any) =>
            entity === TransactionSplitTag
              ? Promise.resolve([{ transactionSplitId: "s1", tagId: "tag-w" }])
              : routedFind!(entity, opts),
        );
        transactionTagsRepository.find.mockResolvedValue([
          { transactionId: "leg-1", tagId: "tag-v" },
        ]);
        const routedLock = (
          lockTransactionRows as jest.Mock
        ).getMockImplementation();
        (lockTransactionRows as jest.Mock).mockImplementation(
          (m: unknown, ids: readonly string[], user: string) =>
            ids.includes("leg-1")
              ? Promise.resolve(
                  new Map([["leg-1", { id: "leg-1", status: "CLEARED" }]]),
                )
              : routedLock!(m, ids, user),
        );
        tagsService.findOrCreateByNames.mockResolvedValue([
          { id: "tag-v", name: "Vacation" },
        ]);
        const record = (service as any).actionHistoryService
          .record as jest.Mock;
        record.mockClear();
        transactionsRepository.findOne.mockResolvedValue({ ...mockTx });
        lockedRow = { ...mockTx };

        await service.update("user-1", "tx-1", {} as any, {
          splitTagChanges: [
            {
              splitId: "s1",
              addTagNames: ["Vacation"],
              removeTagIds: ["tag-w"],
            },
          ],
        });

        const place = {
          splitId: "s1",
          legId: "leg-1",
          touched: ["tag-v", "tag-w"],
        };
        const entry = record.mock.calls[0][1];
        // Before: the line carried Work, the leg already Vacation.
        expect(entry.beforeData.splitTagPlaces).toEqual([
          { ...place, line: ["tag-w"], leg: ["tag-v"] },
        ]);
        expect(entry.afterData.splitTagPlaces).toEqual([
          { ...place, line: ["tag-v"], leg: ["tag-v"] },
        ]);
        mockQueryRunner.manager.find.mockImplementation(routedFind!);
        (lockTransactionRows as jest.Mock).mockImplementation(routedLock!);
      });

      it("refuses, writing nothing, more new names across lines than one lookup resolves", async () => {
        splitsRepository.find.mockResolvedValue(
          Array.from({ length: 6 }, (_, i) => ({
            id: `s${i}`,
            transactionId: "tx-1",
            linkedTransactionId: null,
          })),
        );
        mockQueryRunner.manager.update.mockClear();
        transactionsRepository.findOne.mockResolvedValue({ ...mockTx });
        lockedRow = { ...mockTx };

        await expect(
          service.update("user-1", "tx-1", { description: "x" } as any, {
            splitTagChanges: Array.from({ length: 6 }, (_, i) => ({
              splitId: `s${i}`,
              addTagNames: Array.from({ length: 20 }, (_, n) => `T${i}-${n}`),
            })),
          }),
        ).rejects.toThrow(/At most 100 tags/);
        expect(mockQueryRunner.manager.update).not.toHaveBeenCalled();
        expect(tagsService.findOrCreateByNames).not.toHaveBeenCalled();
      });

      it("refuses the edit when the line is no longer on the transaction", async () => {
        splitsRepository.find.mockResolvedValue([]);

        mockQueryRunner.manager.update.mockClear();
        transactionsRepository.findOne.mockResolvedValue({ ...mockTx });
        lockedRow = { ...mockTx };
        await expect(
          service.update("user-1", "tx-1", { description: "x" } as any, {
            splitTagChanges: [{ splitId: "s1", removeTagIds: ["t"] }],
          }),
        ).rejects.toThrow(/no longer on this transaction/);
        expect(mockQueryRunner.manager.update).not.toHaveBeenCalled();
        expect(tagsService.removeSplitTags).not.toHaveBeenCalled();
      });
    });

    it("writes nothing when beforeWrite refuses", async () => {
      transactionsRepository.findOne.mockResolvedValue({ ...mockTx });
      lockedRow = { ...mockTx };
      mockQueryRunner.manager.update.mockClear();

      await expect(
        service.update("user-1", "tx-1", { description: "x" } as any, {
          beforeWrite: async () => {
            throw new Error("request no longer open");
          },
        }),
      ).rejects.toThrow("request no longer open");

      expect(mockQueryRunner.manager.update).not.toHaveBeenCalled();
      expect(accountsService.updateBalance).not.toHaveBeenCalled();
    });

    it("touches the account (no balance write) when only a past-dated transaction's date moves", async () => {
      // A past->past date change with unchanged amount and account leaves
      // current_balance identical, so no balance write runs -- but moving the row
      // between months changes monthly_account_balances. touchAccount bumps
      // accounts.updated_at so NetWorthService.sweepStaleSnapshots can still
      // recover the stale snapshot if the debounce is lost (audit DR-04-03).
      // Before the fix this branch wrote nothing and the account never showed as
      // stale.
      const oldDate = "2026-05-15";
      const newDate = "2026-06-20";
      transactionsRepository.findOne.mockResolvedValue({
        ...mockTx,
        amount: -50,
        accountId: "account-1",
        transactionDate: oldDate,
      });
      lockedRow = {
        ...mockTx,
        amount: -50,
        accountId: "account-1",
        transactionDate: oldDate,
      };
      mockQueryRunner.manager.findOne.mockResolvedValueOnce({
        ...mockTx,
        amount: -50,
        accountId: "account-1",
        transactionDate: newDate,
      });

      await service.update("user-1", "tx-1", {
        transactionDate: newDate,
      } as any);

      expect(accountsService.touchAccount).toHaveBeenCalledWith(
        "user-1",
        "account-1",
      );
      expect(accountsService.updateBalance).not.toHaveBeenCalled();
      expect(accountsService.recalculateCurrentBalance).not.toHaveBeenCalled();
    });

    it("does not touch the account when nothing that moves a snapshot changed", async () => {
      // Same account, same amount, same date: no balance write and no snapshot
      // change, so touchAccount must not fire either -- otherwise every no-op
      // edit would mark the account stale and the sweep would churn.
      const sameDate = "2026-05-15";
      transactionsRepository.findOne.mockResolvedValue({
        ...mockTx,
        amount: -50,
        accountId: "account-1",
        transactionDate: sameDate,
      });
      lockedRow = {
        ...mockTx,
        amount: -50,
        accountId: "account-1",
        transactionDate: sameDate,
      };
      mockQueryRunner.manager.findOne.mockResolvedValueOnce({
        ...mockTx,
        amount: -50,
        accountId: "account-1",
        transactionDate: sameDate,
      });

      await service.update("user-1", "tx-1", {
        description: "note only",
      } as any);

      expect(accountsService.touchAccount).not.toHaveBeenCalled();
      expect(accountsService.updateBalance).not.toHaveBeenCalled();
    });

    it("throws NotFound when the row is gone by the time it is locked", async () => {
      transactionsRepository.findOne.mockResolvedValue({ ...mockTx });
      lockedRow = null;

      await expect(
        service.update("user-1", "tx-1", { amount: -80 } as any),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(accountsService.updateBalance).not.toHaveBeenCalled();
    });

    it("updates transaction amount and adjusts balance", async () => {
      transactionsRepository.findOne.mockResolvedValue({ ...mockTx });
      mockQueryRunner.manager.findOne.mockResolvedValueOnce({
        ...mockTx,
        amount: -80,
      });

      await service.update("user-1", "tx-1", { amount: -80 } as any);

      expect(mockQueryRunner.manager.update).toHaveBeenCalledWith(
        Transaction,
        "tx-1",
        expect.objectContaining({ amount: -80 }),
      );
    });

    it("sets foreign-currency fields on update", async () => {
      transactionsRepository.findOne.mockResolvedValue({
        ...mockTx,
        currencyCode: "USD",
        exchangeRate: 1,
      });
      mockQueryRunner.manager.findOne.mockResolvedValueOnce({
        ...mockTx,
        amount: -145.23,
      });

      await service.update("user-1", "tx-1", {
        amount: -145.23,
        originalAmount: -100,
        originalCurrencyCode: "EUR",
        exchangeRate: 1.4523,
      } as any);

      expect(mockQueryRunner.manager.update).toHaveBeenCalledWith(
        Transaction,
        "tx-1",
        expect.objectContaining({
          originalAmount: -100,
          originalCurrencyCode: "EUR",
        }),
      );
    });

    it("refuses a foreign entry added to a plain row without a rate of its own", async () => {
      // The plain row's 1 is the column's default; inheriting it would store
      // a 1 beside an original currency that the reports read as recorded.
      transactionsRepository.findOne.mockResolvedValue({
        ...mockTx,
        currencyCode: "USD",
        exchangeRate: 1,
        originalAmount: null,
        originalCurrencyCode: null,
      });

      await expect(
        service.update("user-1", "tx-1", {
          originalAmount: -50,
          originalCurrencyCode: "EUR",
        } as any),
      ).rejects.toThrow(BadRequestException);
      expect(mockQueryRunner.manager.update).not.toHaveBeenCalled();
    });

    it("keeps a foreign entry's recorded 1:1 rate when an edit names none", async () => {
      transactionsRepository.findOne.mockResolvedValue({
        ...mockTx,
        currencyCode: "USD",
        exchangeRate: 1,
        originalAmount: -50,
        originalCurrencyCode: "EUR",
      });
      mockQueryRunner.manager.findOne.mockResolvedValueOnce({ ...mockTx });

      await service.update("user-1", "tx-1", {
        originalAmount: -50,
        originalCurrencyCode: "EUR",
      } as any);

      expect(mockQueryRunner.manager.update).toHaveBeenCalledWith(
        Transaction,
        "tx-1",
        expect.objectContaining({
          originalAmount: -50,
          originalCurrencyCode: "EUR",
        }),
      );
    });

    it("re-normalizes a foreign entry when the row moves to an account in the entry's currency", async () => {
      // Row in a USD account entered as EUR 100: moving it to a EUR account
      // makes the "foreign" entry ordinary. Re-labelling currencyCode without
      // re-normalizing left originalCurrencyCode equal to the new primary
      // currency beside a stale rate -- a state normalizeFxEntry never
      // produces (it strips the metadata when the currencies coincide).
      const fxRow = {
        ...mockTx,
        amount: -145.23,
        currencyCode: "USD",
        originalAmount: -100,
        originalCurrencyCode: "EUR",
        exchangeRate: 1.4523,
      };
      transactionsRepository.findOne.mockResolvedValue(fxRow);
      lockedRow = { ...fxRow };
      mockQueryRunner.manager.findOne.mockResolvedValueOnce({
        ...fxRow,
        accountId: "account-eur",
      });
      accountsService.findOne.mockImplementation(
        async (_userId: string, id: string) =>
          id === "account-eur"
            ? { ...mockAccount, id: "account-eur", currencyCode: "EUR" }
            : { ...mockAccount },
      );

      await service.update("user-1", "tx-1", {
        accountId: "account-eur",
      } as any);

      expect(mockQueryRunner.manager.update).toHaveBeenCalledWith(
        Transaction,
        "tx-1",
        expect.objectContaining({
          currencyCode: "EUR",
          originalAmount: null,
          originalCurrencyCode: null,
        }),
      );
    });

    it("clears foreign-currency fields when passed null", async () => {
      transactionsRepository.findOne.mockResolvedValue({
        ...mockTx,
        currencyCode: "USD",
        exchangeRate: 1.4523,
        originalAmount: -100,
        originalCurrencyCode: "EUR",
      });
      mockQueryRunner.manager.findOne.mockResolvedValueOnce({ ...mockTx });

      await service.update("user-1", "tx-1", {
        originalAmount: null,
        originalCurrencyCode: null,
      } as any);

      expect(mockQueryRunner.manager.update).toHaveBeenCalledWith(
        Transaction,
        "tx-1",
        expect.objectContaining({
          originalAmount: null,
          originalCurrencyCode: null,
        }),
      );
    });

    it("handles VOID to non-VOID status change", async () => {
      transactionsRepository.findOne
        .mockResolvedValueOnce({
          ...mockTx,
          status: TransactionStatus.VOID,
        })
        .mockResolvedValueOnce({
          ...mockTx,
          status: TransactionStatus.UNRECONCILED,
          amount: -50,
        });
      mockQueryRunner.manager.findOne.mockResolvedValueOnce({
        ...mockTx,
        status: TransactionStatus.UNRECONCILED,
        amount: -50,
      });

      await service.update("user-1", "tx-1", {
        status: TransactionStatus.UNRECONCILED,
      } as any);

      expect(accountsService.updateBalance).toHaveBeenCalledWith(
        "account-1",
        -50,
      );
    });

    it("handles non-VOID to VOID status change", async () => {
      transactionsRepository.findOne
        .mockResolvedValueOnce({ ...mockTx })
        .mockResolvedValueOnce({
          ...mockTx,
          status: TransactionStatus.VOID,
        });
      mockQueryRunner.manager.findOne.mockResolvedValueOnce({
        ...mockTx,
        status: TransactionStatus.VOID,
      });

      await service.update("user-1", "tx-1", {
        status: TransactionStatus.VOID,
      } as any);

      expect(accountsService.updateBalance).toHaveBeenCalledWith(
        "account-1",
        50,
      );
    });

    it("refuses a status change on a row in a closed account and writes nothing (#2681)", async () => {
      transactionsRepository.findOne.mockResolvedValueOnce({ ...mockTx });
      const staged = mockQueryRunner.manager.query.getMockImplementation();
      mockQueryRunner.manager.query.mockImplementation(
        (sql: string, params?: unknown[]) =>
          String(sql).includes("is_closed = true")
            ? Promise.resolve([{ "?column?": 1 }])
            : staged
              ? staged(sql, params)
              : Promise.resolve([]),
      );

      await expect(
        service.update("user-1", "tx-1", {
          status: TransactionStatus.CLEARED,
        } as any),
      ).rejects.toThrow(
        "Cannot change the status of a transaction in a closed account",
      );
      expect(mockQueryRunner.manager.update).not.toHaveBeenCalled();
      expect(accountsService.updateBalance).not.toHaveBeenCalled();
    });

    it("lets an edit that resends the unchanged status through", async () => {
      transactionsRepository.findOne
        .mockResolvedValueOnce({ ...mockTx })
        .mockResolvedValueOnce({ ...mockTx, description: "x" });
      mockQueryRunner.manager.findOne.mockResolvedValueOnce({
        ...mockTx,
        description: "x",
      });

      await service.update("user-1", "tx-1", {
        status: mockTx.status,
        description: "x",
      } as any);

      expect(mockQueryRunner.manager.query).not.toHaveBeenCalledWith(
        expect.stringContaining("is_closed = true"),
        expect.anything(),
      );
    });

    describe("moving a row to an account in another currency (INV-MONEY-001)", () => {
      const btcWallet = {
        ...mockAccount,
        id: "wallet-1",
        accountType: "CRYPTO",
        currencyCode: "BTC",
      };
      const usdAccount = { ...mockAccount, id: "account-2" };
      const btcRow = (amount: number, extra: Record<string, unknown> = {}) => ({
        ...mockTx,
        accountId: "wallet-1",
        amount,
        currencyCode: "BTC",
        transactionDate: "2026-01-15",
        ...extra,
      });

      beforeEach(() => {
        accountsService.findOne.mockImplementation(
          async (_userId: string, accountId: string) =>
            accountId === "account-2" ? usdAccount : btcWallet,
        );
      });

      it("refuses carrying a -0.12345678 BTC amount into a USD account, moving no balance", async () => {
        transactionsRepository.findOne.mockResolvedValue(btcRow(-0.12345678));

        await expect(
          service.update("user-1", "tx-1", { accountId: "account-2" } as any),
        ).rejects.toThrow(
          /"amount" has more decimal places than USD carries \(4\)/,
        );
        expect(transactionsRepository.update).not.toHaveBeenCalled();
        expect(accountsService.updateBalance).not.toHaveBeenCalled();
      });

      it("refuses a moved split parent whose unsent stored lines do not fit, moving no balance", async () => {
        // The parent fits four places; its stored lines do not.
        transactionsRepository.findOne.mockResolvedValue(
          btcRow(-0.12, { isSplit: true }),
        );
        splitsRepository.find.mockResolvedValue([
          { id: "split-1", transactionId: "tx-1", amount: -0.11999999 },
          { id: "split-2", transactionId: "tx-1", amount: -0.00000001 },
        ]);

        await expect(
          service.update("user-1", "tx-1", { accountId: "account-2" } as any),
        ).rejects.toThrow(/"splits\[0\]\.amount" has more decimal places/);
        expect(splitsRepository.find).toHaveBeenCalledWith(
          expect.objectContaining({ where: { transactionId: "tx-1" } }),
        );
        expect(transactionsRepository.update).not.toHaveBeenCalled();
        expect(splitsRepository.delete).not.toHaveBeenCalled();
        expect(accountsService.updateBalance).not.toHaveBeenCalled();
      });

      it("still moves a row at four places", async () => {
        transactionsRepository.findOne.mockResolvedValue(btcRow(-0.1234));
        mockQueryRunner.manager.findOne.mockResolvedValueOnce(
          btcRow(-0.1234, { accountId: "account-2", currencyCode: "USD" }),
        );

        await service.update("user-1", "tx-1", {
          accountId: "account-2",
        } as any);

        expect(transactionsRepository.update).toHaveBeenCalledWith(
          "tx-1",
          expect.objectContaining({
            accountId: "account-2",
            currencyCode: "USD",
          }),
        );
        expect(accountsService.updateBalance).toHaveBeenCalledWith(
          "wallet-1",
          0.1234,
        );
        expect(accountsService.updateBalance).toHaveBeenCalledWith(
          "account-2",
          -0.1234,
        );
      });

      it("still moves a split parent whose stored lines fit four places", async () => {
        transactionsRepository.findOne.mockResolvedValue(
          btcRow(-0.12, { isSplit: true }),
        );
        splitsRepository.find.mockResolvedValue([
          { id: "split-1", transactionId: "tx-1", amount: -0.1 },
          { id: "split-2", transactionId: "tx-1", amount: -0.02 },
        ]);
        mockQueryRunner.manager.findOne.mockResolvedValueOnce(
          btcRow(-0.12, {
            isSplit: true,
            accountId: "account-2",
            currencyCode: "USD",
          }),
        );

        await service.update("user-1", "tx-1", {
          accountId: "account-2",
        } as any);

        expect(transactionsRepository.update).toHaveBeenCalledWith(
          "tx-1",
          expect.objectContaining({ accountId: "account-2" }),
        );
      });
    });

    it("verifies new account when account changes", async () => {
      transactionsRepository.findOne.mockResolvedValue({ ...mockTx });
      mockQueryRunner.manager.findOne.mockResolvedValueOnce({
        ...mockTx,
        accountId: "account-2",
      });

      await service.update("user-1", "tx-1", {
        accountId: "account-2",
      } as any);

      expect(accountsService.findOne).toHaveBeenCalledWith(
        "user-1",
        "account-2",
      );
    });

    it("rejects payeeId not owned by user", async () => {
      transactionsRepository.findOne.mockResolvedValue({ ...mockTx });
      payeesService.findOne.mockRejectedValue(
        new NotFoundException("Payee not found"),
      );

      await expect(
        service.update("user-1", "tx-1", { payeeId: "bad-payee-id" } as any),
      ).rejects.toThrow(NotFoundException);
    });

    it("rejects categoryId not owned by user", async () => {
      transactionsRepository.findOne.mockResolvedValue({ ...mockTx });
      categoriesRepository.findOne.mockResolvedValue(null);

      await expect(
        service.update("user-1", "tx-1", {
          categoryId: "bad-cat-id",
        } as any),
      ).rejects.toThrow("Category not found");
    });

    it("finds or creates a payee from a free-text name when createPayeeIfMissing is set", async () => {
      transactionsRepository.findOne.mockResolvedValue({ ...mockTx });
      payeesService.findOrCreate.mockResolvedValue({
        id: "payee-new",
        name: "Corner Store",
      });
      mockQueryRunner.manager.findOne.mockResolvedValueOnce({ ...mockTx });

      await service.update(
        "user-1",
        "tx-1",
        { payeeName: "  Corner Store  " } as any,
        { createPayeeIfMissing: true },
      );

      expect(payeesService.findOrCreate).toHaveBeenCalledWith(
        "user-1",
        "Corner Store",
      );
      expect(mockQueryRunner.manager.update).toHaveBeenCalledWith(
        Transaction,
        "tx-1",
        expect.objectContaining({
          payeeId: "payee-new",
          payeeName: "Corner Store",
        }),
      );
    });

    it("does not create a payee for a blank free-text name even with createPayeeIfMissing", async () => {
      transactionsRepository.findOne.mockResolvedValue({ ...mockTx });
      mockQueryRunner.manager.findOne.mockResolvedValueOnce({ ...mockTx });

      await service.update("user-1", "tx-1", { payeeName: "   " } as any, {
        createPayeeIfMissing: true,
      });

      expect(payeesService.findOrCreate).not.toHaveBeenCalled();
    });

    it("nulls out nullable fields supplied as null and rewrites created_at", async () => {
      transactionsRepository.findOne.mockResolvedValue({ ...mockTx });
      mockQueryRunner.manager.findOne.mockResolvedValueOnce({ ...mockTx });

      await service.update("user-1", "tx-1", {
        payeeId: null,
        payeeName: null,
        categoryId: null,
        description: null,
        referenceNumber: null,
        createdAt: "2026-01-10T08:30:00.000Z",
      } as any);

      expect(mockQueryRunner.manager.update).toHaveBeenCalledWith(
        Transaction,
        "tx-1",
        expect.objectContaining({
          payeeId: null,
          payeeName: null,
          categoryId: null,
          description: null,
          referenceNumber: null,
        }),
      );
      const createdAtCalls = mockQueryRunner.manager.query.mock.calls.filter(
        (c: any[]) =>
          typeof c[0] === "string" && c[0].includes("SET created_at"),
      );
      expect(createdAtCalls).toHaveLength(1);
      expect(createdAtCalls[0][1]).toEqual([
        expect.stringContaining("2026-01-10 08:30:00"),
        "tx-1",
      ]);
    });

    it("rolls back and rethrows when the update transaction fails", async () => {
      transactionsRepository.findOne.mockResolvedValue({ ...mockTx });
      mockQueryRunner.manager.update.mockRejectedValueOnce(
        new Error("db exploded"),
      );

      await expect(
        service.update("user-1", "tx-1", { amount: -80 } as any),
      ).rejects.toThrow("db exploded");
      expect(mockDataSource.transaction).toHaveBeenCalled();
    });
  });

  describe("remove", () => {
    it("refuses to delete the cash leg of an investment transaction", async () => {
      transactionsRepository.findOne.mockResolvedValue({
        id: "tx-1",
        userId: "user-1",
        accountId: "account-1",
        amount: -50,
        status: TransactionStatus.UNRECONCILED,
        isSplit: false,
        splits: [],
      });
      mockQueryRunner.manager.findOne.mockResolvedValueOnce(null);
      mockQueryRunner.manager.query.mockResolvedValue([{ id: "inv-1" }]);

      await expect(service.remove("user-1", "tx-1")).rejects.toThrow(
        /cash side of an investment transaction/,
      );

      expect(mockQueryRunner.manager.delete).not.toHaveBeenCalled();
      expect(accountsService.updateBalance).not.toHaveBeenCalled();
    });

    it("refuses a lone transfer leg with a 409 and writes nothing", async () => {
      // removeAny decides from an unlocked read; the locked row is the truth.
      transactionsRepository.findOne.mockResolvedValue({
        id: "tx-1",
        userId: "user-1",
        accountId: "account-1",
        amount: -50,
        status: TransactionStatus.UNRECONCILED,
        isSplit: false,
        isTransfer: true,
        linkedTransactionId: "tx-2",
        splits: [],
      });
      mockQueryRunner.manager.findOne.mockResolvedValueOnce(null);
      // Cash-leg probe: none; then the is_transfer read under the row lock.
      mockQueryRunner.manager.query
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ is_transfer: true }]);

      await expect(service.remove("user-1", "tx-1")).rejects.toThrow(
        ConflictException,
      );

      expect(mockQueryRunner.manager.delete).not.toHaveBeenCalled();
      expect(accountsService.updateBalance).not.toHaveBeenCalled();
    });

    it("refuses a row converted to a transfer after the pre-lock read (reads is_transfer under the lock)", async () => {
      transactionsRepository.findOne.mockResolvedValue({
        id: "tx-1",
        userId: "user-1",
        accountId: "account-1",
        amount: -50,
        status: TransactionStatus.UNRECONCILED,
        isSplit: false,
        isTransfer: false,
        linkedTransactionId: null,
        splits: [],
      });
      // The committed row carries the link the snapshot did not see.
      lockedRow = {
        id: "tx-1",
        accountId: "account-1",
        amount: -50,
        status: TransactionStatus.UNRECONCILED,
        linkedTransactionId: "tx-2",
      };
      mockQueryRunner.manager.findOne.mockResolvedValueOnce(null);
      mockQueryRunner.manager.query
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ is_transfer: true }]);

      await expect(service.remove("user-1", "tx-1")).rejects.toThrow(
        ConflictException,
      );

      expect(mockQueryRunner.manager.delete).not.toHaveBeenCalled();
      expect(accountsService.updateBalance).not.toHaveBeenCalled();
    });

    it("still deletes a row that has a link but is not a transfer", async () => {
      transactionsRepository.findOne.mockResolvedValue({
        id: "tx-1",
        userId: "user-1",
        accountId: "account-1",
        amount: -50,
        status: TransactionStatus.UNRECONCILED,
        isSplit: false,
        isTransfer: false,
        linkedTransactionId: "tx-2",
        splits: [],
      });
      mockQueryRunner.manager.findOne.mockResolvedValueOnce(null);
      mockQueryRunner.manager.query
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ is_transfer: false }]);

      await service.remove("user-1", "tx-1");

      expect(mockQueryRunner.manager.delete).toHaveBeenCalledWith(Transaction, {
        id: "tx-1",
        userId: "user-1",
      });
    });

    it("still deletes a split's transfer line (a linked row with a parent split)", async () => {
      transactionsRepository.findOne
        .mockResolvedValueOnce({
          id: "leg-tx",
          userId: "user-1",
          accountId: "account-2",
          amount: 40,
          status: TransactionStatus.UNRECONCILED,
          isSplit: false,
          isTransfer: true,
          linkedTransactionId: "parent-tx",
          splits: [],
        })
        .mockResolvedValueOnce({
          id: "parent-tx",
          userId: "user-1",
          accountId: "account-1",
          amount: -100,
          status: TransactionStatus.UNRECONCILED,
        });
      transactionsRepository.find.mockResolvedValue([]);
      const parentSplit = {
        id: "parent-split-1",
        transactionId: "parent-tx",
        linkedTransactionId: "leg-tx",
      };
      splitsRepository.findOne.mockResolvedValue(parentSplit);
      mockQueryRunner.manager.find.mockImplementation((entity: unknown) =>
        Promise.resolve(entity === TransactionSplit ? [parentSplit] : []),
      );

      await expect(service.remove("user-1", "leg-tx")).resolves.toEqual([]);
    });

    it("returns the ids it removed with a split parent: the parent and its transfer legs", async () => {
      transactionsRepository.findOne.mockResolvedValue({
        id: "parent-tx",
        userId: "user-1",
        accountId: "account-1",
        amount: -100,
        status: TransactionStatus.UNRECONCILED,
        isSplit: true,
        isTransfer: false,
        linkedTransactionId: null,
        splits: [],
      });
      lockedRow = {
        id: "parent-tx",
        accountId: "account-1",
        amount: -100,
        status: TransactionStatus.UNRECONCILED,
        isSplit: true,
      };
      mockQueryRunner.manager.findOne.mockResolvedValueOnce(null);
      // The parent's lines: two transfer legs and one plain line.
      mockQueryRunner.manager.find.mockImplementation((entity: unknown) => {
        if (entity === TransactionSplit) {
          return Promise.resolve([
            { id: "s1", linkedTransactionId: "leg-b" },
            { id: "s2", linkedTransactionId: "leg-c" },
            { id: "s3", linkedTransactionId: null },
          ]);
        }
        // Own rows: all present before the delete, none after.
        return Promise.resolve(
          mockQueryRunner.manager.delete.mock.calls.length === 0
            ? [{ id: "parent-tx" }, { id: "leg-b" }, { id: "leg-c" }]
            : [],
        );
      });

      const removed = await service.remove("user-1", "parent-tx", {
        reportRemoved: true,
      });

      expect([...removed].sort()).toEqual(["leg-b", "leg-c", "parent-tx"]);
    });

    it("reverts balance and removes transaction", async () => {
      transactionsRepository.findOne.mockResolvedValue({
        id: "tx-1",
        userId: "user-1",
        accountId: "account-1",
        amount: -50,
        status: TransactionStatus.UNRECONCILED,
        isSplit: false,
        splits: [],
      });
      // parentSplit lookup via queryRunner.manager.findOne(TransactionSplit, ...)
      mockQueryRunner.manager.findOne.mockResolvedValueOnce(null);

      await service.remove("user-1", "tx-1");

      expect(accountsService.updateBalance).toHaveBeenCalledWith(
        "account-1",
        50,
      );
      // A conditional DELETE, not `remove(entity)`: the reversal only runs when
      // the database actually removed the row (audit P4-003).
      expect(mockQueryRunner.manager.delete).toHaveBeenCalledWith(Transaction, {
        id: "tx-1",
        userId: "user-1",
      });
    });

    it("records no history and dispatches nothing itself when nested in a caller's transaction", async () => {
      transactionsRepository.findOne.mockResolvedValue({
        id: "tx-1",
        userId: "user-1",
        accountId: "account-1",
        amount: -50,
        status: TransactionStatus.UNRECONCILED,
        isSplit: false,
        splits: [],
      });
      mockQueryRunner.manager.findOne.mockResolvedValueOnce(null);
      const record = (service as any).actionHistoryService.record as jest.Mock;
      record.mockClear();
      netWorthService.triggerDebouncedRecalc.mockClear();
      const deferred = {
        accountIds: new Set<string>(),
        securityIds: new Set<string>(),
      };

      await service.remove("user-1", "tx-1", {
        recordHistory: false,
        deferDerivedRecompute: deferred,
      });

      expect(record).not.toHaveBeenCalled();
      expect(netWorthService.triggerDebouncedRecalc).not.toHaveBeenCalled();
      expect([...deferred.accountIds]).toEqual(["account-1"]);

      await service.dispatchDeferredRecompute("user-1", deferred);
      expect(netWorthService.triggerDebouncedRecalc).toHaveBeenCalledWith(
        "account-1",
        "user-1",
      );
    });

    it("records the delete and dispatches its recompute by default", async () => {
      transactionsRepository.findOne.mockResolvedValue({
        id: "tx-1",
        userId: "user-1",
        accountId: "account-1",
        amount: -50,
        status: TransactionStatus.UNRECONCILED,
        isSplit: false,
        splits: [],
      });
      mockQueryRunner.manager.findOne.mockResolvedValueOnce(null);
      const record = (service as any).actionHistoryService.record as jest.Mock;
      record.mockClear();
      netWorthService.triggerDebouncedRecalc.mockClear();

      await service.remove("user-1", "tx-1");

      expect(record).toHaveBeenCalledWith(
        "user-1",
        expect.objectContaining({ action: "delete", entityId: "tx-1" }),
      );
      expect(netWorthService.triggerDebouncedRecalc).toHaveBeenCalledWith(
        "account-1",
        "user-1",
      );
    });

    it("does not revert balance for VOID transactions", async () => {
      transactionsRepository.findOne.mockResolvedValue({
        id: "tx-1",
        userId: "user-1",
        accountId: "account-1",
        amount: -50,
        status: TransactionStatus.VOID,
        isSplit: false,
        splits: [],
      });
      // parentSplit lookup via queryRunner.manager.findOne(TransactionSplit, ...)
      mockQueryRunner.manager.findOne.mockResolvedValueOnce(null);

      await service.remove("user-1", "tx-1");

      expect(accountsService.updateBalance).not.toHaveBeenCalled();
    });

    it("locks the split parent before the leg when removing a split leg (parent-before-leg, audit RV4-005)", async () => {
      // Removing a transfer leg that belongs to a split parent must take the
      // two rows in the same order removeSplit does -- parent first, then leg.
      // The earlier code locked the named leg first and only reached the parent
      // inside removeParentTransaction, so remove() and removeSplit() took the
      // same two rows in opposite orders: a reachable deadlock whenever both ran
      // at once. This asserts the ordering, not just that both rows are locked,
      // so a return to leg-then-parent fails here.
      const legTx = {
        id: "leg-tx",
        userId: "user-1",
        accountId: "account-2",
        amount: 40,
        status: TransactionStatus.UNRECONCILED,
        isSplit: false,
        linkedTransactionId: "parent-tx",
        splits: [],
      };
      const parentSplit = {
        id: "parent-split-1",
        transactionId: "parent-tx",
        linkedTransactionId: "leg-tx",
      };
      const parentTx = {
        id: "parent-tx",
        userId: "user-1",
        accountId: "account-1",
        amount: -100,
        status: TransactionStatus.UNRECONCILED,
      };

      // The access check reads the leg; the parent is read the first time the
      // lock helper needs it (its row was never loaded up front).
      transactionsRepository.findOne
        .mockResolvedValueOnce(legTx)
        .mockResolvedValueOnce(parentTx);
      transactionsRepository.find.mockResolvedValue([]);
      splitsRepository.findOne.mockResolvedValue(parentSplit);
      // removeParentTransaction reads the parent's splits; only the leg itself
      // is linked, so no sibling legs go through the batch lock.
      mockQueryRunner.manager.find.mockResolvedValueOnce([parentSplit]);

      await service.remove("user-1", "leg-tx");

      const lockedIds = (lockTransactionRow as jest.Mock).mock.calls.map(
        (c) => c[1] as string,
      );
      const firstParent = lockedIds.indexOf("parent-tx");
      const firstLeg = lockedIds.indexOf("leg-tx");
      expect(firstParent).toBeGreaterThanOrEqual(0);
      expect(firstLeg).toBeGreaterThanOrEqual(0);
      // Parent locked strictly before the leg.
      expect(firstParent).toBeLessThan(firstLeg);
    });

    it("debounces the net-worth recalc on the locked account, not the pre-lock snapshot", async () => {
      // A concurrent edit moved the row to a different account between the
      // pre-lock read and the lock. The balance reversal correctly uses
      // locked.accountId, so the debounce must too -- otherwise the account whose
      // balance actually changed never gets its snapshots recomputed. Before the
      // fix the debounce fired on the stale snapshot's account.
      transactionsRepository.findOne.mockResolvedValue({
        id: "tx-1",
        userId: "user-1",
        accountId: "account-stale",
        amount: -50,
        status: TransactionStatus.UNRECONCILED,
        isSplit: false,
        transactionDate: "2026-05-15",
        splits: [],
      });
      lockedRow = {
        id: "tx-1",
        userId: "user-1",
        accountId: "account-locked",
        amount: -50,
        status: TransactionStatus.UNRECONCILED,
        isSplit: false,
        transactionDate: "2026-05-15",
      };
      // parentSplit lookup -> none.
      mockQueryRunner.manager.findOne.mockResolvedValueOnce(null);

      await service.remove("user-1", "tx-1");

      // Balance reversed on the locked account...
      expect(accountsService.updateBalance).toHaveBeenCalledWith(
        "account-locked",
        50,
      );
      // ...and the debounce fires on the same locked account, never the stale one.
      expect(netWorthService.triggerDebouncedRecalc).toHaveBeenCalledWith(
        "account-locked",
        "user-1",
      );
      expect(netWorthService.triggerDebouncedRecalc).not.toHaveBeenCalledWith(
        "account-stale",
        "user-1",
      );
    });
  });

  describe("updateStatus", () => {
    const mockTx = {
      id: "tx-1",
      userId: "user-1",
      accountId: "account-1",
      amount: -50,
      status: TransactionStatus.UNRECONCILED,
      splits: [],
    };

    it("transitions from UNRECONCILED to VOID and reverts balance", async () => {
      transactionsRepository.findOne
        .mockResolvedValueOnce({ ...mockTx })
        .mockResolvedValueOnce({
          ...mockTx,
          status: TransactionStatus.VOID,
        });

      await service.updateStatus("user-1", "tx-1", TransactionStatus.VOID);

      expect(accountsService.updateBalance).toHaveBeenCalledWith(
        "account-1",
        50,
      );
    });

    it("transitions from VOID to UNRECONCILED and adds balance", async () => {
      transactionsRepository.findOne
        .mockResolvedValueOnce({
          ...mockTx,
          status: TransactionStatus.VOID,
        })
        .mockResolvedValueOnce({
          ...mockTx,
          status: TransactionStatus.UNRECONCILED,
        });

      await service.updateStatus(
        "user-1",
        "tx-1",
        TransactionStatus.UNRECONCILED,
      );

      expect(accountsService.updateBalance).toHaveBeenCalledWith(
        "account-1",
        -50,
      );
    });

    it("sets reconciled date when marking RECONCILED", async () => {
      transactionsRepository.findOne
        .mockResolvedValueOnce({ ...mockTx })
        .mockResolvedValueOnce({
          ...mockTx,
          status: TransactionStatus.RECONCILED,
        });

      await service.updateStatus(
        "user-1",
        "tx-1",
        TransactionStatus.RECONCILED,
      );

      expect(transactionsRepository.update).toHaveBeenCalledWith(
        "tx-1",
        expect.objectContaining({ reconciledDate: expect.any(String) }),
      );
    });
  });

  // Design decision 4 and P6 of docs/specs/provisional-amounts.md.
  describe("confirmAmount", () => {
    const provisionalLeg = {
      id: "tx-1",
      userId: "user-1",
      accountId: "account-1",
      amount: 80,
      currencyCode: "EUR",
      payeeName: "Transfer from Checking",
      isTransfer: true,
      linkedTransactionId: "tx-2",
      status: TransactionStatus.UNRECONCILED,
      amountIsProvisional: true,
      splits: [],
    };
    let history: { record: jest.Mock };

    beforeEach(() => {
      history = (service as any).actionHistoryService;
      history.record.mockClear();
    });

    it("clears the flag with one conditional write and moves no amount and no balance", async () => {
      transactionsRepository.findOne
        .mockResolvedValueOnce({ ...provisionalLeg })
        .mockResolvedValueOnce({
          ...provisionalLeg,
          amountIsProvisional: false,
        });
      transactionsRepository.update.mockResolvedValueOnce({ affected: 1 });

      const result = await service.confirmAmount("user-1", "tx-1");

      // Keyed on the owner and on the flag still being set: the refusal and
      // the write are the same statement.
      expect(transactionsRepository.update.mock.calls).toEqual([
        [
          { id: "tx-1", userId: "user-1", amountIsProvisional: true },
          { amountIsProvisional: false },
        ],
      ]);
      expect(accountsService.updateBalance).not.toHaveBeenCalled();
      expect(accountsService.recalculateCurrentBalance).not.toHaveBeenCalled();
      expect(result.amountIsProvisional).toBe(false);
      expect(result.amount).toBe(80);
    });

    it("records an undoable entry that holds the flag and nothing else", async () => {
      transactionsRepository.findOne.mockResolvedValue({ ...provisionalLeg });
      transactionsRepository.update.mockResolvedValueOnce({ affected: 1 });

      await service.confirmAmount("user-1", "tx-1");

      expect(history.record).toHaveBeenCalledTimes(1);
      expect(history.record).toHaveBeenCalledWith(
        "user-1",
        expect.objectContaining({
          entityType: "transaction",
          entityId: "tx-1",
          action: "update",
          // Undo restores exactly this; a snapshot of the amount would write
          // a stale figure back over a later transfer edit.
          // `confirmedLegAmount` is compared by the undo, never restored.
          beforeData: { amountIsProvisional: true, confirmedLegAmount: 80 },
          afterData: { amountIsProvisional: false, confirmedLegAmount: 80 },
          descriptionKey: "confirmedTransactionAmount",
          descriptionParams: expect.objectContaining({
            amountValue: 80,
            amountCurrency: "EUR",
          }),
        }),
      );
    });

    it("refuses a row that is not provisional, with no history entry", async () => {
      transactionsRepository.findOne.mockResolvedValue({
        ...provisionalLeg,
        amountIsProvisional: false,
      });
      // The conditional write matched nothing: confirmed already, or by a
      // concurrent request that won.
      transactionsRepository.update.mockResolvedValueOnce({ affected: 0 });

      await expect(service.confirmAmount("user-1", "tx-1")).rejects.toThrow(
        BadRequestException,
      );

      expect(history.record).not.toHaveBeenCalled();
      expect(accountsService.updateBalance).not.toHaveBeenCalled();
    });

    it("is a 404 for a row that is not the caller's or is gone, writing nothing", async () => {
      // The owner-scoped row lock finds nothing.
      transactionsRepository.findOne.mockResolvedValue(null);

      await expect(service.confirmAmount("user-2", "tx-1")).rejects.toThrow(
        NotFoundException,
      );

      expect(transactionsRepository.update).not.toHaveBeenCalled();
      expect(history.record).not.toHaveBeenCalled();
    });
  });

  describe("markCleared", () => {
    it("marks unreconciled transaction as cleared", async () => {
      const mockTx = {
        id: "tx-1",
        userId: "user-1",
        accountId: "account-1",
        amount: -50,
        status: TransactionStatus.UNRECONCILED,
        splits: [],
      };
      transactionsRepository.findOne.mockResolvedValue({ ...mockTx });

      await service.markCleared("user-1", "tx-1", true);

      expect(transactionsRepository.update).toHaveBeenCalledWith(
        "tx-1",
        expect.objectContaining({ status: TransactionStatus.CLEARED }),
      );
    });

    it("throws for reconciled transactions", async () => {
      transactionsRepository.findOne.mockResolvedValue({
        id: "tx-1",
        userId: "user-1",
        status: TransactionStatus.RECONCILED,
        splits: [],
      });

      await expect(service.markCleared("user-1", "tx-1", true)).rejects.toThrow(
        BadRequestException,
      );
    });

    it("throws for void transactions", async () => {
      transactionsRepository.findOne.mockResolvedValue({
        id: "tx-1",
        userId: "user-1",
        status: TransactionStatus.VOID,
        splits: [],
      });

      await expect(service.markCleared("user-1", "tx-1", true)).rejects.toThrow(
        BadRequestException,
      );
    });
  });

  describe("reconcile", () => {
    it("throws for already reconciled transactions", async () => {
      transactionsRepository.findOne.mockResolvedValue({
        id: "tx-1",
        userId: "user-1",
        status: TransactionStatus.RECONCILED,
        splits: [],
      });

      await expect(service.reconcile("user-1", "tx-1")).rejects.toThrow(
        "Transaction is already reconciled",
      );
    });

    it("throws for void transactions", async () => {
      transactionsRepository.findOne.mockResolvedValue({
        id: "tx-1",
        userId: "user-1",
        status: TransactionStatus.VOID,
        splits: [],
      });

      await expect(service.reconcile("user-1", "tx-1")).rejects.toThrow(
        "Cannot reconcile a void transaction",
      );
    });
  });

  describe("unreconcile", () => {
    it("throws for non-reconciled transactions", async () => {
      transactionsRepository.findOne.mockResolvedValue({
        id: "tx-1",
        userId: "user-1",
        status: TransactionStatus.UNRECONCILED,
        splits: [],
      });

      await expect(service.unreconcile("user-1", "tx-1")).rejects.toThrow(
        "Transaction is not reconciled",
      );
    });

    it("sets status to CLEARED and clears reconciled date", async () => {
      transactionsRepository.findOne.mockResolvedValue({
        id: "tx-1",
        userId: "user-1",
        status: TransactionStatus.RECONCILED,
        splits: [],
      });

      await service.unreconcile("user-1", "tx-1");

      expect(transactionsRepository.update).toHaveBeenCalledWith("tx-1", {
        status: TransactionStatus.CLEARED,
        reconciledDate: null,
      });
    });
  });

  describe("transfer wrapper tag gating (cross-owner)", () => {
    const ownLeg = { id: "own-leg", userId: "user-1" } as any;
    const foreignLeg = { id: "foreign-leg", userId: "owner-2" } as any;

    it("createTransfer applies tags to effective-user legs only", async () => {
      // `createTransfer` is now prepare -> write -> complete, so the seam the
      // tag gating sits behind is `completeTransfer`.
      jest
        .spyOn((service as any).transferService, "prepareTransfer")
        .mockResolvedValue({
          effectiveUserId: "user-1",
          realUserId: "user-1",
          dto: { tagIds: ["tag-1"] },
          fromOwnerId: "user-1",
          toOwnerId: "owner-2",
          hasForeignLeg: true,
        });
      jest
        .spyOn((service as any).transferService, "writeTransferLegs")
        .mockResolvedValue({
          savedFromId: "own-leg",
          savedToId: "foreign-leg",
        });
      jest
        .spyOn((service as any).transferService, "completeTransfer")
        .mockResolvedValue({
          fromTransaction: ownLeg,
          toTransaction: foreignLeg,
        });
      transactionsRepository.findOne.mockResolvedValue(ownLeg);

      const result = await service.createTransfer("user-1", {
        fromAccountId: "account-1",
        toAccountId: "account-2",
        transactionDate: "2026-01-15",
        amount: 200,
        fromCurrencyCode: "USD",
        tagIds: ["tag-1"],
      } as any);

      // Additive (a new transfer may already carry rule tags), on the
      // effective user's leg only.
      expect(tagsService.setTransactionTags).not.toHaveBeenCalled();
      expect(tagsService.addTransactionTags).toHaveBeenCalledTimes(1);
      expect(tagsService.addTransactionTags).toHaveBeenCalledWith(
        expect.anything(),
        "user-1",
        ["own-leg"],
        ["tag-1"],
      );
      // The foreign leg is passed through untouched, not re-fetched as user-1.
      expect(result.toTransaction).toBe(foreignLeg);
    });

    it("updateTransfer syncs tags to effective-user legs only", async () => {
      jest
        .spyOn((service as any).transferService, "updateTransfer")
        .mockResolvedValue({
          fromTransaction: ownLeg,
          toTransaction: foreignLeg,
        });
      transactionsRepository.findOne.mockResolvedValue(ownLeg);
      splitsRepository.findOne.mockResolvedValue(null);

      const result = await service.updateTransfer("user-1", "own-leg", {
        tagIds: ["tag-1"],
      } as any);

      expect(tagsService.setTransactionTags).toHaveBeenCalledTimes(1);
      expect(tagsService.setTransactionTags).toHaveBeenCalledWith(
        "own-leg",
        ["tag-1"],
        "user-1",
      );
      expect(result.toTransaction).toBe(foreignLeg);
    });
  });

  describe("createTransfer", () => {
    it("creates two linked transactions", async () => {
      const mockToAccount = {
        ...mockAccount,
        id: "account-2",
        name: "Savings",
      };
      accountsService.findOne
        .mockResolvedValueOnce(mockAccount)
        .mockResolvedValueOnce(mockToAccount);
      transactionsRepository.findOne
        .mockResolvedValueOnce({
          id: "tx-from",
          userId: "user-1",
          splits: [],
        })
        .mockResolvedValueOnce({
          id: "tx-to",
          userId: "user-1",
          splits: [],
        });
      transactionsRepository.save
        .mockResolvedValueOnce({ id: "tx-from" })
        .mockResolvedValueOnce({ id: "tx-to" });

      const result = await service.createTransfer("user-1", {
        fromAccountId: "account-1",
        toAccountId: "account-2",
        transactionDate: "2026-01-15",
        amount: 200,
        fromCurrencyCode: "USD",
      } as any);

      expect(result).toBeDefined();
      expect(accountsService.updateBalance).toHaveBeenCalledWith(
        "account-1",
        -200,
      );
      expect(accountsService.updateBalance).toHaveBeenCalledWith(
        "account-2",
        200,
      );
    });

    it("throws when source and destination are the same", async () => {
      await expect(
        service.createTransfer("user-1", {
          fromAccountId: "account-1",
          toAccountId: "account-1",
          transactionDate: "2026-01-15",
          amount: 200,
          fromCurrencyCode: "USD",
        } as any),
      ).rejects.toThrow("Source and destination accounts must be different");
    });

    it("throws when amount is negative", async () => {
      await expect(
        service.createTransfer("user-1", {
          fromAccountId: "account-1",
          toAccountId: "account-2",
          transactionDate: "2026-01-15",
          amount: -100,
          fromCurrencyCode: "USD",
        } as any),
      ).rejects.toThrow("Transfer amount must not be negative");
    });

    it("sets tags on both transfer transactions when tagIds provided", async () => {
      const toAccount = { ...mockAccount, id: "account-2", name: "Savings" };
      accountsService.findOne
        .mockResolvedValueOnce(mockAccount)
        .mockResolvedValueOnce(toAccount);
      transactionsRepository.findOne
        .mockResolvedValueOnce({
          id: "tx-from",
          userId: "user-1",
          splits: [],
        })
        .mockResolvedValueOnce({
          id: "tx-to",
          userId: "user-1",
          splits: [],
        })
        .mockResolvedValueOnce({
          id: "tx-from",
          userId: "user-1",
          splits: [],
          tags: [{ id: "tag-1" }],
        })
        .mockResolvedValueOnce({
          id: "tx-to",
          userId: "user-1",
          splits: [],
          tags: [{ id: "tag-1" }],
        });
      transactionsRepository.save
        .mockResolvedValueOnce({ id: "tx-from" })
        .mockResolvedValueOnce({ id: "tx-to" });

      await service.createTransfer("user-1", {
        fromAccountId: "account-1",
        toAccountId: "account-2",
        transactionDate: "2026-01-15",
        amount: 200,
        fromCurrencyCode: "USD",
        tagIds: ["tag-1"],
      } as any);

      // One additive call for both legs: explicit tags and the tags the
      // rules added inside the leg transaction end up as a union.
      expect(tagsService.setTransactionTags).not.toHaveBeenCalled();
      expect(tagsService.addTransactionTags).toHaveBeenCalledTimes(1);
      expect(tagsService.addTransactionTags).toHaveBeenCalledWith(
        expect.anything(),
        "user-1",
        ["tx-from", "tx-to"],
        ["tag-1"],
      );
    });

    it("does not set tags when tagIds is empty", async () => {
      const toAccount = { ...mockAccount, id: "account-2", name: "Savings" };
      accountsService.findOne
        .mockResolvedValueOnce(mockAccount)
        .mockResolvedValueOnce(toAccount);
      transactionsRepository.findOne
        .mockResolvedValueOnce({
          id: "tx-from",
          userId: "user-1",
          splits: [],
        })
        .mockResolvedValueOnce({
          id: "tx-to",
          userId: "user-1",
          splits: [],
        });
      transactionsRepository.save
        .mockResolvedValueOnce({ id: "tx-from" })
        .mockResolvedValueOnce({ id: "tx-to" });

      await service.createTransfer("user-1", {
        fromAccountId: "account-1",
        toAccountId: "account-2",
        transactionDate: "2026-01-15",
        amount: 200,
        fromCurrencyCode: "USD",
        tagIds: [],
      } as any);

      expect(tagsService.setTransactionTags).not.toHaveBeenCalled();
      expect(tagsService.addTransactionTags).not.toHaveBeenCalled();
    });
  });

  describe("getLinkedTransaction", () => {
    it("returns null for non-transfer transaction", async () => {
      transactionsRepository.findOne.mockResolvedValue({
        id: "tx-1",
        userId: "user-1",
        isTransfer: false,
        linkedTransactionId: null,
        splits: [],
      });

      const result = await service.getLinkedTransaction("user-1", "tx-1");

      expect(result).toBeNull();
    });
  });

  describe("removeTransfer", () => {
    it("throws when transaction is not a transfer", async () => {
      transactionsRepository.findOne.mockResolvedValue({
        id: "tx-1",
        userId: "user-1",
        isTransfer: false,
        splits: [],
      });

      await expect(service.removeTransfer("user-1", "tx-1")).rejects.toThrow(
        "Transaction is not a transfer",
      );
    });
  });

  describe("removeAny", () => {
    it("routes a transfer leg to removeTransfer (cascades both legs)", async () => {
      transactionsRepository.findOne.mockResolvedValue({
        id: "tx-from",
        userId: "user-1",
        isTransfer: true,
        linkedTransactionId: "tx-to",
        splits: [],
      });
      const removeTransferSpy = jest
        .spyOn(service, "removeTransfer")
        .mockResolvedValue([]);
      const removeSpy = jest.spyOn(service, "remove").mockResolvedValue([]);

      await service.removeAny("user-1", "tx-from");

      expect(removeTransferSpy).toHaveBeenCalledWith(
        "user-1",
        "tx-from",
        undefined,
      );
      expect(removeSpy).not.toHaveBeenCalled();
    });

    it("returns the ids the transfer delete removed", async () => {
      transactionsRepository.findOne.mockResolvedValue({
        id: "tx-from",
        userId: "user-1",
        isTransfer: true,
        linkedTransactionId: "tx-to",
      });
      jest
        .spyOn(service, "removeTransfer")
        .mockResolvedValue(["tx-from", "tx-to"]);

      await expect(
        service.removeAny("user-1", "tx-from", undefined, {
          reportRemoved: true,
        }),
      ).resolves.toEqual(["tx-from", "tx-to"]);
    });

    it("returns only the row itself for an unlinked row marked as a transfer", async () => {
      transactionsRepository.findOne.mockResolvedValue({
        id: "tx-from",
        userId: "user-1",
        isTransfer: true,
        linkedTransactionId: null,
      });
      jest.spyOn(service, "remove").mockResolvedValue(["tx-from"]);

      await expect(
        service.removeAny("user-1", "tx-from", undefined, {
          reportRemoved: true,
        }),
      ).resolves.toEqual(["tx-from"]);
    });

    it("passes the actor through to removeTransfer", async () => {
      transactionsRepository.findOne.mockResolvedValue({
        id: "tx-from",
        userId: "user-1",
        isTransfer: true,
        linkedTransactionId: "tx-to",
        splits: [],
      });
      const removeTransferSpy = jest
        .spyOn(service, "removeTransfer")
        .mockResolvedValue([]);
      const actor = { effectiveUserId: "user-1", realUserId: "user-2" };

      await service.removeAny("user-1", "tx-from", actor);

      expect(removeTransferSpy).toHaveBeenCalledWith(
        "user-1",
        "tx-from",
        actor,
      );
    });

    it("falls through to remove (not found) when the row is not visible", async () => {
      transactionsRepository.findOne.mockResolvedValue(null);
      const removeTransferSpy = jest
        .spyOn(service, "removeTransfer")
        .mockResolvedValue([]);
      const removeSpy = jest.spyOn(service, "remove").mockResolvedValue([]);

      await service.removeAny("user-1", "missing");

      expect(removeSpy).toHaveBeenCalledWith("user-1", "missing");
      expect(removeTransferSpy).not.toHaveBeenCalled();
    });

    it("routes a plain transaction to remove", async () => {
      transactionsRepository.findOne.mockResolvedValue({
        id: "tx-1",
        userId: "user-1",
        isTransfer: false,
        linkedTransactionId: null,
        splits: [],
      });
      const removeTransferSpy = jest
        .spyOn(service, "removeTransfer")
        .mockResolvedValue([]);
      const removeSpy = jest.spyOn(service, "remove").mockResolvedValue([]);

      await service.removeAny("user-1", "tx-1");

      expect(removeSpy).toHaveBeenCalledWith("user-1", "tx-1");
      expect(removeTransferSpy).not.toHaveBeenCalled();
    });
  });

  // ========================================================================
  // Additional coverage tests
  // ========================================================================

  describe("findAll", () => {
    const createMockQueryBuilder = (overrides?: Record<string, jest.Mock>) => {
      const mockQb: Record<string, jest.Mock> = {} as Record<string, jest.Mock>;
      const executeBrackets = (condition: unknown) => {
        if (condition instanceof Brackets) {
          (condition as any).whereFactory(mockQb);
        }
      };
      Object.assign(mockQb, {
        leftJoinAndSelect: jest.fn().mockReturnValue(mockQb),
        leftJoin: jest.fn().mockReturnValue(mockQb),
        where: jest.fn().mockImplementation((condition: unknown) => {
          executeBrackets(condition);
          return mockQb;
        }),
        andWhere: jest.fn().mockImplementation((condition: unknown) => {
          executeBrackets(condition);
          return mockQb;
        }),
        orWhere: jest.fn().mockImplementation((condition: unknown) => {
          executeBrackets(condition);
          return mockQb;
        }),
        orderBy: jest.fn().mockReturnValue(mockQb),
        addOrderBy: jest.fn().mockReturnValue(mockQb),
        skip: jest.fn().mockReturnValue(mockQb),
        take: jest.fn().mockReturnValue(mockQb),
        select: jest.fn().mockReturnValue(mockQb),
        addSelect: jest.fn().mockReturnValue(mockQb),
        groupBy: jest.fn().mockReturnValue(mockQb),
        setParameter: jest.fn().mockReturnValue(mockQb),
        getMany: jest.fn().mockResolvedValue([]),
        getManyAndCount: jest.fn().mockResolvedValue([[], 0]),
        getCount: jest.fn().mockResolvedValue(0),
        getRawMany: jest.fn().mockResolvedValue([]),
        getRawOne: jest.fn().mockResolvedValue(null),
        getQuery: jest.fn().mockReturnValue("SELECT 1"),
        getParameters: jest.fn().mockReturnValue({}),
        limit: jest.fn().mockReturnValue(mockQb),
        offset: jest.fn().mockReturnValue(mockQb),
        // Embedding one query in another (the register's filtered id set) is
        // now an ordinary shape here, not a per-test override.
        setParameters: jest.fn().mockReturnValue(mockQb),
        update: jest.fn().mockReturnValue(mockQb),
        set: jest.fn().mockReturnValue(mockQb),
        execute: jest.fn().mockResolvedValue({ affected: 0 }),
        ...overrides,
      });
      return mockQb;
    };

    describe("findRegisterExportRows", () => {
      const listing = {
        accountIds: ["acc-1"],
        startDate: "2026-01-01",
        statuses: [TransactionStatus.CLEARED],
        includeInvestmentBrokerage: false,
        sortBy: "date" as const,
        sortDirection: "DESC" as const,
        jointAccountIds: [],
      };

      it("reads the filtered register in one statement, with no page, count or balance work", async () => {
        const rows = [{ id: "tx-1" }, { id: "tx-2" }, { id: "tx-3" }];
        const mockQb = createMockQueryBuilder();
        mockQb.getMany.mockResolvedValue(rows);
        transactionsRepository.createQueryBuilder.mockReturnValue(mockQb);

        const result = await service.findRegisterExportRows("user-1", listing);

        expect(result).toBe(rows);
        // The listing query alone: no running-balance sums, no rate index.
        expect(transactionsRepository.createQueryBuilder).toHaveBeenCalledTimes(
          1,
        );
        expect(mockQb.getMany).toHaveBeenCalledTimes(1);
        expect(mockQb.getManyAndCount).not.toHaveBeenCalled();
        expect(mockQb.getCount).not.toHaveBeenCalled();
        expect(mockQb.skip).not.toHaveBeenCalled();
        expect(mockQb.take).not.toHaveBeenCalled();
        expect(investmentTxRepository.find).not.toHaveBeenCalled();
      });

      it("applies the register's filters and order, as the paged list does", async () => {
        const mockQb = createMockQueryBuilder();
        transactionsRepository.createQueryBuilder.mockReturnValue(mockQb);

        await service.findRegisterExportRows("user-1", listing);

        expect(mockQb.andWhere).toHaveBeenCalledWith(
          "transaction.accountId IN (:...accountIds)",
          { accountIds: ["acc-1"] },
        );
        expect(mockQb.andWhere).toHaveBeenCalledWith(
          "transaction.transactionDate >= :startDate",
          { startDate: "2026-01-01" },
        );
        expect(mockQb.andWhere).toHaveBeenCalledWith(
          "transaction.status IN (:...regStatuses)",
          { regStatuses: [TransactionStatus.CLEARED] },
        );
        expect(mockQb.orderBy).toHaveBeenCalledWith(
          "transaction.transactionDate",
          "DESC",
          undefined,
        );
        expect(mockQb.addOrderBy).toHaveBeenCalledWith(
          "transaction.id",
          "DESC",
        );
      });
    });

    it("returns empty paginated result with defaults", async () => {
      const mockQb = createMockQueryBuilder();
      mockQb.getManyAndCount.mockResolvedValue([[], 0]);
      transactionsRepository.createQueryBuilder.mockReturnValue(mockQb);
      investmentTxRepository.find.mockResolvedValue([]);

      const result = await service.findAll("user-1");

      expect(result).toEqual({
        data: [],
        pagination: {
          page: 1,
          limit: 50,
          total: 0,
          totalPages: 0,
          hasMore: false,
        },
        startingBalance: undefined,
      });
    });

    it("filters by originalCurrencyCodes when provided", async () => {
      const mockQb = createMockQueryBuilder();
      mockQb.getManyAndCount.mockResolvedValue([[], 0]);
      transactionsRepository.createQueryBuilder.mockReturnValue(mockQb);
      investmentTxRepository.find.mockResolvedValue([]);

      await service.findAll(
        "user-1",
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        1,
        50,
        false,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        "date",
        "DESC",
        undefined,
        ["EUR", "GBP"],
      );

      expect(mockQb.andWhere).toHaveBeenCalledWith(
        "transaction.original_currency_code IN (:...regCurrencies)",
        { regCurrencies: ["EUR", "GBP"] },
      );
    });

    it("filters by externalId on the listing and on the rows its balance is summed over", async () => {
      const mockQb = createMockQueryBuilder();
      mockQb.getManyAndCount.mockResolvedValue([
        [
          {
            id: "tx-1",
            userId: "user-1",
            accountId: "account-1",
            amount: -50,
            status: TransactionStatus.UNRECONCILED,
            splits: [],
          },
        ],
        1,
      ]);
      const idsQb = createMockQueryBuilder();
      const totalSumQb = createMockQueryBuilder({
        setParameters: jest.fn().mockReturnThis(),
      });
      totalSumQb.getRawOne.mockResolvedValue({ totalSum: -50 });
      transactionsRepository.createQueryBuilder
        .mockReturnValueOnce(mockQb)
        .mockReturnValueOnce(idsQb)
        .mockReturnValueOnce(totalSumQb);
      investmentTxRepository.find.mockResolvedValue([]);

      const result = await service.findAll(
        "user-1",
        ["account-1"],
        undefined,
        undefined,
        undefined,
        undefined,
        1,
        50,
        false,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        "date",
        "DESC",
        undefined,
        undefined,
        undefined,
        [],
        "bank-row-1",
      );

      expect(mockQb.andWhere).toHaveBeenCalledWith(
        "transaction.externalId = :externalId",
        { externalId: "bank-row-1" },
      );
      // A content filter: the balance is summed over the matched rows only,
      // so the subquery naming them must carry the same predicate.
      expect(idsQb.andWhere).toHaveBeenCalledWith(
        "bf.externalId = :bfExternalId",
        { bfExternalId: "bank-row-1" },
      );
      expect(result.startingBalance).toBe(-50);
    });

    const findAllWith = (
      overrides: Partial<{ hasAttachments: boolean }>,
      mockQb: Record<string, jest.Mock>,
    ) => {
      transactionsRepository.createQueryBuilder.mockReturnValue(mockQb);
      investmentTxRepository.find.mockResolvedValue([]);
      return service.findAll(
        "user-1",
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        1,
        50,
        false,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        "date",
        "DESC",
        undefined,
        undefined,
        overrides.hasAttachments,
      );
    };

    it("filters to transactions that have attachments (EXISTS)", async () => {
      const mockQb = createMockQueryBuilder();
      mockQb.getManyAndCount.mockResolvedValue([[], 0]);
      await findAllWith({ hasAttachments: true }, mockQb);

      expect(mockQb.andWhere).toHaveBeenCalledWith(
        expect.stringContaining(
          "EXISTS (SELECT 1 FROM transaction_attachments",
        ),
      );
      expect(mockQb.andWhere).not.toHaveBeenCalledWith(
        expect.stringContaining("NOT EXISTS"),
      );
    });

    // A receipt on the row's warranty is one of the row's attachments (the
    // maintainer's ruling, attachment-parent.ts), so the filter reaches it
    // through the shared fragment rather than the row's own column alone.
    it.each([true, false])(
      "reaches the linked warranties' documents when hasAttachments is %s",
      async (hasAttachments) => {
        const mockQb = createMockQueryBuilder();
        mockQb.getManyAndCount.mockResolvedValue([[], 0]);
        await findAllWith({ hasAttachments }, mockQb);

        expect(mockQb.andWhere).toHaveBeenCalledWith(
          expect.stringContaining(
            attachmentReachableFromTransactionSql("regTa", "transaction.id"),
          ),
        );
      },
    );

    it("filters to transactions without attachments (NOT EXISTS)", async () => {
      const mockQb = createMockQueryBuilder();
      mockQb.getManyAndCount.mockResolvedValue([[], 0]);
      await findAllWith({ hasAttachments: false }, mockQb);

      expect(mockQb.andWhere).toHaveBeenCalledWith(
        expect.stringContaining(
          "NOT EXISTS (SELECT 1 FROM transaction_attachments",
        ),
      );
    });

    // "No attachments" must not be false because a scan pair's hidden original
    // is still there behind the visible row the user deleted -- and the
    // has-attachments side must not match on one either.
    it.each([
      { hasAttachments: true, label: "EXISTS" },
      { hasAttachments: false, label: "NOT EXISTS" },
    ])(
      "restricts the $label attachment filter to visible attachments",
      async ({ hasAttachments }) => {
        const mockQb = createMockQueryBuilder();
        mockQb.getManyAndCount.mockResolvedValue([[], 0]);
        await findAllWith({ hasAttachments }, mockQb);

        expect(mockQb.andWhere).toHaveBeenCalledWith(
          expect.stringContaining(primaryAttachmentSql("regTa")),
        );
      },
    );

    it("does not filter by attachments when unspecified", async () => {
      const mockQb = createMockQueryBuilder();
      mockQb.getManyAndCount.mockResolvedValue([[], 0]);
      await findAllWith({}, mockQb);

      expect(mockQb.andWhere).not.toHaveBeenCalledWith(
        expect.stringContaining("transaction_attachments"),
      );
    });

    it("annotates each transaction with its attachment count", async () => {
      const mockQb = createMockQueryBuilder();
      mockQb.getManyAndCount.mockResolvedValue([
        [
          { id: "tx-1", isCleared: false, isReconciled: false, isVoid: false },
          { id: "tx-2", isCleared: false, isReconciled: false, isVoid: false },
        ],
        2,
      ]);
      transactionsRepository.createQueryBuilder.mockReturnValue(mockQb);
      investmentTxRepository.find.mockResolvedValue([]);
      const countQb = {
        leftJoin: jest.fn().mockReturnThis(),
        select: jest.fn().mockReturnThis(),
        addSelect: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        groupBy: jest.fn().mockReturnThis(),
        getRawMany: jest
          .fn()
          .mockResolvedValue([{ transactionId: "tx-1", count: "3" }]),
      };
      attachmentsRepository.createQueryBuilder.mockReturnValue(countQb);

      const result = await service.findAll("user-1");

      expect(result.data[0].attachmentCount).toBe(3);
      expect(result.data[1].attachmentCount).toBe(0);
      // The paperclip counts what the attachments list shows, and that list
      // hides a scan pair's original -- so the count is restricted to primaries
      // through the shared predicate.
      expect(countQb.andWhere).toHaveBeenCalledWith(primaryAttachmentSql("ta"));
      // ... and that list carries the documents of every warranty linked to
      // the row (the maintainer's ruling), so each attachment is keyed by the
      // transaction it is reached from, own or through its warranty, in one
      // grouped query over the page's ids.
      const reachedFrom = reachedTransactionIdSql("ta", "w");
      expect(countQb.leftJoin).toHaveBeenCalledWith(
        Warranty,
        "w",
        reachingWarrantyJoinSql("ta", "w"),
      );
      expect(countQb.select).toHaveBeenCalledWith(reachedFrom, "transactionId");
      expect(countQb.where).toHaveBeenCalledWith(
        `${reachedFrom} IN (:...transactionIds)`,
        { transactionIds: ["tx-1", "tx-2"] },
      );
      expect(countQb.groupBy).toHaveBeenCalledWith(reachedFrom);
      expect(attachmentsRepository.createQueryBuilder).toHaveBeenCalledTimes(1);
    });

    it("annotates each transaction with its unarchived warranty count", async () => {
      const mockQb = createMockQueryBuilder();
      mockQb.getManyAndCount.mockResolvedValue([
        [
          { id: "tx-1", isCleared: false, isReconciled: false, isVoid: false },
          { id: "tx-2", isCleared: false, isReconciled: false, isVoid: false },
        ],
        2,
      ]);
      transactionsRepository.createQueryBuilder.mockReturnValue(mockQb);
      investmentTxRepository.find.mockResolvedValue([]);
      const warrantyQb = {
        select: jest.fn().mockReturnThis(),
        addSelect: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        groupBy: jest.fn().mockReturnThis(),
        getRawMany: jest
          .fn()
          .mockResolvedValue([{ transactionId: "tx-2", count: "2" }]),
      };
      warrantiesRepository.createQueryBuilder.mockReturnValue(warrantyQb);

      const result = await service.findAll("user-1");

      expect(result.data[0].warrantyCount).toBe(0);
      expect(result.data[1].warrantyCount).toBe(2);
      // One grouped count over the page's ids, never one query per row, and
      // an archived warranty is not on the badge.
      expect(warrantiesRepository.createQueryBuilder).toHaveBeenCalledTimes(1);
      expect(warrantyQb.where).toHaveBeenCalledWith(
        "w.transactionId IN (:...transactionIds)",
        { transactionIds: ["tx-1", "tx-2"] },
      );
      expect(warrantyQb.andWhere).toHaveBeenCalledWith("w.archivedAt IS NULL");
      expect(warrantyQb.groupBy).toHaveBeenCalledWith("w.transactionId");
      // The warranty count never borrows the attachment count's rows.
      expect(result.data[1].attachmentCount).toBe(0);
    });

    describe("delivery summary", () => {
      const page = async (raw: Record<string, string>[]) => {
        const mockQb = createMockQueryBuilder();
        mockQb.getManyAndCount.mockResolvedValue([
          [
            {
              id: "tx-1",
              isCleared: false,
              isReconciled: false,
              isVoid: false,
            },
            {
              id: "tx-2",
              isCleared: false,
              isReconciled: false,
              isVoid: false,
            },
          ],
          2,
        ]);
        transactionsRepository.createQueryBuilder.mockReturnValue(mockQb);
        investmentTxRepository.find.mockResolvedValue([]);
        const qb = {
          select: jest.fn().mockReturnThis(),
          addSelect: jest.fn().mockReturnThis(),
          where: jest.fn().mockReturnThis(),
          setParameters: jest.fn().mockReturnThis(),
          groupBy: jest.fn().mockReturnThis(),
          getRawMany: jest.fn().mockResolvedValue(raw),
        };
        deliveriesRepository.createQueryBuilder.mockReturnValue(qb);
        const result = await service.findAll("user-1");
        return { result, qb };
      };

      it("reports no status and zero counts for rows without deliveries", async () => {
        const { result } = await page([]);

        for (const row of result.data) {
          expect(row.deliveryStatus).toBeNull();
          expect(row.deliveryCount).toBe(0);
          expect(row.deliveryDeliveredCount).toBe(0);
        }
      });

      it("reports a single delivery's status", async () => {
        const { result } = await page([
          { transactionId: "tx-2", shownRank: "4", count: "1", finished: "0" },
        ]);

        expect(result.data[0].deliveryStatus).toBeNull();
        expect(result.data[1]).toMatchObject({
          deliveryStatus: "in_transit",
          deliveryCount: 1,
          deliveryDeliveredCount: 0,
        });
      });

      // The rank itself is computed by the database: which delivery it is is
      // asserted in deliveries.integration.spec.ts.
      it("names the status at the rank the database answers and counts the finished ones", async () => {
        const { result, qb } = await page([
          // One delivered (6) and one ready_for_pickup (7): the open one, 7.
          { transactionId: "tx-1", shownRank: "7", count: "2", finished: "1" },
        ]);

        expect(result.data[0]).toMatchObject({
          deliveryStatus: "ready_for_pickup",
          deliveryCount: 2,
          deliveryDeliveredCount: 1,
        });
        // One grouped query over the page's ids, ranked by the one list.
        expect(deliveriesRepository.createQueryBuilder).toHaveBeenCalledTimes(
          1,
        );
        expect(qb.where).toHaveBeenCalledWith(
          "d.transactionId IN (:...transactionIds)",
          { transactionIds: ["tx-1", "tx-2"] },
        );
        expect(qb.setParameters).toHaveBeenCalledWith({
          deliveryStatuses: [...DELIVERY_STATUSES],
          finishedStatuses: [...FINISHED_STATUSES],
        });
        expect(qb.groupBy).toHaveBeenCalledWith("d.transactionId");
      });
    });

    it("reports warrantyCount 0 on every row of a page without warranties", async () => {
      const mockQb = createMockQueryBuilder();
      mockQb.getManyAndCount.mockResolvedValue([
        [{ id: "tx-1", isCleared: false, isReconciled: false, isVoid: false }],
        1,
      ]);
      transactionsRepository.createQueryBuilder.mockReturnValue(mockQb);
      investmentTxRepository.find.mockResolvedValue([]);

      const result = await service.findAll("user-1");

      expect(result.data[0].warrantyCount).toBe(0);
    });

    it("reads no warranty counts for an empty page", async () => {
      const mockQb = createMockQueryBuilder();
      mockQb.getManyAndCount.mockResolvedValue([[], 0]);
      transactionsRepository.createQueryBuilder.mockReturnValue(mockQb);

      await service.findAll("user-1");

      // `IN ()` is a syntax error; the enrichment skips the query instead.
      expect(warrantiesRepository.createQueryBuilder).not.toHaveBeenCalled();
    });

    it("applies pagination with page and limit", async () => {
      const mockQb = createMockQueryBuilder();
      mockQb.getManyAndCount.mockResolvedValue([[], 0]);
      transactionsRepository.createQueryBuilder.mockReturnValue(mockQb);
      investmentTxRepository.find.mockResolvedValue([]);

      await service.findAll(
        "user-1",
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        3,
        25,
      );

      expect(mockQb.skip).toHaveBeenCalledWith(50); // (3-1) * 25
      expect(mockQb.take).toHaveBeenCalledWith(25);
    });

    it("clamps page to minimum 1 and limit to minimum 1", async () => {
      const mockQb = createMockQueryBuilder();
      mockQb.getManyAndCount.mockResolvedValue([[], 0]);
      transactionsRepository.createQueryBuilder.mockReturnValue(mockQb);
      investmentTxRepository.find.mockResolvedValue([]);

      await service.findAll(
        "user-1",
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        -5,
        -10,
      );

      expect(mockQb.skip).toHaveBeenCalledWith(0); // (max(1,-5) - 1) * max(1,-10) = 0
      expect(mockQb.take).toHaveBeenCalledWith(1);
    });

    it("serves the caller's page size past the old 200 cap (#2993)", async () => {
      const mockQb = createMockQueryBuilder();
      mockQb.getManyAndCount.mockResolvedValue([[], 0]);
      transactionsRepository.createQueryBuilder.mockReturnValue(mockQb);
      investmentTxRepository.find.mockResolvedValue([]);

      await service.findAll(
        "user-1",
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        1,
        5000,
      );

      expect(mockQb.take).toHaveBeenCalledWith(5000);
    });

    it("clamps a page size past the ceiling to PAGINATION_MAX_LIMIT", async () => {
      const mockQb = createMockQueryBuilder();
      mockQb.getManyAndCount.mockResolvedValue([[], 0]);
      transactionsRepository.createQueryBuilder.mockReturnValue(mockQb);
      investmentTxRepository.find.mockResolvedValue([]);

      await service.findAll(
        "user-1",
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        1,
        PAGINATION_MAX_LIMIT + 1,
      );

      expect(mockQb.take).toHaveBeenCalledWith(PAGINATION_MAX_LIMIT);
    });

    it("filters by accountIds", async () => {
      const mockQb = createMockQueryBuilder();
      mockQb.getManyAndCount.mockResolvedValue([[], 0]);
      transactionsRepository.createQueryBuilder.mockReturnValue(mockQb);
      investmentTxRepository.find.mockResolvedValue([]);

      await service.findAll("user-1", ["acc-1", "acc-2"]);

      expect(mockQb.andWhere).toHaveBeenCalledWith(
        "transaction.accountId IN (:...accountIds)",
        { accountIds: ["acc-1", "acc-2"] },
      );
    });

    it("filters by startDate and endDate", async () => {
      const mockQb = createMockQueryBuilder();
      mockQb.getManyAndCount.mockResolvedValue([[], 0]);
      transactionsRepository.createQueryBuilder.mockReturnValue(mockQb);
      investmentTxRepository.find.mockResolvedValue([]);

      await service.findAll("user-1", undefined, "2026-01-01", "2026-12-31");

      expect(mockQb.andWhere).toHaveBeenCalledWith(
        "transaction.transactionDate >= :startDate",
        { startDate: "2026-01-01" },
      );
      expect(mockQb.andWhere).toHaveBeenCalledWith(
        "transaction.transactionDate <= :endDate",
        { endDate: "2026-12-31" },
      );
    });

    it("filters by regular categoryIds including children", async () => {
      const mockQb = createMockQueryBuilder();
      mockQb.getManyAndCount.mockResolvedValue([[], 0]);
      transactionsRepository.createQueryBuilder.mockReturnValue(mockQb);
      investmentTxRepository.find.mockResolvedValue([]);
      categoriesRepository.find.mockResolvedValue([
        { id: "cat-1", parentId: null },
        { id: "cat-1-child", parentId: "cat-1" },
      ]);

      await service.findAll("user-1", undefined, undefined, undefined, [
        "cat-1",
      ]);

      expect(categoriesRepository.find).toHaveBeenCalled();
      // Category IDs are now passed inline via Brackets
      expect(mockQb.where).toHaveBeenCalledWith(
        "transaction.categoryId = ANY(:filterCategoryIds)",
        {
          filterCategoryIds: expect.arrayContaining(["cat-1", "cat-1-child"]),
        },
      );
    });

    it("filters on main splits alias for category filtering so non-matching splits are excluded", async () => {
      const mockQb = createMockQueryBuilder();
      mockQb.getManyAndCount.mockResolvedValue([[], 0]);
      transactionsRepository.createQueryBuilder.mockReturnValue(mockQb);
      investmentTxRepository.find.mockResolvedValue([]);
      categoriesRepository.find.mockResolvedValue([
        { id: "cat-1", parentId: null },
      ]);

      await service.findAll("user-1", undefined, undefined, undefined, [
        "cat-1",
      ]);

      // Should NOT use a separate filterSplits alias -- filter directly on
      // the main "splits" alias so non-matching split rows are excluded from
      // hydration, enabling the frontend to detect partial amounts.
      expect(mockQb.leftJoin).not.toHaveBeenCalledWith(
        "transaction.splits",
        "filterSplits",
      );
      // The WHERE condition should reference splits.categoryId (main alias)
      expect(mockQb.orWhere).toHaveBeenCalledWith(
        expect.stringContaining("splits.categoryId"),
      );
    });

    it("handles 'uncategorized' special category filter", async () => {
      const mockQb = createMockQueryBuilder();
      mockQb.getManyAndCount.mockResolvedValue([[], 0]);
      transactionsRepository.createQueryBuilder.mockReturnValue(mockQb);
      investmentTxRepository.find.mockResolvedValue([]);

      await service.findAll("user-1", undefined, undefined, undefined, [
        "uncategorized",
      ]);

      // Uncategorized condition is now inside a Brackets callback
      expect(mockQb.andWhere).toHaveBeenCalledWith(expect.any(Brackets));
      expect(mockQb.where).toHaveBeenCalledWith(
        expect.stringContaining("transaction.categoryId IS NULL"),
      );
      // Split transactions with an uncategorised, non-transfer split line are
      // also matched so the list agrees with the account-detail breakdown.
      expect(mockQb.orWhere).toHaveBeenCalledWith(
        expect.stringContaining(
          "transaction.isSplit = true AND transaction.isTransfer = false AND splits.categoryId IS NULL AND splits.transferAccountId IS NULL",
        ),
      );
      // An investment line embedded in a split has no category by definition,
      // so it is not what "uncategorised" means (issue #1257).
      expect(mockQb.orWhere).toHaveBeenCalledWith(
        expect.stringContaining("its.transaction_split_id = splits.id"),
      );
    });

    it("handles 'transfer' special category filter", async () => {
      const mockQb = createMockQueryBuilder();
      mockQb.getManyAndCount.mockResolvedValue([[], 0]);
      transactionsRepository.createQueryBuilder.mockReturnValue(mockQb);
      investmentTxRepository.find.mockResolvedValue([]);

      await service.findAll("user-1", undefined, undefined, undefined, [
        "transfer",
      ]);

      // Transfer condition is now inside a Brackets callback
      expect(mockQb.andWhere).toHaveBeenCalledWith(expect.any(Brackets));
      expect(mockQb.where).toHaveBeenCalledWith(
        "(transaction.isTransfer = true OR splits.transferAccountId IS NOT NULL)",
      );
    });

    it("handles combined uncategorized + transfer + regular category filters", async () => {
      const mockQb = createMockQueryBuilder();
      mockQb.getManyAndCount.mockResolvedValue([[], 0]);
      transactionsRepository.createQueryBuilder.mockReturnValue(mockQb);
      investmentTxRepository.find.mockResolvedValue([]);
      categoriesRepository.find.mockResolvedValue([
        { id: "cat-1", parentId: null },
      ]);

      await service.findAll("user-1", undefined, undefined, undefined, [
        "uncategorized",
        "transfer",
        "cat-1",
      ]);

      // All three conditions are combined via Brackets
      expect(mockQb.andWhere).toHaveBeenCalledWith(expect.any(Brackets));
      expect(mockQb.where).toHaveBeenCalledWith(
        expect.stringContaining("transaction.categoryId IS NULL"),
      );
      expect(mockQb.orWhere).toHaveBeenCalledWith(
        "(transaction.isTransfer = true OR splits.transferAccountId IS NOT NULL)",
      );
    });

    it("filters by payeeIds", async () => {
      const mockQb = createMockQueryBuilder();
      mockQb.getManyAndCount.mockResolvedValue([[], 0]);
      transactionsRepository.createQueryBuilder.mockReturnValue(mockQb);
      investmentTxRepository.find.mockResolvedValue([]);

      await service.findAll(
        "user-1",
        undefined,
        undefined,
        undefined,
        undefined,
        ["payee-1"],
      );

      expect(mockQb.andWhere).toHaveBeenCalledWith(
        "transaction.payeeId = ANY(:payeeFilterInclude)",
        { payeeFilterInclude: ["payee-1"] },
      );
    });

    it("filters by search text", async () => {
      const mockQb = createMockQueryBuilder();
      mockQb.getManyAndCount.mockResolvedValue([[], 0]);
      transactionsRepository.createQueryBuilder.mockReturnValue(mockQb);
      investmentTxRepository.find.mockResolvedValue([]);

      await service.findAll(
        "user-1",
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        1,
        50,
        false,
        "groceries",
      );

      expect(mockQb.andWhere).toHaveBeenCalledWith(
        ...expectedSearch("groceries", {
          transaction: "transaction",
          splits: "splits",
        }),
      );
    });

    it("interprets an amount typed in the user's locale format", async () => {
      const mockQb = createMockQueryBuilder();
      mockQb.getManyAndCount.mockResolvedValue([[], 0]);
      transactionsRepository.createQueryBuilder.mockReturnValue(mockQb);
      investmentTxRepository.find.mockResolvedValue([]);
      // de-DE: "." thousands, "," decimal -> "1.234,56" means 1234.56.
      userPreferenceRepository.findOne.mockResolvedValue({
        numberFormat: "de-DE",
        dateFormat: "DD.MM.YYYY",
      });

      await service.findAll(
        "user-1",
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        1,
        50,
        false,
        "1.234,56",
      );

      expect(mockQb.andWhere).toHaveBeenCalledWith(
        ...expectedSearch(
          "1.234,56",
          { transaction: "transaction", splits: "splits" },
          { numberFormat: "de-DE", dateFormat: "DD.MM.YYYY" },
        ),
      );
    });

    it("interprets a date typed in the user's display format", async () => {
      const mockQb = createMockQueryBuilder();
      mockQb.getManyAndCount.mockResolvedValue([[], 0]);
      transactionsRepository.createQueryBuilder.mockReturnValue(mockQb);
      investmentTxRepository.find.mockResolvedValue([]);
      userPreferenceRepository.findOne.mockResolvedValue({
        numberFormat: "de-DE",
        dateFormat: "DD.MM.YYYY",
      });

      await service.findAll(
        "user-1",
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        1,
        50,
        false,
        "02.07.2026",
      );

      expect(mockQb.andWhere).toHaveBeenCalledWith(
        ...expectedSearch(
          "02.07.2026",
          { transaction: "transaction", splits: "splits" },
          { numberFormat: "de-DE", dateFormat: "DD.MM.YYYY" },
        ),
      );
    });

    it("echoes how the search was read beside the rows", async () => {
      const mockQb = createMockQueryBuilder();
      mockQb.getManyAndCount.mockResolvedValue([[], 0]);
      transactionsRepository.createQueryBuilder.mockReturnValue(mockQb);
      investmentTxRepository.find.mockResolvedValue([]);

      const result = await service.findAll(
        "user-1",
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        1,
        50,
        false,
        "#10 status:pending",
      );

      expect(result.searchInterpretation).toEqual({
        terms: [
          {
            field: "ref",
            op: "exact",
            value: "10",
            negated: false,
            raw: "#10",
          },
          {
            field: "any",
            op: "contains",
            value: "status:pending",
            negated: false,
            raw: "status:pending",
            ignored: "malformed",
          },
        ],
      });
    });

    it("ignores empty/whitespace-only search", async () => {
      const mockQb = createMockQueryBuilder();
      mockQb.getManyAndCount.mockResolvedValue([[], 0]);
      transactionsRepository.createQueryBuilder.mockReturnValue(mockQb);
      investmentTxRepository.find.mockResolvedValue([]);

      const result = await service.findAll(
        "user-1",
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        1,
        50,
        false,
        "   ",
      );

      // No search was sent, so there is nothing to echo.
      expect(result).not.toHaveProperty("searchInterpretation");

      // search ILIKE should not be called for whitespace-only
      const searchCalls = mockQb.andWhere.mock.calls.filter(
        (call: any[]) =>
          typeof call[0] === "string" && call[0].includes("ILIKE"),
      );
      expect(searchCalls.length).toBe(0);
    });

    it("excludes investment brokerage accounts by default", async () => {
      const mockQb = createMockQueryBuilder();
      mockQb.getManyAndCount.mockResolvedValue([[], 0]);
      transactionsRepository.createQueryBuilder.mockReturnValue(mockQb);
      investmentTxRepository.find.mockResolvedValue([]);

      await service.findAll("user-1");

      expect(mockQb.andWhere).toHaveBeenCalledWith(
        "(account.accountSubType IS NULL OR account.accountSubType != 'INVESTMENT_BROKERAGE')",
      );
    });

    it("filters by reconciliation statuses when provided", async () => {
      const mockQb = createMockQueryBuilder();
      mockQb.getManyAndCount.mockResolvedValue([[], 0]);
      transactionsRepository.createQueryBuilder.mockReturnValue(mockQb);
      investmentTxRepository.find.mockResolvedValue([]);

      await service.findAll(
        "user-1",
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        1,
        50,
        false,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        [TransactionStatus.UNRECONCILED, TransactionStatus.CLEARED],
      );

      expect(mockQb.andWhere).toHaveBeenCalledWith(
        "transaction.status IN (:...regStatuses)",
        {
          regStatuses: [
            TransactionStatus.UNRECONCILED,
            TransactionStatus.CLEARED,
          ],
        },
      );
    });

    it("does not apply status filter when statuses is empty", async () => {
      const mockQb = createMockQueryBuilder();
      mockQb.getManyAndCount.mockResolvedValue([[], 0]);
      transactionsRepository.createQueryBuilder.mockReturnValue(mockQb);
      investmentTxRepository.find.mockResolvedValue([]);

      await service.findAll(
        "user-1",
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        1,
        50,
        false,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        [],
      );

      const statusCalls = mockQb.andWhere.mock.calls.filter(
        (call: any[]) =>
          typeof call[0] === "string" && call[0].includes("transaction.status"),
      );
      expect(statusCalls.length).toBe(0);
    });

    it("includes investment brokerage accounts when requested", async () => {
      const mockQb = createMockQueryBuilder();
      mockQb.getManyAndCount.mockResolvedValue([[], 0]);
      transactionsRepository.createQueryBuilder.mockReturnValue(mockQb);
      investmentTxRepository.find.mockResolvedValue([]);

      await service.findAll(
        "user-1",
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        1,
        50,
        true,
      );

      const investmentCalls = mockQb.andWhere.mock.calls.filter(
        (call: any[]) =>
          typeof call[0] === "string" &&
          call[0].includes("INVESTMENT_BROKERAGE"),
      );
      expect(investmentCalls.length).toBe(0);
    });

    it("enriches transactions with linked investment transaction IDs", async () => {
      const mockTx = {
        id: "tx-1",
        userId: "user-1",
        accountId: "account-1",
        amount: -100,
        status: TransactionStatus.UNRECONCILED,
        isCleared: false,
        isReconciled: false,
        isVoid: false,
        splits: [],
      };
      const mockQb = createMockQueryBuilder();
      mockQb.getManyAndCount.mockResolvedValue([[mockTx], 1]);
      transactionsRepository.createQueryBuilder.mockReturnValue(mockQb);
      investmentTxRepository.find.mockResolvedValue([
        { id: "inv-tx-1", transactionId: "tx-1" },
      ]);

      const result = await service.findAll("user-1");

      expect(result.data[0].linkedInvestmentTransactionId).toBe("inv-tx-1");
    });

    it("sets linkedInvestmentTransactionId to null when no investment link", async () => {
      const mockTx = {
        id: "tx-1",
        userId: "user-1",
        amount: -100,
        status: TransactionStatus.UNRECONCILED,
        isCleared: false,
        isReconciled: false,
        isVoid: false,
        splits: [],
      };
      const mockQb = createMockQueryBuilder();
      mockQb.getManyAndCount.mockResolvedValue([[mockTx], 1]);
      transactionsRepository.createQueryBuilder.mockReturnValue(mockQb);
      investmentTxRepository.find.mockResolvedValue([]);

      const result = await service.findAll("user-1");

      expect(result.data[0].linkedInvestmentTransactionId).toBeNull();
    });

    it("calculates starting balance for page 1 with single account", async () => {
      const mockTx = {
        id: "tx-1",
        userId: "user-1",
        accountId: "account-1",
        amount: -50,
        status: TransactionStatus.UNRECONCILED,
        isCleared: false,
        isReconciled: false,
        isVoid: false,
        splits: [],
      };
      const mockQb = createMockQueryBuilder();
      mockQb.getManyAndCount.mockResolvedValue([[mockTx], 1]);
      transactionsRepository.createQueryBuilder.mockReturnValue(mockQb);
      investmentTxRepository.find.mockResolvedValue([]);
      accountsService.findOne.mockResolvedValue({
        ...mockAccount,
        currentBalance: 950,
      });
      accountsService.getProjectedBalance.mockResolvedValue(950);

      const result = await service.findAll("user-1", ["account-1"]);

      expect(result.startingBalance).toBe(950);
    });

    it("includes future transaction amounts in starting balance for page 1", async () => {
      const mockTx = {
        id: "tx-1",
        userId: "user-1",
        accountId: "account-1",
        amount: -50,
        status: TransactionStatus.UNRECONCILED,
        isCleared: false,
        isReconciled: false,
        isVoid: false,
        splits: [],
      };
      const mockQb = createMockQueryBuilder();
      mockQb.getManyAndCount.mockResolvedValue([[mockTx], 1]);
      // Future sum query — simulate a future -10000 transfer
      const futureQb = createMockQueryBuilder();
      futureQb.getRawOne.mockResolvedValue({ sum: -10000 });
      transactionsRepository.createQueryBuilder
        .mockReturnValueOnce(mockQb)
        .mockReturnValueOnce(futureQb);
      investmentTxRepository.find.mockResolvedValue([]);
      accountsService.findOne.mockResolvedValue({
        ...mockAccount,
        currentBalance: 13000,
      });
      accountsService.getProjectedBalance.mockResolvedValue(3000);

      const result = await service.findAll("user-1", ["account-1"]);

      // projectedBalance = currentBalance + futureSum = 13000 + (-10000) = 3000
      expect(result.startingBalance).toBe(3000);
    });

    it("calculates starting balance for page > 1 using sum of rows newer than the page", async () => {
      const mockTx = {
        id: "tx-2",
        userId: "user-1",
        accountId: "account-1",
        amount: -30,
        status: TransactionStatus.UNRECONCILED,
        isCleared: false,
        isReconciled: false,
        isVoid: false,
        splits: [],
      };
      const mockQb = createMockQueryBuilder();
      mockQb.getManyAndCount.mockResolvedValue([[mockTx], 51]);
      // For the sum of rows newer than the page queries:
      // 1st = main query, 2nd = previousPagesQuery, 3rd = sumResult query
      const sumQb = createMockQueryBuilder({
        setParameters: jest.fn().mockReturnThis(),
      });
      sumQb.getRawOne.mockResolvedValue({ sum: -200 });
      const previousPagesQb = createMockQueryBuilder();
      previousPagesQb.getQuery.mockReturnValue("SELECT t.id FROM ...");
      previousPagesQb.getParameters.mockReturnValue({ userId: "user-1" });
      transactionsRepository.createQueryBuilder
        .mockReturnValueOnce(mockQb)
        .mockReturnValueOnce(previousPagesQb)
        .mockReturnValueOnce(sumQb);
      investmentTxRepository.find.mockResolvedValue([]);
      accountsService.findOne.mockResolvedValue({
        ...mockAccount,
        currentBalance: 800,
      });
      accountsService.getProjectedBalance.mockResolvedValue(800);

      const result = await service.findAll(
        "user-1",
        ["account-1"],
        undefined,
        undefined,
        undefined,
        undefined,
        2,
        50,
      );

      // startingBalance = projectedBalance - sumBefore = 800 - (-200) = 1000
      expect(result.startingBalance).toBe(1000);
    });

    it("rounds the starting balance, because a delta is money too", async () => {
      // The projected balance comes back rounded; subtracting a raw SUM from
      // it un-rounds the result, so the response carried
      // 0.08999999999999986 where the account holds 0.09. Every consumer of
      // startingBalance inherits that -- the register absorbs it only because
      // its own walk rescales to integer cents.
      const mockTx = {
        id: "tx-2",
        userId: "user-1",
        accountId: "account-1",
        amount: 0.09,
        status: TransactionStatus.UNRECONCILED,
        isCleared: false,
        isReconciled: false,
        isVoid: false,
        splits: [],
      };
      const mockQb = createMockQueryBuilder();
      mockQb.getManyAndCount.mockResolvedValue([[mockTx], 51]);
      const sumQb = createMockQueryBuilder({
        setParameters: jest.fn().mockReturnThis(),
      });
      sumQb.getRawOne.mockResolvedValue({ sum: 8.2 });
      const newerRowsQb = createMockQueryBuilder();
      newerRowsQb.getQuery.mockReturnValue("SELECT t.id FROM ...");
      newerRowsQb.getParameters.mockReturnValue({ userId: "user-1" });
      transactionsRepository.createQueryBuilder
        .mockReturnValueOnce(mockQb)
        .mockReturnValueOnce(newerRowsQb)
        .mockReturnValueOnce(sumQb);
      investmentTxRepository.find.mockResolvedValue([]);
      accountsService.findOne.mockResolvedValue({
        ...mockAccount,
        currentBalance: 8.29,
      });
      accountsService.getProjectedBalance.mockResolvedValue(8.29);

      const result = await service.findAll(
        "user-1",
        ["account-1"],
        undefined,
        undefined,
        undefined,
        undefined,
        2,
        50,
      );

      expect(result.startingBalance).toBe(0.09);
    });

    it("treats a whitespace-only search as no search, as the listing does", async () => {
      // The listing guards on a trimmed value, so a search of a single space
      // filters nothing and the register shows every row. Treating it as a
      // content filter here flips the balance to the zero-based regime, and
      // the account's opening balance silently disappears from the column.
      const mockTx = {
        id: "tx-1",
        userId: "user-1",
        accountId: "account-1",
        amount: -10,
        status: TransactionStatus.UNRECONCILED,
        isCleared: false,
        isReconciled: false,
        isVoid: false,
        splits: [],
      };
      const mockQb = createMockQueryBuilder();
      mockQb.getManyAndCount.mockResolvedValue([[mockTx], 1]);
      transactionsRepository.createQueryBuilder.mockReturnValue(mockQb);
      investmentTxRepository.find.mockResolvedValue([]);
      accountsService.findOne.mockResolvedValue({
        ...mockAccount,
        currentBalance: 990,
      });
      accountsService.getProjectedBalance.mockResolvedValue(990);

      const result = await service.findAll(
        "user-1",
        ["account-1"],
        undefined,
        undefined,
        undefined,
        undefined,
        1,
        50,
        false,
        "   ",
      );

      // The unfiltered regime, newest page: the account's own balance, not a
      // zero-based total over the rows that happen to be on screen.
      expect(result.startingBalance).toBe(990);
    });

    it("does not compute starting balance for multiple accounts without filters", async () => {
      const mockQb = createMockQueryBuilder();
      mockQb.getManyAndCount.mockResolvedValue([[], 0]);
      transactionsRepository.createQueryBuilder.mockReturnValue(mockQb);
      investmentTxRepository.find.mockResolvedValue([]);

      const result = await service.findAll("user-1", ["acc-1", "acc-2"]);

      expect(result.startingBalance).toBeUndefined();
    });

    it("does not compute starting balance when no accounts specified without filters", async () => {
      const mockQb = createMockQueryBuilder();
      mockQb.getManyAndCount.mockResolvedValue([[], 0]);
      transactionsRepository.createQueryBuilder.mockReturnValue(mockQb);
      investmentTxRepository.find.mockResolvedValue([]);

      const result = await service.findAll("user-1");

      expect(result.startingBalance).toBeUndefined();
    });

    it("calculates correct pagination metadata", async () => {
      const mockQb = createMockQueryBuilder();
      mockQb.getManyAndCount.mockResolvedValue([
        [
          {
            id: "tx-1",
            isCleared: false,
            isReconciled: false,
            isVoid: false,
            splits: [],
          },
          {
            id: "tx-2",
            isCleared: false,
            isReconciled: false,
            isVoid: false,
            splits: [],
          },
        ],
        100,
      ]);
      transactionsRepository.createQueryBuilder.mockReturnValue(mockQb);
      investmentTxRepository.find.mockResolvedValue([]);

      const result = await service.findAll(
        "user-1",
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        2,
        10,
      );

      expect(result.pagination).toEqual({
        page: 2,
        limit: 10,
        total: 100,
        totalPages: 10,
        hasMore: true,
      });
    });

    it("sets hasMore to false on last page", async () => {
      const mockQb = createMockQueryBuilder();
      mockQb.getManyAndCount.mockResolvedValue([
        [
          {
            id: "tx-1",
            isCleared: false,
            isReconciled: false,
            isVoid: false,
            splits: [],
          },
        ],
        5,
      ]);
      transactionsRepository.createQueryBuilder.mockReturnValue(mockQb);
      investmentTxRepository.find.mockResolvedValue([]);

      const result = await service.findAll(
        "user-1",
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        1,
        10,
      );

      expect(result.pagination.hasMore).toBe(false);
    });

    it("calculates page from targetTransactionId", async () => {
      // The main query
      const mockQb = createMockQueryBuilder();
      mockQb.getManyAndCount.mockResolvedValue([[], 0]);

      // The filtered-ids subquery the count is taken over, then the count.
      const filteredIdsQb = createMockQueryBuilder();
      const countQb = createMockQueryBuilder();
      countQb.getCount.mockResolvedValue(75); // 75 transactions come before

      transactionsRepository.createQueryBuilder
        .mockReturnValueOnce(mockQb) // main query
        .mockReturnValueOnce(filteredIdsQb) // the rows the register lists
        .mockReturnValueOnce(countQb); // count query

      transactionsRepository.findOne.mockResolvedValue({
        id: "target-tx",
        userId: "user-1",
      });
      // The ordering keys come back as text, at the database's own precision.
      mockQueryRunner.manager.query.mockResolvedValue([
        {
          date: "2026-01-15",
          created_at: "2026-01-15 10:00:00.123456",
          amount: "-50.0000",
        },
      ]);

      investmentTxRepository.find.mockResolvedValue([]);

      const result = await service.findAll(
        "user-1",
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        1,
        50,
        false,
        undefined,
        "target-tx",
      );

      // 75 transactions before / 50 per page + 1 = page 2
      expect(result.pagination.page).toBe(2);
    });

    it("falls back to requested page when targetTransactionId is not found", async () => {
      const mockQb = createMockQueryBuilder();
      mockQb.getManyAndCount.mockResolvedValue([[], 0]);
      transactionsRepository.createQueryBuilder.mockReturnValue(mockQb);
      transactionsRepository.findOne.mockResolvedValue(null);
      investmentTxRepository.find.mockResolvedValue([]);

      const result = await service.findAll(
        "user-1",
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        3,
        50,
        false,
        undefined,
        "nonexistent-tx",
      );

      expect(result.pagination.page).toBe(3);
    });

    it("counts the target's page over the rows the register lists, filters and all", async () => {
      const mockQb = createMockQueryBuilder();
      mockQb.getManyAndCount.mockResolvedValue([[], 0]);

      const filteredIdsQb = createMockQueryBuilder();
      const countQb = createMockQueryBuilder();
      countQb.getCount.mockResolvedValue(0);

      transactionsRepository.createQueryBuilder
        .mockReturnValueOnce(mockQb)
        .mockReturnValueOnce(filteredIdsQb)
        .mockReturnValueOnce(countQb);

      transactionsRepository.findOne.mockResolvedValue({
        id: "target-tx",
        userId: "user-1",
      });
      mockQueryRunner.manager.query.mockResolvedValue([
        {
          date: "2026-01-15",
          created_at: "2026-01-15 10:00:00.123456",
          amount: "-50.0000",
        },
      ]);

      investmentTxRepository.find.mockResolvedValue([]);

      await service.findAll(
        "user-1",
        ["acc-1"],
        "2026-01-01",
        "2026-12-31",
        undefined,
        ["payee-1"],
        1,
        50,
        false,
        "term",
        "target-tx",
        undefined,
        undefined,
        undefined,
        [TransactionStatus.CLEARED],
      );

      // The filters live in the subquery that decides which rows the register
      // lists, which is the same one the running balance sums over -- so the
      // page a deep link lands on and the balance beside it cannot be computed
      // over two different sets of rows.
      expect(filteredIdsQb.andWhere).toHaveBeenCalledWith(
        "bf.accountIds IN (:...bfAccountIds)".replace(
          "accountIds",
          "accountId",
        ),
        { bfAccountIds: ["acc-1"] },
      );
      expect(filteredIdsQb.andWhere).toHaveBeenCalledWith(
        "bf.transactionDate >= :bfStartDate",
        { bfStartDate: "2026-01-01" },
      );
      expect(filteredIdsQb.andWhere).toHaveBeenCalledWith(
        "bf.transactionDate <= :bfEndDate",
        { bfEndDate: "2026-12-31" },
      );
      expect(filteredIdsQb.andWhere).toHaveBeenCalledWith(
        "bf.payeeId = ANY(:bfPayeeInclude)",
        { bfPayeeInclude: ["payee-1"] },
      );
      // The status filter is one of the four that used to narrow the listing
      // and reach neither the page count nor the balance.
      expect(filteredIdsQb.andWhere).toHaveBeenCalledWith(
        "bf.status IN (:...bfStatuses)",
        { bfStatuses: [TransactionStatus.CLEARED] },
      );
      // And the count is taken over exactly that set.
      expect(countQb.where).toHaveBeenCalledWith(
        expect.stringContaining("t.id IN ("),
      );
    });

    // ==================== Filtered Starting Balance Tests ====================

    describe("content-filtered starting balance (zero-based)", () => {
      const mockTx = {
        id: "tx-1",
        userId: "user-1",
        accountId: "account-1",
        amount: -50,
        status: TransactionStatus.UNRECONCILED,
        isCleared: false,
        isReconciled: false,
        isVoid: false,
        splits: [],
      };

      it("returns total sum of matching transactions for page 1 with payee filter", async () => {
        const mockQb = createMockQueryBuilder();
        mockQb.getManyAndCount.mockResolvedValue([[mockTx], 1]);

        const idsQb = createMockQueryBuilder();
        const totalSumQb = createMockQueryBuilder({
          setParameters: jest.fn().mockReturnThis(),
        });
        totalSumQb.getRawOne.mockResolvedValue({ totalSum: -500 });

        transactionsRepository.createQueryBuilder
          .mockReturnValueOnce(mockQb)
          .mockReturnValueOnce(idsQb)
          .mockReturnValueOnce(totalSumQb);

        investmentTxRepository.find.mockResolvedValue([]);

        const result = await service.findAll(
          "user-1",
          ["account-1"],
          undefined,
          undefined,
          undefined,
          ["payee-1"],
        );

        expect(result.startingBalance).toBe(-500);
      });

      it("returns total sum of matching transactions for page 1 with search filter", async () => {
        const mockQb = createMockQueryBuilder();
        mockQb.getManyAndCount.mockResolvedValue([[mockTx], 1]);

        const idsQb = createMockQueryBuilder();
        const totalSumQb = createMockQueryBuilder({
          setParameters: jest.fn().mockReturnThis(),
        });
        totalSumQb.getRawOne.mockResolvedValue({ totalSum: -200 });

        transactionsRepository.createQueryBuilder
          .mockReturnValueOnce(mockQb)
          .mockReturnValueOnce(idsQb)
          .mockReturnValueOnce(totalSumQb);

        investmentTxRepository.find.mockResolvedValue([]);

        const result = await service.findAll(
          "user-1",
          ["account-1"],
          undefined,
          undefined,
          undefined,
          undefined,
          1,
          50,
          false,
          "grocery",
        );

        expect(result.startingBalance).toBe(-200);
      });

      it("returns total sum of matching transactions for page 1 with amount filter", async () => {
        const mockQb = createMockQueryBuilder();
        mockQb.getManyAndCount.mockResolvedValue([[mockTx], 1]);

        const idsQb = createMockQueryBuilder();
        const totalSumQb = createMockQueryBuilder({
          setParameters: jest.fn().mockReturnThis(),
        });
        totalSumQb.getRawOne.mockResolvedValue({ totalSum: -750 });

        transactionsRepository.createQueryBuilder
          .mockReturnValueOnce(mockQb)
          .mockReturnValueOnce(idsQb)
          .mockReturnValueOnce(totalSumQb);

        investmentTxRepository.find.mockResolvedValue([]);

        const result = await service.findAll(
          "user-1",
          ["account-1"],
          undefined,
          undefined,
          undefined,
          undefined,
          1,
          50,
          false,
          undefined,
          undefined,
          -100,
          -10,
        );

        expect(result.startingBalance).toBe(-750);
      });

      it("returns total sum of matching transactions for page 1 with tag filter", async () => {
        const mockQb = createMockQueryBuilder();
        mockQb.getManyAndCount.mockResolvedValue([[mockTx], 1]);

        const idsQb = createMockQueryBuilder();
        const totalSumQb = createMockQueryBuilder({
          setParameters: jest.fn().mockReturnThis(),
        });
        totalSumQb.getRawOne.mockResolvedValue({ totalSum: -300 });

        transactionsRepository.createQueryBuilder
          .mockReturnValueOnce(mockQb)
          .mockReturnValueOnce(idsQb)
          .mockReturnValueOnce(totalSumQb);

        investmentTxRepository.find.mockResolvedValue([]);

        const result = await service.findAll(
          "user-1",
          ["account-1"],
          undefined,
          undefined,
          undefined,
          undefined,
          1,
          50,
          false,
          undefined,
          undefined,
          undefined,
          undefined,
          ["tag-1"],
        );

        expect(result.startingBalance).toBe(-300);
      });

      it("returns total sum of matching transactions for page 1 with category filter", async () => {
        const mockQb = createMockQueryBuilder();
        mockQb.getManyAndCount.mockResolvedValue([[mockTx], 1]);

        // Category filter triggers getAllCategoryIdsWithChildren
        categoriesRepository.find.mockResolvedValue([
          { id: "cat-1", parentId: null },
        ]);

        const idsQb = createMockQueryBuilder();
        const totalSumQb = createMockQueryBuilder({
          setParameters: jest.fn().mockReturnThis(),
        });
        totalSumQb.getRawOne.mockResolvedValue({ totalSum: -400 });

        transactionsRepository.createQueryBuilder
          .mockReturnValueOnce(mockQb)
          .mockReturnValueOnce(idsQb)
          .mockReturnValueOnce(totalSumQb);

        investmentTxRepository.find.mockResolvedValue([]);

        const result = await service.findAll(
          "user-1",
          ["account-1"],
          undefined,
          undefined,
          ["cat-1"],
        );

        expect(result.startingBalance).toBe(-400);
      });

      it("subtracts rows newer than the page sum for page > 1 with content filter", async () => {
        const mockQb = createMockQueryBuilder();
        mockQb.getManyAndCount.mockResolvedValue([[mockTx], 100]);

        // buildFilteredIdsSubquery for totalSum
        const idsQb1 = createMockQueryBuilder();
        // totalSum QB
        const totalSumQb = createMockQueryBuilder({
          setParameters: jest.fn().mockReturnThis(),
        });
        totalSumQb.getRawOne.mockResolvedValue({ totalSum: -3000 });

        // buildFilteredIdsSubquery for prevPagesSum
        const idsQb2 = createMockQueryBuilder();
        // prevIdsQuery QB
        const prevIdsQb = createMockQueryBuilder({
          setParameters: jest.fn().mockReturnThis(),
        });
        // sumResult QB
        const sumQb = createMockQueryBuilder({
          setParameters: jest.fn().mockReturnThis(),
        });
        sumQb.getRawOne.mockResolvedValue({ totalSum: -1000 });

        transactionsRepository.createQueryBuilder
          .mockReturnValueOnce(mockQb)
          .mockReturnValueOnce(idsQb1)
          .mockReturnValueOnce(totalSumQb)
          .mockReturnValueOnce(idsQb2)
          .mockReturnValueOnce(prevIdsQb)
          .mockReturnValueOnce(sumQb);

        investmentTxRepository.find.mockResolvedValue([]);

        const result = await service.findAll(
          "user-1",
          ["account-1"],
          undefined,
          undefined,
          undefined,
          ["payee-1"],
          2,
          50,
        );

        // startingBalance = totalSum - prevPagesSum = -3000 - (-1000) = -2000
        expect(result.startingBalance).toBe(-2000);
      });

      it("returns zero starting balance when no matching transactions", async () => {
        const mockQb = createMockQueryBuilder();
        mockQb.getManyAndCount.mockResolvedValue([[mockTx], 1]);

        const idsQb = createMockQueryBuilder();
        const totalSumQb = createMockQueryBuilder({
          setParameters: jest.fn().mockReturnThis(),
        });
        totalSumQb.getRawOne.mockResolvedValue({ totalSum: 0 });

        transactionsRepository.createQueryBuilder
          .mockReturnValueOnce(mockQb)
          .mockReturnValueOnce(idsQb)
          .mockReturnValueOnce(totalSumQb);

        investmentTxRepository.find.mockResolvedValue([]);

        const result = await service.findAll(
          "user-1",
          ["account-1"],
          undefined,
          undefined,
          undefined,
          ["payee-nonexistent"],
        );

        expect(result.startingBalance).toBe(0);
      });

      it("applies payee filter to balance subquery", async () => {
        const mockQb = createMockQueryBuilder();
        mockQb.getManyAndCount.mockResolvedValue([[mockTx], 1]);

        const idsQb = createMockQueryBuilder();
        const totalSumQb = createMockQueryBuilder({
          setParameters: jest.fn().mockReturnThis(),
        });
        totalSumQb.getRawOne.mockResolvedValue({ totalSum: -100 });

        transactionsRepository.createQueryBuilder
          .mockReturnValueOnce(mockQb)
          .mockReturnValueOnce(idsQb)
          .mockReturnValueOnce(totalSumQb);

        investmentTxRepository.find.mockResolvedValue([]);

        await service.findAll(
          "user-1",
          ["account-1"],
          undefined,
          undefined,
          undefined,
          ["payee-1", "payee-2"],
        );

        // The idsQb (buildFilteredIdsSubquery) should filter by payee
        expect(idsQb.andWhere).toHaveBeenCalledWith(
          "bf.payeeId = ANY(:bfPayeeInclude)",
          { bfPayeeInclude: ["payee-1", "payee-2"] },
        );
      });

      it("applies amount filter to balance subquery", async () => {
        const mockQb = createMockQueryBuilder();
        mockQb.getManyAndCount.mockResolvedValue([[mockTx], 1]);

        const idsQb = createMockQueryBuilder();
        const totalSumQb = createMockQueryBuilder({
          setParameters: jest.fn().mockReturnThis(),
        });
        totalSumQb.getRawOne.mockResolvedValue({ totalSum: -100 });

        transactionsRepository.createQueryBuilder
          .mockReturnValueOnce(mockQb)
          .mockReturnValueOnce(idsQb)
          .mockReturnValueOnce(totalSumQb);

        investmentTxRepository.find.mockResolvedValue([]);

        await service.findAll(
          "user-1",
          ["account-1"],
          undefined,
          undefined,
          undefined,
          undefined,
          1,
          50,
          false,
          undefined,
          undefined,
          -100,
          -10,
        );

        expect(idsQb.andWhere).toHaveBeenCalledWith(
          "bf.amount >= :bfAmountFrom",
          { bfAmountFrom: -100 },
        );
        expect(idsQb.andWhere).toHaveBeenCalledWith(
          "bf.amount <= :bfAmountTo",
          { bfAmountTo: -10 },
        );
      });

      describe("under an amount direction", () => {
        /** The queries a listing runs for Chequing, and what it answered. */
        const listUnder = async (
          direction: AmountDirection,
          options: {
            amountFrom?: number;
            amountTo?: number;
            categoryIds?: string[];
          } = {},
        ) => {
          const listQb = createMockQueryBuilder();
          listQb.getManyAndCount.mockResolvedValue([[mockTx], 1]);
          const idsQb = createMockQueryBuilder();
          const sumQb = createMockQueryBuilder({
            setParameters: jest.fn().mockReturnThis(),
          });
          sumQb.getRawOne.mockResolvedValue({ totalSum: -25 });
          transactionsRepository.createQueryBuilder
            .mockReturnValueOnce(listQb)
            .mockReturnValueOnce(idsQb)
            .mockReturnValueOnce(sumQb);
          investmentTxRepository.find.mockResolvedValue([]);
          accountsService.getProjectedBalance.mockResolvedValue(1000);

          const page = await service.findAll(
            "user-1",
            ["account-1"],
            undefined,
            undefined,
            options.categoryIds,
            undefined,
            1,
            50,
            false,
            undefined,
            undefined,
            options.amountFrom,
            options.amountTo,
            undefined,
            undefined,
            "date",
            "DESC",
            undefined,
            undefined,
            undefined,
            [],
            undefined,
            undefined,
            undefined,
            undefined,
            undefined,
            { amountDirection: direction },
          );
          return { listQb, idsQb, sumQb, page };
        };
        /** The conditions a query was given that read an amount. */
        const amountConditions = (qb: Record<string, jest.Mock>) =>
          qb.andWhere.mock.calls.filter(
            ([sql]) => typeof sql === "string" && /amount/.test(sql),
          );

        it.each<[AmountDirection, (amount: string) => unknown[][]]>([
          ["any", () => []],
          ["in", (amount) => [[`${amount} > 0`]]],
          ["out", (amount) => [[`${amount} < 0`]]],
        ])(
          "bounds the size of the whole row under %s, in the list and in its balance",
          async (direction, sign) => {
            const { listQb, idsQb } = await listUnder(direction, {
              amountFrom: 20,
              amountTo: 30,
            });

            expect(amountConditions(listQb)).toEqual([
              ["ABS(transaction.amount) >= :amountFrom", { amountFrom: 20 }],
              ["ABS(transaction.amount) <= :amountTo", { amountTo: 30 }],
              ...sign("transaction.amount"),
            ]);
            expect(amountConditions(idsQb)).toEqual([
              ["ABS(bf.amount) >= :bfAmountFrom", { bfAmountFrom: 20 }],
              ["ABS(bf.amount) <= :bfAmountTo", { bfAmountTo: 30 }],
              ...sign("bf.amount"),
            ]);
          },
        );

        it("reads the split line in the list, its ids and its sum under a category filter", async () => {
          categoriesRepository.find.mockResolvedValue([
            { id: "cat-1", parentId: null },
          ]);
          const { listQb, idsQb, sumQb } = await listUnder("out", {
            amountFrom: 20,
            categoryIds: ["cat-1"],
          });

          const line = "COALESCE(splits.amount, transaction.amount)";
          expect(amountConditions(listQb)).toEqual([
            [`ABS(${line}) >= :amountFrom`, { amountFrom: 20 }],
            [`${line} < 0`],
          ]);
          const idsLine = "COALESCE(bfSplits.amount, bf.amount)";
          expect(amountConditions(idsQb)).toEqual([
            [`ABS(${idsLine}) >= :bfAmountFrom`, { bfAmountFrom: 20 }],
            [`${idsLine} < 0`],
          ]);
          const sumLine = "COALESCE(saSplits.amount, sa.amount)";
          expect(amountConditions(sumQb)).toEqual([
            [`ABS(${sumLine}) >= :saAmountFrom`, { saAmountFrom: 20 }],
            [`${sumLine} < 0`],
          ]);
        });

        it.each<AmountDirection>(["in", "out"])(
          "counts %s with no bound as a filter, so the balance is the listed rows' sum",
          async (direction) => {
            const { page } = await listUnder(direction);
            expect(page.startingBalance).toBe(-25);
          },
        );

        it("leaves the account's own balance under any with no bound, which filters nothing", async () => {
          const { listQb, page } = await listUnder("any");
          expect(amountConditions(listQb)).toEqual([]);
          expect(page.startingBalance).toBe(1000);
        });

        it("bounds the export's rows as it bounds the list's", async () => {
          const exportQb = createMockQueryBuilder();
          transactionsRepository.createQueryBuilder.mockReturnValueOnce(
            exportQb,
          );
          await service.findRegisterExportRows("user-1", {
            accountIds: ["account-1"],
            amountTo: 30,
            amountDirection: "in",
            includeInvestmentBrokerage: false,
            jointAccountIds: [],
            sortBy: "date",
            sortDirection: "DESC",
          });

          expect(amountConditions(exportQb)).toEqual([
            ["ABS(transaction.amount) <= :amountTo", { amountTo: 30 }],
            ["transaction.amount > 0"],
          ]);
        });
      });

      it("applies search filter to balance subquery with splits join", async () => {
        const mockQb = createMockQueryBuilder();
        mockQb.getManyAndCount.mockResolvedValue([[mockTx], 1]);

        const idsQb = createMockQueryBuilder();
        const totalSumQb = createMockQueryBuilder({
          setParameters: jest.fn().mockReturnThis(),
        });
        totalSumQb.getRawOne.mockResolvedValue({ totalSum: -100 });

        transactionsRepository.createQueryBuilder
          .mockReturnValueOnce(mockQb)
          .mockReturnValueOnce(idsQb)
          .mockReturnValueOnce(totalSumQb);

        investmentTxRepository.find.mockResolvedValue([]);

        await service.findAll(
          "user-1",
          ["account-1"],
          undefined,
          undefined,
          undefined,
          undefined,
          1,
          50,
          false,
          "grocery",
        );

        // Should join splits for search
        expect(idsQb.leftJoin).toHaveBeenCalledWith("bf.splits", "bfSplits");
        expect(idsQb.andWhere).toHaveBeenCalledWith(
          ...expectedSearch("grocery", {
            transaction: "bf",
            splits: "bfSplits",
            paramPrefix: "bfSrch",
          }),
        );
      });

      it("applies tag filter to balance subquery with tag joins", async () => {
        const mockQb = createMockQueryBuilder();
        mockQb.getManyAndCount.mockResolvedValue([[mockTx], 1]);

        const idsQb = createMockQueryBuilder();
        const totalSumQb = createMockQueryBuilder({
          setParameters: jest.fn().mockReturnThis(),
        });
        totalSumQb.getRawOne.mockResolvedValue({ totalSum: -100 });

        transactionsRepository.createQueryBuilder
          .mockReturnValueOnce(mockQb)
          .mockReturnValueOnce(idsQb)
          .mockReturnValueOnce(totalSumQb);

        investmentTxRepository.find.mockResolvedValue([]);

        await service.findAll(
          "user-1",
          ["account-1"],
          undefined,
          undefined,
          undefined,
          undefined,
          1,
          50,
          false,
          undefined,
          undefined,
          undefined,
          undefined,
          ["tag-1"],
        );

        // Should join splits and tags
        expect(idsQb.leftJoin).toHaveBeenCalledWith("bf.splits", "bfSplits");
        expect(idsQb.leftJoin).toHaveBeenCalledWith("bf.tags", "bfTags");
        expect(idsQb.leftJoin).toHaveBeenCalledWith(
          "bfSplits.tags",
          "bfSplitTags",
        );
        expect(idsQb.andWhere).toHaveBeenCalledWith(expect.any(Brackets));
      });

      it("applies category filter with child categories to balance subquery", async () => {
        const mockQb = createMockQueryBuilder();
        mockQb.getManyAndCount.mockResolvedValue([[mockTx], 1]);

        categoriesRepository.find.mockResolvedValue([
          { id: "cat-1", parentId: null },
          { id: "cat-1-child", parentId: "cat-1" },
        ]);

        const idsQb = createMockQueryBuilder();
        const totalSumQb = createMockQueryBuilder({
          setParameters: jest.fn().mockReturnThis(),
        });
        totalSumQb.getRawOne.mockResolvedValue({ totalSum: -400 });

        transactionsRepository.createQueryBuilder
          .mockReturnValueOnce(mockQb)
          .mockReturnValueOnce(idsQb)
          .mockReturnValueOnce(totalSumQb);

        investmentTxRepository.find.mockResolvedValue([]);

        await service.findAll("user-1", ["account-1"], undefined, undefined, [
          "cat-1",
        ]);

        // Should join splits for category matching
        expect(idsQb.leftJoin).toHaveBeenCalledWith("bf.splits", "bfSplits");
        expect(idsQb.andWhere).toHaveBeenCalledWith(expect.any(Brackets));
        // Category IDs are expanded to include children
        expect(idsQb.where).toHaveBeenCalledWith(
          "bf.categoryId = ANY(:bfCatIds)",
          { bfCatIds: expect.arrayContaining(["cat-1", "cat-1-child"]) },
        );
      });

      it("applies date filters alongside content filters in balance subquery", async () => {
        const mockQb = createMockQueryBuilder();
        mockQb.getManyAndCount.mockResolvedValue([[mockTx], 1]);

        const idsQb = createMockQueryBuilder();
        const totalSumQb = createMockQueryBuilder({
          setParameters: jest.fn().mockReturnThis(),
        });
        totalSumQb.getRawOne.mockResolvedValue({ totalSum: -250 });

        transactionsRepository.createQueryBuilder
          .mockReturnValueOnce(mockQb)
          .mockReturnValueOnce(idsQb)
          .mockReturnValueOnce(totalSumQb);

        investmentTxRepository.find.mockResolvedValue([]);

        const result = await service.findAll(
          "user-1",
          ["account-1"],
          "2026-01-01",
          "2026-03-31",
          undefined,
          ["payee-1"],
        );

        // Content filter takes priority, so zero-based balance
        expect(result.startingBalance).toBe(-250);
        // Date filters are still applied to the subquery
        expect(idsQb.andWhere).toHaveBeenCalledWith(
          "bf.transactionDate >= :bfStartDate",
          { bfStartDate: "2026-01-01" },
        );
        expect(idsQb.andWhere).toHaveBeenCalledWith(
          "bf.transactionDate <= :bfEndDate",
          { bfEndDate: "2026-03-31" },
        );
      });
    });

    describe("multi-account content-filtered starting balance", () => {
      const mockTx = {
        id: "tx-1",
        userId: "user-1",
        accountId: "account-1",
        amount: -50,
        status: TransactionStatus.UNRECONCILED,
        isCleared: false,
        isReconciled: false,
        isVoid: false,
        splits: [],
      };

      it("computes zero-based balance for multiple accounts with payee filter", async () => {
        const mockQb = createMockQueryBuilder();
        mockQb.getManyAndCount.mockResolvedValue([[mockTx], 1]);

        const idsQb = createMockQueryBuilder();
        const totalSumQb = createMockQueryBuilder({
          setParameters: jest.fn().mockReturnThis(),
        });
        totalSumQb.getRawOne.mockResolvedValue({ totalSum: -800 });

        transactionsRepository.createQueryBuilder
          .mockReturnValueOnce(mockQb)
          .mockReturnValueOnce(idsQb)
          .mockReturnValueOnce(totalSumQb);

        investmentTxRepository.find.mockResolvedValue([]);

        const result = await service.findAll(
          "user-1",
          ["acc-1", "acc-2"],
          undefined,
          undefined,
          undefined,
          ["payee-1"],
        );

        expect(result.startingBalance).toBe(-800);
        expect(result.startingBalanceBasis).toBe("filtered");
        // Should filter by multiple account IDs
        expect(idsQb.andWhere).toHaveBeenCalledWith(
          "bf.accountId IN (:...bfAccountIds)",
          { bfAccountIds: ["acc-1", "acc-2"] },
        );
      });

      it("computes zero-based balance when no accounts selected with payee filter", async () => {
        const mockQb = createMockQueryBuilder();
        mockQb.getManyAndCount.mockResolvedValue([[mockTx], 1]);

        const idsQb = createMockQueryBuilder();
        const totalSumQb = createMockQueryBuilder({
          setParameters: jest.fn().mockReturnThis(),
        });
        totalSumQb.getRawOne.mockResolvedValue({ totalSum: -1200 });

        transactionsRepository.createQueryBuilder
          .mockReturnValueOnce(mockQb)
          .mockReturnValueOnce(idsQb)
          .mockReturnValueOnce(totalSumQb);

        investmentTxRepository.find.mockResolvedValue([]);

        const result = await service.findAll(
          "user-1",
          undefined,
          undefined,
          undefined,
          undefined,
          ["payee-1"],
        );

        expect(result.startingBalance).toBe(-1200);
        // Should NOT filter by account at all
        expect(idsQb.andWhere).not.toHaveBeenCalledWith(
          "bf.accountId = :bfAccountId",
          expect.anything(),
        );
        expect(idsQb.andWhere).not.toHaveBeenCalledWith(
          "bf.accountId IN (:...bfAccountIds)",
          expect.anything(),
        );
      });

      it("sums nothing where the page holds two currencies, and says so", async () => {
        const mockQb = createMockQueryBuilder();
        mockQb.getManyAndCount.mockResolvedValue([
          [
            { ...mockTx, currencyCode: "CAD" },
            { ...mockTx, id: "tx-2", currencyCode: "BTC" },
          ],
          2,
        ]);
        transactionsRepository.createQueryBuilder.mockReturnValueOnce(mockQb);
        investmentTxRepository.find.mockResolvedValue([]);

        const result = await service.findAll(
          "user-1",
          undefined,
          undefined,
          undefined,
          undefined,
          ["payee-1"],
        );

        // Dollars and coins have no sum, so none is asked for.
        expect(transactionsRepository.createQueryBuilder).toHaveBeenCalledTimes(
          1,
        );
        expect(result.startingBalance).toBeUndefined();
        expect(result.startingBalanceWithheld).toBe("currencies");
        expect(result.startingBalanceBasis).toBeUndefined();
      });

      it("asks about the rows on the other pages before summing them", async () => {
        const mockQb = createMockQueryBuilder();
        mockQb.getManyAndCount.mockResolvedValue([
          [{ ...mockTx, currencyCode: "CAD" }],
          2,
        ]);
        const idsQb = createMockQueryBuilder();
        const currenciesQb = createMockQueryBuilder({
          setParameters: jest.fn().mockReturnThis(),
        });
        currenciesQb.getRawOne.mockResolvedValue({ currencies: "2" });
        transactionsRepository.createQueryBuilder
          .mockReturnValueOnce(mockQb)
          .mockReturnValueOnce(idsQb)
          .mockReturnValueOnce(currenciesQb);
        investmentTxRepository.find.mockResolvedValue([]);

        const result = await service.findAll(
          "user-1",
          undefined,
          undefined,
          undefined,
          undefined,
          ["payee-1"],
          1,
          1,
        );

        expect(result.startingBalance).toBeUndefined();
        expect(result.startingBalanceWithheld).toBe("currencies");
      });

      it("does not compute balance for multiple accounts without content filters", async () => {
        const mockQb = createMockQueryBuilder();
        mockQb.getManyAndCount.mockResolvedValue([[], 0]);
        transactionsRepository.createQueryBuilder.mockReturnValue(mockQb);
        investmentTxRepository.find.mockResolvedValue([]);

        const result = await service.findAll("user-1", ["acc-1", "acc-2"]);

        expect(result.startingBalance).toBeUndefined();
      });

      it("does not compute balance for no accounts without content filters", async () => {
        const mockQb = createMockQueryBuilder();
        mockQb.getManyAndCount.mockResolvedValue([[], 0]);
        transactionsRepository.createQueryBuilder.mockReturnValue(mockQb);
        investmentTxRepository.find.mockResolvedValue([]);

        const result = await service.findAll("user-1");

        expect(result.startingBalance).toBeUndefined();
      });
    });

    describe("date-filtered starting balance", () => {
      const mockTx = {
        id: "tx-1",
        userId: "user-1",
        accountId: "account-1",
        amount: -50,
        status: TransactionStatus.UNRECONCILED,
        isCleared: false,
        isReconciled: false,
        isVoid: false,
        splits: [],
      };

      it("returns balance at end of date range for page 1 with endDate", async () => {
        const mockQb = createMockQueryBuilder();
        mockQb.getManyAndCount.mockResolvedValue([[mockTx], 1]);

        // sumAfterEndDate QB
        const sumAfterQb = createMockQueryBuilder();
        sumAfterQb.getRawOne.mockResolvedValue({ sum: -300 });

        transactionsRepository.createQueryBuilder
          .mockReturnValueOnce(mockQb)
          .mockReturnValueOnce(sumAfterQb);

        investmentTxRepository.find.mockResolvedValue([]);
        accountsService.findOne.mockResolvedValue({
          ...mockAccount,
          currentBalance: 1000,
        });
        accountsService.getProjectedBalance.mockResolvedValue(1000);

        const result = await service.findAll(
          "user-1",
          ["account-1"],
          "2026-01-01",
          "2026-01-31",
        );

        // projected = 1000 + 0 = 1000
        // balance at end of Jan = 1000 - (-300) = 1300
        expect(result.startingBalance).toBe(1300);
      });

      it("returns projected balance for page 1 with startDate only", async () => {
        const mockQb = createMockQueryBuilder();
        mockQb.getManyAndCount.mockResolvedValue([[mockTx], 1]);

        transactionsRepository.createQueryBuilder.mockReturnValueOnce(mockQb);

        investmentTxRepository.find.mockResolvedValue([]);
        accountsService.findOne.mockResolvedValue({
          ...mockAccount,
          currentBalance: 1000,
        });
        accountsService.getProjectedBalance.mockResolvedValue(1000);

        const result = await service.findAll(
          "user-1",
          ["account-1"],
          "2026-01-01",
        );

        // With startDate only, projected balance = 1000
        expect(result.startingBalance).toBe(1000);
      });

      it("includes future transactions in projected balance for date-filtered view", async () => {
        const mockQb = createMockQueryBuilder();
        mockQb.getManyAndCount.mockResolvedValue([[mockTx], 1]);

        const sumAfterQb = createMockQueryBuilder();
        sumAfterQb.getRawOne.mockResolvedValue({ sum: 200 });

        transactionsRepository.createQueryBuilder
          .mockReturnValueOnce(mockQb)
          .mockReturnValueOnce(sumAfterQb);

        investmentTxRepository.find.mockResolvedValue([]);
        accountsService.findOne.mockResolvedValue({
          ...mockAccount,
          currentBalance: 1000,
        });
        accountsService.getProjectedBalance.mockResolvedValue(1500);

        const result = await service.findAll(
          "user-1",
          ["account-1"],
          "2026-01-01",
          "2026-01-31",
        );

        // projected = 1000 + 500 = 1500
        // balance at end of Jan = 1500 - 200 = 1300
        expect(result.startingBalance).toBe(1300);
      });

      it("subtracts date-filtered rows newer than the page sum for page > 1 with endDate", async () => {
        const mockQb = createMockQueryBuilder();
        mockQb.getManyAndCount.mockResolvedValue([[mockTx], 100]);

        const sumAfterQb = createMockQueryBuilder();
        sumAfterQb.getRawOne.mockResolvedValue({ sum: -300 });

        // previousPagesQuery QB (date-filtered)
        const prevPagesQb = createMockQueryBuilder();
        // sumResult QB
        const sumQb = createMockQueryBuilder({
          setParameters: jest.fn().mockReturnThis(),
        });
        sumQb.getRawOne.mockResolvedValue({ sum: -100 });

        transactionsRepository.createQueryBuilder
          .mockReturnValueOnce(mockQb)
          .mockReturnValueOnce(sumAfterQb)
          .mockReturnValueOnce(prevPagesQb)
          .mockReturnValueOnce(sumQb);

        investmentTxRepository.find.mockResolvedValue([]);
        accountsService.findOne.mockResolvedValue({
          ...mockAccount,
          currentBalance: 1000,
        });
        accountsService.getProjectedBalance.mockResolvedValue(1000);

        const result = await service.findAll(
          "user-1",
          ["account-1"],
          "2026-01-01",
          "2026-01-31",
          undefined,
          undefined,
          2,
          50,
        );

        // baseBalance = 1000 - (-300) = 1300
        // startingBalance = 1300 - (-100) = 1400
        expect(result.startingBalance).toBe(1400);
      });

      it("applies date constraints to rows newer than the page query", async () => {
        const mockQb = createMockQueryBuilder();
        mockQb.getManyAndCount.mockResolvedValue([[mockTx], 100]);

        const sumAfterQb = createMockQueryBuilder();
        sumAfterQb.getRawOne.mockResolvedValue({ sum: 0 });

        const prevPagesQb = createMockQueryBuilder();
        const sumQb = createMockQueryBuilder({
          setParameters: jest.fn().mockReturnThis(),
        });
        sumQb.getRawOne.mockResolvedValue({ sum: 0 });

        transactionsRepository.createQueryBuilder
          .mockReturnValueOnce(mockQb)
          .mockReturnValueOnce(sumAfterQb)
          .mockReturnValueOnce(prevPagesQb)
          .mockReturnValueOnce(sumQb);

        investmentTxRepository.find.mockResolvedValue([]);
        accountsService.findOne.mockResolvedValue({
          ...mockAccount,
          currentBalance: 1000,
        });
        accountsService.getProjectedBalance.mockResolvedValue(1000);

        await service.findAll(
          "user-1",
          ["account-1"],
          "2026-01-01",
          "2026-01-31",
          undefined,
          undefined,
          2,
          50,
        );

        // Previous pages query should have date constraints
        expect(prevPagesQb.andWhere).toHaveBeenCalledWith(
          "t.transactionDate >= :startDate",
          { startDate: "2026-01-01" },
        );
        expect(prevPagesQb.andWhere).toHaveBeenCalledWith(
          "t.transactionDate <= :endDate",
          { endDate: "2026-01-31" },
        );
      });

      it("subtracts date-filtered rows newer than the page sum for page > 1 with startDate only", async () => {
        const mockQb = createMockQueryBuilder();
        mockQb.getManyAndCount.mockResolvedValue([[mockTx], 100]);

        const prevPagesQb = createMockQueryBuilder();
        const sumQb = createMockQueryBuilder({
          setParameters: jest.fn().mockReturnThis(),
        });
        sumQb.getRawOne.mockResolvedValue({ sum: -200 });

        transactionsRepository.createQueryBuilder
          .mockReturnValueOnce(mockQb)
          .mockReturnValueOnce(prevPagesQb)
          .mockReturnValueOnce(sumQb);

        investmentTxRepository.find.mockResolvedValue([]);
        accountsService.findOne.mockResolvedValue({
          ...mockAccount,
          currentBalance: 1000,
        });
        accountsService.getProjectedBalance.mockResolvedValue(1000);

        const result = await service.findAll(
          "user-1",
          ["account-1"],
          "2026-01-01",
          undefined,
          undefined,
          undefined,
          2,
          50,
        );

        // projected = 1000, startingBalance = 1000 - (-200) = 1200
        expect(result.startingBalance).toBe(1200);
        // Previous pages query should have startDate constraint
        expect(prevPagesQb.andWhere).toHaveBeenCalledWith(
          "t.transactionDate >= :startDate",
          { startDate: "2026-01-01" },
        );
      });
    });

    describe("starting balance in an oldest-first register", () => {
      /**
       * The seed means the same thing whichever way the register runs: the
       * balance after the NEWEST row on the page, walked down from there. So
       * only the window changes -- the rows the register lists newer than
       * this page are the pages ABOVE it running newest-first and the pages
       * BELOW it running oldest-first.
       */
      const mockTx = {
        id: "tx-1",
        userId: "user-1",
        accountId: "account-1",
        amount: -50,
        status: TransactionStatus.UNRECONCILED,
        isCleared: false,
        isReconciled: false,
        isVoid: false,
        splits: [],
      };

      const arrangeAccount = () => {
        investmentTxRepository.find.mockResolvedValue([]);
        accountsService.findOne.mockResolvedValue({
          ...mockAccount,
          currentBalance: 2000,
        });
        accountsService.getProjectedBalance.mockResolvedValue(2000);
      };

      it("sums the pages BELOW an oldest-first page, by offset and no limit", async () => {
        const mockQb = createMockQueryBuilder();
        mockQb.getManyAndCount.mockResolvedValue([[mockTx], 5]);
        const newerRowsQb = createMockQueryBuilder();
        const sumQb = createMockQueryBuilder({
          setParameters: jest.fn().mockReturnThis(),
        });
        sumQb.getRawOne.mockResolvedValue({ sum: -500 });
        transactionsRepository.createQueryBuilder
          .mockReturnValueOnce(mockQb)
          .mockReturnValueOnce(newerRowsQb)
          .mockReturnValueOnce(sumQb);
        arrangeAccount();

        // Page 2 of 5 rows at 2 per page: rows 3 and 4 are on screen, so the
        // newer ones are everything from row 5 -- an offset of skip + limit.
        const result = await service.findAll(
          "user-1",
          ["account-1"],
          undefined,
          undefined,
          undefined,
          undefined,
          2,
          2,
          false,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          "date",
          "ASC",
        );

        expect(newerRowsQb.offset).toHaveBeenCalledWith(4);
        expect(newerRowsQb.limit).not.toHaveBeenCalled();
        expect(newerRowsQb.orderBy).toHaveBeenCalledWith(
          "t.transactionDate",
          "ASC",
          undefined,
        );
        // projected 2000 less the -500 the newer rows hold.
        expect(result.startingBalance).toBe(2500);
      });

      it("sums nothing on the LAST page, which is the newest one running oldest-first", async () => {
        const mockQb = createMockQueryBuilder();
        mockQb.getManyAndCount.mockResolvedValue([[mockTx], 5]);
        const newerRowsQb = createMockQueryBuilder();
        transactionsRepository.createQueryBuilder
          .mockReturnValueOnce(mockQb)
          .mockReturnValueOnce(newerRowsQb);
        arrangeAccount();

        // Page 3 of 5 at 2 per page holds row 5, the newest in the account.
        // Reading "newest page" as page 1 here would seed the OLDEST page with
        // the account's whole balance.
        const result = await service.findAll(
          "user-1",
          ["account-1"],
          undefined,
          undefined,
          undefined,
          undefined,
          3,
          2,
          false,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          "date",
          "ASC",
        );

        expect(result.startingBalance).toBe(2000);
        expect(newerRowsQb.offset).not.toHaveBeenCalled();
        expect(newerRowsQb.limit).not.toHaveBeenCalled();
      });
    });

    describe("the balance under a sort other than date", () => {
      const mockTx = {
        id: "tx-1",
        userId: "user-1",
        accountId: "account-1",
        amount: -50,
        status: TransactionStatus.UNRECONCILED,
        isCleared: false,
        isReconciled: false,
        isVoid: false,
        splits: [],
      };

      it("is withheld, and says so, where one would otherwise be returned", async () => {
        const mockQb = createMockQueryBuilder();
        mockQb.getManyAndCount.mockResolvedValue([[mockTx], 5]);
        transactionsRepository.createQueryBuilder.mockReturnValue(mockQb);
        investmentTxRepository.find.mockResolvedValue([]);
        accountsService.getProjectedBalance.mockResolvedValue(2000);

        const result = await service.findAll(
          "user-1",
          ["account-1"],
          undefined,
          undefined,
          undefined,
          undefined,
          1,
          50,
          false,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          "amount",
          "DESC",
        );

        // A running balance is a figure about the row above it, so beside a
        // register ordered by amount it would be arithmetic nobody can read.
        expect(result.startingBalance).toBeUndefined();
        expect(result.startingBalanceWithheld).toBe("sort");
        // And it is not merely dropped after the fact: the queries that would
        // have produced it never ran.
        expect(accountsService.getProjectedBalance).not.toHaveBeenCalled();
      });

      it("says nothing where no balance was on offer anyway", async () => {
        const mockQb = createMockQueryBuilder();
        mockQb.getManyAndCount.mockResolvedValue([[mockTx], 5]);
        transactionsRepository.createQueryBuilder.mockReturnValue(mockQb);
        investmentTxRepository.find.mockResolvedValue([]);

        // Every account, no content filters: this register never had a
        // balance column, so promising one back by sorting on date would be a
        // lie the client would then tell the reader.
        const result = await service.findAll(
          "user-1",
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          1,
          50,
          false,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          "payee",
          "ASC",
        );

        expect(result.startingBalance).toBeUndefined();
        expect(result.startingBalanceWithheld).toBeUndefined();
      });

      it("refuses to place a deep-linked row, rather than placing it wrongly", async () => {
        await expect(
          service.findAll(
            "user-1",
            ["account-1"],
            undefined,
            undefined,
            undefined,
            undefined,
            1,
            50,
            false,
            undefined,
            "11111111-1111-4111-8111-111111111111",
            undefined,
            undefined,
            undefined,
            undefined,
            "payee",
            "ASC",
          ),
        ).rejects.toThrow(BadRequestException);
      });
    });

    describe("unfiltered starting balance (preserved behavior)", () => {
      const mockTx = {
        id: "tx-1",
        userId: "user-1",
        accountId: "account-1",
        amount: -50,
        status: TransactionStatus.UNRECONCILED,
        isCleared: false,
        isReconciled: false,
        isVoid: false,
        splits: [],
      };

      it("uses projected balance for page 1 with no filters", async () => {
        const mockQb = createMockQueryBuilder();
        mockQb.getManyAndCount.mockResolvedValue([[mockTx], 1]);

        const futureQb = createMockQueryBuilder();
        futureQb.getRawOne.mockResolvedValue({ sum: 0 });

        transactionsRepository.createQueryBuilder
          .mockReturnValueOnce(mockQb)
          .mockReturnValueOnce(futureQb);

        investmentTxRepository.find.mockResolvedValue([]);
        accountsService.findOne.mockResolvedValue({
          ...mockAccount,
          currentBalance: 1000,
        });
        accountsService.getProjectedBalance.mockResolvedValue(1000);

        const result = await service.findAll("user-1", ["account-1"]);

        expect(result.startingBalance).toBe(1000);
      });

      it("uses projected balance with future transactions for page 1 with no filters", async () => {
        const mockQb = createMockQueryBuilder();
        mockQb.getManyAndCount.mockResolvedValue([[mockTx], 1]);

        const futureQb = createMockQueryBuilder();
        futureQb.getRawOne.mockResolvedValue({ sum: -5000 });

        transactionsRepository.createQueryBuilder
          .mockReturnValueOnce(mockQb)
          .mockReturnValueOnce(futureQb);

        investmentTxRepository.find.mockResolvedValue([]);
        accountsService.findOne.mockResolvedValue({
          ...mockAccount,
          currentBalance: 8000,
        });
        accountsService.getProjectedBalance.mockResolvedValue(3000);

        const result = await service.findAll("user-1", ["account-1"]);

        // projected = 8000 + (-5000) = 3000
        expect(result.startingBalance).toBe(3000);
      });

      it("subtracts unfiltered rows newer than the page sum for page > 1 with no filters", async () => {
        const mockQb = createMockQueryBuilder();
        mockQb.getManyAndCount.mockResolvedValue([[mockTx], 100]);

        const prevPagesQb = createMockQueryBuilder();
        const sumQb = createMockQueryBuilder({
          setParameters: jest.fn().mockReturnThis(),
        });
        sumQb.getRawOne.mockResolvedValue({ sum: -500 });

        transactionsRepository.createQueryBuilder
          .mockReturnValueOnce(mockQb)
          .mockReturnValueOnce(prevPagesQb)
          .mockReturnValueOnce(sumQb);

        investmentTxRepository.find.mockResolvedValue([]);
        accountsService.findOne.mockResolvedValue({
          ...mockAccount,
          currentBalance: 2000,
        });
        accountsService.getProjectedBalance.mockResolvedValue(2000);

        const result = await service.findAll(
          "user-1",
          ["account-1"],
          undefined,
          undefined,
          undefined,
          undefined,
          2,
          50,
        );

        // projected = 2000, startingBalance = 2000 - (-500) = 2500
        expect(result.startingBalance).toBe(2500);
      });
    });

    describe("findRegisterRowsByIds", () => {
      it("reads nothing for no ids", async () => {
        await expect(
          service.findRegisterRowsByIds("user-1", []),
        ).resolves.toEqual([]);
        expect(
          transactionsRepository.createQueryBuilder,
        ).not.toHaveBeenCalled();
      });

      it("loads the ids with the register's joins, scoped to the caller, in the order given", async () => {
        const mockQb = createMockQueryBuilder();
        mockQb.getMany.mockResolvedValue([{ id: "tx-2" }, { id: "tx-1" }]);
        transactionsRepository.createQueryBuilder.mockReturnValue(mockQb);
        investmentTxRepository.find.mockResolvedValue([
          { id: "inv-1", transactionId: "tx-1" },
        ]);

        const rows = await service.findRegisterRowsByIds("user-1", [
          "tx-1",
          "tx-2",
        ]);

        expect(mockQb.where).toHaveBeenCalledWith(
          "transaction.userId = :userId",
          { userId: "user-1" },
        );
        expect(mockQb.andWhere).toHaveBeenCalledWith(
          "transaction.id IN (:...ids)",
          { ids: ["tx-1", "tx-2"] },
        );
        expect(mockQb.leftJoinAndSelect).toHaveBeenCalledWith(
          "transaction.linkedTransaction",
          "linkedTransaction",
        );
        // The caller's order, not the query's: the ids arrive in register order.
        expect(mockQb.orderBy).not.toHaveBeenCalled();
        expect(rows.map((r) => r.id)).toEqual(["tx-1", "tx-2"]);
        expect(rows[0].linkedInvestmentTransactionId).toBe("inv-1");
        expect(rows[1].attachmentCount).toBe(0);
        expect(rows[1].warrantyCount).toBe(0);
      });

      it("joins exactly what findAll joins, so a row is drawn the same on both", async () => {
        const listQb = createMockQueryBuilder();
        transactionsRepository.createQueryBuilder.mockReturnValue(listQb);
        investmentTxRepository.find.mockResolvedValue([]);
        await service.findAll("user-1");
        const idsQb = createMockQueryBuilder();
        transactionsRepository.createQueryBuilder.mockReturnValue(idsQb);
        await service.findRegisterRowsByIds("user-1", ["tx-1"]);

        expect(idsQb.leftJoinAndSelect.mock.calls).toEqual(
          listQb.leftJoinAndSelect.mock.calls,
        );
      });
    });
  });

  describe("getReconciliationData", () => {
    const createMockQueryBuilder = (overrides?: Record<string, jest.Mock>) => {
      const mockQb: Record<string, jest.Mock> = {
        leftJoinAndSelect: jest.fn().mockReturnThis(),
        leftJoin: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        setLock: jest.fn().mockReturnThis(),
        addOrderBy: jest.fn().mockReturnThis(),
        skip: jest.fn().mockReturnThis(),
        take: jest.fn().mockReturnThis(),
        select: jest.fn().mockReturnThis(),
        addSelect: jest.fn().mockReturnThis(),
        groupBy: jest.fn().mockReturnThis(),
        setParameter: jest.fn().mockReturnThis(),
        getMany: jest.fn().mockResolvedValue([]),
        getManyAndCount: jest.fn().mockResolvedValue([[], 0]),
        getCount: jest.fn().mockResolvedValue(0),
        getRawMany: jest.fn().mockResolvedValue([]),
        getRawOne: jest.fn().mockResolvedValue(null),
        getQuery: jest.fn().mockReturnValue("SELECT 1"),
        getParameters: jest.fn().mockReturnValue({}),
        limit: jest.fn().mockReturnThis(),
        update: jest.fn().mockReturnThis(),
        set: jest.fn().mockReturnThis(),
        execute: jest.fn().mockResolvedValue({ affected: 0 }),
        ...overrides,
      };
      return mockQb;
    };

    it("returns unreconciled transactions and calculates balances", async () => {
      const account = { ...mockAccount, openingBalance: 500 };
      accountsService.findOne.mockResolvedValue(account);

      const unreconciledTx = {
        id: "tx-1",
        userId: "user-1",
        accountId: "account-1",
        amount: -100,
        status: TransactionStatus.CLEARED,
      };

      const txQb = createMockQueryBuilder();
      txQb.getMany.mockResolvedValue([unreconciledTx]);

      const reconciledQb = createMockQueryBuilder();
      reconciledQb.getRawOne.mockResolvedValue({ sum: 200 });

      const clearedQb = createMockQueryBuilder();
      clearedQb.getRawOne.mockResolvedValue({ sum: -50 });

      transactionsRepository.createQueryBuilder
        .mockReturnValueOnce(txQb) // unreconciled transactions query
        .mockReturnValueOnce(reconciledQb) // reconciled sum query
        .mockReturnValueOnce(clearedQb); // cleared sum query

      const result = await service.getReconciliationData(
        "user-1",
        "account-1",
        "2026-01-31",
        750,
      );

      expect(result.transactions).toEqual([unreconciledTx]);
      // reconciledBalance = openingBalance + reconciledSum = 500 + 200 = 700
      expect(result.reconciledBalance).toBe(700);
      // clearedBalance = reconciledBalance + clearedSum = 700 + (-50) = 650
      expect(result.clearedBalance).toBe(650);
      // difference = statementBalance - clearedBalance = 750 - 650 = 100
      expect(result.difference).toBe(100);
    });

    it("handles zero reconciled and cleared sums", async () => {
      accountsService.findOne.mockResolvedValue({
        ...mockAccount,
        openingBalance: 0,
      });

      const txQb = createMockQueryBuilder();
      txQb.getMany.mockResolvedValue([]);

      const reconciledQb = createMockQueryBuilder();
      reconciledQb.getRawOne.mockResolvedValue({ sum: null });

      const clearedQb = createMockQueryBuilder();
      clearedQb.getRawOne.mockResolvedValue({ sum: null });

      transactionsRepository.createQueryBuilder
        .mockReturnValueOnce(txQb)
        .mockReturnValueOnce(reconciledQb)
        .mockReturnValueOnce(clearedQb);

      const result = await service.getReconciliationData(
        "user-1",
        "account-1",
        "2026-01-31",
        100,
      );

      expect(result.reconciledBalance).toBe(0);
      expect(result.clearedBalance).toBe(0);
      expect(result.difference).toBe(100);
    });

    it("verifies account ownership", async () => {
      accountsService.findOne.mockResolvedValue(mockAccount);

      const txQb = createMockQueryBuilder();
      const reconciledQb = createMockQueryBuilder();
      reconciledQb.getRawOne.mockResolvedValue({ sum: null });
      const clearedQb = createMockQueryBuilder();
      clearedQb.getRawOne.mockResolvedValue({ sum: null });

      transactionsRepository.createQueryBuilder
        .mockReturnValueOnce(txQb)
        .mockReturnValueOnce(reconciledQb)
        .mockReturnValueOnce(clearedQb);

      await service.getReconciliationData(
        "user-1",
        "account-1",
        "2026-01-31",
        0,
      );

      expect(accountsService.findOne).toHaveBeenCalledWith(
        "user-1",
        "account-1",
      );
    });

    it("lists rows dated after the statement date, but sums cleared rows only up to it", async () => {
      accountsService.findOne.mockResolvedValue(mockAccount);

      const txQb = createMockQueryBuilder();
      const reconciledQb = createMockQueryBuilder();
      reconciledQb.getRawOne.mockResolvedValue({ sum: null });
      const clearedQb = createMockQueryBuilder();
      clearedQb.getRawOne.mockResolvedValue({ sum: null });

      transactionsRepository.createQueryBuilder
        .mockReturnValueOnce(txQb)
        .mockReturnValueOnce(reconciledQb)
        .mockReturnValueOnce(clearedQb);

      await service.getReconciliationData(
        "user-1",
        "account-1",
        "2026-02-15",
        0,
      );

      // The statement date decides which rows start ticked (client side),
      // never which rows are listed.
      const listingClauses: string[] = txQb.andWhere.mock.calls.map(
        ([clause]) => clause,
      );
      expect(listingClauses).toContain("transaction.status IN (:...statuses)");
      expect(
        listingClauses.filter((clause) => clause.includes("transactionDate")),
      ).toEqual([]);
      expect(clearedQb.andWhere).toHaveBeenCalledWith(
        "transaction.transactionDate <= :statementDate",
        { statementDate: "2026-02-15" },
      );
    });
  });

  describe("bulkReconcile", () => {
    const createMockQueryBuilder = (overrides?: Record<string, jest.Mock>) => {
      const mockQb: Record<string, jest.Mock> = {
        leftJoinAndSelect: jest.fn().mockReturnThis(),
        leftJoin: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        setLock: jest.fn().mockReturnThis(),
        addOrderBy: jest.fn().mockReturnThis(),
        skip: jest.fn().mockReturnThis(),
        take: jest.fn().mockReturnThis(),
        select: jest.fn().mockReturnThis(),
        addSelect: jest.fn().mockReturnThis(),
        groupBy: jest.fn().mockReturnThis(),
        setParameter: jest.fn().mockReturnThis(),
        getMany: jest.fn().mockResolvedValue([]),
        getManyAndCount: jest.fn().mockResolvedValue([[], 0]),
        getCount: jest.fn().mockResolvedValue(0),
        getRawMany: jest.fn().mockResolvedValue([]),
        getRawOne: jest.fn().mockResolvedValue(null),
        getQuery: jest.fn().mockReturnValue("SELECT 1"),
        getParameters: jest.fn().mockReturnValue({}),
        limit: jest.fn().mockReturnThis(),
        update: jest.fn().mockReturnThis(),
        set: jest.fn().mockReturnThis(),
        execute: jest.fn().mockResolvedValue({ affected: 2 }),
        ...overrides,
      };
      return mockQb;
    };

    it("returns 0 for empty transaction IDs", async () => {
      const result = await service.bulkReconcile(
        "user-1",
        "account-1",
        [],
        "2026-01-31",
      );

      expect(result).toEqual({ reconciled: 0 });
    });

    it("throws when some transactions are not found", async () => {
      const verifyQb = createMockQueryBuilder();
      verifyQb.getMany.mockResolvedValue([
        { id: "tx-1", userId: "user-1", accountId: "account-1" },
      ]);

      transactionsRepository.createQueryBuilder.mockReturnValue(verifyQb);
      // The account is locked first (FOR KEY SHARE) and is the caller's.
      (lockAccountRowKeyShare as jest.Mock).mockResolvedValueOnce({
        id: "account-1",
      });
      mockQueryRunner.manager.query.mockImplementation(async (sql: string) =>
        sql.includes("SELECT currency_code FROM accounts")
          ? [{ currency_code: "USD" }]
          : [],
      );

      await expect(
        service.bulkReconcile(
          "user-1",
          "account-1",
          ["tx-1", "tx-2"],
          "2026-01-31",
        ),
      ).rejects.toThrow(BadRequestException);
      expect(
        mockQueryRunner.manager.query.mock.calls.some((call: unknown[]) =>
          String(call[0]).includes("INSERT INTO account_statements"),
        ),
      ).toBe(false);
    });

    it("reconciles all specified transactions", async () => {
      const verifyQb = createMockQueryBuilder();
      verifyQb.getMany.mockResolvedValue([
        { id: "tx-1", userId: "user-1", accountId: "account-1" },
        { id: "tx-2", userId: "user-1", accountId: "account-1" },
      ]);

      const updateQb = createMockQueryBuilder();
      updateQb.execute.mockResolvedValue({ affected: 2 });

      transactionsRepository.createQueryBuilder
        .mockReturnValueOnce(verifyQb) // verification query
        .mockReturnValueOnce(updateQb); // update query
      // The statement the reconcile records (INV-STATEMENT-001), under the
      // account's lock and at its currency's places.
      (lockAccountRowKeyShare as jest.Mock).mockResolvedValueOnce({
        id: "account-1",
      });
      mockQueryRunner.manager.query.mockImplementation(async (sql: string) =>
        sql.includes("SELECT currency_code FROM accounts")
          ? [{ currency_code: "USD" }]
          : sql.includes("INSERT INTO account_statements")
            ? [{ id: "st-1", created: true }]
            : [],
      );

      const result = await service.bulkReconcile(
        "user-1",
        "account-1",
        ["tx-1", "tx-2"],
        "2026-01-31",
        -1234.567,
      );

      expect(result).toEqual({ reconciled: 2 });
      expect(accountsService.findOne).toHaveBeenCalledWith(
        "user-1",
        "account-1",
      );
      const insert = mockQueryRunner.manager.query.mock.calls.find(
        (call: unknown[]) =>
          String(call[0]).includes("INSERT INTO account_statements"),
      );
      // USD is registered at two places in this spec; money keeps four.
      expect(insert?.[1]).toEqual([
        "user-1",
        "account-1",
        "2026-01-31",
        -1234.567,
      ]);
    });
  });

  describe("getSummary", () => {
    const createMockQueryBuilder = (overrides?: Record<string, jest.Mock>) => {
      const mockQb: Record<string, jest.Mock> = {} as Record<string, jest.Mock>;
      const executeBrackets = (condition: unknown) => {
        if (condition instanceof Brackets) {
          (condition as any).whereFactory(mockQb);
        }
      };
      Object.assign(mockQb, {
        leftJoinAndSelect: jest.fn().mockReturnValue(mockQb),
        leftJoin: jest.fn().mockReturnValue(mockQb),
        where: jest.fn().mockImplementation((condition: unknown) => {
          executeBrackets(condition);
          return mockQb;
        }),
        andWhere: jest.fn().mockImplementation((condition: unknown) => {
          executeBrackets(condition);
          return mockQb;
        }),
        orWhere: jest.fn().mockImplementation((condition: unknown) => {
          executeBrackets(condition);
          return mockQb;
        }),
        orderBy: jest.fn().mockReturnValue(mockQb),
        addOrderBy: jest.fn().mockReturnValue(mockQb),
        skip: jest.fn().mockReturnValue(mockQb),
        take: jest.fn().mockReturnValue(mockQb),
        select: jest.fn().mockReturnValue(mockQb),
        addSelect: jest.fn().mockReturnValue(mockQb),
        groupBy: jest.fn().mockReturnValue(mockQb),
        addGroupBy: jest.fn().mockReturnValue(mockQb),
        setParameter: jest.fn().mockReturnValue(mockQb),
        getMany: jest.fn().mockResolvedValue([]),
        getManyAndCount: jest.fn().mockResolvedValue([[], 0]),
        getCount: jest.fn().mockResolvedValue(0),
        getRawMany: jest.fn().mockResolvedValue([]),
        getRawOne: jest.fn().mockResolvedValue(null),
        getQuery: jest.fn().mockReturnValue("SELECT 1"),
        getParameters: jest.fn().mockReturnValue({}),
        limit: jest.fn().mockReturnValue(mockQb),
        update: jest.fn().mockReturnValue(mockQb),
        set: jest.fn().mockReturnValue(mockQb),
        execute: jest.fn().mockResolvedValue({ affected: 0 }),
        ...overrides,
      });
      return mockQb;
    };

    it("returns aggregated summary by currency", async () => {
      const mockQb = createMockQueryBuilder();
      mockQb.getRawMany.mockResolvedValue([
        {
          currencyCode: "USD",
          totalIncome: "500",
          totalExpenses: "200",
          transactionCount: "10",
        },
        {
          currencyCode: "CAD",
          totalIncome: "300",
          totalExpenses: "100",
          transactionCount: "5",
        },
      ]);
      transactionsRepository.createQueryBuilder.mockReturnValue(mockQb);

      const result = await service.getSummary("user-1");

      // Deliberate change: USD and CAD are unlike units, so the top-level
      // totals are null across currencies (#2365 R3); `converted` answers.
      expect(result.totalIncome).toBeNull();
      expect(result.totalExpenses).toBeNull();
      expect(result.netCashFlow).toBeNull();
      expect(result.transactionCount).toBe(15);
      expect(result.byCurrency.USD).toEqual({
        totalIncome: 500,
        totalExpenses: 200,
        netCashFlow: 300,
        transactionCount: 10,
      });
      expect(result.byCurrency.CAD).toEqual({
        totalIncome: 300,
        totalExpenses: 100,
        netCashFlow: 200,
        transactionCount: 5,
      });
    });

    it("returns zeros for no transactions", async () => {
      const mockQb = createMockQueryBuilder();
      mockQb.getRawMany.mockResolvedValue([]);
      transactionsRepository.createQueryBuilder.mockReturnValue(mockQb);

      const result = await service.getSummary("user-1");

      expect(result.totalIncome).toBe(0);
      expect(result.totalExpenses).toBe(0);
      expect(result.netCashFlow).toBe(0);
      expect(result.transactionCount).toBe(0);
      expect(result.byCurrency).toEqual({});
    });

    it("filters by accountIds", async () => {
      const mockQb = createMockQueryBuilder();
      mockQb.getRawMany.mockResolvedValue([]);
      transactionsRepository.createQueryBuilder.mockReturnValue(mockQb);

      await service.getSummary("user-1", ["acc-1"]);

      expect(mockQb.andWhere).toHaveBeenCalledWith(
        "transaction.accountId IN (:...accountIds)",
        { accountIds: ["acc-1"] },
      );
    });

    it("filters by date range", async () => {
      const mockQb = createMockQueryBuilder();
      mockQb.getRawMany.mockResolvedValue([]);
      transactionsRepository.createQueryBuilder.mockReturnValue(mockQb);

      await service.getSummary("user-1", undefined, "2026-01-01", "2026-06-30");

      expect(mockQb.andWhere).toHaveBeenCalledWith(
        "transaction.transactionDate >= :startDate",
        { startDate: "2026-01-01" },
      );
      expect(mockQb.andWhere).toHaveBeenCalledWith(
        "transaction.transactionDate <= :endDate",
        { endDate: "2026-06-30" },
      );
    });

    it("handles 'uncategorized' category filter with account join", async () => {
      const mockQb = createMockQueryBuilder();
      mockQb.getRawMany.mockResolvedValue([]);
      transactionsRepository.createQueryBuilder.mockReturnValue(mockQb);

      await service.getSummary("user-1", undefined, undefined, undefined, [
        "uncategorized",
      ]);

      expect(mockQb.leftJoin).toHaveBeenCalledWith(
        "transaction.account",
        "summaryAccount",
      );
      // Uncategorized condition is now inside a Brackets callback
      expect(mockQb.andWhere).toHaveBeenCalledWith(expect.any(Brackets));
      expect(mockQb.where).toHaveBeenCalledWith(
        expect.stringContaining("transaction.categoryId IS NULL"),
      );
    });

    it("handles 'transfer' category filter", async () => {
      const mockQb = createMockQueryBuilder();
      mockQb.getRawMany.mockResolvedValue([]);
      transactionsRepository.createQueryBuilder.mockReturnValue(mockQb);

      await service.getSummary("user-1", undefined, undefined, undefined, [
        "transfer",
      ]);

      // Transfer condition is now inside a Brackets callback
      expect(mockQb.andWhere).toHaveBeenCalledWith(expect.any(Brackets));
      expect(mockQb.where).toHaveBeenCalledWith(
        "(transaction.isTransfer = true OR splits.transferAccountId IS NOT NULL)",
      );
    });

    it("handles regular category filter with children and joins splits", async () => {
      const mockQb = createMockQueryBuilder();
      mockQb.getRawMany.mockResolvedValue([]);
      transactionsRepository.createQueryBuilder.mockReturnValue(mockQb);
      categoriesRepository.find.mockResolvedValue([
        { id: "cat-1", parentId: null },
        { id: "cat-child", parentId: "cat-1" },
      ]);

      await service.getSummary("user-1", undefined, undefined, undefined, [
        "cat-1",
      ]);

      expect(mockQb.leftJoin).toHaveBeenCalledWith(
        "transaction.splits",
        "splits",
      );
      // Category IDs are now passed inline via Brackets
      expect(mockQb.where).toHaveBeenCalledWith(
        "transaction.categoryId = ANY(:summaryCategoryIds)",
        {
          summaryCategoryIds: expect.arrayContaining(["cat-1", "cat-child"]),
        },
      );
    });

    it("filters by payeeIds", async () => {
      const mockQb = createMockQueryBuilder();
      mockQb.getRawMany.mockResolvedValue([]);
      transactionsRepository.createQueryBuilder.mockReturnValue(mockQb);

      await service.getSummary(
        "user-1",
        undefined,
        undefined,
        undefined,
        undefined,
        ["payee-1"],
      );

      expect(mockQb.andWhere).toHaveBeenCalledWith(
        "transaction.payeeId = ANY(:payeeFilterInclude)",
        { payeeFilterInclude: ["payee-1"] },
      );
    });

    // The figures drawn above the list describe the rows it shows: each
    // wrapper hands the register's own filters to the one filtered query.
    it.each([
      [
        "getSummary",
        (filters: RegisterTotalsFilters) =>
          service.getSummary(
            "user-1",
            undefined,
            undefined,
            undefined,
            undefined,
            undefined,
            undefined,
            20,
            undefined,
            undefined,
            undefined,
            false,
            undefined,
            filters,
          ),
      ],
      [
        "getMonthlyTotals",
        (filters: RegisterTotalsFilters) =>
          service.getMonthlyTotals(
            "user-1",
            undefined,
            undefined,
            undefined,
            undefined,
            undefined,
            undefined,
            20,
            undefined,
            undefined,
            undefined,
            undefined,
            false,
            undefined,
            undefined,
            undefined,
            filters,
          ),
      ],
      [
        "getGroupedTotals",
        (filters: RegisterTotalsFilters) =>
          service.getGroupedTotals("user-1", {
            groupBy: "payee",
            amountFrom: 20,
            ...filters,
          }),
      ],
      [
        "getTagKeyBreakdown",
        (filters: RegisterTotalsFilters) =>
          service.getTagKeyBreakdown("user-1", "country", {
            amountFrom: 20,
            ...filters,
          }),
      ],
    ])(
      "%s narrows by the register's status and amount direction",
      async (_name, read) => {
        const mockQb = createMockQueryBuilder({
          getRawMany: jest.fn().mockResolvedValue([]),
          innerJoin: jest.fn().mockReturnThis(),
          addGroupBy: jest.fn().mockReturnThis(),
          getQueryAndParameters: jest.fn().mockReturnValue(["SELECT 1", []]),
        });
        transactionsRepository.createQueryBuilder.mockReturnValue(mockQb);

        await read({
          statuses: [TransactionStatus.CLEARED],
          amountDirection: "out",
        });

        expect(mockQb.andWhere).toHaveBeenCalledWith(
          "transaction.status IN (:...totalsStatuses)",
          { totalsStatuses: [TransactionStatus.CLEARED] },
        );
        expect(mockQb.andWhere).toHaveBeenCalledWith(
          "ABS(transaction.amount) >= :amountFrom",
          { amountFrom: 20 },
        );
        expect(mockQb.andWhere).toHaveBeenCalledWith("transaction.amount < 0");
      },
    );

    it("filters by search and joins splits when no category filter", async () => {
      const mockQb = createMockQueryBuilder();
      mockQb.getRawMany.mockResolvedValue([]);
      transactionsRepository.createQueryBuilder.mockReturnValue(mockQb);

      await service.getSummary(
        "user-1",
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        "test search",
      );

      expect(mockQb.leftJoin).toHaveBeenCalledWith(
        "transaction.splits",
        "splits",
      );
      expect(mockQb.andWhere).toHaveBeenCalledWith(
        ...expectedSearch("test search", {
          transaction: "transaction",
          splits: "splits",
        }),
      );
    });

    it("skips null currencyCode rows", async () => {
      const mockQb = createMockQueryBuilder();
      mockQb.getRawMany.mockResolvedValue([
        {
          currencyCode: null,
          totalIncome: "100",
          totalExpenses: "50",
          transactionCount: "3",
        },
      ]);
      transactionsRepository.createQueryBuilder.mockReturnValue(mockQb);

      const result = await service.getSummary("user-1");

      expect(result.totalIncome).toBe(100);
      expect(result.totalExpenses).toBe(50);
      expect(result.byCurrency).toEqual({});
    });
  });

  describe("getSplits", () => {
    it("returns splits for a transaction", async () => {
      const mockTx = {
        id: "tx-1",
        userId: "user-1",
        splits: [],
      };
      transactionsRepository.findOne.mockResolvedValue(mockTx);

      const mockSplits = [
        {
          id: "split-1",
          transactionId: "tx-1",
          amount: -60,
          categoryId: "cat-1",
        },
        {
          id: "split-2",
          transactionId: "tx-1",
          amount: -40,
          categoryId: "cat-2",
        },
      ];
      splitsRepository.find.mockResolvedValue(mockSplits);

      const result = await service.getSplits("user-1", "tx-1");

      expect(result).toEqual(mockSplits);
      expect(splitsRepository.find).toHaveBeenCalledWith({
        where: { transactionId: "tx-1" },
        relations: ["category", "transferAccount", "investmentTransaction"],
        order: { createdAt: "ASC" },
      });
    });

    it("verifies user access before returning splits", async () => {
      transactionsRepository.findOne.mockResolvedValue(null);

      await expect(service.getSplits("user-1", "tx-1")).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe("updateSplits", () => {
    it("validates, deletes old splits, and creates new ones", async () => {
      const mockTx = {
        id: "tx-1",
        userId: "user-1",
        currencyCode: "USD",
        accountId: "account-1",
        amount: -100,
        transactionDate: "2026-01-15",
        payeeName: "Store",
        splits: [],
      };
      transactionsRepository.findOne.mockResolvedValue(mockTx);
      splitsRepository.find.mockResolvedValue([]); // deleteSplitSideEffects finds no transfer legs

      const newSplits = [
        { amount: -60, categoryId: "cat-1" },
        { amount: -40, categoryId: "cat-2" },
      ];

      await service.updateSplits("user-1", "tx-1", newSplits as any);

      expect(splitsRepository.delete).toHaveBeenCalledWith({
        transactionId: "tx-1",
      });
      expect(splitsRepository.create).toHaveBeenCalledTimes(2);
      expect(transactionsRepository.update).toHaveBeenCalledWith("tx-1", {
        isSplit: true,
        categoryId: null,
      });
    });

    it("rejects splits that do not sum to transaction amount", async () => {
      const mockTx = {
        id: "tx-1",
        userId: "user-1",
        currencyCode: "USD",
        amount: -100,
        splits: [],
      };
      transactionsRepository.findOne.mockResolvedValue(mockTx);

      await expect(
        service.updateSplits("user-1", "tx-1", [
          { amount: -30, categoryId: "cat-1" },
          { amount: -30, categoryId: "cat-2" },
        ] as any),
      ).rejects.toThrow("Split amounts");
    });

    it("cleans up linked transactions from old transfer splits", async () => {
      const mockTx = {
        id: "tx-1",
        userId: "user-1",
        currencyCode: "USD",
        accountId: "account-1",
        amount: -100,
        transactionDate: "2026-01-15",
        payeeName: null,
        splits: [],
      };
      transactionsRepository.findOne.mockResolvedValue(mockTx);

      // Old transfer split with linked transaction
      const oldLinkedTx = {
        id: "linked-tx-old",
        accountId: "account-2",
        amount: 60,
      };
      splitsRepository.find.mockResolvedValue([
        {
          id: "old-split",
          transactionId: "tx-1",
          linkedTransactionId: "linked-tx-old",
          transferAccountId: "account-2",
        },
      ]);
      transactionsRepository.findOne.mockResolvedValue(mockTx);
      transactionsRepository.find.mockResolvedValue([oldLinkedTx]);

      await service.updateSplits("user-1", "tx-1", [
        { amount: -60, categoryId: "cat-1" },
        { amount: -40, categoryId: "cat-2" },
      ] as any);

      expect(accountsService.updateBalance).toHaveBeenCalledWith(
        "account-2",
        -60,
      );
      // Conditional delete keyed on id + owner (FV4-002).
      expect(mockQueryRunner.manager.delete).toHaveBeenCalledWith(Transaction, {
        id: oldLinkedTx.id,
        userId: "user-1",
      });
      expect(transactionsRepository.remove).not.toHaveBeenCalledWith(
        oldLinkedTx,
      );
    });
  });

  describe("addSplit", () => {
    it("adds a split to a transaction", async () => {
      const mockTx = {
        id: "tx-1",
        userId: "user-1",
        currencyCode: "USD",
        accountId: "account-1",
        amount: -100,
        transactionDate: "2026-01-15",
        payeeName: "Store",
        isSplit: true,
        splits: [],
      };
      transactionsRepository.findOne.mockResolvedValue(mockTx);

      const existingSplits = [
        { id: "split-1", amount: -60, transactionId: "tx-1" },
      ];
      splitsRepository.find.mockResolvedValue(existingSplits);

      const savedSplit = {
        id: "split-new",
        transactionId: "tx-1",
        amount: -40,
        categoryId: "cat-2",
      };
      splitsRepository.save.mockResolvedValue(savedSplit);
      splitsRepository.findOne.mockResolvedValue({
        ...savedSplit,
        category: { id: "cat-2", name: "Groceries" },
      });

      const result = await service.addSplit("user-1", "tx-1", {
        amount: -40,
        categoryId: "cat-2",
      } as any);

      expect(result.id).toBe("split-new");
      expect(splitsRepository.save).toHaveBeenCalled();
    });

    it("throws when adding split would exceed transaction amount", async () => {
      const mockTx = {
        id: "tx-1",
        userId: "user-1",
        currencyCode: "USD",
        amount: -100,
        splits: [],
      };
      transactionsRepository.findOne.mockResolvedValue(mockTx);

      // Existing splits sum to -90
      splitsRepository.find.mockResolvedValue([
        { id: "split-1", amount: -90, transactionId: "tx-1" },
      ]);

      await expect(
        service.addSplit("user-1", "tx-1", {
          amount: -20,
          categoryId: "cat-1",
        } as any),
      ).rejects.toThrow(
        "Adding this split would exceed the transaction amount",
      );
    });

    it("creates linked transaction for transfer splits", async () => {
      const mockTx = {
        id: "tx-1",
        userId: "user-1",
        currencyCode: "USD",
        accountId: "account-1",
        amount: -100,
        transactionDate: "2026-01-15",
        payeeName: null,
        isSplit: true,
        splits: [],
      };
      transactionsRepository.findOne.mockResolvedValue(mockTx);

      const existingSplits = [
        { id: "split-1", amount: -60, transactionId: "tx-1" },
      ];
      splitsRepository.find.mockResolvedValue(existingSplits);

      const savedSplit = {
        id: "split-new",
        transactionId: "tx-1",
        amount: -40,
      };
      splitsRepository.save.mockResolvedValue(savedSplit);

      const linkedTx = { id: "linked-tx-1", userId: "user-1" };
      transactionsRepository.save.mockResolvedValue(linkedTx);
      transactionsRepository.create.mockReturnValue(linkedTx);

      const targetAccount = {
        ...mockAccount,
        id: "account-2",
        name: "Savings",
        currencyCode: "USD",
      };
      const sourceAccount = {
        ...mockAccount,
        id: "account-1",
        name: "Checking",
      };
      // addSplit resolves exactly two accounts: the transfer target, then the
      // parent's own account. The chain previously began with `mockTx` -- a
      // transaction where an account was expected -- so `targetAccount` was read
      // as a row with no currencyCode. It went unnoticed while nothing read that
      // field; the counterpart's amount now depends on it.
      accountsService.findOne
        .mockResolvedValueOnce(targetAccount)
        .mockResolvedValueOnce(sourceAccount);

      splitsRepository.findOne.mockResolvedValue({
        ...savedSplit,
        linkedTransactionId: "linked-tx-1",
        transferAccount: targetAccount,
      });

      await service.addSplit("user-1", "tx-1", {
        amount: -40,
        transferAccountId: "account-2",
      } as any);

      expect(transactionsRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          accountId: "account-2",
          amount: 40,
          isTransfer: true,
        }),
      );
      expect(accountsService.updateBalance).toHaveBeenCalledWith(
        "account-2",
        40,
      );
      expect(splitsRepository.update).toHaveBeenCalledWith("split-new", {
        linkedTransactionId: "linked-tx-1",
      });
    });

    it("marks transaction as split when reaching 2+ splits", async () => {
      const mockTx = {
        id: "tx-1",
        userId: "user-1",
        currencyCode: "USD",
        accountId: "account-1",
        amount: -100,
        isSplit: false,
        splits: [],
      };
      transactionsRepository.findOne.mockResolvedValue(mockTx);

      // One existing split
      splitsRepository.find.mockResolvedValue([
        { id: "split-1", amount: -60, transactionId: "tx-1" },
      ]);

      const savedSplit = {
        id: "split-new",
        transactionId: "tx-1",
        amount: -40,
      };
      splitsRepository.save.mockResolvedValue(savedSplit);
      splitsRepository.findOne.mockResolvedValue({
        ...savedSplit,
        category: null,
      });

      await service.addSplit("user-1", "tx-1", {
        amount: -40,
        categoryId: "cat-2",
      } as any);

      expect(transactionsRepository.update).toHaveBeenCalledWith("tx-1", {
        isSplit: true,
        categoryId: null,
      });
    });

    it("does not mark as split if already marked", async () => {
      const mockTx = {
        id: "tx-1",
        userId: "user-1",
        currencyCode: "USD",
        accountId: "account-1",
        amount: -100,
        isSplit: true,
        splits: [],
      };
      transactionsRepository.findOne.mockResolvedValue(mockTx);

      // Already 2 splits, adding a third
      splitsRepository.find.mockResolvedValue([
        { id: "split-1", amount: -40, transactionId: "tx-1" },
        { id: "split-2", amount: -30, transactionId: "tx-1" },
      ]);

      const savedSplit = {
        id: "split-new",
        transactionId: "tx-1",
        amount: -30,
      };
      splitsRepository.save.mockResolvedValue(savedSplit);
      splitsRepository.findOne.mockResolvedValue({
        ...savedSplit,
        category: null,
      });

      await service.addSplit("user-1", "tx-1", {
        amount: -30,
        categoryId: "cat-3",
      } as any);

      // Should not call update to set isSplit since it's already true
      const updateCalls = transactionsRepository.update.mock.calls.filter(
        (call: any[]) => call[1]?.isSplit !== undefined,
      );
      expect(updateCalls.length).toBe(0);
    });
  });

  describe("removeSplit", () => {
    it("removes a split from a transaction", async () => {
      const mockTx = {
        id: "tx-1",
        userId: "user-1",
        accountId: "account-1",
        amount: -100,
        isSplit: true,
        splits: [],
      };
      transactionsRepository.findOne.mockResolvedValue(mockTx);

      const splitToRemove = {
        id: "split-1",
        transactionId: "tx-1",
        amount: -30,
        linkedTransactionId: null,
        transferAccountId: null,
      };
      splitsRepository.findOne.mockResolvedValueOnce(splitToRemove);

      // After removal, 2 splits remain - stays as split
      const remainingSplits = [
        { id: "split-2", amount: -40 },
        { id: "split-3", amount: -30 },
      ];
      splitsRepository.find.mockResolvedValue(remainingSplits);

      await service.removeSplit("user-1", "tx-1", "split-1");

      expect(splitsRepository.remove).toHaveBeenCalledWith(splitToRemove);
    });

    it("throws when split not found", async () => {
      transactionsRepository.findOne.mockResolvedValue({
        id: "tx-1",
        userId: "user-1",
        splits: [],
      });
      splitsRepository.findOne.mockResolvedValue(null);

      await expect(
        service.removeSplit("user-1", "tx-1", "nonexistent"),
      ).rejects.toThrow(NotFoundException);
    });

    it("cleans up linked transaction when removing transfer split", async () => {
      const mockTx = {
        id: "tx-1",
        userId: "user-1",
        isSplit: true,
        splits: [],
      };
      transactionsRepository.findOne.mockResolvedValue(mockTx);

      const linkedTx = {
        id: "linked-tx-1",
        accountId: "account-2",
        amount: 40,
      };

      const splitToRemove = {
        id: "split-1",
        transactionId: "tx-1",
        amount: -40,
        linkedTransactionId: "linked-tx-1",
        transferAccountId: "account-2",
      };
      splitsRepository.findOne.mockResolvedValueOnce(splitToRemove);

      transactionsRepository.findOne.mockResolvedValueOnce(mockTx); // findOne for access check
      // The leg is locked in the batch with any kept leg, before the first
      // write (issue #2039), so the committed row comes from the batch read.
      transactionsRepository.find.mockResolvedValue([linkedTx]);

      // After removal, still 2 remaining
      splitsRepository.find.mockResolvedValue([
        { id: "split-2", amount: -30 },
        { id: "split-3", amount: -30 },
      ]);

      await service.removeSplit("user-1", "tx-1", "split-1");

      expect(accountsService.updateBalance).toHaveBeenCalledWith(
        "account-2",
        -40,
      );
      // Conditional delete keyed on id + owner, not `remove(entity)`: the
      // reversal above is gated on this call being the one that removed the row
      // (audit FV4-002).
      expect(mockQueryRunner.manager.delete).toHaveBeenCalledWith(Transaction, {
        id: linkedTx.id,
        userId: "user-1",
      });
      expect(transactionsRepository.remove).not.toHaveBeenCalledWith(linkedTx);
    });

    it("converts to simple transaction when fewer than 2 splits remain (1 left)", async () => {
      const mockTx = {
        id: "tx-1",
        userId: "user-1",
        accountId: "account-1",
        amount: -100,
        isSplit: true,
        splits: [],
      };
      transactionsRepository.findOne.mockResolvedValue(mockTx);

      const splitToRemove = {
        id: "split-1",
        transactionId: "tx-1",
        amount: -50,
        linkedTransactionId: null,
        transferAccountId: null,
      };
      splitsRepository.findOne.mockResolvedValueOnce(splitToRemove);

      // After removal, only 1 split remains
      const lastSplit = {
        id: "split-2",
        transactionId: "tx-1",
        amount: -50,
        categoryId: "cat-1",
        linkedTransactionId: null,
        transferAccountId: null,
      };
      splitsRepository.find.mockResolvedValue([lastSplit]);

      await service.removeSplit("user-1", "tx-1", "split-1");

      // The removed line's money leaves the parent (issue #2025).
      expect(transactionsRepository.update).toHaveBeenCalledWith("tx-1", {
        amount: -50,
      });
      expect(accountsService.updateBalance).toHaveBeenCalledWith(
        "account-1",
        50,
      );
      expect(transactionsRepository.update).toHaveBeenCalledWith("tx-1", {
        isSplit: false,
        categoryId: "cat-1",
      });
      expect(splitsRepository.remove).toHaveBeenCalledWith(lastSplit);
    });

    it("converts back to simple when 0 splits remain", async () => {
      const mockTx = {
        id: "tx-1",
        userId: "user-1",
        isSplit: true,
        splits: [],
      };
      transactionsRepository.findOne.mockResolvedValue(mockTx);

      const splitToRemove = {
        id: "split-1",
        transactionId: "tx-1",
        amount: -100,
        linkedTransactionId: null,
        transferAccountId: null,
      };
      splitsRepository.findOne.mockResolvedValueOnce(splitToRemove);

      // After removal, 0 splits remain
      splitsRepository.find.mockResolvedValue([]);

      await service.removeSplit("user-1", "tx-1", "split-1");

      expect(transactionsRepository.update).toHaveBeenCalledWith("tx-1", {
        isSplit: false,
      });
    });

    it("makes the parent the last remaining transfer split and keeps its leg", async () => {
      const mockTx = {
        id: "tx-1",
        userId: "user-1",
        accountId: "account-1",
        amount: -100,
        isSplit: true,
        splits: [],
      };

      const splitToRemove = {
        id: "split-1",
        transactionId: "tx-1",
        amount: -50,
        linkedTransactionId: null,
        transferAccountId: null,
      };
      splitsRepository.findOne.mockResolvedValueOnce(splitToRemove);

      const lastSplitLinkedTx = {
        id: "linked-tx-last",
        accountId: "account-2",
        amount: 50,
      };

      // After removal, 1 transfer split remains
      const lastSplit = {
        id: "split-2",
        transactionId: "tx-1",
        amount: -50,
        categoryId: null,
        linkedTransactionId: "linked-tx-last",
        transferAccountId: "account-2",
      };
      splitsRepository.find.mockResolvedValue([lastSplit]);

      transactionsRepository.findOne.mockResolvedValueOnce(mockTx); // removeSplit -> findOne
      // The kept leg is locked in one batch before the first write (issue
      // #2039), so the committed row comes from the batch read.
      transactionsRepository.find.mockResolvedValue([lastSplitLinkedTx]);

      await service.removeSplit("user-1", "tx-1", "split-1");

      // The last line's leg is the request's survivor, not its casualty
      // (issue #2025): neither deleted nor reversed.
      expect(mockQueryRunner.manager.delete).not.toHaveBeenCalledWith(
        Transaction,
        expect.objectContaining({ id: lastSplitLinkedTx.id }),
      );
      expect(accountsService.updateBalance).not.toHaveBeenCalledWith(
        "account-2",
        expect.anything(),
      );
      expect(accountsService.updateBalance).toHaveBeenCalledWith(
        "account-1",
        50,
      );
      expect(transactionsRepository.update).toHaveBeenCalledWith("tx-1", {
        isSplit: false,
        isTransfer: true,
        categoryId: null,
        linkedTransactionId: lastSplitLinkedTx.id,
      });
      expect(transactionsRepository.update).toHaveBeenCalledWith(
        lastSplitLinkedTx.id,
        { linkedTransactionId: "tx-1" },
      );
    });
  });

  describe("update with splits", () => {
    const mockTx = {
      id: "tx-1",
      userId: "user-1",
      accountId: "account-1",
      amount: -100,
      status: TransactionStatus.UNRECONCILED,
      isSplit: false,
      transactionDate: "2026-01-15",
      payeeName: null,
      splits: [],
    };

    it("creates splits when providing new splits array", async () => {
      transactionsRepository.findOne.mockResolvedValue({ ...mockTx });
      splitsRepository.find.mockResolvedValue([]); // deleteSplitSideEffects

      await service.update("user-1", "tx-1", {
        splits: [
          { amount: -60, categoryId: "cat-1" },
          { amount: -40, categoryId: "cat-2" },
        ],
      } as any);

      expect(splitsRepository.delete).toHaveBeenCalledWith({
        transactionId: "tx-1",
      });
      expect(splitsRepository.create).toHaveBeenCalledTimes(2);
      expect(transactionsRepository.update).toHaveBeenCalledWith(
        "tx-1",
        expect.objectContaining({
          isSplit: true,
          categoryId: null,
        }),
      );
    });

    it("converts back to simple when providing empty splits array", async () => {
      transactionsRepository.findOne.mockResolvedValue({
        ...mockTx,
        isSplit: true,
      });
      splitsRepository.find.mockResolvedValue([]); // deleteSplitSideEffects

      await service.update("user-1", "tx-1", {
        splits: [],
      } as any);

      expect(splitsRepository.delete).toHaveBeenCalledWith({
        transactionId: "tx-1",
      });
      expect(transactionsRepository.update).toHaveBeenCalledWith(
        "tx-1",
        expect.objectContaining({ isSplit: false }),
      );
    });

    describe("an amount edit on a split parent", () => {
      const splitTx = { ...mockTx, isSplit: true };

      it("refuses a changed amount without splits, before any write", async () => {
        transactionsRepository.findOne.mockResolvedValue({ ...splitTx });
        const beforeWrite = jest.fn();

        await expect(
          service.update("user-1", "tx-1", { amount: -150 } as any, {
            beforeWrite,
          }),
        ).rejects.toThrow(BadRequestException);

        expect(beforeWrite).not.toHaveBeenCalled();
        expect(transactionsRepository.update).not.toHaveBeenCalled();
        expect(splitsRepository.delete).not.toHaveBeenCalled();
      });

      it("refuses a changed amount with splits: null, before any write", async () => {
        transactionsRepository.findOne.mockResolvedValue({ ...splitTx });

        await expect(
          service.update("user-1", "tx-1", {
            amount: -150,
            splits: null,
          } as any),
        ).rejects.toThrow(BadRequestException);

        expect(transactionsRepository.update).not.toHaveBeenCalled();
        expect(splitsRepository.delete).not.toHaveBeenCalled();
      });

      it("allows an amount equal to the stored one (forms resend it)", async () => {
        transactionsRepository.findOne.mockResolvedValue({ ...splitTx });
        splitsRepository.find.mockResolvedValue([]);

        await expect(
          service.update("user-1", "tx-1", { amount: -100 } as any),
        ).resolves.toBeDefined();
      });

      it("allows a changed amount accompanied by splits", async () => {
        transactionsRepository.findOne.mockResolvedValue({ ...splitTx });
        splitsRepository.find.mockResolvedValue([]);

        await expect(
          service.update("user-1", "tx-1", {
            amount: -150,
            splits: [
              { amount: -100, categoryId: "cat-1" },
              { amount: -50, categoryId: "cat-2" },
            ],
          } as any),
        ).resolves.toBeDefined();
      });
    });

    /**
     * A split replacement that names no new amount takes the parent amount from
     * the pre-transaction snapshot. Another request can change that amount while
     * this one waits for the parent row lock, and before the fix the replacement
     * was validated against the stale figure -- so a split set that does not sum
     * to its parent was accepted (audit FV4-002).
     */
    it("validates the replacement against the committed amount, not the caller's", async () => {
      transactionsRepository.findOne.mockResolvedValue({ ...mockTx });
      // Committed while this request waited: the parent is now -50.
      lockedRow = { ...mockTx, amount: -50 };
      splitsRepository.find.mockResolvedValue([]);

      await expect(
        service.update("user-1", "tx-1", {
          splits: [
            { amount: -60, categoryId: "cat-1" },
            { amount: -40, categoryId: "cat-2" },
          ],
        } as any),
      ).rejects.toThrow(BadRequestException);

      expect(splitsRepository.create).not.toHaveBeenCalled();
      expect(transactionsRepository.update).not.toHaveBeenCalled();
    });

    it("builds the replacement's counterparts from the committed parent fields", async () => {
      transactionsRepository.findOne.mockResolvedValue({
        ...mockTx,
        accountId: "account-stale",
        transactionDate: "2026-01-15",
        payeeName: "Stale Payee",
        payeeId: "payee-stale",
      });
      lockedRow = {
        ...mockTx,
        accountId: "account-committed",
        transactionDate: "2026-03-20",
        payeeName: "Committed Payee",
        payeeId: "payee-committed",
      };
      splitsRepository.find.mockResolvedValue([]);
      const createSplits = jest.spyOn(splitService, "createSplits");

      await service.update("user-1", "tx-1", {
        splits: [
          { amount: -60, categoryId: "cat-1" },
          { amount: -40, categoryId: "cat-2" },
        ],
      } as any);

      expect(createSplits).toHaveBeenCalledWith(
        "tx-1",
        expect.anything(),
        "user-1",
        "account-committed",
        new Date("2026-03-20"),
        "Committed Payee",
        "payee-committed",
        // The merged call also carries the committed parent's status (read off
        // the locked row) and the touched-accounts set for the post-commit
        // net-worth fan-out. Neither is what this test pins down, but the status
        // is another committed-parent field so it is asserted precisely.
        {
          parentStatus: TransactionStatus.UNRECONCILED,
          carriedSeries: [],
          touchedSecurityIds: expect.any(Set),
          legDates: [],
        },
        expect.any(Set),
      );
    });

    describe("the bond price recompute after a split parent write (INV-BOND-005, INV-CACHE-001)", () => {
      const markTouched =
        (id: string) => async (_t: string, _u: string, bond?: any) => {
          bond?.touchedSecurityIds?.add(id);
          return new Set<string>();
        };

      it("a replacement of the splits runs under one guard (verified after the successors are written) and dispatches the recompute after the commit", async () => {
        transactionsRepository.findOne.mockResolvedValue(mockTx);
        lockedRow = { ...mockTx };
        splitsRepository.find.mockResolvedValue([]);
        const deleteSideEffects = jest
          .spyOn(splitService, "deleteSplitSideEffects")
          .mockImplementation(markTouched("sec-old") as never);
        const recompute = jest
          .spyOn(splitService, "recomputeBondPricesAfterWrite")
          .mockResolvedValue(undefined);

        await service.update("user-1", "tx-1", {
          splits: [
            { amount: -60, categoryId: "cat-1" },
            { amount: -40, categoryId: "cat-2" },
          ],
        } as any);

        const bond = deleteSideEffects.mock.calls[0][2] as any;
        expect(bond.bondGuard).toEqual(
          expect.objectContaining({
            track: expect.any(Function),
            verify: expect.any(Function),
          }),
        );
        expect([...bond.touchedSecurityIds]).toEqual(["sec-old"]);
        expect(recompute).toHaveBeenCalledWith(
          "user-1",
          bond.touchedSecurityIds,
        );
        // After the transaction: the dispatch follows the last in-transaction
        // write of the parent, never precedes it.
        const lastWrite = Math.max(
          ...(mockQueryRunner.manager.update.mock
            .invocationCallOrder as number[]),
        );
        expect(recompute.mock.invocationCallOrder[0]).toBeGreaterThan(
          lastWrite,
        );
      });

      it("a void edit of a split parent hands the collector to the status pass and dispatches the recompute", async () => {
        transactionsRepository.findOne.mockResolvedValue({
          ...mockTx,
          isSplit: true,
          status: TransactionStatus.UNRECONCILED,
        });
        lockedRow = {
          ...mockTx,
          isSplit: true,
          status: TransactionStatus.UNRECONCILED,
        };
        splitsRepository.find.mockResolvedValue([]);
        const apply = jest
          .spyOn(splitService, "applyParentStatusToTransferCounterparts")
          .mockImplementation((async (
            _m: unknown,
            _id: string,
            _u: string,
            _s: unknown,
            touched?: Set<string>,
          ) => {
            touched?.add("sec-void");
            return new Set<string>();
          }) as never);
        const recompute = jest
          .spyOn(splitService, "recomputeBondPricesAfterWrite")
          .mockResolvedValue(undefined);
        // The row after the write reads as VOID.
        mockQueryRunner.manager.findOne.mockResolvedValue({
          ...mockTx,
          isSplit: true,
          status: TransactionStatus.VOID,
        });

        await service.update("user-1", "tx-1", {
          status: TransactionStatus.VOID,
        } as any);

        expect(apply).toHaveBeenCalledWith(
          expect.anything(),
          "tx-1",
          "user-1",
          TransactionStatus.VOID,
          expect.any(Set),
        );
        expect(recompute).toHaveBeenCalledWith(
          "user-1",
          expect.objectContaining({}),
        );
        expect([...(recompute.mock.calls[0][1] as Set<string>)]).toEqual([
          "sec-void",
        ]);
      });
    });

    /**
     * Lock order (`common/db/locks.ts`): advisory locks come before row locks.
     *
     * The generic `PATCH /transactions/:id` route reaches the holdings advisory
     * lock late -- through `deleteSplitSideEffects`, `createEmbeddedForSplit`
     * and `applyParentStatusToTransferCounterparts` ->
     * `applyParentStatusToEmbeddedRows` -- while
     * `InvestmentTransactionsService.update()` takes that advisory lock first
     * and then row-locks the same split parent. Advisory A then row P against
     * row P then advisory A is `40P01` for both, so the advisory lock is the
     * first statement of this transaction, not merely the first lock before the
     * balance write.
     */
    it("locks the embedded investment scopes before the parent's row lock", async () => {
      transactionsRepository.findOne.mockResolvedValue({
        ...mockTx,
        isSplit: true,
        status: TransactionStatus.VOID,
      });
      lockedRow = {
        ...mockTx,
        isSplit: true,
        status: TransactionStatus.UNRECONCILED,
      };
      splitsRepository.find.mockResolvedValue([]);
      const lockScopes = jest.spyOn(
        splitService,
        "lockEmbeddedInvestmentScopes",
      );

      // The module mock is shared across this file's tests, so its recorded
      // invocation order carries earlier cases' calls; the ordering assertion
      // below is about this run only.
      (lockTransactionRow as jest.Mock).mockClear();

      await service.update("user-1", "tx-1", {
        status: TransactionStatus.VOID,
      } as any);

      expect(lockScopes).toHaveBeenCalledWith(
        expect.anything(),
        "user-1",
        ["tx-1"],
        undefined,
      );
      expect(lockTransactionRow).toHaveBeenCalled();
      expect(lockScopes.mock.invocationCallOrder[0]).toBeLessThan(
        (lockTransactionRow as jest.Mock).mock.invocationCallOrder[0],
      );
    });
  });

  describe("update with account change", () => {
    it("adjusts both old and new account balances", async () => {
      const mockTx = {
        id: "tx-1",
        userId: "user-1",
        accountId: "account-1",
        amount: -50,
        status: TransactionStatus.UNRECONCILED,
        isSplit: false,
        splits: [],
      };

      const updatedTx = {
        ...mockTx,
        accountId: "account-2",
        amount: -50,
      };

      // First findOne: get existing transaction (update entry)
      // Second findOne: queryRunner.manager.findOne inside transaction
      // Third findOne: this.findOne after commit
      transactionsRepository.findOne
        .mockResolvedValueOnce({ ...mockTx })
        .mockResolvedValueOnce(updatedTx)
        .mockResolvedValueOnce(updatedTx);

      const newAccount = { ...mockAccount, id: "account-2", name: "Savings" };
      accountsService.findOne
        .mockResolvedValueOnce(mockAccount) // verify old account
        .mockResolvedValueOnce(newAccount); // verify new account

      await service.update("user-1", "tx-1", {
        accountId: "account-2",
      } as any);

      // Should remove amount from old account and add to new account
      expect(accountsService.updateBalance).toHaveBeenCalledWith(
        "account-1",
        50,
      ); // remove from old
      expect(accountsService.updateBalance).toHaveBeenCalledWith(
        "account-2",
        -50,
      ); // add to new
    });
  });

  describe("updateTransfer", () => {
    const fromTx = {
      id: "tx-from",
      userId: "user-1",
      accountId: "account-1",
      amount: -200,
      status: TransactionStatus.UNRECONCILED,
      isTransfer: true,
      linkedTransactionId: "tx-to",
      exchangeRate: 1,
      account: { ...mockAccount, id: "account-1", name: "Checking" },
      splits: [],
    };
    const toTx = {
      id: "tx-to",
      userId: "user-1",
      accountId: "account-2",
      amount: 200,
      status: TransactionStatus.UNRECONCILED,
      isTransfer: true,
      linkedTransactionId: "tx-from",
      exchangeRate: 1,
      account: { ...mockAccount, id: "account-2", name: "Savings" },
      splits: [],
    };

    it("throws when transaction is not a transfer", async () => {
      transactionsRepository.findOne.mockResolvedValue({
        id: "tx-1",
        userId: "user-1",
        isTransfer: false,
        linkedTransactionId: null,
        splits: [],
      });

      await expect(
        service.updateTransfer("user-1", "tx-1", { amount: 300 }),
      ).rejects.toThrow("Transaction is not a transfer");
    });

    it("throws when source and destination are the same", async () => {
      transactionsRepository.findOne
        .mockResolvedValueOnce({ ...fromTx })
        .mockResolvedValueOnce({ ...toTx });

      await expect(
        service.updateTransfer("user-1", "tx-from", {
          fromAccountId: "account-1",
          toAccountId: "account-1",
        }),
      ).rejects.toThrow("Source and destination accounts must be different");
    });

    it("updates amount and adjusts balances", async () => {
      // findOne returns from and to transactions for main query
      // Then returns again for the result
      transactionsRepository.findOne
        .mockResolvedValueOnce({ ...fromTx })
        .mockResolvedValueOnce({ ...toTx })
        .mockResolvedValueOnce({ ...fromTx, amount: -300 })
        .mockResolvedValueOnce({ ...toTx, amount: 300 });

      await service.updateTransfer("user-1", "tx-from", { amount: 300 });

      // Revert old balances
      expect(accountsService.updateBalance).toHaveBeenCalledWith(
        "account-1",
        200,
      ); // revert -200
      expect(accountsService.updateBalance).toHaveBeenCalledWith(
        "account-2",
        -200,
      ); // revert +200
      // Apply new balances
      expect(accountsService.updateBalance).toHaveBeenCalledWith(
        "account-1",
        -300,
      );
      expect(accountsService.updateBalance).toHaveBeenCalledWith(
        "account-2",
        300,
      );
    });

    describe("history entry for the edit", () => {
      const transferChangeEntries = () =>
        ((service as any).actionHistoryService.record as jest.Mock).mock.calls
          .map(([, params]) => params)
          .filter((params) => params.entityType === "transfer");

      // The leg snapshot read before the write and the one read after it, per
      // leg: the owner is whoever holds the leg (the counterpart may be
      // another user's).
      const stageSnapshots = (
        before: Record<string, string>,
        after: Record<string, string>,
      ) => {
        const owners: Record<string, string> = {
          "tx-from": "user-1",
          "tx-to": "user-2",
        };
        const toMap = (legs: Record<string, string>) =>
          new Map(
            Object.entries(legs).map(([id, snapshot]) => [
              id,
              { userId: owners[id], snapshot },
            ]),
          );
        jest
          .spyOn((service as any).transferService, "snapshotTransferLegs")
          .mockResolvedValueOnce(toMap(before))
          .mockResolvedValueOnce(toMap(after));
      };

      beforeEach(() => {
        ((service as any).actionHistoryService.record as jest.Mock).mockClear();
      });

      it("records a refused-undo entry for the owner of each leg that changed", async () => {
        transactionsRepository.findOne
          .mockResolvedValueOnce({ ...fromTx })
          .mockResolvedValueOnce({ ...toTx })
          .mockResolvedValueOnce({ ...fromTx, amount: -300 })
          .mockResolvedValueOnce({ ...toTx, amount: 300 });
        stageSnapshots(
          { "tx-from": "a", "tx-to": "a" },
          { "tx-from": "b", "tx-to": "b" },
        );

        await service.updateTransfer("user-1", "tx-from", { amount: 300 });

        expect(transferChangeEntries()).toEqual([
          expect.objectContaining({
            entityId: "tx-from",
            action: "update",
            descriptionKey: "editedTransfer",
          }),
          expect.objectContaining({ entityId: "tx-to", action: "update" }),
        ]);
      });

      it("records for the counterpart owner alone when only the counterpart leg changed", async () => {
        transactionsRepository.findOne
          .mockResolvedValueOnce({ ...fromTx })
          .mockResolvedValueOnce({ ...toTx })
          .mockResolvedValueOnce({ ...fromTx })
          .mockResolvedValueOnce({ ...toTx, description: "x" });
        stageSnapshots(
          { "tx-from": "a", "tx-to": "a" },
          { "tx-from": "a", "tx-to": "b" },
        );

        await service.updateTransfer("user-1", "tx-from", { description: "x" });

        const record = (service as any).actionHistoryService
          .record as jest.Mock;
        expect(
          record.mock.calls
            .filter(([, params]) => params.entityType === "transfer")
            .map(([ownerId]) => ownerId),
        ).toEqual(["user-2"]);
      });

      it("records an entry for an edit of only the created-at time", async () => {
        transactionsRepository.findOne
          .mockResolvedValueOnce({ ...fromTx })
          .mockResolvedValueOnce({ ...toTx })
          .mockResolvedValueOnce({ ...fromTx })
          .mockResolvedValueOnce({ ...toTx });
        stageSnapshots(
          { "tx-from": "a", "tx-to": "a" },
          { "tx-from": "b", "tx-to": "b" },
        );

        await service.updateTransfer("user-1", "tx-from", {
          createdAt: "2026-01-15T10:00:00.000Z",
        });

        expect(transferChangeEntries()).toHaveLength(2);
      });

      it("still saves, syncs the tags and resolves when the history snapshot fails", async () => {
        transactionsRepository.findOne
          .mockResolvedValueOnce({ ...fromTx })
          .mockResolvedValueOnce({ ...toTx })
          .mockResolvedValueOnce({ ...fromTx })
          .mockResolvedValueOnce({ ...toTx })
          .mockResolvedValue({ ...fromTx });
        jest
          .spyOn((service as any).transferService, "snapshotTransferLegs")
          .mockRejectedValue(new Error("snapshot failed"));

        await expect(
          service.updateTransfer("user-1", "tx-from", { tagIds: ["tag-1"] }),
        ).resolves.toBeDefined();

        expect(tagsService.setTransactionTags).toHaveBeenCalledWith(
          "tx-from",
          ["tag-1"],
          "user-1",
        );
        expect(transferChangeEntries()).toEqual([]);
      });

      it("records nothing when the save leaves both legs as they were", async () => {
        transactionsRepository.findOne
          .mockResolvedValueOnce({ ...fromTx })
          .mockResolvedValueOnce({ ...toTx })
          .mockResolvedValueOnce({ ...fromTx })
          .mockResolvedValueOnce({ ...toTx });
        stageSnapshots(
          { "tx-from": "a", "tx-to": "a" },
          { "tx-from": "a", "tx-to": "a" },
        );

        await service.updateTransfer("user-1", "tx-from", { amount: 200 });

        expect(transferChangeEntries()).toEqual([]);
      });

      it("records nothing for a tags-only save", async () => {
        transactionsRepository.findOne
          .mockResolvedValueOnce({ ...fromTx })
          .mockResolvedValueOnce({ ...toTx })
          .mockResolvedValueOnce({ ...fromTx })
          .mockResolvedValueOnce({ ...toTx })
          .mockResolvedValue({ ...fromTx });
        stageSnapshots(
          { "tx-from": "a", "tx-to": "a" },
          { "tx-from": "a", "tx-to": "a" },
        );

        await service.updateTransfer("user-1", "tx-from", { tagIds: [] });

        expect(transferChangeEntries()).toEqual([]);
      });

      it("records nothing when the target is not a transfer", async () => {
        transactionsRepository.findOne.mockResolvedValue({
          id: "tx-1",
          userId: "user-1",
          isTransfer: false,
          linkedTransactionId: null,
          splits: [],
        });

        await expect(
          service.updateTransfer("user-1", "tx-1", { amount: 300 }),
        ).rejects.toThrow();

        expect(transferChangeEntries()).toEqual([]);
      });
    });

    it("updates accounts without writing payee names (issue #1214)", async () => {
      const newToAccount = {
        ...mockAccount,
        id: "account-3",
        name: "Investment",
      };

      transactionsRepository.findOne
        .mockResolvedValueOnce({ ...fromTx })
        .mockResolvedValueOnce({ ...toTx })
        .mockResolvedValueOnce({ ...fromTx })
        .mockResolvedValueOnce({ ...toTx, accountId: "account-3" });

      accountsService.findOne.mockResolvedValue(newToAccount);

      await service.updateTransfer("user-1", "tx-from", {
        toAccountId: "account-3",
      });

      // No payee write (issue #1214): blank stays blank and the display
      // resolves the label from the new linked account at read time.
      for (const call of transactionsRepository.update.mock.calls) {
        expect(call[1]).not.toHaveProperty("payeeName");
      }
      expect(transactionsRepository.update).toHaveBeenCalledWith(
        "tx-to",
        expect.objectContaining({ accountId: "account-3" }),
      );
    });

    it("updates the from account without writing the to leg payee (issue #1214)", async () => {
      const newFromAccount = {
        ...mockAccount,
        id: "account-3",
        name: "Business",
      };

      transactionsRepository.findOne
        .mockResolvedValueOnce({ ...fromTx })
        .mockResolvedValueOnce({ ...toTx })
        .mockResolvedValueOnce({ ...fromTx, accountId: "account-3" })
        .mockResolvedValueOnce({ ...toTx });

      accountsService.findOne.mockResolvedValue(newFromAccount);

      await service.updateTransfer("user-1", "tx-from", {
        fromAccountId: "account-3",
      });

      // No payee write (issue #1214): blank stays blank and the display
      // resolves the label from the new linked account at read time.
      for (const call of transactionsRepository.update.mock.calls) {
        expect(call[1]).not.toHaveProperty("payeeName");
      }
      expect(transactionsRepository.update).toHaveBeenCalledWith(
        "tx-from",
        expect.objectContaining({ accountId: "account-3" }),
      );
    });

    it("handles exchange rate changes", async () => {
      // Genuinely cross-currency: a rate only means something when the two
      // accounts differ in currency, so the destination account says CAD rather
      // than sharing the source's USD (audit P5-002).
      const cadSavings = {
        ...mockAccount,
        id: "account-2",
        name: "Savings",
        currencyCode: "CAD",
      };
      accountsService.findOne.mockImplementation((_u: string, id: string) =>
        Promise.resolve(
          id === "account-2"
            ? cadSavings
            : { ...mockAccount, id: "account-1", name: "Checking" },
        ),
      );
      const cadToTx = { ...toTx, account: cadSavings };

      transactionsRepository.findOne
        .mockResolvedValueOnce({ ...fromTx })
        .mockResolvedValueOnce({ ...cadToTx })
        .mockResolvedValueOnce({ ...fromTx })
        .mockResolvedValueOnce({ ...cadToTx, amount: 260 });

      await service.updateTransfer("user-1", "tx-from", {
        exchangeRate: 1.3,
      });

      // toAmount = 200 * 1.3 = 260
      expect(transactionsRepository.update).toHaveBeenCalledWith(
        "tx-to",
        expect.objectContaining({
          amount: 260,
          exchangeRate: 1.3,
        }),
      );
    });

    it("handles explicit toAmount override for a cross-currency pair", async () => {
      const cadSavings = {
        ...mockAccount,
        id: "account-2",
        name: "Savings",
        currencyCode: "CAD",
      };
      accountsService.findOne.mockImplementation((_u: string, id: string) =>
        Promise.resolve(
          id === "account-2"
            ? cadSavings
            : { ...mockAccount, id: "account-1", name: "Checking" },
        ),
      );
      const cadToTx = { ...toTx, account: cadSavings };

      transactionsRepository.findOne
        .mockResolvedValueOnce({ ...fromTx })
        .mockResolvedValueOnce({ ...cadToTx })
        .mockResolvedValueOnce({ ...fromTx })
        .mockResolvedValueOnce({ ...cadToTx, amount: 250 });

      await service.updateTransfer("user-1", "tx-from", {
        toAmount: 250,
      });

      expect(transactionsRepository.update).toHaveBeenCalledWith(
        "tx-to",
        expect.objectContaining({
          amount: 250,
        }),
      );
    });

    it("rejects a toAmount that breaks a same-currency transfer", async () => {
      // 200 out and 250 in between two USD accounts creates 50 from nothing.
      transactionsRepository.findOne
        .mockResolvedValueOnce({ ...fromTx })
        .mockResolvedValueOnce({ ...toTx });

      await expect(
        service.updateTransfer("user-1", "tx-from", { toAmount: 250 }),
      ).rejects.toThrow(/same amount on both sides/);
    });

    it("does not modify payee names when custom payeeName is provided", async () => {
      const newToAccount = {
        ...mockAccount,
        id: "account-3",
        name: "Investment",
      };

      transactionsRepository.findOne
        .mockResolvedValueOnce({ ...fromTx })
        .mockResolvedValueOnce({ ...toTx })
        .mockResolvedValueOnce({ ...fromTx })
        .mockResolvedValueOnce({ ...toTx, accountId: "account-3" });

      accountsService.findOne
        .mockResolvedValueOnce(fromTx.account)
        .mockResolvedValueOnce(toTx.account)
        .mockResolvedValueOnce(newToAccount);

      await service.updateTransfer("user-1", "tx-from", {
        toAccountId: "account-3",
        payeeName: "Custom Transfer Name",
      });

      // Should use custom name, not auto-generated
      expect(transactionsRepository.update).toHaveBeenCalledWith(
        "tx-from",
        expect.objectContaining({
          payeeName: "Custom Transfer Name",
        }),
      );
    });

    it("identifies from/to correctly when starting from the to-side transaction", async () => {
      // If we call updateTransfer with tx-to (positive amount), it should
      // correctly identify tx-to as the toTransaction and tx-from as the fromTransaction
      transactionsRepository.findOne
        .mockResolvedValueOnce({ ...toTx })
        .mockResolvedValueOnce({ ...fromTx })
        .mockResolvedValueOnce({ ...fromTx })
        .mockResolvedValueOnce({ ...toTx });

      await service.updateTransfer("user-1", "tx-to", { amount: 300 });

      // The from transaction should get updated with negative amount
      expect(transactionsRepository.update).toHaveBeenCalledWith(
        "tx-from",
        expect.objectContaining({ amount: -300 }),
      );
    });

    it("sets tags on both transfer transactions when tagIds provided", async () => {
      transactionsRepository.findOne
        .mockResolvedValueOnce({ ...fromTx })
        .mockResolvedValueOnce({ ...toTx })
        // re-fetch inside transferService.updateTransfer
        .mockResolvedValueOnce({ ...fromTx })
        .mockResolvedValueOnce({ ...toTx })
        // re-fetch after setTransactionTags in updateTransfer wrapper
        .mockResolvedValueOnce({ ...fromTx, tags: [{ id: "tag-1" }] })
        .mockResolvedValueOnce({ ...toTx, tags: [{ id: "tag-1" }] });

      await service.updateTransfer("user-1", "tx-from", {
        tagIds: ["tag-1"],
      } as any);

      expect(tagsService.setTransactionTags).toHaveBeenCalledWith(
        "tx-from",
        ["tag-1"],
        "user-1",
      );
      expect(tagsService.setTransactionTags).toHaveBeenCalledWith(
        "tx-to",
        ["tag-1"],
        "user-1",
      );
    });

    it("clears tags on both transfer transactions when tagIds is empty array", async () => {
      transactionsRepository.findOne
        .mockResolvedValueOnce({ ...fromTx })
        .mockResolvedValueOnce({ ...toTx })
        // re-fetch inside transferService.updateTransfer
        .mockResolvedValueOnce({ ...fromTx })
        .mockResolvedValueOnce({ ...toTx })
        // re-fetch after setTransactionTags in updateTransfer wrapper
        .mockResolvedValueOnce({ ...fromTx, tags: [] })
        .mockResolvedValueOnce({ ...toTx, tags: [] });

      await service.updateTransfer("user-1", "tx-from", {
        tagIds: [],
      } as any);

      expect(tagsService.setTransactionTags).toHaveBeenCalledWith(
        "tx-from",
        [],
        "user-1",
      );
      expect(tagsService.setTransactionTags).toHaveBeenCalledWith(
        "tx-to",
        [],
        "user-1",
      );
    });

    it("does not call setTransactionTags when tagIds is not provided", async () => {
      transactionsRepository.findOne
        .mockResolvedValueOnce({ ...fromTx })
        .mockResolvedValueOnce({ ...toTx })
        .mockResolvedValueOnce({ ...fromTx, amount: -300 })
        .mockResolvedValueOnce({ ...toTx, amount: 300 });

      await service.updateTransfer("user-1", "tx-from", { amount: 300 });

      expect(tagsService.setTransactionTags).not.toHaveBeenCalled();
    });

    it("mirrors tags onto the owning split when editing a split-transfer leg", async () => {
      const counterpartLeg = {
        id: "leg-tx",
        userId: "user-1",
        accountId: "account-2",
        amount: 200,
        isTransfer: true,
        linkedTransactionId: "parent-tx",
        transactionDate: "2020-01-01",
        exchangeRate: 1,
        splits: [],
      };
      const parentTransaction = {
        id: "parent-tx",
        userId: "user-1",
        accountId: "account-1",
        amount: -200,
        isSplit: true,
        transactionDate: "2020-01-01",
        splits: [],
      };
      const parentSplit = {
        id: "split-1",
        transactionId: "parent-tx",
        transferAccountId: "account-2",
        amount: -200,
        linkedTransactionId: "leg-tx",
      };

      transactionsRepository.findOne.mockImplementation((opts: any) =>
        Promise.resolve(
          opts?.where?.id === "parent-tx" ? parentTransaction : counterpartLeg,
        ),
      );
      // Routes updateTransfer to the split-leg path AND resolves the owning
      // split in the wrapper's tag-mirroring step.
      splitsRepository.findOne.mockResolvedValue(parentSplit);

      await service.updateTransfer("user-1", "leg-tx", {
        tagIds: ["tag-1"],
      } as any);

      // The leg keeps its own transaction tags...
      expect(tagsService.setTransactionTags).toHaveBeenCalledWith(
        "leg-tx",
        ["tag-1"],
        "user-1",
      );
      // ...and the same tags are mirrored onto the source split.
      expect(tagsService.setSplitTags).toHaveBeenCalledWith(
        "split-1",
        ["tag-1"],
        "user-1",
      );
      // The split parent's amount is never rewritten by a tag-only edit.
      expect(transactionsRepository.update).not.toHaveBeenCalledWith(
        "parent-tx",
        expect.anything(),
      );
    });

    describe("adding and removing tags (the AI tools' additive edit)", () => {
      // The transfer service runs the hook inside its own write transaction;
      // this double runs it with the target a two-leg or a split-leg edit has.
      const stubTransfer = (target: {
        legIds: string[];
        parentSplitId: string | null;
      }) =>
        jest
          .spyOn((service as any).transferService, "updateTransfer")
          .mockImplementation(async (...args: unknown[]) => {
            const hook = args[5] as
              ((m: unknown, t: typeof target) => Promise<void>) | undefined;
            if (hook) await hook(mockQueryRunner.manager, target);
            return {
              fromTransaction: { ...fromTx },
              toTransaction: { ...toTx },
            };
          });

      it("adds the tags to both legs inside the edit's own transaction", async () => {
        stubTransfer({ legIds: ["tx-from", "tx-to"], parentSplitId: null });
        tagsService.findOrCreateByNames.mockResolvedValue([
          { id: "tag-a", name: "Allegro" },
        ]);

        await service.updateTransfer(
          "user-1",
          "tx-from",
          { amount: 200 },
          undefined,
          { addTagNames: ["Allegro"] },
        );

        expect(tagsService.findOrCreateByNames).toHaveBeenCalledWith(
          mockQueryRunner.manager,
          "user-1",
          ["Allegro"],
        );
        expect(tagsService.addTransactionTags).toHaveBeenCalledWith(
          mockQueryRunner.manager,
          "user-1",
          ["tx-from", "tx-to"],
          ["tag-a"],
        );
        // Never the replacing call: the legs keep the tags they carry.
        expect(tagsService.setTransactionTags).not.toHaveBeenCalled();
      });

      it("removes the tags from a split-transfer leg and the split it belongs to", async () => {
        stubTransfer({ legIds: ["leg-tx"], parentSplitId: "split-1" });

        await service.updateTransfer(
          "user-1",
          "leg-tx",
          { amount: 200 },
          undefined,
          { removeTagIds: ["tag-r"] },
        );

        expect(tagsService.removeTransactionTags).toHaveBeenCalledWith(
          mockQueryRunner.manager,
          "user-1",
          ["leg-tx"],
          ["tag-r"],
        );
        expect(tagsService.removeSplitTags).toHaveBeenCalledWith(
          mockQueryRunner.manager,
          "user-1",
          ["split-1"],
          ["tag-r"],
        );
        expect(tagsService.findOrCreateByNames).not.toHaveBeenCalled();
      });

      it("passes no hook when the change is empty", async () => {
        const spy = stubTransfer({ legIds: [], parentSplitId: null });
        await service.updateTransfer("user-1", "tx-from", {}, undefined, {});
        expect(spy.mock.calls[0][5]).toBeUndefined();
        expect(tagsService.addTransactionTags).not.toHaveBeenCalled();
      });

      it("lets a refused tag refuse the transfer edit itself", async () => {
        stubTransfer({ legIds: ["tx-from", "tx-to"], parentSplitId: null });
        tagsService.removeTransactionTags.mockRejectedValueOnce(
          new NotFoundException("One or more tags not found"),
        );
        await expect(
          service.updateTransfer("user-1", "tx-from", {}, undefined, {
            removeTagIds: ["tag-gone"],
          }),
        ).rejects.toThrow(NotFoundException);
      });
    });
  });

  describe("applySplitTags (split <-> transfer-leg tag mirroring)", () => {
    it("mirrors a transfer split's tags onto its counterpart leg, but not plain splits", async () => {
      const savedSplits = [
        { id: "split-cat", linkedTransactionId: null },
        { id: "split-xfer", linkedTransactionId: "leg-tx" },
      ];
      const splits = [
        { amount: -50, categoryId: "cat-1", tagIds: ["tag-a"] },
        { amount: -50, transferAccountId: "acc-2", tagIds: ["tag-b"] },
      ];
      // The tag writes join the caller's ambient withScopedDb, so no runner is
      // threaded through any more.
      await (service as any).applySplitTags(savedSplits, splits, "user-1");

      // Both splits get their split-level tags.
      expect(tagsService.setSplitTags).toHaveBeenCalledWith(
        "split-cat",
        ["tag-a"],
        "user-1",
      );
      expect(tagsService.setSplitTags).toHaveBeenCalledWith(
        "split-xfer",
        ["tag-b"],
        "user-1",
      );
      // Only the transfer split mirrors its tags onto the counterpart leg.
      expect(tagsService.setTransactionTags).toHaveBeenCalledTimes(1);
      expect(tagsService.setTransactionTags).toHaveBeenCalledWith(
        "leg-tx",
        ["tag-b"],
        "user-1",
      );
    });

    it("skips splits with no tags", async () => {
      const savedSplits = [{ id: "split-1", linkedTransactionId: "leg-tx" }];
      const splits = [{ amount: -50, transferAccountId: "acc-2", tagIds: [] }];

      await (service as any).applySplitTags(savedSplits, splits, "user-1");

      expect(tagsService.setSplitTags).not.toHaveBeenCalled();
      expect(tagsService.setTransactionTags).not.toHaveBeenCalled();
    });
  });

  describe("removeTransfer with parent split", () => {
    // The receiving leg of a split transfer is one line of the split: deleting
    // it removes that line and re-totals the parent (kenlasko/monize#2366),
    // through the same `removeSplit` the split editor uses. The old path deleted
    // the parent, every line and every sibling leg.
    it("removes only that transfer line through removeSplit, never the parent or sibling legs", async () => {
      const linkedTx = {
        id: "linked-tx-1",
        userId: "user-1",
        accountId: "account-2",
        amount: 40,
        isTransfer: true,
        linkedTransactionId: "tx-parent",
        splits: [],
      };
      splitsRepository.findOne.mockResolvedValue({
        id: "parent-split-1",
        transactionId: "tx-parent",
        linkedTransactionId: "linked-tx-1",
      });
      transactionsRepository.findOne.mockResolvedValue(linkedTx);
      const removeSplit = jest
        .spyOn(service, "removeSplit")
        .mockResolvedValue([]);

      await service.removeTransfer("user-1", "linked-tx-1");

      expect(removeSplit).toHaveBeenCalledWith(
        "user-1",
        "tx-parent",
        "parent-split-1",
      );
      expect(mockQueryRunner.manager.delete).not.toHaveBeenCalled();
      expect(accountsService.updateBalance).not.toHaveBeenCalled();
    });

    it("refuses a row that is not a transfer before touching the split", async () => {
      splitsRepository.findOne.mockResolvedValue({
        id: "parent-split-1",
        transactionId: "tx-parent",
        linkedTransactionId: "linked-tx-1",
      });
      transactionsRepository.findOne.mockResolvedValue({
        id: "linked-tx-1",
        userId: "user-1",
        isTransfer: false,
      });
      const removeSplit = jest
        .spyOn(service, "removeSplit")
        .mockResolvedValue([]);

      await expect(
        service.removeTransfer("user-1", "linked-tx-1"),
      ).rejects.toThrow(BadRequestException);
      expect(removeSplit).not.toHaveBeenCalled();
    });
  });

  describe("remove with split transaction", () => {
    it("dispatches the bond price recompute of the removed embedded rows' securities after the commit (INV-BOND-005)", async () => {
      transactionsRepository.findOne.mockResolvedValueOnce({
        id: "tx-1",
        userId: "user-1",
        accountId: "account-1",
        amount: -100,
        status: TransactionStatus.UNRECONCILED,
        isSplit: true,
        splits: [],
      });
      splitsRepository.findOne.mockResolvedValue(null);
      const deleteSideEffects = jest
        .spyOn(splitService, "deleteSplitSideEffects")
        .mockImplementation((async (
          _t: string,
          _u: string,
          bond?: { touchedSecurityIds?: Set<string> },
        ) => {
          bond?.touchedSecurityIds?.add("sec-removed");
          return new Set<string>();
        }) as never);
      const recompute = jest
        .spyOn(splitService, "recomputeBondPricesAfterWrite")
        .mockResolvedValue(undefined);

      await service.remove("user-1", "tx-1");

      expect(deleteSideEffects).toHaveBeenCalledWith(
        "tx-1",
        "user-1",
        expect.objectContaining({ touchedSecurityIds: expect.any(Set) }),
      );
      expect([...(recompute.mock.calls[0][1] as Set<string>)]).toEqual([
        "sec-removed",
      ]);
    });

    it("cleans up linked transfer split transactions when removing split parent", async () => {
      const mockTx = {
        id: "tx-1",
        userId: "user-1",
        accountId: "account-1",
        amount: -100,
        status: TransactionStatus.UNRECONCILED,
        isSplit: true,
        splits: [
          {
            id: "split-1",
            linkedTransactionId: "linked-1",
            transferAccountId: "account-2",
          },
        ],
      };
      transactionsRepository.findOne.mockResolvedValueOnce(mockTx);

      // deleteSplitSideEffects
      const transferSplits = [
        {
          id: "split-1",
          transactionId: "tx-1",
          linkedTransactionId: "linked-1",
          transferAccountId: "account-2",
        },
      ];
      splitsRepository.find.mockResolvedValue(transferSplits);

      const linkedTx = {
        id: "linked-1",
        accountId: "account-2",
        amount: 40,
      };
      transactionsRepository.find.mockResolvedValue([linkedTx]); // batch fetch linked txs

      // No parent split (this is the parent itself)
      splitsRepository.findOne.mockResolvedValue(null);

      await service.remove("user-1", "tx-1");

      // Should revert linked tx balance
      expect(accountsService.updateBalance).toHaveBeenCalledWith(
        "account-2",
        -40,
      );
      expect(mockQueryRunner.manager.delete).toHaveBeenCalledWith(Transaction, {
        id: linkedTx.id,
        userId: "user-1",
      });

      // Should revert parent balance
      expect(accountsService.updateBalance).toHaveBeenCalledWith(
        "account-1",
        100,
      );
    });
  });

  describe("remove where transaction is a linked transaction from a split", () => {
    it("deletes entire parent transaction when removing linked child", async () => {
      const childTx = {
        id: "child-tx",
        userId: "user-1",
        accountId: "account-2",
        amount: 40,
        status: TransactionStatus.UNRECONCILED,
        isSplit: false,
        splits: [],
      };
      transactionsRepository.findOne.mockResolvedValueOnce(childTx);

      // Not a split parent, so deleteSplitSideEffects not called for isSplit

      // This is a linked child from a split
      const parentSplit = {
        id: "parent-split",
        transactionId: "tx-parent",
        linkedTransactionId: "child-tx",
      };
      splitsRepository.findOne.mockResolvedValue(parentSplit);

      const parentTx = {
        id: "tx-parent",
        userId: "user-1",
        accountId: "account-1",
        amount: -100,
        status: TransactionStatus.UNRECONCILED,
      };

      const allSplits = [
        {
          id: "split-a",
          transactionId: "tx-parent",
          linkedTransactionId: "child-tx",
        },
        {
          id: "split-b",
          transactionId: "tx-parent",
          linkedTransactionId: "another-child-tx",
        },
      ];

      const anotherChildTx = {
        id: "another-child-tx",
        accountId: "account-3",
        amount: 60,
      };

      transactionsRepository.findOne.mockResolvedValueOnce(parentTx); // parent transaction
      // Other linked children are now fetched in one batch via manager.find
      transactionsRepository.find.mockResolvedValue([anotherChildTx]);

      splitsRepository.find.mockResolvedValue(allSplits);

      await service.remove("user-1", "child-tx");

      // Should clean up other linked transactions
      expect(accountsService.updateBalance).toHaveBeenCalledWith(
        "account-3",
        -60,
      );
      expect(mockQueryRunner.manager.delete).toHaveBeenCalledWith(Transaction, {
        id: "another-child-tx",
        userId: "user-1",
      });

      // The splits go with the parent (ON DELETE CASCADE), after the delete
      // audit has read them for its snapshot.
      expect(splitsRepository.remove).not.toHaveBeenCalled();

      // Should revert parent balance and remove
      expect(accountsService.updateBalance).toHaveBeenCalledWith(
        "account-1",
        100,
      );
      expect(mockQueryRunner.manager.delete).toHaveBeenCalledWith(Transaction, {
        id: "tx-parent",
        userId: "user-1",
      });

      // Should also revert the child tx balance and remove it
      expect(accountsService.updateBalance).toHaveBeenCalledWith(
        "account-2",
        -40,
      );
      expect(mockQueryRunner.manager.delete).toHaveBeenCalledWith(Transaction, {
        id: "child-tx",
        userId: "user-1",
      });
    });

    it("does not revert parent balance if parent is VOID", async () => {
      const childTx = {
        id: "child-tx",
        userId: "user-1",
        accountId: "account-2",
        amount: 40,
        status: TransactionStatus.UNRECONCILED,
        isSplit: false,
        splits: [],
      };
      transactionsRepository.findOne.mockResolvedValueOnce(childTx);

      const parentSplit = {
        id: "parent-split",
        transactionId: "tx-parent",
        linkedTransactionId: "child-tx",
      };
      splitsRepository.findOne.mockResolvedValue(parentSplit);

      const parentTx = {
        id: "tx-parent",
        userId: "user-1",
        accountId: "account-1",
        amount: -100,
        status: TransactionStatus.VOID,
      };
      transactionsRepository.findOne.mockResolvedValueOnce(parentTx);

      splitsRepository.find.mockResolvedValue([
        {
          id: "split-a",
          transactionId: "tx-parent",
          linkedTransactionId: "child-tx",
        },
      ]);

      await service.remove("user-1", "child-tx");

      // Should NOT revert parent balance because it's VOID
      const balanceCalls = accountsService.updateBalance.mock.calls;
      const parentRevertCall = balanceCalls.find(
        (call: any[]) => call[0] === "account-1" && call[1] === 100,
      );
      expect(parentRevertCall).toBeUndefined();
    });
  });

  describe("create with splits", () => {
    it("creates transaction with valid splits", async () => {
      transactionsRepository.findOne.mockResolvedValue({
        id: "tx-1",
        userId: "user-1",
        accountId: "account-1",
        amount: -100,
        isSplit: true,
        status: TransactionStatus.UNRECONCILED,
        splits: [
          { id: "split-1", amount: -60 },
          { id: "split-2", amount: -40 },
        ],
      });

      const result = await service.create("user-1", {
        accountId: "account-1",
        transactionDate: "2026-01-15",
        amount: -100,
        currencyCode: "USD",
        splits: [
          { amount: -60, categoryId: "cat-1" },
          { amount: -40, categoryId: "cat-2" },
        ],
      } as any);

      expect(result.isSplit).toBe(true);
      expect(transactionsRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          isSplit: true,
          categoryId: null, // Split transactions have null category on parent
        }),
      );
      expect(splitsRepository.create).toHaveBeenCalledTimes(2);
    });

    it("creates transaction with transfer splits", async () => {
      const targetAccount = {
        ...mockAccount,
        id: "account-2",
        name: "Savings",
        currencyCode: "USD",
      };
      const sourceAccount = {
        ...mockAccount,
        id: "account-1",
        name: "Checking",
      };

      accountsService.findOne
        .mockResolvedValueOnce(sourceAccount) // verify account belongs to user
        .mockResolvedValueOnce(targetAccount) // for transfer split: target account
        .mockResolvedValueOnce(sourceAccount); // for transfer split: source account

      transactionsRepository.save
        .mockResolvedValueOnce({ id: "tx-1" }) // main transaction save
        .mockResolvedValueOnce({ id: "linked-1" }); // linked transaction save

      transactionsRepository.findOne.mockResolvedValue({
        id: "tx-1",
        userId: "user-1",
        accountId: "account-1",
        amount: -100,
        isSplit: true,
        status: TransactionStatus.UNRECONCILED,
        splits: [
          {
            id: "split-1",
            amount: -100,
            transferAccountId: "account-2",
            linkedTransactionId: "linked-1",
          },
        ],
      });

      splitsRepository.save.mockResolvedValue({
        id: "split-1",
        transactionId: "tx-1",
        amount: -100,
      });

      await service.create("user-1", {
        accountId: "account-1",
        transactionDate: "2026-01-15",
        amount: -100,
        currencyCode: "USD",
        splits: [{ amount: -100, transferAccountId: "account-2" }],
      } as any);

      // Should create linked transaction for transfer split
      expect(transactionsRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          accountId: "account-2",
          amount: 100, // inverse of -100
          isTransfer: true,
        }),
      );
      // Should update target account balance
      expect(accountsService.updateBalance).toHaveBeenCalledWith(
        "account-2",
        100,
      );
    });
  });

  describe("deleteSplitSideEffects transfer legs", () => {
    it("finds and reverts linked transactions", async () => {
      const linkedTx1 = {
        id: "linked-1",
        accountId: "account-2",
        amount: 60,
      };
      const linkedTx2 = {
        id: "linked-2",
        accountId: "account-3",
        amount: 40,
      };

      splitsRepository.find.mockResolvedValue([
        {
          id: "split-1",
          transactionId: "tx-1",
          linkedTransactionId: "linked-1",
          transferAccountId: "account-2",
        },
        {
          id: "split-2",
          transactionId: "tx-1",
          linkedTransactionId: "linked-2",
          transferAccountId: "account-3",
        },
      ]);

      transactionsRepository.find.mockResolvedValue([linkedTx1, linkedTx2]);

      await splitService.deleteSplitSideEffects("tx-1", "user-1");

      expect(accountsService.updateBalance).toHaveBeenCalledWith(
        "account-2",
        -60,
      );
      expect(accountsService.updateBalance).toHaveBeenCalledWith(
        "account-3",
        -40,
      );
      expect(mockQueryRunner.manager.delete).toHaveBeenCalledWith(Transaction, {
        id: linkedTx1.id,
        userId: "user-1",
      });
      expect(mockQueryRunner.manager.delete).toHaveBeenCalledWith(Transaction, {
        id: linkedTx2.id,
        userId: "user-1",
      });
      expect(transactionsRepository.remove).not.toHaveBeenCalled();
    });

    it("skips splits without linked transactions", async () => {
      splitsRepository.find.mockResolvedValue([
        {
          id: "split-1",
          transactionId: "tx-1",
          linkedTransactionId: null,
          transferAccountId: null,
        },
      ]);

      await splitService.deleteSplitSideEffects("tx-1", "user-1");

      expect(transactionsRepository.find).not.toHaveBeenCalled();
      expect(accountsService.updateBalance).not.toHaveBeenCalled();
    });

    it("handles case where linked transaction no longer exists", async () => {
      splitsRepository.find.mockResolvedValue([
        {
          id: "split-1",
          transactionId: "tx-1",
          linkedTransactionId: "deleted-tx",
          transferAccountId: "account-2",
        },
      ]);

      transactionsRepository.find.mockResolvedValue([]);

      await splitService.deleteSplitSideEffects("tx-1", "user-1");

      expect(accountsService.updateBalance).not.toHaveBeenCalled();
      expect(transactionsRepository.remove).not.toHaveBeenCalled();
    });
  });

  describe("getLinkedTransaction additional", () => {
    it("returns linked transaction for a transfer", async () => {
      const mainTx = {
        id: "tx-1",
        userId: "user-1",
        isTransfer: true,
        linkedTransactionId: "tx-2",
        splits: [],
      };
      const linkedTx = {
        id: "tx-2",
        userId: "user-1",
        isTransfer: true,
        linkedTransactionId: "tx-1",
        splits: [],
      };

      transactionsRepository.findOne
        .mockResolvedValueOnce(mainTx)
        .mockResolvedValueOnce(linkedTx);

      const result = await service.getLinkedTransaction("user-1", "tx-1");

      expect(result).toEqual(linkedTx);
    });

    it("returns null when linked transaction is not found", async () => {
      const mainTx = {
        id: "tx-1",
        userId: "user-1",
        isTransfer: true,
        linkedTransactionId: "deleted-tx",
        splits: [],
      };

      transactionsRepository.findOne
        .mockResolvedValueOnce(mainTx)
        .mockResolvedValueOnce(null); // linked tx not found

      const result = await service.getLinkedTransaction("user-1", "tx-1");

      expect(result).toBeNull();
    });

    it("returns null when linked transaction belongs to another user", async () => {
      const mainTx = {
        id: "tx-1",
        userId: "user-1",
        isTransfer: true,
        linkedTransactionId: "tx-2",
        splits: [],
      };

      transactionsRepository.findOne
        .mockResolvedValueOnce(mainTx)
        .mockResolvedValueOnce(null); // different user's tx not found by userId-scoped query

      const result = await service.getLinkedTransaction("user-1", "tx-1");

      // findOne will throw NotFoundException which is caught and returns null
      expect(result).toBeNull();
    });

    it("returns null for transaction without linkedTransactionId", async () => {
      transactionsRepository.findOne.mockResolvedValue({
        id: "tx-1",
        userId: "user-1",
        isTransfer: true,
        linkedTransactionId: null,
        splits: [],
      });

      const result = await service.getLinkedTransaction("user-1", "tx-1");

      expect(result).toBeNull();
    });
  });

  describe("removeTransfer regular", () => {
    describe("history entry for the delete", () => {
      const fromTx = {
        id: "tx-from",
        userId: "user-1",
        accountId: "account-1",
        amount: -200,
        isTransfer: true,
        linkedTransactionId: "tx-to",
        splits: [],
      };
      const toTx = {
        id: "tx-to",
        userId: "user-2",
        accountId: "account-2",
        amount: 200,
      };
      const entryOwners = () =>
        ((service as any).actionHistoryService.record as jest.Mock).mock.calls
          .filter(([, params]) => params.entityType === "transfer")
          .map(([ownerId, params]) => [ownerId, params.action]);

      // `survivors`: the legs still present when the delete has finished.
      const stage = (survivors: string[]) => {
        ((service as any).actionHistoryService.record as jest.Mock).mockClear();
        const legs = new Map([
          ["tx-from", { userId: "user-1", snapshot: "a" }],
          ["tx-to", { userId: "user-2", snapshot: "a" }],
        ]);
        jest
          .spyOn((service as any).transferService, "snapshotTransferLegs")
          .mockResolvedValueOnce(legs)
          .mockResolvedValueOnce(
            new Map([...legs].filter(([id]) => survivors.includes(id))),
          );
        transactionsRepository.findOne.mockResolvedValueOnce(fromTx);
        transactionsRepository.findOne.mockResolvedValueOnce(toTx);
        mockQueryRunner.manager.findOne.mockResolvedValueOnce(toTx);
        splitsRepository.findOne.mockResolvedValue(null);
      };

      it("records a refused-undo delete entry for the owner of each removed leg", async () => {
        stage([]);

        await service.removeTransfer("user-1", "tx-from");

        expect(entryOwners()).toEqual([
          ["user-1", "delete"],
          ["user-2", "delete"],
        ]);
      });

      it("records nothing for the owner of a leg the delete left in place", async () => {
        stage(["tx-to"]);

        await service.removeTransfer("user-1", "tx-from");

        expect(entryOwners()).toEqual([["user-1", "delete"]]);
      });
    });

    it("removes both linked transfer transactions and reverts balances", async () => {
      const fromTx = {
        id: "tx-from",
        userId: "user-1",
        accountId: "account-1",
        amount: -200,
        isTransfer: true,
        linkedTransactionId: "tx-to",
        splits: [],
      };
      const toTx = {
        id: "tx-to",
        userId: "user-1",
        accountId: "account-2",
        amount: 200,
      };

      transactionsRepository.findOne.mockResolvedValueOnce(fromTx); // findOne for the transaction
      transactionsRepository.findOne.mockResolvedValueOnce(toTx); // cross-owner routing probe (same-owner: hit)
      mockQueryRunner.manager.findOne.mockResolvedValueOnce(toTx); // queryRunner finds linked transaction

      // Not a parent split child
      splitsRepository.findOne.mockResolvedValue(null);

      await service.removeTransfer("user-1", "tx-from");

      expect(accountsService.updateBalance).toHaveBeenCalledWith(
        "account-1",
        200,
      );
      expect(accountsService.updateBalance).toHaveBeenCalledWith(
        "account-2",
        -200,
      );
      // Conditional DELETEs, in ascending leg-id order, with each reversal gated
      // on the row the database actually removed (audit P4-003).
      expect(mockQueryRunner.manager.delete).toHaveBeenCalledWith(Transaction, {
        id: "tx-to",
        userId: "user-1",
      });
      expect(mockQueryRunner.manager.delete).toHaveBeenCalledWith(Transaction, {
        id: "tx-from",
        userId: "user-1",
      });
    });

    it("handles removing transfer when linked transaction is missing", async () => {
      const fromTx = {
        id: "tx-from",
        userId: "user-1",
        accountId: "account-1",
        amount: -200,
        isTransfer: true,
        linkedTransactionId: "tx-to",
        splits: [],
      };

      transactionsRepository.findOne.mockResolvedValueOnce(fromTx); // findOne for the transaction
      mockQueryRunner.manager.findOne.mockResolvedValueOnce(null); // linked transaction not found

      splitsRepository.findOne.mockResolvedValue(null);

      await service.removeTransfer("user-1", "tx-from");

      // Should still revert the main transaction balance
      expect(accountsService.updateBalance).toHaveBeenCalledWith(
        "account-1",
        200,
      );
      // A counterpart the caller cannot read routes through the cross-owner
      // removal, which also deletes conditionally and reverses only what it
      // removed (audit FV4-002).
      expect(mockQueryRunner.manager.delete).toHaveBeenCalledWith(Transaction, {
        id: "tx-from",
        userId: "user-1",
      });
      expect(mockQueryRunner.manager.remove).not.toHaveBeenCalledWith(fromTx);
    });

    it("handles removing transfer without linkedTransactionId", async () => {
      const tx = {
        id: "tx-1",
        userId: "user-1",
        accountId: "account-1",
        amount: -200,
        isTransfer: true,
        linkedTransactionId: null,
        splits: [],
      };

      transactionsRepository.findOne.mockResolvedValueOnce(tx);
      splitsRepository.findOne.mockResolvedValue(null);

      await service.removeTransfer("user-1", "tx-1");

      expect(accountsService.updateBalance).toHaveBeenCalledWith(
        "account-1",
        200,
      );
      expect(mockQueryRunner.manager.delete).toHaveBeenCalledWith(Transaction, {
        id: "tx-1",
        userId: "user-1",
      });
    });
  });

  describe("future-dated transactions", () => {
    beforeEach(() => {
      mockedIsTransactionInFuture.mockReset();
      mockedIsTransactionInFuture.mockReturnValue(false);
    });

    it("does not call updateBalance when creating a future-dated transaction", async () => {
      mockedIsTransactionInFuture.mockReturnValue(true);

      transactionsRepository.findOne.mockResolvedValue({
        id: "tx-1",
        userId: "user-1",
        accountId: "account-1",
        amount: -50,
        status: TransactionStatus.UNRECONCILED,
        splits: [],
      });

      await service.create("user-1", {
        accountId: "account-1",
        transactionDate: "2099-12-31",
        amount: -50,
        currencyCode: "USD",
      } as any);

      expect(transactionsRepository.create).toHaveBeenCalled();
      expect(transactionsRepository.save).toHaveBeenCalled();
      expect(accountsService.updateBalance).not.toHaveBeenCalled();
    });

    it("does not call updateBalance when deleting a future-dated transaction", async () => {
      mockedIsTransactionInFuture.mockReturnValue(true);

      transactionsRepository.findOne.mockResolvedValue({
        id: "tx-1",
        userId: "user-1",
        accountId: "account-1",
        amount: -50,
        transactionDate: "2099-12-31",
        status: TransactionStatus.UNRECONCILED,
        isSplit: false,
        splits: [],
      });
      splitsRepository.findOne.mockResolvedValue(null);

      await service.remove("user-1", "tx-1");

      expect(accountsService.updateBalance).not.toHaveBeenCalled();
      expect(mockQueryRunner.manager.delete).toHaveBeenCalledWith(Transaction, {
        id: "tx-1",
        userId: "user-1",
      });
    });

    it("recalculates balance when updating a transaction from future to current date", async () => {
      const mockTx = {
        id: "tx-1",
        userId: "user-1",
        accountId: "account-1",
        amount: -75,
        transactionDate: "2099-12-31",
        status: TransactionStatus.UNRECONCILED,
        isSplit: false,
        splits: [],
      };

      const updatedTx = {
        ...mockTx,
        transactionDate: "2026-01-15",
        amount: -75,
      };

      // First call (old transaction): future date
      // Second call (saved transaction): current date
      mockedIsTransactionInFuture
        .mockReturnValueOnce(true) // oldIsFuture = true
        .mockReturnValueOnce(false); // newIsFuture = false

      // 1st: findOne (entry), 2nd: queryRunner.manager.findOne (inside tx), 3rd: findOne (after commit)
      transactionsRepository.findOne
        .mockResolvedValueOnce({ ...mockTx })
        .mockResolvedValueOnce(updatedTx)
        .mockResolvedValueOnce(updatedTx);

      await service.update("user-1", "tx-1", {
        transactionDate: "2026-01-15",
      } as any);

      // When any future date is involved, recalculate from scratch
      // The row stays in its account: not the open-only form a row moving
      // into an account takes (INV-BALANCE-001).
      expect(accountsService.recalculateCurrentBalance).toHaveBeenCalledWith(
        "user-1",
        "account-1",
        { openOnly: false },
      );
      expect(accountsService.updateBalance).not.toHaveBeenCalled();
    });

    it("recalculates balance when updating a transaction from current to future date", async () => {
      const mockTx = {
        id: "tx-1",
        userId: "user-1",
        accountId: "account-1",
        amount: -75,
        transactionDate: "2026-01-15",
        status: TransactionStatus.UNRECONCILED,
        isSplit: false,
        splits: [],
      };

      const updatedTx = {
        ...mockTx,
        transactionDate: "2099-12-31",
        amount: -75,
      };

      // First call (old transaction): current date
      // Second call (saved transaction): future date
      mockedIsTransactionInFuture
        .mockReturnValueOnce(false) // oldIsFuture = false
        .mockReturnValueOnce(true); // newIsFuture = true

      // 1st: findOne (entry), 2nd: queryRunner.manager.findOne (inside tx), 3rd: findOne (after commit)
      transactionsRepository.findOne
        .mockResolvedValueOnce({ ...mockTx })
        .mockResolvedValueOnce(updatedTx)
        .mockResolvedValueOnce(updatedTx);

      await service.update("user-1", "tx-1", {
        transactionDate: "2099-12-31",
      } as any);

      // When any future date is involved, recalculate from scratch
      // The row stays in its account: not the open-only form a row moving
      // into an account takes (INV-BALANCE-001).
      expect(accountsService.recalculateCurrentBalance).toHaveBeenCalledWith(
        "user-1",
        "account-1",
        { openOnly: false },
      );
      expect(accountsService.updateBalance).not.toHaveBeenCalled();
    });

    it("does not affect balance when updating a future-dated transaction that stays future", async () => {
      const mockTx = {
        id: "tx-1",
        userId: "user-1",
        accountId: "account-1",
        amount: -75,
        transactionDate: "2099-06-15",
        status: TransactionStatus.UNRECONCILED,
        isSplit: false,
        splits: [],
      };

      const updatedTx = {
        ...mockTx,
        transactionDate: "2099-12-31",
        amount: -100,
      };

      // Both old and new dates are in the future
      mockedIsTransactionInFuture
        .mockReturnValueOnce(true) // oldIsFuture = true
        .mockReturnValueOnce(true); // newIsFuture = true

      // 1st: findOne (entry), 2nd: queryRunner.manager.findOne (inside tx), 3rd: findOne (after commit)
      transactionsRepository.findOne
        .mockResolvedValueOnce({ ...mockTx })
        .mockResolvedValueOnce(updatedTx)
        .mockResolvedValueOnce(updatedTx);

      await service.update("user-1", "tx-1", {
        transactionDate: "2099-12-31",
        amount: -100,
      } as any);

      // Both dates are future, so no balance changes
      expect(accountsService.updateBalance).not.toHaveBeenCalled();
    });
  });

  describe("create transaction atomicity", () => {
    it("runs its writes in a single tenant transaction", async () => {
      transactionsRepository.findOne.mockResolvedValue({
        id: "tx-1",
        userId: "user-1",
        accountId: "account-1",
        amount: -50,
        status: "UNRECONCILED",
        isSplit: false,
        transactionDate: "2026-01-15",
        account: mockAccount,
      });

      await service.create("user-1", {
        accountId: "account-1",
        transactionDate: "2026-01-15",
        amount: -50,
        currencyCode: "USD",
      } as any);

      expect(mockDataSource.transaction).toHaveBeenCalled();
    });

    it("propagates write errors so the tenant transaction rolls back", async () => {
      transactionsRepository.save.mockRejectedValue(new Error("DB save error"));

      await expect(
        service.create("user-1", {
          accountId: "account-1",
          transactionDate: "2026-01-15",
          amount: -50,
          currencyCode: "USD",
        } as any),
      ).rejects.toThrow("DB save error");

      expect(mockDataSource.transaction).toHaveBeenCalled();
    });
  });

  describe("externalId (idempotent create, issue #1713)", () => {
    const dto = {
      accountId: "account-1",
      transactionDate: "2026-01-15",
      amount: -50,
      currencyCode: "USD",
      externalId: "bank-row-1",
    };
    const existingRow = {
      id: "tx-existing",
      userId: "user-1",
      accountId: "account-1",
      amount: -50,
      externalId: "bank-row-1",
      status: TransactionStatus.UNRECONCILED,
      splits: [],
    };
    const uniqueViolation = (constraint: string) =>
      new QueryFailedError(
        "INSERT INTO transactions",
        [],
        Object.assign(new Error("duplicate key value"), {
          code: "23505",
          constraint,
        }),
      );
    /** Answer the key lookup with `byKey`, and a read by id with that row. */
    const answerLookups = (
      byKey: () => Record<string, unknown> | null,
      byId: Record<string, Record<string, unknown>>,
    ) =>
      transactionsRepository.findOne.mockImplementation(
        async (options: { where: unknown }) => {
          const where = options.where as Record<string, unknown>;
          if (!Array.isArray(where) && where.externalId !== undefined) {
            return byKey();
          }
          const [first] = where as unknown as Array<{ id: string }>;
          return byId[first.id] ?? null;
        },
      );

    it("returns the row already holding the key without writing anything", async () => {
      answerLookups(() => ({ id: "tx-existing" }), {
        "tx-existing": existingRow,
      });

      const outcome = await service.createWithOutcome("user-1", dto as any);

      expect(outcome).toEqual({ transaction: existingRow, created: false });
      expect(transactionsRepository.findOne).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            userId: "user-1",
            accountId: "account-1",
            externalId: "bank-row-1",
          },
        }),
      );
      expect(transactionsRepository.save).not.toHaveBeenCalled();
      expect(accountsService.updateBalance).not.toHaveBeenCalled();
      expect(rulesApplier.applyToNew).not.toHaveBeenCalled();
      expect(netWorthService.triggerDebouncedRecalc).not.toHaveBeenCalled();
    });

    it("create() answers a repeated key with the existing row too", async () => {
      answerLookups(() => ({ id: "tx-existing" }), {
        "tx-existing": existingRow,
      });

      await expect(service.create("user-1", dto as any)).resolves.toBe(
        existingRow,
      );
      expect(transactionsRepository.save).not.toHaveBeenCalled();
    });

    it("stores the key on a new row and reports it created", async () => {
      answerLookups(() => null, { "tx-1": { ...existingRow, id: "tx-1" } });

      const outcome = await service.createWithOutcome("user-1", dto as any);

      expect(outcome.created).toBe(true);
      expect(outcome.transaction.id).toBe("tx-1");
      expect(transactionsRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({ externalId: "bank-row-1" }),
      );
      expect(accountsService.updateBalance).toHaveBeenCalledWith(
        "account-1",
        -50,
      );
    });

    it("refuses an account the caller does not own before looking up the key", async () => {
      accountsService.findOne.mockRejectedValueOnce(
        new NotFoundException("Account not found"),
      );

      await expect(
        service.createWithOutcome("user-1", dto as any),
      ).rejects.toThrow(NotFoundException);
      expect(transactionsRepository.findOne).not.toHaveBeenCalled();
    });

    it("makes no key lookup for a create without one", async () => {
      answerLookups(
        () => {
          throw new Error("looked up a key the request did not carry");
        },
        { "tx-1": { ...existingRow, id: "tx-1", externalId: null } },
      );
      const { externalId: _omitted, ...withoutKey } = dto;

      const outcome = await service.createWithOutcome(
        "user-1",
        withoutKey as any,
      );

      expect(outcome.created).toBe(true);
    });

    it("answers with the winner when a concurrent create took the key first", async () => {
      // Both attempts missed the advisory lookup; the index refused this one.
      let lookups = 0;
      answerLookups(() => (lookups++ === 0 ? null : { id: "tx-existing" }), {
        "tx-existing": existingRow,
      });
      transactionsRepository.save.mockRejectedValueOnce(
        uniqueViolation(EXTERNAL_ID_INDEX),
      );

      const outcome = await service.createWithOutcome("user-1", dto as any);

      expect(outcome).toEqual({ transaction: existingRow, created: false });
      expect(accountsService.updateBalance).not.toHaveBeenCalled();
      expect(netWorthService.triggerDebouncedRecalc).not.toHaveBeenCalled();
    });

    it("rethrows a unique violation of any other constraint", async () => {
      answerLookups(() => null, {});
      const other = uniqueViolation("some_other_unique_index");
      transactionsRepository.save.mockRejectedValueOnce(other);

      await expect(
        service.createWithOutcome("user-1", dto as any),
      ).rejects.toBe(other);
    });

    it("rethrows the violation inside a caller's transaction, which it aborted", async () => {
      answerLookups(() => null, {});
      const violation = uniqueViolation(EXTERNAL_ID_INDEX);
      transactionsRepository.save.mockRejectedValueOnce(violation);
      (getActiveScopedManager as jest.Mock).mockReturnValueOnce({});

      await expect(
        service.createWithOutcome("user-1", dto as any),
      ).rejects.toBe(violation);
    });

    describe("on a transfer", () => {
      const toAccount = { ...mockAccount, id: "account-2", name: "Savings" };
      const transferDto = {
        fromAccountId: "account-1",
        toAccountId: "account-2",
        transactionDate: "2026-01-15",
        amount: 200,
        externalId: "bank-xfer-1",
      };
      const fromLeg = {
        id: "tx-from",
        userId: "user-1",
        accountId: "account-1",
        amount: -200,
        isTransfer: true,
        splits: [],
      };
      const toLeg = {
        id: "tx-to",
        userId: "user-1",
        accountId: "account-2",
        amount: 200,
        isTransfer: true,
        splits: [],
      };

      beforeEach(() => {
        accountsService.findOne.mockImplementation(
          async (_userId: string, id: string) =>
            id === "account-2" ? toAccount : mockAccount,
        );
      });

      it("returns the existing pair without writing, recording or recalculating", async () => {
        answerLookups(
          () => ({
            ...fromLeg,
            linkedTransaction: toLeg,
          }),
          { "tx-from": fromLeg, "tx-to": toLeg },
        );

        const outcome = await service.createTransferWithOutcome(
          "user-1",
          transferDto as any,
        );

        expect(outcome).toEqual({
          transfer: { fromTransaction: fromLeg, toTransaction: toLeg },
          created: false,
        });
        // Answered from the caller's own rows before the transfer is
        // prepared: no account read, no rate resolution, no write.
        expect(transactionsRepository.findOne).toHaveBeenCalledWith(
          expect.objectContaining({
            where: {
              accountId: "account-1",
              externalId: "bank-xfer-1",
              userId: "user-1",
            },
          }),
        );
        expect(accountsService.findOne).not.toHaveBeenCalled();
        expect(transactionsRepository.save).not.toHaveBeenCalled();
        expect(accountsService.updateBalance).not.toHaveBeenCalled();
        expect(netWorthService.triggerDebouncedRecalc).not.toHaveBeenCalled();
      });

      it("stores the key on the source leg only", async () => {
        transactionsRepository.save
          .mockResolvedValueOnce({ id: "tx-from" })
          .mockResolvedValueOnce({ id: "tx-to" });
        answerLookups(() => null, { "tx-from": fromLeg, "tx-to": toLeg });

        const outcome = await service.createTransferWithOutcome(
          "user-1",
          transferDto as any,
        );

        expect(outcome.created).toBe(true);
        const [fromCreate, toCreate] = transactionsRepository.create.mock.calls;
        expect(fromCreate[0]).toEqual(
          expect.objectContaining({
            accountId: "account-1",
            externalId: "bank-xfer-1",
          }),
        );
        expect(toCreate[0]).toEqual(
          expect.objectContaining({ accountId: "account-2" }),
        );
        expect(toCreate[0].externalId).toBeUndefined();
      });

      it("refuses a key held by a row that is not a transfer to the same destination", async () => {
        answerLookups(
          () => ({
            ...fromLeg,
            linkedTransaction: { ...toLeg, accountId: "account-3" },
          }),
          {},
        );

        await expect(
          service.createTransferWithOutcome("user-1", transferDto as any),
        ).rejects.toThrow(ConflictException);
        expect(transactionsRepository.save).not.toHaveBeenCalled();
      });

      it("refuses a key held by an ordinary transaction", async () => {
        answerLookups(
          () => ({
            ...existingRow,
            isTransfer: false,
            linkedTransaction: null,
          }),
          {},
        );

        await expect(
          service.createTransferWithOutcome("user-1", transferDto as any),
        ).rejects.toThrow(ConflictException);
      });

      it("finds the key inside the write when the early lookup missed it", async () => {
        // A key on a source leg the caller does not own (a cross-owner
        // transfer) is invisible to the early lookup; the in-write lookup,
        // after authorization, answers it.
        let lookups = 0;
        answerLookups(
          () =>
            lookups++ === 0 ? null : { ...fromLeg, linkedTransaction: toLeg },
          { "tx-from": fromLeg, "tx-to": toLeg },
        );

        const outcome = await service.createTransferWithOutcome(
          "user-1",
          transferDto as any,
        );

        expect(outcome.created).toBe(false);
        expect(accountsService.findOne).toHaveBeenCalled();
        expect(transactionsRepository.save).not.toHaveBeenCalled();
      });

      it("answers with the winner when a concurrent transfer took the key first", async () => {
        // Both lookups (before the prepare, and inside the write) missed it.
        let lookups = 0;
        answerLookups(
          () =>
            lookups++ < 2 ? null : { ...fromLeg, linkedTransaction: toLeg },
          { "tx-from": fromLeg, "tx-to": toLeg },
        );
        transactionsRepository.save.mockRejectedValueOnce(
          uniqueViolation(EXTERNAL_ID_INDEX),
        );

        const outcome = await service.createTransferWithOutcome(
          "user-1",
          transferDto as any,
        );

        expect(outcome.created).toBe(false);
        expect(outcome.transfer.fromTransaction).toBe(fromLeg);
        expect(accountsService.updateBalance).not.toHaveBeenCalled();
      });
    });
  });

  describe("getLlmTransactionRows", () => {
    it("omits an unknown rate without dropping a zero foreign amount", async () => {
      jest.spyOn(service, "findAll").mockResolvedValue({
        data: [
          {
            id: "tx-fx",
            amount: -60,
            originalAmount: 0,
            originalCurrencyCode: "EUR",
            exchangeRate: null,
          },
        ],
        pagination: { total: 1, hasMore: false },
      } as any);
      const { transactions } = await service.getLlmTransactionRows(
        "user-1",
        {},
      );
      expect(transactions[0]).toMatchObject({
        originalAmount: 0,
        originalCurrencyCode: "EUR",
      });
      expect(transactions[0]).not.toHaveProperty("exchangeRate");
    });

    it("emits foreign-currency metadata only for foreign-entered rows", async () => {
      jest.spyOn(service, "findAll").mockResolvedValue({
        data: [
          {
            id: "t-foreign",
            transactionDate: "2025-01-15",
            payeeName: "Cafe Paris",
            category: { name: "Dining" },
            amount: -145.23,
            account: { name: "Checking" },
            description: null,
            status: "cleared",
            isSplit: false,
            originalAmount: -100,
            originalCurrencyCode: "EUR",
            exchangeRate: 1.4523,
          },
          {
            id: "t-plain",
            transactionDate: "2025-01-14",
            payeeName: "Coffee",
            category: { name: "Dining" },
            amount: -5,
            account: { name: "Checking" },
            description: null,
            status: "cleared",
            isSplit: false,
            originalAmount: null,
            originalCurrencyCode: null,
            exchangeRate: 1,
          },
        ],
        pagination: { total: 2, hasMore: false },
      } as any);

      const result = await service.getLlmTransactionRows("user-1", {});

      const foreign = result.transactions.find((r) => r.id === "t-foreign");
      expect(foreign).toMatchObject({
        originalAmount: -100,
        originalCurrencyCode: "EUR",
        exchangeRate: 1.4523,
      });
      const plain = result.transactions.find((r) => r.id === "t-plain");
      expect(plain).not.toHaveProperty("originalCurrencyCode");
      expect(plain).not.toHaveProperty("originalAmount");
    });

    it("resolves a blank transfer payee from the counterpart account (issue #1214)", async () => {
      // A blank-payee transfer leg is stored with payeeName null; the model
      // must see the same "Transfer to/from <account>" label the register
      // resolves, or it would describe the row as having no payee.
      categoriesRepository.find.mockResolvedValue([]);
      jest.spyOn(service, "findAll").mockResolvedValue({
        data: [
          {
            id: "t-out",
            transactionDate: "2026-02-01",
            payeeName: null,
            category: null,
            amount: -250,
            account: { name: "Chequing" },
            isTransfer: true,
            linkedTransaction: { account: { name: "Savings" } },
            description: null,
            status: "cleared",
            isSplit: false,
          },
          {
            id: "t-in",
            transactionDate: "2026-02-01",
            payeeName: null,
            category: null,
            amount: 250,
            account: { name: "Savings" },
            isTransfer: true,
            linkedTransaction: { account: { name: "Chequing" } },
            description: null,
            status: "cleared",
            isSplit: false,
          },
          {
            id: "t-legacy",
            transactionDate: "2026-02-02",
            // A legacy stamped row (or a custom label) keeps its stored text.
            payeeName: "Transfer to Old Name",
            category: null,
            amount: -10,
            account: { name: "Chequing" },
            isTransfer: true,
            linkedTransaction: { account: { name: "Savings" } },
            description: null,
            status: "cleared",
            isSplit: false,
          },
          {
            id: "t-orphan",
            transactionDate: "2026-02-03",
            // Counterpart deleted: nothing to resolve from, payee stays null.
            payeeName: null,
            category: null,
            amount: -10,
            account: { name: "Chequing" },
            isTransfer: true,
            linkedTransaction: null,
            description: null,
            status: "cleared",
            isSplit: false,
          },
        ],
        pagination: { total: 4, hasMore: false },
      } as any);

      const result = await service.getLlmTransactionRows("user-1", {});

      const byId = new Map(result.transactions.map((r) => [r.id, r]));
      expect(byId.get("t-out")?.payeeName).toBe("Transfer to Savings");
      expect(byId.get("t-in")?.payeeName).toBe("Transfer from Chequing");
      expect(byId.get("t-legacy")?.payeeName).toBe("Transfer to Old Name");
      expect(byId.get("t-orphan")?.payeeName).toBeNull();
    });

    it("returns every split line, not only the ones a category filter matched", async () => {
      // The register hydrates only the matching split lines on a filtered
      // read, on purpose. The model is not the register: it sends the lines
      // back as a COMPLETE replacement set, so one line of a three-line split
      // means either wiping the other two or -- as happened -- deciding these
      // are not split transactions at all.
      categoriesRepository.find.mockResolvedValue([
        { id: "biz", name: "Business", parentId: null },
        { id: "biz-cell", name: "Cell Phone", parentId: "biz" },
        { id: "internet", name: "Internet", parentId: null },
        { id: "tv", name: "TV", parentId: null },
      ]);
      // What the filtered list query hydrates: the matching line only.
      jest.spyOn(service, "findAll").mockResolvedValue({
        data: [
          {
            id: "t-split",
            transactionDate: "2026-01-15",
            payeeName: "Rogers",
            category: null,
            amount: -134.36,
            account: { name: "WS Chequing" },
            description: null,
            status: "cleared",
            isSplit: true,
            splits: [
              {
                id: "s2",
                amount: -50,
                memo: null,
                category: { id: "biz-cell", name: "Cell Phone" },
              },
            ],
          },
        ],
        pagination: { total: 1, hasMore: false },
      } as any);
      // What the transaction actually has.
      splitsRepository.find.mockResolvedValue([
        {
          id: "s1",
          transactionId: "t-split",
          amount: -40,
          memo: null,
          category: { id: "internet", name: "Internet" },
        },
        {
          id: "s2",
          transactionId: "t-split",
          amount: -50,
          memo: null,
          category: { id: "biz-cell", name: "Cell Phone" },
        },
        {
          id: "s3",
          transactionId: "t-split",
          amount: -44.36,
          memo: null,
          category: { id: "tv", name: "TV" },
        },
      ]);

      const result = await service.getLlmTransactionRows("user-1", {
        categoryIds: ["biz-cell"],
      });

      expect(result.transactions).toHaveLength(3);
      expect(result.transactions.map((r) => r.categoryName)).toEqual([
        "Internet",
        "Business: Cell Phone",
        "TV",
      ]);
      expect(result.transactions.map((r) => r.splitId)).toEqual([
        "s1",
        "s2",
        "s3",
      ]);
    });

    describe("getLlmTransactionById", () => {
      it("projects one transaction like a list row, with a split's complete lines and qualified names", async () => {
        categoriesRepository.find.mockResolvedValue([
          { id: "biz", name: "Business", parentId: null },
          { id: "biz-cell", name: "Cell Phone", parentId: "biz" },
        ]);
        jest.spyOn(service, "findOne").mockResolvedValue({
          id: "t-split",
          transactionDate: "2026-01-15",
          payeeName: "Rogers",
          category: null,
          amount: -90,
          account: { name: "WS Chequing" },
          description: "bill",
          status: "cleared",
          isSplit: true,
          splits: [],
        } as any);
        splitsRepository.find.mockResolvedValue([
          {
            id: "s1",
            transactionId: "t-split",
            amount: -40,
            memo: "a",
            category: { id: "biz-cell", name: "Cell Phone" },
          },
          {
            id: "s2",
            transactionId: "t-split",
            amount: -50,
            memo: null,
            category: null,
          },
        ]);

        const rows = await service.getLlmTransactionById("user-1", "t-split");

        expect(service.findOne).toHaveBeenCalledWith("user-1", "t-split");
        expect(rows.map((r) => [r.splitId, r.categoryName, r.amount])).toEqual([
          ["s1", "Business: Cell Phone", -40],
          ["s2", undefined, -50],
        ]);
        expect(rows[0]).toMatchObject({
          id: "t-split",
          payeeName: "Rogers",
          accountName: "WS Chequing",
          description: "a",
        });
      });

      it("shows each split line's own tags, and the transaction's on every line", async () => {
        categoriesRepository.find.mockResolvedValue([]);
        jest.spyOn(service, "findOne").mockResolvedValue({
          id: "t-split",
          transactionDate: "2026-01-15",
          payeeName: "Costco",
          category: null,
          amount: -90,
          account: { name: "Checking" },
          description: null,
          status: "cleared",
          isSplit: true,
          splits: [],
          tags: [{ id: "t1", name: "Household" }],
        } as any);
        splitsRepository.find.mockResolvedValue([
          {
            id: "s1",
            transactionId: "t-split",
            amount: -40,
            memo: null,
            category: null,
            tags: [{ id: "t2", name: "Vacation" }],
          },
          {
            id: "s2",
            transactionId: "t-split",
            amount: -50,
            memo: null,
            category: null,
            tags: [],
          },
        ]);

        const rows = await service.getLlmTransactionById("user-1", "t-split");

        expect(splitsRepository.find).toHaveBeenCalledWith(
          expect.objectContaining({ relations: ["category", "tags"] }),
        );
        expect(rows[0]).toMatchObject({
          splitId: "s1",
          tagNames: ["Vacation"],
          transactionTagNames: ["Household"],
        });
        // On every line: an amount filter may return any one of them.
        expect(rows[1]).not.toHaveProperty("tagNames");
        expect(rows[1].transactionTagNames).toEqual(["Household"]);
      });

      it("shows a plain transaction's tags on its row, and none when it has none", async () => {
        const plain = {
          id: "t-plain",
          transactionDate: "2026-01-14",
          payeeName: "Coffee",
          category: null,
          amount: -5,
          account: { name: "Checking" },
          description: null,
          status: "cleared",
          isSplit: false,
        };
        jest.spyOn(service, "findOne").mockResolvedValue({
          ...plain,
          tags: [{ id: "t1", name: "Work" }],
        } as any);
        const [tagged] = await service.getLlmTransactionById(
          "user-1",
          "t-plain",
        );
        expect(tagged.tagNames).toEqual(["Work"]);
        expect(tagged).not.toHaveProperty("transactionTagNames");

        jest
          .spyOn(service, "findOne")
          .mockResolvedValue({ ...plain, tags: [] } as any);
        const [bare] = await service.getLlmTransactionById("user-1", "t-plain");
        expect(bare).not.toHaveProperty("tagNames");
      });

      it("marks a provisional transfer leg's row, and no confirmed row", async () => {
        const leg = {
          id: "t-leg",
          transactionDate: "2026-01-14",
          payeeName: null,
          category: null,
          amount: 80,
          account: { name: "EUR Savings" },
          description: null,
          status: "cleared",
          isSplit: false,
          isTransfer: true,
        };
        jest
          .spyOn(service, "findOne")
          .mockResolvedValue({ ...leg, amountIsProvisional: true } as any);
        const [provisional] = await service.getLlmTransactionById(
          "user-1",
          "t-leg",
        );
        expect(provisional.amountIsProvisional).toBe(true);

        jest
          .spyOn(service, "findOne")
          .mockResolvedValue({ ...leg, amountIsProvisional: false } as any);
        const [confirmed] = await service.getLlmTransactionById(
          "user-1",
          "t-leg",
        );
        expect(confirmed).not.toHaveProperty("amountIsProvisional");
      });

      it("answers a plain transaction as one row without reading splits", async () => {
        splitsRepository.find.mockClear();
        jest.spyOn(service, "findOne").mockResolvedValue({
          id: "t-plain",
          transactionDate: "2026-01-14",
          payeeName: "Coffee",
          category: null,
          amount: -5,
          account: { name: "Checking" },
          description: null,
          status: "cleared",
          isSplit: false,
        } as any);
        const rows = await service.getLlmTransactionById("user-1", "t-plain");
        expect(rows).toHaveLength(1);
        expect(splitsRepository.find).not.toHaveBeenCalled();
      });

      it("refuses another user's transaction the way findOne does", async () => {
        jest
          .spyOn(service, "findOne")
          .mockRejectedValue(new NotFoundException("nope"));
        await expect(
          service.getLlmTransactionById("user-1", "t-other"),
        ).rejects.toThrow("nope");
      });
    });

    it("does not query splits when the page holds no split transactions", async () => {
      splitsRepository.find.mockClear();
      jest.spyOn(service, "findAll").mockResolvedValue({
        data: [
          {
            id: "t-plain",
            transactionDate: "2026-01-14",
            payeeName: "Coffee",
            category: null,
            amount: -5,
            account: { name: "Checking" },
            description: null,
            status: "cleared",
            isSplit: false,
          },
        ],
        pagination: { total: 1, hasMore: false },
      } as any);

      await service.getLlmTransactionRows("user-1", {});

      expect(splitsRepository.find).not.toHaveBeenCalled();
    });

    it("qualifies each category so the model cannot guess the parent", async () => {
      // The reported defect: split lines filed under "Business: Cell Phone"
      // reached the assistant as bare "Cell Phone", so it named the parent
      // from whatever it had seen elsewhere -- and named the wrong one.
      categoriesRepository.find.mockResolvedValue([
        { id: "bills", name: "Bills", parentId: null },
        { id: "bills-cell", name: "Cell Phone", parentId: "bills" },
        { id: "biz", name: "Business", parentId: null },
        { id: "biz-cell", name: "Cell Phone", parentId: "biz" },
        { id: "groceries", name: "Groceries", parentId: null },
      ]);
      jest.spyOn(service, "findAll").mockResolvedValue({
        data: [
          {
            id: "t-split",
            transactionDate: "2025-01-15",
            payeeName: "Rogers",
            category: null,
            amount: -150,
            account: { name: "Checking" },
            description: "Monthly bill",
            status: "cleared",
            isSplit: true,
            splits: [
              {
                id: "s1",
                amount: -100,
                memo: null,
                category: { id: "biz-cell", name: "Cell Phone" },
              },
              {
                id: "s2",
                amount: -50,
                memo: null,
                category: { id: "bills-cell", name: "Cell Phone" },
              },
            ],
          },
          {
            id: "t-plain",
            transactionDate: "2025-01-14",
            payeeName: "Loblaws",
            category: { id: "groceries", name: "Groceries" },
            amount: -40,
            account: { name: "Checking" },
            description: null,
            status: "cleared",
            isSplit: false,
          },
        ],
        pagination: { total: 2, hasMore: false },
      } as any);

      const result = await service.getLlmTransactionRows("user-1", {});

      const splitRows = result.transactions.filter((r) => r.id === "t-split");
      expect(splitRows.map((r) => r.categoryName)).toEqual([
        "Business: Cell Phone",
        "Bills: Cell Phone",
      ]);
      // A top-level category is already unambiguous, so it stays as it is.
      expect(
        result.transactions.find((r) => r.id === "t-plain")?.categoryName,
      ).toBe("Groceries");
    });

    it("expands split transactions into per-split rows with their real category", async () => {
      jest.spyOn(service, "findAll").mockResolvedValue({
        data: [
          {
            id: "t-split",
            transactionDate: "2025-01-15",
            payeeName: "Costco",
            category: null,
            amount: -150,
            account: { name: "Checking" },
            description: "Warehouse run",
            status: "cleared",
            isSplit: true,
            splits: [
              {
                id: "s1",
                amount: -100,
                memo: "Groceries portion",
                category: { name: "Groceries" },
              },
              {
                id: "s2",
                amount: -50,
                memo: null,
                category: { name: "Household" },
              },
            ],
          },
          {
            id: "t-plain",
            transactionDate: "2025-01-14",
            payeeName: "Coffee",
            category: { name: "Dining" },
            amount: -5,
            account: { name: "Checking" },
            description: null,
            status: "cleared",
            isSplit: false,
          },
        ],
        pagination: { total: 2, hasMore: false },
      } as any);

      const result = await service.getLlmTransactionRows("user-1", {});

      expect(result.transactions).toHaveLength(3);
      const splitRows = result.transactions.filter((r) => r.id === "t-split");
      expect(splitRows[0].categoryName).toBe("Groceries");
      expect(splitRows[0].splitId).toBe("s1");
      expect(splitRows[0].isSplit).toBe(true);
      expect(splitRows[0].description).toBe("Groceries portion");
      expect(splitRows[1].description).toBe("Warehouse run"); // falls back to parent
      const plain = result.transactions.find((r) => r.id === "t-plain");
      expect(plain?.categoryName).toBe("Dining");
      expect(plain?.isSplit).toBeUndefined();
      expect(result.total).toBe(2);
    });

    it("masks a cross-owner counterpart the user cannot read (AI/MCP shared read)", async () => {
      const crossOwnerAccess = (service as any).crossOwnerAccess;
      jest.spyOn(service, "findAll").mockResolvedValue({
        data: [
          {
            id: "t-cross",
            userId: "user-1",
            transactionDate: "2025-01-15",
            payeeName: "Transfer to Owner Savings",
            amount: -100,
            account: { name: "Checking" },
            status: "CLEARED",
            isTransfer: true,
            linkedTransaction: {
              userId: "owner-2",
              accountId: "a2",
              account: { id: "a2", name: "Owner Savings" },
            },
          },
        ],
        pagination: { total: 1, hasMore: false },
      } as any);

      const result = await service.getLlmTransactionRows("user-1", {});

      expect(crossOwnerAccess.readableAccountIdSetFor).toHaveBeenCalledWith(
        "user-1",
      );
      expect(result.transactions[0].payeeName).toBe(
        "Transfer to Hidden account",
      );
    });

    it("never queries grants for same-owner rows (fast path)", async () => {
      const crossOwnerAccess = (service as any).crossOwnerAccess;
      jest.spyOn(service, "findAll").mockResolvedValue({
        data: [
          {
            id: "t-own",
            userId: "user-1",
            transactionDate: "2025-01-15",
            payeeName: "Transfer to Savings",
            amount: -100,
            account: { name: "Checking" },
            status: "CLEARED",
            isTransfer: true,
            linkedTransaction: {
              userId: "user-1",
              accountId: "a2",
              account: { id: "a2", name: "Savings" },
            },
          },
        ],
        pagination: { total: 1, hasMore: false },
      } as any);

      const result = await service.getLlmTransactionRows("user-1", {});

      expect(crossOwnerAccess.readableAccountIdSetFor).not.toHaveBeenCalled();
      expect(result.transactions[0].payeeName).toBe("Transfer to Savings");
    });

    it("passes both bounds and the capped limit to the posting query", async () => {
      const page = jest
        .spyOn(service as any, "getLlmRowsInAmountRange")
        .mockResolvedValue({ transactions: [], total: 0, hasMore: false });
      const filters = { minAmount: -75, maxAmount: -25, limit: 999 };
      await service.getLlmTransactionRows("user-1", filters);
      expect(page).toHaveBeenCalledWith("user-1", filters, 100, "date", "DESC");
    });

    it("caps the limit at 100 and passes filters to findAll", async () => {
      const spy = jest.spyOn(service, "findAll").mockResolvedValue({
        data: [],
        pagination: { total: 0, hasMore: false },
      } as any);

      await service.getLlmTransactionRows("user-1", {
        accountIds: ["a1"],
        startDate: "2025-01-01",
        endDate: "2025-01-31",
        categoryIds: ["c1"],
        payeeIds: ["p1"],
        query: "q",
        limit: 999,
      });

      expect(spy).toHaveBeenCalledWith(
        "user-1",
        ["a1"],
        "2025-01-01",
        "2025-01-31",
        ["c1"],
        ["p1"],
        1,
        100,
        false,
        "q",
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        "date",
        "DESC",
      );
    });

    it("passes ASC to findAll when sortDirection is 'asc'", async () => {
      const spy = jest.spyOn(service, "findAll").mockResolvedValue({
        data: [],
        pagination: { total: 0, hasMore: false },
      } as any);

      await service.getLlmTransactionRows("user-1", {
        accountIds: ["a1"],
        startDate: "2025-01-01",
        endDate: "2025-01-31",
        sortDirection: "asc",
      });

      const lastArg = spy.mock.calls[0][spy.mock.calls[0].length - 1];
      expect(lastArg).toBe("ASC");
    });

    it("passes the chosen sortBy column to findAll", async () => {
      const spy = jest.spyOn(service, "findAll").mockResolvedValue({
        data: [],
        pagination: { total: 0, hasMore: false },
      } as any);

      await service.getLlmTransactionRows("user-1", {
        startDate: "2025-01-01",
        endDate: "2025-01-31",
        sortBy: "amount",
      });

      const call = spy.mock.calls[0];
      // sortBy is the second-to-last positional arg, sortDirection the last.
      expect(call[call.length - 2]).toBe("amount");
      expect(call[call.length - 1]).toBe("DESC");
    });
  });

  describe("previewCreate", () => {
    it("resolves account + category and sanitizes strings without persisting", async () => {
      categoriesRepository.findOne.mockResolvedValueOnce({
        id: "cat-1",
        userId: "user-1",
        name: "Dining",
      });

      const preview = await service.previewCreate("user-1", {
        accountId: "account-1",
        amount: -12.5,
        transactionDate: "2026-01-15",
        payeeName: "Starbucks <script>",
        categoryId: "cat-1",
        description: undefined,
      });

      expect(accountsService.findOne).toHaveBeenCalledWith(
        "user-1",
        "account-1",
      );
      expect(preview).toMatchObject({
        accountId: "account-1",
        accountName: "Checking",
        amount: -12.5,
        categoryId: "cat-1",
        categoryName: "Dining",
        currencyCode: "USD",
      });
      expect(preview.payeeName).not.toContain("<");
      expect(preview.description).toBeNull();
      // No matching payee -> not linked; by default it will be created on confirm.
      expect(preview.payeeId).toBeNull();
      expect(preview.payeeMatched).toBe(false);
      expect(preview.payeeWillBeCreated).toBe(true);
      // Never writes.
      expect(transactionsRepository.save).not.toHaveBeenCalled();
    });

    it("does not flag payee creation when createPayeeIfMissing is false", async () => {
      const preview = await service.previewCreate("user-1", {
        accountId: "account-1",
        amount: -12.5,
        transactionDate: "2026-01-15",
        payeeName: "One Off Shop",
        createPayeeIfMissing: false,
      });

      expect(preview.payeeId).toBeNull();
      expect(preview.payeeMatched).toBe(false);
      expect(preview.payeeWillBeCreated).toBe(false);
    });

    it("links an existing payee, adopts its category, and uses its canonical name", async () => {
      // No explicit category; the matched payee supplies one. The caller's
      // abbreviation ("Whole Foods") resolves to the payee's canonical name.
      payeesService.resolveByName.mockResolvedValueOnce({
        id: "payee-9",
        name: "Whole Foods Market",
        defaultCategoryId: "cat-default",
        defaultCategory: { id: "cat-default", name: "Groceries" },
      });

      const preview = await service.previewCreate("user-1", {
        accountId: "account-1",
        amount: -40,
        transactionDate: "2026-01-15",
        payeeName: "Whole Foods",
      });

      expect(payeesService.resolveByName).toHaveBeenCalledWith(
        "user-1",
        "Whole Foods",
      );
      expect(preview.payeeId).toBe("payee-9");
      expect(preview.payeeMatched).toBe(true);
      expect(preview.payeeWillBeCreated).toBe(false);
      expect(preview.payeeName).toBe("Whole Foods Market");
      expect(preview.categoryId).toBe("cat-default");
      expect(preview.categoryName).toBe("Groceries");
    });

    it("keeps an explicit category over the matched payee's default", async () => {
      categoriesRepository.findOne.mockResolvedValueOnce({
        id: "cat-1",
        userId: "user-1",
        name: "Dining",
      });
      payeesService.resolveByName.mockResolvedValueOnce({
        id: "payee-9",
        name: "Whole Foods Market",
        defaultCategoryId: "cat-default",
        defaultCategory: { id: "cat-default", name: "Groceries" },
      });

      const preview = await service.previewCreate("user-1", {
        accountId: "account-1",
        amount: -40,
        transactionDate: "2026-01-15",
        payeeName: "Whole Foods",
        categoryId: "cat-1",
      });

      expect(preview.payeeId).toBe("payee-9");
      expect(preview.categoryId).toBe("cat-1");
      expect(preview.categoryName).toBe("Dining");
    });

    it("throws when the category is not owned", async () => {
      categoriesRepository.findOne.mockResolvedValueOnce(null);
      await expect(
        service.previewCreate("user-1", {
          accountId: "account-1",
          amount: -1,
          transactionDate: "2026-01-15",
          categoryId: "cat-x",
        }),
      ).rejects.toThrow();
    });

    describe("a payee the caller already decided (Quick Add)", () => {
      const timHortons = {
        id: "payee-tim",
        name: "Tim Hortons",
        defaultCategoryId: "cat-coffee",
        defaultCategory: { id: "cat-coffee", name: "Coffee" },
      };

      it("uses the id as given, never resolving the name to another payee", async () => {
        // The name would resolve to Tim Hortons ("contains" match); the
        // commit links the id the caller chose, so the preview does too.
        payeesService.resolveByName.mockResolvedValue(timHortons);
        payeesService.findOne.mockResolvedValueOnce({
          id: "payee-hortons-bakery",
          name: "Hortons Bakery",
          defaultCategoryId: null,
          defaultCategory: null,
        });

        const preview = await service.previewCreate("user-1", {
          accountId: "account-1",
          amount: -4.5,
          transactionDate: "2026-01-15",
          payeeId: "payee-hortons-bakery",
          payeeName: "Hortons Bakery",
        });

        expect(payeesService.findOne).toHaveBeenCalledWith(
          "user-1",
          "payee-hortons-bakery",
        );
        expect(payeesService.resolveByName).not.toHaveBeenCalled();
        expect(preview).toMatchObject({
          payeeId: "payee-hortons-bakery",
          payeeName: "Hortons Bakery",
          payeeMatched: true,
          payeeWillBeCreated: false,
          categoryId: null,
        });
        expect(rulesApplier.previewForRow).toHaveBeenCalledWith(
          expect.anything(),
          "user-1",
          expect.objectContaining({
            payeeId: "payee-hortons-bakery",
            payeeText: "Hortons Bakery",
          }),
          "create",
          {},
        );
      });

      it("adopts the decided payee's default category only when none is given", async () => {
        payeesService.findOne.mockResolvedValue(timHortons);
        const adopted = await service.previewCreate("user-1", {
          accountId: "account-1",
          amount: -4.5,
          transactionDate: "2026-01-15",
          payeeId: timHortons.id,
        });
        expect(adopted.categoryId).toBe("cat-coffee");
        expect(adopted.categoryName).toBe("Coffee");
        // create()'s payeeText: the linked payee's own name when none was sent.
        expect(rulesApplier.previewForRow).toHaveBeenLastCalledWith(
          expect.anything(),
          "user-1",
          expect.objectContaining({ payeeText: "Tim Hortons" }),
          "create",
          {},
        );

        categoriesRepository.findOne.mockResolvedValueOnce({
          id: "cat-1",
          userId: "user-1",
          name: "Dining",
        });
        const kept = await service.previewCreate("user-1", {
          accountId: "account-1",
          amount: -4.5,
          transactionDate: "2026-01-15",
          payeeId: timHortons.id,
          categoryId: "cat-1",
        });
        expect(kept.categoryId).toBe("cat-1");
      });

      it("reads a null id as no linked payee, the name a new one", async () => {
        payeesService.resolveByName.mockResolvedValue(timHortons);
        const preview = await service.previewCreate("user-1", {
          accountId: "account-1",
          amount: -4.5,
          transactionDate: "2026-01-15",
          payeeId: null,
          payeeName: "hortons",
        });
        expect(payeesService.resolveByName).not.toHaveBeenCalled();
        expect(payeesService.findOne).not.toHaveBeenCalled();
        expect(preview).toMatchObject({
          payeeId: null,
          payeeName: "hortons",
          payeeMatched: false,
          payeeWillBeCreated: false,
          categoryId: null,
        });
        expect(rulesApplier.previewForRow).toHaveBeenCalledWith(
          expect.anything(),
          "user-1",
          expect.objectContaining({ payeeId: null, payeeText: "hortons" }),
          "create",
          {},
        );
      });

      it("refuses an id that is not the caller's, as create() does", async () => {
        payeesService.findOne.mockRejectedValueOnce(
          new NotFoundException("Payee not found"),
        );
        await expect(
          service.previewCreate("user-1", {
            accountId: "account-1",
            amount: -4.5,
            transactionDate: "2026-01-15",
            payeeId: "payee-not-mine",
          }),
        ).rejects.toBeInstanceOf(NotFoundException);
      });
    });

    describe("a foreign-currency entry", () => {
      it("keeps the amount charged and derives the rate from it", async () => {
        const lookupRate = jest.fn();
        const preview = await service.previewCreate("user-1", {
          accountId: "account-1",
          amount: -110,
          transactionDate: "2026-01-15",
          foreignEntry: {
            originalAmount: -100,
            originalCurrencyCode: "EUR",
            lookupRate,
          },
        });
        expect(preview).toMatchObject({
          amount: -110,
          currencyCode: "USD",
          originalAmount: -100,
          originalCurrencyCode: "EUR",
          exchangeRate: 1.1,
          exchangeRateSource: "derived",
        });
        expect(lookupRate).not.toHaveBeenCalled();
      });

      it("computes the amount from the market rate on the date when no figure is given", async () => {
        const lookupRate = jest.fn().mockResolvedValue(1.0987);
        const preview = await service.previewCreate("user-1", {
          accountId: "account-1",
          transactionDate: "2026-01-15",
          foreignEntry: {
            originalAmount: -100,
            originalCurrencyCode: "EUR",
            lookupRate,
          },
        });
        expect(lookupRate).toHaveBeenCalledWith("EUR", "USD", "2026-01-15");
        expect(preview).toMatchObject({
          amount: -109.87,
          exchangeRate: 1.0987,
          exchangeRateSource: "market",
        });
      });

      it("refuses a rate that disagrees with the amount charged", async () => {
        await expect(
          service.previewCreate("user-1", {
            accountId: "account-1",
            amount: -110,
            transactionDate: "2026-01-15",
            foreignEntry: {
              originalAmount: -100,
              originalCurrencyCode: "EUR",
              exchangeRate: 1.2,
            },
          }),
        ).rejects.toThrow(/converts to -120 USD/);
      });

      it("refuses a row with neither an amount nor an original amount", async () => {
        await expect(
          service.previewCreate("user-1", {
            accountId: "account-1",
            transactionDate: "2026-01-15",
          }),
        ).rejects.toThrow(/"amount" or "originalAmount"/);
      });
    });
  });

  describe("previewCategorize", () => {
    it("returns current and new category names without persisting", async () => {
      transactionsRepository.findOne.mockResolvedValueOnce({
        id: "tx-1",
        userId: "user-1",
        payeeName: "Starbucks",
        amount: -12.5,
        transactionDate: "2026-01-15",
        account: { name: "Checking" },
        category: { name: "Uncategorized" },
      });
      categoriesRepository.findOne.mockResolvedValueOnce({
        id: "cat-1",
        userId: "user-1",
        name: "Dining",
      });

      const preview = await service.previewCategorize(
        "user-1",
        "tx-1",
        "cat-1",
      );

      expect(preview).toMatchObject({
        transactionId: "tx-1",
        payeeName: "Starbucks",
        accountName: "Checking",
        currentCategoryName: "Uncategorized",
        categoryId: "cat-1",
        newCategoryName: "Dining",
      });
      expect(transactionsRepository.save).not.toHaveBeenCalled();
    });
  });

  describe("previewUpdate", () => {
    const baseTx = {
      id: "tx-1",
      userId: "user-1",
      accountId: "account-1",
      amount: -12.5,
      transactionDate: "2026-01-15",
      payeeId: "payee-1",
      payeeName: "Starbucks",
      categoryId: "cat-old",
      description: "old",
      currencyCode: "USD",
      isTransfer: false,
      isSplit: false,
      account: { name: "Checking" },
      category: { name: "Coffee" },
    };

    it("returns the resulting state, only changing the provided fields", async () => {
      transactionsRepository.findOne.mockResolvedValueOnce({ ...baseTx });
      categoriesRepository.findOne.mockResolvedValueOnce({
        id: "cat-1",
        userId: "user-1",
        name: "Dining",
      });

      const preview = await service.previewUpdate("user-1", "tx-1", {
        amount: -30,
        categoryId: "cat-1",
      });

      expect(preview).toMatchObject({
        transactionId: "tx-1",
        accountId: "account-1",
        accountName: "Checking",
        amount: -30,
        // unchanged fields preserved from the stored transaction
        transactionDate: "2026-01-15",
        categoryId: "cat-1",
        categoryName: "Dining",
        description: "old",
        currencyCode: "USD",
      });
      expect(transactionsRepository.save).not.toHaveBeenCalled();
    });

    describe("a foreign-currency entry", () => {
      /** Entered as EUR 100, charged USD 110. */
      const foreignTx = {
        ...baseTx,
        amount: -110,
        originalAmount: -100,
        originalCurrencyCode: "EUR",
        exchangeRate: 1.1,
      };

      it("derives the rate again when the amount charged moves, so it is never left stale", async () => {
        transactionsRepository.findOne.mockResolvedValueOnce({ ...foreignTx });
        const preview = await service.previewUpdate("user-1", "tx-1", {
          amount: -112,
        });
        expect(preview).toMatchObject({
          amount: -112,
          originalAmount: -100,
          originalCurrencyCode: "EUR",
          exchangeRate: 1.12,
          exchangeRateSource: "derived",
        });
      });

      it("leaves the entry alone when the amount is resent unchanged", async () => {
        transactionsRepository.findOne.mockResolvedValueOnce({ ...foreignTx });
        const preview = await service.previewUpdate("user-1", "tx-1", {
          amount: -110,
          description: "new",
        });
        expect(preview.originalCurrencyCode).toBeUndefined();
        expect(preview.exchangeRate).toBeUndefined();
      });

      it("derives the rate from the amount charged when only the original amount changes", async () => {
        transactionsRepository.findOne.mockResolvedValueOnce({ ...foreignTx });
        const preview = await service.previewUpdate("user-1", "tx-1", {
          foreignEntry: { originalAmount: -120 },
        });
        // The account was charged 110 USD; that stays, the rate moves.
        expect(preview).toMatchObject({
          amount: -110,
          originalAmount: -120,
          exchangeRate: 0.9166666667,
          exchangeRateSource: "derived",
        });
        expect(preview.tagsOnly).toBeUndefined();
      });

      it("refuses a new rate beside the amount sent when the two disagree", async () => {
        transactionsRepository.findOne.mockResolvedValueOnce({ ...foreignTx });
        await expect(
          service.previewUpdate("user-1", "tx-1", {
            amount: -110,
            foreignEntry: { exchangeRate: 1.2 },
          }),
        ).rejects.toThrow(/converts to -120 USD.*not -110 USD/);
      });

      it("refuses an entry on an ordinary row whose rate disagrees with the amount it was charged", async () => {
        transactionsRepository.findOne.mockResolvedValueOnce({
          ...baseTx,
          amount: -110,
        });
        await expect(
          service.previewUpdate("user-1", "tx-1", {
            amount: -110,
            foreignEntry: {
              originalAmount: -100,
              originalCurrencyCode: "EUR",
              exchangeRate: 1.05,
            },
          }),
        ).rejects.toThrow(/converts to -105 USD.*not -110 USD/);
      });

      it("clears the entry when the account's own currency is named", async () => {
        transactionsRepository.findOne.mockResolvedValueOnce({ ...foreignTx });
        const preview = await service.previewUpdate("user-1", "tx-1", {
          foreignEntry: { originalCurrencyCode: "USD" },
        });
        expect(preview).toMatchObject({
          amount: -110,
          originalAmount: null,
          originalCurrencyCode: null,
          exchangeRate: 1,
        });
      });

      it("adds an entry to an ordinary row, deriving the rate from the amount it was charged", async () => {
        transactionsRepository.findOne.mockResolvedValueOnce({ ...baseTx });
        const lookupRate = jest.fn().mockResolvedValue(1.1);
        const preview = await service.previewUpdate("user-1", "tx-1", {
          foreignEntry: {
            originalAmount: -10,
            originalCurrencyCode: "EUR",
            lookupRate,
          },
        });
        // An existing row's amount is a fact; no market rate converts over it.
        expect(lookupRate).not.toHaveBeenCalled();
        expect(preview).toMatchObject({
          amount: -12.5,
          originalCurrencyCode: "EUR",
          exchangeRate: 1.25,
          exchangeRateSource: "derived",
        });
      });

      it("is not tag-only when the entry moves the amount, so the commit writes it", async () => {
        // A new rate and no amount: the entry computes a new amount, though
        // the caller typed none.
        transactionsRepository.findOne.mockResolvedValueOnce({ ...foreignTx });
        tagsService.findByNames.mockResolvedValue([]);
        const preview = await service.previewUpdate("user-1", "tx-1", {
          foreignEntry: { exchangeRate: 1.2 },
          tagNames: ["Travel"],
        });
        expect(preview.amount).toBe(-120);
        expect(preview).not.toHaveProperty("tagsOnly");
      });

      it("never moves an ordinary row's amount through an original amount in its own currency", async () => {
        transactionsRepository.findOne.mockResolvedValueOnce({ ...baseTx });
        await expect(
          service.previewUpdate("user-1", "tx-1", {
            foreignEntry: { originalCurrencyCode: "USD", originalAmount: -60 },
          }),
        ).rejects.toThrow(/originalAmount \(-60\) and amount \(-12.5\)/);
      });

      it("refuses an over-precise typed amount rather than reading it as unmoved", async () => {
        transactionsRepository.findOne.mockResolvedValueOnce({ ...foreignTx });
        await expect(
          service.previewUpdate("user-1", "tx-1", { amount: -110.00004 }),
        ).rejects.toThrow(/more decimal places than USD carries/);
      });

      it("holds an amount the entry stands in to the account currency's places", async () => {
        // Equal to the amount charged at money precision, but with a fifth
        // place: refused, never written as the row's amount.
        transactionsRepository.findOne.mockResolvedValueOnce({ ...foreignTx });
        await expect(
          service.previewUpdate("user-1", "tx-1", {
            foreignEntry: {
              originalCurrencyCode: "USD",
              originalAmount: -110.00004,
            },
          }),
        ).rejects.toThrow(/more decimal places than USD carries/);
      });

      it("refuses an entry change that moves a split parent's amount without its lines", async () => {
        transactionsRepository.findOne.mockResolvedValueOnce({
          ...foreignTx,
          isSplit: true,
        });
        await expect(
          service.previewUpdate("user-1", "tx-1", {
            foreignEntry: { exchangeRate: 1.2 },
          }),
        ).rejects.toThrow(/sum of its split lines/);
      });
    });

    describe("reference number (an email receipt's order number)", () => {
      it("previews a reference number the transaction does not hold, as a change on its own", async () => {
        transactionsRepository.findOne.mockResolvedValueOnce({
          ...baseTx,
          referenceNumber: null,
        });
        const preview = await service.previewUpdate("user-1", "tx-1", {
          referenceNumber: " EX-1 ",
        });
        expect(preview.referenceNumber).toBe("EX-1");
      });

      it("leaves out the reference number the transaction already holds: that is not a change", async () => {
        transactionsRepository.findOne.mockResolvedValue({
          ...baseTx,
          referenceNumber: "EX-1",
        });
        const preview = await service.previewUpdate("user-1", "tx-1", {
          description: "x",
          referenceNumber: "EX-1",
        });
        expect(preview).not.toHaveProperty("referenceNumber");
        await expect(
          service.previewUpdate("user-1", "tx-1", { referenceNumber: "EX-1" }),
        ).rejects.toThrow(/at least one field/);
      });
    });

    describe("split line tags (splitTags)", () => {
      const splitTx = {
        ...baseTx,
        isSplit: true,
        categoryId: null,
        category: null,
        splits: [
          {
            id: "s1",
            amount: -8.5,
            memo: null,
            category: { name: "Groceries" },
            linkedTransactionId: null,
            tags: [{ id: "t-work", name: "Work" }],
          },
          {
            id: "s2",
            amount: -4,
            memo: "snacks",
            category: { name: "Dining" },
            linkedTransactionId: null,
            tags: [],
          },
        ],
      };

      it("previews a tag added to one line and one removed from another, as a tag-only edit", async () => {
        transactionsRepository.findOne.mockResolvedValueOnce({ ...splitTx });
        tagsService.findByNames.mockResolvedValue([
          { id: "t-work", name: "Work" },
          { id: "t-vac", name: "Vacation" },
        ]);

        const preview = await service.previewUpdate("user-1", "tx-1", {
          splitTags: [
            { splitId: "s2", addNames: ["vacation"] },
            { splitId: "s1", removeNames: ["Work"] },
          ],
        });

        expect(preview.splitTagChanges).toEqual([
          {
            splitId: "s2",
            categoryName: "Dining",
            amount: -4,
            memo: "snacks",
            tagNames: ["Vacation"],
          },
          {
            splitId: "s1",
            categoryName: "Groceries",
            amount: -8.5,
            memo: null,
            removeTagIds: ["t-work"],
            removeTagNames: ["Work"],
          },
        ]);
        // The transaction's own tags are not touched.
        expect(preview).not.toHaveProperty("tagNames");
        expect(preview).not.toHaveProperty("removeTagIds");
        expect(preview.tagsOnly).toBe(true);
      });

      it("leaves out a line whose tags already match, and refuses an edit that changes nothing", async () => {
        transactionsRepository.findOne.mockResolvedValue({ ...splitTx });
        tagsService.findByNames.mockResolvedValue([
          { id: "t-work", name: "Work" },
        ]);

        const preview = await service.previewUpdate("user-1", "tx-1", {
          description: "x",
          splitTags: [{ splitId: "s1", addNames: ["Work"] }],
        });
        expect(preview).not.toHaveProperty("splitTagChanges");

        await expect(
          service.previewUpdate("user-1", "tx-1", {
            splitTags: [{ splitId: "s2", removeNames: ["Work"] }],
          }),
        ).rejects.toThrow(/Nothing to change/);
      });

      it("refuses a splitId that is not a line of the transaction, or one named twice", async () => {
        transactionsRepository.findOne.mockResolvedValue({ ...splitTx });

        await expect(
          service.previewUpdate("user-1", "tx-1", {
            splitTags: [{ splitId: "s9", addNames: ["A"] }],
          }),
        ).rejects.toThrow(/s9 is not a split line/);
        await expect(
          service.previewUpdate("user-1", "tx-1", {
            splitTags: [
              { splitId: "s1", addNames: ["A"] },
              { splitId: "s1", removeNames: ["Work"] },
            ],
          }),
        ).rejects.toThrow(/more than once in splitTags/);
      });

      it("refuses splitTags on a transaction that is not split", async () => {
        transactionsRepository.findOne.mockResolvedValueOnce({ ...baseTx });

        await expect(
          service.previewUpdate("user-1", "tx-1", {
            splitTags: [{ splitId: "s1", addNames: ["A"] }],
          }),
        ).rejects.toThrow(/not split/);
      });

      it("refuses more new names across lines than one lookup resolves", async () => {
        transactionsRepository.findOne.mockResolvedValue({
          ...splitTx,
          splits: Array.from({ length: 6 }, (_, i) => ({
            ...splitTx.splits[1],
            id: `s${i}`,
          })),
        });
        await expect(
          service.previewUpdate("user-1", "tx-1", {
            splitTags: Array.from({ length: 6 }, (_, i) => ({
              splitId: `s${i}`,
              addNames: Array.from({ length: 20 }, (_, n) => `T${i}-${n}`),
            })),
          }),
        ).rejects.toThrow(/At most 100 tags/);
      });

      it("refuses a change whose counterpart leg the reconciled lock holds", async () => {
        transactionsRepository.findOne.mockResolvedValueOnce({
          ...splitTx,
          splits: [
            { ...splitTx.splits[0], linkedTransactionId: "leg-1", tags: [] },
            splitTx.splits[1],
          ],
        });
        mockQueryRunner.manager.find.mockImplementationOnce(() =>
          Promise.resolve([
            { id: "leg-1", status: "RECONCILED", account: { name: "Savings" } },
          ]),
        );
        tagsService.findByNames.mockResolvedValue([]);
        const repoOf =
          mockQueryRunner.manager.getRepository.getMockImplementation();
        mockQueryRunner.manager.getRepository.mockImplementation(
          (entity: any) =>
            entity === UserPreference
              ? {
                  findOne: jest
                    .fn()
                    .mockResolvedValue({ lockReconciledTransactions: true }),
                }
              : repoOf!(entity),
        );

        await expect(
          service.previewUpdate("user-1", "tx-1", {
            splitTags: [{ splitId: "s1", addNames: ["Trip"] }],
          }),
        ).rejects.toThrow(/reconcil/i);
        mockQueryRunner.manager.getRepository.mockImplementation(repoOf!);
      });

      it("reads a transfer line's tags on its counterpart leg too", async () => {
        transactionsRepository.findOne.mockResolvedValueOnce({
          ...splitTx,
          splits: [
            {
              ...splitTx.splits[0],
              linkedTransactionId: "leg-1",
              tags: [],
            },
            splitTx.splits[1],
          ],
        });
        // The batched leg lookup: one find for every line's counterpart.
        mockQueryRunner.manager.find.mockImplementationOnce(() =>
          Promise.resolve([{ id: "leg-1", account: { name: "Savings" } }]),
        );
        transactionTagsRepository.find.mockResolvedValue([
          { transactionId: "leg-1", tagId: "t-work" },
        ]);
        tagsService.findByNames.mockResolvedValue([
          { id: "t-work", name: "Work" },
        ]);

        const preview = await service.previewUpdate("user-1", "tx-1", {
          splitTags: [{ splitId: "s1", removeNames: ["Work"] }],
        });

        // Only the leg carries Work: it is there to remove.
        expect(preview.splitTagChanges?.[0]).toMatchObject({
          splitId: "s1",
          removeTagIds: ["t-work"],
          // The card names the other account, whose transaction changes too.
          legAccountName: "Savings",
        });
      });
    });

    describe("tag names (a proposal's tag is an addition)", () => {
      it("previews a name the user has no tag for as a new tag", async () => {
        transactionsRepository.findOne.mockResolvedValueOnce({ ...baseTx });
        tagsService.findByNames.mockResolvedValue([]);

        const preview = await service.previewUpdate("user-1", "tx-1", {
          description: "x",
          tagNames: ["Allegro"],
        });

        expect(preview.tagNames).toEqual(["Allegro"]);
        expect(preview.newTagNames).toEqual(["Allegro"]);
      });

      it("previews an existing tag in the user's own spelling, not as new", async () => {
        transactionsRepository.findOne.mockResolvedValueOnce({ ...baseTx });
        tagsService.findByNames.mockResolvedValue([
          { id: "t1", name: "Allegro" },
        ]);

        const preview = await service.previewUpdate("user-1", "tx-1", {
          description: "x",
          tagNames: ["ALLEGRO"],
        });

        expect(preview.tagNames).toEqual(["Allegro"]);
        expect(preview.newTagNames).toBeUndefined();
      });

      it("leaves out a tag the transaction already carries: that is not a change", async () => {
        transactionsRepository.findOne.mockResolvedValueOnce({ ...baseTx });
        tagsService.findByNames.mockResolvedValue([
          { id: "t1", name: "Allegro" },
        ]);
        transactionTagsRepository.find.mockResolvedValue([
          { transactionId: "tx-1", tagId: "t1" },
        ]);

        const preview = await service.previewUpdate("user-1", "tx-1", {
          description: "x",
          tagNames: ["Allegro", "Gifts"],
        });

        expect(preview.tagNames).toEqual(["Gifts"]);
        expect(preview.newTagNames).toEqual(["Gifts"]);
      });

      it("counts a tag to add as a change on its own, and not one already carried", async () => {
        transactionsRepository.findOne.mockResolvedValue({ ...baseTx });
        tagsService.findByNames.mockResolvedValue([]);
        const added = await service.previewUpdate("user-1", "tx-1", {
          tagNames: ["Allegro"],
        });
        expect(added.tagNames).toEqual(["Allegro"]);

        tagsService.findByNames.mockResolvedValue([
          { id: "t1", name: "Allegro" },
        ]);
        transactionTagsRepository.find.mockResolvedValue([
          { transactionId: "tx-1", tagId: "t1" },
        ]);
        await expect(
          service.previewUpdate("user-1", "tx-1", { tagNames: ["Allegro"] }),
        ).rejects.toThrow(/Nothing to change/);
      });

      it("stays tag-only when a field is resent as it is", async () => {
        transactionsRepository.findOne.mockResolvedValueOnce({ ...baseTx });
        tagsService.findByNames.mockResolvedValue([]);
        const preview = await service.previewUpdate("user-1", "tx-1", {
          transactionDate: String(baseTx.transactionDate),
          description: baseTx.description ?? "",
          tagNames: ["Allegro"],
        });
        expect(preview.tagsOnly).toBe(true);
      });

      it("is not tag-only when a field changes too", async () => {
        transactionsRepository.findOne.mockResolvedValueOnce({ ...baseTx });
        tagsService.findByNames.mockResolvedValue([]);
        const preview = await service.previewUpdate("user-1", "tx-1", {
          description: "x",
          tagNames: ["Allegro"],
        });
        expect(preview).not.toHaveProperty("tagsOnly");
      });

      it("shows no tags when none were asked for, and reads none", async () => {
        transactionsRepository.findOne.mockResolvedValueOnce({ ...baseTx });
        const preview = await service.previewUpdate("user-1", "tx-1", {
          description: "x",
        });
        expect(preview).not.toHaveProperty("tagNames");
        expect(tagsService.findByNames).not.toHaveBeenCalled();
      });

      it("counts a name once however it is spelled, and writes nothing", async () => {
        transactionsRepository.findOne.mockResolvedValueOnce({ ...baseTx });
        const preview = await service.previewUpdate("user-1", "tx-1", {
          description: "x",
          tagNames: ["Allegro", " allegro ", ""],
        });
        expect(preview.tagNames).toEqual(["Allegro"]);
        expect(tagsService.findOrCreateByNames).not.toHaveBeenCalled();
        expect(tagsService.addTransactionTags).not.toHaveBeenCalled();
      });

      it("previews the carried tags a removal takes off, by id, as a change on its own", async () => {
        transactionsRepository.findOne.mockResolvedValueOnce({ ...baseTx });
        tagsService.findByNames.mockResolvedValue([
          { id: "t1", name: "Allegro" },
          { id: "t2", name: "Gifts" },
        ]);
        transactionTagsRepository.find.mockResolvedValue([
          { transactionId: "tx-1", tagId: "t1" },
        ]);

        const preview = await service.previewUpdate("user-1", "tx-1", {
          removeTagNames: ["allegro", "Gifts"],
        });

        // Gifts is the user's tag but not on this row: no change.
        expect(preview.removeTagIds).toEqual(["t1"]);
        expect(preview.removeTagNames).toEqual(["Allegro"]);
        expect(preview).not.toHaveProperty("tagNames");
        // Nothing but tags changes, so the commit writes only the tags.
        expect(preview.tagsOnly).toBe(true);
      });

      it("reads a transfer's tags on both legs: added only where missing, removed where carried", async () => {
        transactionsRepository.findOne.mockReset();
        mockQueryRunner.manager.findOne.mockImplementation(
          async (_entity: unknown, opts: any) =>
            opts.where.id === "tx-1"
              ? { id: "tx-1", userId: "user-1", linkedTransactionId: "tx-2" }
              : opts.where.id === "tx-2"
                ? { id: "tx-2", userId: "user-1" }
                : null,
        );
        tagsService.findByNames.mockResolvedValue([
          { id: "t1", name: "Allegro" },
          { id: "t2", name: "Gifts" },
        ]);
        // tx-1 carries Allegro; tx-2 carries Gifts.
        transactionTagsRepository.find.mockImplementation(async (opts: any) =>
          opts.where.transactionId === "tx-1"
            ? [{ transactionId: "tx-1", tagId: "t1" }]
            : [{ transactionId: "tx-2", tagId: "t2" }],
        );
        mockQueryRunner.manager.find.mockImplementation(
          async (_entity: unknown, opts: any) =>
            transactionTagsRepository.find(opts),
        );

        const change = await service.previewTransferTagChange(
          "user-1",
          "tx-1",
          ["Allegro"],
          ["Gifts"],
        );

        // Allegro is on one leg only, so the edit adds it to the other.
        expect(change.tagNames).toEqual(["Allegro"]);
        // Gifts is on the other leg, so it is there to remove.
        expect(change.removeTagIds).toEqual(["t2"]);
      });

      it("refuses a removal that changes nothing", async () => {
        transactionsRepository.findOne.mockResolvedValue({ ...baseTx });
        tagsService.findByNames.mockResolvedValue([
          { id: "t2", name: "Gifts" },
        ]);
        transactionTagsRepository.find.mockResolvedValue([]);
        await expect(
          service.previewUpdate("user-1", "tx-1", {
            removeTagNames: ["Gifts"],
          }),
        ).rejects.toThrow(/Nothing to change/);
      });
    });

    it("surfaces the reconciled status of the target transaction", async () => {
      transactionsRepository.findOne.mockResolvedValueOnce({
        ...baseTx,
        isReconciled: true,
      });

      const preview = await service.previewUpdate("user-1", "tx-1", {
        amount: -30,
      });

      expect(preview.isReconciled).toBe(true);
    });

    it("resolves a changed payee name to an existing payee", async () => {
      transactionsRepository.findOne.mockResolvedValueOnce({ ...baseTx });
      payeesService.resolveByName.mockResolvedValueOnce({
        id: "payee-9",
        name: "Whole Foods Market",
      });

      const preview = await service.previewUpdate("user-1", "tx-1", {
        payeeName: "Whole Foods",
      });

      expect(preview.payeeId).toBe("payee-9");
      expect(preview.payeeMatched).toBe(true);
      expect(preview.payeeName).toBe("Whole Foods Market");
      expect(preview.payeeWillBeCreated).toBe(false);
    });

    it("flags an unmatched new payee name for creation by default", async () => {
      transactionsRepository.findOne.mockResolvedValueOnce({ ...baseTx });
      payeesService.resolveByName.mockResolvedValueOnce(null);

      const preview = await service.previewUpdate("user-1", "tx-1", {
        payeeName: "Brand New Vendor",
      });

      expect(preview.payeeId).toBeNull();
      expect(preview.payeeMatched).toBe(false);
      expect(preview.payeeName).toBe("Brand New Vendor");
      expect(preview.payeeWillBeCreated).toBe(true);
    });

    it("keeps an unmatched new payee name as free text when createPayeeIfMissing is false", async () => {
      transactionsRepository.findOne.mockResolvedValueOnce({ ...baseTx });
      payeesService.resolveByName.mockResolvedValueOnce(null);

      const preview = await service.previewUpdate("user-1", "tx-1", {
        payeeName: "Brand New Vendor",
        createPayeeIfMissing: false,
      });

      expect(preview.payeeWillBeCreated).toBe(false);
      expect(preview.payeeName).toBe("Brand New Vendor");
    });

    it("clears the description to null when an empty string is supplied", async () => {
      transactionsRepository.findOne.mockResolvedValueOnce({ ...baseTx });

      const preview = await service.previewUpdate("user-1", "tx-1", {
        description: "",
      });

      expect(preview.description).toBeNull();
    });

    it("falls back to null names when the stored transaction lacks category and description", async () => {
      transactionsRepository.findOne.mockResolvedValueOnce({
        ...baseTx,
        categoryId: null,
        category: null,
        description: null,
        payeeId: null,
      });

      const preview = await service.previewUpdate("user-1", "tx-1", {
        amount: -99,
      });

      expect(preview.categoryName).toBeNull();
      expect(preview.description).toBeNull();
      expect(preview.payeeMatched).toBe(false);
    });

    it("rejects editing a transfer", async () => {
      transactionsRepository.findOne.mockResolvedValueOnce({
        ...baseTx,
        isTransfer: true,
      });
      await expect(
        service.previewUpdate("user-1", "tx-1", { amount: -5 }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    // Truth table B (docs/specs/split-bulk-update.md): a split parent's
    // categories live on its lines and its amount must equal their sum, so a
    // category or amount change is refused unless a complete replacement
    // splits array accompanies the edit; parent fields change freely.
    describe("split transactions (Truth table B)", () => {
      const splitTx = {
        ...baseTx,
        isSplit: true,
        categoryId: null,
        category: null,
      };

      it("rejects an amount change without an accompanying splits array", async () => {
        transactionsRepository.findOne.mockResolvedValueOnce({ ...splitTx });
        await expect(
          service.previewUpdate("user-1", "tx-1", { amount: -5 }),
        ).rejects.toThrow(/sum of its split lines/);
      });

      it("rejects a category change without an accompanying splits array", async () => {
        transactionsRepository.findOne.mockResolvedValueOnce({ ...splitTx });
        await expect(
          service.previewUpdate("user-1", "tx-1", { categoryId: "cat-1" }),
        ).rejects.toThrow(/categories live on its split lines/);
      });

      it("gives the category guidance when both category and amount change without splits", async () => {
        transactionsRepository.findOne.mockResolvedValueOnce({ ...splitTx });
        await expect(
          service.previewUpdate("user-1", "tx-1", {
            categoryId: "cat-1",
            amount: -5,
          }),
        ).rejects.toThrow(/categories live on its split lines/);
      });

      it("allows an amount change when a splits array accompanies the edit", async () => {
        transactionsRepository.findOne.mockResolvedValueOnce({ ...splitTx });
        const preview = await service.previewUpdate("user-1", "tx-1", {
          amount: -50,
          splitsAccompany: true,
        });
        expect(preview.amount).toBe(-50);
        expect(preview.categoryId).toBeNull();
      });

      it("treats a splits-only replacement as a change (hasChange gate)", async () => {
        transactionsRepository.findOne.mockResolvedValueOnce({ ...splitTx });
        const preview = await service.previewUpdate("user-1", "tx-1", {
          splitsAccompany: true,
        });
        // No scalar field changed: the preview is the stored state.
        expect(preview.amount).toBe(-12.5);
        expect(preview.transactionDate).toBe("2026-01-15");
      });

      it("allows parent-field edits (payee, date, description) without splits", async () => {
        transactionsRepository.findOne.mockResolvedValueOnce({ ...splitTx });
        payeesService.resolveByName.mockResolvedValueOnce(null);
        const preview = await service.previewUpdate("user-1", "tx-1", {
          payeeName: "New Vendor",
          transactionDate: "2026-03-01",
          description: "updated",
        });
        expect(preview.payeeName).toBe("New Vendor");
        expect(preview.transactionDate).toBe("2026-03-01");
        expect(preview.description).toBe("updated");
        // The parent stays a split: amount and (null) category unchanged.
        expect(preview.amount).toBe(-12.5);
        expect(preview.categoryId).toBeNull();
      });

      it("still rejects a split edit that provides no fields", async () => {
        transactionsRepository.findOne.mockResolvedValueOnce({ ...splitTx });
        await expect(
          service.previewUpdate("user-1", "tx-1", {}),
        ).rejects.toThrow(/at least one field/);
      });
    });

    it("rejects when no field is provided", async () => {
      transactionsRepository.findOne.mockResolvedValueOnce({ ...baseTx });
      await expect(
        service.previewUpdate("user-1", "tx-1", {}),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe("previewDelete", () => {
    it("returns a display preview without persisting", async () => {
      transactionsRepository.findOne.mockResolvedValueOnce({
        id: "tx-1",
        userId: "user-1",
        amount: -12.5,
        transactionDate: "2026-01-15",
        payeeName: "Starbucks",
        description: null,
        currencyCode: "USD",
        account: { name: "Checking" },
        category: { name: "Coffee" },
      });

      const preview = await service.previewDelete("user-1", "tx-1");

      expect(preview).toMatchObject({
        transactionId: "tx-1",
        accountName: "Checking",
        amount: -12.5,
        payeeName: "Starbucks",
        categoryName: "Coffee",
        currencyCode: "USD",
      });
      expect(transactionsRepository.remove).not.toHaveBeenCalled();
    });

    it("surfaces the reconciled status of the target transaction", async () => {
      transactionsRepository.findOne.mockResolvedValueOnce({
        id: "tx-1",
        userId: "user-1",
        amount: -12.5,
        transactionDate: "2026-01-15",
        payeeName: "Starbucks",
        description: null,
        currencyCode: "USD",
        account: { name: "Checking" },
        category: { name: "Coffee" },
        isReconciled: true,
      });

      const preview = await service.previewDelete("user-1", "tx-1");

      expect(preview.isReconciled).toBe(true);
    });

    it("names the split a split-transfer leg's delete removes its line from", async () => {
      transactionsRepository.findOne
        .mockResolvedValueOnce({
          id: "leg-1",
          userId: "user-1",
          amount: 40,
          isTransfer: true,
          transactionDate: "2026-01-16",
          currencyCode: "USD",
          account: { name: "Savings" },
        })
        .mockResolvedValueOnce({
          id: "tx-parent",
          userId: "user-1",
          amount: -100,
          payeeName: "Costco",
          transactionDate: "2026-01-15",
          currencyCode: "USD",
          account: { name: "Checking" },
        });
      splitsRepository.findOne.mockResolvedValue({
        id: "split-1",
        transactionId: "tx-parent",
        linkedTransactionId: "leg-1",
      });

      const preview = await service.previewDelete("user-1", "leg-1");

      expect(preview.splitLine).toEqual({
        payeeName: "Costco",
        transactionDate: "2026-01-15",
      });
    });
  });

  describe("previewDelete transferPair", () => {
    it("flags one leg of a plain transfer, whose other leg goes too", async () => {
      transactionsRepository.findOne.mockResolvedValueOnce({
        id: "leg-1",
        userId: "user-1",
        amount: -40,
        isTransfer: true,
        linkedTransactionId: "leg-2",
        transactionDate: "2026-01-16",
        currencyCode: "USD",
        account: { name: "Checking" },
      });
      splitsRepository.findOne.mockResolvedValue(null);

      const preview = await service.previewDelete("user-1", "leg-1");

      expect(preview.transferPair).toBe(true);
      expect(preview.splitLine).toBeUndefined();
    });

    it("does not flag a plain transaction", async () => {
      transactionsRepository.findOne.mockResolvedValueOnce({
        id: "tx-1",
        userId: "user-1",
        amount: -12.5,
        isTransfer: false,
        linkedTransactionId: null,
        transactionDate: "2026-01-15",
        currencyCode: "USD",
        account: { name: "Checking" },
      });

      const preview = await service.previewDelete("user-1", "tx-1");

      expect(preview.transferPair).toBeUndefined();
    });
  });

  describe("remove without reportRemoved", () => {
    it("takes no snapshot of the rows it may remove and returns no ids", async () => {
      transactionsRepository.findOne.mockResolvedValue({
        id: "tx-1",
        userId: "user-1",
        accountId: "account-1",
        amount: -50,
        status: TransactionStatus.UNRECONCILED,
        isSplit: false,
        isTransfer: false,
        linkedTransactionId: null,
        splits: [],
      });
      mockQueryRunner.manager.findOne.mockResolvedValueOnce(null);
      mockQueryRunner.manager.find.mockClear();

      await expect(service.remove("user-1", "tx-1")).resolves.toEqual([]);

      expect(mockQueryRunner.manager.find).not.toHaveBeenCalled();
    });

    it("removeAny returns nothing unless the caller asks for the ids", async () => {
      transactionsRepository.findOne.mockResolvedValue({
        id: "tx-from",
        userId: "user-1",
        isTransfer: true,
        linkedTransactionId: "tx-to",
      });
      jest
        .spyOn(service, "removeTransfer")
        .mockResolvedValue(["tx-from", "tx-to"]);

      await expect(service.removeAny("user-1", "tx-from")).resolves.toEqual([]);
    });
  });

  describe("the delivery rematch after a write (delivery-tracking spec section 1)", () => {
    const dto = {
      accountId: "account-1",
      transactionDate: "2026-01-15",
      amount: -50,
      currencyCode: "USD",
    } as any;
    const row = {
      id: "tx-1",
      userId: "user-1",
      accountId: "account-1",
      amount: -50,
      transactionDate: "2026-01-15",
      payeeId: "payee-1",
      payeeName: "Shop",
      referenceNumber: null,
      status: TransactionStatus.UNRECONCILED,
      isTransfer: false,
      isSplit: false,
      splits: [],
    };

    /** Whether a withScopedDb transaction was open each time a rematch was scheduled. */
    function watchTransactions(): boolean[] {
      const base = mockDataSource.transaction.getMockImplementation() as (
        ...args: unknown[]
      ) => Promise<unknown>;
      let open = 0;
      mockDataSource.transaction.mockImplementation(
        async (...args: unknown[]) => {
          open++;
          try {
            return await base(...args);
          } finally {
            open--;
          }
        },
      );
      const seen: boolean[] = [];
      deliveryRematch.schedule.mockImplementation(() => {
        seen.push(open > 0);
      });
      return seen;
    }

    /** The row before the edit, then the row after it, as findOne reads them. */
    function editRow(after: Record<string, unknown>) {
      transactionsRepository.findOne
        .mockReset()
        .mockResolvedValueOnce({ ...row })
        .mockResolvedValue({ ...row, ...after });
    }

    beforeEach(() => {
      transactionsRepository.findOne.mockResolvedValue({ ...row });
      lockedRow = { ...row };
    });

    it("schedules a rematch around the new row's date after a create commits, outside its transaction", async () => {
      const insideTransaction = watchTransactions();
      await service.create("user-1", dto);
      expect(deliveryRematch.schedule).toHaveBeenCalledWith("user-1", [
        "2026-01-15",
      ]);
      expect(insideTransaction).toEqual([false]);
      expect(
        accountsService.updateBalance.mock.invocationCallOrder[0],
      ).toBeLessThan(deliveryRematch.schedule.mock.invocationCallOrder[0]);
    });

    it("schedules for the owner a joint write names, and does no rematch work itself", async () => {
      await service.create("owner-1", dto);
      expect(deliveryRematch.schedule).toHaveBeenCalledWith("owner-1", [
        "2026-01-15",
      ]);
    });

    it.each([
      ["a transfer", { isTransfer: true }],
      ["a VOID row", { status: TransactionStatus.VOID }],
    ])("schedules nothing after creating %s", async (_label, values) => {
      transactionsRepository.findOne.mockResolvedValue({ ...row, ...values });
      await service.create("user-1", dto);
      expect(deliveryRematch.schedule).not.toHaveBeenCalled();
    });

    it("schedules nothing for a deferred write, which its caller dispatches", async () => {
      await service.create("user-1", dto, {
        deferDerivedRecompute: {
          accountIds: new Set(),
          securityIds: new Set(),
          settledScheduleIds: new Set(),
        },
      });
      expect(deliveryRematch.schedule).not.toHaveBeenCalled();
    });

    it("schedules with the old and the new date when an edit moves the row's date", async () => {
      editRow({ transactionDate: "2026-02-20" });
      const insideTransaction = watchTransactions();
      await service.update("user-1", "tx-1", {
        transactionDate: "2026-02-20",
      } as any);
      expect(deliveryRematch.schedule).toHaveBeenCalledWith("user-1", [
        "2026-01-15",
        "2026-02-20",
      ]);
      expect(insideTransaction).toEqual([false]);
    });

    it("schedules after an edit of the payee or the Ref #", async () => {
      editRow({ referenceNumber: "ORDER-1234" });
      await service.update("user-1", "tx-1", {
        referenceNumber: "ORDER-1234",
      } as any);
      expect(deliveryRematch.schedule).toHaveBeenCalledWith("user-1", [
        "2026-01-15",
      ]);
    });

    it("schedules nothing after an edit no match reads, or a form resending the row's own values", async () => {
      editRow({ description: "new memo", amount: -60 });
      await service.update("user-1", "tx-1", {
        description: "new memo",
        transactionDate: "2026-01-15",
        payeeId: "payee-1",
      } as any);
      expect(deliveryRematch.schedule).not.toHaveBeenCalled();
    });

    it("schedules nothing after an edit of a transfer or a VOID row", async () => {
      transactionsRepository.findOne
        .mockReset()
        .mockResolvedValueOnce({ ...row, status: TransactionStatus.VOID })
        .mockResolvedValue({
          ...row,
          status: TransactionStatus.VOID,
          referenceNumber: "ORDER-1234",
        });
      await service.update("user-1", "tx-1", {
        referenceNumber: "ORDER-1234",
      } as any);
      expect(deliveryRematch.schedule).not.toHaveBeenCalled();
    });

    it("schedules nothing after an edit of an investment row's cash leg", async () => {
      editRow({ referenceNumber: "ORDER-1234" });
      mockQueryRunner.manager.query.mockImplementation(async (sql: string) =>
        String(sql).includes(
          "FROM investment_transactions WHERE transaction_id",
        )
          ? [{ id: "inv-1" }]
          : [],
      );
      await service.update("user-1", "tx-1", {
        referenceNumber: "ORDER-1234",
      } as any);
      expect(deliveryRematch.schedule).not.toHaveBeenCalled();
    });

    it("schedules the old date when an edit voids a row, which can end an ambiguity", async () => {
      editRow({ status: TransactionStatus.VOID });
      await service.update("user-1", "tx-1", {
        status: TransactionStatus.VOID,
      } as any);
      expect(deliveryRematch.schedule).toHaveBeenCalledWith("user-1", [
        "2026-01-15",
      ]);
    });

    it("arms nothing inside a caller's open transaction, whose write has not committed", () => {
      (getActiveScopedManager as jest.Mock).mockReturnValueOnce({});
      service.rematchDeliveriesAfterCommit("user-1", ["2026-01-15"]);
      expect(deliveryRematch.schedule).not.toHaveBeenCalled();
    });
  });

  describe("createBulk", () => {
    const row = (amount: number) => ({
      dto: {
        accountId: "account-1",
        transactionDate: "2026-01-15",
        amount,
        currencyCode: "USD",
      } as any,
      createPayeeIfMissing: true,
    });

    it("creates every valid row and forwards the per-row payee flag", async () => {
      const createSpy = jest
        .spyOn(service, "create")
        .mockResolvedValueOnce({ id: "tx-1" } as never)
        .mockResolvedValueOnce({ id: "tx-2" } as never);

      const result = await service.createBulk("user-1", [row(-10), row(-20)]);

      expect(createSpy).toHaveBeenCalledTimes(2);
      expect(createSpy).toHaveBeenLastCalledWith(
        "user-1",
        expect.objectContaining({ amount: -20 }),
        { createPayeeIfMissing: true },
      );
      expect(result.created.map((t) => t.id)).toEqual(["tx-1", "tx-2"]);
      expect(result.skipped).toEqual([]);
    });

    it("collects a failing row into skipped without aborting the batch", async () => {
      jest
        .spyOn(service, "create")
        .mockResolvedValueOnce({ id: "tx-1" } as never)
        .mockRejectedValueOnce(new BadRequestException("Unknown account"));

      const result = await service.createBulk("user-1", [row(-10), row(-20)]);

      expect(result.created.map((t) => t.id)).toEqual(["tx-1"]);
      expect(result.skipped).toEqual([{ index: 1, reason: "Unknown account" }]);
    });
  });

  describe("report-scoped bulk actions", () => {
    const income = {
      mode: "filter" as const,
      reportCategoryScope: { reportSide: IncomeExpenseSide.Income },
    };
    const postings = [{ transactionId: "split", splitId: "income-line" }];
    const line = (splitId: string, splitAmount: string) => ({
      id: "split",
      account: "Checking",
      date: "2026-11-02",
      payee: null,
      amount: "-3.00000000",
      currency: "EUR",
      status: "UNRECONCILED",
      splitId,
      splitAmount,
      memo: null,
      label: null,
      kind: null,
    });
    // One split parent of -3: +5 in the income report, -8 hidden from it.
    const partialRows = [
      line("income-line", "5.00000000"),
      line("hidden-line", "-8.00000000"),
    ];

    function bulk() {
      const bulkService = service["bulkUpdateService"];
      return {
        update: jest
          .spyOn(bulkService, "bulkUpdate")
          .mockResolvedValue({ updated: 1, skipped: 0, skippedReasons: [] }),
        remove: jest
          .spyOn(bulkService, "bulkDelete")
          .mockResolvedValue({ deleted: 1 }),
      };
    }
    function registerQuery() {
      const query = {
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        select: jest.fn().mockReturnThis(),
        addSelect: jest.fn().mockReturnThis(),
        distinct: jest.fn().mockReturnThis(),
        getRawMany: jest.fn().mockResolvedValue(postings),
      };
      const build = jest
        .spyOn(
          service as unknown as {
            unpagedRegisterQuery: (...args: unknown[]) => Promise<unknown>;
          },
          "unpagedRegisterQuery",
        )
        .mockResolvedValue(query);
      return { query, build };
    }
    async function confirmed(
      action: "update" | "delete",
      dto: BulkUpdateDto,
      rows: unknown[] = partialRows,
    ) {
      const writes = bulk();
      registerQuery();
      if (action === "update") await service.bulkUpdate("user-1", dto);
      else await service.bulkDelete("user-1", dto);
      const write = action === "update" ? writes.update : writes.remove;
      const reader = write.mock.calls[0][2] as (
        m: EntityManager,
      ) => Promise<unknown>;
      const m = { query: jest.fn().mockResolvedValue(rows) };
      return { read: () => reader(m as unknown as EntityManager), m };
    }
    async function digestFor(action: "update" | "delete", dto: BulkUpdateDto) {
      const m = { query: jest.fn().mockResolvedValue(partialRows) };
      return (
        await readReportBulkPreview(
          m as unknown as EntityManager,
          "user-1",
          postings,
          action,
          dto,
        )
      ).digest;
    }

    it.each(["update", "delete"] as const)(
      "keeps an ordinary register %s on its own path and refuses a stray preview digest",
      async (action) => {
        const writes = bulk();
        const dto = { mode: "ids" as const, transactionIds: ["tx-1"] };
        const write = action === "update" ? writes.update : writes.remove;
        const call = (body: BulkUpdateDto) =>
          action === "update"
            ? service.bulkUpdate("user-1", body)
            : service.bulkDelete("user-1", body);
        await call(dto);
        expect(write).toHaveBeenCalledWith("user-1", dto);
        await expect(
          call({ ...dto, previewDigest: "a".repeat(64) }),
        ).rejects.toBeInstanceOf(ConflictException);
        expect(write).toHaveBeenCalledTimes(1);
      },
    );

    it("refuses an unconfirmed delete that reaches a hidden line", async () => {
      const { read } = await confirmed("delete", income);
      await expect(read()).rejects.toBeInstanceOf(ConflictException);
    });

    it("refuses a parent status change confirmed for another status", async () => {
      const shown = { ...income, status: TransactionStatus.CLEARED };
      const { read } = await confirmed("update", {
        ...shown,
        status: TransactionStatus.VOID,
        previewDigest: await digestFor("update", shown),
      });
      await expect(read()).rejects.toBeInstanceOf(ConflictException);
    });

    it.each([
      ["delete", income],
      ["update", { ...income, status: TransactionStatus.CLEARED }],
    ] as const)(
      "accepts a %s whose confirmation matches the rows under the lock",
      async (action, dto) => {
        const { read } = await confirmed(action, {
          ...dto,
          previewDigest: await digestFor(action, dto),
        });
        await expect(read()).resolves.toEqual(postings);
      },
    );

    it("refuses a confirmation once a hidden line changed", async () => {
      const previewDigest = await digestFor("delete", income);
      const { read } = await confirmed("delete", { ...income, previewDigest }, [
        partialRows[0],
        line("hidden-line", "-9.00000000"),
      ]);
      await expect(read()).rejects.toBeInstanceOf(ConflictException);
    });

    it("lets a category-only edit through without a review of hidden lines", async () => {
      const { read, m } = await confirmed("update", {
        ...income,
        categoryId: "cat-1",
      });
      await expect(read()).resolves.toEqual(postings);
      expect(m.query).not.toHaveBeenCalled();
    });

    it("allows a parent edit without a digest when nothing is hidden", async () => {
      const { read } = await confirmed(
        "update",
        { ...income, status: TransactionStatus.CLEARED },
        [{ ...line("income-line", "5.00000000"), amount: "5.00000000" }],
      );
      await expect(read()).resolves.toEqual(postings);
    });

    it("reads the clicked side through the register query in both selection modes", async () => {
      const { query, build } = registerQuery();
      jest.spyOn(service["dataSource"], "transaction").mockImplementation(((
        ...args: unknown[]
      ) =>
        (args[args.length - 1] as (m: unknown) => unknown)({
          query: jest.fn().mockResolvedValue(partialRows),
        })) as never);
      const filters = { accountIds: ["acct-1"], search: "cafe" };
      await service.previewReportBulk("user-1", "delete", {
        ...income,
        filters,
        excludedIds: ["tx-9"],
      });
      expect(build).toHaveBeenLastCalledWith(
        expect.anything(),
        "user-1",
        expect.objectContaining({
          ...filters,
          reportSide: IncomeExpenseSide.Income,
          includeInvestmentBrokerage: false,
        }),
      );
      expect(query.andWhere).toHaveBeenLastCalledWith(
        "NOT (transaction.id = ANY(:excludedIds))",
        { excludedIds: ["tx-9"] },
      );
      await service.previewReportBulk("user-1", "delete", {
        ...income,
        mode: "ids",
        transactionIds: ["split"],
      });
      expect(query.andWhere).toHaveBeenLastCalledWith(
        "transaction.id = ANY(:selectedIds)",
        { selectedIds: ["split"] },
      );
      query.getRawMany.mockClear();
      await expect(
        service.previewReportBulk("user-1", "delete", {
          ...income,
          mode: "ids",
          transactionIds: [],
        }),
      ).resolves.toMatchObject({ count: 0, partial: [] });
      expect(query.getRawMany).not.toHaveBeenCalled();
    });

    // The confirmed count of a select-all is the count the write acts on.
    it("counts a report-scoped selection by the distinct transactions its write reads", async () => {
      const { query } = registerQuery();
      query.getRawMany.mockResolvedValue([
        { transactionId: "split", splitId: "line-1" },
        { transactionId: "split", splitId: "line-2" },
        { transactionId: "plain", splitId: null },
      ]);
      jest.spyOn(service["dataSource"], "transaction").mockImplementation(((
        ...args: unknown[]
      ) =>
        (args[args.length - 1] as (m: unknown) => unknown)({
          query: jest.fn(),
        })) as never);

      await expect(service.countBulkSelection("user-1", income)).resolves.toBe(
        2,
      );
    });

    it("counts an ordinary selection through the bulk write's own selection", async () => {
      const count = jest
        .spyOn(service["bulkUpdateService"], "countSelection")
        .mockResolvedValue(4);
      const dto = {
        mode: "filter" as const,
        filters: { accountIds: ["acct-1"] },
      };

      await expect(service.countBulkSelection("user-1", dto)).resolves.toBe(4);
      expect(count).toHaveBeenCalledWith("user-1", dto);
    });

    it("reads an unfinished tag-key contains as no condition, as the register list does", async () => {
      const { build } = registerQuery();
      jest.spyOn(service["dataSource"], "transaction").mockImplementation(((
        ...args: unknown[]
      ) =>
        (args[args.length - 1] as (m: unknown) => unknown)({
          query: jest.fn().mockResolvedValue(partialRows),
        })) as never);
      const scoped = (tagKeyOp: "contains" | "notContains", term: string) =>
        service.previewReportBulk("user-1", "delete", {
          ...income,
          reportCategoryScope: {
            ...income.reportCategoryScope,
            tagKey: "country",
            tagKeyOp,
            tagKeyValue: term,
          },
        });
      const lastTagKeyFilter = () =>
        (
          build.mock.calls[build.mock.calls.length - 1]?.[2] as {
            tagKeyFilter?: unknown;
          }
        ).tagKeyFilter;

      // The bulk edit reaches the rows the register shows: an empty term is
      // no tag-key condition on both, never LIKE '%%' (every row carrying
      // the key, or none of them negated).
      await scoped("notContains", "   ");
      expect(lastTagKeyFilter()).toBeUndefined();
      await scoped("contains", "");
      expect(lastTagKeyFilter()).toBeUndefined();
      await scoped("notContains", "usa");
      expect(lastTagKeyFilter()).toEqual({
        key: "country",
        op: "notContains",
        value: "usa",
      });
    });

    it("refuses a preview without the report scope", async () => {
      jest
        .spyOn(service["dataSource"], "transaction")
        .mockImplementation(((...args: unknown[]) =>
          (args[args.length - 1] as (m: unknown) => unknown)({})) as never);
      await expect(
        service.previewReportBulk("user-1", "delete", { mode: "filter" }),
      ).rejects.toBeInstanceOf(ConflictException);
    });
  });
});
