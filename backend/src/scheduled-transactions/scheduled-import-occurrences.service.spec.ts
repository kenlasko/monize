import type { DataSource } from "typeorm";
import { Account } from "../accounts/entities/account.entity";
import { Category } from "../categories/entities/category.entity";
import { PayrollDeductionRule } from "../payroll-deductions/entities/payroll-deduction-rule.entity";
import { createScopedDbMocks } from "../test-helpers/scoped-db-testing";
import { ScheduledTransactionOverride } from "./entities/scheduled-transaction-override.entity";
import { ScheduledTransaction } from "./entities/scheduled-transaction.entity";
import {
  NO_IMPORT_OCCURRENCES,
  ScheduledImportOccurrencesService,
} from "./scheduled-import-occurrences.service";

const mockCaps = jest.fn();
jest.mock("../payroll-deductions/payroll-deduction-cap", () => ({
  applyPayrollDeductionCaps: (...args: unknown[]) => mockCaps(...args),
  loadPooledPeerRules: jest.fn().mockResolvedValue([]),
}));

jest.mock("../common/db/scoped-db", () =>
  jest.requireActual("../test-helpers/scoped-db-testing").scopedDbMockModule(),
);

const USER = "user-1";
const ACCOUNT = { id: "acct-1", currencyCode: "USD", moneyDecimals: 4 };
const FEB = "2026-02-01";
const MAR = "2026-03-01";
const THROUGH = "2026-03-08";

const split = (id: string, amount: number, fields: object = {}) => ({
  id,
  kind: "category",
  categoryId: `cat-${id}`,
  transferAccountId: null,
  investmentAction: null,
  memo: null,
  amount,
  ...fields,
});
const schedule = (fields: object = {}) =>
  ({
    id: "sched-1",
    userId: USER,
    accountId: ACCOUNT.id,
    name: "Rent",
    payeeId: "payee-1",
    payee: { name: "Oakwood" },
    payeeName: null,
    amount: -1500,
    currencyCode: "USD",
    originalCurrencyCode: null,
    frequency: "MONTHLY",
    nextDueDate: FEB,
    startDate: FEB,
    endDate: null,
    occurrencesRemaining: null,
    isActive: true,
    isTransfer: false,
    isSplit: false,
    isInvestment: false,
    amountIsEstimated: false,
    transferAccountId: null,
    transferAccount: null,
    splits: [],
    updatedAt: new Date("2026-01-01T00:00:00Z"),
    ...fields,
  }) as unknown as ScheduledTransaction;
const slot = (date: string, fields: object = {}) => ({
  scheduledTransactionId: "sched-1",
  originalDate: date,
  dueDate: date,
  overrideId: null,
  amount: -1500,
  estimated: false,
  isSplit: false,
  categoryId: "cat-rent",
  ...fields,
});

