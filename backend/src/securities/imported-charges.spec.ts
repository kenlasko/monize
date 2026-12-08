import { InvestmentAction } from "./entities/investment-transaction.entity";
import { InvestmentChargeKind } from "./entities/investment-transaction-charge.entity";
import {
  actionTakesChargeLines,
  actionTakesIncomeCategory,
  ImportedChargeLine,
  MAX_INVESTMENT_CHARGE_LINES,
  resolveImportedCharges,
} from "./investment-charges.util";

const FEE = InvestmentChargeKind.FEE;
const TAX = InvestmentChargeKind.TAX;

const line = (
  kind: InvestmentChargeKind,
  amount: number,
  categoryId: string | null = null,
): ImportedChargeLine => ({ kind, amount, categoryId, memo: null });

/**
 * `resolveImportedCharges`: the same-action rules every file importer applies
 * before it writes (docs/specs/investment-charges.md 7.4, INV-CHARGE-003).
 */
describe("resolveImportedCharges", () => {
  describe.each(Object.values(InvestmentAction))("%s", (action) => {
    it("asks the two predicates the native writer asks", () => {
      const resolved = resolveImportedCharges({
        action,
        commission: 2.5,
        charges: [line(TAX, 1.5, "tax"), line(TAX, 1)],
        incomeCategoryId: "income",
      });

      expect(resolved.incomeCategoryId).toBe(
        actionTakesIncomeCategory(action) ? "income" : null,
      );
      if (actionTakesChargeLines(action)) {
        expect(resolved.lines).toEqual([line(TAX, 1.5, "tax"), line(TAX, 1)]);
      } else {
        expect(resolved.lines).toEqual([]);
      }
      // The commission is the stated lines' sum either way: on an action
      // that takes none it is the legacy figure spec 11.2 keeps.
      expect(resolved.commission).toBe(2.5);
      expect(resolved.leftOff).toEqual([
        ...(actionTakesIncomeCategory(action) ? [] : ["incomeCategory"]),
        ...(actionTakesChargeLines(action) ? [] : ["charges"]),
      ]);
    });
  });

  it("gives a file's one commission one uncategorized FEE line (spec 7.2)", () => {
    expect(
      resolveImportedCharges({
        action: InvestmentAction.DIVIDEND,
        commission: "2.50000000",
      }),
    ).toEqual({
      commission: 2.5,
      lines: [line(FEE, 2.5)],
      incomeCategoryId: null,
      leftOff: [],
    });
  });

  it("gives no line to a zero commission or a negative rebate, and keeps the rebate", () => {
    expect(
      resolveImportedCharges({ action: InvestmentAction.BUY, commission: 0 }),
    ).toMatchObject({ commission: 0, lines: [] });
    expect(
      resolveImportedCharges({ action: InvestmentAction.SELL, commission: -3 }),
    ).toMatchObject({ commission: -3, lines: [] });
  });

  it("keeps a commission on an action that takes no lines, owning none", () => {
    expect(
      resolveImportedCharges({
        action: InvestmentAction.SPLIT,
        commission: 4.95,
      }),
    ).toEqual({
      commission: 4.95,
      lines: [],
      incomeCategoryId: null,
      leftOff: [],
    });
  });

  it("states no line for an empty list, and a zero commission", () => {
    expect(
      resolveImportedCharges({
        action: InvestmentAction.BUY,
        commission: 9,
        charges: [],
      }),
    ).toMatchObject({ commission: 0, lines: [] });
  });

  it("keeps more lines than the limit as their one summed FEE line", () => {
    const many = Array.from({ length: MAX_INVESTMENT_CHARGE_LINES + 1 }, () =>
      line(FEE, 0.1, "fees"),
    );
    expect(
      resolveImportedCharges({ action: InvestmentAction.BUY, charges: many }),
    ).toMatchObject({
      commission: 2.1,
      lines: [line(FEE, 2.1)],
      // Their categories are not held, and the caller says so.
      leftOff: ["chargeCategories"],
    });
  });

  it("keeps a negative line (a refund no line can state) as the summed commission", () => {
    expect(
      resolveImportedCharges({
        action: InvestmentAction.BUY,
        charges: [line(FEE, 5), line(FEE, -2)],
      }),
    ).toMatchObject({ commission: 3, lines: [line(FEE, 3)], leftOff: [] });
    expect(
      resolveImportedCharges({
        action: InvestmentAction.BUY,
        charges: [line(FEE, 1), line(FEE, -2)],
      }),
    ).toMatchObject({ commission: -1, lines: [] });
  });
});
