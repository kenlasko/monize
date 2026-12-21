import { BadRequestException, ConflictException } from "@nestjs/common";
import { EntityManager } from "typeorm";
import { Account } from "../accounts/entities/account.entity";
import { UserPreference } from "../users/entities/user-preference.entity";
import {
  InvestmentAction,
  InvestmentTransaction,
} from "./entities/investment-transaction.entity";
import { Security } from "./entities/security.entity";
import {
  assertExercisePairEdit,
  assertExerciseRequestExtras,
  assertSameExercise,
  ExerciseWrite,
  resolveExerciseWrite,
} from "./option-exercise-write";

const USER = "11111111-1111-1111-1111-111111111111";

interface SecurityRow {
  id: string;
  symbol: string;
  securityType: string;
  underlyingSecurityId?: string | null;
  optionRight?: string | null;
  strikePrice?: number | null;
}

const CALL: SecurityRow = {
  id: "sec-opt",
  symbol: "AAPL C60",
  securityType: "OPTION",
  underlyingSecurityId: "sec-stock",
  optionRight: "CALL",
  strikePrice: 60,
};
const STOCK: SecurityRow = {
  id: "sec-stock",
  symbol: "AAPL",
  securityType: "STOCK",
};

const row = (
  id: string,
  action: InvestmentAction,
  quantity: number,
  transactionDate: string,
) => ({
  id,
  action,
  quantity,
  transactionDate,
  createdAt: new Date(`${transactionDate}T12:00:00Z`),
});

/** A manager answering the resolver's reads: two securities, the accounts, the ledger. */
function managerWith(options: {
  option?: SecurityRow | null;
  underlying?: SecurityRow | null;
  accounts?: Record<
    string,
    { accountType: string; accountSubType: string | null } | null
  >;
  rows?: ReturnType<typeof row>[];
}) {
  const securities = new Map<string, SecurityRow | null>();
  const option = options.option === undefined ? CALL : options.option;
  if (option) securities.set(option.id, option);
  const underlying =
    options.underlying === undefined ? STOCK : options.underlying;
  if (underlying) securities.set(underlying.id, underlying);
  const securityRepo = {
    findOne: jest.fn(({ where }: { where: { id: string } }) =>
      Promise.resolve(securities.get(where.id) ?? null),
    ),
  };
  const accounts = options.accounts ?? {
    "acc-1": {
      accountType: "INVESTMENT",
      accountSubType: "INVESTMENT_BROKERAGE",
    },
    "acc-2": {
      accountType: "INVESTMENT",
      accountSubType: "INVESTMENT_BROKERAGE",
    },
  };
  const accountRepo = {
    findOne: jest.fn(({ where }: { where: { id: string } }) => {
      const found = accounts[where.id];
      return Promise.resolve(found ? { id: where.id, ...found } : null);
    }),
  };
  const txRepo = {
    find: jest.fn().mockResolvedValue(options.rows ?? []),
    findOne: jest.fn().mockResolvedValue(null),
  };
  const prefRepo = { findOne: jest.fn().mockResolvedValue(null) };
  const manager = {
    getRepository: jest.fn((entity: unknown) => {
      if (entity === Security) return securityRepo;
      if (entity === Account) return accountRepo;
      if (entity === InvestmentTransaction) return txRepo;
      if (entity === UserPreference) return prefRepo;
      throw new Error("unexpected repository");
    }),
  } as unknown as EntityManager;
  return { manager, txRepo, accountRepo };
}

const LONG_100 = [row("r1", InvestmentAction.BUY_TO_OPEN, 100, "2025-01-10")];
const WRITTEN_100 = [
  row("r1", InvestmentAction.SELL_TO_OPEN, 100, "2025-01-10"),
];

const input = {
  action: InvestmentAction.EXERCISE,
  securityId: "sec-opt",
  accountId: "acc-1",
  transactionDate: "2025-03-21",
  quantity: 100,
};

async function refusal(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (err) {
    expect(err).toBeInstanceOf(BadRequestException);
    return (err as BadRequestException).message;
  }
  throw new Error("expected a refusal");
}

