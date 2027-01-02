import { AccountType } from "../accounts/entities/account.entity";
import { createScopedDbMocks } from "../test-helpers/scoped-db-testing";
import { addDaysYMD, todayYMD } from "../common/date-utils";
import { TransactionStatus } from "../transactions/entities/transaction.entity";
import type { DecideBankRowDescriptor } from "../ai/actions/ai-action.types";
import { BankRowDecisionsController } from "./bank-row-decisions.controller";
import { BankRowDecisionsService } from "./bank-row-decisions.service";
import * as pairs from "./bank-row-pairs";
import type { WaitingPair } from "./bank-row-pairs";

jest.mock("../common/db/scoped-db", () =>
  jest.requireActual("../test-helpers/scoped-db-testing").scopedDbMockModule(),
);

const USER = "user-1";
const ACCOUNT = "a0000000-0000-4000-8000-000000000001";
const BANK = "e0000000-0000-4000-8000-000000000001";
const ROW = "b0000000-0000-4000-8000-000000000001";
const TX = "c0000000-0000-4000-8000-000000000001";
const LOG = "f0000000-0000-4000-8000-000000000001";

const WAITING: WaitingPair = {
  row: {
    id: ROW,
    bankAccountId: BANK,
    accountId: ACCOUNT,
    accountType: AccountType.CHEQUING,
    currencyCode: "PLN",
    externalKey: "ref:1",
    transactionDate: "2026-12-10",
    amount: -50,
    payeeText: "SHOP 1",
    description: null,
    referenceNumber: "BANK-1",
  },
  existing: {
    id: TX,
    transactionDate: "2026-12-08",
    amount: -50,
    payeeName: "Shop",
    categoryName: null,
    description: null,
    referenceNumber: null,
    status: TransactionStatus.UNRECONCILED,
    isTransfer: false,
    isSplit: false,
    transferAccountName: null,
    transferAccountId: null,
    externalId: null,
  },
};

const card = (
  over: Partial<DecideBankRowDescriptor> = {},
): DecideBankRowDescriptor => ({
  type: "decide_bank_row",
  userId: USER,
  actionId: "action-1",
  expiresAt: 0,
  aiReviewRequestId: "request-1",
  waitingRowId: ROW,
  transactionId: TX,
  decision: "merge",
  expected: pairs.expectationOf(WAITING),
  ...over,
});

const logRow = (over: Record<string, unknown> = {}) => ({
  id: LOG,
  account_id: ACCOUNT,
  account_name: "Checking",
  external_key: "ref:1",
  ledger_row_id: "ledger",
  decision: "merge",
  assistant_source: "mcp",
  assistant_name: "Claude Desktop",
  transaction_id: TX,
  bank_date: addDaysYMD(todayYMD(), -5),
  bank_amount: "-50.00000000",
  currency_code: "PLN",
  bank_payee_text: "SHOP 1",
  bank_description: null,
  bank_reference: "BANK-1",
  before_date: "2026-12-08",
  before_reference: null,
  before_status: "UNRECONCILED",
  after_date: "2026-12-10",
  after_reference: "BANK-1",
  after_status: "CLEARED",
  created_at: new Date("2026-12-11T10:00:00Z"),
  undone_at: null,
  ...over,
});

