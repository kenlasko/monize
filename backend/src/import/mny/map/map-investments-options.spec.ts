import { AccountSubType } from "../../../accounts/entities/account.entity";
import { InvestmentAction } from "../../../securities/entities/investment-transaction.entity";
import {
  investmentData,
  mnyInvestmentDetail,
  mnySecurity,
  mnyTransaction,
  mnyTransfer,
  transactionData,
} from "../__fixtures__/mny-row-builders";
import {
  MappedAccounts,
  MappedInvestmentTransaction,
} from "../model/mny-import-model";
import { MnyInvestmentDetail, MnyTransaction } from "../model/mny-rows";
import { MNY_ACTION } from "../model/mny-actions";
import { MnyEmployeeOptionFacts, mapSecurities } from "./map-securities";
import { mapInvestments } from "./map-investments";

/**
 * Money Plus's traded options, shorts and employee exercise (issue #3166,
 * `docs/specs/stock-options.md` section 2), measured on the options sample.
 * `hacct` 10 is the brokerage, 11 its cash sleeve; security 1 is the stock,
 * 2 a call on it at 60, 3 a put on it at 50, 4 an employee grant at 20.
 */
function accounts(): MappedAccounts {
  const account = (
    handle: number,
    subType: AccountSubType,
    linked: number,
  ) => ({
    key: `acct-${handle}`,
    handle,
    name: `Account ${handle}`,
    moneyName: `Account ${handle}`,
    accountType: "INVESTMENT" as never,
    accountSubType: subType,
    currencyCode: "USD",
    openingBalance: 0,
    creditLimit: null,
    closed: false,
    closedDate: null,
    favourite: false,
    excludeFromNetWorth: false,
    description: null,
    linkedKey: `acct-${linked}`,
  });
  const rows = [
    account(10, AccountSubType.INVESTMENT_BROKERAGE, 11),
    account(11, AccountSubType.INVESTMENT_CASH, 10),
  ];
  return {
    baseCurrency: "USD",
    currencyCodes: ["USD"],
    accounts: rows,
    keyByHandle: new Map(rows.map((row) => [row.handle, row.key])),
    currencyByHandle: new Map(rows.map((row) => [row.handle, "USD"])),
    skipped: 0,
    warnings: [],
  };
}

const GRANT: MnyEmployeeOptionFacts = {
  grantDate: "2024-01-02",
  strike: 20,
  expirationDate: "2034-01-02",
};

function securities(grant: MnyEmployeeOptionFacts = GRANT) {
  return mapSecurities({
    securities: [
      mnySecurity({ handle: 1, symbol: "TSTK", name: "Test Stock" }),
      mnySecurity({
        handle: 2,
        symbol: "",
        name: "TSTK Call 60",
        securityType: 6,
        link: 1,
        strikePrice: 60,
        call: true,
        expirationDate: "2027-12-17",
      }),
      mnySecurity({
        handle: 3,
        symbol: "",
        name: "TSTK Put 50",
        securityType: 6,
        link: 1,
        strikePrice: 50,
        call: false,
        expirationDate: "2027-12-17",
      }),
      mnySecurity({
        handle: 4,
        symbol: "",
        name: "TSTK Grant",
        securityType: 8,
        link: 1,
      }),
    ],
    currencyByHandle: new Map(),
    baseCurrency: "USD",
    activeHandles: new Set([1, 2, 3, 4]),
    employeeOptions: new Map([[4, grant]]),
    tradedOptions: true,
  });
}

interface Row {
  readonly handle: number;
  readonly security: number;
  readonly action: number;
  readonly date?: string;
  readonly amount: number;
  readonly quantity?: number;
  readonly price?: number;
  readonly commission?: number;
}

