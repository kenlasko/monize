import { replayPositionBasis } from "./position-basis-replay";
import {
  InvestmentAction,
  InvestmentTransaction,
} from "./entities/investment-transaction.entity";

describe("replayPositionBasis", () => {
  it("reads what a trade embedded in a split settled in from the split's account", () => {
    const buy = {
      id: "t1",
      userId: "u",
      accountId: "acc1",
      securityId: "sec1",
      action: InvestmentAction.BUY,
      transactionDate: "2024-01-10",
      createdAt: new Date("2024-01-10"),
      quantity: 10,
      price: 100,
      totalAmount: 1000,
      commission: 0,
      exchangeRate: 1.35,
      transactionSplitId: "split1",
    } as unknown as InvestmentTransaction;
    const currencyOf = (splitParent?: Map<string, string>) =>
      replayPositionBasis([buy], {
        settlement: {
          own: new Map(),
          brokerage: new Map([["acc1", "USD"]]),
          splitParent,
        },
        orphanTransferIn: "own_row",
      }).positions.get("acc1:sec1")?.currencyCode;

    expect(currencyOf(new Map([["split1", "CAD"]]))).toBe("CAD");
    expect(currencyOf()).toBe("USD");
  });

  it("folds a sub-0.0001 acquisition into the position instead of snapping it away (M-5)", () => {
    const buy = (
      id: string,
      quantity: number,
      totalAmount: number,
      date: string,
    ) =>
      ({
        id,
        accountId: "acc1",
        securityId: "sec1",
        action: InvestmentAction.BUY,
        transactionDate: date,
        quantity,
        price: totalAmount / quantity,
        totalAmount,
        commission: 0,
        exchangeRate: 1,
      }) as unknown as InvestmentTransaction;

    const { positions } = replayPositionBasis(
      [buy("t1", 0.00005, 5, "2024-01-10"), buy("t2", 1, 100, "2024-01-11")],
      {
        settlement: {
          own: new Map(),
          brokerage: new Map([["acc1", "USD"]]),
        },
        orphanTransferIn: "own_row",
      },
    );

    const position = positions.get("acc1:sec1");
    expect(position?.quantity).toBeCloseTo(1.00005, 8);
    expect(position?.costBasis).toBe(105);
  });

  // docs/specs/money-investment-activities.md sections 2.1 and 2.2.
  describe("a short position", () => {
    let seq = 0;
    const row = (
      action: InvestmentAction,
      quantity: number,
      totalAmount: number,
      extra: Partial<InvestmentTransaction> = {},
    ) =>
      ({
        id: `t${++seq}`,
        accountId: "acc1",
        securityId: "sec1",
        action,
        transactionDate: "2026-12-11",
        createdAt: new Date(seq),
        quantity,
        price: totalAmount / quantity,
        totalAmount,
        commission: 1,
        exchangeRate: 1,
        ...extra,
      }) as unknown as InvestmentTransaction;
    const replay = (rows: InvestmentTransaction[]) =>
      replayPositionBasis(rows, {
        settlement: {
          own: new Map(),
          brokerage: new Map([
            ["acc1", "USD"],
            ["acc2", "USD"],
          ]),
        },
        orphanTransferIn: "unknown",
      });

    it("holds a short sale's proceeds as a credit and realizes them on the cover (2.1)", () => {
      const sale = row(InvestmentAction.SHORT_SELL, 4, 99);
      const cover = row(InvestmentAction.BUY_TO_COVER, 4, 89);

      const opened = replay([sale]);
      expect(opened.positions.get("acc1:sec1")).toMatchObject({
        quantity: -4,
        costBasis: -99,
        basisGap: null,
      });
      expect(opened.steps.get(sale)?.disposal).toBeUndefined();

      const { positions, steps } = replay([sale, cover]);
      expect(positions.get("acc1:sec1")).toMatchObject({
        quantity: 0,
        costBasis: 0,
        basisGap: null,
      });
      expect(steps.get(cover)?.disposal).toEqual({
        basisRelieved: 89,
        proceeds: 99,
        settledProceeds: 99,
        gap: null,
        realizedGain: 10,
      });
    });

    it("relieves the credit in proportion on a partial cover", () => {
      const sale = row(InvestmentAction.SHORT_SELL, 4, 99);
      const cover = row(InvestmentAction.BUY_TO_COVER, 1, 23);

      const { positions, steps } = replay([sale, cover]);
      expect(positions.get("acc1:sec1")).toMatchObject({
        quantity: -3,
        costBasis: -74.25,
      });
      expect(steps.get(cover)?.disposal?.realizedGain).toBeCloseTo(1.75, 10);
    });

    it("acquires the units a cover buys beyond the short at the rest of its cost", () => {
      const sale = row(InvestmentAction.SHORT_SELL, 4, 99);
      const cover = row(InvestmentAction.BUY_TO_COVER, 5, 110);

      const { positions, steps } = replay([sale, cover]);
      expect(positions.get("acc1:sec1")).toMatchObject({
        quantity: 1,
        costBasis: 22,
      });
      expect(steps.get(cover)?.disposal?.realizedGain).toBe(11);
      expect(steps.get(cover)?.acquired).toBe(22);
    });

    it("keeps the cost of a purchase of no units on a short, covering nothing", () => {
      const sale = row(InvestmentAction.SHORT_SELL, 4, 99);
      const fee = row(InvestmentAction.BUY, 0, 25, { price: 25 });

      const { positions, steps } = replay([sale, fee]);
      expect(positions.get("acc1:sec1")).toMatchObject({
        quantity: -4,
        costBasis: -74,
      });
      expect(steps.get(fee)?.disposal).toBeUndefined();
      expect(steps.get(fee)?.acquired).toBe(25);
    });

    it("sells the held shares first and shorts only the rest", () => {
      const buy = row(InvestmentAction.BUY, 2, 41);
      const sale = row(InvestmentAction.SHORT_SELL, 4, 99);

      const { positions, steps } = replay([buy, sale]);
      expect(positions.get("acc1:sec1")).toMatchObject({
        quantity: -2,
        costBasis: -49.5,
        basisGap: null,
      });
      expect(steps.get(sale)?.disposal).toMatchObject({
        basisRelieved: 41,
        proceeds: 49.5,
        realizedGain: 8.5,
      });
    });

    it("moves the credit with a short moved between accounts (2.2)", () => {
      const sale = row(InvestmentAction.SHORT_SELL, 4, 99);
      // Money's pair: the receiving account gives up units, the sending one
      // gets them back. Written in one statement, as a transfer's legs are.
      const out = row(InvestmentAction.TRANSFER_OUT, 4, 0, {
        accountId: "acc2",
        createdAt: new Date(1000),
      });
      const back = row(InvestmentAction.TRANSFER_IN, 4, 0, {
        createdAt: new Date(1000),
        linkedTransactionId: out.id,
      });
      (out as { linkedTransactionId: string }).linkedTransactionId = back.id;
      const cover = row(InvestmentAction.BUY_TO_COVER, 4, 89, {
        accountId: "acc2",
        createdAt: new Date(2000),
      });

      const { positions, steps } = replay([sale, back, out, cover]);
      expect(positions.get("acc1:sec1")).toMatchObject({
        quantity: 0,
        costBasis: 0,
      });
      expect(positions.get("acc2:sec1")).toMatchObject({
        quantity: 0,
        costBasis: 0,
        basisGap: null,
      });
      expect(steps.get(cover)?.disposal?.realizedGain).toBe(10);
    });

    it("realizes a moved short's gain when all four rows share one instant, as an import writes them", () => {
      // Money's journal order (htrn): the sale in Depot B, the transfer's IN
      // leg back in B and its OUT leg in A, then the cover in A. One import
      // statement writes them all, so only the id orders them.
      const at = { createdAt: new Date(5000) };
      const sale = row(InvestmentAction.SHORT_SELL, 4, 99, {
        ...at,
        id: "j1",
      });
      const back = row(InvestmentAction.TRANSFER_IN, 4, 0, {
        ...at,
        id: "j2",
        linkedTransactionId: "j3",
      });
      const out = row(InvestmentAction.TRANSFER_OUT, 4, 0, {
        ...at,
        id: "j3",
        accountId: "acc2",
        linkedTransactionId: "j2",
      });
      const cover = row(InvestmentAction.BUY_TO_COVER, 4, 89, {
        ...at,
        id: "j4",
        accountId: "acc2",
      });

      const { positions, steps } = replay([sale, back, out, cover]);
      expect(steps.get(cover)?.disposal).toMatchObject({
        gap: null,
        realizedGain: 10,
      });
      expect(positions.get("acc1:sec1")).toMatchObject({
        quantity: 0,
        costBasis: 0,
      });
    });

    it("reads a transfer out of shares never held as an oversell, not a short, when its paired leg is not replayed", () => {
      const out = row(InvestmentAction.TRANSFER_OUT, 4, 0, {
        accountId: "acc2",
        linkedTransactionId: "elsewhere",
      });
      const buy = row(InvestmentAction.BUY, 4, 89, { accountId: "acc2" });

      const { positions, steps } = replay([out, buy]);
      expect(steps.get(out)?.disposal).toBeUndefined();
      // The purchase is a purchase, not a cover with a gain of its own.
      expect(steps.get(buy)?.disposal).toBeUndefined();
      expect(positions.get("acc2:sec1")?.quantity).toBe(0);
    });

    it("reads an oversold transfer whose paired leg reduces no short as an oversell, not a short", () => {
      // Legacy history missing a purchase in acc2: 4 move to acc1, which is
      // not short, and a later purchase in acc2 is a purchase.
      const out = row(InvestmentAction.TRANSFER_OUT, 4, 0, {
        accountId: "acc2",
        createdAt: new Date(1000),
      });
      const into = row(InvestmentAction.TRANSFER_IN, 4, 0, {
        createdAt: new Date(1000),
        linkedTransactionId: out.id,
      });
      (out as { linkedTransactionId: string }).linkedTransactionId = into.id;
      const buy = row(InvestmentAction.BUY, 4, 89, {
        accountId: "acc2",
        createdAt: new Date(2000),
      });

      const { positions, steps } = replay([out, into, buy]);
      expect(steps.get(buy)?.disposal).toBeUndefined();
      expect(positions.get("acc2:sec1")?.quantity).toBe(0);
      expect(positions.get("acc1:sec1")?.quantity).toBe(4);
    });

    it("still reads a plain sale of shares never held as an unknown basis", () => {
      const sale = row(InvestmentAction.SELL, 4, 99);
      const buy = row(InvestmentAction.BUY, 4, 89);

      const { positions, steps } = replay([sale, buy]);
      expect(steps.get(sale)?.disposal?.realizedGain).toBeNull();
      expect(positions.get("acc1:sec1")?.quantity).toBe(0);
      expect(steps.get(buy)?.disposal).toBeUndefined();
    });
  });

  // docs/specs/stock-options.md truth tables A and D: an option contract is a
  // unit, its premium the price; the four trades fold as BUY, SELL,
  // SHORT_SELL and BUY_TO_COVER.
  describe("option trades", () => {
    let seq = 1000;
    const row = (
      action: InvestmentAction,
      quantity: number,
      price: number,
      commission: number,
      totalAmount: number,
    ) =>
      ({
        id: `o${++seq}`,
        accountId: "acc1",
        securityId: "opt1",
        action,
        transactionDate: "2026-12-11",
        createdAt: new Date(seq),
        quantity,
        price,
        totalAmount,
        commission,
        exchangeRate: 1,
      }) as unknown as InvestmentTransaction;
    const replay = (rows: InvestmentTransaction[]) =>
      replayPositionBasis(rows, {
        settlement: {
          own: new Map(),
          brokerage: new Map([["acc1", "USD"]]),
        },
        orphanTransferIn: "unknown",
      });

    it("opens a long at the premium plus fee and closes half at the proceeds net of fee (A)", () => {
      const open = row(InvestmentAction.BUY_TO_OPEN, 200, 3.5, 1.3, 701.3);
      const close = row(InvestmentAction.SELL_TO_CLOSE, 100, 5, 0.65, 499.35);

      const opened = replay([open]);
      expect(opened.positions.get("acc1:opt1")).toMatchObject({
        quantity: 200,
        costBasis: 701.3,
      });
      expect(opened.steps.get(open)?.acquired).toBe(701.3);

      const { positions, steps } = replay([open, close]);
      expect(positions.get("acc1:opt1")).toMatchObject({
        quantity: 100,
        costBasis: 350.65,
      });
      const disposal = steps.get(close)?.disposal;
      expect(disposal?.basisRelieved).toBeCloseTo(350.65, 10);
      expect(disposal?.proceeds).toBe(499.35);
      expect(disposal?.realizedGain).toBeCloseTo(148.7, 10);
    });

    it("writes a short whose credit is the premium net of fee and realizes it on the close (D)", () => {
      const write = row(InvestmentAction.SELL_TO_OPEN, 100, 1.2, 0.65, 119.35);
      const cover = row(InvestmentAction.BUY_TO_CLOSE, 100, 0.4, 0.65, 40.65);

      const opened = replay([write]);
      expect(opened.positions.get("acc1:opt1")).toMatchObject({
        quantity: -100,
        costBasis: -119.35,
        basisGap: null,
      });
      expect(opened.steps.get(write)?.disposal).toBeUndefined();

      const { positions, steps } = replay([write, cover]);
      expect(positions.get("acc1:opt1")).toMatchObject({
        quantity: 0,
        costBasis: 0,
      });
      const disposal = steps.get(cover)?.disposal;
      expect(disposal?.basisRelieved).toBe(40.65);
      expect(disposal?.proceeds).toBe(119.35);
      expect(disposal?.realizedGain).toBeCloseTo(78.7, 10);
    });

    // SO-2: an expiry closes the whole position at zero, dated the row's
    // date with its quantity, as a sale at 0 / a cover costing 0 would.
    it("expires the rest of a long, realizing minus its basis (table A, row 3)", () => {
      const open = row(InvestmentAction.BUY_TO_OPEN, 200, 3.5, 1.3, 701.3);
      const close = row(InvestmentAction.SELL_TO_CLOSE, 100, 5, 0.65, 499.35);
      const expire = row(InvestmentAction.EXPIRATION, 100, 0, 0, 0);

      const { positions, steps } = replay([open, close, expire]);
      expect(positions.get("acc1:opt1")).toMatchObject({
        quantity: 0,
        costBasis: 0,
        basisGap: null,
      });
      const step = steps.get(expire);
      expect(step?.quantity).toBe(0);
      expect(step?.disposal?.basisRelieved).toBeCloseTo(350.65, 10);
      expect(step?.disposal?.proceeds).toBe(0);
      expect(step?.disposal?.gap).toBeNull();
      expect(step?.disposal?.realizedGain).toBeCloseTo(-350.65, 10);
    });

    it("expires a written call, realizing its credit (table D)", () => {
      const write = row(InvestmentAction.SELL_TO_OPEN, 100, 1.2, 0.65, 119.35);
      const expire = row(InvestmentAction.EXPIRATION, 100, 0, 0, 0);

      const { positions, steps } = replay([write, expire]);
      expect(positions.get("acc1:opt1")).toMatchObject({
        quantity: 0,
        costBasis: 0,
      });
      const disposal = steps.get(expire)?.disposal;
      expect(disposal?.basisRelieved).toBe(0);
      expect(disposal?.proceeds).toBeCloseTo(119.35, 10);
      expect(disposal?.realizedGain).toBeCloseTo(119.35, 10);
    });

    it("leaves the gain unknown, never 0, when the basis is unknown", () => {
      // An unpriced purchase: its units joined, no cost did.
      const open = row(InvestmentAction.BUY_TO_OPEN, 100, 0, 0, 0);
      const expire = row(InvestmentAction.EXPIRATION, 100, 0, 0, 0);

      const { positions, steps } = replay([open, expire]);
      expect(positions.get("acc1:opt1")?.quantity).toBe(0);
      const disposal = steps.get(expire)?.disposal;
      expect(disposal?.gap).toBe("unpriced_acquisition");
      expect(disposal?.realizedGain).toBeNull();
    });

    it("leaves the gain unknown on a position below zero only because history oversold it", () => {
      const oversell = row(InvestmentAction.SELL, 100, 1, 0, 100);
      const expire = row(InvestmentAction.EXPIRATION, 100, 0, 0, 0);

      const { steps } = replay([oversell, expire]);
      expect(steps.get(expire)?.disposal?.realizedGain).toBeNull();
    });
  });

  // SO-3 (docs/specs/stock-options.md section 6.3, tables B and C): an
  // EXERCISE or ASSIGNMENT closes option units and realizes nothing; what it
  // relieved rides on the linked stock leg's `basisAdjustment`.
  describe("exercise and assignment", () => {
    let seq = 2000;
    const row = (
      securityId: string,
      action: InvestmentAction,
      quantity: number,
      price: number,
      commission: number,
      totalAmount: number,
      link: { basisAdjustment: number | null } | null = null,
    ) =>
      ({
        id: `x${++seq}`,
        accountId: "acc1",
        securityId,
        action,
        transactionDate: "2026-12-11",
        createdAt: new Date(seq),
        quantity,
        price,
        totalAmount,
        commission,
        exchangeRate: 1,
        linkedTransactionId: link ? "leg" : null,
        exerciseLeg: link !== null,
        basisAdjustment: link ? link.basisAdjustment : null,
      }) as unknown as InvestmentTransaction;
    const replay = (rows: InvestmentTransaction[]) =>
      replayPositionBasis(rows, {
        settlement: {
          own: new Map(),
          brokerage: new Map([["acc1", "USD"]]),
        },
        orphanTransferIn: "unknown",
      });

    it("table C: exercising a long call relieves its basis and realizes nothing", () => {
      const open = row(
        "opt1",
        InvestmentAction.BUY_TO_OPEN,
        200,
        3.5,
        1.3,
        701.3,
      );
      const close = row(
        "opt1",
        InvestmentAction.SELL_TO_CLOSE,
        100,
        5,
        0.65,
        499.35,
      );
      const exercise = row("opt1", InvestmentAction.EXERCISE, 100, 60, 0, 0);

      const { positions, steps } = replay([open, close, exercise]);
      expect(positions.get("acc1:opt1")).toMatchObject({
        quantity: 0,
        costBasis: 0,
        basisGap: null,
      });
      const step = steps.get(exercise);
      expect(step?.exerciseRelieved).toBeCloseTo(350.65, 10);
      expect(step?.disposal).toBeUndefined();
    });

    it("table C: the stock leg's cost is the strike trade plus the call's basis", () => {
      const buy = row("stk1", InvestmentAction.BUY, 100, 60, 0, 6000, {
        basisAdjustment: 350.65,
      });
      const { positions, steps } = replay([buy]);
      expect(positions.get("acc1:stk1")).toMatchObject({ quantity: 100 });
      expect(positions.get("acc1:stk1")?.costBasis).toBeCloseTo(6350.65, 10);
      expect(steps.get(buy)?.acquired).toBeCloseTo(6350.65, 10);
      expect(steps.get(buy)?.basisAdjustment).toBeCloseTo(350.65, 10);
    });

    it("table B: an assignment of a written put relieves its credit and realizes nothing", () => {
      const write = row(
        "opt1",
        InvestmentAction.SELL_TO_OPEN,
        100,
        2,
        0.65,
        199.35,
      );
      const assign = row("opt1", InvestmentAction.ASSIGNMENT, 100, 50, 0, 0);

      const { positions, steps } = replay([write, assign]);
      expect(positions.get("acc1:opt1")).toMatchObject({
        quantity: 0,
        costBasis: 0,
      });
      const step = steps.get(assign);
      expect(step?.exerciseRelieved).toBeCloseTo(199.35, 10);
      expect(step?.disposal).toBeUndefined();
    });

    it("table B: the stock leg's cost is the strike trade less the put's credit", () => {
      const buy = row("stk1", InvestmentAction.BUY, 100, 50, 0, 5000, {
        basisAdjustment: -199.35,
      });
      const { positions } = replay([buy]);
      expect(positions.get("acc1:stk1")?.costBasis).toBeCloseTo(4800.65, 10);
    });

    it("a long put's exercise sells the stock for the strike less the put's basis", () => {
      const open = row("opt1", InvestmentAction.BUY_TO_OPEN, 100, 3, 0, 300);
      const exercise = row("opt1", InvestmentAction.EXERCISE, 100, 50, 0, 0);
      expect(
        replay([open, exercise]).steps.get(exercise)?.exerciseRelieved,
      ).toBe(300);

      const held = row("stk1", InvestmentAction.BUY, 100, 45, 0, 4500);
      const sell = row("stk1", InvestmentAction.SELL, 100, 50, 0, 5000, {
        basisAdjustment: -300,
      });
      const disposal = replay([held, sell]).steps.get(sell)?.disposal;
      expect(disposal?.proceeds).toBe(4700);
      expect(disposal?.basisRelieved).toBe(4500);
      expect(disposal?.realizedGain).toBe(200);
    });

    it("a written call's assignment sells the stock for the strike plus the call's credit", () => {
      const write = row(
        "opt1",
        InvestmentAction.SELL_TO_OPEN,
        100,
        2,
        0.65,
        199.35,
      );
      const assign = row("opt1", InvestmentAction.ASSIGNMENT, 100, 60, 0, 0);
      expect(
        replay([write, assign]).steps.get(assign)?.exerciseRelieved,
      ).toBeCloseTo(199.35, 10);

      const held = row("stk1", InvestmentAction.BUY, 100, 40, 0, 4000);
      const sell = row("stk1", InvestmentAction.SELL, 100, 60, 0, 6000, {
        basisAdjustment: 199.35,
      });
      const disposal = replay([held, sell]).steps.get(sell)?.disposal;
      expect(disposal?.proceeds).toBeCloseTo(6199.35, 10);
      expect(disposal?.realizedGain).toBeCloseTo(2199.35, 10);
    });

    it("relieves an unknown basis as unknown, never as 0", () => {
      const open = row("opt1", InvestmentAction.BUY_TO_OPEN, 100, 0, 0, 0);
      const exercise = row("opt1", InvestmentAction.EXERCISE, 100, 60, 0, 0);
      expect(
        replay([open, exercise]).steps.get(exercise)?.exerciseRelieved,
      ).toBeNull();
    });

    it("treats a stock leg whose adjustment is unknown as an unknown cost or proceeds", () => {
      const buy = row("stk1", InvestmentAction.BUY, 100, 60, 0, 6000, {
        basisAdjustment: null,
      });
      const bought = replay([buy]);
      expect(bought.steps.get(buy)?.acquired).toBeNull();
      expect(bought.positions.get("acc1:stk1")?.basisGap).toBe(
        "exercise_basis_unknown",
      );

      const held = row("stk2", InvestmentAction.BUY, 100, 40, 0, 4000);
      const sell = row("stk2", InvestmentAction.SELL, 100, 60, 0, 6000, {
        basisAdjustment: null,
      });
      const disposal = replay([held, sell]).steps.get(sell)?.disposal;
      expect(disposal?.gap).toBe("exercise_basis_unknown");
      expect(disposal?.realizedGain).toBeNull();
    });

    it("still states the cash a stock leg with an unknown adjustment moved", () => {
      const buy = row("stk1", InvestmentAction.BUY, 100, 60, 9.99, 6009.99, {
        basisAdjustment: null,
      });
      expect(replay([buy]).steps.get(buy)?.cashFlow).toBeCloseTo(6009.99, 10);

      const held = row("stk2", InvestmentAction.BUY, 100, 40, 0, 4000);
      const sell = row("stk2", InvestmentAction.SELL, 100, 60, 9.99, 5990.01, {
        basisAdjustment: null,
      });
      expect(replay([held, sell]).steps.get(sell)?.cashFlow).toBeCloseTo(
        5990.01,
        10,
      );
    });

    it("leaves the cash flow to `acquired` when the adjustment is known", () => {
      const buy = row("stk1", InvestmentAction.BUY, 100, 60, 0, 6000, {
        basisAdjustment: 350.65,
      });
      expect(replay([buy]).steps.get(buy)?.cashFlow).toBeUndefined();
    });

    it("keeps the cost and proceeds of a BUY or SELL linked to its accrued interest, not an exercise", () => {
      // The KMyMoney and Money imports link a trade to its INTEREST
      // companion: exercise_leg is false and basis_adjustment NULL, which
      // reads as no adjustment, never as an unknown option basis.
      const interestLinked = (r: InvestmentTransaction) =>
        ({
          ...r,
          linkedTransactionId: "interest-companion",
          exerciseLeg: false,
          basisAdjustment: null,
        }) as unknown as InvestmentTransaction;
      const buy = interestLinked(
        row("stk1", InvestmentAction.BUY, 100, 60, 9.99, 6009.99),
      );
      const bought = replay([buy]);
      expect(bought.steps.get(buy)?.acquired).toBeCloseTo(6009.99, 10);
      expect(bought.positions.get("acc1:stk1")?.basisGap).toBeNull();
      expect(bought.positions.get("acc1:stk1")?.costBasis).toBeCloseTo(
        6009.99,
        10,
      );

      const held = row("stk2", InvestmentAction.BUY, 100, 40, 0, 4000);
      const sell = interestLinked(
        row("stk2", InvestmentAction.SELL, 100, 60, 0, 6000),
      );
      const disposal = replay([held, sell]).steps.get(sell)?.disposal;
      expect(disposal?.gap).toBeNull();
      expect(disposal?.proceeds).toBe(6000);
      expect(disposal?.realizedGain).toBe(2000);
    });

    it("keeps a known-nothing adjustment of 0 known", () => {
      const buy = row("stk1", InvestmentAction.BUY, 100, 60, 0, 6000, {
        basisAdjustment: 0,
      });
      expect(replay([buy]).steps.get(buy)?.acquired).toBe(6000);
    });
  });

  // docs/specs/adjust-cost-basis.md sections 3 and 5 (INV-HOLDING-005).
  describe("a cost basis adjustment", () => {
    let seq = 0;
    const row = (
      action: InvestmentAction,
      extra: Partial<InvestmentTransaction> = {},
    ) =>
      ({
        id: `t${++seq}`,
        accountId: "acc1",
        securityId: "sec1",
        action,
        transactionDate: "2026-03-31",
        quantity: 0,
        price: null,
        totalAmount: 0,
        commission: 0,
        exchangeRate: 1,
        basisAdjustment: null,
        linkedTransactionId: null,
        exerciseLeg: false,
        security: { id: "sec1", currencyCode: "USD" },
        ...extra,
      }) as unknown as InvestmentTransaction;
    const buy = (quantity: number, price: number, exchangeRate = 1) =>
      row(InvestmentAction.BUY, {
        quantity,
        price,
        totalAmount: quantity * price,
        exchangeRate,
      });
    const sell = (quantity: number, price: number, exchangeRate = 1) =>
      row(InvestmentAction.SELL, {
        quantity,
        price,
        totalAmount: quantity * price,
        exchangeRate,
      });
    const adjust = (basisAdjustment: number | null, exchangeRate = 1) =>
      row(InvestmentAction.ADJUST_COST_BASIS, {
        basisAdjustment,
        exchangeRate,
      });
    const replay = (
      rows: InvestmentTransaction[],
      options: Partial<Parameters<typeof replayPositionBasis>[1]> = {},
    ) => {
      // Entered in the order listed.
      rows.forEach((entry, index) => {
        entry.createdAt = new Date(index);
      });
      return replayPositionBasis(rows, {
        settlement: { own: new Map(), brokerage: new Map([["acc1", "CAD"]]) },
        orphanTransferIn: "own_row",
        ...options,
      });
    };
    const positionOf = (rows: InvestmentTransaction[]) =>
      replay(rows).positions.get("acc1:sec1");

    it("changes the basis a later sale relieves, and realizes nothing itself", () => {
      const adjustment = adjust(-500);
      const sale = sell(1000, 12);
      const { positions, steps } = replay([buy(1000, 10.5), adjustment, sale]);

      expect(steps.get(adjustment)).toMatchObject({ basisGap: null });
      expect(steps.get(adjustment)?.disposal).toBeUndefined();
      expect(steps.get(adjustment)?.acquired).toBeUndefined();
      expect(steps.get(adjustment)?.cashFlow).toBeUndefined();
      expect(steps.get(sale)?.disposal).toMatchObject({
        basisRelieved: 10000,
        realizedGain: 2000,
      });
      expect(positions.get("acc1:sec1")).toMatchObject({
        quantity: 0,
        costBasis: 0,
      });
    });

    it("leaves a sale before it as it was", () => {
      const before = sell(400, 12);
      const after = sell(300, 12);
      const { steps } = replay([buy(1000, 10.5), before, adjust(300), after]);
      expect(steps.get(before)?.disposal?.realizedGain).toBe(600);
      expect(steps.get(after)?.disposal).toMatchObject({
        basisRelieved: 3300,
        realizedGain: 300,
      });
    });

    it("converts the change at its own row's rate, and not at all in the security's currency", () => {
      const rows = [buy(100, 10, 1.3), adjust(50, 1.4)];
      expect(positionOf(rows)).toMatchObject({
        costBasis: 1370,
        currencyCode: "CAD",
      });
      expect(
        replay(rows, { inSecurityCurrency: true }).positions.get("acc1:sec1"),
      ).toMatchObject({ costBasis: 1050, basisGap: null });
    });

    it("joins a basis kept in the security's currency whatever the account's cash is in", () => {
      // Bought from a USD funding account, in a brokerage whose cash is CAD.
      const bought = { ...buy(100, 10), fundingAccountId: "usd-cash" };
      const { positions } = replay(
        [bought as InvestmentTransaction, adjust(50, 1.4)],
        {
          settlement: {
            own: new Map([["usd-cash", "USD"]]),
            brokerage: new Map([["acc1", "CAD"]]),
          },
        },
      );
      expect(positions.get("acc1:sec1")).toMatchObject({
        costBasis: 1050,
        currencyCode: "USD",
        basisGap: null,
      });
    });

    it("converts at the market rate of its own date into a reporting currency, or is unknown", () => {
      const rows = () =>
        [
          { ...buy(100, 10, 1.3), transactionDate: "2026-01-10" },
          adjust(50, 1.4),
        ] as InvestmentTransaction[];
      const inEuros = (march: number | null) =>
        replay(rows(), {
          targetCurrency: "EUR",
          rateFor: (from, _to, date) =>
            from !== "CAD" ? null : date === "2026-01-10" ? 0.7 : march,
        }).positions.get("acc1:sec1");

      // 1,300 CAD at 0.70, and 70 CAD at 0.65.
      expect(inEuros(0.65)?.costBasis).toBeCloseTo(955.5, 8);
      expect(inEuros(0.65)?.basisGap).toBeNull();
      expect(inEuros(null)?.basisGap).toBe("mixed_basis_currency");
    });

    it.each([
      [
        "takes off more than there is",
        -1000.01,
        1,
        "basis_adjustment_unusable",
      ],
      ["carries no amount", null, 1, "basis_adjustment_unusable"],
      ["cannot be converted", 50, 0, "mixed_basis_currency"],
    ])(
      "makes the basis unknown when the change %s",
      (_label, amount, rate, gap) => {
        const sale = sell(100, 12);
        const { steps } = replay([
          buy(100, 10),
          adjust(amount as number | null, rate as number),
          sale,
        ]);
        expect(steps.get(sale)?.disposal).toMatchObject({
          gap,
          realizedGain: null,
        });
      },
    );

    it("does nothing to a flat or a short position, and the next lot's basis is known", () => {
      expect(positionOf([adjust(500), buy(10, 10)])).toMatchObject({
        costBasis: 100,
        basisGap: null,
      });
      const short = row(InvestmentAction.SHORT_SELL, {
        quantity: 4,
        price: 25,
        totalAmount: 100,
      });
      expect(positionOf([short, adjust(500)])).toMatchObject({
        quantity: -4,
        costBasis: -100,
        basisGap: null,
      });
    });

    it("keeps an earlier reason the basis was unknown", () => {
      const add = row(InvestmentAction.ADD_SHARES, { quantity: 5 });
      const known = positionOf([add])?.basisGap;
      expect(known).not.toBeNull();
      expect(positionOf([add, adjust(-9999)])?.basisGap).toBe(known);
    });
  });
});
