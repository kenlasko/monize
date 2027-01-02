import type { EntityManager } from "typeorm";
import { AccountType } from "../accounts/entities/account.entity";
import type { QifTransaction } from "./qif-parser";
import {
  scheduledMatchCandidates,
  type ScheduledMatchFile,
} from "./scheduled-match-rows";

const DATE = "2026-02-01";

const fileRow = (over: Partial<QifTransaction> = {}) =>
  ({
    date: DATE,
    amount: -200,
    payee: "Savings",
    category: "",
    isTransfer: false,
    transferAccount: "",
    splits: [],
    ...over,
  }) as QifTransaction;
const transfer = (name: string, over: Partial<QifTransaction> = {}) =>
  fileRow({ isTransfer: true, transferAccount: name, ...over });

/** Row `row` paired with the transaction `id` dated `transactionDate`. */
const paired = (row: number, id: string, transactionDate = DATE) =>
  new Map([[row, { id, transactionDate }]]);

/** A transaction in the account, as the candidate query answers it. */
const recorded = (over: object = {}) => ({
  id: "tx-1",
  transaction_date: DATE,
  amount: "-200",
  external_id: null,
  ...over,
});

describe("scheduledMatchCandidates (docs/specs/import-scheduled-match.md section 3)", () => {
  let existing: object[];
  let estimatedLegs: object[];
  let query: jest.Mock;

  beforeEach(() => {
    existing = [];
    estimatedLegs = [];
    query = jest.fn(async (sql: string) =>
      sql.includes("amount_is_provisional") ? estimatedLegs : existing,
    );
  });

  const candidates = (
    rows: QifTransaction[],
    over: Partial<ScheduledMatchFile> = {},
  ) =>
    scheduledMatchCandidates({ query } as unknown as EntityManager, "user-1", {
      accountId: "acct-1",
      accountType: AccountType.CHEQUING,
      rows,
      heldExternalIds: new Map(),
      accountMappings: [
        { originalName: "Savings", accountId: "savings" },
        { originalName: "New one", createNew: "New one" },
        { originalName: "Skipped" },
      ],
      categoryMappings: [
        {
          originalName: "Mortgage",
          isLoanCategory: true,
          loanAccountId: "loan",
        },
        { originalName: "New loan", isLoanCategory: true },
      ],
      pairs: new Map(),
      ...over,
    });

  it("are the rows that look like no transaction in the account, without a query", async () => {
    await expect(
      candidates([fileRow(), fileRow(), fileRow({ void: true })], {
        pairs: paired(1, "tx-9"),
      }),
    ).resolves.toEqual([{ row: 0, paysInto: null }]);
    expect(query).not.toHaveBeenCalled();
  });

  it("name the account a transfer or a loan payment goes to, when it is known", async () => {
    await expect(
      candidates([
        transfer("SAVINGS"),
        transfer("Skipped"),
        transfer("New one"),
        fileRow({ category: "Mortgage" }),
        fileRow({ category: "New loan" }),
      ]),
    ).resolves.toEqual([
      { row: 0, paysInto: "savings" },
      { row: 1, paysInto: null },
      { row: 3, paysInto: "loan" },
    ]);
  });

  it("leave out a transfer the account records, unless another row is that one", async () => {
    existing = [recorded()];
    await expect(candidates([transfer("Savings")])).resolves.toEqual([]);
    await expect(
      candidates([transfer("Savings"), fileRow()], {
        pairs: paired(1, "tx-1"),
      }),
    ).resolves.toEqual([{ row: 0, paysInto: "savings" }]);
  });

  it.each([
    ["three days before", "2026-01-29", 0],
    ["four days before", "2026-01-28", 1],
    ["last week", "2026-01-25", 1],
    ["last fortnight", "2026-01-18", 1],
  ])(
    "takes a recorded transfer dated %s for the row only within half a week",
    async (_label, date, offered) => {
      existing = [recorded({ transaction_date: date })];
      await expect(candidates([transfer("Savings")])).resolves.toHaveLength(
        offered,
      );
    },
  );

  it("leaves a recorded transfer to its row when another row pairs with it a week off", async () => {
    existing = [recorded()];
    await expect(
      candidates([transfer("Savings"), fileRow({ date: "2026-02-08" })], {
        pairs: paired(1, "tx-1"),
      }),
      // The far row may still pay an occurrence; the transfer is recorded.
    ).resolves.toEqual([{ row: 1, paysInto: null, closerThanDays: 7 }]);
  });

  it.each([
    ["a day", "2026-01-31", []],
    ["three days", "2026-01-29", []],
    [
      "four days",
      "2026-01-28",
      [{ row: 0, paysInto: null, closerThanDays: 4 }],
    ],
    ["a week", "2026-01-25", [{ row: 0, paysInto: null, closerThanDays: 7 }]],
  ])(
    "offers a possible duplicate %s off to the schedules only when it is far",
    async (_label, date, offered) => {
      await expect(
        candidates([fileRow()], { pairs: paired(0, "tx-1", date) }),
      ).resolves.toEqual(offered);
    },
  );

  it("does not take a card's previous fortnightly payment for this one", async () => {
    // Money into a card pairs 14 days apart as a possible duplicate; a
    // recorded transfer is held to half a week there too.
    existing = [recorded({ transaction_date: "2026-01-18", amount: "200" })];
    await expect(
      candidates([transfer("Savings", { amount: 200 })], {
        accountType: AccountType.CREDIT_CARD,
      }),
    ).resolves.toEqual([{ row: 0, paysInto: "savings" }]);
  });

  it("leave out a transfer that would confirm an estimated leg", async () => {
    estimatedLegs = [{ d: DATE, into: "savings", out: true }];
    await expect(
      candidates([
        transfer("Savings"),
        transfer("Savings", { date: "2026-02-02" }),
        transfer("Skipped"),
        transfer("Savings", { amount: 200 }),
        fileRow({ category: "Mortgage" }),
      ]),
    ).resolves.toEqual([
      { row: 1, paysInto: "savings" },
      { row: 2, paysInto: null },
      { row: 3, paysInto: "savings" },
      { row: 4, paysInto: "loan" },
    ]);
  });

  it("tell a new transfer from one of the same amount imported before", async () => {
    existing = [recorded({ external_id: "ofx:held" })];
    const held = new Map([
      ["ofx:held", { transactionDate: DATE, amount: -200 }],
    ]);
    await expect(
      candidates(
        [
          transfer("Savings", { fitId: "held" }),
          fileRow({ category: "Mortgage", fitId: "new" }),
        ],
        { heldExternalIds: held },
      ),
    ).resolves.toEqual([{ row: 1, paysInto: "loan" }]);
  });

  it("leave out the copy of a bank row whose first is in the account", async () => {
    await expect(
      candidates([fileRow({ fitId: "twice" }), fileRow({ fitId: "twice" })], {
        pairs: paired(0, "tx-1"),
      }),
    ).resolves.toEqual([]);
  });

  it("leave out a row imported before, and the second copy of a repeated one", async () => {
    const held = new Map([
      ["ofx:held", { transactionDate: DATE, amount: -200 }],
    ]);
    await expect(
      candidates(
        [
          transfer("Savings", { fitId: "held" }),
          fileRow({ fitId: "twice" }),
          fileRow({ fitId: "twice" }),
          fileRow({ fitId: "twice", amount: -7 }),
        ],
        { heldExternalIds: held },
      ),
    ).resolves.toEqual([
      { row: 1, paysInto: null },
      { row: 3, paysInto: null },
    ]);
  });
});
