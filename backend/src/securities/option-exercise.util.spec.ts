import { InvestmentAction } from "./entities/investment-transaction.entity";
import {
  exerciseAdjustmentFor,
  exercisePosition,
  notExerciseStockLegSql,
  stockLegActionFor,
} from "./option-exercise.util";

describe("option exercise (docs/specs/stock-options.md section 6.3)", () => {
  describe("exercisePosition", () => {
    it("relieves a long's basis in proportion to the units exercised", () => {
      // Table C: 100 units of a call bought for 350.65 in all.
      expect(
        exercisePosition(100, 350.65, 100, InvestmentAction.EXERCISE),
      ).toEqual({ relieved: 350.65, costBasis: 0, complete: true });
      const half = exercisePosition(200, 700, 100, InvestmentAction.EXERCISE);
      expect(half.relieved).toBeCloseTo(350, 10);
      expect(half.costBasis).toBeCloseTo(350, 10);
      expect(half.complete).toBe(true);
    });

    it("relieves a written position's credit, unsigned", () => {
      // Table B: 100 units written for a net credit of 199.35 (basis -199.35).
      expect(
        exercisePosition(-100, -199.35, 100, InvestmentAction.ASSIGNMENT),
      ).toEqual({ relieved: 199.35, costBasis: 0, complete: true });
    });

    it("is incomplete when the row closes more than the side holds", () => {
      const over = exercisePosition(50, 100, 100, InvestmentAction.EXERCISE);
      expect(over.relieved).toBeCloseTo(100, 10);
      expect(over.complete).toBe(false);
      expect(
        exercisePosition(-50, -80, 100, InvestmentAction.ASSIGNMENT).complete,
      ).toBe(false);
    });

    it("relieves nothing from the wrong side, and says so", () => {
      expect(
        exercisePosition(-100, -199.35, 100, InvestmentAction.EXERCISE),
      ).toEqual({ relieved: 0, costBasis: -199.35, complete: false });
      expect(
        exercisePosition(100, 350.65, 100, InvestmentAction.ASSIGNMENT),
      ).toEqual({ relieved: 0, costBasis: 350.65, complete: false });
      expect(exercisePosition(0, 0, 0, InvestmentAction.EXERCISE)).toEqual({
        relieved: 0,
        costBasis: 0,
        complete: true,
      });
    });
  });

  describe("stockLegActionFor", () => {
    it.each([
      [InvestmentAction.EXERCISE, "CALL", InvestmentAction.BUY],
      [InvestmentAction.EXERCISE, "PUT", InvestmentAction.SELL],
      [InvestmentAction.ASSIGNMENT, "CALL", InvestmentAction.SELL],
      [InvestmentAction.ASSIGNMENT, "PUT", InvestmentAction.BUY],
    ] as const)("%s of a %s writes a %s", (action, right, expected) => {
      expect(stockLegActionFor(action, right)).toBe(expected);
    });
  });

  describe("exerciseAdjustmentFor", () => {
    it("adds on a call, subtracts on a put, and keeps unknown unknown", () => {
      expect(exerciseAdjustmentFor(350.65, "CALL")).toBe(350.65);
      expect(exerciseAdjustmentFor(199.35, "PUT")).toBe(-199.35);
      expect(exerciseAdjustmentFor(0, "CALL")).toBe(0);
      expect(exerciseAdjustmentFor(null, "PUT")).toBeNull();
    });
  });

  describe("notExerciseStockLegSql", () => {
    it("decides by the exercise_leg column, binding nothing", () => {
      const sql = notExerciseStockLegSql("it2");
      expect(sql).toContain("it2.exercise_leg");
      expect(sql).toContain("it2.linked_transaction_id IS NOT NULL");
      expect(sql).toContain("it2.action IN ('BUY', 'SELL')");
      expect(sql).not.toContain("$");
    });

    it("never reads a linked partner's EXERCISE or ASSIGNMENT as the mark", () => {
      // A BUY linked to an accrued-interest INTEREST is a quote: only the
      // column says a row is a stock leg, never what its partner is.
      const sql = notExerciseStockLegSql("it");
      expect(sql).not.toContain("'EXERCISE', 'ASSIGNMENT'");
    });

    it("keeps an employee exercise's BUY at the strike out, and its SELL in", () => {
      const sql = notExerciseStockLegSql("it");
      expect(sql).toContain("NOT (it.action = 'SELL' AND EXISTS (");
      expect(sql).toContain("exo_leg.action = 'OPTION_EXERCISE'");
    });

    it("refuses an alias that is not a bare identifier", () => {
      expect(() => notExerciseStockLegSql("it; DROP")).toThrow(
        "Invalid SQL alias",
      );
    });
  });
});