/** Maps `rows`; those named in `cashLinked` are paired with a cash row. */
function map(
  rows: readonly Row[],
  {
    cashLinked = [],
    grant = GRANT,
  }: { cashLinked?: readonly number[]; grant?: MnyEmployeeOptionFacts } = {},
) {
  const transactions: MnyTransaction[] = rows.map((row) =>
    mnyTransaction({
      handle: row.handle,
      account: 10,
      security: row.security,
      action: row.action,
      date: row.date ?? "2025-03-10",
      amount: row.amount,
    }),
  );
  const details: MnyInvestmentDetail[] = rows.map((row) =>
    mnyInvestmentDetail({
      transaction: row.handle,
      quantity: row.quantity ?? 0,
      price: row.price ?? 0,
      commission: row.commission ?? 0,
    }),
  );
  return mapInvestments({
    investments: investmentData({ investmentDetails: details }),
    accounts: accounts(),
    securities: securities(grant),
    bills: [],
    exchangeRates: [],
    categoryRoots: new Set(),
    transactions: transactionData({
      transactions,
      transfers: cashLinked.map((handle) =>
        mnyTransfer({ from: 90000 + handle, to: handle }),
      ),
    }),
  });
}

const summary = (rows: readonly MappedInvestmentTransaction[]) =>
  rows.map((row) => [
    row.handle,
    row.securityHandle,
    row.action,
    row.quantity,
    row.price,
    row.commission,
    row.totalAmount,
    row.cashAmount,
  ]);

