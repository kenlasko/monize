import type { EntityManager } from "typeorm";
import { AccountType } from "../accounts/entities/account.entity";
import { addDaysYMD } from "../common/date-utils";
import { TransactionStatus } from "../transactions/entities/transaction.entity";
import {
  allowedDuplicateActions,
  duplicateWindowDays,
  findPossibleDuplicates,
  mergeIntoExisting,
  loadDuplicateCandidates,
  matchPossibleDuplicates,
  mergeMovesDate,
  toDuplicateExistingView,
  type DuplicateCandidate,
} from "./possible-duplicates";

function existing(over: Partial<DuplicateCandidate> = {}): DuplicateCandidate {
  return {
    id: "tx-1",
    transactionDate: "2026-11-10",
    amount: -42.5,
    payeeName: "Hydro",
    categoryName: "Utilities",
    description: null,
    referenceNumber: null,
    status: TransactionStatus.UNRECONCILED,
    isTransfer: false,
    isSplit: false,
    transferAccountName: null,
    transferAccountId: null,
    externalId: null,
    ...over,
  };
}

const CHEQUING = AccountType.CHEQUING;
const CARD = AccountType.CREDIT_CARD;

/** An account as the reads take it. */
const account = (accountType: AccountType = CHEQUING) => ({
  id: "acc-1",
  accountType,
});

/** The incoming date `days` after the existing row of `existing()`. */
const after = (days: number) => addDaysYMD("2026-11-10", days);

/** The pairs of one incoming row against `existing()`, by account type. */
const pairOne = (
  date: string,
  amount: number,
  accountType: AccountType = CHEQUING,
  over: Partial<DuplicateCandidate> = {},
) =>
  matchPossibleDuplicates(
    [{ ref: "a", date, amount }],
    [existing(over)],
    accountType,
  );

describe("duplicateWindowDays", () => {
  it.each(Object.values(AccountType))(
    "is 10 days for a charge on %s",
    (type) => {
      expect(duplicateWindowDays(type, -42.5)).toBe(10);
    },
  );

  it("is 14 days for money coming in on a credit card only", () => {
    expect(duplicateWindowDays(CARD, 42.5)).toBe(14);
    expect(duplicateWindowDays(CHEQUING, 42.5)).toBe(10);
    expect(duplicateWindowDays(AccountType.LINE_OF_CREDIT, 42.5)).toBe(10);
    expect(duplicateWindowDays(CARD, 0)).toBe(10);
  });

  it("is never more than a caller's cap", () => {
    expect(duplicateWindowDays(CARD, 42.5, 3)).toBe(3);
    expect(duplicateWindowDays(CHEQUING, -42.5, 3)).toBe(3);
    expect(duplicateWindowDays(CHEQUING, -42.5, 30)).toBe(10);
  });
});

