import { EntityManager, FindOperator, In } from "typeorm";
import {
  InvestmentAction,
  InvestmentTransaction,
} from "./entities/investment-transaction.entity";
import { Security } from "./entities/security.entity";
import {
  optionExerciseRelief,
  syncExerciseBasisAdjustments,
  exerciseLegAccountIds,
} from "./option-exercise-basis";

const USER = "11111111-1111-1111-1111-111111111111";

let seq = 0;
const optionRow = (
  id: string,
  action: InvestmentAction,
  quantity: number,
  totalAmount: number,
  extra: Record<string, unknown> = {},
) => ({
  id,
  accountId: "acc-1",
  securityId: "sec-opt",
  action,
  quantity,
  price: quantity ? totalAmount / quantity : 0,
  commission: 0,
  totalAmount,
  exchangeRate: 1,
  transactionDate: "2025-01-10",
  createdAt: new Date(++seq),
  linkedTransactionId: null,
  ...extra,
});

/**
 * A manager whose `find` answers the exercise lookup (by action) and the
 * option's ledger, and whose `findOne` answers the option and its stock leg.
 */
function managerWith(options: {
  ledger: ReturnType<typeof optionRow>[];
  security?: Partial<Security> | null;
  leg?: Record<string, unknown> | null;
}) {
  const txRepo = {
    find: jest.fn().mockResolvedValue(options.ledger),
    findOne: jest.fn().mockResolvedValue(
      options.leg === undefined
        ? {
            id: "leg-1",
            accountId: "acc-2",
            securityId: "sec-stock",
            basisAdjustment: null,
            security: { currencyCode: "USD" },
          }
        : options.leg,
    ),
  };
  const securityRepo = {
    findOne: jest
      .fn()
      .mockResolvedValue(
        options.security === undefined
          ? { id: "sec-opt", currencyCode: "USD", optionRight: "CALL" }
          : options.security,
      ),
  };
  const manager = {
    getRepository: jest.fn((entity: unknown) => {
      if (entity === InvestmentTransaction) return txRepo;
      if (entity === Security) return securityRepo;
      throw new Error("unexpected repository");
    }),
    find: jest.fn((entity: unknown, opts: unknown) => {
      if (entity === InvestmentTransaction) return txRepo.find(opts);
      throw new Error("unexpected find");
    }),
    findOne: jest.fn((entity: unknown, opts: unknown) => {
      if (entity === InvestmentTransaction) return txRepo.findOne(opts);
      throw new Error("unexpected findOne");
    }),
    update: jest.fn().mockResolvedValue(undefined),
  } as unknown as EntityManager & { update: jest.Mock };
  return { manager, txRepo, securityRepo };
}

const LONG_CALL_EXERCISED = [
  optionRow("open", InvestmentAction.BUY_TO_OPEN, 100, 350.65),
  optionRow("ex", InvestmentAction.EXERCISE, 100, 0, {
    linkedTransactionId: "leg-1",
    transactionDate: "2025-03-21",
  }),
];

describe("optionExerciseRelief (SO-6)", () => {
  it("returns what each exercise relieved, by row id, in the option's currency", async () => {
    const { manager } = managerWith({ ledger: LONG_CALL_EXERCISED });
    const relief = await optionExerciseRelief(
      manager,
      USER,
      { accountId: "acc-1", securityId: "sec-opt" },
      { currencyCode: "USD" },
    );
    expect([...relief.keys()]).toEqual(["ex"]);
    expect(relief.get("ex")).toBeCloseTo(350.65, 10);
  });

  it("returns unknown, not 0, for an exercise of an unpriced position", async () => {
    const { manager } = managerWith({
      ledger: [
        optionRow("open", InvestmentAction.BUY_TO_OPEN, 100, 0),
        optionRow("ex", InvestmentAction.EXERCISE, 100, 0),
      ],
    });
    const relief = await optionExerciseRelief(
      manager,
      USER,
      { accountId: "acc-1", securityId: "sec-opt" },
      { currencyCode: "USD" },
    );
    expect(relief.get("ex")).toBeNull();
  });

  it("carries a written option's credit across a move between accounts", async () => {
    // A put written in acc-0 for 199.35, moved to acc-1 (spec money-
    // investment-activities 2.2: the TRANSFER_OUT opens the short in acc-1,
    // its paired TRANSFER_IN closes it in acc-0), then assigned in acc-1.
    const { manager, txRepo } = managerWith({
      ledger: [
        optionRow("sto", InvestmentAction.SELL_TO_OPEN, 100, 199.35, {
          accountId: "acc-0",
        }),
        optionRow("out", InvestmentAction.TRANSFER_OUT, 100, 0, {
          linkedTransactionId: "in",
          transactionDate: "2025-02-01",
        }),
        optionRow("in", InvestmentAction.TRANSFER_IN, 100, 0, {
          accountId: "acc-0",
          linkedTransactionId: "out",
          transactionDate: "2025-02-01",
        }),
        optionRow("as", InvestmentAction.ASSIGNMENT, 100, 0, {
          linkedTransactionId: "leg-1",
          transactionDate: "2025-03-21",
        }),
      ],
    });
    const relief = await optionExerciseRelief(
      manager,
      USER,
      { accountId: "acc-1", securityId: "sec-opt" },
      { currencyCode: "USD" },
    );
    // Read across accounts, so the move's two legs pair.
    expect(txRepo.find.mock.calls[0][0].where).not.toHaveProperty("accountId");
    expect([...relief.keys()]).toEqual(["as"]);
    expect(relief.get("as")).toBeCloseTo(199.35, 10);
  });
});

