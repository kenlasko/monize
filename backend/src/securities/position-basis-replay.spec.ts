import { replayPositionBasis } from "./position-basis-replay";
import {
  InvestmentAction,
  InvestmentTransaction,
} from "./entities/investment-transaction.entity";

describe("replayPositionBasis", () => {
  it("folds a sub-0.0001 acquisition into the position instead of snapping it away (M-5)", () => {
    const buy = (
      id: string,
      quantity: number,
      totalAmount: number,
      date: string,
    ) =>
      ({
        id,
        accountId: "acc1",
        securityId: "sec1",
        action: InvestmentAction.BUY,
        transactionDate: date,
        quantity,
        price: totalAmount / quantity,
        totalAmount,
        commission: 0,
        exchangeRate: 1,
      }) as unknown as InvestmentTransaction;

    const { positions } = replayPositionBasis(
      [buy("t1", 0.00005, 5, "2024-01-10"), buy("t2", 1, 100, "2024-01-11")],
      {
        settlement: {
          own: new Map(),
          brokerage: new Map([["acc1", "USD"]]),
        },
        orphanTransferIn: "own_row",
      },
    );

    const position = positions.get("acc1:sec1");
    expect(position?.quantity).toBeCloseTo(1.00005, 8);
    expect(position?.costBasis).toBe(105);
  });
});
