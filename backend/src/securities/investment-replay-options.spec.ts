import { InvestmentAction } from "./entities/investment-transaction.entity";
import {
  acquisitionCost,
  baseInvestmentAction,
  exerciseBasisAdjustment,
  exerciseProceedsAdjustment,
  FUNDING_ACCOUNT_ACTIONS,
  isExerciseStockLeg,
  MARKET_PRICED_TRADE_ACTIONS,
  SHARE_MOVING_ACTIONS,
  SHORT_OPENING_ACTIONS,
} from "./investment-replay.util";

/**
 * The option cases of the replay helpers (`docs/specs/stock-options.md`
 * sections 6.2 and 6.3): the traded option actions and the stock legs an
 * exercise writes. The rest of the helpers are in
 * `investment-replay.util.spec.ts`.
 */

describe("the traded option actions", () => {
  it("lists the four option trades wherever their bases are", () => {
    for (const action of [
      InvestmentAction.BUY_TO_OPEN,
      InvestmentAction.SELL_TO_CLOSE,
      InvestmentAction.SELL_TO_OPEN,
      InvestmentAction.BUY_TO_CLOSE,
    ]) {
      expect(SHARE_MOVING_ACTIONS).toContain(action);
      expect(MARKET_PRICED_TRADE_ACTIONS).toContain(action);
      expect(FUNDING_ACCOUNT_ACTIONS.has(action)).toBe(true);
    }
  });
});

describe("SHORT_OPENING_ACTIONS", () => {
  // SO-1 (docs/specs/stock-options.md): a written option is a short, so Sell
  // to Open opens one as a short sale does, and nothing else does.
  it("is exactly SHORT_SELL and SELL_TO_OPEN", () => {
    expect(
      Object.values(InvestmentAction).filter((action) =>
        SHORT_OPENING_ACTIONS.has(action),
      ),
    ).toEqual([InvestmentAction.SHORT_SELL, InvestmentAction.SELL_TO_OPEN]);
  });

  it("holds only sales", () => {
    for (const action of SHORT_OPENING_ACTIONS) {
      expect(baseInvestmentAction(action)).toBe(InvestmentAction.SELL);
    }
  });
});

describe("isExerciseStockLeg and exerciseBasisAdjustment", () => {
  const leg = {
    action: InvestmentAction.BUY,
    linkedTransactionId: "option-leg",
    exerciseLeg: true,
    basisAdjustment: null,
  };

  it("names a BUY or SELL stored with exercise_leg and still linked", () => {
    expect(isExerciseStockLeg(leg)).toBe(true);
    expect(isExerciseStockLeg({ ...leg, action: InvestmentAction.SELL })).toBe(
      true,
    );
    // The withholding of a sell to cover is part of the exercise, but no leg
    // whose basis is read.
    expect(
      isExerciseStockLeg({ ...leg, action: InvestmentAction.MISC_EXPENSE }),
    ).toBe(false);
    expect(isExerciseStockLeg({ ...leg, linkedTransactionId: null })).toBe(
      false,
    );
  });

  it("never names a row by its link alone: a trade linked to its accrued interest is none", () => {
    // KMyMoney's import links a BUY or SELL to its INTEREST companion.
    const kmy = { ...leg, exerciseLeg: false };
    expect(isExerciseStockLeg(kmy)).toBe(false);
    expect(isExerciseStockLeg({ ...kmy, exerciseLeg: undefined })).toBe(false);
    expect(exerciseBasisAdjustment(kmy)).toBe(0);
    expect(
      exerciseProceedsAdjustment({ ...kmy, action: InvestmentAction.SELL }),
    ).toBe(0);
    expect(
      acquisitionCost({
        ...kmy,
        quantity: 10,
        price: 100,
        commission: 9.99,
        totalAmount: 1009.99,
      }),
    ).toBeCloseTo(1009.99, 10);
  });

  it("reads a stock leg's NULL adjustment as unknown", () => {
    expect(exerciseBasisAdjustment(leg)).toBeNull();
    expect(
      acquisitionCost({ ...leg, quantity: 10, price: 100, totalAmount: 1000 }),
    ).toBeNull();
  });
});
