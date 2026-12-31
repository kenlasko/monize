import { EntityManager } from "typeorm";
import {
  EmbeddedSeriesCarry,
  matchCarriedRows,
  readEmbeddedSeriesCarry,
  takeCarriedCharges,
  takeCarriedSeries,
} from "./embedded-series-carry";

const carry = (
  over: Partial<EmbeddedSeriesCarry> = {},
): EmbeddedSeriesCarry => ({
  securityId: "sec-1",
  action: "BUY",
  quantity: 10,
  transactionDate: "2026-10-15",
  bondInstrumentId: "series-1",
  commission: 0,
  incomeCategoryId: null,
  charges: [],
  ...over,
});

const incoming = (over: Record<string, unknown> = {}) => ({
  securityId: "sec-1",
  action: "BUY",
  quantity: 10,
  transactionDate: "2026-10-15",
  ...over,
});

describe("readEmbeddedSeriesCarry", () => {
  it("reads the parent's embedded rows with their series, in id order, scoped to the user", async () => {
    const query = jest
      .fn()
      .mockResolvedValueOnce([
        {
          id: "it-1",
          account_id: "brk-1",
          security_id: "sec-1",
          action: "BUY",
          quantity: "10.00000000",
          tx_date: "2026-10-15",
          bond_instrument_id: null,
          commission: "20.30000000",
          income_category_id: null,
          price: "100.0000000000",
          recorded_price_currency: "USD",
        },
        {
          id: "it-2",
          account_id: "brk-2",
          security_id: "sec-1",
          action: "DIVIDEND",
          quantity: null,
          tx_date: "2026-10-15",
          bond_instrument_id: null,
          commission: null,
          income_category_id: "cat-income",
          price: null,
          recorded_price_currency: null,
        },
      ])
      .mockResolvedValueOnce([
        {
          investment_transaction_id: "it-1",
          kind: "FEE",
          amount: "5.30000000",
          category_id: "cat-fees",
          memo: "Broker",
          needs_review: false,
          category_name: "Fees",
        },
        {
          investment_transaction_id: "it-1",
          kind: "TAX",
          amount: "15.00000000",
          category_id: null,
          memo: null,
          needs_review: true,
          category_name: null,
        },
      ]);
    const rows = await readEmbeddedSeriesCarry(
      { query } as unknown as EntityManager,
      "user-1",
      "parent-1",
    );
    expect(rows).toEqual([
      {
        accountId: "brk-1",
        securityId: "sec-1",
        action: "BUY",
        quantity: 10,
        transactionDate: "2026-10-15",
        bondInstrumentId: null,
        commission: 20.3,
        incomeCategoryId: null,
        recordedPrice: {
          securityId: "sec-1",
          price: "100.0000000000",
          recordedPriceCurrency: "USD",
        },
        // The row's lines, in line order, with everything they hold.
        charges: [
          {
            kind: "FEE",
            amount: 5.3,
            categoryId: "cat-fees",
            memo: "Broker",
            needsReview: false,
            categoryName: "Fees",
          },
          {
            kind: "TAX",
            amount: 15,
            categoryId: null,
            memo: null,
            needsReview: true,
            categoryName: null,
          },
        ],
      },
      {
        accountId: "brk-2",
        securityId: "sec-1",
        action: "DIVIDEND",
        quantity: 0,
        transactionDate: "2026-10-15",
        bondInstrumentId: null,
        commission: 0,
        incomeCategoryId: "cat-income",
        recordedPrice: {
          securityId: "sec-1",
          price: null,
          recordedPriceCurrency: null,
        },
        charges: [],
      },
    ]);
    const [sql, params] = query.mock.calls[0] as unknown as [string, unknown[]];
    expect(sql).toContain("ORDER BY it.id");
    expect(sql).toContain("it.user_id = $2");
    expect(params).toEqual(["parent-1", "user-1"]);
    const [lineSql, lineParams] = query.mock.calls[1] as unknown as [
      string,
      unknown[],
    ];
    expect(lineSql).toContain("ORDER BY c.sort_order, c.created_at, c.id");
    expect(lineSql).toContain("c.user_id = $2");
    expect(lineParams).toEqual([["it-1", "it-2"], "user-1"]);
  });

  it("reads no lines for a parent with no embedded row", async () => {
    const query = jest.fn().mockResolvedValueOnce([]);
    await expect(
      readEmbeddedSeriesCarry(
        { query } as unknown as EntityManager,
        "user-1",
        "parent-1",
      ),
    ).resolves.toEqual([]);
    expect(query).toHaveBeenCalledTimes(1);
  });
});

