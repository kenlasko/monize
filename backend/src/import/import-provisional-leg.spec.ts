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
  const contextWith = (held: Record<string, unknown>[]) => {
    const query = jest.fn(async (_sql: string, params: unknown[]) =>
      held.filter((row) => (params[0] as string[]).includes(row.id as string)),
    );
    const update = jest.fn();
    return {
      ctx: { manager: { query, update } as never, userId: "user-1" },
      lockedIds: () => query.mock.calls.map(([, params]) => params[0]),
      update,
    };
  };
  const legOf = (over: object) => over as unknown as Transaction;

  it("locks split parents first, then the legs by ascending id", async () => {
    const { ctx, lockedIds } = contextWith([
      { id: "a" },
      { id: "b" },
      { id: "c" },
      { id: "z" },
    ]);
    const locked = await lockTransferLegs(ctx, [
      legOf({ id: "c", linkedTransaction: { id: "z", isSplit: true } }),
      legOf({ id: "b", linkedTransaction: { id: "a", isSplit: false } }),
    ]);

    expect(lockedIds()).toEqual([["z"], ["a", "b", "c"]]);
    expect([...locked.keys()]).toEqual(["z", "a", "b", "c"]);
  });

  it("writes nothing for a leg deleted before it could be locked", async () => {
    const { ctx, update } = contextWith([]);

    await expect(
      confirmProvisionalLeg(
        ctx,
        legOf({ id: "gone", amount: 75 }),
        { amount: 73, status: TransactionStatus.UNRECONCILED },
        { id: "acc-1", decimals: 4 },
      ),
    ).rejects.toThrow("no longer exists");
    expect(update).not.toHaveBeenCalled();
  });

  it.each([
    [TransactionStatus.VOID, TransactionStatus.VOID],
    [TransactionStatus.RECONCILED, TransactionStatus.UNRECONCILED],
    [TransactionStatus.CLEARED, TransactionStatus.UNRECONCILED],
  ])("writes the estimate of a %s row as %s", (status, expected) => {
    expect(estimatedLegStatus(status)).toBe(expected);
  });
});
