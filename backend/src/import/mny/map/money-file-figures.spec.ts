import {
  mnyAccount,
  mnyInvestmentDetail,
  mnyLot,
  mnySplit,
  mnyTransaction,
  mnyTransfer,
  transactionData,
} from "../__fixtures__/mny-row-builders";
import {
  MoneyAccountIdentity,
  moneyRegisterBalances,
  moneyTradePositions,
  openLotPositions,
} from "./money-file-figures";

const ASOF = "2026-06-30";

/** A bank account (1), and an investment account (5) with its cash (6). */
const identity: MoneyAccountIdentity = {
  accounts: [
    { key: "acct-1", handle: 1, linkedKey: null },
    { key: "acct-6", handle: 6, linkedKey: "acct-5" },
    { key: "acct-5", handle: 5, linkedKey: "acct-6" },
  ],
  keyByHandle: new Map([
    [1, "acct-1"],
    [5, "acct-5"],
    [6, "acct-6"],
  ]),
};
const moneyAccounts = [
  mnyAccount({ handle: 1, openingBalance: 100 }),
  mnyAccount({ handle: 5, type: 5, openingBalance: 7, relatedAccount: 6 }),
  mnyAccount({ handle: 6, openingBalance: 20 }),
];

const balances = (overrides: Parameters<typeof transactionData>[0]) =>
  moneyRegisterBalances({
    moneyAccounts,
    transactions: transactionData(overrides),
    identity,
    asOf: ASOF,
  });

describe("moneyRegisterBalances", () => {
  it("adds every posted row to the opening balance", () => {
    expect(
      balances({
        transactions: [
          mnyTransaction({ handle: 1, amount: 50.1 }),
          mnyTransaction({ handle: 2, amount: -0.2 }),
          mnyTransaction({ handle: 3, account: 6, amount: 5 }),
        ],
      }),
    ).toEqual(
      new Map([
        ["acct-1", 149.9],
        ["acct-6", 25],
        ["acct-5", 0],
      ]),
    );
  });

  it.each([
    ["voided", { flags: 0x100 }],
    ["never posted", { flags: 0x20000 }],
    ["a loan-payment template", { flags: 0x4000 }],
    ["a recurrence template", { frequency: 3 }],
    ["dated after the cut-off", { date: "2026-07-01" }],
    ["undated", { date: null }],
    ["a trade, whose cash is a row of its own", { security: 9 }],
    ["in an account left out of the import", { account: 77 }],
    ["in no account", { account: null }],
  ])("leaves out a row that is %s", (_reason, overrides) => {
    expect(
      balances({
        transactions: [mnyTransaction({ amount: 50, ...overrides })],
      }).get("acct-1"),
    ).toBe(100);
  });

  it("counts a split once, by its parent", () => {
    expect(
      balances({
        transactions: [
          mnyTransaction({ handle: 1, amount: -30 }),
          mnyTransaction({ handle: 2, amount: -10 }),
          mnyTransaction({ handle: 3, amount: -20 }),
        ],
        splits: [
          mnySplit({ parent: 1, child: 2 }),
          mnySplit({ parent: 1, child: 3 }),
        ],
      }).get("acct-1"),
    ).toBe(70);
  });

  it("counts a row whose split names no parent, as the import does", () => {
    expect(
      balances({
        transactions: [mnyTransaction({ handle: 20, account: 1, amount: -50 })],
        splits: [mnySplit({ parent: null, child: 20 })],
      }).get("acct-1"),
    ).toBe(50);
  });

  it("leaves out a transfer side whose other half Money deleted", () => {
    expect(
      balances({
        transactions: [mnyTransaction({ handle: 1, amount: 50 })],
        transfers: [mnyTransfer({ from: 1, to: 999 })],
      }).get("acct-1"),
    ).toBe(100);
  });

  it.each([
    ["at its own balance", "msisam", 7],
    ["at zero in a Money 97-99 file", "jet3", 0],
  ] as const)(
    "opens the cash side of an investment account with no companion %s",
    (_case, format, opening) => {
      expect(
        moneyRegisterBalances({
          moneyAccounts: [
            mnyAccount({ handle: 5, type: 5, openingBalance: 7 }),
          ],
          transactions: transactionData({ format }),
          identity: {
            accounts: [
              { key: "acct-5-cash", handle: null, linkedKey: "acct-5" },
              { key: "acct-5", handle: 5, linkedKey: "acct-5-cash" },
            ],
            keyByHandle: new Map([[5, "acct-5"]]),
          },
          asOf: ASOF,
        }),
      ).toEqual(
        new Map([
          ["acct-5-cash", opening],
          ["acct-5", 0],
        ]),
      );
    },
  );
});

