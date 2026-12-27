import {
  InvestmentAction,
  InvestmentTransaction,
} from "../securities/entities/investment-transaction.entity";
import {
  annualizedReturnPercent,
  PositionFlow,
  positionFlowOf,
} from "./annualized-return.util";

/** Only the columns a flow reads. */
function row(over: Partial<InvestmentTransaction>): InvestmentTransaction {
  return {
    action: InvestmentAction.BUY,
    transactionDate: "2021-01-01",
    quantity: 0,
    price: 0,
    totalAmount: 0,
    commission: 0,
    linkedTransactionId: null,
    exerciseLeg: false,
    basisAdjustment: null,
    ...over,
  } as InvestmentTransaction;
}

describe("positionFlowOf", () => {
  const cashOf = (over: Partial<InvestmentTransaction>, relieved = 0) =>
    positionFlowOf(row(over), 10, relieved).cash;

  it("puts a purchase in at its total, fees included", () => {
    expect(cashOf({ quantity: 10, price: 100, totalAmount: 1005 })).toBe(-1005);
  });

  it("cannot say what an unpriced purchase cost", () => {
    expect(cashOf({ quantity: 10 })).toBeNull();
  });

  it("takes a sale, a distribution and returned capital out at the total", () => {
    expect(cashOf({ action: InvestmentAction.SELL, totalAmount: 495 })).toBe(
      495,
    );
    expect(cashOf({ action: InvestmentAction.REDEEM, totalAmount: 495 })).toBe(
      495,
    );
    expect(
      cashOf({
        action: InvestmentAction.DIVIDEND,
        totalAmount: 85,
        commission: 15,
      }),
    ).toBe(85);
    expect(
      cashOf({ action: InvestmentAction.RETURN_OF_CAPITAL, totalAmount: 40 }),
    ).toBe(40);
  });

  it("cannot say what a sale with no proceeds fetched", () => {
    expect(cashOf({ action: InvestmentAction.SELL, quantity: 5 })).toBeNull();
  });

  it("counts an expense charged to the position as money put in", () => {
    expect(
      cashOf({ action: InvestmentAction.MISC_EXPENSE, totalAmount: 12 }),
    ).toBe(-12);
  });

  it("moves no money for a reinvestment or a split", () => {
    expect(
      cashOf({ action: InvestmentAction.REINVEST, quantity: 1, price: 100 }),
    ).toBe(0);
    expect(cashOf({ action: InvestmentAction.SPLIT, quantity: 2 })).toBe(0);
  });

  it("leaves a share movement to be valued at a close", () => {
    const shares = (action: InvestmentAction) =>
      positionFlowOf(row({ action, quantity: 5 }), 10, null);
    expect(shares(InvestmentAction.ADD_SHARES)).toMatchObject({
      cash: 0,
      shares: 5,
    });
    expect(shares(InvestmentAction.TRANSFER_OUT)).toMatchObject({
      cash: 0,
      shares: -5,
    });
  });

  it("carries an exercised option's cost out of the option and into the sale", () => {
    expect(cashOf({ action: InvestmentAction.EXERCISE }, 100)).toBe(100);
    expect(
      positionFlowOf(row({ action: InvestmentAction.EXERCISE }), 1, null).cash,
    ).toBeNull();
    // A long put exercised at 90 for a 5 premium: the sale came to 85.
    expect(
      cashOf({
        action: InvestmentAction.SELL,
        totalAmount: 90,
        linkedTransactionId: "opt",
        exerciseLeg: true,
        basisAdjustment: -5,
      }),
    ).toBe(85);
    expect(
      cashOf({
        action: InvestmentAction.SELL,
        totalAmount: 90,
        linkedTransactionId: "opt",
        exerciseLeg: true,
      }),
    ).toBeNull();
  });
});

