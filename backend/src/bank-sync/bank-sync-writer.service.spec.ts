import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from "@nestjs/common";
import { Test, TestingModule } from "@nestjs/testing";
import { I18nService } from "nestjs-i18n";
import { DataSource } from "typeorm";
import { AccountsService } from "../accounts/accounts.service";
import * as deliveryCarryOver from "../deliveries/delivery-carry-over";
import {
  Account,
  AccountSubType,
  AccountType,
} from "../accounts/entities/account.entity";
import { Payee } from "../payees/entities/payee.entity";
import { PayeesService } from "../payees/payees.service";
import { TagsService } from "../tags/tags.service";
import { TransactionsService } from "../transactions/transactions.service";
import { requestContextStorage } from "../common/request-context";
import { createScopedDbMocks } from "../test-helpers/scoped-db-testing";
import type { RuleNetChanges } from "../transaction-rules/rule-effects";
import {
  TransactionRulesApplierService,
  type AppliedRuleRow,
} from "../transaction-rules/transaction-rules-applier.service";
import {
  Transaction,
  TransactionStatus,
} from "../transactions/entities/transaction.entity";
import { UserPreference } from "../users/entities/user-preference.entity";
import * as bankRowPairs from "./bank-row-pairs";
import { NO_BANK_OPERATION } from "./bank-operation";
import { RULES_BATCH_SIZE } from "./bank-sync.constants";
import { resolveProfile } from "./bank-sync-profiles";
import {
  BankSyncPlanChangedException,
  BankSyncWriteInput,
  BankSyncWriterService,
} from "./bank-sync-writer.service";
import { HAND_PICK_CHANGED, transactionVersion } from "./bank-sync-hand-picks";
import { BankSyncSelectionRefusedException } from "./bank-sync-selection";
import {
  ACCOUNT_ID,
  bankAccountRow,
  BANK_ACCOUNT_ID,
  USER_ID,
} from "./bank-sync-testing";
import type {
  BankImportPlan,
  PlannedBankRow,
} from "./bank-transaction-planner";
import { BankSyncAccount } from "./entities/bank-sync-account.entity";
import { planFingerprint } from "./bank-sync-plan-fingerprint";

jest.mock("../common/db/scoped-db", () =>
  jest.requireActual("../test-helpers/scoped-db-testing").scopedDbMockModule(),
);

const PKO_BP = resolveProfile("enable_banking", "PL", "PKO Bank Polski");

const emptyRefused = () => ({
  missing_identity: 0,
  missing_date: 0,
  future_date: 0,
  invalid_amount: 0,
  unknown_direction: 0,
  currency_mismatch: 0,
});

function row(over: Partial<PlannedBankRow> = {}): PlannedBankRow {
  return {
    externalKey: "ref:1",
    legacyKeys: null,
    transactionDate: "2026-09-10",
    amount: -12.34,
    payeeText: "Biedronka",
    description: "Groceries",
    referenceNumber: "REF-1",
    direction: "debit",
    operation: { ...NO_BANK_OPERATION },
    ...over,
  };
}

function plan(
  planned: PlannedBankRow[],
  over: Partial<BankImportPlan> = {},
): BankImportPlan {
  return {
    planned,
    refused: emptyRefused(),
    pending: 0,
    beforeCutoff: 0,
    ...over,
  };
}

