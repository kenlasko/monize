import { readTradeProposal } from "./email-receipt-trade-proposal";

const preview = {
  accountName: "CA RRSP - Brokerage",
  transactionDate: "2026-10-15",
  investmentAction: "BUY",
  symbol: "XCNS",
  securityName: "iShares Core Conservative Balanced ETF Portfolio",
  securityCurrency: "CAD",
  quantity: 75.9878,
  price: 26.3200145286,
  commission: 0,
  totalAmount: 2000,
};

const stored = (over: Record<string, unknown> = {}) => ({
  trade: {},
  action: { preview: { ...preview, ...over } },
  proposedAt: "2026-10-16T02:00:00.000Z",
});

describe("readTradeProposal", () => {
  it("reads the card's preview, a zero commission included", () => {
    expect(readTradeProposal(stored())).toEqual({
      accountName: "CA RRSP - Brokerage",
      date: "2026-10-15",
      action: "BUY",
      symbol: "XCNS",
      securityName: "iShares Core Conservative Balanced ETF Portfolio",
      quantity: 75.9878,
      price: 26.3200145286,
      commission: 0,
      // A card built before the lines existed carries none.
      charges: null,
      grossAmount: null,
      totalAmount: 2000,
      currencyCode: "CAD",
    });
  });

  it("reads a dividend's withheld amount as the card's FEE line, with the gross before it and the net as the total", () => {
    // docs/specs/investment-charges.md section 7.4: the profile's one
    // commission becomes one FEE line; the total stays the net deposit.
    expect(
      readTradeProposal(
        stored({
          investmentAction: "DIVIDEND",
          quantity: 0,
          price: 14.52,
          commission: 2.18,
          totalAmount: 12.34,
          grossAmount: 14.52,
          chargeLines: [
            {
              kind: "FEE",
              amount: 2.18,
              categoryId: null,
              categoryName: null,
              memo: null,
            },
          ],
        }),
      ),
    ).toMatchObject({
      action: "DIVIDEND",
      quantity: null,
      price: null,
      commission: 2.18,
      totalAmount: 12.34,
      grossAmount: 14.52,
      charges: [{ kind: "FEE", amount: 2.18, categoryName: null, memo: null }],
    });
  });

  it("names each line of a buy with two charges, and gives a buy no gross", () => {
    const read = readTradeProposal(
      stored({
        commission: 5.3,
        grossAmount: null,
        chargeLines: [
          { kind: "FEE", amount: 4.95, categoryName: "Brokerage", memo: null },
          { kind: "TAX", amount: 0.35, categoryName: null, memo: "Stamp" },
        ],
      }),
    );
    expect(read?.charges).toEqual([
      { kind: "FEE", amount: 4.95, categoryName: "Brokerage", memo: null },
      { kind: "TAX", amount: 0.35, categoryName: null, memo: "Stamp" },
    ]);
    expect(read?.grossAmount).toBeNull();
  });

  it.each([
    [[{ kind: "LEVY", amount: 1 }]],
    [[{ kind: "FEE", amount: "1" }]],
    [["FEE"]],
    ["FEE 1"],
  ])(
    "reads malformed lines (%p) as none, so the card shows the commission alone",
    (chargeLines) => {
      expect(
        readTradeProposal(stored({ commission: 1, chargeLines }))?.charges,
      ).toBeNull();
    },
  );

  it("keeps a missing security name as null", () => {
    expect(
      readTradeProposal(stored({ securityName: null }))?.securityName,
    ).toBeNull();
  });

  it.each([null, undefined, "x", [], {}, { action: null }, { action: {} }])(
    "is null for a proposal with no preview (%p)",
    (value) => {
      expect(readTradeProposal(value)).toBeNull();
    },
  );

  it.each([
    ["investmentAction", "INTEREST"],
    ["accountName", ""],
    ["transactionDate", null],
    ["symbol", 5],
    ["securityCurrency", undefined],
    ["quantity", "75.9878"],
    ["price", Number.NaN],
    ["totalAmount", null],
    ["commission", undefined],
  ])("is null when %s is %p: a partial trade is no trade", (field, value) => {
    expect(readTradeProposal(stored({ [field]: value }))).toBeNull();
  });

  it("reads a reinvested dividend like a buy, its total what its shares cost: its row stores none", () => {
    expect(
      readTradeProposal(
        stored({
          investmentAction: "REINVEST",
          quantity: 0.3721,
          price: 33.1631282,
          commission: 0,
          totalAmount: 0,
        }),
      ),
    ).toMatchObject({
      action: "REINVEST",
      quantity: 0.3721,
      totalAmount: 12.34,
    });
    expect(
      readTradeProposal(stored({ investmentAction: "REINVEST", price: null })),
    ).toBeNull();
  });

  it("has no amount per share for a cash dividend with no shares, though the preview divides its amount by one", () => {
    expect(
      readTradeProposal(
        stored({
          investmentAction: "DIVIDEND",
          quantity: null,
          price: 12.34,
          totalAmount: 12.34,
        }),
      ),
    ).toMatchObject({ quantity: null, price: null, totalAmount: 12.34 });
    expect(
      readTradeProposal(
        stored({
          investmentAction: "DIVIDEND",
          quantity: 100,
          price: 0.1234,
          totalAmount: 12.34,
        }),
      ),
    ).toMatchObject({ quantity: 100, price: 0.1234 });
  });

  it("reads a cash dividend paid as one amount, with no shares and no price", () => {
    expect(
      readTradeProposal(
        stored({
          investmentAction: "DIVIDEND",
          quantity: null,
          price: null,
          totalAmount: 12.34,
        }),
      ),
    ).toMatchObject({
      action: "DIVIDEND",
      quantity: null,
      price: null,
      totalAmount: 12.34,
    });
  });
});
