import type { DataSource } from "typeorm";
import { PayeeAlias } from "../payees/entities/payee-alias.entity";
import { addDaysYMD, todayYMD } from "../common/date-utils";
import type { ImportOccurrence } from "../scheduled-transactions/scheduled-import-occurrences.service";
import { createScopedDbMocks } from "../test-helpers/scoped-db-testing";
import type { ImportContext } from "./import-context";
import type { ImportScheduledPostDto } from "./dto/import.dto";
import {
  ImportDuplicateDecisionRefusedException,
  ImportDuplicatesChangedException,
} from "./import-duplicates";
import {
  assertEarlierPosted,
  defaultDifferenceLineId,
  ImportScheduledMatchService,
  NO_SCHEDULED_POSTS,
  SCHEDULED_MATCH_HORIZON_DAYS,
  type ScheduledPostPlan,
  type ScheduledPostPlans,
} from "./import-scheduled-match.service";
import type { QifTransaction } from "./qif-parser";
import type { ScheduledMatchCandidate } from "./scheduled-match-rows";

jest.mock("../common/db/scoped-db", () =>
  jest.requireActual("../test-helpers/scoped-db-testing").scopedDbMockModule(),
);

const USER = "user-1";
const ACCOUNT = { id: "acct-1", currencyCode: "USD", moneyDecimals: 4 };
const RENT = "sched-rent";
const FEB = "2026-02-01";
const MAR = "2026-03-01";

const line = (
  id: string,
  amount: number,
  transferAccountId: string | null = null,
) => ({
  id,
  categoryId: transferAccountId ? null : `cat-${id}`,
  categoryName: transferAccountId ? null : id,
  transferAccountId,
  transferAccountName: transferAccountId,
  memo: null,
  amount,
});
const LINES = [line("principal", -600, "loan"), line("interest", -400)];

const occurrence = (
  date: string,
  overrides: Partial<ImportOccurrence> = {},
): ImportOccurrence => ({
  scheduledTransactionId: RENT,
  name: "Mortgage",
  payeeId: null,
  payeeName: null,
  occurrenceDate: date,
  dueDate: date,
  overrideId: null,
  amount: -1000,
  estimated: false,
  windowDays: 7,
  categoryId: null,
  categoryName: null,
  transferAccountId: null,
  transferAccountName: null,
  lines: LINES,
  ...overrides,
});

/** Every row, none naming an account. */
const all = (rows: readonly unknown[]) =>
  rows.map((_row, row) => ({ row, paysInto: null }));

const fileRow = (date: string, amount: number, payee = "Mortgage") =>
  ({ date, amount, payee, memo: "", number: "77" }) as QifTransaction;

