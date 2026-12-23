import {
  investmentLineSnapshot,
  investmentSplitLineCharges,
  splitLineReadsCategory,
} from "./investment-split-line.util";

describe("investmentSplitLineCharges", () => {
  it("is the sum of the lines when the line states them", () => {
    expect(
      investmentSplitLineCharges({
        charges: [
          { kind: "FEE" as never, amount: 4.95 },
          { kind: "FEE" as never, amount: 0.35 },
          { kind: "TAX" as never, amount: 15 },
        ],
        commission: 99,
      }),
    ).toBe(20.3);
  });

  it("is zero for an empty list, which removes the lines", () => {
    expect(investmentSplitLineCharges({ charges: [], commission: 5 })).toBe(0);
  });

  it("is the legacy commission when no lines are stated, and zero when neither is", () => {
    expect(investmentSplitLineCharges({ commission: 9.99 })).toBe(9.99);
    expect(investmentSplitLineCharges({ charges: null as never })).toBe(0);
    expect(investmentSplitLineCharges({})).toBe(0);
  });
});

describe("splitLineReadsCategory", () => {
  it("is true for a category line and false for a transfer line's category", () => {
    expect(splitLineReadsCategory({ categoryId: "c" })).toBe(true);
    expect(
      splitLineReadsCategory({ categoryId: "c", transferAccountId: "a" }),
    ).toBe(false);
    expect(splitLineReadsCategory({})).toBe(false);
  });

  it("is true for every investment line: its row may carry categories it does not name", () => {
    expect(
      splitLineReadsCategory({
        investment: { action: "BUY" as never },
      }),
    ).toBe(true);
  });
});

describe("investmentLineSnapshot", () => {
  const row = {
    action: "DIVIDEND",
    accountId: "brk-1",
    securityId: "sec-1",
    quantity: "0.00000000",
    price: "10.0000000000",
    commission: "1.50000000",
    totalAmount: "8.50000000",
    incomeCategoryId: "cat-div",
  } as never;

  it("records the line's figures as plain numbers and its lines in order", () => {
    expect(
      investmentLineSnapshot({
        ...(row as object),
        charges: [
          { kind: "TAX", amount: 1.5, categoryId: "cat-tax", memo: "WHT" },
        ],
      } as never),
    ).toEqual({
      action: "DIVIDEND",
      accountId: "brk-1",
      securityId: "sec-1",
      quantity: 0,
      commission: 1.5,
      incomeCategoryId: "cat-div",
      charges: [
        { kind: "TAX", amount: 1.5, categoryId: "cat-tax", memo: "WHT" },
      ],
    });
  });

  it("leaves the lines out when the read did not attach them, and the price and total always", () => {
    // A save rebuilds a legacy distribution at a price derived from its
    // total; that is no edit, and must not refuse an undo.
    const snapshot = investmentLineSnapshot({
      ...(row as object),
      incomeCategoryId: undefined,
    } as never);
    expect(snapshot).not.toHaveProperty("charges");
    expect(snapshot).not.toHaveProperty("price");
    expect(snapshot).not.toHaveProperty("totalAmount");
    expect(snapshot).toMatchObject({ incomeCategoryId: null });
  });
});