describe("takeCarriedSeries (the same split: security, action, quantity and date)", () => {
  it("returns and consumes the matching predecessor, NULL series included", () => {
    const pool = [carry({ bondInstrumentId: null })];
    expect(takeCarriedSeries(pool, incoming())).toEqual(
      carry({ bondInstrumentId: null }),
    );
    expect(pool).toEqual([]);
  });

  it("uses each predecessor once, in order, so look-alike rows pair deterministically", () => {
    const pool = [
      carry({ bondInstrumentId: "a" }),
      carry({ bondInstrumentId: "b" }),
    ];
    expect(takeCarriedSeries(pool, incoming())?.bondInstrumentId).toBe("a");
    expect(takeCarriedSeries(pool, incoming())?.bondInstrumentId).toBe("b");
    expect(takeCarriedSeries(pool, incoming())).toBeNull();
  });

  it.each([
    ["another security", { securityId: "sec-2" }],
    ["another action", { action: "SELL" }],
    ["another quantity", { quantity: 11 }],
    ["another date", { transactionDate: "2026-10-16" }],
  ])("does not match %s: a changed row is a new decision", (_name, over) => {
    const pool = [carry()];
    expect(takeCarriedSeries(pool, incoming(over))).toBeNull();
    expect(pool).toHaveLength(1);
  });

  it("compares a missing quantity as zero and cuts a date-time to its date", () => {
    expect(
      takeCarriedSeries(
        [carry({ quantity: 0 })],
        incoming({
          quantity: undefined,
          transactionDate: "2026-10-15T00:00:00Z",
        }),
      ),
    ).not.toBeNull();
  });
});

describe("takeCarriedCharges (the same security and action, whatever the date and quantity)", () => {
  it("takes the first remaining row of the same security and action, and consumes it", () => {
    const moved = carry({ transactionDate: "2026-01-01", commission: 5 });
    const resized = carry({ quantity: 99, commission: 7 });
    const pool = [moved, resized];
    // A line whose date and quantity both changed still has a predecessor.
    expect(
      takeCarriedCharges(pool, { securityId: "sec-1", action: "BUY" }),
    ).toBe(moved);
    expect(
      takeCarriedCharges(pool, { securityId: "sec-1", action: "BUY" }),
    ).toBe(resized);
    expect(
      takeCarriedCharges(pool, { securityId: "sec-1", action: "BUY" }),
    ).toBeNull();
  });

  it("leaves the lines behind when the security or the action changed", () => {
    const pool = [carry()];
    expect(
      takeCarriedCharges(pool, { securityId: "sec-2", action: "BUY" }),
    ).toBeNull();
    expect(
      takeCarriedCharges(pool, { securityId: "sec-1", action: "SELL" }),
    ).toBeNull();
    expect(pool).toHaveLength(1);
    // A row with no security matches one with none.
    const cashOnly = [carry({ securityId: null, action: "INTEREST" })];
    expect(takeCarriedCharges(cashOnly, { action: "INTEREST" })).not.toBeNull();
  });
});

describe("matchCarriedRows", () => {
  const line = (accountId: string, over: Record<string, unknown> = {}) => ({
    accountId,
    ...incoming(over),
  });

  it("pairs lines alike but for their brokerage with the row in their own account", () => {
    const inA = carry({ accountId: "brk-a", bondInstrumentId: "series-a" });
    const inB = carry({ accountId: "brk-b", bondInstrumentId: "series-b" });
    const { series } = matchCarriedRows(
      [inA, inB],
      [line("brk-b"), line("brk-a")],
    );
    expect(series).toEqual([inB, inA]);
  });

  it("pairs a recorded price currency by the price, so a removed line does not take it", () => {
    const at = (price: string, recordedPriceCurrency: string | null) =>
      carry({
        accountId: "brk-a",
        recordedPrice: { securityId: "sec-1", price, recordedPriceCurrency },
      });
    const { priceCurrencies } = matchCarriedRows(
      [at("100.0000000000", "USD"), at("101.0000000000", "USD")],
      [
        line("brk-a", { price: 101, quantity: 3 }),
        line("brk-a", { price: 101 }),
        line("brk-a", { price: 90 }),
      ],
    );
    expect(priceCurrencies).toEqual([null, "USD", null]);
  });

  it("takes its own row's price currency when two lines share a price", () => {
    const at = (quantity: number, recordedPriceCurrency: string | null) =>
      carry({
        accountId: "brk-a",
        quantity,
        recordedPrice: {
          securityId: "sec-1",
          price: 100,
          recordedPriceCurrency,
        },
      });
    const rows = [at(5, "USD"), at(2, null)];
    const five = line("brk-a", { price: 100, quantity: 5 });
    const two = line("brk-a", { price: 100, quantity: 2 });
    expect(matchCarriedRows(rows, [two]).priceCurrencies).toEqual([null]);
    expect(matchCarriedRows(rows, [two, five]).priceCurrencies).toEqual([
      null,
      "USD",
    ]);
  });

  it("lets a line moved to another brokerage continue its row, after the lines that stayed", () => {
    const inA = carry({ accountId: "brk-a", bondInstrumentId: "series-a" });
    const inB = carry({ accountId: "brk-b", bondInstrumentId: "series-b" });
    const { series } = matchCarriedRows(
      [inA, inB],
      [line("brk-c"), line("brk-a")],
    );
    expect(series).toEqual([inB, inA]);
  });

  it("hands the charge lines of a changed quantity from the row in the same account", () => {
    const inA = carry({ accountId: "brk-a", commission: 1 });
    const inB = carry({ accountId: "brk-b", commission: 2 });
    const { series, charges } = matchCarriedRows(
      [inA, inB],
      [line("brk-b", { quantity: 11 }), line("brk-a", { quantity: 12 })],
    );
    expect(series).toEqual([null, null]);
    expect(charges).toEqual([inB, inA]);
  });
});