describe("matchPossibleDuplicates", () => {
  it.each([0, 1, 4, 10])("pairs the same amount %i day(s) apart", (days) => {
    expect(pairOne(after(days), -42.5).get("a")?.id).toBe("tx-1");
    expect(pairOne(after(-days), -42.5).get("a")?.id).toBe("tx-1");
  });

  it("pairs money coming in on a credit card 14 days apart, not 15", () => {
    const refund = { amount: 42.5 };
    expect(pairOne(after(14), 42.5, CARD, refund).size).toBe(1);
    expect(pairOne(after(-14), 42.5, CARD, refund).size).toBe(1);
    expect(pairOne(after(15), 42.5, CARD, refund).size).toBe(0);
  });

  it("does not pair a charge on a credit card 11 days apart", () => {
    expect(pairOne(after(10), -42.5, CARD).size).toBe(1);
    expect(pairOne(after(11), -42.5, CARD).size).toBe(0);
  });

  it("does not pair money coming in elsewhere 11 days apart", () => {
    expect(pairOne(after(11), 42.5, CHEQUING, { amount: 42.5 }).size).toBe(0);
  });

  it("keeps a caller's narrower window", () => {
    const rows = [{ ref: "a", date: after(4), amount: -42.5 }];
    expect(matchPossibleDuplicates(rows, [existing()], CHEQUING, 3).size).toBe(
      0,
    );
  });

  it("pairs either side of the existing date", () => {
    const pairs = matchPossibleDuplicates(
      [{ ref: "a", date: "2026-11-07", amount: -42.5 }],
      [existing()],
      CHEQUING,
    );
    expect(pairs.get("a")?.id).toBe("tx-1");
  });

  it("pairs across a month end", () => {
    const pairs = matchPossibleDuplicates(
      [{ ref: "a", date: "2026-12-01", amount: -42.5 }],
      [existing({ transactionDate: "2026-11-29" })],
      CHEQUING,
    );
    expect(pairs.get("a")?.id).toBe("tx-1");
  });

  it.each([
    ["eleven days apart", after(11), -42.5],
    ["a cent off", "2026-11-10", -42.51],
    ["the other sign", "2026-11-10", 42.5],
  ])("does not pair %s, on any account", (_label, date, amount) => {
    expect(pairOne(date, amount, CHEQUING).size).toBe(0);
    if (date === "2026-11-10") expect(pairOne(date, amount, CARD).size).toBe(0);
  });

  describe("a weekly series of one amount (spec section 2)", () => {
    const weeks = [0, 7, 14, 21];
    const register = (count: number) =>
      weeks
        .slice(0, count)
        .map((day) =>
          existing({ id: `week-${day}`, transactionDate: after(day) }),
        );
    // The bank books each entry `lag` days after the register's date.
    const bank = (lag: number) =>
      weeks.map((day) => ({
        ref: day,
        date: after(day + lag),
        amount: -42.5,
      }));

    it.each([0, 2, 3])(
      "pairs each week with its own entry, %i day(s) behind",
      (lag) => {
        const pairs = matchPossibleDuplicates(bank(lag), register(4), CHEQUING);
        expect(weeks.map((day) => pairs.get(day)?.id)).toEqual([
          "week-0",
          "week-7",
          "week-14",
          "week-21",
        ]);
      },
    );

    it.each([0, 2, 3])(
      "leaves the newest unpaired when it is missing, %i day(s) behind",
      (lag) => {
        const pairs = matchPossibleDuplicates(bank(lag), register(3), CHEQUING);
        expect(weeks.map((day) => pairs.get(day)?.id)).toEqual([
          "week-0",
          "week-7",
          "week-14",
          undefined,
        ]);
      },
    );

    // The stated limit of "the closest date wins" (spec section 2): every week
    // more than half a week behind is nearer the next entry than its own.
    it("pairs by the closest date when every week is 4 days behind", () => {
      const pairs = matchPossibleDuplicates(bank(4), register(4), CHEQUING);
      expect(weeks.map((day) => pairs.get(day)?.id)).toEqual([
        "week-7",
        "week-14",
        "week-21",
        undefined,
      ]);
    });
  });

  it("compares amounts at the storage scale, not by float spelling", () => {
    const pairs = matchPossibleDuplicates(
      [{ ref: "a", date: "2026-11-10", amount: 0.1 + 0.2 }],
      [existing({ amount: 0.3 })],
      CHEQUING,
    );
    expect(pairs.get("a")?.id).toBe("tx-1");
  });

  it("pairs one to one: the closer date wins, the other row stays new", () => {
    const pairs = matchPossibleDuplicates(
      [
        { ref: "far", date: "2026-11-12", amount: -42.5 },
        { ref: "near", date: "2026-11-11", amount: -42.5 },
      ],
      [existing()],
      CHEQUING,
    );
    expect(pairs.get("near")?.id).toBe("tx-1");
    expect(pairs.has("far")).toBe(false);
  });

  it("breaks a tie by the incoming row's position", () => {
    const pairs = matchPossibleDuplicates(
      [
        { ref: "first", date: "2026-11-11", amount: -42.5 },
        { ref: "second", date: "2026-11-09", amount: -42.5 },
      ],
      [existing()],
      CHEQUING,
    );
    expect(pairs.get("first")?.id).toBe("tx-1");
    expect(pairs.has("second")).toBe(false);
  });

  it("gives each of two equal incoming rows its own existing row", () => {
    const pairs = matchPossibleDuplicates(
      [
        { ref: "a", date: "2026-11-10", amount: -42.5 },
        { ref: "b", date: "2026-11-10", amount: -42.5 },
      ],
      [
        existing({ id: "tx-2", transactionDate: "2026-11-10" }),
        existing({ id: "tx-1", transactionDate: "2026-11-10" }),
      ],
      CHEQUING,
    );
    expect(pairs.get("a")?.id).toBe("tx-1");
    expect(pairs.get("b")?.id).toBe("tx-2");
  });

  it("takes the existing row with the closest date for one incoming row", () => {
    const pairs = matchPossibleDuplicates(
      [{ ref: "a", date: "2026-11-10", amount: -42.5 }],
      [
        existing({ id: "tx-far", transactionDate: "2026-11-07" }),
        existing({ id: "tx-near", transactionDate: "2026-11-11" }),
      ],
      CHEQUING,
    );
    expect(pairs.get("a")?.id).toBe("tx-near");
  });

  it("answers nothing for no incoming rows or no existing rows", () => {
    expect(matchPossibleDuplicates([], [existing()], CHEQUING).size).toBe(0);
    expect(
      matchPossibleDuplicates(
        [{ ref: 1, date: "2026-11-10", amount: -42.5 }],
        [],
        CHEQUING,
      ).size,
    ).toBe(0);
  });
});