describe("BankSyncWriterService", () => {
  const linkRepo = { findOne: jest.fn() };
  const accountRepo = { findOne: jest.fn() };
  const preferenceRepo = { findOne: jest.fn() };
  const payeeRepo = { find: jest.fn() };
  const { manager, dataSource } = createScopedDbMocks([
    [BankSyncAccount, linkRepo],
    [Account, accountRepo],
    [UserPreference, preferenceRepo],
    [Payee, payeeRepo],
  ]);
  const accountsService: jest.Mocked<
    Pick<AccountsService, "recalculateCurrentBalance">
  > = { recalculateCurrentBalance: jest.fn() };
  const rulesApplier: jest.Mocked<
    Pick<TransactionRulesApplierService, "loadRulesFor" | "applyToNew">
  > = { loadRulesFor: jest.fn(), applyToNew: jest.fn() };
  const payees: jest.Mocked<
    Pick<PayeesService, "findByName" | "findPayeeByAlias">
  > = { findByName: jest.fn(), findPayeeByAlias: jest.fn() };
  const tagsService: jest.Mocked<Pick<TagsService, "addTransactionTags">> = {
    addTransactionTags: jest.fn(),
  };
  const transactionsService: jest.Mocked<
    Pick<
      TransactionsService,
      "remove" | "dispatchDeferredRecompute" | "rematchDeliveriesAfterCommit"
    >
  > = {
    remove: jest.fn(),
    dispatchDeferredRecompute: jest.fn(),
    rematchDeliveriesAfterCommit: jest.fn(),
  };
  /** Answers the catalogue key with `<language>:<English>`, so a translated label is seen. */
  const i18n = {
    translate: jest.fn(
      (
        _key: string,
        options?: { lang?: string; defaultValue?: string },
      ): string => `${options?.lang}:${options?.defaultValue}`,
    ),
  };

  let service: BankSyncWriterService;
  let nextTransaction = 0;

  const account = (over: Partial<Account> = {}): Account =>
    ({
      id: ACCOUNT_ID,
      userId: USER_ID,
      currencyCode: "PLN",
      isClosed: false,
      accountSubType: null,
      ...over,
    }) as Account;

  const input = (
    planned: PlannedBankRow[],
    over: Partial<BankSyncWriteInput> = {},
  ): BankSyncWriteInput => ({
    userId: USER_ID,
    bankAccountId: BANK_ACCOUNT_ID,
    accountId: ACCOUNT_ID,
    // The cut-off `bankAccountRow()` holds.
    plannedSyncFromDate: "2026-08-01",
    plannedCurrencyCode: "PLN",
    plan: plan(planned),
    window: { dateFrom: "2026-08-01", dateTo: "2026-09-30" },
    historyBatch: false,
    fetchedAt: null,
    balance: null,
    tagOperationType: true,
    profile: PKO_BP,
    ...over,
  });

  const statements = (needle: string) =>
    manager.query.mock.calls.filter((call) => String(call[0]).includes(needle));

  /** Ledger inserts win unless the key is in `taken`; other statements answer nothing. */
  function ledger(taken: string[] = []) {
    manager.query.mockImplementation(
      async (sql: string, params?: unknown[]) => {
        const text = String(sql);
        if (text.includes("INSERT INTO bank_sync_imported_transactions")) {
          return taken.includes(params![2] as string)
            ? []
            : [{ id: `ledger-${String(params![2])}` }];
        }
        if (text.includes("INSERT INTO payees")) {
          return [
            {
              id: "payee-new",
              name: String(params![1]),
              default_category_id: null,
            },
          ];
        }
        return [];
      },
    );
  }

  beforeEach(async () => {
    jest.clearAllMocks();
    nextTransaction = 0;
    linkRepo.findOne.mockResolvedValue(bankAccountRow());
    accountRepo.findOne.mockResolvedValue(account());
    rulesApplier.loadRulesFor.mockResolvedValue([]);
    rulesApplier.applyToNew.mockResolvedValue([]);
    accountsService.recalculateCurrentBalance.mockResolvedValue(account());
    payees.findByName.mockResolvedValue(null);
    payees.findPayeeByAlias.mockResolvedValue(null);
    preferenceRepo.findOne.mockResolvedValue({ language: "pl" });
    payeeRepo.find.mockResolvedValue([]);
    tagsService.addTransactionTags.mockResolvedValue(undefined);
    manager.create.mockImplementation((_entity: unknown, props: object) => ({
      ...props,
    }));
    manager.save.mockImplementation(async (entity: object) => ({
      ...entity,
      id: `tx-${++nextTransaction}`,
    }));
    ledger();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        BankSyncWriterService,
        { provide: DataSource, useValue: dataSource },
        { provide: AccountsService, useValue: accountsService },
        { provide: TransactionRulesApplierService, useValue: rulesApplier },
        { provide: PayeesService, useValue: payees },
        { provide: TagsService, useValue: tagsService },
        { provide: I18nService, useValue: i18n },
        { provide: TransactionsService, useValue: transactionsService },
      ],
    }).compile();
    service = module.get(BankSyncWriterService);
  });

  describe("the write", () => {
    it("claims the ledger row before it creates the transaction, then points the ledger at it", async () => {
      const order: string[] = [];
      manager.query.mockImplementation(
        async (sql: string, params?: unknown[]) => {
          const text = String(sql);
          if (text.includes("INSERT INTO bank_sync_imported_transactions")) {
            order.push("ledger");
            return [{ id: "ledger-1" }];
          }
          if (text.includes("INSERT INTO payees")) {
            return [
              { id: "p", name: String(params![1]), default_category_id: null },
            ];
          }
          if (text.includes("SET transaction_id")) order.push("link");
          return [];
        },
      );
      manager.save.mockImplementation(async (entity: object) => {
        order.push("transaction");
        return { ...entity, id: "tx-1" };
      });

      const outcome = await service.write(input([row()]));

      expect(order).toEqual(["ledger", "transaction", "link"]);
      expect(outcome).toEqual({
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
        writtenDates: ["2026-09-10"],
      });
      const ledgerInsert = statements(
        "INSERT INTO bank_sync_imported_transactions",
      )[0];
      expect(String(ledgerInsert[0])).toContain(
        "ON CONFLICT (account_id, external_key) DO NOTHING",
      );
      expect(String(ledgerInsert[0])).toContain("RETURNING id");
      expect(ledgerInsert[1]).toEqual([
        USER_ID,
        ACCOUNT_ID,
        "ref:1",
        "2026-09-10",
        "imported",
      ]);
      expect(statements("SET transaction_id")[0][1]).toEqual([
        "tx-1",
        "ledger-1",
      ]);
    });

    it("writes the row cleared, in the account's currency, with the bank's text", async () => {
      await service.write(input([row()]));

      expect(manager.create).toHaveBeenCalledWith(
        Transaction,
        expect.objectContaining({
          userId: USER_ID,
          accountId: ACCOUNT_ID,
          transactionDate: "2026-09-10",
          amount: -12.34,
          currencyCode: "PLN",
          payeeName: "Biedronka",
          description: "Groceries",
          referenceNumber: "REF-1",
          status: TransactionStatus.CLEARED,
          isSplit: false,
          isTransfer: false,
        }),
      );
    });

    it("stamps rows of one date a millisecond apart, in the order planned", async () => {
      await service.write(
        input([
          row({ externalKey: "ref:1" }),
          row({ externalKey: "ref:2" }),
          row({ externalKey: "ref:3", transactionDate: "2026-09-11" }),
        ]),
      );
      const stamps = manager.create.mock.calls.map((call) =>
        (call[1] as { createdAt: Date }).createdAt.getTime(),
      );
      expect(stamps[1] - stamps[0]).toBe(1);
      expect(stamps[2]).toBe(stamps[0]);
    });

    it("skips a row the ledger already holds, writing nothing else for it", async () => {
      ledger(["ref:1"]);

      const outcome = await service.write(
        input([row({ externalKey: "ref:1" }), row({ externalKey: "ref:2" })]),
      );

      expect(outcome).toEqual({
        imported: 1,
        skipped: 1,
        excluded: 0,
        merged: 0,
        kept: 0,
        replaced: 0,
        heldDuplicates: 0,
        newlyHeldDuplicates: 0,
        touchedSecurityIds: [],
        affectedAccountIds: [],
        settledScheduleIds: [],
        writtenDates: ["2026-09-10"],
      });
      expect(manager.create).toHaveBeenCalledTimes(1);
      expect(payees.findByName).toHaveBeenCalledTimes(1);
      expect(statements("SET transaction_id")).toHaveLength(1);
    });

    it("skips a row the held map contains without claiming it, and claims a row it does not", async () => {
      const heldKey = "ref:R|2026-09-10|-12.3400:0";
      manager.query.mockImplementation(
        async (sql: string, params?: unknown[]) => {
          const text = String(sql);
          if (text.includes("SELECT external_key")) {
            // The ledger holds the row under the key an earlier planner gave it.
            return [
              {
                external_key: "ref:R",
                booking_date: "2026-09-10",
                excluded: false,
              },
            ];
          }
          if (text.includes("INSERT INTO bank_sync_imported_transactions")) {
            return [{ id: `ledger-${String(params![2])}` }];
          }
          if (text.includes("INSERT INTO payees")) {
            return [
              { id: "p", name: String(params![1]), default_category_id: null },
            ];
          }
          return [];
        },
      );

      const outcome = await service.write(
        input([
          row({
            externalKey: heldKey,
            legacyKeys: { bare: "ref:R", contested: "ref:R#abc" },
          }),
          row({ externalKey: "ref:2" }),
        ]),
      );

      expect(outcome).toMatchObject({ imported: 1, skipped: 1 });
      const claims = statements("INSERT INTO bank_sync_imported_transactions");
      expect(claims).toHaveLength(1);
      expect((claims[0][1] as unknown[])[2]).toBe("ref:2");
      expect(manager.create).toHaveBeenCalledTimes(1);
    });

    it("imports nothing, applies no rules and moves no balance when every row is a duplicate", async () => {
      ledger(["ref:1"]);
      const outcome = await service.write(input([row()]));
      expect(outcome).toEqual({
        imported: 0,
        skipped: 1,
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
      expect(manager.create).not.toHaveBeenCalled();
      expect(rulesApplier.applyToNew).not.toHaveBeenCalled();
      expect(accountsService.recalculateCurrentBalance).not.toHaveBeenCalled();
      // The outcome is still recorded: a sync that found nothing new succeeded.
      expect(statements("last_sync_status = 'succeeded'")).toHaveLength(1);
    });

    it("locks the link, then the account, before the first insert", async () => {
      const order: string[] = [];
      linkRepo.findOne.mockImplementation(async (options: unknown) => {
        order.push(
          (options as { lock?: { mode: string } }).lock?.mode ?? "no-lock",
        );
        return bankAccountRow();
      });
      manager.query.mockImplementation(async (sql: string) => {
        const text = String(sql);
        if (text.includes("FROM accounts WHERE id = ANY"))
          order.push("account-lock");
        if (text.includes("INSERT INTO bank_sync_imported_transactions")) {
          order.push("ledger");
          return [{ id: "l" }];
        }
        if (text.includes("INSERT INTO payees")) {
          return [{ id: "p", name: "n", default_category_id: null }];
        }
        return [];
      });

      await service.write(input([row()]));

      expect(order).toEqual(["pessimistic_write", "account-lock", "ledger"]);
    });

    it("applies the import rules to the created ids with the bank's raw payee text, after the rows and before the balance", async () => {
      const order: string[] = [];
      const rules = [{ id: "rule-1" }] as never;
      rulesApplier.loadRulesFor.mockResolvedValue(rules);
      rulesApplier.applyToNew.mockImplementation(async () => {
        order.push("rules");
        return [];
      });
      accountsService.recalculateCurrentBalance.mockImplementation(async () => {
        order.push("balance");
        return account();
      });
      manager.save.mockImplementation(async (entity: object) => {
        order.push("row");
        return { ...entity, id: `tx-${++nextTransaction}` };
      });

      await service.write(
        input([
          row({ externalKey: "ref:1", payeeText: "BIEDRONKA 123" }),
          row({ externalKey: "ref:2", payeeText: null }),
        ]),
      );

      expect(order).toEqual(["row", "row", "rules", "balance"]);
      expect(rulesApplier.loadRulesFor).toHaveBeenCalledTimes(1);
      expect(rulesApplier.loadRulesFor).toHaveBeenCalledWith(
        manager,
        USER_ID,
        "import",
      );
      const [, userId, ids, trigger, options] =
        rulesApplier.applyToNew.mock.calls[0];
      expect(userId).toBe(USER_ID);
      expect(ids).toEqual(["tx-1", "tx-2"]);
      expect(trigger).toBe("import");
      expect(options?.rules).toBe(rules);
      expect(options?.payeeTextById?.get("tx-1")).toBe("BIEDRONKA 123");
      expect(options?.payeeTextById?.get("tx-2")).toBeNull();
    });

    it("reports the schedules a settlement rule claimed on, once each across the batches, for the after-commit reprice", async () => {
      const rules = [{ id: "rule-1" }] as never;
      rulesApplier.loadRulesFor.mockResolvedValue(rules);
      rulesApplier.applyToNew.mockImplementation(async (_m, _u, ids) =>
        ids.map((id) => ({
          transactionId: id,
          effects: {
            changes: { addTagIds: [], removeTagIds: [] },
            trace: [],
            aiReviewRequests: [],
          },
          affectedAccountIds: [],
          settledScheduleIds: ["st-loan"],
        })),
      );

      const outcome = await service.write(
        input([
          row({ externalKey: "ref:1", payeeText: "ING HYPOTHEKEN" }),
          row({ externalKey: "ref:2", payeeText: "ING HYPOTHEKEN" }),
        ]),
      );

      expect(outcome.settledScheduleIds).toEqual(["st-loan"]);
    });

    it("hands the rules the created rows oldest first, keeping the bank's order within a date (INV-RULE-005)", async () => {
      rulesApplier.loadRulesFor.mockResolvedValue([{ id: "rule-1" }] as never);

      await service.write(
        input([
          row({ externalKey: "ref:1", transactionDate: "2026-09-11" }),
          row({ externalKey: "ref:2", transactionDate: "2026-09-10" }),
          row({ externalKey: "ref:3", transactionDate: "2026-09-10" }),
        ]),
      );

      // Rows are still written in the bank's order (tx-1 is ref:1); the
      // rules see the two older rows first, in the bank's order.
      expect(rulesApplier.applyToNew.mock.calls[0][2]).toEqual([
        "tx-2",
        "tx-3",
        "tx-1",
      ]);
    });

    it("reports the accounts a structural rule moved money into, once each across the batches, for the after-commit recompute", async () => {
      rulesApplier.loadRulesFor.mockResolvedValue([{ id: "rule-1" }] as never);
      rulesApplier.applyToNew.mockImplementation(async (_m, _u, ids) =>
        ids.map((id) => ({
          transactionId: id,
          effects: {
            changes: { addTagIds: [], removeTagIds: [] },
            trace: [],
            aiReviewRequests: [],
          },
          affectedAccountIds: ["loan-1"],
          settledScheduleIds: [],
        })),
      );

      const outcome = await service.write(
        input([
          row({ externalKey: "ref:1", payeeText: "ING HYPOTHEKEN" }),
          row({ externalKey: "ref:2", payeeText: "ING HYPOTHEKEN" }),
        ]),
      );

      expect(outcome.affectedAccountIds).toEqual(["loan-1"]);
    });

    it("hands the rules applier at most one batch of ids at a time", async () => {
      const many = Array.from({ length: RULES_BATCH_SIZE + 1 }, (_, i) =>
        row({ externalKey: `ref:${i}`, payeeText: null }),
      );
      await service.write(input(many));
      expect(rulesApplier.applyToNew).toHaveBeenCalledTimes(2);
      expect(rulesApplier.applyToNew.mock.calls[0][2]).toHaveLength(
        RULES_BATCH_SIZE,
      );
      expect(rulesApplier.applyToNew.mock.calls[1][2]).toHaveLength(1);
    });

    it("recomputes the balance from the ledger once, in the same transaction", async () => {
      await service.write(
        input([row({ externalKey: "ref:1" }), row({ externalKey: "ref:2" })]),
      );
      expect(accountsService.recalculateCurrentBalance).toHaveBeenCalledTimes(
        1,
      );
      expect(accountsService.recalculateCurrentBalance).toHaveBeenCalledWith(
        USER_ID,
        ACCOUNT_ID,
      );
      expect(dataSource.transaction).toHaveBeenCalledTimes(1);
    });

    it("records the outcome counts, refusals included, on the locked bank account", async () => {
      ledger(["ref:2"]);
      await service.write(
        input([row({ externalKey: "ref:1" }), row({ externalKey: "ref:2" })], {
          plan: plan(
            [row({ externalKey: "ref:1" }), row({ externalKey: "ref:2" })],
            {
              refused: {
                ...emptyRefused(),
                currency_mismatch: 2,
                invalid_amount: 1,
              },
            },
          ),
        }),
      );
      const outcome = statements("last_sync_status = 'succeeded'")[0];
      expect(String(outcome[0])).toContain("last_sync_error = NULL");
      expect(outcome[1]).toEqual([
        BANK_ACCOUNT_ID,
        USER_ID,
        1,
        1,
        3,
        true,
        null,
        true,
        0,
        0,
        null,
      ]);
    });

    it("writes the bank's balance only when one was fetched", async () => {
      await service.write(input([]));
      expect(statements("SET bank_balance")).toHaveLength(0);

      manager.query.mockClear();
      await service.write(
        input([], {
          balance: {
            amount: 1234.5,
            currencyCode: "PLN",
            referenceDate: "2026-09-29",
          },
        }),
      );
      expect(statements("SET bank_balance")[0][1]).toEqual([
        BANK_ACCOUNT_ID,
        USER_ID,
        1234.5,
        "PLN",
        "2026-09-29",
      ]);
    });

    describe("a balance from a stored download (a confirmed review)", () => {
      const DOWNLOADED = "2026-09-29T20:00:00.000Z";
      const BEFORE = "2026-09-29T09:00:00.000Z";
      const AFTER = "2026-09-30T05:00:00.000Z";
      const NOON = "2026-09-29T12:00:00.000Z";

      it.each([
        // label, bank's time of it, of the stored one, last success, written
        ["the bank dates earlier", BEFORE, NOON, BEFORE, false],
        ["the bank dates later", NOON, BEFORE, AFTER, true],
        ["of the same time, and no sync since", NOON, NOON, BEFORE, true],
        ["of the same time, and a sync since", NOON, NOON, AFTER, false],
        ["of no known time, and a sync since", null, NOON, AFTER, false],
        ["beside one of no known time", NOON, null, BEFORE, true],
        ["before any sync succeeded", NOON, NOON, null, true],
      ])(
        "%s is stored only when it is no older",
        async (_label, reportedAt, storedAt, lastSuccessAt, written) => {
          linkRepo.findOne.mockResolvedValue(
            bankAccountRow({
              bankBalance: 1197.5,
              bankBalanceAt: storedAt === null ? null : new Date(storedAt),
              lastSuccessAt:
                lastSuccessAt === null ? null : new Date(lastSuccessAt),
            }),
          );
          const balance = {
            amount: 1200.5,
            currencyCode: "PLN",
            referenceDate: "2026-09-29",
            reportedAt,
          };
          await service.write(input([], { balance, fetchedAt: DOWNLOADED }));
          expect(statements("SET bank_balance")).toHaveLength(written ? 2 : 0);

          // Data read just now always is.
          manager.query.mockClear();
          await service.write(input([], { balance, fetchedAt: null }));
          expect(statements("SET bank_balance")).toHaveLength(2);
        },
      );

      it("is stored when the account has none", async () => {
        linkRepo.findOne.mockResolvedValue(
          bankAccountRow({ lastSuccessAt: new Date(AFTER) }),
        );
        await service.write(
          input([], {
            balance: {
              amount: 1200.5,
              currencyCode: "PLN",
              referenceDate: "2026-09-29",
            },
            fetchedAt: DOWNLOADED,
          }),
        );
        expect(statements("SET bank_balance")).toHaveLength(1);
      });
    });

    it("never writes current_balance itself", async () => {
      await service.write(input([row()]));
      expect(
        manager.query.mock.calls.some((call) =>
          /current_balance\s*=/.test(String(call[0])),
        ),
      ).toBe(false);
    });
  });

  describe("after the write committed", () => {
    it("schedules the delivery rematch around the written dates, even with no security touched", async () => {
      await service.dispatchAfterCommit("user-1", {
        touchedSecurityIds: [],
        writtenDates: ["2026-05-01", "2026-05-03"],
      });
      expect(
        transactionsService.rematchDeliveriesAfterCommit,
      ).toHaveBeenCalledWith("user-1", ["2026-05-01", "2026-05-03"]);
      expect(
        transactionsService.dispatchDeferredRecompute,
      ).not.toHaveBeenCalled();
    });

    it("schedules no rematch when the sync wrote no transaction", async () => {
      await service.dispatchAfterCommit("user-1", {
        touchedSecurityIds: [],
        writtenDates: [],
      });
      expect(
        transactionsService.rematchDeliveriesAfterCommit,
      ).not.toHaveBeenCalled();
    });
  });

  describe("refusals, before any write (INV-BANKSYNC-001, INV-BANKSYNC-003)", () => {
    const wroteNothing = () => {
      expect(
        statements("INSERT INTO bank_sync_imported_transactions"),
      ).toHaveLength(0);
      expect(manager.create).not.toHaveBeenCalled();
      expect(manager.save).not.toHaveBeenCalled();
      expect(accountsService.recalculateCurrentBalance).not.toHaveBeenCalled();
      expect(statements("last_sync_status = 'succeeded'")).toHaveLength(0);
    };

    it("is 404 when the bank account is gone", async () => {
      linkRepo.findOne.mockResolvedValue(null);
      await expect(service.write(input([row()]))).rejects.toBeInstanceOf(
        NotFoundException,
      );
      wroteNothing();
    });

    it("refuses when the bank account was re-linked during the fetch", async () => {
      linkRepo.findOne.mockResolvedValue(
        bankAccountRow({ accountId: "a0a0a0a0-0000-4000-8000-000000000009" }),
      );
      await expect(service.write(input([row()]))).rejects.toBeInstanceOf(
        ConflictException,
      );
      wroteNothing();
    });

    it("refuses when the cut-off date changed during the fetch, writing nothing", async () => {
      linkRepo.findOne.mockResolvedValue(
        bankAccountRow({ syncFromDate: "2026-09-01" }),
      );
      await expect(service.write(input([row()]))).rejects.toMatchObject({
        status: 409,
      });
      wroteNothing();
    });

    it("refuses when the cut-off date was set during the fetch (none was planned)", async () => {
      await expect(
        service.write(input([row()], { plannedSyncFromDate: null })),
      ).rejects.toBeInstanceOf(ConflictException);
      wroteNothing();
    });

    it("writes when the locked cut-off date is the one the plan was made against", async () => {
      await expect(
        service.write(input([row()], { plannedSyncFromDate: "2026-08-01" })),
      ).resolves.toMatchObject({ imported: 1 });
    });

    it("refuses when it was unlinked during the fetch", async () => {
      linkRepo.findOne.mockResolvedValue(bankAccountRow({ accountId: null }));
      await expect(service.write(input([row()]))).rejects.toBeInstanceOf(
        ConflictException,
      );
      wroteNothing();
    });

    it("refuses when the Monize account is gone", async () => {
      accountRepo.findOne.mockResolvedValue(null);
      await expect(service.write(input([row()]))).rejects.toBeInstanceOf(
        ConflictException,
      );
      wroteNothing();
    });

    it("refuses a closed account", async () => {
      accountRepo.findOne.mockResolvedValue(account({ isClosed: true }));
      await expect(service.write(input([row()]))).rejects.toBeInstanceOf(
        BadRequestException,
      );
      wroteNothing();
    });

    it("refuses an investment brokerage account", async () => {
      accountRepo.findOne.mockResolvedValue(
        account({ accountSubType: AccountSubType.INVESTMENT_BROKERAGE }),
      );
      await expect(service.write(input([row()]))).rejects.toBeInstanceOf(
        BadRequestException,
      );
      wroteNothing();
    });

    it("refuses a CRYPTO wallet", async () => {
      accountRepo.findOne.mockResolvedValue(
        account({ accountType: AccountType.CRYPTO }),
      );
      await expect(service.write(input([row()]))).rejects.toThrow(
        /cryptocurrency wallet cannot receive bank transactions/,
      );
      wroteNothing();
    });

    it("accepts an investment cash account", async () => {
      accountRepo.findOne.mockResolvedValue(
        account({ accountSubType: AccountSubType.INVESTMENT_CASH }),
      );
      await expect(service.write(input([row()]))).resolves.toMatchObject({
        imported: 1,
      });
    });

    it("refuses the whole batch when the account's currency changed since the plan", async () => {
      accountRepo.findOne.mockResolvedValue(account({ currencyCode: "EUR" }));
      await expect(service.write(input([row()]))).rejects.toBeInstanceOf(
        ConflictException,
      );
      wroteNothing();
    });

    it("compares currencies case-insensitively", async () => {
      accountRepo.findOne.mockResolvedValue(account({ currencyCode: "pln" }));
      await expect(
        service.write(input([row()], { plannedCurrencyCode: " PLN " })),
      ).resolves.toMatchObject({ imported: 1 });
    });
  });

  describe("a confirmed preview: the fingerprint (spec section 7a)", () => {
    const rows = () => [
      row({ externalKey: "ref:1", amount: -12.34 }),
      row({ externalKey: "ref:2", amount: 50 }),
      row({ externalKey: "ref:3", amount: -0.5 }),
    ];

    /** The ledger SELECT answers with `held`; inserts win. */
    function ledgerHolding(held: string[]) {
      manager.query.mockImplementation(
        async (sql: string, params?: unknown[]) => {
          const text = String(sql);
          if (text.includes("SELECT external_key")) {
            return held.map((external_key) => ({ external_key }));
          }
          if (text.includes("INSERT INTO bank_sync_imported_transactions")) {
            return held.includes(String(params![2]))
              ? []
              : [{ id: `ledger-${String(params![2])}` }];
          }
          if (text.includes("INSERT INTO payees")) {
            return [
              { id: "p", name: String(params![1]), default_category_id: null },
            ];
          }
          return [];
        },
      );
    }

    it("writes when the new rows are the ones the preview showed", async () => {
      ledgerHolding(["ref:2"]);
      const shown = planFingerprint([rows()[0], rows()[2]]);
      await expect(
        service.write(input(rows(), { expectedFingerprint: shown })),
      ).resolves.toMatchObject({ imported: 2, skipped: 1 });
    });

    it("recomputes the fingerprint after the link and the account are locked, and before the first insert", async () => {
      const order: string[] = [];
      linkRepo.findOne.mockImplementation(async () => {
        order.push("lock-link");
        return bankAccountRow();
      });
      manager.query.mockImplementation(
        async (sql: string, params?: unknown[]) => {
          const text = String(sql);
          if (text.includes("SELECT external_key")) {
            order.push("fingerprint");
            return [];
          }
          if (text.includes("INSERT INTO bank_sync_imported_transactions")) {
            order.push("insert");
            return [{ id: `l-${String(params![2])}` }];
          }
          if (text.includes("INSERT INTO payees")) {
            return [
              { id: "p", name: String(params![1]), default_category_id: null },
            ];
          }
          return [];
        },
      );
      await service.write(
        input(rows(), { expectedFingerprint: planFingerprint(rows()) }),
      );
      expect(order.slice(0, 3)).toEqual(["lock-link", "fingerprint", "insert"]);
    });

    it("refuses with 409 and writes nothing when the bank's rows changed since the preview", async () => {
      ledgerHolding([]);
      const shown = planFingerprint(rows());
      const changed = [rows()[0], rows()[1]];
      const error = await service
        .write(input(changed, { expectedFingerprint: shown }))
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(BankSyncPlanChangedException);
      expect(error).toBeInstanceOf(ConflictException);
      expect((error as ConflictException).message).toMatch(/preview/i);
      expect(
        statements("INSERT INTO bank_sync_imported_transactions"),
      ).toHaveLength(0);
      expect(manager.save).not.toHaveBeenCalled();
      expect(accountsService.recalculateCurrentBalance).not.toHaveBeenCalled();
      expect(statements("last_sync_status = 'succeeded'")).toHaveLength(0);
    });

    it("refuses when an amount changed, with the same keys", async () => {
      ledgerHolding([]);
      const shown = planFingerprint(rows());
      const changed = [
        row({ externalKey: "ref:1", amount: -12.35 }),
        rows()[1],
        rows()[2],
      ];
      await expect(
        service.write(input(changed, { expectedFingerprint: shown })),
      ).rejects.toBeInstanceOf(BankSyncPlanChangedException);
    });

    it("refuses when a concurrent sync imported rows between the preview and this write", async () => {
      // The preview saw three new rows; the ledger now holds ref:1.
      const shown = planFingerprint(rows());
      ledgerHolding(["ref:1"]);
      await expect(
        service.write(input(rows(), { expectedFingerprint: shown })),
      ).rejects.toBeInstanceOf(BankSyncPlanChangedException);
      expect(manager.save).not.toHaveBeenCalled();
    });

    it("accepts a preview of nothing new for an all-duplicate plan", async () => {
      ledgerHolding(["ref:1", "ref:2", "ref:3"]);
      await expect(
        service.write(
          input(rows(), { expectedFingerprint: planFingerprint([]) }),
        ),
      ).resolves.toMatchObject({ imported: 0 });
    });

    it("reads the ledger once for the held rows when no fingerprint was sent (the daily sync), and compares nothing", async () => {
      await expect(service.write(input(rows()))).resolves.toMatchObject({
        imported: 3,
        skipped: 0,
      });
      expect(statements("SELECT external_key")).toHaveLength(1);
    });

    it("is checked after the link and currency refusals, which come first", async () => {
      linkRepo.findOne.mockResolvedValue(bankAccountRow({ accountId: null }));
      await expect(
        service.write(input(rows(), { expectedFingerprint: "0".repeat(64) })),
      ).rejects.not.toBeInstanceOf(BankSyncPlanChangedException);
    });
  });

  describe("a payee the import rules chose brings its default category", () => {
    const applied = (
      transactionId: string,
      changes: Partial<RuleNetChanges>,
    ): AppliedRuleRow => ({
      transactionId,
      effects: {
        changes: { addTagIds: [], removeTagIds: [], ...changes },
        trace: [],
        aiReviewRequests: [],
      },
      affectedAccountIds: [],
      settledScheduleIds: [],
    });
    const starbucks = (defaultCategoryId: string | null) =>
      ({
        id: "payee-starbucks",
        name: "Starbucks",
        defaultCategoryId,
        defaultCategory:
          defaultCategoryId === null
            ? null
            : { id: defaultCategoryId, name: "Coffee" },
      }) as Payee;
    const categoryUpdates = () =>
      manager.update.mock.calls.filter((call) => call[0] === Transaction);

    beforeEach(() => {
      rulesApplier.loadRulesFor.mockResolvedValue([{ id: "rule-1" }] as never);
    });

    it("gives a row whose payee a rule changed the new payee's default category, after the rules and before the balance", async () => {
      const order: string[] = [];
      rulesApplier.applyToNew.mockImplementation(async () => {
        order.push("rules");
        return [applied("tx-1", { payeeId: "payee-starbucks" })];
      });
      payeeRepo.find.mockResolvedValue([starbucks("cat-coffee")]);
      manager.update.mockImplementation(async () => {
        order.push("category");
        return { affected: 1 };
      });
      accountsService.recalculateCurrentBalance.mockImplementation(async () => {
        order.push("balance");
        return account();
      });

      await service.write(
        input([row({ payeeText: "CARD 1234 STARBUCKS #55" })]),
      );

      expect(order).toEqual(["rules", "category", "balance"]);
      expect(payeeRepo.find).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ userId: USER_ID }),
        }),
      );
      expect(categoryUpdates()).toEqual([
        [
          Transaction,
          {
            id: "tx-1",
            userId: USER_ID,
            isSplit: false,
            isTransfer: false,
          },
          { categoryId: "cat-coffee" },
        ],
      ]);
    });

    it("replaces the bank payee's default category, which only that payee gave the row", async () => {
      payees.findByName.mockResolvedValue({
        id: "payee-raw",
        name: "CARD 1234 STARBUCKS #55",
        defaultCategoryId: "cat-other",
      } as Payee);
      rulesApplier.applyToNew.mockResolvedValue([
        applied("tx-1", { payeeId: "payee-starbucks" }),
      ]);
      payeeRepo.find.mockResolvedValue([starbucks("cat-coffee")]);

      await service.write(
        input([row({ payeeText: "CARD 1234 STARBUCKS #55" })]),
      );

      expect(categoryUpdates()[0][2]).toEqual({ categoryId: "cat-coffee" });
    });

    it("leaves a category a rule set, even beside a payee change", async () => {
      rulesApplier.applyToNew.mockResolvedValue([
        applied("tx-1", { payeeId: "payee-starbucks", categoryId: "cat-x" }),
      ]);
      payeeRepo.find.mockResolvedValue([starbucks("cat-coffee")]);

      await service.write(input([row()]));

      expect(categoryUpdates()).toEqual([]);
      expect(payeeRepo.find).not.toHaveBeenCalled();
    });

    it("keeps the category a rule confirmed, though it left no change in the net effects", async () => {
      // Rule: set payee Starbucks, set category Coffee; the bank payee's
      // default was already Coffee, so set_category was a no-op.
      rulesApplier.applyToNew.mockResolvedValue([
        {
          ...applied("tx-1", { payeeId: "payee-starbucks" }),
          effects: {
            changes: {
              addTagIds: [],
              removeTagIds: [],
              payeeId: "payee-starbucks",
            },
            trace: [
              {
                ruleId: "rule-1",
                matched: true,
                applied: [{ type: "set_payee" }],
                skipped: [{ type: "set_category", reason: "no_change" }],
                changes: {
                  payeeId: { before: "payee-raw", after: "payee-starbucks" },
                },
                stopped: false,
              },
            ],
            aiReviewRequests: [],
          },
        },
      ]);
      payeeRepo.find.mockResolvedValue([starbucks("cat-dining")]);

      await service.write(input([row()]));

      expect(categoryUpdates()).toEqual([]);
      expect(payeeRepo.find).not.toHaveBeenCalled();
    });

    it("leaves the row as the rules left it when the new payee has no default category", async () => {
      rulesApplier.applyToNew.mockResolvedValue([
        applied("tx-1", { payeeId: "payee-starbucks" }),
      ]);
      payeeRepo.find.mockResolvedValue([starbucks(null)]);

      await service.write(input([row()]));

      expect(categoryUpdates()).toEqual([]);
    });

    it("gives no category to a row the rules split or made a transfer, or whose payee they cleared", async () => {
      rulesApplier.applyToNew.mockResolvedValue([
        applied("tx-1", {
          payeeId: "payee-starbucks",
          structure: {} as RuleNetChanges["structure"],
        }),
        applied("tx-2", { payeeId: null }),
        applied("tx-3", {}),
      ]);
      payeeRepo.find.mockResolvedValue([starbucks("cat-coffee")]);

      await service.write(
        input([
          row({ externalKey: "ref:1" }),
          row({ externalKey: "ref:2" }),
          row({ externalKey: "ref:3" }),
        ]),
      );

      expect(categoryUpdates()).toEqual([]);
      expect(payeeRepo.find).not.toHaveBeenCalled();
    });

    it("reads each chosen payee once for the whole batch", async () => {
      rulesApplier.applyToNew.mockResolvedValue([
        applied("tx-1", { payeeId: "payee-starbucks" }),
        applied("tx-2", { payeeId: "payee-starbucks" }),
      ]);
      payeeRepo.find.mockResolvedValue([starbucks("cat-coffee")]);

      await service.write(
        input([row({ externalKey: "ref:1" }), row({ externalKey: "ref:2" })]),
      );

      expect(payeeRepo.find).toHaveBeenCalledTimes(1);
      expect(categoryUpdates().map((call) => call[1].id)).toEqual([
        "tx-1",
        "tx-2",
      ]);
    });
  });

  describe("the payee, resolved the way the file import does", () => {
    it("links an exact-name match and inherits its default category", async () => {
      payees.findByName.mockResolvedValue({
        id: "payee-1",
        name: "Biedronka",
        defaultCategoryId: "cat-1",
      } as Payee);
      await service.write(input([row()]));
      expect(payees.findByName).toHaveBeenCalledWith(USER_ID, "Biedronka");
      expect(payees.findPayeeByAlias).not.toHaveBeenCalled();
      expect(manager.create).toHaveBeenCalledWith(
        Transaction,
        expect.objectContaining({
          payeeId: "payee-1",
          payeeName: "Biedronka",
          categoryId: "cat-1",
        }),
      );
    });

    it("uses the canonical name of an alias match", async () => {
      payees.findPayeeByAlias.mockResolvedValue({
        id: "payee-2",
        name: "Biedronka S.A.",
        defaultCategoryId: null,
      } as Payee);
      await service.write(input([row({ payeeText: "BIEDRONKA 4711" })]));
      expect(manager.create).toHaveBeenCalledWith(
        Transaction,
        expect.objectContaining({
          payeeId: "payee-2",
          payeeName: "Biedronka S.A.",
          categoryId: null,
        }),
      );
    });

    it("creates a payee with one conflict-safe insert when nothing matches", async () => {
      await service.write(input([row()]));
      const insert = statements("INSERT INTO payees")[0];
      expect(String(insert[0])).toContain("ON CONFLICT (user_id, name)");
      expect(insert[1]).toEqual([USER_ID, "Biedronka"]);
      expect(manager.create).toHaveBeenCalledWith(
        Transaction,
        expect.objectContaining({
          payeeId: "payee-new",
          payeeName: "Biedronka",
        }),
      );
    });

    it("looks each counterparty up once per sync", async () => {
      await service.write(
        input([
          row({ externalKey: "ref:1" }),
          row({ externalKey: "ref:2" }),
          row({ externalKey: "ref:3" }),
        ]),
      );
      expect(payees.findByName).toHaveBeenCalledTimes(1);
      expect(statements("INSERT INTO payees")).toHaveLength(1);
    });

    it("writes no payee for a row with no counterparty", async () => {
      await service.write(input([row({ payeeText: null })]));
      expect(payees.findByName).not.toHaveBeenCalled();
      expect(manager.create).toHaveBeenCalledWith(
        Transaction,
        expect.objectContaining({
          payeeId: null,
          payeeName: null,
          categoryId: null,
        }),
      );
    });
  });

  describe("the bank's operation type as a tag (spec section 7b)", () => {
    const card = row({
      operation: { ...NO_BANK_OPERATION, remittanceCode: "CARD-PAYMENT" },
    });

    /**
     * The tag statements answer from `existing` (lower-cased name to id); an
     * `INSERT INTO tags` creates `tag-<n>`, or loses the race when `loseRace` is set.
     */
    function withTags(
      existing: Record<string, string> = {},
      loseRace = false,
      taken: string[] = [],
    ) {
      const known = { ...existing };
      let created = 0;
      manager.query.mockImplementation(
        async (sql: string, params?: unknown[]) => {
          const text = String(sql);
          if (text.includes("INSERT INTO bank_sync_imported_transactions")) {
            return taken.includes(String(params![2]))
              ? []
              : [{ id: `ledger-${String(params![2])}` }];
          }
          if (text.includes("INSERT INTO payees")) {
            return [
              { id: "p", name: String(params![1]), default_category_id: null },
            ];
          }
          if (text.includes("FROM tags")) {
            const id = known[String(params![1]).toLowerCase()];
            return id === undefined ? [] : [{ id }];
          }
          if (text.includes("INSERT INTO tags")) {
            if (loseRace) {
              known[String(params![1]).toLowerCase()] = "tag-winner";
              return [];
            }
            const id = `tag-${++created}`;
            known[String(params![1]).toLowerCase()] = id;
            return [{ id }];
          }
          return [];
        },
      );
    }

    it("names the tag by the profile it is given: another bank's CARD-PAYMENT is its own raw tag", async () => {
      withTags();
      await service.write(
        input([card], {
          profile: resolveProfile("enable_banking", "PL", "Some Other Bank"),
        }),
      );

      const insert = statements("INSERT INTO tags")[0];
      expect(insert[1]).toEqual([USER_ID, "CARD-PAYMENT"]);
      expect(i18n.translate).not.toHaveBeenCalledWith(
        "common.bankSync.operationTypes.cardPayment",
        expect.anything(),
      );
    });

    it("creates the missing tag in the user's language and attaches it, in the writer's own transaction", async () => {
      withTags();
      await service.write(input([card]));

      expect(preferenceRepo.findOne).toHaveBeenCalledWith({
        where: { userId: USER_ID },
      });
      expect(i18n.translate).toHaveBeenCalledWith(
        "common.bankSync.operationTypes.cardPayment",
        expect.objectContaining({ lang: "pl", defaultValue: "Card payment" }),
      );
      const insert = statements("INSERT INTO tags")[0];
      expect(String(insert[0])).toContain("ON CONFLICT DO NOTHING");
      expect(insert[1]).toEqual([USER_ID, "pl:Card payment"]);
      expect(tagsService.addTransactionTags).toHaveBeenCalledWith(
        manager,
        USER_ID,
        ["tx-1"],
        ["tag-1"],
      );
      expect(dataSource.transaction).toHaveBeenCalledTimes(1);
    });

    it("attaches the tag before the import rules run, so a rule can use it", async () => {
      const order: string[] = [];
      withTags();
      rulesApplier.loadRulesFor.mockResolvedValue([{ id: "rule-1" }] as never);
      tagsService.addTransactionTags.mockImplementation(async () => {
        order.push("tag");
      });
      rulesApplier.applyToNew.mockImplementation(async () => {
        order.push("rules");
        return [];
      });
      await service.write(input([card]));
      expect(order).toEqual(["tag", "rules"]);
    });

    it("reuses a tag the user already has, whatever its case, and creates nothing", async () => {
      withTags({ "pl:card payment": "tag-9" });
      await service.write(input([card]));
      expect(statements("INSERT INTO tags")).toHaveLength(0);
      expect(tagsService.addTransactionTags).toHaveBeenCalledWith(
        manager,
        USER_ID,
        ["tx-1"],
        ["tag-9"],
      );
    });

    it("looks a tag up once per name and tags every row of it in one call", async () => {
      withTags();
      await service.write(
        input([
          { ...card, externalKey: "ref:1" },
          { ...card, externalKey: "ref:2" },
          { ...card, externalKey: "ref:3" },
        ]),
      );
      expect(statements("FROM tags")).toHaveLength(1);
      expect(statements("INSERT INTO tags")).toHaveLength(1);
      expect(tagsService.addTransactionTags).toHaveBeenCalledTimes(1);
      expect(tagsService.addTransactionTags.mock.calls[0][2]).toEqual([
        "tx-1",
        "tx-2",
        "tx-3",
      ]);
    });

    it("gives each operation its own tag", async () => {
      withTags();
      await service.write(
        input([
          { ...card, externalKey: "ref:1" },
          row({
            externalKey: "ref:2",
            operation: { ...NO_BANK_OPERATION, remittanceCode: "TRANSFER-IN" },
          }),
        ]),
      );
      expect(tagsService.addTransactionTags).toHaveBeenCalledTimes(2);
      expect(
        statements("INSERT INTO tags").map((call) => (call[1] as string[])[1]),
      ).toEqual(["pl:Card payment", "pl:Incoming transfer"]);
    });

    it("names an unknown code after itself and does not translate it", async () => {
      withTags();
      await service.write(
        input([
          row({
            operation: { ...NO_BANK_OPERATION, remittanceCode: "DIRECT-DEBIT" },
          }),
        ]),
      );
      expect(statements("INSERT INTO tags")[0][1]).toEqual([
        USER_ID,
        "DIRECT-DEBIT",
      ]);
    });

    it("reads a bare TRANSFER by the planned row's direction", async () => {
      withTags();
      const transfer = (externalKey: string, direction: "credit" | "debit") =>
        row({
          externalKey,
          direction,
          operation: { ...NO_BANK_OPERATION, remittanceCode: "TRANSFER" },
        });
      await service.write(
        input([transfer("ref:1", "credit"), transfer("ref:2", "debit")]),
      );
      expect(
        statements("INSERT INTO tags").map((call) => (call[1] as string[])[1]),
      ).toEqual(["pl:Incoming transfer", "pl:Outgoing transfer"]);
    });

    it("converges when another transaction creates the tag first: the insert returns nothing and the winner is read", async () => {
      withTags({}, true);
      await service.write(input([card]));
      expect(tagsService.addTransactionTags).toHaveBeenCalledWith(
        manager,
        USER_ID,
        ["tx-1"],
        ["tag-winner"],
      );
    });

    it("tags nothing, and reads no tag, when the connection does not tag", async () => {
      withTags();
      await service.write(input([card], { tagOperationType: false }));
      expect(statements("FROM tags")).toHaveLength(0);
      expect(tagsService.addTransactionTags).not.toHaveBeenCalled();
      expect(preferenceRepo.findOne).not.toHaveBeenCalled();
    });

    it("leaves a row whose bank named no operation untagged", async () => {
      withTags();
      await service.write(input([row()]));
      expect(statements("FROM tags")).toHaveLength(0);
      expect(tagsService.addTransactionTags).not.toHaveBeenCalled();
    });

    it("tags only the rows it created, never a duplicate", async () => {
      withTags({}, false, ["ref:1"]);
      await service.write(
        input([
          { ...card, externalKey: "ref:1" },
          { ...card, externalKey: "ref:2" },
        ]),
      );
      expect(tagsService.addTransactionTags).toHaveBeenCalledTimes(1);
      expect(tagsService.addTransactionTags.mock.calls[0][2]).toEqual(["tx-1"]);
    });

    it("tags nothing when every row is a duplicate", async () => {
      withTags({}, false, ["ref:1"]);
      await service.write(input([{ ...card, externalKey: "ref:1" }]));
      expect(statements("FROM tags")).toHaveLength(0);
      expect(preferenceRepo.findOne).not.toHaveBeenCalled();
      expect(tagsService.addTransactionTags).not.toHaveBeenCalled();
    });

    it("does not change the transaction it writes: the code stays in the description", async () => {
      withTags();
      await service.write(
        input([
          row({
            description: "Groceries CARD-PAYMENT",
            operation: { ...NO_BANK_OPERATION, remittanceCode: "CARD-PAYMENT" },
          }),
        ]),
      );
      expect(manager.create).toHaveBeenCalledWith(
        Transaction,
        expect.objectContaining({ description: "Groceries CARD-PAYMENT" }),
      );
    });
  });

  describe("a selection from the preview (spec section 7b)", () => {
    const rows = () => [
      row({ externalKey: "ref:1", amount: -12.34 }),
      row({ externalKey: "ref:2", amount: 50 }),
      row({ externalKey: "ref:3", amount: -0.5 }),
    ];

    /** The ledger SELECT answers with `held`; inserts win unless the key is held. */
    function ledgerHolding(held: string[] = []) {
      manager.query.mockImplementation(
        async (sql: string, params?: unknown[]) => {
          const text = String(sql);
          if (text.includes("SELECT external_key")) {
            return held.map((external_key) => ({ external_key }));
          }
          if (text.includes("INSERT INTO bank_sync_imported_transactions")) {
            return held.includes(String(params![2]))
              ? []
              : [{ id: `ledger-${String(params![2])}` }];
          }
          if (text.includes("INSERT INTO payees")) {
            return [
              { id: "p", name: String(params![1]), default_category_id: null },
            ];
          }
          return [];
        },
      );
    }

    const insertedKeys = () =>
      statements("INSERT INTO bank_sync_imported_transactions").map(
        (call) => (call[1] as string[])[2],
      );
    const outcomeParams = () =>
      statements("last_sync_status = 'succeeded'")[0][1] as unknown[];

    it("imports exactly the keys it was given, in the plan's order", async () => {
      ledgerHolding();
      const outcome = await service.write(
        input(rows(), {
          expectedFingerprint: planFingerprint(rows()),
          selection: {
            importKeys: ["ref:3", "ref:1"],
            excludeKeys: [],
            mergeKeys: [],
            keepKeys: [],
            replaceKeys: [],
          },
        }),
      );
      expect(outcome).toEqual({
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
        writtenDates: ["2026-09-10"],
      });
      expect(insertedKeys()).toEqual(["ref:1", "ref:3"]);
      expect(manager.create).toHaveBeenCalledTimes(2);
      expect(
        manager.create.mock.calls.map(
          (call) => (call[1] as { amount: number }).amount,
        ),
      ).toEqual([-12.34, -0.5]);
    });

    it("writes the excluded keys to the ledger as exceptions: no transaction, excluded_at set, conflict-safe", async () => {
      ledgerHolding();
      const outcome = await service.write(
        input(rows(), {
          expectedFingerprint: planFingerprint(rows()),
          selection: {
            importKeys: ["ref:1"],
            excludeKeys: ["ref:2", "ref:3"],
            mergeKeys: [],
            keepKeys: [],
            replaceKeys: [],
          },
        }),
      );
      expect(outcome).toEqual({
        imported: 1,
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
        writtenDates: ["2026-09-10"],
      });
      const exceptions = statements(
        "INSERT INTO bank_sync_imported_transactions",
      ).filter((call) => String(call[0]).includes("excluded_at"));
      expect(exceptions.map((call) => (call[1] as string[])[2])).toEqual([
        "ref:2",
        "ref:3",
      ]);
      expect(String(exceptions[0][0])).toContain("now()");
      expect(String(exceptions[0][0])).toContain(
        "ON CONFLICT (account_id, external_key) DO NOTHING",
      );
      expect(exceptions[0][1]).toEqual([
        USER_ID,
        ACCOUNT_ID,
        "ref:2",
        "2026-09-10",
      ]);
      // Only the imported row has a transaction and a link to it.
      expect(manager.create).toHaveBeenCalledTimes(1);
      expect(statements("SET transaction_id")).toHaveLength(1);
      expect(dataSource.transaction).toHaveBeenCalledTimes(1);
    });

    it("moves the window of the next sync forward when every new row was imported or excepted", async () => {
      ledgerHolding();
      await service.write(
        input(rows(), {
          expectedFingerprint: planFingerprint(rows()),
          selection: {
            importKeys: ["ref:1"],
            excludeKeys: ["ref:2", "ref:3"],
            mergeKeys: [],
            keepKeys: [],
            replaceKeys: [],
          },
        }),
      );
      expect(outcomeParams()[5]).toBe(true);
      expect(
        String(statements("last_sync_status = 'succeeded'")[0][0]),
      ).toContain("last_success_at = CASE WHEN $6::boolean");
    });

    it("starts the next window from when the data was downloaded, for a review confirmed from a stored download", async () => {
      ledgerHolding();
      const fetchedAt = "2026-09-08T05:17:00.000Z";
      await service.write(input(rows(), { fetchedAt }));
      expect(outcomeParams()[10]).toBe(fetchedAt);
      // Never back: a daily sync can have read the bank since.
      expect(
        String(statements("last_sync_status = 'succeeded'")[0][0]),
      ).toContain("GREATEST(last_success_at,");
    });

    it("moves it as well when a new row was skipped for now: the row waits by its key, not by staying in the window", async () => {
      ledgerHolding();
      const outcome = await service.write(
        input(rows(), {
          expectedFingerprint: planFingerprint(rows()),
          selection: {
            importKeys: ["ref:1"],
            excludeKeys: [],
            mergeKeys: [],
            keepKeys: [],
            replaceKeys: [],
          },
        }),
      );
      expect(outcome.imported).toBe(1);
      expect(insertedKeys()).toEqual(["ref:1"]);
      expect(outcomeParams()[5]).toBe(true);
    });

    it("imports nothing for an empty importKeys, and does not mistake it for no selection", async () => {
      ledgerHolding();
      const outcome = await service.write(
        input(rows(), {
          expectedFingerprint: planFingerprint(rows()),
          selection: {
            importKeys: [],
            excludeKeys: [],
            mergeKeys: [],
            keepKeys: [],
            replaceKeys: [],
          },
        }),
      );
      expect(outcome).toEqual({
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
      expect(manager.create).not.toHaveBeenCalled();
      expect(insertedKeys()).toEqual([]);
      expect(accountsService.recalculateCurrentBalance).not.toHaveBeenCalled();
      expect(outcomeParams()[5]).toBe(true);
    });

    it("moves the window when nothing was new and nothing was chosen", async () => {
      ledgerHolding(["ref:1", "ref:2", "ref:3"]);
      await service.write(
        input(rows(), {
          expectedFingerprint: planFingerprint([]),
          selection: {
            importKeys: [],
            excludeKeys: [],
            mergeKeys: [],
            keepKeys: [],
            replaceKeys: [],
          },
        }),
      );
      expect(outcomeParams()[5]).toBe(true);
    });

    it("works without a fingerprint, still refusing a key outside the plan", async () => {
      ledgerHolding();
      await expect(
        service.write(
          input(rows(), {
            selection: {
              importKeys: ["ref:1"],
              excludeKeys: [],
              mergeKeys: [],
              keepKeys: [],
              replaceKeys: [],
            },
          }),
        ),
      ).resolves.toMatchObject({ imported: 1 });
      expect(statements("SELECT external_key")).toHaveLength(1);
    });

    describe("refusals, before the first insert", () => {
      const wroteNothing = () => {
        expect(
          statements("INSERT INTO bank_sync_imported_transactions"),
        ).toHaveLength(0);
        expect(manager.save).not.toHaveBeenCalled();
        expect(
          accountsService.recalculateCurrentBalance,
        ).not.toHaveBeenCalled();
        expect(statements("last_sync_status = 'succeeded'")).toHaveLength(0);
      };

      it("refuses a key that is not in the plan at all, with 400", async () => {
        ledgerHolding();
        const error = await service
          .write(
            input(rows(), {
              expectedFingerprint: planFingerprint(rows()),
              selection: {
                importKeys: ["ref:1", "ref:404"],
                excludeKeys: [],
                mergeKeys: [],
                keepKeys: [],
                replaceKeys: [],
              },
            }),
          )
          .catch((e: unknown) => e);
        expect(error).toBeInstanceOf(BankSyncSelectionRefusedException);
        expect(error).toBeInstanceOf(BadRequestException);
        wroteNothing();
      });

      it("refuses an excluded key that is not in the plan", async () => {
        ledgerHolding();
        await expect(
          service.write(
            input(rows(), {
              expectedFingerprint: planFingerprint(rows()),
              selection: {
                importKeys: [],
                excludeKeys: ["ref:404"],
                mergeKeys: [],
                keepKeys: [],
                replaceKeys: [],
              },
            }),
          ),
        ).rejects.toBeInstanceOf(BankSyncSelectionRefusedException);
        wroteNothing();
      });

      it("refuses a key the ledger already holds: it is not a new row", async () => {
        ledgerHolding(["ref:2"]);
        await expect(
          service.write(
            input(rows(), {
              expectedFingerprint: planFingerprint([rows()[0], rows()[2]]),
              selection: {
                importKeys: ["ref:2"],
                excludeKeys: [],
                mergeKeys: [],
                keepKeys: [],
                replaceKeys: [],
              },
            }),
          ),
        ).rejects.toBeInstanceOf(BankSyncSelectionRefusedException);
        wroteNothing();
      });

      it("refuses a key in both lists, with 400", async () => {
        ledgerHolding();
        const error = await service
          .write(
            input(rows(), {
              expectedFingerprint: planFingerprint(rows()),
              selection: {
                importKeys: ["ref:1"],
                excludeKeys: ["ref:1"],
                mergeKeys: [],
                keepKeys: [],
                replaceKeys: [],
              },
            }),
          )
          .catch((e: unknown) => e);
        expect(error).toBeInstanceOf(BadRequestException);
        wroteNothing();
      });

      it("still enforces the fingerprint of the whole plan, and says so before it looks at the keys", async () => {
        ledgerHolding();
        const shown = planFingerprint(rows());
        const changed = [rows()[0], rows()[1]];
        await expect(
          service.write(
            input(changed, {
              expectedFingerprint: shown,
              // ref:3 is gone from the plan too: the 409 comes first.
              selection: {
                importKeys: ["ref:3"],
                excludeKeys: [],
                mergeKeys: [],
                keepKeys: [],
                replaceKeys: [],
              },
            }),
          ),
        ).rejects.toBeInstanceOf(BankSyncPlanChangedException);
        wroteNothing();
      });

      it("refuses a selection after the link and currency refusals, which come first", async () => {
        linkRepo.findOne.mockResolvedValue(bankAccountRow({ accountId: null }));
        await expect(
          service.write(
            input(rows(), {
              selection: {
                importKeys: ["ref:404"],
                excludeKeys: [],
                mergeKeys: [],
                keepKeys: [],
                replaceKeys: [],
              },
            }),
          ),
        ).rejects.not.toBeInstanceOf(BankSyncSelectionRefusedException);
      });
    });
  });

  describe("rows waiting for a decision (INV-BANKSYNC-005)", () => {
    const rows = () => [
      row({ externalKey: "ref:1", amount: -12.34 }),
      row({ externalKey: "ref:2", amount: 50 }),
    ];
    const selecting = (
      planned: PlannedBankRow[],
      lists: Partial<NonNullable<BankSyncWriteInput["selection"]>>,
    ) =>
      input(planned, {
        expectedFingerprint: planFingerprint(planned),
        selection: {
          importKeys: [],
          excludeKeys: [],
          mergeKeys: [],
          keepKeys: [],
          replaceKeys: [],
          ...lists,
        },
      });

    /** What `loadWaitingRows` answers; the ledger holds nothing. */
    function undecidedBefore(
      before: {
        external_key: string;
        listed: boolean;
        booking_date: string;
        created_at?: Date;
      }[],
    ) {
      ledger();
      const answer = manager.query.getMockImplementation()!;
      manager.query.mockImplementation(
        async (sql: string, params?: unknown[]) =>
          String(sql).includes("SELECT w.external_key")
            ? before.map((stored) => ({
                id: `row-${stored.external_key}`,
                created_at: new Date("2026-09-11T05:00:00.000Z"),
                ...stored,
              }))
            : answer(sql, params),
      );
    }
    const alreadyWaiting = (...keys: string[]) =>
      undecidedBefore(
        keys.map((external_key) => ({
          external_key,
          listed: true,
          booking_date: "2026-09-10",
        })),
      );

    /** The keys stored as waiting, with the date of each. */
    const added = () =>
      statements("INSERT INTO bank_sync_waiting_rows").map((call) => {
        const params = call[1] as unknown[][];
        return [params[3], params[4]];
      });
    /** The proposals closed, by the waiting row they were about. */
    const closed = () =>
      statements("UPDATE ai_review_requests").map((call) => call[1]);
    const unlisted = () =>
      statements("SET unlisted_at = CURRENT_TIMESTAMP").map((call) => call[1]);
    const settled = () =>
      statements("DELETE FROM bank_sync_waiting_rows").map((call) => call[1]);
    const imported = () =>
      statements("INSERT INTO bank_sync_imported_transactions").map(
        (call) => (call[1] as unknown[])[2],
      );
    /** Whether the next window may start from this read, and the count on the account. */
    const outcome = () => {
      const params = statements(
        "last_sync_status = 'succeeded'",
      )[0][1] as unknown[];
      return { moved: params[5], waiting: params[9] };
    };

    it("stores a skipped row by its key, and the window moves on", async () => {
      alreadyWaiting();
      await service.write(selecting(rows(), { importKeys: ["ref:1"] }));
      expect(added()).toEqual([[["ref:2"], ["2026-09-10"]]]);
      expect(outcome()).toEqual({ moved: true, waiting: 1 });
    });

    it("without a selection imports the clear row and leaves the waiting one", async () => {
      alreadyWaiting("ref:2");
      await service.write(input(rows()));
      expect(imported()).toEqual(["ref:1"]);
      // Stored again with what the bank says now; it keeps its id.
      expect(added()).toEqual([[["ref:2"], ["2026-09-10"]]]);
      expect(settled()).toEqual([]);
      expect(closed()).toEqual([]);
      expect(outcome()).toEqual({ moved: true, waiting: 1 });
    });

    it("does not take a fingerprint without a selection for a decision", async () => {
      alreadyWaiting("ref:2");
      await service.write(
        input(rows(), { expectedFingerprint: planFingerprint(rows()) }),
      );
      expect(imported()).toEqual(["ref:1"]);
      expect(outcome()).toEqual({ moved: true, waiting: 1 });
    });

    it.each([["importKeys"], ["excludeKeys"]] as const)(
      "stops the wait of a row named in %s",
      async (list) => {
        alreadyWaiting("ref:1", "ref:2");
        await service.write(selecting(rows(), { [list]: ["ref:1", "ref:2"] }));
        expect(settled()).toEqual([[USER_ID, ["row-ref:1", "row-ref:2"]]]);
        expect(closed()).toEqual(settled());
        expect(outcome()).toEqual({ moved: true, waiting: 0 });
      },
    );

    it("counts a row a confirmed preview did not list as waiting no more, but keeps it", async () => {
      alreadyWaiting("ref:gone");
      await service.write(
        selecting(rows(), { importKeys: ["ref:1", "ref:2"] }),
      );
      expect(unlisted()).toEqual([
        [BANK_ACCOUNT_ID, USER_ID, ["row-ref:gone"]],
      ]);
      expect(closed()).toEqual([[USER_ID, ["row-ref:gone"]]]);
      expect(settled()).toEqual([]);
      expect(outcome()).toEqual({ moved: true, waiting: 0 });
    });

    it("stores what the bank said about a row it leaves undecided", async () => {
      alreadyWaiting();
      await service.write(
        selecting(
          [
            row({
              externalKey: "ref:1",
              amount: -12.34,
              payeeText: "Shop",
              description: "Card",
              referenceNumber: "R1",
            }),
          ],
          {},
        ),
      );
      const [[, params]] = statements("INSERT INTO bank_sync_waiting_rows");
      expect(params).toEqual([
        USER_ID,
        BANK_ACCOUNT_ID,
        "PLN",
        ["ref:1"],
        ["2026-09-10"],
        [-12.34],
        ["Shop"],
        ["Card"],
        ["R1"],
      ]);
    });

    it("does not import an unlisted row the bank lists again: it waits once more", async () => {
      undecidedBefore([
        { external_key: "ref:2", listed: false, booking_date: "2026-09-10" },
      ]);
      await service.write(input(rows()));
      expect(imported()).toEqual(["ref:1"]);
      expect(added()).toEqual([[["ref:2"], ["2026-09-10"]]]);
      expect(outcome()).toEqual({ moved: true, waiting: 1 });
    });

    it.each([
      ["a row still waiting", true],
      ["an unlisted row that is back", false],
    ])("takes the bank's new date for %s", async (_label, listed) => {
      undecidedBefore([
        { external_key: "ref:2", listed, booking_date: "2026-09-08" },
      ]);
      await service.write(input(rows()));
      expect(added()).toEqual([[["ref:2"], ["2026-09-10"]]]);
      expect(
        String(statements("INSERT INTO bank_sync_waiting_rows")[0][0]),
      ).toContain("booking_date = EXCLUDED.booking_date");
      expect(settled()).toEqual([]);
      expect(outcome()).toEqual({ moved: true, waiting: 1 });
    });

    it("an unlisted row the bank still leaves out holds nothing", async () => {
      undecidedBefore([
        { external_key: "ref:gone", listed: false, booking_date: "2026-09-10" },
      ]);
      await service.write(input(rows()));
      expect(unlisted()).toEqual([]);
      expect(outcome()).toEqual({ moved: true, waiting: 0 });
    });

    it("keeps it in a write nobody confirmed", async () => {
      alreadyWaiting("ref:gone");
      await service.write(input(rows()));
      expect(imported()).toEqual(["ref:1", "ref:2"]);
      expect(settled()).toEqual([]);
      expect(unlisted()).toEqual([]);
      expect(outcome()).toEqual({ moved: true, waiting: 1 });
    });

    it("a confirmed preview says nothing about a waiting row dated outside the days it covered", async () => {
      undecidedBefore([
        { external_key: "ref:old", listed: true, booking_date: "2026-07-31" },
        { external_key: "ref:gone", listed: true, booking_date: "2026-08-01" },
        { external_key: "ref:later", listed: true, booking_date: "2026-10-01" },
      ]);
      await service.write(
        selecting(rows(), { importKeys: ["ref:1", "ref:2"] }),
      );
      expect(unlisted()).toEqual([
        [BANK_ACCOUNT_ID, USER_ID, ["row-ref:gone"]],
      ]);
      expect(outcome()).toEqual({ moved: true, waiting: 2 });
    });

    it("a confirmed preview of an older download says nothing about a row that began to wait since", async () => {
      const row = { listed: true, booking_date: "2026-09-10" };
      undecidedBefore([
        {
          ...row,
          external_key: "ref:gone",
          created_at: new Date("2026-09-20T10:00:00.000Z"),
        },
        {
          ...row,
          external_key: "ref:since",
          created_at: new Date("2026-09-21T05:00:00.000Z"),
        },
      ]);
      await service.write({
        ...selecting(rows(), { importKeys: ["ref:1", "ref:2"] }),
        fetchedAt: "2026-09-20T12:00:00.000Z",
      });
      expect(unlisted()).toEqual([
        [BANK_ACCOUNT_ID, USER_ID, ["row-ref:gone"]],
      ]);
      expect(outcome()).toEqual({ moved: true, waiting: 1 });
    });

    it.each([
      // The held row is older than the dates read, or was held since the download.
      ["asks the matcher while a row it was not given waits", ["ref:old"], 1],
      ["counts only what it read while none does", [], 0],
    ])("the count of held duplicates %s", async (_label, waiting, held) => {
      const pairs = jest
        .spyOn(bankRowPairs, "countWaitingPairs")
        .mockResolvedValue(1);
      try {
        alreadyWaiting(...waiting);
        await service.write(input(rows()));
        const params = statements(
          "last_sync_status = 'succeeded'",
        )[0][1] as unknown[];
        expect(params[8]).toBe(held);
        expect(pairs).toHaveBeenCalledTimes(waiting.length);
      } finally {
        pairs.mockRestore();
      }
    });

    describe("the history cursor and the first import (INV-BANKSYNC-004)", () => {
      const params = () =>
        statements("last_sync_status = 'succeeded'")[0][1] as unknown[];
      const batch = {
        dateFrom: "2026-08-01",
        dateTo: "2026-09-14",
        cursor: null,
        remaining: true,
        refused: emptyRefused(),
      };
      const window = { dateFrom: batch.dateFrom, dateTo: batch.dateTo };
      const confirming = (over: Partial<BankSyncWriteInput>) => {
        const chosen = plan(rows(), { review: batch });
        return {
          ...selecting(rows(), { importKeys: ["ref:1"] }),
          plan: chosen,
          window,
          expectedFingerprint: planFingerprint(rows(), batch),
          ...over,
        };
      };

      it("a confirmed history batch moves the cursor on, with a row of it left waiting", async () => {
        alreadyWaiting();
        await service.write(confirming({ historyBatch: true }));
        expect(params()[6]).toBe("2026-09-14");
        expect(outcome()).toEqual({ moved: false, waiting: 1 });
      });

      it("a review that ended before today moves neither the cursor nor the window", async () => {
        alreadyWaiting();
        await service.write(confirming({ historyBatch: false }));
        expect(params()[6]).toBeNull();
        expect(outcome()).toEqual({ moved: false, waiting: 1 });
      });

      it.each([
        ["confirmed, a row left waiting", true, true, true],
        ["not confirmed, a row left waiting", false, true, false],
        ["not confirmed, nothing left waiting", false, false, true],
      ])(
        "a write %s can end a first import: %s",
        async (_label, confirmed, leavesOne, ends) => {
          if (leavesOne) alreadyWaiting("ref:2");
          else alreadyWaiting();
          await service.write(
            input(
              rows(),
              confirmed ? { expectedFingerprint: planFingerprint(rows()) } : {},
            ),
          );
          expect(params()[7]).toBe(ends);
        },
      );
    });

    describe("an account a release before issue #3488 held rows of without storing them", () => {
      beforeEach(() => {
        requestContextStorage.enterWith({ timezone: "UTC" } as never);
        linkRepo.findOne.mockResolvedValue(
          bankAccountRow({
            heldDuplicateCount: 1,
            waitingRowCount: 0,
            lastSyncedAt: new Date("2026-09-12T09:00:00.000Z"),
          }),
        );
      });
      afterEach(() => requestContextStorage.enterWith({} as never));

      it("keeps the rows that write could see waiting, and imports the ones after it", async () => {
        alreadyWaiting();
        await service.write(
          input([
            row({ externalKey: "ref:held", transactionDate: "2026-09-12" }),
            row({ externalKey: "ref:since", transactionDate: "2026-09-13" }),
          ]),
        );
        expect(imported()).toEqual(["ref:since"]);
        expect(added()).toEqual([[["ref:held"], ["2026-09-12"]]]);
      });

      it("does so once: a stored count as high as the held one means every row is recorded", async () => {
        linkRepo.findOne.mockResolvedValue(
          bankAccountRow({
            heldDuplicateCount: 1,
            waitingRowCount: 1,
            lastSyncedAt: new Date("2026-09-12T09:00:00.000Z"),
          }),
        );
        alreadyWaiting("ref:2");
        await service.write(input(rows()));
        expect(imported()).toEqual(["ref:1"]);
      });
    });

    it("writes no waiting row when every row was decided", async () => {
      alreadyWaiting();
      await service.write(input(rows()));
      expect(added()).toEqual([]);
      expect(settled()).toEqual([]);
      expect(outcome()).toEqual({ moved: true, waiting: 0 });
    });
  });

  describe("possible duplicates (docs/specs/import-duplicate-review.md section 4)", () => {
    const rows = () => [
      row({ externalKey: "ref:1", amount: -12.34, referenceNumber: "REF-1" }),
      row({ externalKey: "ref:2", amount: 50 }),
      row({ externalKey: "ref:3", amount: -0.5 }),
    ];
    const EXISTING = {
      id: "tx-manual",
      transaction_date: "2026-09-08",
      amount: "-12.34000000",
      payee_name: "Biedronka",
      category_name: null,
      description: null,
      reference_number: null,
      status: "UNRECONCILED",
      is_transfer: false,
      is_split: false,
      transfer_account_name: null,
      external_id: null,
    };
    const PAIRS = new Map([["ref:1", { id: "tx-manual" }]]);
    const NO_LISTS = {
      importKeys: [],
      excludeKeys: [],
      mergeKeys: [],
      keepKeys: [],
      replaceKeys: [],
    };

    /** The ledger holds nothing, the account holds `existing`; inserts win. */
    function accountHolding(existing: object[] = [EXISTING]) {
      manager.query.mockImplementation(
        async (sql: string, params?: unknown[]) => {
          const text = String(sql);
          if (text.includes("FROM transactions t")) return existing;
          if (text.includes("INSERT INTO bank_sync_imported_transactions")) {
            return [{ id: `ledger-${String(params![2])}` }];
          }
          if (text.includes("INSERT INTO payees")) {
            return [
              { id: "p", name: String(params![1]), default_category_id: null },
            ];
          }
          return [];
        },
      );
    }

    const ledgerClaims = () =>
      statements("INSERT INTO bank_sync_imported_transactions").map(
        (call) => call[1] as unknown[],
      );
    const merges = () => statements("UPDATE transactions");
    const outcomeParams = () =>
      statements("last_sync_status = 'succeeded'")[0][1] as unknown[];

    it("holds a pair back when nobody decided, imports the rest, and records it", async () => {
      accountHolding();
      const outcome = await service.write(input(rows()));
      expect(outcome).toMatchObject({
        imported: 2,
        heldDuplicates: 1,
        merged: 0,
        kept: 0,
        replaced: 0,
      });
      expect(ledgerClaims().map((params) => params[2])).toEqual([
        "ref:2",
        "ref:3",
      ]);
      // The window moves on without the row, which waits by its key.
      expect(outcomeParams()[5]).toBe(true);
      expect(outcomeParams()[8]).toBe(1);
    });

    it.each([
      ["held for the first time", [], 1],
      ["already waiting", [{ external_key: "ref:1", listed: true }], 0],
      [
        "listed again after a preview without it",
        [{ external_key: "ref:1", listed: false }],
        1,
      ],
    ])(
      "counts a held pair as new only when it did not wait before: %s",
      async (_label, before, newlyHeldDuplicates) => {
        accountHolding();
        const answer = manager.query.getMockImplementation()!;
        manager.query.mockImplementation(
          async (sql: string, params?: unknown[]) =>
            String(sql).includes("SELECT w.external_key")
              ? before.map((w) => ({ ...w, booking_date: "2026-09-10" }))
              : answer(sql, params),
        );
        await expect(service.write(input(rows()))).resolves.toMatchObject({
          heldDuplicates: 1,
          newlyHeldDuplicates,
        });
      },
    );

    it("holds an undecided pair under a selection too", async () => {
      accountHolding();
      const outcome = await service.write(
        input(rows(), {
          expectedFingerprint: planFingerprint(rows(), undefined, PAIRS),
          selection: { ...NO_LISTS, importKeys: ["ref:2", "ref:3"] },
        }),
      );
      expect(outcome).toMatchObject({ imported: 2, heldDuplicates: 1 });
      expect(outcomeParams()[8]).toBe(1);
    });

    it("records no held duplicate and moves the window when every pair is decided", async () => {
      accountHolding();
      await service.write(
        input(rows(), {
          expectedFingerprint: planFingerprint(rows(), undefined, PAIRS),
          selection: {
            ...NO_LISTS,
            importKeys: ["ref:2", "ref:3"],
            keepKeys: ["ref:1"],
          },
        }),
      );
      expect(outcomeParams()[5]).toBe(true);
      expect(outcomeParams()[8]).toBe(0);
    });

    it("merges: claims the key for the existing transaction and gives it the bank's date, reference and Cleared", async () => {
      accountHolding();
      const outcome = await service.write(
        input(rows(), {
          expectedFingerprint: planFingerprint(rows(), undefined, PAIRS),
          selection: {
            ...NO_LISTS,
            importKeys: ["ref:2", "ref:3"],
            mergeKeys: ["ref:1"],
          },
        }),
      );
      expect(outcome).toMatchObject({ imported: 2, merged: 1 });
      // The delivery rematch covers the merged row's date before and after.
      expect([...outcome.writtenDates].sort()).toEqual([
        "2026-09-08",
        "2026-09-10",
      ]);
      const claim = ledgerClaims().find((params) => params[2] === "ref:1");
      expect(claim?.[4]).toBe("tx-manual");
      expect(claim?.[5]).toBe("merged");
      expect(merges()).toHaveLength(1);
      expect(merges()[0][1]).toEqual([
        "tx-manual",
        USER_ID,
        true,
        "2026-09-10",
        "REF-1",
        TransactionStatus.CLEARED,
        null,
      ]);
      // No transaction is created for the merged row.
      expect(manager.create).toHaveBeenCalledTimes(2);
      expect(accountsService.recalculateCurrentBalance).toHaveBeenCalled();
      // The existing transaction was row-locked before the pairs were re-read.
      expect(statements("FOR UPDATE").length).toBeGreaterThan(0);
    });

    it("does not move a transfer leg's date when it merges", async () => {
      accountHolding([{ ...EXISTING, is_transfer: true }]);
      await service.write(
        input(rows(), {
          expectedFingerprint: planFingerprint(rows(), undefined, PAIRS),
          selection: { ...NO_LISTS, mergeKeys: ["ref:1"] },
        }),
      );
      expect(merges()[0][1][2]).toBe(false);
    });

    it("keeps: claims the key for the existing transaction and changes nothing on it", async () => {
      accountHolding();
      const outcome = await service.write(
        input(rows(), {
          expectedFingerprint: planFingerprint(rows(), undefined, PAIRS),
          selection: { ...NO_LISTS, keepKeys: ["ref:1"] },
        }),
      );
      expect(outcome).toMatchObject({ imported: 0, kept: 1 });
      expect(ledgerClaims()).toEqual([
        [USER_ID, ACCOUNT_ID, "ref:1", "2026-09-10", "tx-manual", "kept"],
      ]);
      expect(merges()).toHaveLength(0);
      expect(manager.create).not.toHaveBeenCalled();
    });

    it("replaces: deletes the existing transaction through the delete path, then imports the bank's row", async () => {
      accountHolding();
      const order: string[] = [];
      transactionsService.remove.mockImplementation(async () => {
        order.push("remove");
        return [];
      });
      manager.save.mockImplementation(async (entity: object) => {
        order.push("create");
        return { ...entity, id: `tx-${++nextTransaction}` };
      });
      const outcome = await service.write(
        input(rows(), {
          expectedFingerprint: planFingerprint(rows(), undefined, PAIRS),
          selection: { ...NO_LISTS, replaceKeys: ["ref:1"] },
        }),
      );
      // Inside the sync's transaction: no history entry of its own, and what
      // it moved is dispatched after the commit.
      expect(transactionsService.remove).toHaveBeenCalledWith(
        USER_ID,
        "tx-manual",
        {
          recordHistory: false,
          deferDerivedRecompute: {
            accountIds: expect.any(Set),
            securityIds: expect.any(Set),
          },
          beforeWrite: expect.any(Function),
        },
      );
      expect(order).toEqual(["remove", "create"]);
      expect(outcome).toMatchObject({ imported: 1, replaced: 1 });
      expect(ledgerClaims()[0][4]).toBe("replaced");
    });

    it("replaces: carries the deleted row's deliveries and shared-expense link, read under its delete's lock, to the bank's row", async () => {
      accountHolding();
      const held = { deliveries: [] };
      const hold = jest
        .spyOn(deliveryCarryOver, "holdDeliveriesOf")
        .mockResolvedValue(held);
      const carry = jest
        .spyOn(deliveryCarryOver, "carryHeldDeliveries")
        .mockResolvedValue(undefined);
      const link = {
        id: "link",
        groupId: "group",
        entryId: "entry",
        createdAt: "2026-03-10 10:00:00+00",
      };
      const lockedManager = {
        marker: "delete's manager",
        query: jest.fn().mockResolvedValue([link]),
      };
      transactionsService.remove.mockImplementation(
        async (
          _user: string,
          _id: string,
          options: { beforeWrite: (m: unknown) => Promise<void> },
        ) => {
          await options.beforeWrite(lockedManager);
          return [];
        },
      );
      manager.save.mockImplementation(async (entity: object) => ({
        ...entity,
        id: "tx-bank",
      }));
      try {
        await service.write(
          input(rows(), {
            expectedFingerprint: planFingerprint(rows(), undefined, PAIRS),
            selection: { ...NO_LISTS, replaceKeys: ["ref:1"] },
          }),
        );
        expect(hold).toHaveBeenCalledWith(lockedManager, USER_ID, "tx-manual");
        expect(carry).toHaveBeenCalledWith(
          expect.anything(),
          USER_ID,
          held,
          "tx-bank",
        );
        expect(carry).toHaveBeenCalledTimes(1);
        // The person's link to a shared expense goes the same way.
        const linkWrites = (
          manager.query.mock.calls as [string, unknown[]][]
        ).filter(([sql]) => sql.includes("INTO shared_transaction_links"));
        expect(linkWrites.map(([, params]) => params)).toEqual([
          ["tx-bank", USER_ID, "link", "group", "entry", link.createdAt],
        ]);
      } finally {
        hold.mockRestore();
        carry.mockRestore();
      }
    });

    it("deletes nothing for a replace whose key a concurrent sync claimed first", async () => {
      manager.query.mockImplementation(async (sql: string) => {
        const text = String(sql);
        if (text.includes("FROM transactions t")) return [EXISTING];
        // The unique key: another sync's claim on ref:1 committed first.
        if (text.includes("INSERT INTO bank_sync_imported_transactions")) {
          return [];
        }
        return [];
      });
      const outcome = await service.write(
        input(rows(), {
          expectedFingerprint: planFingerprint(rows(), undefined, PAIRS),
          selection: { ...NO_LISTS, replaceKeys: ["ref:1"] },
        }),
      );
      expect(transactionsService.remove).not.toHaveBeenCalled();
      expect(outcome).toMatchObject({ imported: 0, replaced: 0, skipped: 1 });
    });

    it("imports a pair beside the existing transaction when it is in importKeys", async () => {
      accountHolding();
      const outcome = await service.write(
        input(rows(), {
          expectedFingerprint: planFingerprint(rows(), undefined, PAIRS),
          selection: { ...NO_LISTS, importKeys: ["ref:1"] },
        }),
      );
      expect(outcome).toMatchObject({ imported: 1, heldDuplicates: 0 });
      expect(transactionsService.remove).not.toHaveBeenCalled();
    });

    it("adds a pair to the exceptions when it is in excludeKeys", async () => {
      accountHolding();
      const outcome = await service.write(
        input(rows(), {
          expectedFingerprint: planFingerprint(rows(), undefined, PAIRS),
          selection: { ...NO_LISTS, excludeKeys: ["ref:1"] },
        }),
      );
      expect(outcome).toMatchObject({ excluded: 1, heldDuplicates: 0 });
    });

    describe("refusals, before any write", () => {
      const wroteNothing = () => {
        expect(ledgerClaims()).toHaveLength(0);
        expect(merges()).toHaveLength(0);
        expect(manager.create).not.toHaveBeenCalled();
        expect(transactionsService.remove).not.toHaveBeenCalled();
        expect(statements("last_sync_status = 'succeeded'")).toHaveLength(0);
      };

      it("refuses a merge, keep or replace without the preview's fingerprint", async () => {
        accountHolding();
        for (const list of ["mergeKeys", "keepKeys", "replaceKeys"]) {
          await expect(
            service.write(
              input(rows(), {
                selection: { ...NO_LISTS, [list]: ["ref:1"] },
              }),
            ),
          ).rejects.toBeInstanceOf(BankSyncSelectionRefusedException);
        }
        wroteNothing();
      });

      it("refuses a decision about a row that is not a possible duplicate", async () => {
        accountHolding();
        await expect(
          service.write(
            input(rows(), {
              expectedFingerprint: planFingerprint(rows(), undefined, PAIRS),
              selection: { ...NO_LISTS, mergeKeys: ["ref:2"] },
            }),
          ),
        ).rejects.toBeInstanceOf(BankSyncSelectionRefusedException);
        wroteNothing();
      });

      it("refuses a merge or a replace of a Reconciled transaction, and a replace of a transfer leg", async () => {
        accountHolding([{ ...EXISTING, status: "RECONCILED" }]);
        for (const list of ["mergeKeys", "replaceKeys"]) {
          await expect(
            service.write(
              input(rows(), {
                expectedFingerprint: planFingerprint(rows(), undefined, PAIRS),
                selection: { ...NO_LISTS, [list]: ["ref:1"] },
              }),
            ),
          ).rejects.toBeInstanceOf(BankSyncSelectionRefusedException);
        }
        accountHolding([{ ...EXISTING, is_transfer: true }]);
        await expect(
          service.write(
            input(rows(), {
              expectedFingerprint: planFingerprint(rows(), undefined, PAIRS),
              selection: { ...NO_LISTS, replaceKeys: ["ref:1"] },
            }),
          ),
        ).rejects.toBeInstanceOf(BankSyncSelectionRefusedException);
        wroteNothing();
      });

      it("refuses with 409 when the pair is not the one the preview showed", async () => {
        accountHolding([{ ...EXISTING, id: "tx-other" }]);
        await expect(
          service.write(
            input(rows(), {
              expectedFingerprint: planFingerprint(rows(), undefined, PAIRS),
              selection: { ...NO_LISTS, mergeKeys: ["ref:1"] },
            }),
          ),
        ).rejects.toBeInstanceOf(BankSyncPlanChangedException);
        wroteNothing();
      });

      it("refuses with 409 a preview fingerprinted before the pair existed", async () => {
        accountHolding();
        await expect(
          service.write(
            input(rows(), { expectedFingerprint: planFingerprint(rows()) }),
          ),
        ).rejects.toBeInstanceOf(BankSyncPlanChangedException);
        wroteNothing();
      });
    });
  });

  describe("pairs picked by hand (docs/specs/import-duplicate-review.md section 4a)", () => {
    /** What the register query answers for one transaction. */
    const entry = (over: Record<string, unknown> = {}) => ({
      id: "tx-picked",
      transaction_date: "2026-08-30",
      amount: "-11.00000000",
      payee_name: "Corner shop",
      category_name: null,
      description: null,
      reference_number: null,
      status: "UNRECONCILED",
      is_transfer: false,
      is_split: false,
      transfer_account_name: null,
      transfer_account_id: null,
      external_id: null,
      updated_at_epoch: "1788000000.123456",
      ...over,
    });
    const versionOf = (record: ReturnType<typeof entry>) =>
      transactionVersion({
        transaction: {
          id: record.id,
          transactionDate: record.transaction_date,
          amount: Number(record.amount),
          payeeName: record.payee_name,
          categoryName: null,
          description: null,
          referenceNumber: record.reference_number,
          status: record.status as TransactionStatus,
          isTransfer: record.is_transfer,
          isSplit: record.is_split,
          transferAccountName: null,
          transferAccountId: record.transfer_account_id,
          externalId: null,
        },
        updatedAtEpoch: record.updated_at_epoch,
        sharedManaged: false,
      });
    const pick = (
      key: string,
      record = entry(),
      action: "merge" | "keep" = "merge",
    ) => ({
      key,
      bankDate: row({}).transactionDate,
      transactionId: record.id,
      version: versionOf(record),
      action,
    });
    const rows = () => [
      row({ externalKey: "ref:1" }),
      row({ externalKey: "ref:2", amount: 50 }),
    ];
    const NO_LISTS = {
      importKeys: [],
      excludeKeys: [],
      mergeKeys: [],
      keepKeys: [],
      replaceKeys: [],
    };
    /** The register holds `pairable` by id, and `looksLike` for the matcher. */
    function registerHolding(pairable: object[], looksLike: object[] = []) {
      ledger();
      const answer = manager.query.getMockImplementation()!;
      manager.query.mockImplementation(
        async (sql: string, params?: unknown[]) => {
          const text = String(sql);
          if (!text.includes("FROM transactions t")) return answer(sql, params);
          return text.includes("t.id = ANY($3::uuid[])") ? pairable : looksLike;
        },
      );
    }
    const claims = () =>
      statements("INSERT INTO bank_sync_imported_transactions").map(
        (call) => call[1] as unknown[],
      );
    const fingerprint = (pairs?: Map<string, { id: string }>) =>
      planFingerprint(rows(), undefined, pairs);
    let countPairs: jest.SpyInstance;

    beforeEach(() => {
      countPairs = jest
        .spyOn(bankRowPairs, "countWaitingPairs")
        .mockResolvedValue(0);
    });
    afterEach(() => countPairs.mockRestore());

    it("merges into a transaction of another amount and a far date, and never touches its amount", async () => {
      registerHolding([entry()]);
      const outcome = await service.write(
        input(rows(), {
          expectedFingerprint: fingerprint(),
          selection: {
            ...NO_LISTS,
            importKeys: ["ref:2"],
            handPicks: [pick("ref:1")],
          },
        }),
      );

      expect(outcome).toMatchObject({ imported: 1, merged: 1 });
      expect(claims()[0]).toEqual([
        USER_ID,
        ACCOUNT_ID,
        "ref:1",
        "2026-09-10",
        "tx-picked",
        "merged",
      ]);
      const [[sql, params]] = statements("UPDATE transactions");
      expect(String(sql)).not.toMatch(/amount/i);
      expect(params).toEqual([
        "tx-picked",
        USER_ID,
        true,
        "2026-09-10",
        "REF-1",
        TransactionStatus.CLEARED,
        null,
      ]);
      // The rematch is told both the day it left and the day it went to.
      expect(outcome.writtenDates).toEqual(
        expect.arrayContaining(["2026-08-30", "2026-09-10"]),
      );
      expect(accountsService.recalculateCurrentBalance).toHaveBeenCalledWith(
        USER_ID,
        ACCOUNT_ID,
      );
    });

    it("keeps: claims the bank row's key and changes nothing on the transaction", async () => {
      registerHolding([entry({ status: "RECONCILED" })]);
      const outcome = await service.write(
        input(rows(), {
          expectedFingerprint: fingerprint(),
          selection: {
            ...NO_LISTS,
            handPicks: [pick("ref:1", entry({ status: "RECONCILED" }), "keep")],
          },
        }),
      );
      expect(outcome).toMatchObject({ imported: 0, kept: 1 });
      expect(claims()[0][5]).toBe("kept");
      expect(statements("UPDATE transactions")).toHaveLength(0);
    });

    it("locks the transaction before it is checked", async () => {
      registerHolding([entry()]);
      await service.write(
        input(rows(), {
          expectedFingerprint: fingerprint(),
          selection: { ...NO_LISTS, handPicks: [pick("ref:1")] },
        }),
      );
      const sql = manager.query.mock.calls.map((call) => String(call[0]));
      const locked = sql.findIndex(
        (text) => text.includes("FROM transactions") && /FOR UPDATE/.test(text),
      );
      const checked = sql.findIndex((text) =>
        text.includes("t.id = ANY($3::uuid[])"),
      );
      expect(locked).toBeGreaterThan(-1);
      expect(checked).toBeGreaterThan(locked);
      expect(manager.query.mock.calls[locked][1]).toContainEqual(["tx-picked"]);
    });

    it("leaves the row the transaction was paired with waiting, not imported, and counts the pairs again", async () => {
      // The matcher pairs ref:1 with the transaction; the person gives it to ref:2.
      const taken = entry({ amount: "-12.34", transaction_date: "2026-09-08" });
      registerHolding([taken], [taken]);
      const outcome = await service.write(
        input(rows(), {
          expectedFingerprint: fingerprint(
            new Map([["ref:1", { id: "tx-picked" }]]),
          ),
          selection: {
            ...NO_LISTS,
            handPicks: [pick("ref:2", taken)],
          },
        }),
      );
      expect(outcome).toMatchObject({
        imported: 0,
        merged: 1,
        heldDuplicates: 0,
      });
      expect(claims().map((params) => params[2])).toEqual(["ref:2"]);
      const waiting = statements("INSERT INTO bank_sync_waiting_rows");
      expect(waiting[0][1]).toContainEqual(["ref:1"]);
      expect(countPairs).toHaveBeenCalledWith(manager, USER_ID, ACCOUNT_ID);
    });

    it("still imports the row a transaction was taken from when the person says so", async () => {
      const taken = entry({ amount: "-12.34", transaction_date: "2026-09-08" });
      registerHolding([taken], [taken]);
      const outcome = await service.write(
        input(rows(), {
          expectedFingerprint: fingerprint(
            new Map([["ref:1", { id: "tx-picked" }]]),
          ),
          selection: {
            ...NO_LISTS,
            importKeys: ["ref:1"],
            handPicks: [pick("ref:2", taken, "keep")],
          },
        }),
      );
      expect(outcome).toMatchObject({ imported: 1, kept: 1 });
    });

    describe("refusals, before any write", () => {
      const refusal = async (
        selection: Partial<BankSyncWriteInput["selection"]>,
        over: Partial<BankSyncWriteInput> = {},
      ) => {
        const error: unknown = await service
          .write(
            input(rows(), {
              expectedFingerprint: fingerprint(),
              selection: { ...NO_LISTS, ...selection },
              ...over,
            }),
          )
          .catch((thrown: unknown) => thrown);
        expect(error).toBeInstanceOf(BankSyncSelectionRefusedException);
        expect(claims()).toHaveLength(0);
        expect(statements("UPDATE transactions")).toHaveLength(0);
        expect(manager.create).not.toHaveBeenCalled();
        expect(statements("bank_sync_accounts")).toHaveLength(0);
        return error as BankSyncSelectionRefusedException;
      };

      it("refuses one that is no longer there to match, naming the bank row", async () => {
        registerHolding([]);
        const error = await refusal({
          importKeys: ["ref:2"],
          handPicks: [pick("ref:1")],
        });
        expect(error.getResponse()).toMatchObject({
          errorCode: HAND_PICK_CHANGED,
          errors: [{ key: "ref:1" }],
        });
      });

      it("refuses one edited since it was shown", async () => {
        registerHolding([entry({ updated_at_epoch: "1788000099" })]);
        const error = await refusal({ handPicks: [pick("ref:1")] });
        expect(error.getResponse()).toMatchObject({
          errorCode: HAND_PICK_CHANGED,
        });
      });

      it("refuses to merge a reconciled one", async () => {
        const reconciled = entry({ status: "RECONCILED" });
        registerHolding([reconciled]);
        await refusal({ handPicks: [pick("ref:1", reconciled, "merge")] });
      });

      it("refuses a bank row that is not a new row of the plan", async () => {
        registerHolding([entry()]);
        await refusal({ handPicks: [pick("ref:9")] });
      });

      it("refuses, as a changed plan, one whose row the bank dates another day than was shown", async () => {
        registerHolding([entry()]);
        const shown = { ...pick("ref:1"), bankDate: "2026-09-01" };
        await expect(
          service.write(
            input(rows(), {
              expectedFingerprint: fingerprint(),
              selection: {
                ...NO_LISTS,
                importKeys: ["ref:2"],
                handPicks: [shown],
              },
            }),
          ),
        ).rejects.toBeInstanceOf(BankSyncPlanChangedException);
        expect(claims()).toHaveLength(0);
        expect(statements("UPDATE transactions")).toHaveLength(0);
      });

      it("refuses without the preview's fingerprint", async () => {
        registerHolding([entry()]);
        await refusal(
          { handPicks: [pick("ref:1")] },
          { expectedFingerprint: undefined },
        );
      });

      it.each(["mergeKeys", "keepKeys", "replaceKeys"])(
        "refuses a transaction picked for one row and decided for another by %s",
        async (list) => {
          const both = entry({
            amount: "-12.34",
            transaction_date: "2026-09-08",
          });
          registerHolding([both], [both]);
          await refusal(
            { [list]: ["ref:1"], handPicks: [pick("ref:2", both)] },
            {
              expectedFingerprint: fingerprint(
                new Map([["ref:1", { id: "tx-picked" }]]),
              ),
            },
          );
        },
      );
    });
  });
});
