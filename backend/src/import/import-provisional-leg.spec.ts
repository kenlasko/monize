import {
  Transaction,
  TransactionStatus,
} from "../transactions/entities/transaction.entity";
import {
  confirmProvisionalLeg,
  estimatedLegStatus,
  lockTransferLegs,
} from "./import-provisional-leg";

/** The shared confirmation of an estimated transfer leg (issue #3302). */
describe("provisional leg", () => {
  /** A manager whose locked re-read answers `held`. */
  const contextWith = (held: object | null = null) => {
    const query = jest.fn(async (_sql: string, _params: unknown[]) => []);
    const update = jest.fn();
    const builder: Record<string, jest.Mock> = {
      getOne: jest.fn().mockResolvedValue(held),
    };
    for (const step of ["leftJoinAndSelect", "where", "andWhere"]) {
      builder[step] = jest.fn().mockReturnThis();
    }
    return {
      ctx: {
        manager: { query, update, createQueryBuilder: () => builder } as never,
        userId: "user-1",
      },
      lockedIds: () => query.mock.calls.map(([, params]) => params[0]),
      update,
    };
  };
  const legOf = (over: object) => over as unknown as Transaction;

  it("locks split parents first, then the legs by ascending id", async () => {
    const { ctx, lockedIds } = contextWith();
    await lockTransferLegs(ctx, [
      legOf({ id: "c", linkedTransaction: { id: "z", isSplit: true } }),
      legOf({ id: "b", linkedTransaction: { id: "a", isSplit: false } }),
    ]);

    expect(lockedIds()).toEqual([["z"], ["a", "b", "c"]]);
  });

  const found = {
    id: "leg",
    accountId: "acc-1",
    amount: 75,
    amountIsProvisional: true,
    linkedTransaction: { id: "other", amount: -100 },
  };

  it.each([
    ["deleted", null],
    ["confirmed", { ...found, amountIsProvisional: false }],
    ["moved to another account", { ...found, accountId: "acc-2" }],
    ["linked to another leg", { ...found, linkedTransaction: { id: "new" } }],
  ])(
    "writes nothing to a leg %s between the lookup and the lock",
    async (_label, held) => {
      const { ctx, update } = contextWith(held);

      await expect(
        confirmProvisionalLeg(
          ctx,
          legOf(found),
          { amount: 73, status: TransactionStatus.UNRECONCILED },
          { id: "acc-1", decimals: 4 },
        ),
      ).rejects.toThrow("changed by another request");
      expect(update).not.toHaveBeenCalled();
    },
  );

  it.each([
    [TransactionStatus.VOID, TransactionStatus.VOID],
    [TransactionStatus.RECONCILED, TransactionStatus.UNRECONCILED],
    [TransactionStatus.CLEARED, TransactionStatus.UNRECONCILED],
  ])("writes the estimate of a %s row as %s", (status, expected) => {
    expect(estimatedLegStatus(status)).toBe(expected);
  });
});
