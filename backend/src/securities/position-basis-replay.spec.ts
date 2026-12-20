import { replayPositionBasis } from "./position-basis-replay";
import {
  InvestmentAction,
  InvestmentTransaction,
} from "./entities/investment-transaction.entity";

describe("replayPositionBasis", () => {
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
});