describe("resolveExerciseWrite (stock-options spec 6.3, SO-3)", () => {
  it("resolves a long call's exercise to a BUY of the underlying at the strike, settling in the option's account", async () => {
    const { manager } = managerWith({ rows: LONG_100 });
    await expect(resolveExerciseWrite(manager, USER, input)).resolves.toEqual({
      optionSecurityId: "sec-opt",
      symbol: "AAPL C60",
      underlyingSecurityId: "sec-stock",
      right: "CALL",
      strike: 60,
      stockAction: InvestmentAction.BUY,
      quantity: 100,
      settlementAccountId: "acc-1",
    });
  });

  it("settles in the named account, and checks it holds securities", async () => {
    const { manager, accountRepo } = managerWith({ rows: LONG_100 });
    const plan = await resolveExerciseWrite(manager, USER, {
      ...input,
      settlementAccountId: "acc-2",
    });
    expect(plan.settlementAccountId).toBe("acc-2");
    expect(accountRepo.findOne).toHaveBeenCalledTimes(2);
  });

  it("resolves a written put's assignment to a BUY and a written call's to a SELL", async () => {
    const put = { ...CALL, optionRight: "PUT", strikePrice: 50 };
    const { manager } = managerWith({ option: put, rows: WRITTEN_100 });
    const plan = await resolveExerciseWrite(manager, USER, {
      ...input,
      action: InvestmentAction.ASSIGNMENT,
    });
    expect(plan.stockAction).toBe(InvestmentAction.BUY);
    expect(plan.strike).toBe(50);

    const written = managerWith({ rows: WRITTEN_100 });
    await expect(
      resolveExerciseWrite(written.manager, USER, {
        ...input,
        action: InvestmentAction.ASSIGNMENT,
      }),
    ).resolves.toMatchObject({ stockAction: InvestmentAction.SELL });
  });

  it("accepts the strike or no price, and refuses any other", async () => {
    const { manager } = managerWith({ rows: LONG_100 });
    await expect(
      resolveExerciseWrite(manager, USER, { ...input, price: 60 }),
    ).resolves.toMatchObject({ strike: 60 });
    await expect(
      resolveExerciseWrite(manager, USER, { ...input, price: 0 }),
    ).resolves.toMatchObject({ strike: 60 });
    expect(
      await refusal(
        resolveExerciseWrite(manager, USER, { ...input, price: 61 }),
      ),
    ).toContain("trades at the strike, 60");
  });

  it("refuses a security that is not an option", async () => {
    const { manager } = managerWith({ option: { ...STOCK, id: "sec-opt" } });
    expect(await refusal(resolveExerciseWrite(manager, USER, input))).toContain(
      "security of type Option",
    );
    const missing = managerWith({ option: null });
    expect(
      await refusal(resolveExerciseWrite(missing.manager, USER, input)),
    ).toContain("security of type Option");
  });

  it.each([
    ["no underlying", { underlyingSecurityId: null }],
    ["no call or put", { optionRight: null }],
    ["no strike", { strikePrice: null }],
    ["a zero strike", { strikePrice: 0 }],
  ])("refuses an option with %s", async (_label, terms) => {
    const { manager } = managerWith({ option: { ...CALL, ...terms } });
    expect(await refusal(resolveExerciseWrite(manager, USER, input))).toContain(
      "Set the underlying security, call or put, and strike of AAPL C60",
    );
  });

  it("refuses an option whose underlying is itself an option", async () => {
    const { manager } = managerWith({
      underlying: { ...STOCK, securityType: "OPTION" },
    });
    expect(await refusal(resolveExerciseWrite(manager, USER, input))).toContain(
      "is itself an option",
    );
  });

  it.each([
    [
      "a cash sleeve",
      { accountType: "INVESTMENT", accountSubType: "INVESTMENT_CASH" },
    ],
    ["a chequing account", { accountType: "CHEQUING", accountSubType: null }],
    ["somebody else's account", null],
  ])("refuses to settle in %s", async (_label, account) => {
    const { manager } = managerWith({
      rows: LONG_100,
      accounts: {
        "acc-1": {
          accountType: "INVESTMENT",
          accountSubType: "INVESTMENT_BROKERAGE",
        },
        "acc-2": account,
      },
    });
    expect(
      await refusal(
        resolveExerciseWrite(manager, USER, {
          ...input,
          settlementAccountId: "acc-2",
        }),
      ),
    ).toContain("holds securities");
  });

  it.each([undefined, 0, -5])("refuses a quantity of %s", async (quantity) => {
    const { manager } = managerWith({ rows: LONG_100 });
    expect(
      await refusal(
        resolveExerciseWrite(manager, USER, { ...input, quantity }),
      ),
    ).toContain("Enter the units");
  });

  it("refuses an exercise with no long position, and an assignment with no written one", async () => {
    const written = managerWith({ rows: WRITTEN_100 });
    expect(
      await refusal(resolveExerciseWrite(written.manager, USER, input)),
    ).toContain("nothing to exercise");
    const long = managerWith({ rows: LONG_100 });
    expect(
      await refusal(
        resolveExerciseWrite(long.manager, USER, {
          ...input,
          action: InvestmentAction.ASSIGNMENT,
        }),
      ),
    ).toContain("nothing to assign");
  });

  it("refuses more units than the position holds as of the date, in replay order", async () => {
    const { manager } = managerWith({
      rows: [
        ...LONG_100,
        // After the exercise's date: not part of the position it closes.
        row("r2", InvestmentAction.BUY_TO_OPEN, 100, "2025-04-01"),
      ],
    });
    expect(
      await refusal(
        resolveExerciseWrite(manager, USER, { ...input, quantity: 150 }),
      ),
    ).toContain("at most the 100 units of AAPL C60");
    const written = managerWith({ rows: WRITTEN_100 });
    expect(
      await refusal(
        resolveExerciseWrite(written.manager, USER, {
          ...input,
          action: InvestmentAction.ASSIGNMENT,
          quantity: 101,
        }),
      ),
    ).toContain("An assignment closes at most the 100 units");
  });

  it("leaves the edited row out of the position it closes", async () => {
    const { manager } = managerWith({
      rows: [
        ...LONG_100,
        row("ex", InvestmentAction.EXERCISE, 100, "2025-03-21"),
      ],
    });
    await expect(
      resolveExerciseWrite(manager, USER, { ...input, rowId: "ex" }),
    ).resolves.toMatchObject({ quantity: 100 });
  });
});