describe("mapInvestments: Money Plus options and shorts (issue #3166)", () => {
  it("reads the short and traded option codes as their own actions", () => {
    const result = map(
      [
        { handle: 1, security: 2, action: MNY_ACTION.BUY_TO_OPEN },
        { handle: 2, security: 2, action: MNY_ACTION.SELL_TO_CLOSE },
        { handle: 3, security: 3, action: MNY_ACTION.SELL_TO_OPEN },
        { handle: 4, security: 3, action: MNY_ACTION.BUY_TO_CLOSE },
        { handle: 5, security: 2, action: MNY_ACTION.EXPIRE_LONG },
        { handle: 6, security: 3, action: MNY_ACTION.EXPIRE_WRITTEN },
        { handle: 7, security: 1, action: MNY_ACTION.SHORT_SELL },
        { handle: 8, security: 1, action: MNY_ACTION.BUY_TO_COVER },
      ].map((row) => ({ ...row, amount: 0, quantity: 1, price: 1 })),
    );

    expect(result.transactions.map((row) => row.action)).toEqual([
      InvestmentAction.BUY_TO_OPEN,
      InvestmentAction.SELL_TO_CLOSE,
      InvestmentAction.SELL_TO_OPEN,
      InvestmentAction.BUY_TO_CLOSE,
      InvestmentAction.EXPIRATION,
      InvestmentAction.EXPIRATION,
      InvestmentAction.SHORT_SELL,
      InvestmentAction.BUY_TO_COVER,
    ]);
    expect(result.skipped).toBe(0);
    expect(result.warnings).toEqual([]);
  });

  it("gives an expiration no value, whatever Money stored", () => {
    const result = map([
      {
        handle: 1,
        security: 2,
        action: MNY_ACTION.EXPIRE_LONG,
        amount: 0,
        quantity: 100,
        price: 3.5,
      },
    ]);

    expect(result.transactions[0]).toMatchObject({
      totalAmount: 0,
      cashAmount: 0,
    });
  });

  describe("a row Money paired with no cash", () => {
    // The 26 rows of the maintainer's file that double-counted the cash
    // Money never moved; Money moves an investment row's cash only through a
    // TRN_XFER pair, whatever the action.
    it.each([
      [MNY_ACTION.BUY, 1, -1009.99],
      [MNY_ACTION.SELL, 1, 990.01],
      [MNY_ACTION.DIVIDEND, 1, 12.5],
      [MNY_ACTION.BUY_TO_OPEN, 2, -350.65],
      [MNY_ACTION.SHORT_SELL, 1, 499],
    ])("writes no cash leg for act %i", (action, security, amount) => {
      const unlinked = map([
        { handle: 1, security, action, amount, quantity: 10, price: 1 },
      ]);
      const linked = map(
        [{ handle: 1, security, action, amount, quantity: 10, price: 1 }],
        { cashLinked: [1] },
      );

      expect(unlinked.transactions[0]).toMatchObject({
        cashAmount: 0,
        cashAccountKey: null,
      });
      expect(unlinked.transactions[0].totalAmount).not.toBe(0);
      expect(linked.transactions[0]).toMatchObject({
        cashAmount: amount,
        cashAccountKey: "acct-11",
      });
    });
  });

  describe("an exercise of a traded option", () => {
    // Money's exercise of the call: bought at 3.50 (plus 0.65), closed at
    // the basis price, and the stock bought at the strike plus that price.
    const bought = {
      handle: 1,
      security: 2,
      action: MNY_ACTION.BUY_TO_OPEN,
      date: "2025-01-10",
      amount: -350.65,
      quantity: 100,
      price: 3.5,
      commission: 0.65,
    };
    const closed = {
      handle: 2,
      security: 2,
      action: MNY_ACTION.SELL_TO_CLOSE,
      amount: 350.65,
      quantity: 100,
      price: 3.507,
    };
    const stock = {
      handle: 3,
      security: 1,
      action: MNY_ACTION.BUY,
      amount: -6350.7,
      quantity: 100,
      price: 63.507,
    };

    it("rebuilds the pair as an exercise and a purchase at the strike", () => {
      const result = map([bought, closed, stock], { cashLinked: [1] });
      const exercise = result.transactions.find((row) => row.handle === 2);
      const leg = result.transactions.find((row) => row.handle === 3);

      expect(summary([exercise, leg] as MappedInvestmentTransaction[])).toEqual(
        [
          [2, 2, InvestmentAction.EXERCISE, 100, 60, 0, 0, 0],
          [3, 1, InvestmentAction.BUY, 100, 60, 0, 6000, 0],
        ],
      );
      expect(exercise?.linkedInvestmentId).toBe(leg?.id);
      expect(leg?.linkedInvestmentId).toBe(exercise?.id);
      // The premium paid, carried into the stock's cost.
      expect(leg?.basisAdjustment).toBe(350.65);
      expect(
        result.warnings.map((warning) => [
          warning.code,
          warning.subject,
          warning.detail,
          warning.row?.handle,
        ]),
      ).toEqual([
        [
          "optionExerciseRebuilt",
          "TSTK Call 60 2025-03-10: Money 6350.70, Monize 6350.65",
          "EXERCISE",
          3,
        ],
      ]);
    });

    it("rebuilds an assigned written put, the premium off the cost", () => {
      const result = map([
        {
          handle: 1,
          security: 3,
          action: MNY_ACTION.SELL_TO_OPEN,
          date: "2025-06-10",
          amount: 199.35,
          quantity: 100,
          price: 2,
          commission: 0.65,
        },
        {
          handle: 2,
          security: 3,
          action: MNY_ACTION.BUY_TO_CLOSE,
          date: "2025-07-10",
          amount: -199.35,
          quantity: 100,
          price: 1.994,
        },
        {
          handle: 3,
          security: 1,
          action: MNY_ACTION.BUY,
          date: "2025-07-10",
          amount: -5199.4,
          quantity: 100,
          price: 51.994,
        },
      ]);
      const leg = result.transactions.find((row) => row.handle === 3);

      expect(result.transactions.find((row) => row.handle === 2)?.action).toBe(
        InvestmentAction.ASSIGNMENT,
      );
      expect([leg?.price, leg?.totalAmount, leg?.basisAdjustment]).toEqual([
        50, 5000, -199.35,
      ]);
      expect(result.warnings.map((warning) => warning.subject)).toEqual([
        "TSTK Put 50 2025-07-10: Money 5199.40, Monize 4800.65",
      ]);
    });

    it("names only Money's figure when no open position says what was relieved", () => {
      const result = map([closed, stock]);

      expect(
        result.transactions.find((row) => row.handle === 3)?.basisAdjustment,
      ).toBeNull();
      expect(result.warnings.map((warning) => warning.subject)).toEqual([
        "TSTK Call 60 2025-03-10: Money 6350.70",
      ]);
    });

    it("moves both rows' fees to the stock trade", () => {
      const result = map([
        bought,
        { ...closed, commission: 0.65 },
        { ...stock, commission: 9.99 },
      ]);
      const exercise = result.transactions.find((row) => row.handle === 2);
      const leg = result.transactions.find((row) => row.handle === 3);

      expect([exercise?.commission, leg?.commission, leg?.totalAmount]).toEqual(
        [0, 10.64, 6010.64],
      );
    });

    it.each([
      ["a price off the strike", { ...stock, price: 64 }, []],
      ["other units", { ...stock, quantity: 99 }, []],
      ["another date", { ...stock, date: "2025-03-11" }, []],
      ["a cash-linked purchase", stock, [3]],
    ])(
      "leaves the two rows as Money wrote them for %s",
      (_label, stockRow, cashLinked) => {
        const result = map([bought, closed, stockRow], { cashLinked });

        expect(
          result.transactions
            .filter((row) => row.handle !== 1)
            .map((row) => row.action),
        ).toEqual([InvestmentAction.SELL_TO_CLOSE, InvestmentAction.BUY]);
        expect(result.warnings.map((warning) => warning.code)).not.toContain(
          "optionExerciseRebuilt",
        );
      },
    );

    it("leaves a cash-linked close as the sale Money recorded", () => {
      const result = map([bought, closed, stock], { cashLinked: [2] });

      expect(result.transactions.find((row) => row.handle === 2)?.action).toBe(
        InvestmentAction.SELL_TO_CLOSE,
      );
    });
  });

  describe("an employee Exercise & Sell (act 19)", () => {
    // 25 options at a 20.00 strike sold at 50.00: Money pays 750.00 into
    // the grant account's cash and records no trade of the stock.
    const exerciseAndSell = {
      handle: 1,
      security: 4,
      action: MNY_ACTION.OPTION_EXERCISE,
      amount: -750,
      quantity: 25,
      price: 50,
    };

    it("rebuilds it as the exercise, a purchase at the strike and the sale", () => {
      const result = map([exerciseAndSell], { cashLinked: [1] });
      const [exercise, buy, sell] = result.transactions;

      expect(summary(result.transactions)).toEqual([
        [1, 4, InvestmentAction.OPTION_EXERCISE, 25, 20, 0, 0, 0],
        [null, 1, InvestmentAction.BUY, 25, 20, 0, 500, -500],
        [null, 1, InvestmentAction.SELL, 25, 50, 0, 1250, 1250],
      ]);
      expect(exercise.linkedInvestmentId).toBe(buy.id);
      expect([buy.linkedInvestmentId, sell.linkedInvestmentId]).toEqual([
        exercise.id,
        exercise.id,
      ]);
      expect([buy.basisAdjustment, sell.basisAdjustment]).toEqual([750, 0]);
      expect([buy.sourceHandle, sell.sourceHandle]).toEqual([1, 1]);
      // The purchase replays ahead of the sale it funds.
      expect(buy.id < sell.id).toBe(true);
      expect(result.warnings).toEqual([]);
    });

    it("carries Money's commission on the sale, the net still Money's cash", () => {
      const result = map(
        [{ ...exerciseAndSell, amount: -740.01, commission: 9.99 }],
        { cashLinked: [1] },
      );
      const sell = result.transactions[2];

      expect([sell.commission, sell.totalAmount, sell.cashAmount]).toEqual([
        9.99, 1240.01, 1240.01,
      ]);
    });

    it("moves no cash for a row Money paired with none", () => {
      const result = map([exerciseAndSell]);

      expect(result.transactions.map((row) => row.cashAmount)).toEqual([
        0, 0, 0,
      ]);
    });

    it("stays a record of the exercise when the grant has no strike", () => {
      const result = map([exerciseAndSell], {
        cashLinked: [1],
        grant: { ...GRANT, strike: null },
      });

      expect(result.transactions.map((row) => row.action)).toEqual([
        InvestmentAction.OPTION_EXERCISE,
      ]);
    });
  });
});
