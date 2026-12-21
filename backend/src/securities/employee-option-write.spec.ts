import { BadRequestException } from "@nestjs/common";
import { EntityManager } from "typeorm";
import {
  Account,
  AccountSubType,
  AccountType,
} from "../accounts/entities/account.entity";
import { UserPreference } from "../users/entities/user-preference.entity";
import {
  InvestmentAction,
  InvestmentTransaction,
} from "./entities/investment-transaction.entity";
import { Security } from "./entities/security.entity";
import {
  EmployeeExerciseRequest,
  assertEmployeeOptionAccount,
  assertOptionEventSecurity,
  assertRetypeKeepsOptionEvents,
  defaultSharesSold,
  employeeExerciseAdjustment,
  employeeExerciseEditLocked,
  findEmployeeExerciseGroup,
  isOptionEventAction,
  resolveEmployeeExercise,
  typeImportedOptionEventSecurity,
} from "./employee-option-write";

/**
 * docs/specs/stock-options.md sections 6.2, 6.3 and 8. The figures follow
 * section 10: 1,000 options at a strike of 4, market 12.
 */

type Row = Record<string, unknown>;

interface Fixture {
  securities?: Row[];
  accounts?: Row[];
  rows?: Row[];
}

function matchesValue(value: unknown, condition: unknown): boolean {
  if (condition && typeof condition === "object" && "_type" in condition) {
    const operator = condition as { _type: string; _value: unknown };
    // typeorm Not(...)
    if (operator._type === "not") return !matchesValue(value, operator._value);
    // typeorm In(...)
    return ((operator._value as unknown[]) ?? []).includes(value);
  }
  return value === condition;
}

function matches(row: Row, where: Row): boolean {
  return Object.entries(where).every(([k, v]) => matchesValue(row[k], v));
}

function makeManager(fx: Fixture) {
  const tables = new Map<unknown, Row[]>([
    [Security, fx.securities ?? []],
    [Account, fx.accounts ?? []],
    [InvestmentTransaction, fx.rows ?? []],
    [UserPreference, []],
  ]);
  const update = jest.fn().mockResolvedValue(undefined);
  const manager = {
    getRepository: (entity: unknown) => {
      const table = tables.get(entity) ?? [];
      return {
        findOne: jest.fn(
          async ({ where }: { where: Row }) =>
            table.find((r) => matches(r, where)) ?? null,
        ),
        find: jest.fn(async ({ where }: { where: Row }) =>
          table.filter((r) => matches(r, where)),
        ),
      };
    },
    update,
  };
  return { manager: manager as unknown as EntityManager, update };
}

const USER = "u1";
const grant: Row = {
  id: "grant",
  userId: USER,
  symbol: "ACME ESO",
  securityType: "EMPLOYEE_OPTION",
  strikePrice: "4",
  expirationDate: "2034-04-19",
  underlyingSecurityId: "stock",
  optionTaxKind: "NSO",
};
const stock: Row = { id: "stock", userId: USER, securityType: "STOCK" };
const brokerage: Row = {
  id: "acc",
  userId: USER,
  accountType: AccountType.INVESTMENT,
  accountSubType: AccountSubType.INVESTMENT_BROKERAGE,
};
const vested: Row[] = [
  {
    id: "g",
    userId: USER,
    securityId: "grant",
    accountId: "acc",
    action: InvestmentAction.OPTION_GRANT,
    transactionDate: "2024-04-19",
    quantity: 1000,
    status: "UNRECONCILED",
  },
  {
    id: "v",
    userId: USER,
    securityId: "grant",
    accountId: "acc",
    action: InvestmentAction.OPTION_VEST,
    transactionDate: "2025-04-19",
    quantity: 1000,
    status: "UNRECONCILED",
  },
];

function fixture(over: Partial<Fixture> = {}): Fixture {
  return {
    securities: [grant, stock],
    accounts: [brokerage],
    rows: vested,
    ...over,
  };
}