describe("syncExerciseBasisAdjustments (SO-6)", () => {
  it("writes a call's relieved basis to its stock leg and names the stock's position", async () => {
    const { manager } = managerWith({ ledger: LONG_CALL_EXERCISED });
    const changed = await syncExerciseBasisAdjustments(manager, USER, {
      accountIds: ["acc-1"],
    });
    expect(manager.update).toHaveBeenCalledWith(
      InvestmentTransaction,
      { id: "leg-1", userId: USER },
      { basisAdjustment: 350.65 },
    );
    expect(changed).toEqual([{ accountId: "acc-2", securityId: "sec-stock" }]);
  });

  it("subtracts on a put", async () => {
    const { manager } = managerWith({
      ledger: LONG_CALL_EXERCISED,
      security: { id: "sec-opt", currencyCode: "USD", optionRight: "PUT" },
    });
    await syncExerciseBasisAdjustments(manager, USER, {
      pairs: [{ accountId: "acc-1", securityId: "sec-opt" }],
    });
    expect(manager.update).toHaveBeenCalledWith(
      InvestmentTransaction,
      { id: "leg-1", userId: USER },
      { basisAdjustment: -350.65 },
    );
  });

  it("writes nothing when the stored adjustment already agrees", async () => {
    const { manager } = managerWith({
      ledger: LONG_CALL_EXERCISED,
      leg: {
        id: "leg-1",
        accountId: "acc-2",
        securityId: "sec-stock",
        basisAdjustment: "350.65000000",
        security: { currencyCode: "USD" },
      },
    });
    await expect(
      syncExerciseBasisAdjustments(manager, USER, { accountIds: ["acc-1"] }),
    ).resolves.toEqual([]);
    expect(manager.update).not.toHaveBeenCalled();
  });

  it("stores unknown when the stock is priced in another currency than the option", async () => {
    const { manager } = managerWith({
      ledger: LONG_CALL_EXERCISED,
      leg: {
        id: "leg-1",
        accountId: "acc-2",
        securityId: "sec-stock",
        basisAdjustment: 350.65,
        security: { currencyCode: "CAD" },
      },
    });
    await syncExerciseBasisAdjustments(manager, USER, {
      accountIds: ["acc-1"],
    });
    expect(manager.update).toHaveBeenCalledWith(
      InvestmentTransaction,
      { id: "leg-1", userId: USER },
      { basisAdjustment: null },
    );
  });

  it("reads nothing for an empty filter", async () => {
    const { manager, txRepo } = managerWith({ ledger: LONG_CALL_EXERCISED });
    await expect(
      syncExerciseBasisAdjustments(manager, USER, { pairs: [] }),
    ).resolves.toEqual([]);
    await expect(
      syncExerciseBasisAdjustments(manager, USER, { accountIds: [] }),
    ).resolves.toEqual([]);
    expect(txRepo.find).not.toHaveBeenCalled();
    expect(manager.update).not.toHaveBeenCalled();
  });

  it("re-derives an exercise in another account of the option a position names", async () => {
    // The call was bought in acc-0 and moved to acc-1, where it was
    // exercised: an edit of the purchase rebuilds (acc-0, sec-opt), and the
    // exercise in acc-1 relieved what that purchase cost.
    const { manager, txRepo } = managerWith({ ledger: LONG_CALL_EXERCISED });
    const changed = await syncExerciseBasisAdjustments(manager, USER, {
      pairs: [{ accountId: "acc-0", securityId: "sec-opt" }],
    });
    const lookup = txRepo.find.mock.calls[0][0].where;
    expect(lookup).not.toHaveProperty("accountId");
    expect(lookup.securityId).toEqual(In(["sec-opt"]));
    expect(manager.update).toHaveBeenCalledWith(
      InvestmentTransaction,
      { id: "leg-1", userId: USER },
      { basisAdjustment: 350.65 },
    );
    expect(changed).toEqual([{ accountId: "acc-2", securityId: "sec-stock" }]);
  });

  it("picks the options an account holds rows of, not only the exercises in it", async () => {
    const { manager, txRepo } = managerWith({ ledger: LONG_CALL_EXERCISED });
    await syncExerciseBasisAdjustments(manager, USER, {
      accountIds: ["acc-0"],
    });
    const lookup = txRepo.find.mock.calls[0][0].where;
    expect(lookup).not.toHaveProperty("accountId");
    expect(lookup.securityId).toBeInstanceOf(FindOperator);
    expect(lookup.securityId.getSql("sid")).toContain(
      "sid IN (SELECT inner_it.security_id",
    );
    expect(lookup.securityId.objectLiteralParameters).toEqual({
      syncUserId: USER,
      syncAccountIds: ["acc-0"],
    });
  });

  it("skips an option it was not asked for", async () => {
    const { manager, txRepo } = managerWith({ ledger: LONG_CALL_EXERCISED });
    // The lookup filters by security; nothing of sec-other is exercised.
    txRepo.find.mockResolvedValue([]);
    await expect(
      syncExerciseBasisAdjustments(manager, USER, {
        pairs: [{ accountId: "acc-1", securityId: "sec-other" }],
      }),
    ).resolves.toEqual([]);
    expect(txRepo.find.mock.calls[0][0].where.securityId).toEqual(
      In(["sec-other"]),
    );
    expect(manager.update).not.toHaveBeenCalled();
  });

  it("leaves a VOID exercise's leg as it is", async () => {
    const { manager, txRepo } = managerWith({ ledger: LONG_CALL_EXERCISED });
    // The lookup still lists the exercise; the ledger (non-VOID rows) does not.
    txRepo.find.mockImplementation(
      ({ where }: { where: Record<string, unknown> }) =>
        Promise.resolve(
          "status" in where ? [LONG_CALL_EXERCISED[0]] : LONG_CALL_EXERCISED,
        ),
    );
    await expect(
      syncExerciseBasisAdjustments(manager, USER, { accountIds: ["acc-1"] }),
    ).resolves.toEqual([]);
    expect(manager.update).not.toHaveBeenCalled();
  });
});

