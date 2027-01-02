import { InvestmentAction } from "./entities/investment-transaction.entity";
import {
  actionCarriesTotal,
  deriveInvestmentTotal,
  derivePriceFromTotal,
  resolveEditedInvestmentAmounts,
  resolveInvestmentAmounts,
} from "./investment-amount.util";

describe("investment-amount.util", () => {
  describe("deriveInvestmentTotal", () => {
    it("adds an acquisition's commission and subtracts a disposal's", () => {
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
          action: InvestmentAction.SELL,
          quantity: 10,
          price: 100,
          commission: 5,
        }),
      ).toBe(995);
    });

    it("treats an income action's absent quantity as one unit", () => {
      expect(
        deriveInvestmentTotal({
          action: InvestmentAction.DIVIDEND,
          price: 50,
        }),
      ).toBe(50);
    });

    it("carries no total for the share-only actions", () => {
      expect(
        deriveInvestmentTotal({
          action: InvestmentAction.ADD_SHARES,
          quantity: 10,
          price: 100,
        }),
      ).toBe(0);
      expect(actionCarriesTotal(InvestmentAction.ADD_SHARES)).toBe(false);
      expect(actionCarriesTotal(InvestmentAction.REDEEM)).toBe(true);
    });
  });

  // docs/specs/money-investment-activities.md (issue #2975).
  describe("an other expense", () => {
    const expense = {
      action: InvestmentAction.MISC_EXPENSE,
      quantity: null,
      price: null,
      commission: 25,
    };

    it("is its charges and nothing else", () => {
      expect(actionCarriesTotal(InvestmentAction.MISC_EXPENSE)).toBe(true);
      expect(deriveInvestmentTotal(expense)).toBe(25);
      expect(
        deriveInvestmentTotal({ ...expense, quantity: 3, price: 10 }),
      ).toBe(25);
    });

    it("keeps its charges as its total whatever total a caller sends", () => {
      expect(
        resolveInvestmentAmounts({ ...expense, totalAmount: 40 }).totalAmount,
      ).toBe(25);
    });

    it("re-derives from its charges when an edit sends a different total", () => {
      expect(
        resolveEditedInvestmentAmounts({
          prior: { ...expense, totalAmount: 25 },
          next: { ...expense, commission: 30 },
          stated: { totalAmount: 40 },
        }).totalAmount,
      ).toBe(30);
    });
  });

  describe("derivePriceFromTotal", () => {
    // The statement's figure: 141 shares realised 820.9081, which is not
    // 141 x 5.82 (= 820.62). The price is what the total says it was.
    it("divides a disposal's total, commission put back in, at ten decimals", () => {
      expect(
        derivePriceFromTotal({
          action: InvestmentAction.SELL,
          totalAmount: 820.9081,
          quantity: 141,
          commission: 0,
        }),
      ).toBe(5.8220432624);
      expect(
        derivePriceFromTotal({
          action: InvestmentAction.SELL,
          totalAmount: 820.9081,
          quantity: 141,
          commission: 1.41,
        }),
      ).toBe(5.8320432624);
    });

    it("takes an acquisition's commission out before dividing", () => {
      expect(
        derivePriceFromTotal({
          action: InvestmentAction.BUY,
          totalAmount: 1005,
          quantity: 10,
          commission: 5,
        }),
      ).toBe(100);
    });

    it("refuses without shares to divide by, and for an action with no total", () => {
      expect(
        derivePriceFromTotal({
          action: InvestmentAction.BUY,
          totalAmount: 100,
          quantity: 0,
        }),
      ).toBeNull();
      expect(
        derivePriceFromTotal({
          action: InvestmentAction.SPLIT,
          totalAmount: 100,
          quantity: 2,
        }),
      ).toBeNull();
    });
  });

  describe("resolveInvestmentAmounts", () => {
    it("stores a supplied total as given and derives the price from it", () => {
      expect(
        resolveInvestmentAmounts({
          action: InvestmentAction.SELL,
          quantity: 141,
          price: 5.82,
          commission: 0,
          totalAmount: 820.91,
        }),
      ).toEqual({ totalAmount: 820.91, price: 5.8220567376 });
    });

    it("keeps a supplied price that already implies the supplied total", () => {
      expect(
        resolveInvestmentAmounts({
          action: InvestmentAction.BUY,
          quantity: 10,
          price: 100.5,
          commission: 5,
          totalAmount: 1010,
        }),
      ).toEqual({ totalAmount: 1010, price: 100.5 });
    });

    it("derives the total from the price when no total is supplied", () => {
      expect(
        resolveInvestmentAmounts({
          action: InvestmentAction.BUY,
          quantity: 8,
          price: 5.8319625,
          commission: 0,
        }),
      ).toEqual({ totalAmount: 46.6557, price: 5.8319625 });
    });

    it("ignores a total supplied for an action that carries none", () => {
      expect(
        resolveInvestmentAmounts({
          action: InvestmentAction.ADD_SHARES,
          quantity: 10,
          price: 3,
          totalAmount: 30,
        }),
      ).toEqual({ totalAmount: 0, price: 3 });
    });

    it("keeps the supplied price when the total cannot be divided", () => {
      expect(
        resolveInvestmentAmounts({
          action: InvestmentAction.BUY,
          quantity: 0,
          price: 12,
          totalAmount: 25,
        }),
      ).toEqual({ totalAmount: 25, price: 12 });
    });
  });

  // docs/specs/investment-charges.md section 5.2: one resolution for
  // `update()` and for the edit preview, by value against the stored row.
  describe("resolveEditedInvestmentAmounts", () => {
    // Section 6.8: SELL 141, total 820.9081, FEE 4.95.
    const sell = {
      action: InvestmentAction.SELL,
      quantity: 141,
      price: 5.8571496454,
      commission: 4.95,
      totalAmount: 820.9081,
    };

    it("touches neither figure when every field is resent unchanged", () => {
      expect(
        resolveEditedInvestmentAmounts({
          prior: sell,
          next: sell,
          stated: { quantity: 141, price: 5.8571496454, totalAmount: 820.9081 },
        }),
      ).toEqual({
        totalAmount: 820.9081,
        price: 5.8571496454,
        quantityChanged: false,
        priceChanged: false,
        commissionChanged: false,
        totalChanged: false,
        rederived: false,
      });
    });

    it("keeps an imported distribution that stores no price: nothing is re-derived from it", () => {
      // A file gave only the amount: no quantity, no price, a net of 12.34
      // and a commission of 1. Re-deriving would answer (0 or 1) x 0 - 1.
      const imported = {
        action: InvestmentAction.DIVIDEND,
        quantity: null,
        price: null,
        commission: 1,
        totalAmount: 12.34,
      };
      const edited = resolveEditedInvestmentAmounts({
        prior: imported,
        next: imported,
        stated: { quantity: null, price: null },
      });
      expect(edited.rederived).toBe(false);
      expect(edited.totalAmount).toBe(12.34);
      expect(edited.price).toBeNull();
    });

    it("holds the principal when only the charges change, and leaves the price", () => {
      const edited = resolveEditedInvestmentAmounts({
        prior: sell,
        next: { ...sell, commission: 6.95 },
        stated: { quantity: 141, price: 5.8571496454 },
      });
      expect(edited).toMatchObject({
        totalAmount: 818.9081,
        price: 5.8571496454,
        commissionChanged: true,
        rederived: true,
      });
    });

    // A purchase recorded at 1005 with no fee, to which the person adds the
    // missing 5 and then takes 10 x 100 + 5 as its total (issue #3427).
    it("keeps a stated total the new charges reproduce, equal to the stored one or not", () => {
      const prior = {
        action: InvestmentAction.BUY,
        quantity: 10,
        price: 100,
        commission: 0,
        totalAmount: 1005,
      };
      const edit = (totalAmount?: number) =>
        resolveEditedInvestmentAmounts({
          prior,
          next: { ...prior, commission: 5 },
          stated: { quantity: 10, price: 100, totalAmount },
        });

      expect(edit(1005)).toMatchObject({ totalAmount: 1005, price: 100 });
      expect(edit()).toMatchObject({ totalAmount: 1010, price: 100 });
    });

    it("compares the commission at the column's scale, not a request's", () => {
      const prior = { ...sell, commission: 1.23456789 };
      expect(
        resolveEditedInvestmentAmounts({
          prior,
          next: prior,
          stated: {},
        }).commissionChanged,
      ).toBe(false);
    });

    it("re-derives the total from a changed quantity, price or action", () => {
      expect(
        resolveEditedInvestmentAmounts({
          prior: sell,
          next: { ...sell, quantity: 100, price: 6 },
          stated: { quantity: 100, price: 6 },
        }),
      ).toMatchObject({
        totalAmount: 595.05,
        price: 6,
        quantityChanged: true,
        priceChanged: true,
        rederived: true,
      });
      // The same figures as a purchase: the commission changes side.
      expect(
        resolveEditedInvestmentAmounts({
          prior: { ...sell, price: 6, quantity: 100, totalAmount: 595.05 },
          next: {
            action: InvestmentAction.BUY,
            quantity: 100,
            price: 6,
            commission: 4.95,
          },
          stated: { quantity: 100, price: 6 },
        }),
      ).toMatchObject({ totalAmount: 604.95, price: 6, rederived: true });
    });

    it("stores a changed total as the fact and derives the price from it", () => {
      expect(
        resolveEditedInvestmentAmounts({
          prior: sell,
          next: sell,
          stated: { quantity: 141, price: 5.8571496454, totalAmount: 830 },
        }),
      ).toMatchObject({
        totalAmount: 830,
        price: 5.9216312057,
        totalChanged: true,
        rederived: true,
      });
    });

    it("keeps a price changed in the same edit when it already implies the total", () => {
      expect(
        resolveEditedInvestmentAmounts({
          prior: sell,
          next: { ...sell, price: 6 },
          stated: { quantity: 141, price: 6, totalAmount: 841.05 },
        }),
      ).toMatchObject({ totalAmount: 841.05, price: 6, rederived: true });
    });

    it("keeps the row's price when a changed total cannot be divided", () => {
      const prior = {
        action: InvestmentAction.BUY,
        quantity: 0,
        price: 12,
        commission: 0,
        totalAmount: 20,
      };
      expect(
        resolveEditedInvestmentAmounts({
          prior,
          next: prior,
          stated: { totalAmount: 25 },
        }),
      ).toMatchObject({ totalAmount: 25, price: 12 });
    });
  });
});