describe("assertExerciseRequestExtras", () => {
  it("refuses accrued interest, an income category or a bond series", () => {
    expect(() => assertExerciseRequestExtras({})).not.toThrow();
    expect(() =>
      assertExerciseRequestExtras({ accruedInterest: 0 }),
    ).not.toThrow();
    for (const extras of [
      { accruedInterest: 5 },
      { incomeCategoryId: "cat-1" },
      { bondInstrumentId: "bond-1" },
    ]) {
      expect(() => assertExerciseRequestExtras(extras)).toThrow(
        BadRequestException,
      );
    }
  });
});

describe("assertSameExercise", () => {
  const plan: ExerciseWrite = {
    optionSecurityId: "sec-opt",
    symbol: "AAPL C60",
    underlyingSecurityId: "sec-stock",
    right: "CALL",
    strike: 60,
    stockAction: InvestmentAction.BUY,
    quantity: 100,
    settlementAccountId: "acc-1",
  };

  it("passes the plan the transaction read again, and refuses a moved one", () => {
    expect(() => assertSameExercise(plan, { ...plan })).not.toThrow();
    expect(() => assertSameExercise(plan, { ...plan, strike: 65 })).toThrow(
      ConflictException,
    );
    expect(() =>
      assertSameExercise(plan, { ...plan, underlyingSecurityId: "other" }),
    ).toThrow(ConflictException);
  });
});

describe("assertExercisePairEdit", () => {
  const optionLeg = {
    action: InvestmentAction.EXERCISE,
    securityId: "sec-opt",
    price: 60,
    accountId: "acc-1",
  };
  const stockLeg = {
    action: InvestmentAction.BUY,
    securityId: "sec-stock",
    price: 60,
    accountId: "acc-2",
  };

  it("accepts the fields a form resends unchanged", () => {
    expect(() =>
      assertExercisePairEdit(
        optionLeg,
        { action: InvestmentAction.EXERCISE, securityId: "sec-opt", price: 60 },
        null,
      ),
    ).not.toThrow();
    expect(() =>
      assertExercisePairEdit(optionLeg, { price: 0 }, null),
    ).not.toThrow();
    expect(() =>
      assertExercisePairEdit(
        stockLeg,
        {
          action: InvestmentAction.BUY,
          price: 60,
          settlementAccountId: "acc-2",
        },
        { id: "stock" },
      ),
    ).not.toThrow();
  });

  it.each([
    ["the action", { action: InvestmentAction.SELL }],
    ["the security", { securityId: "sec-other" }],
    ["the price", { price: 61 }],
    ["a transfer's destination", { destinationAccountId: "acc-3" }],
  ])("refuses a change of %s", (_label, request) => {
    expect(() => assertExercisePairEdit(optionLeg, request, null)).toThrow(
      BadRequestException,
    );
  });

  it("refuses a zero price or a settlement account on the stock leg", () => {
    expect(() =>
      assertExercisePairEdit(stockLeg, { price: 0 }, { id: "stock" }),
    ).toThrow(BadRequestException);
    expect(() =>
      assertExercisePairEdit(
        stockLeg,
        { settlementAccountId: "acc-1" },
        { id: "stock" },
      ),
    ).toThrow(BadRequestException);
  });
});