describe("exerciseLegAccountIds", () => {
  it("reads the stock-leg accounts of the given positions' options in any account, skipping a row with no security", async () => {
    const query = jest.fn().mockResolvedValue([{ account_id: "acc-b" }]);
    const manager = { query } as unknown as EntityManager;

    await expect(
      exerciseLegAccountIds(manager, "u1", [
        { accountId: "acc-a", securityId: "opt-1" },
        { accountId: "acc-c", securityId: "opt-1" },
        { securityId: "opt-2" },
        { accountId: "acc-a", securityId: null },
      ]),
    ).resolves.toEqual(["acc-b"]);
    const [sql, params] = query.mock.calls[0];
    expect(sql).toContain("ex.action IN ('EXERCISE', 'ASSIGNMENT')");
    // By the option, whatever account its exercises are in (SO-6).
    expect(sql).toContain("ex.security_id = ANY($2::uuid[])");
    expect(sql).not.toContain("ex.account_id");
    expect(params).toEqual(["u1", ["opt-1", "opt-2"]]);
  });

  it("asks nothing when no position is named", async () => {
    const query = jest.fn();
    await expect(
      exerciseLegAccountIds({ query } as unknown as EntityManager, "u1", [
        { accountId: "acc-a" },
      ]),
    ).resolves.toEqual([]);
    expect(query).not.toHaveBeenCalled();
  });
});