function request(
  over: Partial<EmployeeExerciseRequest> = {},
): EmployeeExerciseRequest {
  return {
    securityId: "grant",
    accountId: "acc",
    transactionDate: "2026-01-15",
    quantity: 1000,
    form: "HOLD",
    marketPrice: 12,
    ...over,
  };
}

async function refusal(fx: Fixture, req: EmployeeExerciseRequest) {
  const { manager } = makeManager(fx);
  const err = await resolveEmployeeExercise(manager, USER, req).catch(
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(BadRequestException);
  return (err as BadRequestException).message;
}

describe("employee option write rules", () => {
  describe("pure helpers", () => {
    it("names the four option events and nothing else", () => {
      expect(isOptionEventAction(InvestmentAction.OPTION_GRANT)).toBe(true);
      expect(isOptionEventAction(InvestmentAction.OPTION_VEST)).toBe(true);
      expect(isOptionEventAction(InvestmentAction.OPTION_EXERCISE)).toBe(true);
      expect(isOptionEventAction(InvestmentAction.OPTION_EXPIRE)).toBe(true);
      expect(isOptionEventAction(InvestmentAction.EXERCISE)).toBe(false);
      expect(isOptionEventAction(null)).toBe(false);
      expect(isOptionEventAction(undefined)).toBe(false);
    });

    it("adds the spread to an NSO's basis and nothing to an ISO's", () => {
      expect(employeeExerciseAdjustment("NSO", 1000, 12, 4)).toBe(8000);
      expect(employeeExerciseAdjustment("ISO", 1000, 12, 4)).toBe(0);
    });

    it("sells enough shares to cover the cost, and not one more on an exact multiple", () => {
      expect(
        defaultSharesSold({
          strike: 4,
          quantity: 1000,
          commission: 0,
          withholding: 0,
          salePrice: 12,
        }),
      ).toBe(334);
      expect(
        defaultSharesSold({
          strike: 4,
          quantity: 1000,
          commission: 0,
          withholding: 2000,
          salePrice: 12,
        }),
      ).toBe(500);
    });

    it("refuses an edit of a group row with a message naming the way out", () => {
      expect(employeeExerciseEditLocked()).toBeInstanceOf(BadRequestException);
      expect(employeeExerciseEditLocked().message).toMatch(/Delete this/);
    });
  });

  describe("assertOptionEventSecurity", () => {
    it("lets any other action with no security through", async () => {
      const { manager } = makeManager({});
      await expect(
        assertOptionEventSecurity(manager, USER, InvestmentAction.BUY, null),
      ).resolves.toBeUndefined();
    });

    it("lets an option event on an employee option through", async () => {
      const { manager } = makeManager(fixture());
      await expect(
        assertOptionEventSecurity(
          manager,
          USER,
          InvestmentAction.OPTION_VEST,
          "grant",
        ),
      ).resolves.toBeUndefined();
    });

    it("refuses an exercise dated after the grant's expiry, as Employee options does", async () => {
      const { manager } = makeManager(fixture());
      await expect(
        assertOptionEventSecurity(
          manager,
          USER,
          InvestmentAction.OPTION_EXERCISE,
          "grant",
          "2034-04-20",
        ),
      ).rejects.toThrow(
        "ACME ESO expired on 2034-04-19, so it cannot be exercised on 2034-04-20.",
      );
      // On the expiry day, with no date to hold it to, and a vest after it
      // (the summary reads that as expired) go through.
      for (const [action, date] of [
        [InvestmentAction.OPTION_EXERCISE, "2034-04-19"],
        [InvestmentAction.OPTION_EXERCISE, null],
        [InvestmentAction.OPTION_VEST, "2034-04-20"],
      ] as const) {
        await expect(
          assertOptionEventSecurity(manager, USER, action, "grant", date),
        ).resolves.toBeUndefined();
      }
    });

    it.each([
      ["a stock", "stock"],
      ["no security", null],
      ["another owner's grant", "missing"],
    ])("refuses an option event on %s", async (_label, securityId) => {
      const { manager } = makeManager(fixture());
      await expect(
        assertOptionEventSecurity(
          manager,
          USER,
          InvestmentAction.OPTION_GRANT,
          securityId,
        ),
      ).rejects.toThrow(/Employee Stock Option/);
    });
  });

  describe("an employee option takes only its four events (SO-4)", () => {
    it("refuses a BUY on a grant, and lets one on a stock through", async () => {
      const { manager } = makeManager(fixture());
      await expect(
        assertOptionEventSecurity(manager, USER, InvestmentAction.BUY, "grant"),
      ).rejects.toThrow(/records only grants, vests, exercises and expiries/);
      await expect(
        assertOptionEventSecurity(manager, USER, InvestmentAction.BUY, "stock"),
      ).resolves.toBeUndefined();
    });

    const queryManager = (rows: unknown[]) =>
      ({
        query: jest.fn().mockResolvedValue(rows),
      }) as unknown as EntityManager & {
        query: jest.Mock;
      };
    const acme = { id: "s1", symbol: "ACME" };

    it("refuses making a security with trades an employee option", async () => {
      const m = queryManager([{ n: 1 }]);
      await expect(
        assertRetypeKeepsOptionEvents(
          m,
          USER,
          acme,
          "STOCK",
          "EMPLOYEE_OPTION",
        ),
      ).rejects.toThrow(/records only grants/);
      expect(m.query.mock.calls[0][1]).toEqual([
        "s1",
        USER,
        expect.arrayContaining([InvestmentAction.OPTION_GRANT]),
        false,
      ]);
    });

    it("refuses making a grant with events another type", async () => {
      const m = queryManager([{ n: 1 }]);
      await expect(
        assertRetypeKeepsOptionEvents(
          m,
          USER,
          acme,
          "EMPLOYEE_OPTION",
          "STOCK",
        ),
      ).rejects.toThrow(/Employee Stock Option/);
      expect(m.query.mock.calls[0][1][3]).toBe(true);
    });

    it("allows the change when no row is stranded, and reads nothing when the type stays", async () => {
      await expect(
        assertRetypeKeepsOptionEvents(
          queryManager([]),
          USER,
          acme,
          null,
          "EMPLOYEE_OPTION",
        ),
      ).resolves.toBeUndefined();
      const m = queryManager([{ n: 1 }]);
      await assertRetypeKeepsOptionEvents(m, USER, acme, "STOCK", "ETF");
      expect(m.query).not.toHaveBeenCalled();
    });
  });

  describe("an exercise's further refusals", () => {
    it("refuses a back-dated exercise that spends options a later one already spent", async () => {
      const { manager } = makeManager(
        fixture({
          rows: [
            ...vested,
            {
              id: "x",
              userId: USER,
              securityId: "grant",
              accountId: "acc",
              action: InvestmentAction.OPTION_EXERCISE,
              transactionDate: "2026-01-01",
              quantity: 1000,
              status: "UNRECONCILED",
            },
          ],
        }),
      );
      await expect(
        resolveEmployeeExercise(
          manager,
          USER,
          request({ transactionDate: "2025-06-01" }),
        ),
      ).rejects.toThrow(/By 2026-01-01, .* would be exercised/);
    });

    it("refuses a grant in another currency than its company stock", async () => {
      const { manager } = makeManager(
        fixture({
          securities: [
            { ...grant, currencyCode: "CAD" },
            { ...stock, symbol: "ACME", currencyCode: "USD" },
          ],
        }),
      );
      await expect(
        resolveEmployeeExercise(manager, USER, request()),
      ).rejects.toThrow(/is in CAD but its company stock ACME is in USD/);
    });
  });

  describe("assertEmployeeOptionAccount", () => {
    it.each([
      ["missing", []],
      [
        "a cash account",
        [{ ...brokerage, accountSubType: AccountSubType.INVESTMENT_CASH }],
      ],
      ["a chequing account", [{ ...brokerage, accountType: "CHEQUING" }]],
    ])("refuses an account that is %s", async (_label, accounts) => {
      const { manager } = makeManager({ accounts: accounts as Row[] });
      await expect(
        assertEmployeeOptionAccount(manager, USER, "acc"),
      ).rejects.toThrow(/brokerage or investment account/);
    });

    it("accepts a standalone investment account with no sub-type", async () => {
      const { manager } = makeManager({
        accounts: [{ ...brokerage, accountSubType: null }],
      });
      await expect(
        assertEmployeeOptionAccount(manager, USER, "acc"),
      ).resolves.toBeUndefined();
    });
  });

  describe("resolveEmployeeExercise", () => {
    it("plans a hold of an NSO with the spread as its basis adjustment", async () => {
      const { manager } = makeManager(fixture());
      const plan = await resolveEmployeeExercise(
        manager,
        USER,
        request({ commission: 10 }),
      );
      expect(plan).toEqual({
        grantSecurityId: "grant",
        symbol: "ACME ESO",
        underlyingSecurityId: "stock",
        strike: 4,
        taxKind: "NSO",
        quantity: 1000,
        settlementAccountId: "acc",
        commission: 10,
        basisAdjustment: 8000,
        sale: null,
        withholding: null,
      });
    });

    it("plans an ISO with no adjustment", async () => {
      const { manager } = makeManager(
        fixture({ securities: [{ ...grant, optionTaxKind: "ISO" }, stock] }),
      );
      const plan = await resolveEmployeeExercise(manager, USER, request());
      expect(plan.taxKind).toBe("ISO");
      expect(plan.basisAdjustment).toBe(0);
    });

    it("plans a same-day sale of every share at the sale price", async () => {
      const { manager } = makeManager(fixture());
      const plan = await resolveEmployeeExercise(
        manager,
        USER,
        request({ form: "SAME_DAY_SALE", salePrice: 12.5 }),
      );
      expect(plan.sale).toEqual({ quantity: 1000, price: 12.5 });
    });

    it("plans a sell to cover with the default shares and the withholding", async () => {
      const { manager } = makeManager(fixture());
      const plan = await resolveEmployeeExercise(
        manager,
        USER,
        request({
          form: "SELL_TO_COVER",
          withholdingAmount: 2000,
          withholdingCategoryId: "cat",
          settlementAccountId: "acc",
        }),
      );
      expect(plan.sale).toEqual({ quantity: 500, price: 12 });
      expect(plan.withholding).toEqual({ amount: 2000, categoryId: "cat" });
    });

    it("keeps the shares a sell to cover names", async () => {
      const { manager } = makeManager(fixture());
      const plan = await resolveEmployeeExercise(
        manager,
        USER,
        request({ form: "SELL_TO_COVER", sharesSold: 400 }),
      );
      expect(plan.sale).toEqual({ quantity: 400, price: 12 });
    });

    it("refuses a security that is not a grant", async () => {
      expect(
        await refusal(fixture(), request({ securityId: "stock" })),
      ).toMatch(/Record the grant/);
    });

    it.each([
      ["no linked stock", { ...grant, underlyingSecurityId: null }],
      ["no strike", { ...grant, strikePrice: null }],
      ["a zero strike", { ...grant, strikePrice: "0" }],
    ])("refuses a grant with %s", async (_label, g) => {
      expect(
        await refusal(fixture({ securities: [g, stock] }), request()),
      ).toMatch(/Link the company stock and set the strike of ACME ESO/);
    });

    it("refuses a grant whose linked security is itself an option", async () => {
      expect(
        await refusal(
          fixture({
            securities: [grant, { ...stock, securityType: "OPTION" }],
          }),
          request(),
        ),
      ).toMatch(/Link the company stock/);
    });

    it("refuses an exercise after the grant expires", async () => {
      expect(
        await refusal(fixture(), request({ transactionDate: "2034-04-20" })),
      ).toMatch(/expired on 2034-04-19/);
    });

    it("refuses a settlement account that cannot hold the shares", async () => {
      expect(
        await refusal(fixture(), request({ settlementAccountId: "other" })),
      ).toMatch(/brokerage or investment account/);
    });

    it("refuses more options than are vested and outstanding", async () => {
      expect(
        await refusal(
          fixture({ rows: [vested[0], { ...vested[1], quantity: 250 }] }),
          request({ quantity: 300 }),
        ),
      ).toMatch(/Only 250 vested options of ACME ESO/);
    });

    it("exercises vested options on a grant an import left over-exercised earlier, as it makes that no worse", async () => {
      // A file's exercise of 500 before any vest (spec 8, INV-OPTION-005).
      const early = { ...vested[1], id: "x", transactionDate: "2024-06-01" };
      const rows = [
        ...vested,
        { ...early, action: InvestmentAction.OPTION_EXERCISE, quantity: 500 },
      ];
      const { manager } = makeManager(fixture({ rows }));
      const plan = await resolveEmployeeExercise(
        manager,
        USER,
        request({ quantity: 400 }),
      );
      expect(plan.quantity).toBe(400);
    });

    it.each([
      [
        "shares sold outside a sell to cover",
        { form: "SAME_DAY_SALE", sharesSold: 10 },
        /names the shares it sells/,
      ],
      [
        "a withholding outside a sell to cover",
        { form: "HOLD", withholdingAmount: 5 },
        /records a withholding/,
      ],
      [
        "a sale price on a hold",
        { form: "HOLD", salePrice: 12 },
        /takes no sale price/,
      ],
      [
        "a withholding with no category",
        { form: "SELL_TO_COVER", withholdingAmount: 5 },
        /Choose the Expense category/,
      ],
      [
        "a category with no withholding",
        { form: "SELL_TO_COVER", withholdingCategoryId: "cat" },
        /needs a withholding amount/,
      ],
      [
        "more shares sold than bought",
        { form: "SELL_TO_COVER", sharesSold: 1001 },
        /sells at most the 1,000 shares/,
      ],
      [
        "no shares sold",
        { form: "SELL_TO_COVER", sharesSold: 0 },
        /at least one share/,
      ],
      [
        "shares sold below one",
        { form: "SELL_TO_COVER", sharesSold: 0.5 },
        /at least one share/,
      ],
    ] as const)("refuses %s", async (_label, over, message) => {
      expect(
        await refusal(
          fixture(),
          request(over as Partial<EmployeeExerciseRequest>),
        ),
      ).toMatch(message);
    });
  });

  describe("findEmployeeExerciseGroup", () => {
    const exercise: Row = {
      id: "exo",
      userId: USER,
      action: InvestmentAction.OPTION_EXERCISE,
      linkedTransactionId: "buy",
    };
    const buy: Row = {
      id: "buy",
      userId: USER,
      action: InvestmentAction.BUY,
      linkedTransactionId: "exo",
    };
    const sell: Row = {
      id: "sell",
      userId: USER,
      action: InvestmentAction.SELL,
      linkedTransactionId: "exo",
    };

    it("returns the exercise and its legs from the exercise row", async () => {
      const { manager } = makeManager({ rows: [exercise, buy, sell] });
      const group = await findEmployeeExerciseGroup(manager, USER, {
        id: "exo",
        action: InvestmentAction.OPTION_EXERCISE,
      });
      expect(group?.map((r) => r.id)).toEqual(["exo", "buy", "sell"]);
    });

    it("returns the whole group from a leg", async () => {
      const { manager } = makeManager({ rows: [exercise, buy, sell] });
      const group = await findEmployeeExerciseGroup(manager, USER, {
        id: "sell",
        action: InvestmentAction.SELL,
        linkedTransactionId: "exo",
      });
      expect(group?.map((r) => r.id)).toEqual(["exo", "buy", "sell"]);
    });

    it("is no group for a record-only exercise", async () => {
      const { manager } = makeManager({
        rows: [{ ...exercise, linkedTransactionId: null }],
      });
      expect(
        await findEmployeeExerciseGroup(manager, USER, {
          id: "exo",
          action: InvestmentAction.OPTION_EXERCISE,
        }),
      ).toBeNull();
    });

    it("is no group for a BUY linked to a traded option's exercise", async () => {
      const { manager } = makeManager({
        rows: [
          { id: "ex", userId: USER, action: InvestmentAction.EXERCISE },
          buy,
        ],
      });
      expect(
        await findEmployeeExerciseGroup(manager, USER, {
          id: "buy",
          action: InvestmentAction.BUY,
          linkedTransactionId: "ex",
        }),
      ).toBeNull();
    });

    it("is no group for an unlinked row or a missing exercise", async () => {
      const { manager } = makeManager({ rows: [] });
      expect(
        await findEmployeeExerciseGroup(manager, USER, {
          id: "buy",
          action: InvestmentAction.BUY,
        }),
      ).toBeNull();
      expect(
        await findEmployeeExerciseGroup(manager, USER, {
          id: "exo",
          action: InvestmentAction.OPTION_EXERCISE,
        }),
      ).toBeNull();
    });
  });

  describe("typeImportedOptionEventSecurity", () => {
    it("types an untyped security as an employee option", async () => {
      const { manager, update } = makeManager({
        securities: [
          { id: "s", userId: USER, symbol: "X", securityType: null },
        ],
      });
      await typeImportedOptionEventSecurity(manager, USER, "s");
      expect(update).toHaveBeenCalledWith(
        Security,
        { id: "s", userId: USER },
        { securityType: "EMPLOYEE_OPTION" },
      );
    });

    it("retypes an OPTION and leaves an employee option alone", async () => {
      const { manager, update } = makeManager({
        securities: [
          { id: "o", userId: USER, symbol: "O", securityType: "OPTION" },
          grant,
        ],
      });
      await typeImportedOptionEventSecurity(manager, USER, "o");
      await typeImportedOptionEventSecurity(manager, USER, "grant");
      expect(update).toHaveBeenCalledTimes(1);
    });

    it.each([
      ["a trade", InvestmentAction.BUY, "UNRECONCILED"],
      ["a VOID trade", InvestmentAction.SELL, "VOID"],
      ["an option exercise", InvestmentAction.EXERCISE, "UNRECONCILED"],
      ["an option expiry", InvestmentAction.EXPIRATION, "UNRECONCILED"],
    ])(
      "refuses to type a security that already has %s, writing nothing",
      async (_label, action, status) => {
        const { manager, update } = makeManager({
          securities: [
            { id: "s", userId: USER, symbol: "X", securityType: null },
          ],
          rows: [
            {
              id: "r1",
              userId: USER,
              securityId: "s",
              action: InvestmentAction.OPTION_GRANT,
              status: "UNRECONCILED",
            },
            { id: "r2", userId: USER, securityId: "s", action, status },
          ],
        });
        await expect(
          typeImportedOptionEventSecurity(manager, USER, "s"),
        ).rejects.toThrow(
          "An employee option event needs a security of type Employee Stock Option, and X already has trades or other rows that are not grants, vests, exercises or expiries; the row was not imported.",
        );
        expect(update).not.toHaveBeenCalled();
      },
    );

    it("types a security whose only rows are option events", async () => {
      const { manager, update } = makeManager({
        securities: [
          { id: "s", userId: USER, symbol: "X", securityType: "OPTION" },
        ],
        rows: [
          {
            id: "r1",
            userId: USER,
            securityId: "s",
            action: InvestmentAction.OPTION_GRANT,
          },
          {
            id: "r2",
            userId: USER,
            securityId: "s",
            action: InvestmentAction.OPTION_VEST,
          },
        ],
      });
      await typeImportedOptionEventSecurity(manager, USER, "s");
      expect(update).toHaveBeenCalledWith(
        Security,
        { id: "s", userId: USER },
        { securityType: "EMPLOYEE_OPTION" },
      );
    });

    it("refuses a row with no security, and a security of another type", async () => {
      const { manager, update } = makeManager({ securities: [stock] });
      await expect(
        typeImportedOptionEventSecurity(manager, USER, null),
      ).rejects.toThrow(/names no security/);
      await expect(
        typeImportedOptionEventSecurity(manager, USER, "stock"),
      ).rejects.toThrow(/of another type/);
      expect(update).not.toHaveBeenCalled();
    });
  });
});