// A short sale opens a lot by its sell, so the empty side is `htrnBuy` until a
// cover fills it (issue #3351, measured on `sample-moneyplus-regression.mny`).
describe("openLotPositions", () => {
  const accountKeys = new Map([[10, "acct-10"]]);
  const position = (lots: Parameters<typeof mnyLot>[0][]) =>
    openLotPositions(
      lots.map((lot) => mnyLot({ account: 10, security: 1, ...lot })),
      accountKeys,
    ).get("acct-10|1");

  it("reads a lot sold and never bought as a short position", () => {
    expect(
      position([
        { quantity: 110.83, buyTransaction: null, sellTransaction: 227 },
        // The covered part of the same short: both sides, so it is closed.
        { quantity: 5.17, buyTransaction: 229, sellTransaction: 227 },
      ]),
    ).toBe(-110.83);
  });

  it("reads a lot bought and never sold as a long position", () => {
    expect(
      position([
        { quantity: 6, buyTransaction: 1, sellTransaction: null },
        { quantity: 4, buyTransaction: 1, sellTransaction: 2 },
      ]),
    ).toBe(6);
  });

  it("holds nothing once every lot has both sides", () => {
    expect(
      position([{ quantity: 4, buyTransaction: 1, sellTransaction: 2 }]),
    ).toBeUndefined();
  });

  it("adds open lots, subtracts open shorts and ignores closed lots", () => {
    const lot = { account: 5, security: 9 };

    expect(
      openLotPositions(
        [
          mnyLot({ ...lot, quantity: 10, buyTransaction: 1 }),
          mnyLot({ ...lot, quantity: 3, sellTransaction: 2 }),
          mnyLot({
            ...lot,
            quantity: 99,
            buyTransaction: 1,
            sellTransaction: 2,
          }),
          mnyLot({ ...lot, account: 77, quantity: 5 }),
          mnyLot({ ...lot, security: null, quantity: 5 }),
        ],
        identity.keyByHandle,
      ),
    ).toEqual(new Map([["acct-5|9", 7]]));
  });
});

