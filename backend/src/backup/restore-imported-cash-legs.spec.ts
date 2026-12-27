import { EntityManager } from "typeorm";
import {
  MAX_UNREPAIRED_CASH_ENTRIES,
  repairImportedCashLegs,
} from "./restore-imported-cash-legs";

/**
 * What the restore reads back from the repair. The repair itself is SQL, held
 * by test/integration/heal-imported-investment-cash-legs.integration.spec.ts.
 */
describe("repairImportedCashLegs", () => {
  const managerAnswering = (...answers: unknown[][]) => {
    const query = jest.fn<Promise<unknown[]>, [string, unknown[]]>();
    for (const answer of answers) query.mockResolvedValueOnce(answer);
    return { manager: { query } as unknown as EntityManager, query };
  };

  it("runs the repair for the restoring user alone and names nothing when all are repaired", async () => {
    const { manager, query } = managerAnswering([
      { investment_id: "i1", outcome: "repaired" },
    ]);

    expect(await repairImportedCashLegs(manager, "user-1")).toEqual({
      count: 0,
      entries: [],
    });
    expect(query).toHaveBeenCalledTimes(1);
    expect(query.mock.calls[0][1]).toEqual(["user-1"]);
  });

  it("names the entries left alone with each one's reason, and counts past the cap", async () => {
    const { manager, query } = managerAnswering(
      [
        { investment_id: "i1", outcome: "repaired" },
        { investment_id: "i2", outcome: "void" },
        { investment_id: "i3", outcome: "attached" },
      ],
      [
        {
          id: "i3",
          account_name: "Broker",
          transaction_date: "2026-08-14",
          symbol: null,
        },
      ],
    );

    expect(await repairImportedCashLegs(manager, "user-1")).toEqual({
      count: 2,
      entries: [
        {
          accountName: "Broker",
          transactionDate: "2026-08-14",
          symbol: null,
          reason: "attached",
        },
      ],
    });
    expect(query.mock.calls[1][1]).toEqual([
      ["i2", "i3"],
      "user-1",
      MAX_UNREPAIRED_CASH_ENTRIES,
    ]);
  });
});
