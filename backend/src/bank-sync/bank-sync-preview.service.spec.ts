import { ConflictException } from "@nestjs/common";
import { Test, TestingModule } from "@nestjs/testing";
import { I18nService } from "nestjs-i18n";
import { DataSource } from "typeorm";
import { Account } from "../accounts/entities/account.entity";
import { Payee } from "../payees/entities/payee.entity";
import { PayeesService } from "../payees/payees.service";
import { createScopedDbMocks } from "../test-helpers/scoped-db-testing";
import type {
  RuleEffects,
  RuleTraceEntry,
} from "../transaction-rules/rule-effects";
import type { RuleEffectsLabels } from "../transaction-rules/transaction-rules-applier.service";
import {
  TransactionRulesApplierService,
  ruleRowInputFromStored,
} from "../transaction-rules/transaction-rules-applier.service";
import { TransactionStatus } from "../transactions/entities/transaction.entity";
import type { TransactionRule } from "../transaction-rules/transaction-rule.entity";
import { UserPreference } from "../users/entities/user-preference.entity";
import { NO_BANK_OPERATION } from "./bank-operation";
import { planFingerprint } from "./bank-sync-plan-fingerprint";
import { resolveProfile } from "./bank-sync-profiles";
import {
  BankSyncPreviewService,
  BuildBankSyncPreviewInput,
} from "./bank-sync-preview.service";
import {
  ACCOUNT_ID,
  BANK_ACCOUNT_ID,
  bankAccountRow,
  bankTransaction,
  USER_ID,
} from "./bank-sync-testing";
import { explainBankImport } from "./bank-transaction-planner";
import { BankSyncAccount } from "./entities/bank-sync-account.entity";
import type { BankTransaction } from "./providers/bank-sync-provider.interface";

jest.mock("../common/db/scoped-db", () =>
  jest.requireActual("../test-helpers/scoped-db-testing").scopedDbMockModule(),
);

const PKO_BP = resolveProfile("enable_banking", "PL", "PKO Bank Polski");

const CTX = {
  accountCurrencyCode: "PLN",
  syncFromDate: "2026-08-01",
  today: "2026-09-30",
};

/** The keys of `rows()`' first two rows: reference, date, signed amount, occurrence. */
const KEY_R1 = "ref:r1|2026-09-10|-50.0000:0";
const KEY_R2 = "ref:r2|2026-09-10|1200.1234:0";