describe("allowedDuplicateActions", () => {
  it("offers every action for an ordinary row", () => {
    expect(allowedDuplicateActions(existing())).toEqual([
      "import",
      "merge",
      "keep",
      "replace",
    ]);
  });

  it("offers no merge and no delete for a Reconciled row", () => {
    expect(
      allowedDuplicateActions(
        existing({ status: TransactionStatus.RECONCILED }),
      ),
    ).toEqual(["import", "keep"]);
  });

  it("offers no delete for a transfer leg or a split parent", () => {
    expect(allowedDuplicateActions(existing({ isTransfer: true }))).toEqual([
      "import",
      "merge",
      "keep",
    ]);
    expect(allowedDuplicateActions(existing({ isSplit: true }))).toEqual([
      "import",
      "merge",
      "keep",
    ]);
  });
});

describe("mergeMovesDate", () => {
  it("moves an ordinary row's date, not a transfer leg's or a split parent's", () => {
    expect(mergeMovesDate(existing())).toBe(true);
    expect(mergeMovesDate(existing({ isTransfer: true }))).toBe(false);
    expect(mergeMovesDate(existing({ isSplit: true }))).toBe(false);
  });
});

describe("toDuplicateExistingView", () => {
  it("writes the amount at the given places and leaves out the internals", () => {
    const view = toDuplicateExistingView(existing({ externalId: "ofx:1" }), 4);
    expect(view.amount).toBe("-42.5000");
    expect(view).not.toHaveProperty("externalId");
  });
});

