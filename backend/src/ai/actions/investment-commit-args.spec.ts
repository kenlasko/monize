import { InvestmentAction } from "../../securities/entities/investment-transaction.entity";
import { InvestmentChargeKind } from "../../securities/entities/investment-transaction-charge.entity";
import {
  createInvestmentCommitArgs,
  updateInvestmentCommitArgs,
} from "./investment-commit-args";

const row = {
  accountId: "acc-1",
  action: InvestmentAction.BUY,
  transactionDate: "2026-01-15",
  securityId: "sec-1",
  fundingAccountId: null,
  quantity: 10,
  price: 500,
  commission: 19.95,
  accruedInterest: 0,
  exchangeRate: 1,
  description: null,
  bondInstrumentId: null,
};

const lines = [
  {
    kind: InvestmentChargeKind.FEE,
    amount: 4.95,
    categoryId: "cat-fee",
    memo: null,
  },
  { kind: InvestmentChargeKind.TAX, amount: 15, categoryId: null, memo: "FTT" },
];

describe("createInvestmentCommitArgs", () => {
  it("commits the lines and the income category the descriptor signed", () => {
    expect(
      createInvestmentCommitArgs({
        ...row,
        charges: lines,
        incomeCategoryId: null,
      }),
    ).toMatchObject({
      accountId: "acc-1",
      commission: 19.95,
      charges: lines,
      incomeCategoryId: null,
    });
  });

  it("states no lines and no income category when the descriptor carries none, so the commission resolves as the preview did", () => {
    const args = createInvestmentCommitArgs(row);
    expect(args).not.toHaveProperty("charges");
    expect(args).not.toHaveProperty("incomeCategoryId");
    expect(args.commission).toBe(19.95);
    expect(args.securityId).toBe("sec-1");
    expect(args.fundingAccountId).toBeUndefined();
  });

  it("commits the change in cost basis the card showed, and none for another action (#3344)", () => {
    const adjustment = {
      ...row,
      action: InvestmentAction.ADJUST_COST_BASIS,
      quantity: null,
      price: null,
      commission: 0,
      basisAdjustment: -500,
    };
    expect(createInvestmentCommitArgs(adjustment)).toMatchObject({
      action: InvestmentAction.ADJUST_COST_BASIS,
      basisAdjustment: -500,
    });
    expect(updateInvestmentCommitArgs(adjustment)).toMatchObject({
      basisAdjustment: -500,
    });
    // Worked out from a statement: both go, so a stale card is refused.
    const fromStatement = { ...adjustment, targetCostBasis: 10000 };
    for (const args of [
      createInvestmentCommitArgs(fromStatement),
      updateInvestmentCommitArgs(fromStatement),
    ]) {
      expect(args).toMatchObject({
        basisAdjustment: -500,
        targetCostBasis: 10000,
      });
    }
    expect(createInvestmentCommitArgs(row)).not.toHaveProperty(
      "basisAdjustment",
    );
    expect(updateInvestmentCommitArgs(row)).not.toHaveProperty(
      "basisAdjustment",
    );
  });

  it("commits a trade email's executed total as given", () => {
    expect(
      createInvestmentCommitArgs({ ...row, totalAmount: 5019.95 }).totalAmount,
    ).toBe(5019.95);
  });
});

describe("updateInvestmentCommitArgs", () => {
  it("never names the account, and carries an empty list that removes the lines", () => {
    const args = updateInvestmentCommitArgs({
      ...row,
      charges: [],
      incomeCategoryId: "cat-div",
    });
    expect(args).not.toHaveProperty("accountId");
    expect(args.charges).toEqual([]);
    expect(args.incomeCategoryId).toBe("cat-div");
  });
});