describe("BankSyncPreviewService", () => {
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
  const rulesApplier: jest.Mocked<
    Pick<
      TransactionRulesApplierService,
      "loadRulesFor" | "planForRow" | "labelsFor"
    >
  > = { loadRulesFor: jest.fn(), planForRow: jest.fn(), labelsFor: jest.fn() };
  const payees: jest.Mocked<
    Pick<PayeesService, "findByName" | "findPayeeByAlias" | "getAllAliases">
  > = {
    findByName: jest.fn(),
    findPayeeByAlias: jest.fn(),
    getAllAliases: jest.fn(),
  };
  /** Answers `<language>:<English>`, so a label is seen to come from the catalogue. */
  const i18n = {
    translate: jest.fn(
      (
        _key: string,
        options?: { lang?: string; defaultValue?: string },
      ): string => `${options?.lang}:${options?.defaultValue}`,
    ),
  };

  let service: BankSyncPreviewService;

  const account = (over: Partial<Account> = {}): Account =>
    ({
      id: ACCOUNT_ID,
      userId: USER_ID,
      currencyCode: "PLN",
      currentBalance: 1000,
      isClosed: false,
      accountSubType: null,
      ...over,
    }) as Account;

  const rows = (): BankTransaction[] => [
    bankTransaction({
      entryReference: "r1",
      amount: "50.00",
      direction: "debit",
      counterpartyName: "Biedronka",
    }),
    bankTransaction({
      entryReference: "r2",
      amount: "1200.1234",
      direction: "credit",
      counterpartyName: "Employer",
      remittance: ["Salary"],
    }),
    bankTransaction({ entryReference: "r3", currencyCode: "EUR" }),
    bankTransaction({ entryReference: "r4", booked: false }),
    bankTransaction({ entryReference: "r5", bookingDate: "2026-07-01" }),
  ];

  const input = (
    over: Partial<BuildBankSyncPreviewInput> = {},
    bankRows: BankTransaction[] = rows(),
  ): BuildBankSyncPreviewInput => ({
    userId: USER_ID,
    bankAccountId: BANK_ACCOUNT_ID,
    accountId: ACCOUNT_ID,
    plannedSyncFromDate: "2026-08-01",
    plannedCurrencyCode: "PLN",
    explained: explainBankImport(bankRows, CTX),
    balance: null,
    tagOperationType: true,
    profile: PKO_BP,
    window: { dateFrom: "2026-08-01", dateTo: "2026-09-30" },
    ...over,
  });

  /**
   * The ledger SELECT answers with `held`, `excepted` of them being exceptions;
   * a tag lookup answers from `tags` (lower-cased name to id).
   */
  function ledgerHolding(
    held: string[] = [],
    excepted: string[] = [],
    tags: Record<string, string> = {},
  ) {
    manager.query.mockImplementation(
      async (sql: string, params?: unknown[]) => {
        const text = String(sql);
        if (text.includes("SELECT external_key")) {
          return [...held, ...excepted].map((external_key) => ({
            external_key,
            excluded: excepted.includes(external_key),
          }));
        }
        if (text.includes("FROM tags")) {
          const id = tags[String(params![1]).toLowerCase()];
          return id === undefined ? [] : [{ id }];
        }
        return [];
      },
    );
  }

  const NO_EFFECTS: RuleEffects = {
    changes: { addTagIds: [], removeTagIds: [] },
    trace: [],
    aiReviewRequests: [],
  };
  const NO_LABELS: RuleEffectsLabels = {
    accounts: {},
    categories: {},
    payees: {},
    tags: {},
    rules: {},
  };

  const writes = () =>
    manager.query.mock.calls.filter(
      (call) => !/^\s*SELECT/i.test(String(call[0])),
    );

  beforeEach(async () => {
    jest.clearAllMocks();
    linkRepo.findOne.mockResolvedValue(bankAccountRow());
    accountRepo.findOne.mockResolvedValue(account());
    rulesApplier.loadRulesFor.mockResolvedValue([]);
    rulesApplier.planForRow.mockResolvedValue(NO_EFFECTS);
    rulesApplier.labelsFor.mockResolvedValue(NO_LABELS);
    payees.findByName.mockResolvedValue(null);
    payees.findPayeeByAlias.mockResolvedValue(null);
    payees.getAllAliases.mockResolvedValue([]);
    preferenceRepo.findOne.mockResolvedValue({ language: "pl" });
    payeeRepo.find.mockResolvedValue([]);
    ledgerHolding();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        BankSyncPreviewService,
        { provide: DataSource, useValue: dataSource },
        { provide: TransactionRulesApplierService, useValue: rulesApplier },
        { provide: PayeesService, useValue: payees },
        { provide: I18nService, useValue: i18n },
      ],
    }).compile();
    service = module.get(BankSyncPreviewService);
  });

  describe("the rows", () => {
    it("lists every provider row once with its outcome, in the provider's order", async () => {
      const view = await service.build(input());
      expect(view.rows.map((r) => r.outcome)).toEqual([
        "new",
        "new",
        "refused",
        "pending",
        "before_cutoff",
      ]);
      expect(view.rows[2].refusalReason).toBe("currency_mismatch");
      expect(view.rows[0].refusalReason).toBeNull();
    });

    describe("which of them a review lists (spec section 7a)", () => {
      const waitingRow = (
        external_key: string,
        booking_date: string,
        over: Record<string, unknown> = {},
      ) => ({
        id: `w-${external_key}`,
        external_key,
        listed: true,
        booking_date,
        created_at: new Date("2026-09-20T10:00:00.000Z"),
        ...over,
      });
      const waiting = (...rows: ReturnType<typeof waitingRow>[]) =>
        manager.query.mockImplementation(async (sql: string) =>
          String(sql).includes("SELECT w.external_key") ? rows : [],
        );
      const SYNCS = { lastSuccessAt: new Date("2026-09-20T12:00:00.000Z") };
      beforeEach(() =>
        linkRepo.findOne.mockResolvedValue(bankAccountRow(SYNCS)),
      );
      const undecided = (view: { rows: { needsDecision: boolean }[] }) =>
        view.rows.map((r) => r.needsDecision);

      it("is a new row that waits already, not one any sync imports", async () => {
        const [first] = input().explained.plan.planned;
        waiting(waitingRow(first.externalKey, "2026-09-10"));
        const view = await service.build(input());
        expect(view.rows[1].outcome).toBe("new");
        expect(undecided(view)).toEqual([true, false, false, false, false]);
        expect(view.waitingAbsent).toEqual({ notListed: 0, later: 0 });
      });

      it("is every new row an earlier release may have held without storing it", async () => {
        linkRepo.findOne.mockResolvedValue(
          bankAccountRow({
            ...SYNCS,
            heldDuplicateCount: 1,
            lastSyncedAt: new Date("2026-09-20T12:00:00.000Z"),
          }),
        );
        expect(undecided(await service.build(input()))).toEqual([
          true,
          true,
          false,
          false,
          false,
        ]);
      });

      it("is every new row of an account whose first import is not confirmed, so none is imported unseen", async () => {
        linkRepo.findOne.mockResolvedValue(
          bankAccountRow({ lastSuccessAt: null }),
        );
        expect(undecided(await service.build(input())).slice(0, 2)).toEqual([
          true,
          true,
        ]);
      });

      it("says how many waiting rows are not shown: the ones confirming forgets, and the ones it leaves", async () => {
        waiting(
          waitingRow("gone", "2026-09-05"),
          waitingRow("older", "2026-07-01"),
          waitingRow("unlisted", "2026-09-05", { listed: false }),
        );
        expect((await service.build(input())).waitingAbsent).toEqual({
          notListed: 1,
          later: 1,
        });
        // A download older than a row's wait says nothing about that row.
        const reused = await service.build(
          input({
            download: { fetchedAt: "2026-09-19T10:00:00.000Z", reused: true },
          }),
        );
        expect(reused.waitingAbsent).toEqual({ notListed: 0, later: 2 });
      });
    });

    it("gives a new row the planner's own date, signed money, currency and text", async () => {
      const [first, second] = (await service.build(input())).rows;
      expect(first).toMatchObject({
        transactionDate: "2026-09-10",
        amount: "-50.0000",
        currencyCode: "PLN",
        payeeText: "Biedronka",
        description: "Groceries",
        referenceNumber: null,
      });
      expect(second).toMatchObject({
        amount: "1200.1234",
        payeeText: "Employer",
        description: "Salary",
      });
    });

    it("lists a row the ledger holds as a duplicate, with nothing resolved for the screen", async () => {
      ledgerHolding([KEY_R1]);
      const view = await service.build(input());
      expect(view.rows[0]).toMatchObject({
        outcome: "duplicate",
        externalKey: KEY_R1,
        payeeText: "Biedronka",
        payeeName: null,
        categoryName: null,
        tagNames: [],
        payee: null,
        rules: [],
        operationTag: null,
      });
      expect(view.rows[1].outcome).toBe("new");
      // The payee is looked up only to build the row's rule input, which a
      // person can ask a rule test about; none of it is shown.
      expect(view.rows[0].ruleInput).toMatchObject({ payeeText: "Biedronka" });
    });

    it("shows a refused row as the bank sent it, a foreign amount in its own currency", async () => {
      const view = await service.build(input());
      expect(view.rows[2]).toMatchObject({
        outcome: "refused",
        currencyCode: "EUR",
        amount: "-12.3400",
        payeeName: null,
      });
    });

    it("shows an amount it cannot read as unknown, not zero", async () => {
      const view = await service.build(
        input({}, [bankTransaction({ entryReference: "x", amount: "abc" })]),
      );
      expect(view.rows[0]).toMatchObject({ outcome: "refused", amount: null });
    });
  });

  describe("when the data was downloaded (issue #3134)", () => {
    it("says when, and whether a stored download answered", async () => {
      const download = { fetchedAt: "2026-09-29T06:00:00.000Z", reused: true };
      expect((await service.build(input({ download }))).download).toEqual(
        download,
      );
      expect((await service.build(input())).download).toBeNull();
    });
  });

  describe("the summary and the balances", () => {
    it("counts every outcome", async () => {
      ledgerHolding([KEY_R1]);
      const { summary } = await service.build(input());
      expect(summary).toEqual({
        new: 1,
        possibleDuplicate: 0,
        duplicate: 1,
        excluded: 0,
        refused: 1,
        refusedByReason: {
          missing_identity: 0,
          missing_date: 0,
          future_date: 0,
          invalid_amount: 0,
          unknown_direction: 0,
          currency_mismatch: 1,
        },
        pending: 1,
        beforeCutoff: 1,
      });
    });

    it("answers the current balance and the balance after the new rows, added in scaled integers", async () => {
      accountRepo.findOne.mockResolvedValue(account({ currentBalance: 0.1 }));
      const view = await service.build(
        input({}, [
          bankTransaction({
            entryReference: "a",
            amount: "0.2",
            direction: "credit",
          }),
          bankTransaction({
            entryReference: "b",
            amount: "0.0001",
            direction: "credit",
          }),
        ]),
      );
      expect(view.monizeBalance).toBe("0.1000");
      // 0.1 + 0.2 + 0.0001 with no float residue.
      expect(view.balanceAfter).toBe("0.3001");
    });

    it("leaves a row dated after today out of the balance after, as the account balance does", async () => {
      jest.useFakeTimers({ doNotFake: ["nextTick", "setImmediate"] });
      jest.setSystemTime(new Date("2026-09-30T12:00:00"));
      try {
        const view = await service.build(
          input({}, [
            bankTransaction({ entryReference: "a", amount: "50.00" }),
            bankTransaction({
              entryReference: "b",
              amount: "75.00",
              bookingDate: "2026-10-01",
            }),
          ]),
        );
        expect(view.rows.map((row) => row.balanceEffects)).toEqual([
          { import: "-50.0000" },
          { import: "0.0000" },
        ]);
        expect(view.summary.new).toBe(2);
        expect(view.balanceAfter).toBe("950.0000");
      } finally {
        jest.useRealTimers();
      }
    });

    it("does not count a duplicate, a refused, a pending or a before-cutoff row in the balance after", async () => {
      ledgerHolding([KEY_R1]);
      const view = await service.build(input());
      // 1000 + 1200.1234: r1 is a duplicate, r3 refused, r4 pending, r5 early.
      expect(view.balanceAfter).toBe("2200.1234");
    });

    it("answers the bank's balance and the difference to the balance after, when the currencies agree", async () => {
      const view = await service.build(
        input({
          balance: {
            amount: 2300.1234,
            currencyCode: "PLN",
            referenceDate: "2026-09-29",
          },
        }),
      );
      expect(view.bankBalance).toEqual({
        amount: "2300.1234",
        currencyCode: "PLN",
        referenceDate: "2026-09-29",
      });
      // 2300.1234 - (1000 - 50 + 1200.1234)
      expect(view.difference).toBe("150.0000");
    });

    it("answers no difference, but still the bank's balance, when the currencies differ", async () => {
      const view = await service.build(
        input({
          balance: { amount: 10, currencyCode: "EUR", referenceDate: null },
        }),
      );
      expect(view.bankBalance).toMatchObject({ currencyCode: "EUR" });
      expect(view.difference).toBeNull();
    });

    it("answers a null bank balance and a null difference when the bank reported none", async () => {
      const view = await service.build(input());
      expect(view.bankBalance).toBeNull();
      expect(view.difference).toBeNull();
    });

    it("keeps a zero difference as a number: it reconciles", async () => {
      const view = await service.build(
        input({
          balance: {
            amount: 2150.1234,
            currencyCode: "pln",
            referenceDate: null,
          },
        }),
      );
      expect(view.difference).toBe("0.0000");
    });
  });

  describe("the fingerprint", () => {
    it("is the fingerprint of the new rows only, so a duplicate does not move it", async () => {
      const everything = await service.build(input());
      ledgerHolding([KEY_R1]);
      const withoutDuplicate = await service.build(input());
      const planned = input().explained.plan.planned;
      expect(everything.planFingerprint).toBe(planFingerprint(planned));
      expect(withoutDuplicate.planFingerprint).toBe(
        planFingerprint([planned[1]]),
      );
      expect(withoutDuplicate.planFingerprint).not.toBe(
        everything.planFingerprint,
      );
    });
  });

  describe("possible duplicates (docs/specs/import-duplicate-review.md)", () => {
    const EXISTING = {
      id: "tx-manual",
      transaction_date: "2026-09-09",
      amount: "-50.00000000",
      payee_name: "Biedronka",
      category_name: "Groceries",
      description: "Entered by hand",
      reference_number: null,
      status: "UNRECONCILED",
      is_transfer: false,
      is_split: false,
      transfer_account_name: null,
      external_id: null,
    };

    /** The ledger holds nothing; the candidate read answers `existing`. */
    function accountHolding(existing: object[]) {
      manager.query.mockImplementation(async (sql: string) => {
        const text = String(sql);
        if (text.includes("FROM transactions t")) return existing;
        return [];
      });
    }

    it("reports a new row that pairs with an existing transaction, with the transaction and the actions", async () => {
      accountHolding([EXISTING]);
      const view = await service.build(input());
      const row = view.rows.find((r) => r.externalKey === KEY_R1);
      expect(row).toMatchObject({
        outcome: "possible_duplicate",
        amount: "-50.0000",
        existingTransaction: {
          id: "tx-manual",
          transactionDate: "2026-09-09",
          amount: "-50.0000",
          payeeName: "Biedronka",
          categoryName: "Groceries",
          description: "Entered by hand",
          status: "UNRECONCILED",
          isTransfer: false,
        },
        duplicateActions: ["import", "merge", "keep", "replace"],
      });
      expect(row?.balanceEffects).toEqual({
        import: "-50.0000",
        merge: "0.0000",
        replace: "0.0000",
      });
      // Resolved as "import anyway" would write it.
      expect(row?.ruleInput).not.toBeNull();
      expect(row?.payeeName).toBe("Biedronka");
      const other = view.rows.find((r) => r.externalKey === KEY_R2);
      expect(other).toMatchObject({
        outcome: "new",
        existingTransaction: null,
        duplicateActions: [],
      });
    });

    it("compares only with what bank sync did not bring in itself", async () => {
      accountHolding([]);
      await service.build(input());
      const read = manager.query.mock.calls.find((call) =>
        String(call[0]).includes("FROM transactions t"),
      );
      expect(read?.[1]?.[5]).toBe(true);
    });

    it("counts it apart from new, and leaves it out of the balance after", async () => {
      accountHolding([EXISTING]);
      const view = await service.build(input());
      expect(view.summary.new).toBe(1);
      expect(view.summary.possibleDuplicate).toBe(1);
      // 1000 + 1200.1234: r1 is a possible duplicate.
      expect(view.balanceAfter).toBe("2200.1234");
    });

    it("offers only import and keep for a Reconciled transaction, no delete for a transfer", async () => {
      accountHolding([{ ...EXISTING, status: "RECONCILED" }]);
      let view = await service.build(input());
      expect(
        view.rows.find((r) => r.externalKey === KEY_R1)?.duplicateActions,
      ).toEqual(["import", "keep"]);

      accountHolding([{ ...EXISTING, is_transfer: true }]);
      view = await service.build(input());
      expect(
        view.rows.find((r) => r.externalKey === KEY_R1)?.duplicateActions,
      ).toEqual(["import", "merge", "keep"]);
    });

    it("fingerprints the pair, so a pair with another transaction is a changed plan", async () => {
      accountHolding([EXISTING]);
      const first = (await service.build(input())).planFingerprint;
      accountHolding([{ ...EXISTING, id: "tx-other" }]);
      const second = (await service.build(input())).planFingerprint;
      accountHolding([]);
      const none = (await service.build(input())).planFingerprint;
      expect(first).not.toBe(second);
      expect(first).not.toBe(none);
    });

    it("does not pair a row the ledger already holds", async () => {
      manager.query.mockImplementation(async (sql: string) => {
        const text = String(sql);
        if (text.includes("SELECT external_key")) {
          return [{ external_key: KEY_R1, excluded: false }];
        }
        if (text.includes("FROM transactions t")) return [EXISTING];
        return [];
      });
      const view = await service.build(input());
      expect(view.rows.find((r) => r.externalKey === KEY_R1)?.outcome).toBe(
        "duplicate",
      );
      expect(view.summary.possibleDuplicate).toBe(0);
    });
  });

  describe("it writes nothing", () => {
    it("issues only SELECTs and takes no lock", async () => {
      ledgerHolding([KEY_R1]);
      await service.build(input());
      expect(writes()).toEqual([]);
      for (const call of manager.query.mock.calls) {
        expect(String(call[0])).not.toMatch(/FOR UPDATE|INSERT|UPDATE|DELETE/);
      }
      for (const repo of [linkRepo, accountRepo]) {
        expect(repo.findOne.mock.calls.every((c) => !c[0]?.lock)).toBe(true);
      }
      expect(manager.save).not.toHaveBeenCalled();
      expect(manager.create).not.toHaveBeenCalled();
    });

    it("reads the caller's own rows", async () => {
      await service.build(input());
      expect(linkRepo.findOne).toHaveBeenCalledWith({
        where: { id: BANK_ACCOUNT_ID, userId: USER_ID },
      });
      expect(accountRepo.findOne).toHaveBeenCalledWith({
        where: { id: ACCOUNT_ID, userId: USER_ID },
      });
      const [, params] = manager.query.mock.calls[0];
      expect(params).toEqual([ACCOUNT_ID, USER_ID, expect.any(Array)]);
    });
  });

  describe("the payee and the import rules", () => {
    it("resolves an existing payee by name, and shows its default category", async () => {
      payees.findByName.mockImplementation(async (_user, name) =>
        name === "Biedronka"
          ? ({
              id: "payee-1",
              name: "Biedronka",
              defaultCategoryId: "cat-1",
              defaultCategory: { name: "Groceries" },
            } as never)
          : null,
      );
      const [first, second] = (await service.build(input())).rows;
      expect(first).toMatchObject({
        payeeName: "Biedronka",
        categoryName: "Groceries",
      });
      // No payee yet: the sync would create one named after the counterparty.
      expect(second).toMatchObject({
        payeeName: "Employer",
        categoryName: null,
      });
    });

    it("resolves by alias the way the sync does, showing the canonical name", async () => {
      payees.findPayeeByAlias.mockResolvedValue({
        id: "payee-2",
        name: "Biedronka S.A.",
        defaultCategoryId: null,
        defaultCategory: null,
      } as never);
      const [first] = (await service.build(input())).rows;
      expect(first.payeeName).toBe("Biedronka S.A.");
      expect(first.categoryName).toBeNull();
    });

    it("looks each counterparty up once", async () => {
      await service.build(
        input({}, [
          bankTransaction({ entryReference: "a" }),
          bankTransaction({ entryReference: "b" }),
        ]),
      );
      expect(payees.findByName).toHaveBeenCalledTimes(1);
    });

    it("shows no payee for a row with no counterparty", async () => {
      const view = await service.build(
        input({}, [
          bankTransaction({
            entryReference: "n",
            counterpartyName: null,
            remittance: [],
          }),
        ]),
      );
      expect(view.rows[0]).toMatchObject({ payeeText: null, payeeName: null });
      expect(payees.findByName).not.toHaveBeenCalled();
    });

    describe("with import rules", () => {
      /** A trace entry of a rule that matched and set a category. */
      const matchedTrace = (
        over: Partial<RuleTraceEntry> = {},
      ): RuleTraceEntry => ({
        ruleId: "rule-1",
        matched: true,
        applied: [{ type: "set_category" }],
        skipped: [],
        changes: { categoryId: { before: null, after: "cat-9" } },
        stopped: false,
        ...over,
      });
      const effects = (
        changes: Partial<RuleEffects["changes"]> = {},
        trace: RuleTraceEntry[] = [matchedTrace()],
      ): RuleEffects => ({
        changes: { addTagIds: [], removeTagIds: [], ...changes },
        trace,
        aiReviewRequests: [],
      });
      const labels = (
        over: Partial<RuleEffectsLabels> = {},
      ): RuleEffectsLabels => ({
        ...NO_LABELS,
        ...over,
      });
      const RULES = [{ id: "rule-1" }, { id: "rule-2" }] as TransactionRule[];

      beforeEach(() => {
        rulesApplier.loadRulesFor.mockResolvedValue(RULES);
      });

      it("loads the rules once, then plans each new row through planForRow with the facts the write would give it", async () => {
        await service.build(input());
        expect(rulesApplier.loadRulesFor).toHaveBeenCalledTimes(1);
        expect(rulesApplier.loadRulesFor).toHaveBeenCalledWith(
          manager,
          USER_ID,
          "import",
        );
        expect(rulesApplier.planForRow).toHaveBeenCalledTimes(2);
        const [m, userId, facts, rules] = rulesApplier.planForRow.mock.calls[0];
        expect(m).toBe(manager);
        expect(userId).toBe(USER_ID);
        expect(rules).toBe(RULES);
        expect(facts).toMatchObject({
          accountId: ACCOUNT_ID,
          currencyCode: "PLN",
          amount: "-50.00000000",
          isTransfer: false,
          payeeText: "Biedronka",
          description: "Groceries",
          status: "CLEARED",
          transactionDate: "2026-09-10",
          tagIds: [],
          hasSplits: false,
        });
      });

      it("loads the rules once however many rows there are", async () => {
        const many = Array.from({ length: 25 }, (_, i) =>
          bankTransaction({ entryReference: `m${i}`, amount: `${i + 1}.00` }),
        );
        await service.build(input({}, many));
        expect(rulesApplier.loadRulesFor).toHaveBeenCalledTimes(1);
        expect(rulesApplier.planForRow).toHaveBeenCalledTimes(25);
      });

      it("does not plan a duplicate, an exception or a refused row", async () => {
        ledgerHolding([KEY_R1], [KEY_R2]);
        await service.build(input());
        expect(rulesApplier.planForRow).not.toHaveBeenCalled();
      });

      it("shows the category, tags and payee the rules would set, by name", async () => {
        rulesApplier.planForRow
          .mockResolvedValueOnce(
            effects({
              categoryId: "cat-9",
              addTagIds: ["tag-1", "tag-2"],
              removeTagIds: ["tag-2"],
              payeeId: "payee-9",
            }),
          )
          .mockResolvedValueOnce(NO_EFFECTS);
        rulesApplier.labelsFor.mockResolvedValueOnce(
          labels({
            categories: { "cat-9": "Food" },
            tags: { "tag-1": "Weekly", "tag-2": "Gone" },
            payees: { "payee-9": "Biedronka S.A." },
            rules: { "rule-1": "Food rule" },
          }),
        );
        const [first, second] = (await service.build(input())).rows;
        expect(first).toMatchObject({
          categoryName: "Food",
          tagNames: ["Weekly"],
          payeeName: "Biedronka S.A.",
        });
        expect(second).toMatchObject({
          categoryName: null,
          tagNames: [],
          payeeName: "Employer",
        });
      });

      it("shows a payee a rule would create, and a category a rule clears", async () => {
        payees.findByName.mockResolvedValue({
          id: "payee-1",
          name: "Biedronka",
          defaultCategoryId: "cat-1",
          defaultCategory: { name: "Groceries" },
        } as never);
        rulesApplier.planForRow.mockResolvedValue(
          effects({ createPayee: "Shop (rule)", categoryId: null }),
        );
        const [first] = (await service.build(input())).rows;
        expect(first).toMatchObject({
          payeeName: "Shop (rule)",
          categoryName: null,
        });
        expect(first.payee).toMatchObject({
          name: "Shop (rule)",
          via: "rule",
          payeeId: null,
          aliasPattern: null,
        });
      });

      it("keeps the payee's default category when the rules leave it alone", async () => {
        payees.findByName.mockResolvedValue({
          id: "payee-1",
          name: "Biedronka",
          defaultCategoryId: "cat-1",
          defaultCategory: { name: "Groceries" },
        } as never);
        rulesApplier.planForRow.mockResolvedValue(
          effects({ addTagIds: ["t"] }),
        );
        rulesApplier.labelsFor.mockResolvedValue(
          labels({ tags: { t: "Tag" } }),
        );
        const [first] = (await service.build(input())).rows;
        expect(first).toMatchObject({
          categoryName: "Groceries",
          tagNames: ["Tag"],
        });
      });

      it("shows the default category of a payee a rule chose, as the write gives it", async () => {
        payees.findByName.mockResolvedValue({
          id: "payee-raw",
          name: "Biedronka",
          defaultCategoryId: "cat-1",
          defaultCategory: { name: "Groceries" },
        } as never);
        rulesApplier.planForRow.mockResolvedValue(
          effects({ payeeId: "payee-9" }, [
            matchedTrace({
              applied: [{ type: "set_payee" }],
              changes: { payeeId: { before: "payee-raw", after: "payee-9" } },
            }),
          ]),
        );
        rulesApplier.labelsFor.mockResolvedValue(
          labels({ payees: { "payee-9": "Biedronka S.A." } }),
        );
        payeeRepo.find.mockResolvedValue([
          {
            id: "payee-9",
            name: "Biedronka S.A.",
            defaultCategoryId: "cat-food",
            defaultCategory: { id: "cat-food", name: "Food" },
          },
        ]);
        const [first, second] = (await service.build(input())).rows;
        expect(first).toMatchObject({
          payeeName: "Biedronka S.A.",
          categoryName: "Food",
        });
        expect(second).toMatchObject({
          payeeName: "Biedronka S.A.",
          categoryName: "Food",
        });
        // Read once for the preview, in the caller's own rows, never written.
        expect(payeeRepo.find).toHaveBeenCalledTimes(1);
        expect(payeeRepo.find).toHaveBeenCalledWith(
          expect.objectContaining({
            where: expect.objectContaining({ userId: USER_ID }),
          }),
        );
        expect(writes()).toEqual([]);
      });

      it("keeps a category a rule confirmed beside the payee it chose, though the net effects show no category change", async () => {
        payees.findByName.mockResolvedValue({
          id: "payee-raw",
          name: "Biedronka",
          defaultCategoryId: "cat-1",
          defaultCategory: { name: "Groceries" },
        } as never);
        rulesApplier.planForRow.mockResolvedValue(
          effects({ payeeId: "payee-9" }, [
            matchedTrace({
              applied: [{ type: "set_payee" }],
              skipped: [{ type: "set_category", reason: "no_change" }],
              changes: { payeeId: { before: "payee-raw", after: "payee-9" } },
            }),
          ]),
        );
        rulesApplier.labelsFor.mockResolvedValue(
          labels({ payees: { "payee-9": "Biedronka S.A." } }),
        );
        payeeRepo.find.mockResolvedValue([
          {
            id: "payee-9",
            name: "Biedronka S.A.",
            defaultCategoryId: "cat-food",
            defaultCategory: { id: "cat-food", name: "Food" },
          },
        ]);
        const [first] = (await service.build(input())).rows;
        expect(first).toMatchObject({
          payeeName: "Biedronka S.A.",
          categoryName: "Groceries",
        });
        expect(payeeRepo.find).not.toHaveBeenCalled();
      });

      it("keeps what the rules left when the chosen payee has no default category, or a rule set one", async () => {
        payees.findByName.mockResolvedValue({
          id: "payee-raw",
          name: "Biedronka",
          defaultCategoryId: "cat-1",
          defaultCategory: { name: "Groceries" },
        } as never);
        rulesApplier.planForRow
          .mockResolvedValueOnce(effects({ payeeId: "payee-9" }))
          .mockResolvedValueOnce(
            effects({ payeeId: "payee-9", categoryId: "cat-9" }),
          );
        rulesApplier.labelsFor.mockResolvedValue(
          labels({ categories: { "cat-9": "Rule category" } }),
        );
        payeeRepo.find.mockResolvedValue([
          { id: "payee-9", name: "Shop", defaultCategoryId: null },
        ]);
        const [first, second] = (await service.build(input())).rows;
        expect(first.categoryName).toBe("Groceries");
        expect(second.categoryName).toBe("Rule category");
      });

      describe("the trace of each rule that matched (spec section 7b)", () => {
        it("lists the matched rules by name with what they changed, applied and skipped, and leaves the unmatched out", async () => {
          rulesApplier.planForRow.mockResolvedValueOnce(
            effects({ categoryId: "cat-9", addTagIds: ["tag-1"] }, [
              matchedTrace({
                skipped: [
                  { type: "set_payee_from_text", reason: "payee_not_found" },
                ],
              }),
              {
                ruleId: "rule-2",
                matched: false,
                applied: [],
                skipped: [],
                changes: {},
                stopped: false,
              },
              matchedTrace({
                ruleId: "rule-3",
                applied: [{ type: "add_tags" }],
                changes: { tagIds: { before: [], after: ["tag-1"] } },
                stopped: true,
              }),
            ]),
          );
          rulesApplier.labelsFor.mockResolvedValueOnce(
            labels({
              categories: { "cat-9": "Food" },
              tags: { "tag-1": "Weekly" },
              rules: { "rule-1": "Food rule", "rule-3": "Weekly rule" },
            }),
          );

          const view = await service.build(input());

          expect(view.rows[0].rules).toEqual([
            {
              ruleId: "rule-1",
              ruleName: "Food rule",
              changes: { categoryId: { before: null, after: "cat-9" } },
              applied: [{ type: "set_category" }],
              skipped: [
                { type: "set_payee_from_text", reason: "payee_not_found" },
              ],
              stopped: false,
            },
            {
              ruleId: "rule-3",
              ruleName: "Weekly rule",
              changes: { tagIds: { before: [], after: ["tag-1"] } },
              applied: [{ type: "add_tags" }],
              skipped: [],
              stopped: true,
            },
          ]);
          expect(view.rows[1].rules).toEqual([]);
          // Names for the ids the changes mention travel with the preview.
          expect(view.labels).toEqual({
            categories: { "cat-9": "Food" },
            payees: {},
            tags: { "tag-1": "Weekly" },
          });
        });

        it("asks for names only for a row where a rule matched, and merges them across rows", async () => {
          rulesApplier.planForRow
            .mockResolvedValueOnce(effects({ categoryId: "cat-9" }))
            .mockResolvedValueOnce(
              effects({}, [
                matchedTrace({
                  ruleId: "rule-2",
                  changes: { payeeId: { before: null, after: "payee-7" } },
                }),
              ]),
            );
          rulesApplier.labelsFor
            .mockResolvedValueOnce(
              labels({
                categories: { "cat-9": "Food" },
                rules: { "rule-1": "A" },
              }),
            )
            .mockResolvedValueOnce(
              labels({
                payees: { "payee-7": "Shop" },
                rules: { "rule-2": "B" },
              }),
            );
          const view = await service.build(input());
          expect(rulesApplier.labelsFor).toHaveBeenCalledTimes(2);
          expect(view.labels).toEqual({
            categories: { "cat-9": "Food" },
            payees: { "payee-7": "Shop" },
            tags: {},
          });
        });

        it("skips the name lookup when no rule matched", async () => {
          rulesApplier.planForRow.mockResolvedValue(
            effects({}, [
              {
                ruleId: "rule-1",
                matched: false,
                applied: [],
                skipped: [],
                changes: {},
                stopped: false,
              },
            ]),
          );
          const view = await service.build(input());
          expect(rulesApplier.labelsFor).not.toHaveBeenCalled();
          expect(view.rows[0].rules).toEqual([]);
        });

        it("names a rule it has no name for as null, never by its id", async () => {
          rulesApplier.planForRow.mockResolvedValueOnce(effects());
          const view = await service.build(input());
          expect(view.rows[0].rules[0].ruleName).toBeNull();
        });

        it("returns the changes as plain copies of the trace", async () => {
          const trace = matchedTrace({
            changes: {
              description: { before: "a", after: "b" },
              payeeName: { before: null, after: "Shop" },
              payeeCreated: true,
            },
          });
          rulesApplier.planForRow.mockResolvedValueOnce(effects({}, [trace]));
          const view = await service.build(input());
          expect(view.rows[0].rules[0].changes).toEqual({
            description: { before: "a", after: "b" },
            payeeName: { before: null, after: "Shop" },
            payeeCreated: true,
          });
          expect(view.rows[0].rules[0].changes).not.toBe(trace.changes);
        });
      });
    });

    it("plans no rules for a user who has none", async () => {
      await service.build(input());
      expect(rulesApplier.loadRulesFor).toHaveBeenCalledWith(
        manager,
        USER_ID,
        "import",
      );
      expect(rulesApplier.planForRow).not.toHaveBeenCalled();
      expect(rulesApplier.labelsFor).not.toHaveBeenCalled();
    });
  });

  describe("how the payee resolves (spec section 7b)", () => {
    const first = async (over: Partial<BuildBankSyncPreviewInput> = {}) =>
      (await service.build(input(over))).rows[0];

    it("is `name` for an existing payee of exactly that name, with its id", async () => {
      payees.findByName.mockResolvedValue({
        id: "payee-1",
        name: "Biedronka",
        defaultCategoryId: null,
        defaultCategory: null,
      } as never);
      expect((await first()).payee).toEqual({
        original: "Biedronka",
        name: "Biedronka",
        via: "name",
        aliasPattern: null,
        payeeId: "payee-1",
      });
      expect(payees.getAllAliases).not.toHaveBeenCalled();
    });

    it("is `alias` with the pattern that matched, the canonical name and the payee's id", async () => {
      payees.findPayeeByAlias.mockResolvedValue({
        id: "payee-2",
        name: "Biedronka S.A.",
        defaultCategoryId: null,
        defaultCategory: null,
      } as never);
      payees.getAllAliases.mockResolvedValue([
        { payeeId: "payee-9", alias: "BIED*" },
        { payeeId: "payee-2", alias: "NOPE*" },
        { payeeId: "payee-2", alias: "BIEDRONKA*" },
      ] as never);
      expect((await first()).payee).toEqual({
        original: "Biedronka",
        name: "Biedronka S.A.",
        via: "alias",
        aliasPattern: "BIEDRONKA*",
        payeeId: "payee-2",
      });
    });

    it("reads the aliases once for the whole preview", async () => {
      payees.findPayeeByAlias.mockResolvedValue({
        id: "payee-2",
        name: "Shop",
        defaultCategoryId: null,
        defaultCategory: null,
      } as never);
      payees.getAllAliases.mockResolvedValue([
        { payeeId: "payee-2", alias: "*" },
      ] as never);
      await service.build(input());
      expect(payees.getAllAliases).toHaveBeenCalledTimes(1);
    });

    it("has no pattern, and says nothing it does not know, when none of the payee's aliases matches", async () => {
      payees.findPayeeByAlias.mockResolvedValue({
        id: "payee-2",
        name: "Shop",
        defaultCategoryId: null,
        defaultCategory: null,
      } as never);
      expect((await first()).payee).toMatchObject({
        via: "alias",
        aliasPattern: null,
        payeeId: "payee-2",
      });
    });

    it("is `new` when the sync would create the payee, named after the bank's text and with no id", async () => {
      expect((await first()).payee).toEqual({
        original: "Biedronka",
        name: "Biedronka",
        via: "new",
        aliasPattern: null,
        payeeId: null,
      });
    });

    it("is `none` when the bank gave no counterparty", async () => {
      const row = (
        await service.build(
          input({}, [
            bankTransaction({
              entryReference: "n",
              counterpartyName: null,
              remittance: [],
            }),
          ]),
        )
      ).rows[0];
      expect(row.payee).toEqual({
        original: null,
        name: null,
        via: "none",
        aliasPattern: null,
        payeeId: null,
      });
    });

    it("is `rule` with the rule's payee and id when an import rule sets one, and keeps the bank's own text as the original", async () => {
      rulesApplier.loadRulesFor.mockResolvedValue([
        { id: "rule-1" },
      ] as TransactionRule[]);
      rulesApplier.planForRow.mockResolvedValue({
        changes: { addTagIds: [], removeTagIds: [], payeeId: "payee-9" },
        trace: [
          {
            ruleId: "rule-1",
            matched: true,
            applied: [{ type: "set_payee" }],
            skipped: [],
            changes: { payeeId: { before: null, after: "payee-9" } },
            stopped: false,
          },
        ],
        aiReviewRequests: [],
      });
      rulesApplier.labelsFor.mockResolvedValue({
        ...NO_LABELS,
        payees: { "payee-9": "Biedronka S.A." },
      });
      expect((await first()).payee).toEqual({
        original: "Biedronka",
        name: "Biedronka S.A.",
        via: "rule",
        aliasPattern: null,
        payeeId: "payee-9",
      });
    });

    it("is `rule` with no payee when a rule clears it", async () => {
      rulesApplier.loadRulesFor.mockResolvedValue([
        { id: "rule-1" },
      ] as TransactionRule[]);
      rulesApplier.planForRow.mockResolvedValue({
        changes: { addTagIds: [], removeTagIds: [], payeeId: null },
        trace: [
          {
            ruleId: "rule-1",
            matched: true,
            applied: [{ type: "set_payee" }],
            skipped: [],
            changes: { payeeId: { before: null, after: null } },
            stopped: false,
          },
        ],
        aiReviewRequests: [],
      });
      const row = await first();
      expect(row.payeeName).toBeNull();
      expect(row.payee).toMatchObject({
        name: null,
        via: "rule",
        payeeId: null,
      });
    });
  });

  describe("the operation-type tag (spec section 7b)", () => {
    const card = () =>
      bankTransaction({
        entryReference: "c1",
        operation: { ...NO_BANK_OPERATION, remittanceCode: "CARD-PAYMENT" },
      });

    it("shows the tag the sync would add, in the user's language, among the tags", async () => {
      const [row] = (await service.build(input({}, [card()]))).rows;
      expect(row.operationTag).toBe("pl:Card payment");
      expect(row.tagNames).toEqual(["pl:Card payment"]);
      expect(preferenceRepo.findOne).toHaveBeenCalledWith({
        where: { userId: USER_ID },
      });
    });

    it("names the tag by the profile it is given: another bank's CARD-PAYMENT is its own raw tag", async () => {
      const profile = resolveProfile("enable_banking", "PL", "Some Other Bank");
      const [row] = (await service.build(input({ profile }, [card()]))).rows;
      expect(row.operationTag).toBe("CARD-PAYMENT");
      expect(row.tagNames).toEqual(["CARD-PAYMENT"]);
    });

    it("names an unknown code after itself", async () => {
      const [row] = (
        await service.build(
          input({}, [
            bankTransaction({
              entryReference: "u1",
              operation: { ...NO_BANK_OPERATION, code: "DIRECT-DEBIT" },
            }),
          ]),
        )
      ).rows;
      expect(row.operationTag).toBe("DIRECT-DEBIT");
    });

    it("reads a bare TRANSFER by the row's direction", async () => {
      const transfer = (
        entryReference: string,
        direction: "credit" | "debit",
      ) =>
        bankTransaction({
          entryReference,
          direction,
          operation: { ...NO_BANK_OPERATION, remittanceCode: "TRANSFER" },
        });
      const rows = (
        await service.build(
          input({}, [transfer("t1", "credit"), transfer("t2", "debit")]),
        )
      ).rows;
      expect(rows.map((row) => row.operationTag)).toEqual([
        "pl:Incoming transfer",
        "pl:Outgoing transfer",
      ]);
    });

    it("shows the description the writer will write, without the line that is only the operation code", async () => {
      const wire = bankTransaction({
        entryReference: "c2",
        counterpartyName: null,
        remittance: ["SOMECITYSHOP NAME  10PL", "CARD-PAYMENT"],
        operation: { ...NO_BANK_OPERATION, remittanceCode: "CARD-PAYMENT" },
      });
      const built = input({}, [wire]);
      const [row] = (await service.build(built)).rows;
      expect(row.description).toBe("SOMECITYSHOP NAME  10PL");
      expect(row.description).toBe(built.explained.plan.planned[0].description);
    });

    it("shows no tag, and reads no tag or language, when the connection does not tag", async () => {
      const [row] = (
        await service.build(input({ tagOperationType: false }, [card()]))
      ).rows;
      expect(row.operationTag).toBeNull();
      expect(row.tagNames).toEqual([]);
      expect(preferenceRepo.findOne).not.toHaveBeenCalled();
      expect(
        manager.query.mock.calls.some((call) =>
          String(call[0]).includes("FROM tags"),
        ),
      ).toBe(false);
    });

    it("shows no tag for a row whose bank named no operation", async () => {
      const [row] = (await service.build(input())).rows;
      expect(row.operationTag).toBeNull();
    });

    it("never creates the tag: a preview writes nothing", async () => {
      await service.build(input({}, [card()]));
      for (const call of manager.query.mock.calls) {
        expect(String(call[0])).not.toMatch(/INSERT|UPDATE|DELETE/);
      }
    });

    it("gives the rules a row that already carries the tag when it exists, as the write does", async () => {
      ledgerHolding([], [], { "pl:card payment": "tag-77" });
      rulesApplier.loadRulesFor.mockResolvedValue([
        { id: "rule-1" },
      ] as TransactionRule[]);
      await service.build(input({}, [card()]));
      expect(rulesApplier.planForRow.mock.calls[0][2]).toMatchObject({
        tagIds: ["tag-77"],
      });
    });

    it("gives the rules an empty tag set when the tag does not exist yet: it has no id to name", async () => {
      rulesApplier.loadRulesFor.mockResolvedValue([
        { id: "rule-1" },
      ] as TransactionRule[]);
      await service.build(input({}, [card()]));
      expect(rulesApplier.planForRow.mock.calls[0][2]).toMatchObject({
        tagIds: [],
      });
    });

    it("drops the tag a rule removes, and does not list a tag twice", async () => {
      ledgerHolding([], [], { "pl:card payment": "tag-77" });
      rulesApplier.loadRulesFor.mockResolvedValue([
        { id: "rule-1" },
      ] as TransactionRule[]);
      const removing: RuleEffects = {
        changes: { addTagIds: [], removeTagIds: ["tag-77"] },
        trace: [
          {
            ruleId: "rule-1",
            matched: true,
            applied: [{ type: "remove_tags" }],
            skipped: [],
            changes: { tagIds: { before: ["tag-77"], after: [] } },
            stopped: false,
          },
        ],
        aiReviewRequests: [],
      };
      rulesApplier.planForRow.mockResolvedValueOnce(removing);
      rulesApplier.labelsFor.mockResolvedValue({
        ...NO_LABELS,
        tags: { "tag-77": "pl:Card payment" },
      });
      const [dropped] = (await service.build(input({}, [card()]))).rows;
      expect(dropped.tagNames).toEqual([]);

      rulesApplier.planForRow.mockResolvedValueOnce({
        changes: { addTagIds: ["tag-77"], removeTagIds: [] },
        trace: removing.trace,
        aiReviewRequests: [],
      });
      const [once] = (await service.build(input({}, [card()]))).rows;
      expect(once.tagNames).toEqual(["pl:Card payment"]);
    });
  });

  describe("exceptions and keys (spec section 7b)", () => {
    it("lists a ledger row that is an exception as `excluded`, apart from `duplicate`", async () => {
      ledgerHolding([KEY_R1], [KEY_R2]);
      const view = await service.build(input());
      expect(view.rows.map((r) => r.outcome)).toEqual([
        "duplicate",
        "excluded",
        "refused",
        "pending",
        "before_cutoff",
      ]);
      expect(view.rows[1]).toMatchObject({
        externalKey: KEY_R2,
        payeeText: "Employer",
        payee: null,
        rules: [],
      });
      expect(view.summary).toMatchObject({ new: 0, duplicate: 1, excluded: 1 });
    });

    it("does not count an exception in the balance after or in the fingerprint: it is not new", async () => {
      ledgerHolding([], [KEY_R1]);
      const view = await service.build(input());
      const planned = input().explained.plan.planned;
      expect(view.balanceAfter).toBe("2200.1234");
      expect(view.planFingerprint).toBe(planFingerprint([planned[1]]));
    });

    it.each([
      ["a duplicate", false, "duplicate"],
      ["an exception", true, "excluded"],
    ])(
      "shows a row held under a legacy key as %s, with the key the outcome calls for",
      async (_label, excluded, outcome) => {
        const [first] = input().explained.plan.planned;
        const legacyKey = first.legacyKeys?.contested as string;
        expect(legacyKey).toMatch(/^ref:r1#[0-9a-f]{64}$/);
        manager.query.mockImplementation(async (sql: string) =>
          String(sql).includes("SELECT external_key")
            ? [
                {
                  external_key: legacyKey,
                  booking_date: "2026-01-01",
                  excluded,
                },
              ]
            : [],
        );
        const view = await service.build(input());
        // An exception is taken back by the key it is stored under; a
        // duplicate keeps the planned key.
        expect(view.rows[0]).toMatchObject({
          outcome,
          externalKey: excluded ? legacyKey : first.externalKey,
        });
        expect(legacyKey).not.toBe(first.externalKey);
        expect(view.rows[1]).toMatchObject({
          outcome: "new",
          externalKey: KEY_R2,
        });
        expect(view.summary).toMatchObject({
          new: 1,
          duplicate: excluded ? 0 : 1,
          excluded: excluded ? 1 : 0,
        });
        // A held row is not new, whichever key holds it.
        expect(view.planFingerprint).toBe(
          planFingerprint([input().explained.plan.planned[1]]),
        );
      },
    );

    it("carries the key of every planned row, and none for a row it did not plan", async () => {
      const view = await service.build(input());
      expect(view.rows.map((r) => r.externalKey)).toEqual([
        KEY_R1,
        KEY_R2,
        null,
        null,
        null,
      ]);
    });

    it("asks the ledger once, for every planned key, in the caller's own account", async () => {
      await service.build(input());
      const ledgerQueries = manager.query.mock.calls.filter((call) =>
        String(call[0]).includes("SELECT external_key"),
      );
      expect(ledgerQueries).toHaveLength(1);
      expect(String(ledgerQueries[0][0])).toContain("excluded_at IS NOT NULL");
      // Each reference row asks for its own key and the two keys an earlier
      // planner gave it.
      const [, , candidates] = ledgerQueries[0][1] as [
        string,
        string,
        string[],
      ];
      const [first, second] = input().explained.plan.planned;
      expect(ledgerQueries[0][1].slice(0, 2)).toEqual([ACCOUNT_ID, USER_ID]);
      expect([...candidates].sort()).toEqual(
        [
          KEY_R1,
          first.legacyKeys?.contested,
          first.legacyKeys?.bare,
          KEY_R2,
          second.legacyKeys?.contested,
          second.legacyKeys?.bare,
        ].sort(),
      );
    });
  });

  describe("a plan that no longer describes the link", () => {
    it("is 409 when the bank account was re-linked during the fetch", async () => {
      linkRepo.findOne.mockResolvedValue(
        bankAccountRow({ accountId: "a0a0a0a0-0000-4000-8000-000000000002" }),
      );
      await expect(service.build(input())).rejects.toBeInstanceOf(
        ConflictException,
      );
    });

    it("is 409 when the link or the account is gone", async () => {
      linkRepo.findOne.mockResolvedValue(null);
      await expect(service.build(input())).rejects.toBeInstanceOf(
        ConflictException,
      );
      linkRepo.findOne.mockResolvedValue(bankAccountRow());
      accountRepo.findOne.mockResolvedValue(null);
      await expect(service.build(input())).rejects.toBeInstanceOf(
        ConflictException,
      );
    });

    it("is 409 when the cut-off changed during the fetch", async () => {
      await expect(
        service.build(input({ plannedSyncFromDate: "2026-01-01" })),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it("is 409 when the account's currency changed during the fetch", async () => {
      accountRepo.findOne.mockResolvedValue(account({ currencyCode: "EUR" }));
      await expect(service.build(input())).rejects.toBeInstanceOf(
        ConflictException,
      );
    });

    it("compares currencies case-insensitively", async () => {
      accountRepo.findOne.mockResolvedValue(account({ currencyCode: "pln" }));
      await expect(
        service.build(input({ plannedCurrencyCode: " PLN " })),
      ).resolves.toBeDefined();
    });
  });

  describe("the rule input of a row", () => {
    const BIEDRONKA = {
      id: "payee-1",
      name: "Biedronka S.A.",
      defaultCategoryId: "cat-5",
      defaultCategory: { name: "Groceries" },
    };
    const RULES = [{ id: "rule-1" }] as TransactionRule[];
    const card = () =>
      bankTransaction({
        entryReference: "c1",
        amount: "50.00",
        direction: "debit",
        counterpartyName: "Biedronka",
        operation: { ...NO_BANK_OPERATION, remittanceCode: "CARD-PAYMENT" },
      });

    it("is the exact input the new row's rules are planned over: what planForRow receives is what the row carries", async () => {
      payees.findByName.mockImplementation(async (_user, name) =>
        name === "Biedronka" ? (BIEDRONKA as never) : null,
      );
      ledgerHolding([], [], { "pl:card payment": "tag-77" });
      rulesApplier.loadRulesFor.mockResolvedValue(RULES);
      const [first, second] = (
        await service.build(
          input({}, [
            bankTransaction({
              entryReference: "r1",
              amount: "50.00",
              counterpartyName: "Biedronka",
              operation: {
                ...NO_BANK_OPERATION,
                remittanceCode: "CARD-PAYMENT",
              },
            }),
            bankTransaction({
              entryReference: "r2",
              amount: "1200.1234",
              direction: "credit",
              counterpartyName: "Employer",
            }),
          ]),
        )
      ).rows;

      expect(first.ruleInput).toEqual(rulesApplier.planForRow.mock.calls[0][2]);
      expect(second.ruleInput).toEqual(
        rulesApplier.planForRow.mock.calls[1][2],
      );
      expect(first.ruleInput).toEqual({
        accountId: ACCOUNT_ID,
        currencyCode: "PLN",
        amount: "-50.00000000",
        isTransfer: false,
        fromAccountId: null,
        toAccountId: null,
        // The payee the counterparty resolves to, with its default category.
        payeeId: "payee-1",
        payeeName: "Biedronka S.A.",
        categoryId: "cat-5",
        // The bank's raw text, which the writer hands the rules as payeeText.
        payeeText: "Biedronka",
        description: expect.any(String),
        // The operation tag is attached before the rules run, when it exists.
        tagIds: ["tag-77"],
        hasSplits: false,
        referenceNumber: null,
        transactionDate: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
        status: "CLEARED",
        hasAttachment: false,
      });
      // No payee yet: the stored name falls back to the bank's text.
      expect(second.ruleInput).toMatchObject({
        payeeId: null,
        payeeName: "Employer",
        payeeText: "Employer",
        categoryId: null,
        amount: "1200.12340000",
        tagIds: [],
      });
    });

    it("is built by the function the writer reads each stored row through", async () => {
      const [row] = (await service.build(input({}, [card()]))).rows;
      expect(row.ruleInput).toEqual(
        ruleRowInputFromStored(
          {
            accountId: ACCOUNT_ID,
            currencyCode: "PLN",
            amount: "-50.00000000",
            payeeId: null,
            payeeName: "Biedronka",
            categoryId: null,
            description: row.description,
            isSplit: false,
            isTransfer: false,
            referenceNumber: null,
            transactionDate: row.transactionDate,
            status: TransactionStatus.CLEARED,
          },
          { tagIds: [], payeeText: "Biedronka" },
        ),
      );
    });

    it("is carried by a new, an already imported and an excluded row, and by no other", async () => {
      ledgerHolding([KEY_R1], [KEY_R2]);
      const view = await service.build(input());
      expect(view.rows.map((r) => [r.outcome, r.ruleInput !== null])).toEqual([
        ["duplicate", true],
        ["excluded", true],
        ["refused", false],
        ["pending", false],
        ["before_cutoff", false],
      ]);
      ledgerHolding();
      const fresh = await service.build(input());
      expect(
        fresh.rows.slice(0, 2).map((r) => [r.outcome, r.ruleInput !== null]),
      ).toEqual([
        ["new", true],
        ["new", true],
      ]);
    });

    it("is present for a new row even when the user has no import rule", async () => {
      rulesApplier.loadRulesFor.mockResolvedValue([]);
      const [first] = (await service.build(input())).rows;
      expect(first.ruleInput).toMatchObject({ payeeText: "Biedronka" });
      expect(rulesApplier.planForRow).not.toHaveBeenCalled();
    });

    it("carries no tag id when the operation tag does not exist yet: it has no id to name", async () => {
      const [row] = (await service.build(input({}, [card()]))).rows;
      expect(row.ruleInput?.tagIds).toEqual([]);
    });

    it("carries no tag when the connection does not tag operations", async () => {
      ledgerHolding([], [], { "pl:card payment": "tag-77" });
      const [row] = (
        await service.build(input({ tagOperationType: false }, [card()]))
      ).rows;
      expect(row.ruleInput?.tagIds).toEqual([]);
    });

    it("writes nothing to build it", async () => {
      ledgerHolding([KEY_R1], [KEY_R2], { "pl:card payment": "tag-77" });
      await service.build(input());
      for (const call of manager.query.mock.calls) {
        expect(String(call[0])).not.toMatch(/INSERT|UPDATE|DELETE/);
      }
    });
  });
});