describe("ImportScheduledMatchService (INV-IMPORT-010)", () => {
  let listed: ImportOccurrence[];
  let rules: unknown[];
  let occurrences: { list: jest.Mock; stillAsRead: jest.Mock };
  let scheduled: {
    post: jest.Mock;
    prepareBankRowTransfer: jest.Mock;
    prewarmBankRowSplit: jest.Mock;
  };
  let paidOn: jest.Mock;
  let service: ImportScheduledMatchService;

  beforeEach(() => {
    listed = [occurrence(FEB), occurrence(MAR)];
    rules = [];
    paidOn = jest.fn(async (o: ImportOccurrence) => o);
    occurrences = {
      list: jest.fn(async () => ({
        occurrences: listed,
        fingerprints: new Map([
          [RENT, "rent as read"],
          ["sched-other", "other as read"],
        ]),
        paidOn,
      })),
      stillAsRead: jest.fn().mockResolvedValue(true),
    };
    scheduled = {
      post: jest.fn().mockResolvedValue(null),
      prepareBankRowTransfer: jest.fn().mockResolvedValue({ prepared: true }),
      prewarmBankRowSplit: jest.fn().mockResolvedValue(undefined),
    };
    const { dataSource } = createScopedDbMocks([
      [PayeeAlias, { find: jest.fn().mockResolvedValue([]) }],
    ]);
    service = new ImportScheduledMatchService(
      dataSource as unknown as DataSource,
      { loadRulesFor: jest.fn(async () => rules) } as never,
      occurrences as never,
      scheduled as never,
    );
  });

  const post = (
    row: number,
    date: string,
    overrides: Partial<ImportScheduledPostDto> = {},
  ): ImportScheduledPostDto => ({
    row,
    scheduledTransactionId: RENT,
    occurrenceDate: date,
    lines: [
      { id: "principal", amount: -600 },
      { id: "interest", amount: -400 },
    ],
    ...overrides,
  });
  const plan = (
    posts: ImportScheduledPostDto[],
    rows = [fileRow(FEB, -1000), fileRow(MAR, -1000)],
    comparable: ScheduledMatchCandidate[] = all(rows),
  ): Promise<ScheduledPostPlans> =>
    service.plan(USER, ACCOUNT, rows, comparable, posts);

  describe("review", () => {
    it("shows a match with its lines and the line a difference goes on", async () => {
      const answer = await service.review(
        USER,
        ACCOUNT,
        [fileRow(FEB, -1010)],
        all([0]),
      );
      expect(answer.scheduledBlocked).toEqual([]);
      expect(answer.scheduledMatches).toEqual([
        {
          row: 0,
          transactionDate: FEB,
          amount: -1010,
          payee: "Mortgage",
          memo: null,
          referenceNumber: "77",
          exact: false,
          scheduled: expect.objectContaining({
            scheduledTransactionId: RENT,
            occurrenceDate: FEB,
            amount: -1000,
            differenceLineId: "interest",
            transferAccountIds: ["loan"],
            lines: [
              expect.objectContaining({ id: "principal", amount: -600 }),
              expect.objectContaining({ id: "interest", amount: -400 }),
            ],
          }),
        },
      ]);
    });

    it("names the occurrence that has to be posted or skipped first", async () => {
      const answer = await service.review(
        USER,
        ACCOUNT,
        [fileRow(MAR, -1000)],
        all([0]),
      );
      expect(answer.scheduledMatches).toEqual([]);
      expect(answer.scheduledBlocked).toEqual([
        expect.objectContaining({
          row: 0,
          name: "Mortgage",
          dueDate: MAR,
          blockedByDueDate: FEB,
        }),
      ]);
    });

    it("asks for no schedule when no row is left to compare", async () => {
      await expect(
        service.review(USER, ACCOUNT, [fileRow(FEB, -1000)], []),
      ).resolves.toEqual({ scheduledMatches: [], scheduledBlocked: [] });
      expect(occurrences.list).not.toHaveBeenCalled();
    });

    it("looks a week past the last row, and leaves the loans an import rule settles to the rule", async () => {
      rules = [
        {
          actions: [
            { type: "settle_loan_installment", loanAccountId: "loan-9" },
            { type: "set_category", categoryId: "c" },
          ],
        },
      ];
      await service.review(
        USER,
        ACCOUNT,
        [fileRow(MAR, -1000), fileRow(FEB, -1000)],
        all([0, 1]),
      );
      expect(occurrences.list).toHaveBeenCalledWith(
        USER,
        ACCOUNT,
        "2026-03-08",
        new Set(["loan-9"]),
      );
    });
  });

  it("looks no further than a year ahead for a row with a mistyped year", async () => {
    await service.review(
      USER,
      ACCOUNT,
      [fileRow(FEB, -1000), fileRow("9999-12-31", -5)],
      all([0, 1]),
    );
    expect(occurrences.list.mock.calls[0][2]).toBe(
      addDaysYMD(todayYMD(), SCHEDULED_MATCH_HORIZON_DAYS),
    );
  });

  it("shows and holds the lines as the day the bank paid would post them", async () => {
    const paid = [line("principal", -600, "loan"), line("interest", -390)];
    paidOn.mockImplementation(async (o: ImportOccurrence) => ({
      ...o,
      amount: -990,
      lines: paid,
    }));
    const rows = [fileRow("2026-01-31", -1000)];
    const { scheduledMatches } = await service.review(
      USER,
      ACCOUNT,
      rows,
      all(rows),
    );
    expect(paidOn).toHaveBeenCalledWith(listed[0], "2026-01-31", []);
    expect(scheduledMatches[0].scheduled).toMatchObject({
      amount: -990,
      lines: [{ amount: -600 }, { amount: -390 }],
    });
    const plans = await plan([post(0, FEB)], rows);
    expect(plans.byRow.get(0)!.occurrence.amount).toBe(-990);
  });

  it("prices a later occurrence after the earlier ones, and calls it exact only at the amount it posts", async () => {
    paidOn.mockImplementation(
      async (o: ImportOccurrence, _date: string, earlier: unknown[]) =>
        earlier.length > 0 ? { ...o, amount: -950 } : o,
    );
    const rows = [fileRow(MAR, -1000), fileRow(FEB, -1000)];
    const { scheduledMatches } = await service.review(
      USER,
      ACCOUNT,
      rows,
      all(rows),
    );
    expect(paidOn).toHaveBeenLastCalledWith(listed[1], MAR, [
      { occurrence: listed[0], date: FEB },
    ]);
    expect(
      scheduledMatches.map((m) => [m.row, m.exact, m.scheduled.amount]),
    ).toEqual([
      [0, false, -950],
      [1, true, -1000],
    ]);
  });

  describe("a possible duplicate offered to the schedules (spec section 3)", () => {
    const paired = [{ row: 0, paysInto: null, closerThanDays: 7 }];

    it("is reported blocked by nothing: it stays a possible duplicate", async () => {
      const rows = [fileRow(MAR, -1000)];
      const ordinary = await service.review(USER, ACCOUNT, rows, all(rows));
      expect(ordinary.scheduledBlocked).toHaveLength(1);
      const answer = await service.review(USER, ACCOUNT, rows, paired);
      expect(answer).toEqual({ scheduledMatches: [], scheduledBlocked: [] });
    });

    it("is taken from the duplicates when it matches, confirmed or not", async () => {
      const rows = [fileRow("2026-02-03", -1000)];
      const plans = await plan([], rows, paired);
      expect(plans.byRow.size).toBe(0);
      expect([...plans.takenFromDuplicates]).toEqual([[0, 2]]);
    });

    it("is not taken when the occurrence is no nearer", async () => {
      const rows = [fileRow("2026-02-03", -1000)];
      const plans = await plan([], rows, [
        { row: 0, paysInto: null, closerThanDays: 2 },
      ]);
      expect(plans.takenFromDuplicates.size).toBe(0);
    });
  });

  describe("plan", () => {
    it("resolves the rates of a split's transfer lines before the import writes", async () => {
      await plan([post(0, FEB)], [fileRow("2026-02-02", -1000)]);
      expect(scheduled.prewarmBankRowSplit).toHaveBeenCalledWith(
        USER,
        "acct-1",
        LINES,
        "2026-02-02",
      );
    });

    it("reads nothing when nothing was confirmed", async () => {
      await expect(plan([])).resolves.toBe(NO_SCHEDULED_POSTS);
      expect(occurrences.list).not.toHaveBeenCalled();
    });

    it("keeps the reviewed lines, and only the confirmed schedules' fingerprints", async () => {
      const plans = await plan([post(0, FEB), post(1, MAR)]);
      expect([...plans.byRow.keys()]).toEqual([0, 1]);
      expect(plans.byRow.get(0)!.lineAmounts).toEqual(
        new Map([
          ["principal", -600],
          ["interest", -400],
        ]),
      );
      expect([...plans.fingerprints]).toEqual([[RENT, "rent as read"]]);
    });

    it.each<[string, () => ImportScheduledPostDto[]]>([
      ["a row that matches another occurrence", () => [post(0, MAR)]],
      [
        "another schedule",
        () => [post(0, FEB, { scheduledTransactionId: "sched-other" })],
      ],
      ["an override that is gone", () => [post(0, FEB, { overrideId: "o-1" })]],
      ["a row the file does not have", () => [post(9, FEB)]],
    ])("refuses %s with 409", async (_name, posts) => {
      await expect(plan(posts())).rejects.toBeInstanceOf(
        ImportDuplicatesChangedException,
      );
    });

    it("refuses with 409 a row that is a possible duplicate by now", async () => {
      await expect(
        plan([post(0, FEB)], [fileRow(FEB, -1000)], []),
      ).rejects.toBeInstanceOf(ImportDuplicatesChangedException);
    });

    it.each<[string, () => ImportScheduledPostDto[]]>([
      ["a repeated row", () => [post(0, FEB), post(0, FEB)]],
      ["a later occurrence without the earlier one", () => [post(1, MAR)]],
      ["no lines for a split", () => [post(0, FEB, { lines: undefined })]],
      [
        "a line that is not the occurrence's",
        () => [
          post(0, FEB, {
            lines: [
              { id: "principal", amount: -600 },
              { id: "fees", amount: -400 },
            ],
          }),
        ],
      ],
      [
        "a repeated line",
        () => [
          post(0, FEB, {
            lines: [
              { id: "principal", amount: -600 },
              { id: "principal", amount: -400 },
            ],
          }),
        ],
      ],
      [
        "lines that do not add up to the bank's amount",
        () => [
          post(0, FEB, {
            lines: [
              { id: "principal", amount: -600 },
              { id: "interest", amount: -400.01 },
            ],
          }),
        ],
      ],
    ])("refuses %s with 400", async (_name, posts) => {
      await expect(plan(posts())).rejects.toBeInstanceOf(
        ImportDuplicateDecisionRefusedException,
      );
    });

    it("refuses lines for an occurrence that has none", async () => {
      listed = [occurrence(FEB, { lines: null })];
      await expect(plan([post(0, FEB)])).rejects.toBeInstanceOf(
        ImportDuplicateDecisionRefusedException,
      );
      const plans = await plan([post(0, FEB, { lines: undefined })]);
      expect(plans.byRow.get(0)!.lineAmounts).toBeNull();
    });

    it("prepares a transfer at the bank's date and amount", async () => {
      listed = [occurrence(FEB, { lines: null, transferAccountId: "savings" })];
      const plans = await plan(
        [post(0, FEB, { lines: undefined })],
        [fileRow("2026-02-02", -1010)],
      );
      expect(scheduled.prepareBankRowTransfer).toHaveBeenCalledWith(USER, {
        fromAccountId: "acct-1",
        toAccountId: "savings",
        amount: 1010,
        transactionDate: "2026-02-02",
      });
      expect(plans.byRow.get(0)!.preparedTransfer).toEqual({ prepared: true });
    });
  });

  it("refuses with 409 a schedule that is not as it was read", async () => {
    const plans = await plan([post(0, FEB)]);
    await expect(
      service.lockAndVerify({} as never, USER, plans),
    ).resolves.toBeUndefined();
    occurrences.stillAsRead.mockResolvedValue(false);
    await expect(
      service.lockAndVerify({} as never, USER, plans),
    ).rejects.toBeInstanceOf(ImportDuplicatesChangedException);
  });

  describe("post", () => {
    const context = (held: string[] = []) =>
      ({
        userId: USER,
        heldExternalIds: new Map(held.map((key) => [key, {}])),
        dateCounters: new Map(),
        accountMap: new Map(),
        transferDupCounts: new Map(),
      }) as unknown as ImportContext;
    const row = { ...fileRow("2026-02-02", -1000), fitId: "bank-1" };

    it("posts the pinned occurrence at the bank's date, amount and reference", async () => {
      const plans = await plan([post(0, FEB)]);
      const ctx = context();
      const left = await service.post(ctx, plans.byRow.get(0)!, row);
      const [userId, id, dto, options] = scheduled.post.mock.calls[0];
      expect([userId, id]).toEqual([USER, RENT]);
      expect(dto).toEqual({
        transactionDate: "2026-02-02",
        amount: -1000,
        referenceNumber: "77",
      });
      expect(options).toMatchObject({
        expectedDueDate: FEB,
        occurrencePin: { occurrenceDate: FEB, overrideId: null },
      });
      expect(options.bankRow.afterCommit).toBe(left);

      const query = jest.fn();
      await options.bankRow.onWritten({ query }, "tx-1");
      expect(query.mock.calls[0][1]).toEqual([
        "tx-1",
        USER,
        "CLEARED",
        "ofx:bank-1",
        expect.any(Date),
      ]);
      expect(query.mock.calls[1][1]).toEqual([
        "tx-1",
        USER,
        query.mock.calls[0][1][4],
      ]);
      expect(ctx.dateCounters.get("2026-02-02")).toBe(1);
      expect([...ctx.heldExternalIds.keys()]).toEqual(["ofx:bank-1"]);
    });

    it("counts the transfer it wrote, so a later line like it is another one", async () => {
      listed = [occurrence(FEB, { lines: null, transferAccountId: "savings" })];
      const plans = await plan([post(0, FEB, { lines: undefined })]);
      const ctx = context();
      await service.post(ctx, plans.byRow.get(0)!, row);
      expect([...ctx.transferDupCounts]).toEqual([
        ["linked|2026-02-02|-1000|savings", 1],
      ]);
    });

    it("does not give a second row a bank id another holds", async () => {
      const plans = await plan([post(0, FEB)]);
      await service.post(context(["ofx:bank-1"]), plans.byRow.get(0)!, row);
      const query = jest.fn();
      await scheduled.post.mock.calls[0][3].bankRow.onWritten(
        { query },
        "tx-1",
      );
      expect(query.mock.calls[0][1][3]).toBeNull();
    });

    it("holds no bank id for a posting that was refused", async () => {
      const plans = await plan([post(0, FEB)]);
      scheduled.post.mockRejectedValue(new Error("refused"));
      const ctx = context();
      await expect(service.post(ctx, plans.byRow.get(0)!, row)).rejects.toThrow(
        "refused",
      );
      expect(ctx.heldExternalIds.size).toBe(0);
    });
  });
});