describe("loadDuplicateCandidates", () => {
  function managerAnswering(rows: unknown[]) {
    const query = jest.fn().mockResolvedValue(rows);
    return { m: { query } as unknown as EntityManager, query };
  }

  it("reads the window around the incoming dates and the incoming amounts", async () => {
    const { m, query } = managerAnswering([]);
    await loadDuplicateCandidates(
      m,
      "user-1",
      account(),
      [
        { date: "2026-11-10", amount: -42.5 },
        { date: "2026-11-02", amount: -42.5 },
        { date: "2026-11-05", amount: 100 },
      ],
      { excludeBankSynced: true },
    );
    const [sql, params] = query.mock.calls[0];
    expect(params).toEqual([
      "user-1",
      "acc-1",
      "2026-10-23",
      "2026-11-20",
      ["-42.50000000", "100.00000000"],
      true,
    ]);
    expect(sql).toContain("t.parent_transaction_id IS NULL");
    expect(sql).toContain("<> 'VOID'");
    expect(sql).toContain("investment_transactions");
    expect(sql).toContain("bank_sync_imported_transactions");
  });

  it.each([
    [
      "a card's batch with one credit reads the credit's 14 days both ends",
      CARD,
      42.5,
      undefined,
      "2026-10-18",
      "2026-11-24",
    ],
    [
      "a card's batch of charges reads 10 days",
      CARD,
      -42.5,
      undefined,
      "2026-10-22",
      "2026-11-20",
    ],
    [
      "a caller's narrower window narrows the read",
      CARD,
      42.5,
      3,
      "2026-10-29",
      "2026-11-13",
    ],
  ])("%s", async (_label, type, amount, atMostDays, from, to) => {
    const { m, query } = managerAnswering([]);
    await loadDuplicateCandidates(
      m,
      "user-1",
      account(type),
      [
        { date: "2026-11-10", amount: -42.5 },
        { date: "2026-11-01", amount },
      ],
      { excludeBankSynced: false },
      atMostDays,
    );
    expect(query.mock.calls[0][1].slice(2, 4)).toEqual([from, to]);
  });

  it("reads nothing for no incoming rows", async () => {
    const { m, query } = managerAnswering([]);
    expect(
      await loadDuplicateCandidates(m, "user-1", account(), [], {
        excludeBankSynced: false,
      }),
    ).toEqual([]);
    expect(query).not.toHaveBeenCalled();
  });

  it("maps the raw row, a NULL status as Unreconciled", async () => {
    const { m } = managerAnswering([
      {
        id: "tx-1",
        transaction_date: "2026-11-10",
        amount: "-42.50000000",
        payee_name: "Hydro",
        category_name: null,
        description: "Bill",
        reference_number: "123",
        status: null,
        is_transfer: true,
        is_split: null,
        transfer_account_name: "Visa",
        external_id: null,
      },
    ]);
    const [row] = await loadDuplicateCandidates(
      m,
      "user-1",
      account(),
      [{ date: "2026-11-10", amount: -42.5 }],
      { excludeBankSynced: false },
    );
    expect(row).toEqual(
      existing({
        description: "Bill",
        referenceNumber: "123",
        categoryName: null,
        isTransfer: true,
        transferAccountName: "Visa",
      }),
    );
  });
});

describe("findPossibleDuplicates", () => {
  it("pairs over the rows it read", async () => {
    const query = jest.fn().mockResolvedValue([
      {
        id: "tx-1",
        transaction_date: "2026-11-10",
        amount: "-42.50000000",
        payee_name: null,
        category_name: null,
        description: null,
        reference_number: null,
        status: "CLEARED",
        is_transfer: false,
        is_split: false,
        transfer_account_name: null,
        external_id: null,
      },
    ]);
    const pairs = await findPossibleDuplicates(
      { query } as unknown as EntityManager,
      "user-1",
      account(),
      [{ ref: "k", date: "2026-11-11", amount: -42.5 }],
      { excludeBankSynced: true },
    );
    expect(pairs.get("k")?.id).toBe("tx-1");
  });

  it("reads nothing for no incoming rows", async () => {
    const query = jest.fn();
    const pairs = await findPossibleDuplicates(
      { query } as unknown as EntityManager,
      "user-1",
      account(),
      [],
      { excludeBankSynced: true },
    );
    expect(pairs.size).toBe(0);
    expect(query).not.toHaveBeenCalled();
  });
});

describe("mergeIntoExisting", () => {
  it("takes the incoming date, reference, Cleared and an external id, in one UPDATE", async () => {
    const query = jest.fn().mockResolvedValue([]);
    await mergeIntoExisting(
      { query } as unknown as EntityManager,
      "user-1",
      existing({ isTransfer: true }),
      { date: "2026-11-12", referenceNumber: "77", externalId: "ofx:A" },
    );
    const [sql, params] = query.mock.calls[0];
    expect(sql).toContain("COALESCE($5, reference_number)");
    expect(sql).toContain("COALESCE(external_id, $7)");
    expect(params).toEqual([
      "tx-1",
      "user-1",
      false,
      "2026-11-12",
      "77",
      TransactionStatus.CLEARED,
      "ofx:A",
    ]);
  });
});