describe("BankRowDecisionsService", () => {
  const { manager, dataSource } = createScopedDbMocks();
  const requests = { markBankMatchApplied: jest.fn() };
  const accounts = { recalculateCurrentBalance: jest.fn() };
  const netWorth = { triggerDebouncedRecalc: jest.fn() };
  const transactions = { rematchDeliveriesAfterCommit: jest.fn() };
  const service = new BankRowDecisionsService(
    dataSource as never,
    requests as never,
    accounts as never,
    netWorth as never,
    transactions as never,
  );
  /** What each statement answers, by a piece of its SQL; the first match wins. */
  let answers: [string, unknown[]][];
  let load: jest.SpyInstance;

  const writes = () =>
    manager.query.mock.calls
      .map(([sql]) => String(sql).trim())
      .filter((sql) => /^(INSERT|UPDATE|DELETE)/.test(sql));
  const entryNow = (over: Record<string, unknown> = {}) => [
    {
      account_id: ACCOUNT,
      has_other_legs: false,
      date: "2026-12-10",
      reference_number: "BANK-1",
      status: "CLEARED",
      ...over,
    },
  ];

  beforeEach(() => {
    jest.clearAllMocks();
    load = jest.spyOn(pairs, "loadProposedPair").mockResolvedValue(WAITING);
    answers = [
      ["SELECT b.id, b.account_id", [{ id: BANK, account_id: ACCOUNT }]],
      ["SELECT is_closed", [{ is_closed: false }]],
      ["SELECT id FROM bank_sync_waiting_rows", [{ id: ROW }]],
      ["INSERT INTO bank_sync_imported_transactions", [{ id: "ledger" }]],
      ["AS date", entryNow()],
      ["FROM bank_sync_decision_log l", [logRow()]],
      ["DELETE FROM bank_sync_imported_transactions", [{ id: "ledger" }]],
      ["AND COALESCE(identification_hash", [{ id: BANK }]],
    ];
    manager.query.mockImplementation(
      async (sql: string) =>
        answers.find(([needle]) => String(sql).includes(needle))?.[1] ?? [],
    );
    requests.markBankMatchApplied.mockResolvedValue({
      assistantSource: "mcp",
      assistantName: "Claude Desktop",
    });
  });
  const answer = (needle: string, rows: unknown[]) => {
    answers = [[needle, rows], ...answers];
  };
  afterEach(() => load.mockRestore());

  describe("apply", () => {
    it("merges under the sync's lock order, logs before and after, and refreshes after the commit", async () => {
      await expect(service.apply(USER, card())).resolves.toBe(TX);
      const locks = manager.query.mock.calls
        .map(([sql]) => String(sql))
        .filter((sql) => sql.includes("FOR UPDATE"))
        .map((sql) => /FROM (\w+)/.exec(sql)![1]);
      expect(locks).toEqual(["bank_sync_accounts", "accounts", "transactions"]);
      const log = manager.query.mock.calls.find(([sql]) =>
        String(sql).includes("INSERT INTO bank_sync_decision_log"),
      )!;
      expect(log[1]).toEqual([
        USER,
        ACCOUNT,
        "ref:1",
        "merge",
        "Claude Desktop",
        TX,
        "2026-12-10",
        -50,
        "PLN",
        "SHOP 1",
        null,
        "BANK-1",
        "2026-12-08",
        null,
        "UNRECONCILED",
        "2026-12-10",
        "BANK-1",
        "CLEARED",
        "ledger",
        "mcp",
        BANK,
      ]);
      expect(accounts.recalculateCurrentBalance).toHaveBeenCalledWith(
        USER,
        ACCOUNT,
      );
      expect(netWorth.triggerDebouncedRecalc).toHaveBeenCalledWith(
        ACCOUNT,
        USER,
      );
      expect(transactions.rematchDeliveriesAfterCommit).toHaveBeenCalledWith(
        USER,
        ["2026-12-08", "2026-12-10"],
      );
    });

    it.each([
      [{ assistantSource: "mcp", assistantName: null }, ["mcp", null]],
      [{ assistantSource: "monize", assistantName: null }, ["monize", null]],
      [{}, ["mcp", null]],
    ])(
      "logs where the proposal %j came from, not only its name",
      async (proposal, logged) => {
        requests.markBankMatchApplied.mockResolvedValue(proposal);
        await service.apply(USER, card());
        const [, params] = manager.query.mock.calls.find(([sql]) =>
          String(sql).includes("INSERT INTO bank_sync_decision_log"),
        )!;
        expect([params![19], params![4]]).toEqual(logged);
      },
    );

    it.each(["keep", "except"] as const)(
      "%s leaves the transaction and the balance alone",
      async (decision) => {
        await service.apply(USER, card({ decision }));
        expect(writes().some((sql) => /^UPDATE transactions/.test(sql))).toBe(
          false,
        );
        expect(accounts.recalculateCurrentBalance).not.toHaveBeenCalled();
        expect(netWorth.triggerDebouncedRecalc).not.toHaveBeenCalled();
      },
    );

    it.each<[string, () => void]>([
      [
        "the bank account is gone",
        () => answer("SELECT b.id, b.account_id", []),
      ],
      [
        "the row was decided first",
        () => answer("SELECT id FROM bank_sync_waiting_rows", []),
      ],
      [
        "the account is closed",
        () => answer("SELECT is_closed", [{ is_closed: true }]),
      ],
      ["the row pairs with nothing", () => load.mockResolvedValue(null)],
      [
        "the entry changed",
        () =>
          load.mockResolvedValue({
            ...WAITING,
            existing: { ...WAITING.existing, referenceNumber: "X" },
          }),
      ],
      [
        "the entry became a transfer, which a merge would not move",
        () =>
          load.mockResolvedValue({
            ...WAITING,
            existing: { ...WAITING.existing, isTransfer: true },
          }),
      ],
      [
        "the request is no longer proposed",
        () =>
          requests.markBankMatchApplied.mockRejectedValue(
            Object.assign(new Error("409"), { status: 409 }),
          ),
      ],
    ])("writes nothing when %s", async (_name, arrange) => {
      arrange();
      await expect(service.apply(USER, card())).rejects.toBeDefined();
      expect(writes()).toEqual([]);
      expect(netWorth.triggerDebouncedRecalc).not.toHaveBeenCalled();
    });

    it("refuses a merge into an entry reconciled as the card says", async () => {
      const reconciled: WaitingPair = {
        ...WAITING,
        existing: {
          ...WAITING.existing,
          status: TransactionStatus.RECONCILED,
        },
      };
      load.mockResolvedValue(reconciled);
      await expect(
        service.apply(
          USER,
          card({ expected: pairs.expectationOf(reconciled) }),
        ),
      ).rejects.toMatchObject({ status: 400 });
      expect(writes()).toEqual([]);
    });

    it("refuses, for a rollback, when a sync claimed the bank row's key first", async () => {
      answer("INSERT INTO bank_sync_imported_transactions", []);
      await expect(service.apply(USER, card())).rejects.toMatchObject({
        status: 409,
      });
      expect(
        writes().some((sql) => sql.includes("bank_sync_decision_log")),
      ).toBe(false);
    });
  });

  describe("list", () => {
    it("shows the entry before and after, without the ledger key", async () => {
      const [entry] = await service.list(USER);
      expect(entry).toMatchObject({
        id: LOG,
        decision: "merge",
        decidedAt: "2026-12-11T10:00:00.000Z",
        assistantSource: "mcp",
        assistantName: "Claude Desktop",
        accountName: "Checking",
        bank: { amount: "-50.0000", payee: "SHOP 1" },
        before: { date: "2026-12-08", status: "UNRECONCILED" },
        after: { date: "2026-12-10", status: "CLEARED" },
        undoneAt: null,
      });
      expect(JSON.stringify(entry)).not.toMatch(/ref:1|"ledger"/);
    });
  });

  describe("undo", () => {
    it("of a merge puts the entry back, releases the key and lets the row wait again", async () => {
      const undone = await service.undo(USER, LOG);
      expect(undone.waitsAgain).toBe(true);
      const restored = manager.query.mock.calls.find(([sql]) =>
        /^\s*UPDATE transactions/.test(String(sql)),
      )!;
      expect(restored[1]).toEqual([
        TX,
        USER,
        "2026-12-08",
        null,
        "UNRECONCILED",
      ]);
      expect(accounts.recalculateCurrentBalance).toHaveBeenCalled();
      expect(netWorth.triggerDebouncedRecalc).toHaveBeenCalledWith(
        ACCOUNT,
        USER,
      );
    });

    it.each(["keep", "except"])(
      "of %s releases the key and leaves the transaction alone",
      async (decision) => {
        answer("FROM bank_sync_decision_log l", [logRow({ decision })]);
        await service.undo(USER, LOG);
        expect(writes().some((sql) => /^UPDATE transactions/.test(sql))).toBe(
          false,
        );
        const release = manager.query.mock.calls.find(([sql]) =>
          String(sql).includes("DELETE FROM bank_sync_imported_transactions"),
        )!;
        expect(release[1]).toEqual(["ledger", USER, ACCOUNT]);
        expect(netWorth.triggerDebouncedRecalc).not.toHaveBeenCalled();
      },
    );

    it("of a merge into a transfer, which never moved its date, goes through", async () => {
      answer("FROM bank_sync_decision_log l", [
        logRow({ before_date: "2026-12-10" }),
      ]);
      answer("AS date", entryNow({ has_other_legs: true }));
      await expect(service.undo(USER, LOG)).resolves.toMatchObject({
        waitsAgain: true,
      });
    });

    it("lets a row wait again however old it is: a review reads back to it", async () => {
      const bank_date = addDaysYMD(todayYMD(), -400);
      answer("FROM bank_sync_decision_log l", [logRow({ bank_date })]);
      expect((await service.undo(USER, LOG)).waitsAgain).toBe(true);
      const [, stored] = manager.query.mock.calls.find(([sql]) =>
        String(sql).includes("INTO bank_sync_waiting_rows"),
      )!;
      expect([stored![1], stored![4]]).toEqual([BANK, [bank_date]]);
    });

    it("does not make a row wait when no bank account would read it", async () => {
      answer("AND COALESCE(identification_hash", []);
      expect((await service.undo(USER, LOG)).waitsAgain).toBe(false);
      expect(
        writes().some((sql) => sql.includes("INTO bank_sync_waiting_rows")),
      ).toBe(false);
    });

    it.each<[string, number, () => void]>([
      [
        "is not the user's",
        404,
        () => answer("FROM bank_sync_decision_log l", []),
      ],
      [
        "was undone already",
        409,
        () =>
          answer("FROM bank_sync_decision_log l", [
            logRow({ undone_at: new Date() }),
          ]),
      ],
      [
        "is of a closed account",
        400,
        () => answer("SELECT is_closed", [{ is_closed: true }]),
      ],
      [
        "merged a transaction deleted since",
        409,
        () =>
          answer("FROM bank_sync_decision_log l", [
            logRow({ transaction_id: null }),
          ]),
      ],
      [
        "merged a transaction reconciled since",
        409,
        () => answer("AS date", entryNow({ status: "RECONCILED" })),
      ],
      [
        "merged a transaction edited since",
        409,
        () => answer("AS date", entryNow({ date: "2026-12-11" })),
      ],
      [
        "merged a transaction moved to another account since",
        409,
        () => answer("AS date", entryNow({ account_id: "elsewhere" })),
      ],
      [
        "moved the date of a transaction that has other legs by now",
        409,
        () => answer("AS date", entryNow({ has_other_legs: true })),
      ],
      [
        "no longer holds its key",
        409,
        () => answer("DELETE FROM bank_sync_imported_transactions", []),
      ],
    ])("is refused when it %s", async (_name, status, arrange) => {
      arrange();
      await expect(service.undo(USER, LOG)).rejects.toMatchObject({ status });
      expect(writes().filter((sql) => !sql.startsWith("DELETE"))).toEqual([]);
    });
  });
});

describe("BankRowDecisionsController", () => {
  it("lists and undoes for the signed-in user", async () => {
    const decisions = {
      list: jest.fn().mockResolvedValue(["entry"]),
      undo: jest.fn().mockResolvedValue("undone"),
    };
    const controller = new BankRowDecisionsController(decisions as never);
    const req = { user: { id: USER } };
    await expect(controller.list(req)).resolves.toEqual(["entry"]);
    await expect(controller.undo(req, LOG)).resolves.toBe("undone");
    expect(decisions.list).toHaveBeenCalledWith(USER);
    expect(decisions.undo).toHaveBeenCalledWith(USER, LOG);
  });
});
