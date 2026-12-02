import { InvestmentAction } from "../../../securities/entities/investment-transaction.entity";
import { TransactionStatus } from "../../../transactions/entities/transaction.entity";
import { run } from "./kmy-map-investments.test-helpers";

/** Category handles (account ordinals) of the helper's expense and income accounts. */
const FEES = 10;
const DIVIDENDS = 11;
const WITHHOLDING = 22;

describe("mapKmyInvestments: the activity table (spec 5.7.2)", () => {
  it("maps BuyShares", () => {
    const { investments } = run([
      {
        memo: "tx memo",
        splits: [
          {
            account: "BRK",
            value: "-505",
            payee: "P2",
            reconcileFlag: 1,
            tags: ["G1"],
          },
          {
            account: "STK",
            value: "500",
            shares: "10",
            action: "Buy",
            payee: "P1",
            memo: "Buy EXC",
          },
          { account: "FEE", value: "5" },
        ],
      },
    ]);
    expect(investments.transactions).toHaveLength(1);
    expect(investments.transactions[0]).toMatchObject({
      handle: 1,
      accountKey: "acct-6",
      cashAccountKey: "acct-7",
      fundingAccountKey: null,
      cashTransactionId: null,
      transactionSplitId: null,
      action: InvestmentAction.BUY,
      quantity: 10,
      totalAmount: 505,
      commission: 5,
      price: 50,
      accruedInterest: 0,
      cashAmount: -505,
      exchangeRate: 1,
      currencyCode: "USD",
      securityCurrencyCode: "USD",
      securityHandle: 1,
      status: TransactionStatus.CLEARED,
      payeeHandle: 1,
      incomeCategoryHandle: null,
      // The fee split is the row's one FEE line, holding its category.
      charges: [{ kind: "FEE", amount: 5, categoryHandle: FEES, memo: null }],
      description: "Buy EXC",
      linkedInvestmentId: null,
      tagHandles: [1],
    });
    expect(investments.warnings).toEqual([]);
    expect([...investments.referencedCategories]).toEqual([FEES]);
    expect([...investments.referencedSecurities]).toEqual([1]);
    expect([...investments.referencedPayees]).toEqual([1]);
  });

  it("maps SellShares with the commission taken out of the proceeds", () => {
    const { investments } = run([
      {
        splits: [
          { account: "BRK", value: "145" },
          { account: "STK", value: "-150", shares: "-5", action: "Buy" },
          { account: "FEE", value: "5" },
        ],
      },
    ]);
    expect(investments.transactions[0]).toMatchObject({
      action: InvestmentAction.SELL,
      quantity: 5,
      totalAmount: 145,
      commission: 5,
      price: 30,
      cashAmount: 145,
    });
  });

  it.each([
    ["Dividend", InvestmentAction.DIVIDEND],
    ["Yield", InvestmentAction.DIVIDEND],
    ["IntIncome", InvestmentAction.INTEREST],
  ])(
    "maps %s with the income split as gross and its category",
    (action, expected) => {
      const { investments } = run([
        {
          splits: [
            { account: "BRK", value: "15/2" },
            { account: "STK", value: "0", shares: "0", action },
            { account: "DIV", value: "-15/2" },
          ],
        },
      ]);
      expect(investments.transactions[0]).toMatchObject({
        action: expected,
        quantity: null,
        totalAmount: 7.5,
        price: 7.5,
        commission: 0,
        cashAmount: 7.5,
        incomeCategoryHandle: DIVIDENDS,
        charges: [],
      });
      expect([...investments.referencedCategories]).toEqual([DIVIDENDS]);
    },
  );

  it("stores a dividend with a fee at its net: the total is what arrived, and the price the gross (INV-CHARGE-002)", () => {
    // No income split: the gross is the cash plus the fee.
    const { investments } = run([
      {
        splits: [
          { account: "BRK", value: "9" },
          { account: "STK", value: "0", shares: "0", action: "Dividend" },
          { account: "FEE", value: "1" },
        ],
      },
    ]);
    // The total agrees with the cash row beside it; total + commission is the
    // 10 the dividend paid, which is what income reads.
    expect(investments.transactions[0]).toMatchObject({
      totalAmount: 9,
      commission: 1,
      price: 10,
      incomeCategoryHandle: null,
      cashAmount: 9,
    });

    // With an income split stating the gross of 10 and a tax of 2.50.
    const withIncome = run([
      {
        splits: [
          { account: "BRK", value: "15/2" },
          { account: "STK", value: "0", shares: "0", action: "Dividend" },
          { account: "DIV", value: "-10" },
          { account: "FEE", value: "5/2" },
        ],
      },
    ]);
    expect(withIncome.investments.transactions[0]).toMatchObject({
      totalAmount: 7.5,
      commission: 2.5,
      price: 10,
      cashAmount: 7.5,
    });
  });

  it("maps ReinvestDividend, with and without a cash split", () => {
    const withCash = run([
      {
        splits: [
          { account: "BRK", value: "-100" },
          { account: "STK", value: "100", shares: "-4", action: "Reinvest" },
          { account: "DIV", value: "-100" },
        ],
      },
    ]).investments.transactions[0];
    expect(withCash).toMatchObject({
      action: InvestmentAction.REINVEST,
      quantity: 4,
      totalAmount: 100,
      price: -25,
      cashAmount: -100,
      incomeCategoryHandle: DIVIDENDS,
    });
    const without = run([
      {
        splits: [
          { account: "STK", value: "100", shares: "4", action: "Reinvest" },
          { account: "DIV", value: "-100" },
        ],
      },
    ]).investments.transactions[0];
    expect(without).toMatchObject({
      quantity: 4,
      price: 25,
      cashAccountKey: null,
      cashAmount: 0,
    });
    const zero = run([
      {
        splits: [
          { account: "STK", value: "0", shares: "0", action: "Reinvest" },
        ],
      },
    ]).investments.transactions[0];
    expect(zero.price).toBeNull();
  });

  it("maps AddShares and RemoveShares with no cost and no cash", () => {
    const { investments } = run([
      { splits: [{ account: "STK", value: "0", shares: "10", action: "Add" }] },
      {
        postDate: "2024-01-02",
        splits: [{ account: "STK", value: "0", shares: "-4", action: "Add" }],
      },
    ]);
    expect(
      investments.transactions.map((r) => [
        r.action,
        r.quantity,
        r.totalAmount,
        r.price,
        r.cashAccountKey,
      ]),
    ).toEqual([
      [InvestmentAction.ADD_SHARES, 10, 0, null, null],
      [InvestmentAction.REMOVE_SHARES, 4, 0, null, null],
    ]);
    expect(investments.warnings.map((w) => w.code)).toEqual([
      "sharesAddedWithoutCost",
    ]);
    expect(investments.warnings[0].row).toMatchObject({
      handle: 1,
      accountKey: "acct-6",
    });
  });

  it("maps a stock split of one split with the shares as the multiplier", () => {
    const { investments } = run([
      {
        splits: [{ account: "STK", value: "0", shares: "2", action: "Split" }],
      },
    ]);
    expect(investments.transactions[0]).toMatchObject({
      action: InvestmentAction.SPLIT,
      quantity: 2,
      cashAmount: 0,
    });
    expect(investments.warnings).toEqual([]);
  });

  it("imports a Split action inside a multi-split transaction as added or removed shares", () => {
    const { investments } = run([
      {
        splits: [
          { account: "STK", value: "0", shares: "3", action: "Split" },
          { account: "FEE", value: "0" },
        ],
      },
      {
        splits: [
          { account: "STK", value: "0", shares: "-3", action: "Split" },
          { account: "FEE", value: "0" },
        ],
      },
    ]);
    expect(investments.transactions.map((r) => r.action)).toEqual([
      InvestmentAction.ADD_SHARES,
      InvestmentAction.REMOVE_SHARES,
    ]);
    expect(investments.warnings.map((w) => w.code)).toEqual([
      "splitActionInMultiSplit",
      "splitActionInMultiSplit",
      "sharesAddedWithoutCost",
    ]);
  });

  it("treats an unknown or empty action as a buy", () => {
    const { investments } = run([
      {
        splits: [
          { account: "BRK", value: "-50" },
          { account: "STK", value: "50", shares: "5", action: "" },
        ],
      },
    ]);
    expect(investments.transactions[0]).toMatchObject({
      action: InvestmentAction.BUY,
      quantity: 5,
      price: 10,
    });
  });

  it("makes an INTEREST companion of income on a trade and a fee of a negative one", () => {
    const { investments } = run([
      {
        splits: [
          { account: "BRK", value: "-95" },
          { account: "STK", value: "100", shares: "1", action: "Buy" },
          { account: "DIV", value: "-8" },
          { account: "DIV", value: "3" },
          { account: "FEE", value: "-0" },
        ],
      },
    ]);
    const [main, companion] = investments.transactions;
    expect(investments.transactions).toHaveLength(2);
    expect(main).toMatchObject({
      action: InvestmentAction.BUY,
      commission: 3,
      totalAmount: 103,
      cashAmount: -95,
      linkedInvestmentId: companion.id,
    });
    expect(companion).toMatchObject({
      action: InvestmentAction.INTEREST,
      quantity: null,
      totalAmount: 8,
      price: 8,
      cashAmount: 0,
      cashAccountKey: null,
      // Accrued interest takes no income category (investment charges 16).
      incomeCategoryHandle: null,
      charges: [],
      linkedInvestmentId: main.id,
    });
    // The negative income split is a charge with no category: an Income
    // category cannot hold a fee, and the warning says so. The fee split of
    // 0 states no charge and is no line.
    expect(main.charges).toEqual([
      { kind: "FEE", amount: 3, categoryHandle: null, memo: null },
    ]);
    expect(investments.warnings.map((w) => w.code)).toEqual([
      "investmentCategoryNotHeld",
    ]);
  });

  describe("charge lines and the income category (docs/specs/investment-charges.md 7.4)", () => {
    it("imports a dividend with a withholding split as gross 10.00, charge 2.50 and deposit 7.50, both categories set", () => {
      const { investments } = run([
        {
          splits: [
            { account: "BRK", value: "15/2", memo: "" },
            { account: "STK", value: "0", shares: "0", action: "Dividend" },
            { account: "DIV", value: "-10" },
            { account: "WHT", value: "5/2", memo: "US withholding" },
          ],
        },
      ]);
      const [row] = investments.transactions;
      expect(row).toMatchObject({
        action: InvestmentAction.DIVIDEND,
        totalAmount: 7.5,
        commission: 2.5,
        cashAmount: 7.5,
        incomeCategoryHandle: DIVIDENDS,
        charges: [
          {
            kind: "FEE",
            amount: 2.5,
            categoryHandle: WITHHOLDING,
            memo: "US withholding",
          },
        ],
      });
      // The gross the row reports is its total plus its charges.
      expect(row.totalAmount + row.commission).toBe(10);
      expect([...investments.referencedCategories].sort()).toEqual(
        [DIVIDENDS, WITHHOLDING].sort(),
      );
      expect(investments.warnings).toEqual([]);
    });

    it("writes one line per fee split, in file order, summing to the commission", () => {
      const { investments } = run([
        {
          splits: [
            { account: "BRK", value: "-5020.30" },
            { account: "STK", value: "5000", shares: "10", action: "Buy" },
            { account: "FEE", value: "4.95" },
            { account: "FEE", value: "0.35" },
            { account: "WHT", value: "15" },
          ],
        },
      ]);
      const [row] = investments.transactions;
      expect(row).toMatchObject({ commission: 20.3, totalAmount: 5020.3 });
      expect(
        row.charges?.map((line) => [line.amount, line.categoryHandle]),
      ).toEqual([
        [4.95, FEES],
        [0.35, FEES],
        [15, WITHHOLDING],
      ]);
    });

    it("puts the rounding of converted fee splits on the last line, so the lines sum to the commission", () => {
      // Three fees of 1/3 each: each rounds to 0.3333, the sum to 1.0000.
      const { investments } = run([
        {
          splits: [
            { account: "BRK", value: "-101" },
            { account: "STK", value: "100", shares: "1", action: "Buy" },
            { account: "FEE", value: "1/3" },
            { account: "FEE", value: "1/3" },
            { account: "WHT", value: "1/3" },
          ],
        },
      ]);
      const [row] = investments.transactions;
      expect(row.commission).toBe(1);
      expect(row.charges?.map((line) => line.amount)).toEqual([
        0.3333, 0.3333, 0.3334,
      ]);
    });

    it("keeps the first income split's category and reports a second, different one", () => {
      const { investments } = run([
        {
          splits: [
            { account: "BRK", value: "12" },
            { account: "STK", value: "0", shares: "0", action: "Dividend" },
            { account: "DIV", value: "-10" },
            { account: "INT", value: "-2" },
          ],
        },
      ]);
      expect(investments.transactions[0]).toMatchObject({
        totalAmount: 12,
        incomeCategoryHandle: DIVIDENDS,
      });
      expect(investments.warnings.map((w) => [w.code, w.detail])).toEqual([
        ["investmentCategoryNotHeld", "income"],
      ]);
    });

    it("keeps a refund among the fee splits as one summed commission, no line able to state it, and reports the categories", () => {
      const { investments } = run([
        {
          splits: [
            { account: "BRK", value: "-503" },
            { account: "STK", value: "500", shares: "10", action: "Buy" },
            { account: "FEE", value: "5" },
            { account: "WHT", value: "-2" },
          ],
        },
      ]);
      const [row] = investments.transactions;
      // The amounts the import always stored.
      expect(row).toMatchObject({ commission: 3, totalAmount: 503, price: 50 });
      expect(row.charges).toBeUndefined();
      expect(investments.warnings.map((w) => [w.code, w.detail])).toEqual([
        ["investmentCategoryNotHeld", "fee"],
      ]);
    });

    it("keeps a trade of more fee splits than one transaction holds, with its one summed commission, and reports the categories", () => {
      const { investments } = run([
        {
          splits: [
            { account: "BRK", value: "-521" },
            { account: "STK", value: "500", shares: "10", action: "Buy" },
            ...Array.from({ length: 21 }, () => ({
              account: "FEE",
              value: "1",
            })),
          ],
        },
      ]);
      const [row] = investments.transactions;
      // The shares and every amount import as they always did.
      expect(row).toMatchObject({
        action: InvestmentAction.BUY,
        quantity: 10,
        commission: 21,
        totalAmount: 521,
      });
      expect(row.charges).toBeUndefined();
      expect(investments.warnings.map((w) => [w.code, w.detail])).toEqual([
        ["investmentCategoryNotHeld", "fee"],
      ]);
    });

    it("writes no line for a fee split of nothing, and one warning a transaction naming each holder", () => {
      const { investments } = run([
        {
          splits: [
            { account: "BRK", value: "12" },
            { account: "STK", value: "0", shares: "0", action: "Dividend" },
            { account: "DIV", value: "-10" },
            { account: "INT", value: "-2" },
            { account: "FEE", value: "0" },
          ],
        },
        {
          splits: [
            { account: "BRK", value: "-503" },
            { account: "STK", value: "500", shares: "10", action: "Buy" },
            { account: "DIV", value: "3" },
          ],
        },
      ]);
      expect(investments.transactions[0].charges).toEqual([]);
      expect(investments.warnings.map((w) => [w.code, w.detail])).toEqual([
        ["investmentCategoryNotHeld", "income"],
        ["investmentCategoryNotHeld", "fee"],
      ]);
    });

    it("gives a reinvestment's cash payout its income category and no line, the reinvestment the fees", () => {
      const { investments } = run([
        {
          splits: [
            { account: "BRK", value: "20" },
            { account: "STK", value: "80", shares: "4", action: "Reinvest" },
            { account: "DIV", value: "-101" },
            { account: "FEE", value: "1" },
          ],
        },
      ]);
      const [reinvest, payout] = investments.transactions;
      expect(reinvest).toMatchObject({
        action: InvestmentAction.REINVEST,
        commission: 1,
        incomeCategoryHandle: DIVIDENDS,
        charges: [{ kind: "FEE", amount: 1, categoryHandle: FEES, memo: null }],
      });
      expect(payout).toMatchObject({
        action: InvestmentAction.DIVIDEND,
        commission: 0,
        incomeCategoryHandle: DIVIDENDS,
        charges: [],
      });
    });
  });
});