describe("ScheduledImportOccurrencesService (docs/specs/import-scheduled-match.md)", () => {
  let schedules: ScheduledTransaction[];
  let overrides: object[];
  let loans: object[];
  let lineAccounts: object[];
  let slots: object[];
  let deductionRules: object[];
  let expand: jest.Mock;
  let loanService: {
    projectOccurrenceLineAmounts: jest.Mock;
    bookTemplateAtMinorUnit: jest.Mock;
  };
  let scheduleFind: jest.Mock;
  let query: jest.Mock;
  let manager: ReturnType<typeof createScopedDbMocks>["manager"];
  let service: ScheduledImportOccurrencesService;

  beforeEach(() => {
    schedules = [schedule()];
    overrides = [];
    loans = [];
    lineAccounts = [{ id: "loan-1", name: "Loan", isClosed: false }];
    slots = [slot(FEB), slot(MAR)];
    deductionRules = [];
    expand = jest.fn(async () => slots);
    loanService = {
      projectOccurrenceLineAmounts: jest.fn().mockResolvedValue(null),
      bookTemplateAtMinorUnit: jest.fn(
        async (_s: unknown, own: { id: string; amount: number }[]) => ({
          amountsBySplitId: new Map(own.map((s) => [s.id, s.amount])),
        }),
      ),
    };
    scheduleFind = jest.fn(async () => schedules);
    const scoped = createScopedDbMocks([
      [ScheduledTransaction, { find: scheduleFind }],
      [ScheduledTransactionOverride, { find: jest.fn(async () => overrides) }],
      [
        Account,
        {
          find: jest.fn(async () => [...loans, ...lineAccounts]),
        },
      ],
      [
        Category,
        {
          find: jest.fn(async () => [
            { id: "cat-rent", name: "Rent" },
            { id: "cat-interest", name: "Interest" },
          ]),
        },
      ],
      [PayrollDeductionRule, { find: jest.fn(async () => deductionRules) }],
    ]);
    manager = scoped.manager;
    query = manager.query.mockResolvedValue([]);
    service = new ScheduledImportOccurrencesService(
      scoped.dataSource as unknown as DataSource,
      { expand } as never,
      loanService as never,
    );
  });

  const list = (settled: string[] = []) =>
    service.list(USER, ACCOUNT, THROUGH, new Set(settled));

  it("reads the account's active schedules in its own currency, trades left out", async () => {
    const answer = await list();
    expect(scheduleFind.mock.calls[0][0].where).toEqual({
      userId: USER,
      accountId: ACCOUNT.id,
      currencyCode: "USD",
      isActive: true,
      isInvestment: false,
    });
    expect(answer.occurrences).toEqual([
      expect.objectContaining({
        scheduledTransactionId: "sched-1",
        payeeName: "Oakwood",
        occurrenceDate: FEB,
        amount: -1500,
        windowDays: 7,
        categoryName: "Rent",
        lines: null,
      }),
      expect.objectContaining({ occurrenceDate: MAR }),
    ]);
    expect([...answer.fingerprints.keys()]).toEqual(["sched-1"]);
  });

  it.each<[string, object]>([
    [
      "a split with an investment line",
      { isSplit: true, splits: [split("a", -1, { kind: "investment" })] },
    ],
    [
      "a split in a foreign currency",
      { isSplit: true, originalCurrencyCode: "EUR", splits: [split("a", -1)] },
    ],
    [
      "an estimated bill in a foreign currency",
      { amountIsEstimated: true, originalCurrencyCode: "EUR" },
    ],
    [
      "a transfer to another person's account",
      {
        isTransfer: true,
        transferAccountId: "x",
        transferAccount: { userId: "user-2", name: "Theirs" },
      },
    ],
    [
      "a transfer to a closed account",
      {
        isTransfer: true,
        transferAccountId: "x",
        transferAccount: { userId: USER, name: "Old savings", isClosed: true },
      },
    ],
  ])("leaves out %s", async (_name, fields) => {
    schedules = [schedule(fields)];
    await expect(list()).resolves.toBe(NO_IMPORT_OCCURRENCES);
    expect(expand).not.toHaveBeenCalled();
  });

  it("leaves a loan's payment to the import rule that settles it", async () => {
    loans = [{ id: "loan-1", scheduledTransactionId: "sched-1" }];
    expect((await list(["loan-1"])).occurrences).toEqual([]);
    expect((await list()).occurrences).toHaveLength(2);
  });

  it("prices nothing for a schedule not due in the window", async () => {
    schedules = [schedule({ nextDueDate: "2026-06-01" })];
    expect((await list()).occurrences).toEqual([]);
    expect(expand).not.toHaveBeenCalled();
  });

  it("reaches as far as an occurrence moved past the window, which posts first", async () => {
    overrides = [
      {
        id: "o-1",
        scheduledTransactionId: "sched-1",
        originalDate: FEB,
        overrideDate: "2026-04-15",
        amount: null,
        isSplit: null,
        splits: null,
      },
    ];
    slots = [
      slot(MAR),
      slot(FEB, { dueDate: "2026-04-15", overrideId: "o-1" }),
    ];
    const answer = await list();
    expect(expand.mock.calls[0][2]).toEqual({ through: "2026-04-15" });
    expect(answer.occurrences.map((o) => o.occurrenceDate)).toEqual([FEB, MAR]);
  });

  it("reaches over the occurrences ahead of a later one moved into the window", async () => {
    schedules = [schedule({ nextDueDate: MAR })];
    overrides = [
      {
        id: "o-1",
        scheduledTransactionId: "sched-1",
        originalDate: "2026-04-01",
        overrideDate: "2026-02-20",
      },
    ];
    slots = [
      slot("2026-04-01", { dueDate: "2026-02-20", overrideId: "o-1" }),
      slot(MAR),
    ];
    const answer = await service.list(
      USER,
      ACCOUNT,
      "2026-02-27",
      new Set<string>(),
    );
    expect(expand.mock.calls[0][2]).toEqual({ through: "2026-04-01" });
    expect(answer.occurrences.map((o) => o.occurrenceDate)).toEqual([
      MAR,
      "2026-04-01",
    ]);
  });

  it("passes over an occurrence a settlement rule already claimed", async () => {
    slots = [slot(FEB), slot(MAR), slot("2026-04-01")];
    query.mockResolvedValue([{ id: "sched-1", d: MAR }]);
    const answer = await list();
    expect(answer.occurrences.map((o) => o.occurrenceDate)).toEqual([
      FEB,
      "2026-04-01",
    ]);
  });

  it("states a transfer as money leaving the account", async () => {
    schedules = [
      schedule({
        isTransfer: true,
        amount: 200,
        transferAccountId: "acct-2",
        transferAccount: { userId: USER, name: "Savings" },
      }),
    ];
    slots = [slot(FEB, { amount: 200 })];
    const [found] = (await list()).occurrences;
    expect(found).toMatchObject({
      amount: -200,
      transferAccountId: "acct-2",
      transferAccountName: "Savings",
    });
  });

  it("keeps an occurrence of unknown amount in its place, without an amount", async () => {
    slots = [slot(FEB, { amount: null }), slot(MAR)];
    expect((await list()).occurrences.map((o) => o.amount)).toEqual([
      null,
      -1500,
    ]);
  });

  describe("the lines of a split", () => {
    const splits = [
      split("principal", -600, {
        kind: "transfer",
        categoryId: null,
        transferAccountId: "loan-1",
      }),
      split("interest", -400),
    ];
    beforeEach(() => {
      schedules = [schedule({ isSplit: true, splits })];
      slots = [
        slot(FEB, { isSplit: true, amount: -1000 }),
        slot(MAR, { isSplit: true, amount: -1000 }),
      ];
    });

    it("are the template's in the currency's smallest unit, with their names", async () => {
      const [found] = (await list()).occurrences;
      expect(found.amount).toBe(-1000);
      expect(found.lines).toEqual([
        expect.objectContaining({
          id: "principal",
          transferAccountName: "Loan",
          amount: -600,
        }),
        expect.objectContaining({
          id: "interest",
          categoryName: "Interest",
          amount: -400,
        }),
      ]);
    });

    it.each([
      ["closed", { id: "loan-1", name: "Loan", isClosed: true }],
      ["another person's", null],
    ])(
      "keep the occurrence without an amount when one pays an account that is %s",
      async (_name, account) => {
        lineAccounts = account ? [account] : [];
        expect((await list()).occurrences.map((o) => o.amount)).toEqual([
          null,
          null,
        ]);
      },
    );

    it("are a loan bill's projected ones; an occurrence it cannot divide is unknown", async () => {
      loanService.projectOccurrenceLineAmounts.mockResolvedValue(
        new Map([
          [
            FEB,
            new Map([
              ["principal", -610],
              ["interest", -390],
            ]),
          ],
        ]),
      );
      const found = (await list()).occurrences;
      expect(loanService.projectOccurrenceLineAmounts).toHaveBeenCalledWith(
        USER,
        "sched-1",
        2,
      );
      expect(found[0].lines!.map((l) => l.amount)).toEqual([-610, -390]);
      expect(found[1]).toMatchObject({ amount: null, lines: null });
      expect(loanService.bookTemplateAtMinorUnit).not.toHaveBeenCalled();
    });

    it("are an override's own when it has them, and unknown when one is a trade", async () => {
      const override = {
        id: "o-1",
        scheduledTransactionId: "sched-1",
        originalDate: FEB,
        overrideDate: FEB,
        amount: -1100,
        isSplit: true,
        splits: [
          { id: "own", categoryId: "cat-rent", amount: -1000 },
          { categoryId: "cat-interest", amount: -100 },
        ] as object[],
      };
      overrides = [override];
      slots = [slot(FEB, { isSplit: true, amount: -1100, overrideId: "o-1" })];
      const [found] = (await list()).occurrences;
      expect(found.amount).toBe(-1100);
      expect(found.lines!.map((l) => [l.id, l.amount])).toEqual([
        ["own", -1000],
        ["line-1", -100],
      ]);

      override.splits = [{ id: "t", amount: -1100, investment: {} }];
      expect((await list()).occurrences[0]).toMatchObject({
        amount: null,
        lines: null,
      });
    });

    it("hold a deduction to the maximum of the year the bank paid in", async () => {
      deductionRules = [
        { categoryId: "cat-interest", resetDate: "2026-01-01" },
      ];
      mockCaps.mockImplementation(
        async (
          _m,
          _user,
          _rules,
          _currency,
          date: string,
          lines: object[],
        ) => ({
          splits: lines.map((l) =>
            (l as { id: string }).id === "interest" && date < FEB
              ? { ...l, amount: 0 }
              : l,
          ),
        }),
      );
      const answer = await list();
      const [due] = answer.occurrences;
      expect(due.amount).toBe(-1000);
      const paid = await answer.paidOn(due, "2026-01-31", []);
      expect(paid.amount).toBe(-600);
      expect(paid.lines!.map((l) => [l.id, l.categoryName, l.amount])).toEqual([
        ["principal", null, -600],
        ["interest", "Interest", 0],
      ]);
      await expect(answer.paidOn(due, FEB, [])).resolves.toBe(due);
    });

    it("leave a deduction what the occurrences paid before it in the year take", async () => {
      deductionRules = [
        { categoryId: "cat-interest", resetDate: "2026-01-01" },
      ];
      mockCaps.mockImplementation(
        async (...args: [never, never, never, never, string, object[]]) => ({
          splits: args[5].map((l, index) => ({ ...l, amount: -index })),
        }),
      );
      const answer = await list();
      const [feb, mar] = answer.occurrences;
      const paid = await answer.paidOn(mar, MAR, [
        { occurrence: feb, date: "2025-12-31" },
        { occurrence: feb, date: FEB },
      ]);
      // Only February's deduction line of the same year goes first.
      expect(
        mockCaps.mock.lastCall[5].map((l: { id: string }) => l.id),
      ).toEqual(["interest", "principal", "interest"]);
      expect(paid.lines!.map((l) => l.amount)).toEqual([-1, -2]);
    });

    it("add up to an amount an override states without lines of its own only with a difference", async () => {
      overrides = [
        {
          id: "o-1",
          scheduledTransactionId: "sched-1",
          originalDate: FEB,
          overrideDate: FEB,
          amount: -1050,
          isSplit: null,
          splits: null,
        },
      ];
      slots = [slot(FEB, { isSplit: true, amount: -1050, overrideId: "o-1" })];
      const [found] = (await list()).occurrences;
      expect(found.amount).toBe(-1050);
      expect(found.lines!.map((l) => l.amount)).toEqual([-600, -400]);
    });
  });

  describe("stillAsRead", () => {
    const read = async () => (await list()).fingerprints;

    it("locks the schedules, and finds them as they were", async () => {
      const fingerprints = await read();
      await expect(
        service.stillAsRead(manager as never, USER, fingerprints),
      ).resolves.toBe(true);
      // The first query is the listing's own, of the claimed slots.
      expect(query.mock.calls[1][0]).toMatch(/ORDER BY id\s+FOR UPDATE/);
      expect(query.mock.calls[1][1]).toEqual([["sched-1"], USER]);
    });

    it("queues on the payroll categories right after the schedules, before any account", async () => {
      const fingerprints = await read();
      deductionRules = [{ categoryId: "cat-b" }, { categoryId: "cat-a" }];
      query.mockClear();
      await service.stillAsRead(manager as never, USER, fingerprints);
      expect(query.mock.calls[0][0]).toContain("FOR UPDATE");
      expect(
        query.mock.calls
          .slice(1)
          .filter(([sql]) => String(sql).includes("pg_advisory_xact_lock"))
          .map(([, params]) => params),
      ).toEqual([
        [9, `${USER}:cat-a`],
        [9, `${USER}:cat-b`],
      ]);
    });

    it("locks nothing when nothing was confirmed", async () => {
      await expect(
        service.stillAsRead(manager as never, USER, new Map()),
      ).resolves.toBe(true);
      expect(query).not.toHaveBeenCalled();
    });

    it.each<[string, () => void]>([
      ["posted", () => (schedules = [schedule({ nextDueDate: MAR })])],
      [
        "edited",
        () =>
          (schedules = [
            schedule({ updatedAt: new Date("2026-01-02T00:00:00Z") }),
          ]),
      ],
      [
        "given another line",
        () => (schedules = [schedule({ splits: [split("a", -1)] })]),
      ],
      ["deleted", () => (schedules = [])],
      [
        "given an override",
        () =>
          (overrides = [
            {
              id: "o-1",
              scheduledTransactionId: "sched-1",
              originalDate: FEB,
              overrideDate: MAR,
            },
          ]),
      ],
      [
        "settled by a rule",
        () => query.mockResolvedValue([{ id: "sched-1", d: MAR }]),
      ],
    ])("says no when a schedule was %s since", async (_name, change) => {
      const fingerprints = await read();
      change();
      await expect(
        service.stillAsRead(manager as never, USER, fingerprints),
      ).resolves.toBe(false);
    });
  });
});
