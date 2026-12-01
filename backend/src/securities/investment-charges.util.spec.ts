import { BadRequestException } from "@nestjs/common";
import { InvestmentAction } from "./entities/investment-transaction.entity";
import { InvestmentChargeKind } from "./entities/investment-transaction-charge.entity";
import {
  computeInvestmentCashImpact,
  investmentSplitCashAmount,
} from "./cash-impact.util";
import {
  deriveInvestmentTotal,
  derivePriceFromTotal,
  resolveInvestmentAmounts,
} from "./investment-amount.util";
import {
  actionTakesChargeLines,
  actionTakesIncomeCategory,
  assertChargesWithinGross,
  describeChargeLines,
  investmentGrossAmount,
  isCashDistribution,
  resolveChargePlan,
  resolveIncomeCategoryId,
  StoredChargeLine,
  sumChargeLines,
  totalWithChargesChanged,
} from "./investment-charges.util";
import {
  acquisitionCost,
  applyReturnOfCapital,
  investmentIncomeAmount,
  investmentIncomeReceived,
  reinvestedIncomeAmount,
  returnOfCapitalAmount,
} from "./investment-replay.util";

const FEE = InvestmentChargeKind.FEE;
const TAX = InvestmentChargeKind.TAX;

function stored(
  kind: InvestmentChargeKind,
  amount: number,
  extra: Partial<StoredChargeLine> = {},
): StoredChargeLine {
  return {
    kind,
    amount,
    categoryId: null,
    memo: null,
    needsReview: false,
    ...extra,
  };
}

/** Section 6.1's three lines. */
const BUY_LINES = [stored(FEE, 4.95), stored(FEE, 0.35), stored(TAX, 15)];

function refusal(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(BadRequestException);
    return (error as BadRequestException).message;
  }
  throw new Error("expected a refusal");
}

