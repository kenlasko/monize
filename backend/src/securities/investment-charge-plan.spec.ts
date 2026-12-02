import { BadRequestException } from "@nestjs/common";
import { InvestmentAction } from "./entities/investment-transaction.entity";
import { InvestmentChargeKind } from "./entities/investment-transaction-charge.entity";
import {
  describeChargeLines,
  investmentGrossAmount,
  resolveChargePlan,
  resolveIncomeCategoryId,
  StoredChargeLine,
  sumChargeLines,
  totalWithChargesChanged,
} from "./investment-charges.util";

/**
 * What a write does to a row's charge lines and its income category
 * (`docs/specs/investment-charges.md` sections 7.2 and 7.3): the one
 * resolution every entry point goes through (INV-CHARGE-003). The amount
 * rules and the numerical examples are in `investment-charges.util.spec.ts`.
 */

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

describe("investment charge plan (docs/specs/investment-charges.md)", () => {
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

  describe("a commission resent at the places a request can state", () => {
    // A request states at most four places; an imported commission and the
    // line the backfill copied from it may carry eight.
    const imported = [stored(FEE, 1.23456789)];

    it("is the stored commission, not a change, on a row with one line", () => {
      expect(
        resolveChargePlan({
          action: InvestmentAction.BUY,
          storedLines: imported,
          storedCommission: 1.23456789,
          commission: 1.2346,
        }),
      ).toEqual({ commission: 1.23456789, lines: null });
    });

    it("is the stored commission on a row with several lines, where a change would be refused", () => {
      const lines = [stored(FEE, 1.00006789), stored(TAX, 0.2345)];
      expect(
        resolveChargePlan({
          action: InvestmentAction.SELL,
          storedLines: lines,
          storedCommission: 1.23456789,
          commission: 1.2346,
        }),
      ).toEqual({ commission: 1.23456789, lines: null });
    });

    it("still changes the line when the value differs at four places", () => {
      expect(
        resolveChargePlan({
          action: InvestmentAction.BUY,
          storedLines: imported,
          storedCommission: 1.23456789,
          commission: 1.2345,
        }),
      ).toEqual({
        commission: 1.2345,
        lines: [
          {
            kind: FEE,
            amount: 1.2345,
            categoryId: null,
            memo: null,
            needsReview: false,
          },
        ],
      });
    });

    it("keeps a legacy commission on an action that takes no lines when it is resent rounded", () => {
      expect(
        resolveChargePlan({
          action: InvestmentAction.TRANSFER_IN,
          storedLines: [],
          storedCommission: 1.23456789,
          commission: 1.2346,
        }),
      ).toEqual({ commission: 1.23456789, lines: null });
    });
  });

  describe("a row a pod of the previous release wrote during a rollout", () => {
    // That release knows nothing of lines: it writes a commission without
    // one, and changes a commission beside a line it never sees. No check
    // refuses it in this release, so the next write here takes the row as it
    // finds it; the stored commission is the figure its replays read.
    it("gives a commission written without a line its one FEE line", () => {
      expect(
        resolveChargePlan({
          action: InvestmentAction.BUY,
          storedLines: [],
          storedCommission: 9.99,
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

    it("resizes the only line to a commission changed beside it, keeping what the line holds", () => {
      const plan = resolveChargePlan({
        action: InvestmentAction.SELL,
        storedLines: [
          stored(TAX, 5, {
            categoryId: "tax",
            memo: "Levy",
            needsReview: true,
          }),
        ],
        storedCommission: 7,
      });
      expect(plan).toEqual({
        commission: 7,
        lines: [
          {
            kind: TAX,
            amount: 7,
            categoryId: "tax",
            memo: "Levy",
            needsReview: true,
          },
        ],
      });
      // The form resending the commission it loaded is the same edit.
      expect(
        resolveChargePlan({
          action: InvestmentAction.SELL,
          storedLines: [stored(TAX, 5)],
          storedCommission: 7,
          commission: 7,
        }).commission,
      ).toBe(7);
    });

    it("leaves a commission changed beside several lines as it found it, and refuses nothing", () => {
      expect(
        resolveChargePlan({
          action: InvestmentAction.BUY,
          storedLines: BUY_LINES,
          storedCommission: 25,
        }),
      ).toEqual({ commission: 25, lines: null });
      // A figure the request states itself is still a statement: equal to
      // what the lines come to it settles the row, and anything else is the
      // ambiguous case.
      expect(
        resolveChargePlan({
          action: InvestmentAction.BUY,
          storedLines: BUY_LINES,
          storedCommission: 25,
          commission: 20.3,
        }),
      ).toEqual({ commission: 20.3, lines: null });
      expect(() =>
        resolveChargePlan({
          action: InvestmentAction.BUY,
          storedLines: BUY_LINES,
          storedCommission: 25,
          commission: 30,
        }),
      ).toThrow(BadRequestException);
    });
  });

  describe("a negative commission: a rebate an import recorded", () => {
    it("is kept as it is, with no line, by a write that does not mention it", () => {
      expect(
        resolveChargePlan({
          action: InvestmentAction.BUY,
          storedLines: [],
          storedCommission: -1,
        }),
      ).toEqual({ commission: -1, lines: [] });
    });

    it("is cleared by a commission of zero and replaced by a stated one", () => {
      expect(
        resolveChargePlan({
          action: InvestmentAction.BUY,
          storedLines: [],
          storedCommission: -1,
          commission: 0,
        }),
      ).toEqual({ commission: 0, lines: null });
      expect(
        resolveChargePlan({
          action: InvestmentAction.BUY,
          storedLines: [],
          storedCommission: -1,
          commission: 4.95,
        }),
      ).toEqual({
        commission: 4.95,
        lines: [
          {
            kind: FEE,
            amount: 4.95,
            categoryId: null,
            memo: null,
            needsReview: false,
          },
        ],
      });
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