describe("moneyTradePositions", () => {
  const trade = (
    handle: number,
    action: number,
    overrides: Partial<Parameters<typeof mnyTransaction>[0]> = {},
  ) =>
    mnyTransaction({
      handle,
      action,
      account: 5,
      security: 9,
      ...overrides,
    });
  const positions = (
    transactions: ReturnType<typeof trade>[],
    details: [number, number][],
    overrides: Parameters<typeof transactionData>[0] = {},
    rates: [number, number][] = [],
  ) =>
    moneyTradePositions({
      transactions: transactionData({ transactions, ...overrides }),
      details: details.map(([transaction, quantity]) =>
        mnyInvestmentDetail({ transaction, quantity }),
      ),
      accountKeyByHandle: identity.keyByHandle,
      rateByHandle: new Map(rates),
    });

  it("replays the rows, whatever order the file stores them in", () => {
    expect(
      positions(
        [trade(2, 2, { date: "2026-02-01" }), trade(1, 1), trade(3, 3)],
        [
          [1, 10],
          [2, 4],
        ],
      ),
    ).toEqual(new Map([["acct-5|9", { quantity: 6, unreadRows: 0 }]]));
  });

  it("closes what is held at an option's expiry, not Money's own quantity", () => {
    // Buy to open 100, sell to close 40, expire "100": nothing is left.
    expect(
      positions(
        [trade(1, 1), trade(2, 2), trade(3, 41)],
        [
          [1, 100],
          [2, 40],
          [3, 100],
        ],
      ).get("acct-5|9"),
    ).toEqual({ quantity: 0, unreadRows: 0 });
  });

  it("rounds each row to the places a share count is stored with", () => {
    const handles = [1, 2, 3, 4, 5];
    expect(
      positions(
        handles.map((handle) => trade(handle, 1)),
        handles.map((handle) => [handle, 1.234567894]),
      ).get("acct-5|9"),
    ).toEqual({ quantity: 6.17283945, unreadRows: 0 });
  });

  it("is unknown when a row moves shares under an unknown code", () => {
    expect(
      positions(
        [trade(1, 1), trade(2, 99)],
        [
          [1, 10],
          [2, 2.77],
        ],
      ),
    ).toEqual(new Map([["acct-5|9", { quantity: null, unreadRows: 1 }]]));
  });

  it("is unknown when a row that moves shares has no units recorded", () => {
    expect(positions([trade(1, 1), trade(2, 1)], [[1, 10]])).toEqual(
      new Map([["acct-5|9", { quantity: null, unreadRows: 1 }]]),
    );
  });

  it("is not made unknown by an unknown code that carries no shares", () => {
    expect(
      positions([trade(1, 1), trade(2, 99)], [[1, 10]]).get("acct-5|9"),
    ).toEqual({ quantity: 10, unreadRows: 0 });
  });

  it("leaves out voided and template rows and accounts not imported", () => {
    expect(
      positions(
        [
          trade(1, 1, { flags: 0x100 }),
          trade(2, 1, { frequency: 3 }),
          trade(3, 1, { account: 77 }),
          trade(4, 1, { account: null }),
        ],
        [
          [1, 10],
          [2, 10],
          [3, 10],
          [4, 10],
        ],
      ).size,
    ).toBe(0);
  });

  it("keeps a moved short, whose rows carry the loan-payment bit", () => {
    // Money 2000's `act` 17 sells short, 28 and 27 move it, 18 covers it.
    expect(
      positions(
        [
          trade(35, 17),
          trade(37, 28, { flags: 0x4000 }),
          trade(38, 27, { account: 6, flags: 0x4000 }),
          trade(39, 18, { account: 6 }),
        ],
        [
          [35, 4],
          [37, 4],
          [38, 4],
          [39, 4],
        ],
        { actionCodes: "money2000" },
      ),
    ).toEqual(
      new Map([
        ["acct-5|9", { quantity: 0, unreadRows: 0 }],
        ["acct-6|9", { quantity: 0, unreadRows: 0 }],
      ]),
    );
  });

  it("holds a Money 99 CD bought by amount as units of 1", () => {
    // Money 99's `act` 0 is a purchase.
    const bought = (rates: [number, number][]) =>
      positions(
        [trade(1, 0, { amount: 99 })],
        [],
        { format: "jet3", actionCodes: "money99" },
        rates,
      ).get("acct-5|9");

    expect(bought([[1, 1]])).toEqual({ quantity: 99, unreadRows: 0 });
    // No rate is not "the same currency": the count is unknown.
    expect(bought([])).toEqual({ quantity: null, unreadRows: 1 });
  });

  describe("a Money 99 CD's later rows, by amount too", () => {
    // Money 99: 0 buys, 1 sells, 3 reinvests interest (its Money 2000 meaning).
    const cd = (
      rows: ReturnType<typeof trade>[],
      details: [number, number][] = [],
    ) =>
      positions(
        rows,
        details,
        { format: "jet3", actionCodes: "money99" },
        rows.map((row) => [row.handle as number, 1]),
      ).get("acct-5|9");
    const bought = trade(1, 0, { amount: 1000 });

    it("closes the position its interest grew", () => {
      expect(
        cd([
          bought,
          trade(2, 3, { amount: -50 }),
          trade(3, 1, { amount: -1050 }),
        ]),
      ).toEqual({ quantity: 0, unreadRows: 0 });
    });

    it("sells no more than is held when the gain has no row", () => {
      expect(cd([bought, trade(2, 1, { amount: -1080 })])).toEqual({
        quantity: 0,
        unreadRows: 0,
      });
    });

    it("does not read a share position's sale as units of 1", () => {
      expect(
        cd([bought, trade(2, 0), trade(3, 1, { amount: -500 })], [[2, 10]]),
      ).toMatchObject({ quantity: null, unreadRows: 1 });
    });

    it("is unknown when a sale has nothing to close", () => {
      expect(
        cd([
          trade(1, 1, { date: "2026-03-01", amount: -500 }),
          trade(2, 0, { date: "2026-03-02", amount: 1000 }),
        ]),
      ).toEqual({ quantity: null, unreadRows: 1 });
    });

    it("closes when a redemption sorts before its same-day interest", () => {
      expect(
        cd([
          bought,
          trade(2, 1, { date: "2026-03-02", amount: -1050 }),
          trade(3, 3, { date: "2026-03-02", amount: -50 }),
        ]),
      ).toEqual({ quantity: 0, unreadRows: 0 });
    });

    it("does not treat floating-point residue as units held", () => {
      expect(
        cd([
          trade(1, 0, { date: "2026-03-01", amount: 1.1 }),
          trade(2, 3, { date: "2026-03-02", amount: -2.2 }),
          trade(3, 1, { date: "2026-03-03", amount: -3.3 }),
          trade(4, 1, { date: "2026-03-04", amount: -100 }),
        ]),
      ).toEqual({ quantity: null, unreadRows: 1 });
    });
  });

  it("counts such a CD in its security's currency, not the account's", () => {
    // 1,350 CAD paid for a USD CD at 1.35 is 1,000 units of 1 USD.
    expect(
      positions(
        [trade(1, 0, { amount: 1350 })],
        [],
        { format: "jet3", actionCodes: "money99" },
        [[1, 1.35]],
      ).get("acct-5|9"),
    ).toEqual({ quantity: 1000, unreadRows: 0 });
  });
});
