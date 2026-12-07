import { EntityManager } from "typeorm";
import * as locks from "../common/db/locks";
import {
  lockedTransactionRow,
  stubLockedTransactions,
} from "../test-helpers/locks-testing";
import { Transaction } from "./entities/transaction.entity";
import { TransactionSplit } from "./entities/transaction-split.entity";
import { SplitKind } from "./entities/split-kind.enum";
import { assertReconciledRowsMutable } from "./reconciled-lock.util";
import { unsplitInvestmentCashLeg } from "./investment-cash-leg-split.util";

jest.mock("../common/db/locks", () =>
  jest.requireActual("../test-helpers/locks-testing").locksMockModule(),
);

jest.mock("./reconciled-lock.util", () => ({
  ...jest.requireActual("./reconciled-lock.util"),
  assertReconciledRowsMutable: jest.fn(),
}));

/**
 * A cash leg split before the split routes refused it returns to a plain row
 * before its trade deletes, moves or voids it: each transfer line's leg is
 * removed with its balance, the lines go, and the leg keeps its amount.
 */
describe("unsplitInvestmentCashLeg", () => {
  const userId = "user-1";
  const balances = {
    updateBalance: jest.fn(),
    recalculateCurrentBalance: jest.fn(),
  };

  const managerWith = (lines: Partial<TransactionSplit>[]) =>
    ({
      find: jest.fn().mockResolvedValue(lines),
      delete: jest.fn().mockResolvedValue({ affected: 1 }),
      update: jest.fn().mockResolvedValue({ affected: 1 }),
    }) as unknown as EntityManager & {
      find: jest.Mock;
      delete: jest.Mock;
      update: jest.Mock;
    };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("does nothing to a leg that is not split", async () => {
    stubLockedTransactions(locks as never, [
      lockedTransactionRow({ id: "leg", isSplit: false }),
    ]);
    const m = managerWith([]);

    await expect(
      unsplitInvestmentCashLeg(m, userId, "leg", balances),
    ).resolves.toEqual([]);
    expect(m.find).not.toHaveBeenCalled();
    expect(m.delete).not.toHaveBeenCalled();
  });

  it("removes each transfer line's leg with its balance, then the lines", async () => {
    stubLockedTransactions(locks as never, [
      lockedTransactionRow({ id: "leg", isSplit: true, amount: -1000 }),
      lockedTransactionRow({
        id: "savings-leg",
        accountId: "savings",
        amount: 400,
      }),
    ]);
    const m = managerWith([
      { id: "line-1", kind: SplitKind.CATEGORY, transferAccountId: null },
      {
        id: "line-2",
        kind: SplitKind.TRANSFER,
        transferAccountId: "savings",
        linkedTransactionId: "savings-leg",
      },
    ]);

    await expect(
      unsplitInvestmentCashLeg(m, userId, "leg", balances),
    ).resolves.toEqual(["savings"]);

    expect(assertReconciledRowsMutable).toHaveBeenCalledWith(m, userId, [
      expect.objectContaining({ id: "savings-leg" }),
    ]);
    expect(m.delete).toHaveBeenCalledWith(Transaction, {
      id: "savings-leg",
      userId,
    });
    expect(balances.updateBalance).toHaveBeenCalledWith("savings", -400);
    expect(m.delete).toHaveBeenCalledWith(TransactionSplit, {
      transactionId: "leg",
    });
    expect(m.update).toHaveBeenCalledWith(
      Transaction,
      { id: "leg", userId },
      { isSplit: false },
    );
  });

  it("leaves a leg holding an embedded investment line as it is", async () => {
    stubLockedTransactions(locks as never, [
      lockedTransactionRow({ id: "leg", isSplit: true }),
    ]);
    const m = managerWith([{ id: "line-1", kind: SplitKind.INVESTMENT }]);

    await expect(
      unsplitInvestmentCashLeg(m, userId, "leg", balances),
    ).resolves.toEqual([]);
    expect(m.delete).not.toHaveBeenCalled();
    expect(m.update).not.toHaveBeenCalled();
  });
});