describe("annualizedReturnPercent", () => {
  const flow = (
    date: string,
    cash: number | null,
    over: Partial<PositionFlow> = {},
  ): PositionFlow => ({ date, cash, shares: 0, quantityAfter: 10, ...over });

  const rate = (
    flows: PositionFlow[],
    marketValue: number | null,
    over: Partial<Parameters<typeof annualizedReturnPercent>[0]> = {},
  ) =>
    annualizedReturnPercent({
      flows,
      quantity: 10,
      marketValue,
      asOfDate: "2023-01-01",
      closeOnOrBefore: () => null,
      ...over,
    });

  it("is the XIRR of the issue's dividend (#3319), not the total annualized", () => {
    // x^2 - 0.5x - 1 = 0 -> x = 1.2807764; the old formula printed 22.49.
    expect(
      rate([flow("2021-01-01", -1000), flow("2022-01-01", 500)], 1000),
    ).toBe(28.0776);
  });

  it("weights a later purchase from its own date", () => {
    // Solves -1,000 @ 0, -9,000 @ 546 days, +11,000 @ 730.
    expect(
      rate([flow("2021-01-01", -1000), flow("2022-07-01", -9000)], 11000),
    ).toBe(15.3142);
  });

  it("counts what a partial sale already realized", () => {
    // x^2 - x - 0.5 = 0 -> x = 1.3660254.
    expect(
      rate([flow("2021-01-01", -1000), flow("2022-01-01", 1000)], 500),
    ).toBe(36.6025);
  });

  it("values shares that moved without money at the close on their date", () => {
    const flows = [flow("2021-01-01", 0, { shares: 10 })];
    const closeOnOrBefore = (date: string) =>
      date === "2021-01-01" ? 100 : null;
    expect(rate(flows, 1210, { closeOnOrBefore })).toBeCloseTo(10, 4);
    expect(rate(flows, 1210)).toBeNull();
  });

  it("starts at 30 days", () => {
    const flows = [flow("2021-01-01", -1000)];
    expect(rate(flows, 1010, { asOfDate: "2021-01-30" })).toBeNull();
    // 1.01^(365/30) - 1
    expect(rate(flows, 1010, { asOfDate: "2021-01-31" })).toBeCloseTo(
      12.8693,
      3,
    );
  });

  it("is -100% when everything put in was lost", () => {
    expect(rate([flow("2021-01-01", -1000)], 0)).toBe(-100);
  });

  it("solves a position worth nothing that paid something back", () => {
    expect(rate([flow("2021-01-01", -1000), flow("2022-01-01", 500)], 0)).toBe(
      -50,
    );
  });

  it("is unknown when a flow, the value or the history is", () => {
    const bought = flow("2021-01-01", -1000);
    expect(rate([bought], null)).toBeNull();
    expect(rate([], 1000)).toBeNull();
    expect(rate([flow("2021-01-01", 0)], 1000)).toBeNull();
    expect(rate([bought, flow("2022-01-01", null)], 1000)).toBeNull();
    // The holding has five shares the ledger never saw arrive.
    expect(rate([bought], 1500, { quantity: 15 })).toBeNull();
  });

  it("is unknown when the schedule has several rates", () => {
    // Clears at both 10% and 20%.
    expect(
      rate(
        [
          flow("2021-01-01", -1000),
          flow("2022-01-01", 2300),
          flow("2023-01-01", -1320),
        ],
        0,
      ),
    ).toBeNull();
  });

  it("is unknown for a position that was ever short overnight", () => {
    // Sold for 100, now 50 to buy back: a gain the rate would print as -29%.
    expect(
      rate([flow("2021-01-01", 100, { quantityAfter: -10 })], -50, {
        quantity: -10,
      }),
    ).toBeNull();
    // A same-day sale entered before its purchase is not a short.
    expect(
      rate(
        [
          flow("2021-01-01", 100, { quantityAfter: -1 }),
          flow("2021-01-01", -1100),
        ],
        1210,
      ),
    ).toBeCloseTo(10, 4);
  });
});