describe("investment charges (docs/specs/investment-charges.md)", () => {
  describe("section 4: what each action takes", () => {
    // One row per member of the enum: a new action is a failing test here, not
    // a silent default.
    const table: Record<
      InvestmentAction,
      { lines: boolean; income: boolean; distribution: boolean }
    > = {
      [InvestmentAction.BUY]: {
        lines: true,
        income: false,
        distribution: false,
      },
      [InvestmentAction.SELL]: {
        lines: true,
        income: false,
        distribution: false,
      },
      [InvestmentAction.REDEEM]: {
        lines: true,
        income: false,
        distribution: false,
      },
      [InvestmentAction.DIVIDEND]: {
        lines: true,
        income: true,
        distribution: true,
      },
      [InvestmentAction.INTEREST]: {
        lines: true,
        income: true,
        distribution: true,
      },
      [InvestmentAction.CAPITAL_GAIN]: {
        lines: true,
        income: true,
        distribution: true,
      },
      [InvestmentAction.CAPITAL_GAIN_SHORT]: {
        lines: true,
        income: true,
        distribution: true,
      },
      [InvestmentAction.CAPITAL_GAIN_LONG]: {
        lines: true,
        income: true,
        distribution: true,
      },
      [InvestmentAction.RETURN_OF_CAPITAL]: {
        lines: true,
        income: false,
        distribution: true,
      },
      [InvestmentAction.REINVEST]: {
        lines: true,
        income: true,
        distribution: false,
      },
      [InvestmentAction.REINVEST_INTEREST]: {
        lines: true,
        income: true,
        distribution: false,
      },
      [InvestmentAction.REINVEST_CAPITAL_GAIN_SHORT]: {
        lines: true,
        income: true,
        distribution: false,
      },
      [InvestmentAction.REINVEST_CAPITAL_GAIN_LONG]: {
        lines: true,
        income: true,
        distribution: false,
      },
      [InvestmentAction.SPLIT]: {
        lines: false,
        income: false,
        distribution: false,
      },
      [InvestmentAction.ADD_SHARES]: {
        lines: false,
        income: false,
        distribution: false,
      },
      [InvestmentAction.REMOVE_SHARES]: {
        lines: false,
        income: false,
        distribution: false,
      },
      [InvestmentAction.TRANSFER_IN]: {
        lines: false,
        income: false,
        distribution: false,
      },
      [InvestmentAction.TRANSFER_OUT]: {
        lines: false,
        income: false,
        distribution: false,
      },
    };

    it("covers every member of the action enum", () => {
      expect(Object.keys(table).sort()).toEqual(
        Object.values(InvestmentAction).sort(),
      );
    });

    it.each(Object.values(InvestmentAction))("%s", (action) => {
      expect(actionTakesChargeLines(action)).toBe(table[action].lines);
      expect(actionTakesIncomeCategory(action)).toBe(table[action].income);
      expect(isCashDistribution(action)).toBe(table[action].distribution);
    });
  });

  describe("section 6: the numerical examples", () => {
    it("6.1 BUY 10 at 500.00, fees 4.95 and 0.35, tax 15.00", () => {
      const plan = resolveChargePlan({
        action: InvestmentAction.BUY,
        storedLines: [],
        storedCommission: 0,
        charges: [
          { kind: FEE, amount: 4.95 },
          { kind: FEE, amount: 0.35 },
          { kind: TAX, amount: 15 },
        ],
      });
      expect(plan.commission).toBe(20.3);
      const row = {
        action: InvestmentAction.BUY,
        quantity: 10,
        price: 500,
        commission: plan.commission,
      };
      const total = deriveInvestmentTotal(row);
      expect(total).toBe(5020.3);
      expect(computeInvestmentCashImpact(row.action, 10, 500, 20.3)).toBe(
        -5020.3,
      );
      // The charges are inside the basis: 502.03 a share.
      expect(acquisitionCost({ ...row, totalAmount: total })).toBe(5020.3);
      expect(investmentGrossAmount({ ...row, totalAmount: total })).toBeNull();
    });

    it("6.2 SELL 10 at 520.00, fee 4.95, after 6.1", () => {
      const total = deriveInvestmentTotal({
        action: InvestmentAction.SELL,
        quantity: 10,
        price: 520,
        commission: 4.95,
      });
      expect(total).toBe(5195.05);
      expect(
        computeInvestmentCashImpact(InvestmentAction.SELL, 10, 520, 4.95),
      ).toBe(5195.05);
      // Proceeds less the basis of 6.1.
      expect(Math.round((total - 5020.3) * 100) / 100).toBe(174.75);
    });

    it("6.3 DIVIDEND gross 10.00, taxes 1.50, 0.94 and 0.06", () => {
      const plan = resolveChargePlan({
        action: InvestmentAction.DIVIDEND,
        storedLines: [],
        storedCommission: 0,
        charges: [
          { kind: TAX, amount: 1.5 },
          { kind: TAX, amount: 0.94 },
          { kind: TAX, amount: 0.06 },
        ],
      });
      expect(plan.commission).toBe(2.5);

      // Stated as its gross: the price with no quantity.
      const fromGross = resolveInvestmentAmounts({
        action: InvestmentAction.DIVIDEND,
        price: 10,
        commission: 2.5,
      });
      expect(fromGross).toEqual({ totalAmount: 7.5, price: 10 });

      // Stated as its net, the executed total: the price is the gross.
      const fromNet = resolveInvestmentAmounts({
        action: InvestmentAction.DIVIDEND,
        totalAmount: 7.5,
        commission: 2.5,
      });
      expect(fromNet).toEqual({ totalAmount: 7.5, price: 10 });

      expect(
        computeInvestmentCashImpact(InvestmentAction.DIVIDEND, 0, 10, 2.5),
      ).toBe(7.5);
      const row = {
        action: InvestmentAction.DIVIDEND,
        totalAmount: 7.5,
        commission: 2.5,
      };
      // Reported income is the gross; a return counts what arrived.
      expect(investmentIncomeAmount(row)).toBe(10);
      expect(investmentIncomeReceived(row)).toBe(7.5);
      expect(investmentGrossAmount(row)).toBe(10);
    });

    it("6.4 REINVEST 0.85 shares at 50.00, tax 7.50", () => {
      const row = {
        action: InvestmentAction.REINVEST,
        quantity: 0.85,
        price: 50,
        commission: 7.5,
      };
      // Created in the app: no total, and no cash row.
      expect(deriveInvestmentTotal(row)).toBe(0);
      expect(
        computeInvestmentCashImpact(InvestmentAction.REINVEST, 0.85, 50, 7.5),
      ).toBe(0);
      expect(acquisitionCost({ ...row, totalAmount: 0 })).toBe(50);
      expect(reinvestedIncomeAmount({ ...row, totalAmount: 0 })).toBe(50);
      // Its charges are in its cost, so income and return read one figure.
      expect(investmentIncomeAmount({ ...row, totalAmount: 0 })).toBe(50);
      expect(investmentIncomeReceived({ ...row, totalAmount: 0 })).toBe(50);
      expect(investmentGrossAmount({ ...row, totalAmount: 0 })).toBeNull();
    });

    it("6.5 RETURN_OF_CAPITAL gross 150.00, fee 2.00, basis 1,000.00", () => {
      const amounts = resolveInvestmentAmounts({
        action: InvestmentAction.RETURN_OF_CAPITAL,
        price: 150,
        commission: 2,
      });
      expect(amounts.totalAmount).toBe(148);
      const paidBack = returnOfCapitalAmount({ totalAmount: 148 });
      expect(paidBack).toBe(148);
      // The basis comes down by the net that arrived; nothing is a gain.
      expect(applyReturnOfCapital(1000, paidBack as number)).toMatchObject({
        costBasis: 852,
        realizedGain: 0,
      });
      // Not income, and its gross is still a figure the row can state.
      expect(
        investmentIncomeAmount({
          action: InvestmentAction.RETURN_OF_CAPITAL,
          totalAmount: 148,
          commission: 2,
        }),
      ).toBe(0);
      expect(
        investmentGrossAmount({
          action: InvestmentAction.RETURN_OF_CAPITAL,
          totalAmount: 148,
          commission: 2,
        }),
      ).toBe(150);
    });

    it("6.6 the cash side at the row's own rate of 1.3600", () => {
      // The BUY of 6.1 in a USD security settling in CAD.
      expect(
        investmentSplitCashAmount(InvestmentAction.BUY, 10, 500, 20.3, 1.36),
      ).toBe(-6827.608);
      // The dividend of 6.3 in the same pair: 7.50 x 1.36.
      expect(
        investmentSplitCashAmount(InvestmentAction.DIVIDEND, 0, 10, 2.5, 1.36),
      ).toBe(10.2);
    });

    describe("6.8 the executed total and its remainder", () => {
      it("API: BUY 10, price 500.00, lines 20.30, total 5,025.30", () => {
        expect(
          resolveInvestmentAmounts({
            action: InvestmentAction.BUY,
            quantity: 10,
            price: 500,
            commission: 20.3,
            totalAmount: 5025.3,
          }),
        ).toEqual({ totalAmount: 5025.3, price: 500.5 });
      });

      it("the form's own FEE line holds the remainder: all three stored as sent", () => {
        expect(
          resolveInvestmentAmounts({
            action: InvestmentAction.BUY,
            quantity: 10,
            price: 500,
            commission: 25.3,
            totalAmount: 5025.3,
          }),
        ).toEqual({ totalAmount: 5025.3, price: 500 });
      });

      it("API: SELL 141, total 820.9081, FEE 4.95", () => {
        expect(
          resolveInvestmentAmounts({
            action: InvestmentAction.SELL,
            quantity: 141,
            commission: 4.95,
            totalAmount: 820.9081,
          }),
        ).toEqual({ totalAmount: 820.9081, price: 5.8571496454 });
      });

      it("only the charges change: that SELL's fee becomes 6.95", () => {
        expect(
          totalWithChargesChanged(InvestmentAction.SELL, 820.9081, 4.95, 6.95),
        ).toBe(818.9081);
      });
    });

    describe("6.9 the legacy commission", () => {
      it("create, commission 9.99: one FEE line, no category", () => {
        expect(
          resolveChargePlan({
            action: InvestmentAction.BUY,
            storedLines: [],
            storedCommission: 0,
            commission: 9.99,
          }),
        ).toEqual({
          commission: 9.99,
          lines: [
            {
              kind: FEE,
              amount: 9.99,
              categoryId: null,
              memo: null,
              needsReview: false,
            },
          ],
        });
      });

      it("update, commission 20.30 unchanged across three lines: a no-op for the lines", () => {
        expect(
          resolveChargePlan({
            action: InvestmentAction.BUY,
            storedLines: BUY_LINES,
            storedCommission: 20.3,
            commission: 20.3,
          }),
        ).toEqual({ commission: 20.3, lines: null });
      });

      it("update, commission 25.00 across three lines: refused, naming the lines", () => {
        const message = refusal(() =>
          resolveChargePlan({
            action: InvestmentAction.BUY,
            storedLines: BUY_LINES,
            storedCommission: 20.3,
            commission: 25,
          }),
        );
        expect(message).toBe(
          "This transaction has 3 charge lines totalling 20.30: Fee 4.95, Fee 0.35, Tax 15.00. A single commission of 25.00 cannot say which of them changes. Send the charge lines instead.",
        );
      });

      it("update, commission 3.00 on one categorized TAX line: resized, category kept", () => {
        expect(
          resolveChargePlan({
            action: InvestmentAction.DIVIDEND,
            storedLines: [
              stored(TAX, 2.5, { categoryId: "withholding", memo: "WHT" }),
            ],
            storedCommission: 2.5,
            commission: 3,
          }),
        ).toEqual({
          commission: 3,
          lines: [
            {
              kind: TAX,
              amount: 3,
              categoryId: "withholding",
              memo: "WHT",
              needsReview: false,
            },
          ],
        });
      });

      it("update, commission 0 on one line: the line is deleted", () => {
        expect(
          resolveChargePlan({
            action: InvestmentAction.DIVIDEND,
            storedLines: [stored(TAX, 2.5)],
            storedCommission: 2.5,
            commission: 0,
          }),
        ).toEqual({ commission: 0, lines: [] });
      });
    });
  });

  describe("section 5.1: the amount functions", () => {
    const distributions = [
      InvestmentAction.DIVIDEND,
      InvestmentAction.INTEREST,
      InvestmentAction.CAPITAL_GAIN,
      InvestmentAction.CAPITAL_GAIN_SHORT,
      InvestmentAction.CAPITAL_GAIN_LONG,
      InvestmentAction.RETURN_OF_CAPITAL,
    ];

    it.each(distributions)(
      "%s derives its total and its cash as gross less charges",
      (action) => {
        expect(
          deriveInvestmentTotal({
            action,
            quantity: 4,
            price: 2.5,
            commission: 1.5,
          }),
        ).toBe(8.5);
        expect(
          deriveInvestmentTotal({ action, price: 10, commission: 2.5 }),
        ).toBe(7.5);
        expect(computeInvestmentCashImpact(action, 4, 2.5, 1.5)).toBe(8.5);
        // The inverse puts the charges back before dividing.
        expect(
          derivePriceFromTotal({
            action,
            totalAmount: 8.5,
            quantity: 4,
            commission: 1.5,
          }),
        ).toBe(2.5);
        expect(
          derivePriceFromTotal({ action, totalAmount: 7.5, commission: 2.5 }),
        ).toBe(10);
        // A stated total is the cash, whatever the price says.
        expect(computeInvestmentCashImpact(action, 0, 10, 2.5, 0, 7.5)).toBe(
          7.5,
        );
      },
    );

    it("leaves a distribution with no charge exactly as it was", () => {
      expect(
        deriveInvestmentTotal({ action: InvestmentAction.DIVIDEND, price: 50 }),
      ).toBe(50);
      expect(
        computeInvestmentCashImpact(InvestmentAction.INTEREST, 0, 50, 0),
      ).toBe(50);
    });

    it("leaves a trade's arithmetic exactly as it was (INV-TRADE-001)", () => {
      expect(
        deriveInvestmentTotal({
          action: InvestmentAction.BUY,
          quantity: 10,
          price: 100,
          commission: 5,
        }),
      ).toBe(1005);
      expect(
        deriveInvestmentTotal({
          action: InvestmentAction.REDEEM,
          quantity: 10,
          price: 100,
          commission: 5,
        }),
      ).toBe(995);
      expect(
        deriveInvestmentTotal({
          action: InvestmentAction.REINVEST_INTEREST,
          quantity: 10,
          price: 100,
          commission: 5,
        }),
      ).toBe(0);
    });

    it("refuses charges above a distribution's gross, and accepts them equal to it", () => {
      const net = deriveInvestmentTotal({
        action: InvestmentAction.DIVIDEND,
        price: 10,
        commission: 12,
      });
      expect(net).toBe(-2);
      expect(
        refusal(() =>
          assertChargesWithinGross(InvestmentAction.DIVIDEND, net, 12),
        ),
      ).toBe(
        "The fees and taxes of 12.00 are more than the 10.00 this DIVIDEND paid. Lower the charges or raise the amount.",
      );

      // Withheld in full: a total of 0, and the gross still reported as income.
      const withheld = deriveInvestmentTotal({
        action: InvestmentAction.DIVIDEND,
        price: 10,
        commission: 10,
      });
      expect(withheld).toBe(0);
      expect(() =>
        assertChargesWithinGross(InvestmentAction.DIVIDEND, withheld, 10),
      ).not.toThrow();
      expect(
        investmentIncomeAmount({
          action: InvestmentAction.DIVIDEND,
          totalAmount: withheld,
          commission: 10,
        }),
      ).toBe(10);
    });

    it("does not judge a trade's total by the distribution rule", () => {
      expect(() =>
        assertChargesWithinGross(InvestmentAction.SELL, -3, 5),
      ).not.toThrow();
    });
  });

  describe("section 5.2: only the charges change", () => {
    it("holds the principal of an acquisition, a disposal and a distribution", () => {
      expect(
        totalWithChargesChanged(InvestmentAction.BUY, 5020.3, 20.3, 25.3),
      ).toBe(5025.3);
      expect(totalWithChargesChanged(InvestmentAction.REDEEM, 995, 5, 0)).toBe(
        1000,
      );
      expect(
        totalWithChargesChanged(InvestmentAction.DIVIDEND, 7.5, 2.5, 3),
      ).toBe(7);
      expect(
        totalWithChargesChanged(InvestmentAction.RETURN_OF_CAPITAL, 148, 2, 0),
      ).toBe(150);
    });

    it("keeps an app-created reinvestment at no total, and moves an imported one", () => {
      expect(
        totalWithChargesChanged(InvestmentAction.REINVEST, 0, 7.5, 5),
      ).toBe(0);
      expect(
        totalWithChargesChanged(InvestmentAction.REINVEST, 50, 7.5, 5),
      ).toBe(47.5);
    });

    it("leaves a share-only action's total alone", () => {
      expect(totalWithChargesChanged(InvestmentAction.SPLIT, 0, 5, 0)).toBe(0);
    });
  });

  describe("section 7.2: charges and the legacy commission", () => {
    it("writes the stated lines and ignores a commission equal to their sum", () => {
      const plan = resolveChargePlan({
        action: InvestmentAction.BUY,
        storedLines: [stored(FEE, 1, { needsReview: true })],
        storedCommission: 1,
        charges: [
          { kind: FEE, amount: 4.95, categoryId: "fees", memo: " Broker " },
          { kind: TAX, amount: 0, categoryId: "tax" },
        ],
        commission: 4.95,
      });
      expect(plan).toEqual({
        commission: 4.95,
        lines: [
          {
            kind: FEE,
            amount: 4.95,
            categoryId: "fees",
            memo: "Broker",
            needsReview: false,
          },
          // A zero line is kept: it may carry a category the person wants.
          {
            kind: TAX,
            amount: 0,
            categoryId: "tax",
            memo: null,
            needsReview: false,
          },
        ],
      });
    });

    it("refuses charges and a commission that disagree", () => {
      expect(
        refusal(() =>
          resolveChargePlan({
            action: InvestmentAction.BUY,
            storedLines: [],
            storedCommission: 0,
            charges: [{ kind: FEE, amount: 4.95 }],
            commission: 5,
          }),
        ),
      ).toBe(
        "The commission of 5.00 is not the sum of the charge lines, 4.95. Send the charge lines alone, or a commission equal to their sum.",
      );
    });

    it("removes the lines on an empty array", () => {
      expect(
        resolveChargePlan({
          action: InvestmentAction.BUY,
          storedLines: BUY_LINES,
          storedCommission: 20.3,
          charges: [],
        }),
      ).toEqual({ commission: 0, lines: [] });
    });

    it("leaves the lines alone when the request states neither", () => {
      expect(
        resolveChargePlan({
          action: InvestmentAction.BUY,
          storedLines: BUY_LINES,
          storedCommission: 20.3,
        }),
      ).toEqual({ commission: 20.3, lines: null });
    });

    it("keeps the review marker of a line a legacy commission resizes", () => {
      const plan = resolveChargePlan({
        action: InvestmentAction.DIVIDEND,
        storedLines: [stored(FEE, 2, { needsReview: true })],
        storedCommission: 2,
        commission: 3,
      });
      expect(plan.lines?.[0].needsReview).toBe(true);
    });

    it("writes no line for a commission of zero on a row with none", () => {
      expect(
        resolveChargePlan({
          action: InvestmentAction.SELL,
          storedLines: [],
          storedCommission: 0,
          commission: 0,
        }),
      ).toEqual({ commission: 0, lines: null });
    });

    it("refuses lines and a new non-zero commission on an action that takes none", () => {
      const expected =
        "SPLIT transactions take no fees or taxes. Remove the charge lines, or set the commission to zero.";
      expect(
        refusal(() =>
          resolveChargePlan({
            action: InvestmentAction.SPLIT,
            storedLines: [],
            storedCommission: 0,
            charges: [{ kind: FEE, amount: 1 }],
          }),
        ),
      ).toBe(expected);
      expect(
        refusal(() =>
          resolveChargePlan({
            action: InvestmentAction.SPLIT,
            storedLines: [],
            storedCommission: 0,
            commission: 5,
          }),
        ),
      ).toBe(expected);
    });

    it("lets a legacy commission on such a row be resent unchanged or cleared, never changed", () => {
      const legacy = {
        action: InvestmentAction.TRANSFER_IN,
        storedLines: [],
        storedCommission: 5,
      };
      expect(resolveChargePlan({ ...legacy, commission: 5 })).toEqual({
        commission: 5,
        lines: null,
      });
      expect(resolveChargePlan({ ...legacy })).toEqual({
        commission: 5,
        lines: null,
      });
      expect(resolveChargePlan({ ...legacy, charges: [] })).toEqual({
        commission: 5,
        lines: null,
      });
      expect(resolveChargePlan({ ...legacy, commission: 0 })).toEqual({
        commission: 0,
        lines: null,
      });
      expect(() => resolveChargePlan({ ...legacy, commission: 6 })).toThrow(
        BadRequestException,
      );
    });

    it("refuses an action change that would strand the row's lines", () => {
      // BUY with three lines becoming ADD_SHARES, the request removing nothing.
      expect(() =>
        resolveChargePlan({
          action: InvestmentAction.ADD_SHARES,
          storedLines: BUY_LINES,
          storedCommission: 20.3,
        }),
      ).toThrow(BadRequestException);
      // The form resends the old commission: still nothing removed.
      expect(() =>
        resolveChargePlan({
          action: InvestmentAction.ADD_SHARES,
          storedLines: BUY_LINES,
          storedCommission: 20.3,
          commission: 20.3,
        }),
      ).toThrow(BadRequestException);
      // Stated as removed: the row ends with no line and no commission.
      expect(
        resolveChargePlan({
          action: InvestmentAction.ADD_SHARES,
          storedLines: BUY_LINES,
          storedCommission: 20.3,
          charges: [],
        }),
      ).toEqual({ commission: 0, lines: [] });
      // One line and a commission of zero is the same removal.
      expect(
        resolveChargePlan({
          action: InvestmentAction.ADD_SHARES,
          storedLines: [stored(FEE, 9.99)],
          storedCommission: 9.99,
          commission: 0,
        }),
      ).toEqual({ commission: 0, lines: [] });
    });

    it("turns a legacy commission into one FEE line when the action starts taking lines", () => {
      expect(
        resolveChargePlan({
          action: InvestmentAction.BUY,
          storedLines: [],
          storedCommission: 5,
        }),
      ).toEqual({
        commission: 5,
        lines: [
          {
            kind: FEE,
            amount: 5,
            categoryId: null,
            memo: null,
            needsReview: false,
          },
        ],
      });
    });

    it("compares at money precision, as a form resends a float", () => {
      expect(
        resolveChargePlan({
          action: InvestmentAction.BUY,
          storedLines: BUY_LINES,
          storedCommission: "20.30000000",
          commission: 4.95 + 0.35 + 15,
        }),
      ).toEqual({ commission: 20.3, lines: null });
    });

    it("keeps a stored commission of more than four places exactly, so an edit that changes no line cannot unbalance it", () => {
      // An imported commission, and the line the backfill copied from it.
      const imported = {
        action: InvestmentAction.BUY,
        storedLines: [stored(FEE, 1.234567)],
        storedCommission: "1.23456700",
      };
      // A description-only edit, and the form resending the figure it loaded.
      expect(resolveChargePlan(imported)).toEqual({
        commission: 1.234567,
        lines: null,
      });
      expect(resolveChargePlan({ ...imported, commission: 1.234567 })).toEqual({
        commission: 1.234567,
        lines: null,
      });
      expect(sumChargeLines([{ amount: "0.00000001" }, { amount: 1 }])).toBe(
        1.00000001,
      );
      // Holding the principal is exact at the same scale.
      expect(
        totalWithChargesChanged(InvestmentAction.SELL, 100.123456, 1.234567, 0),
      ).toBe(101.358023);
      expect(
        investmentGrossAmount({
          action: InvestmentAction.DIVIDEND,
          totalAmount: "7.49999999",
          commission: "2.50000001",
        }),
      ).toBe(10);
    });

    it("reads an empty category id as no category", () => {
      expect(
        resolveChargePlan({
          action: InvestmentAction.BUY,
          storedLines: [],
          storedCommission: 0,
          charges: [{ kind: FEE, amount: 5, categoryId: "" }],
        }).lines?.[0].categoryId,
      ).toBeNull();
    });

    it("names a line by its memo, else its category, and spells amounts by the caller's format", () => {
      const lines = [
        stored(FEE, 4.95, { memo: "Broker" }),
        stored(TAX, 15, { categoryName: "Withholding" }),
        stored(FEE, 0.35),
      ];
      expect(
        describeChargeLines(lines, {
          formatAmount: (amount) => amount.toFixed(2).replace(".", ","),
        }),
      ).toBe("Fee (Broker) 4,95, Tax (Withholding) 15,00, Fee 0,35");
      expect(sumChargeLines(lines)).toBe(20.3);
    });
  });

  describe("section 7.3: the income category", () => {
    it("keeps, sets and clears it on an action that takes one", () => {
      const action = InvestmentAction.DIVIDEND;
      expect(
        resolveIncomeCategoryId({ action, stored: "a", requested: undefined }),
      ).toBe("a");
      expect(
        resolveIncomeCategoryId({ action, stored: "a", requested: "b" }),
      ).toBe("b");
      expect(
        resolveIncomeCategoryId({ action, stored: "a", requested: null }),
      ).toBeNull();
      expect(
        resolveIncomeCategoryId({ action, stored: null, requested: undefined }),
      ).toBeNull();
    });

    it.each([
      InvestmentAction.BUY,
      InvestmentAction.SELL,
      InvestmentAction.RETURN_OF_CAPITAL,
      InvestmentAction.SPLIT,
      InvestmentAction.TRANSFER_OUT,
    ])("refuses one on %s", (action) => {
      expect(
        refusal(() =>
          resolveIncomeCategoryId({ action, stored: null, requested: "a" }),
        ),
      ).toBe(
        `${action} transactions take no income category. Remove the income category.`,
      );
    });

    it("refuses an action change that would strand a stored one, unless the request clears it", () => {
      expect(() =>
        resolveIncomeCategoryId({
          action: InvestmentAction.BUY,
          stored: "a",
          requested: undefined,
        }),
      ).toThrow(BadRequestException);
      expect(
        resolveIncomeCategoryId({
          action: InvestmentAction.BUY,
          stored: "a",
          requested: null,
        }),
      ).toBeNull();
    });
  });
});