describe("defaultDifferenceLineId", () => {
  const pick = (lines: ReturnType<typeof line>[], difference = -1) =>
    defaultDifferenceLineId(lines, difference);

  it("is the largest category line, else the largest line, else none", () => {
    expect(
      pick([
        line("loan", -900, "loan"),
        line("small", -10),
        line("large", -90),
      ]),
    ).toBe("large");
    expect(pick([line("a", -1, "x"), line("b", -2, "y")])).toBe("b");
    expect(pick([])).toBeNull();
  });

  it("is not a line the difference would turn round, while another holds it", () => {
    const loan = [line("loan", -950, "loan"), line("interest", -50)];
    expect(pick(loan, 50)).toBe("interest");
    expect(pick(loan, 80)).toBe("loan");
    // A line of nothing has no direction to keep.
    expect(pick([line("loan", -600, "loan"), line("fee", 0)], 10)).toBe("loan");
    expect(pick([line("small", -10), line("smaller", -5)], 80)).toBe("small");
  });
});

describe("assertEarlierPosted", () => {
  it("refuses a schedule whose earlier row failed, and no other", () => {
    const plan = { occurrence: occurrence(MAR) } as ScheduledPostPlan;
    expect(() => assertEarlierPosted(new Set([RENT]), plan)).toThrow(
      /earlier occurrence/,
    );
    expect(() => assertEarlierPosted(new Set(["x"]), plan)).not.toThrow();
  });
});
