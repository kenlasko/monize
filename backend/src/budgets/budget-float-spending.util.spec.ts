import {
  FLOAT_SPENDING_KEY,
  floatBreakdownRows,
  lineSpendingKey,
  readExpenseCategoryIds,
  readFloatCategoryNames,
  UNCATEGORIZED_FLOAT_KEY,
} from "./budget-float-spending.util";
import {
  queryCategorySpending,
  resolveCategoryMissingPairs,
  resolveCategoryName,
  resolveCategoryProvisionalCount,
  resolveCategorySpent,
  resolveCategorySpentOrNull,
} from "./budget-spending.util";
import { BudgetCategory } from "./entities/budget-category.entity";

function makeLine(overrides: Partial<BudgetCategory> = {}): BudgetCategory {
  return {
    id: "bc-1",
    budgetId: "b-1",
    categoryId: "G",
    isTransfer: false,
    transferAccountId: null,
    isIncome: false,
    isFloat: false,
    includeSubcategories: false,
    amount: 100,
    ...overrides,
  } as unknown as BudgetCategory;
}

const floatLine = (): BudgetCategory =>
  makeLine({ id: "bc-float", categoryId: null, isFloat: true, amount: 1000 });

describe("lineSpendingKey", () => {
  it("keys the float under its own key, never a category's", () => {
    expect(lineSpendingKey(floatLine())).toBe(FLOAT_SPENDING_KEY);
  });

  it("keys a category line under its category and a transfer line under none", () => {
    expect(lineSpendingKey(makeLine())).toBe("G");
    expect(
      lineSpendingKey(
        makeLine({ categoryId: null, isTransfer: true } as never),
      ),
    ).toBeNull();
  });
});

describe("floatBreakdownRows", () => {
  it("negates each category's net, names it, drops zeros and sorts largest first", () => {
    const rows = floatBreakdownRows(
      new Map([
        ["R", -50],
        [UNCATEGORIZED_FLOAT_KEY, -40],
        ["C", 0],
        ["K", -400],
      ]),
      new Map([
        ["R", "Restaurants"],
        ["K", "Shopping: Clothing"],
      ]),
    );

    expect(rows).toEqual([
      { categoryId: "K", categoryName: "Shopping: Clothing", spent: 400 },
      { categoryId: "R", categoryName: "Restaurants", spent: 50 },
      { categoryId: null, categoryName: null, spent: 40 },
    ]);
  });

  it("keeps a net refund as a negative part", () => {
    expect(floatBreakdownRows(new Map([["R", 30]]), new Map())).toEqual([
      { categoryId: "R", categoryName: null, spent: -30 },
    ]);
  });

  it("is empty with no breakdown", () => {
    expect(floatBreakdownRows(undefined, new Map())).toEqual([]);
  });

  it("keeps an incomplete category, unknown, after the known ones", () => {
    expect(
      floatBreakdownRows(
        new Map([
          ["K", -20],
          ["R", -50],
        ]),
        new Map(),
        new Map([["K", ["JPY->CAD"]]]),
      ),
    ).toEqual([
      { categoryId: "R", categoryName: null, spent: 50 },
      {
        categoryId: "K",
        categoryName: null,
        spent: null,
        knownSpent: 20,
        missingRatePairs: ["JPY->CAD"],
      },
    ]);
  });
});

describe("readFloatCategoryNames", () => {
  it("reads nothing when the breakdown holds only uncategorized postings", async () => {
    const manager = { query: jest.fn() };

    const names = await readFloatCategoryNames(
      manager,
      "user-1",
      new Map([[UNCATEGORIZED_FLOAT_KEY, -5]]),
    );

    expect(names.size).toBe(0);
    expect(manager.query).not.toHaveBeenCalled();
  });

  it("names a subcategory under its parent, scoped to the user", async () => {
    const manager = {
      query: jest.fn().mockResolvedValue([
        { id: "K", name: "Clothing", parentName: "Shopping" },
        { id: "R", name: "Restaurants", parentName: null },
      ]),
    };

    const names = await readFloatCategoryNames(
      manager,
      "user-1",
      new Map([
        ["K", -1],
        ["R", -2],
        [UNCATEGORIZED_FLOAT_KEY, -3],
      ]),
    );

    expect(names.get("K")).toBe("Shopping: Clothing");
    expect(names.get("R")).toBe("Restaurants");
    expect(manager.query.mock.calls[0][1]).toEqual(["user-1", ["K", "R"]]);
  });
});

describe("readExpenseCategoryIds", () => {
  it("reads nothing for no ids", async () => {
    const manager = { query: jest.fn() };

    expect((await readExpenseCategoryIds(manager, "user-1", [])).size).toBe(0);
    expect(manager.query).not.toHaveBeenCalled();
  });

  it("keeps the person's Expense categories among the ids", async () => {
    const manager = {
      query: jest.fn().mockResolvedValue([{ id: "R" }]),
    };

    const ids = await readExpenseCategoryIds(manager, "user-1", ["R", "S"]);

    expect([...ids]).toEqual(["R"]);
    expect(manager.query.mock.calls[0][0]).toContain(
      "c.category_type = 'expense'",
    );
    // An asset's valuation category is never the float's.
    expect(manager.query.mock.calls[0][0]).toContain(
      "ax.asset_category_id = c.id",
    );
    expect(manager.query.mock.calls[0][1]).toEqual(["user-1", ["R", "S"]]);
  });
});

describe("the float's actual through queryCategorySpending", () => {
  function makeQb(rows: unknown[]) {
    const qb: any = {
      select: jest.fn().mockReturnThis(),
      addSelect: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      groupBy: jest.fn().mockReturnThis(),
      addGroupBy: jest.fn().mockReturnThis(),
      innerJoin: jest.fn().mockReturnThis(),
      leftJoin: jest.fn().mockReturnThis(),
      setParameter: jest.fn().mockReturnThis(),
      getRawMany: jest.fn().mockResolvedValue(rows),
    };
    return qb;
  }

  /** The budget's lines as the database holds them: G and H are lined. */
  function makeManager(postings: unknown[] = []) {
    return {
      query: jest.fn().mockImplementation(async (sql: string) =>
        sql.includes("FROM budgets")
          ? [
              {
                currency_code: "CAD",
                config: {},
                lined_category_ids: ["G", "H"],
                rollup_category_ids: [],
                transfer_category_ids: [],
              },
            ]
          : sql.includes("JOIN categories fc")
            ? postings
            : [],
      ),
    };
  }

  /**
   * Repositories serving `whole` to the first transaction read and `split` to
   * the first split read: with only the float line passed, those are the
   * float's own reads.
   */
  function repos(manager: any, whole: unknown[], split: unknown[] = []) {
    const txQbs: any[] = [];
    const splitQbs: any[] = [];
    const txRepo: any = {
      manager,
      createQueryBuilder: jest.fn().mockImplementation(() => {
        const qb = makeQb(txQbs.length === 0 ? whole : []);
        txQbs.push(qb);
        return qb;
      }),
    };
    const splitRepo: any = {
      createQueryBuilder: jest.fn().mockImplementation(() => {
        const qb = makeQb(splitQbs.length === 0 ? split : []);
        splitQbs.push(qb);
        return qb;
      }),
    };
    return { txRepo, splitRepo, txQbs, splitQbs };
  }

  const row = (
    key: string,
    total: string,
    extra: Record<string, unknown> = {},
  ) => ({
    key,
    currencyCode: "CAD",
    txDate: "2026-01-10",
    total,
    ...extra,
  });

  /** The claimed list a float read was given. */
  const claimedOf = (qb: any): string[] | undefined =>
    qb.andWhere.mock.calls.find(
      ([, params]: [string, any]) => params?.floatClaimed,
    )?.[1].floatClaimed;

  it("counts the unclaimed postings once, nets a refund, and breaks them down", async () => {
    const manager = makeManager([row("K", "-400")]);
    const { txRepo, splitRepo, txQbs } = repos(
      manager,
      [
        row("R", "-700"),
        row("K", "30"),
        row(UNCATEGORIZED_FLOAT_KEY, "-80", { skippedInflows: "2" }),
      ],
      [row("R", "-20")],
    );

    const spending = await queryCategorySpending(
      txRepo,
      splitRepo,
      "user-1",
      [floatLine()],
      "2026-01-01",
      "2026-01-31",
      "b-1",
    );

    // Section 6's January: 700 + 20 + 400 - 30 + 80 = 1,170.
    expect(spending.spendingMap.get(FLOAT_SPENDING_KEY)).toBe(-1170);
    expect(
      resolveCategorySpent(
        floatLine(),
        spending.spendingMap,
        spending.transferSpendingMap,
        spending.transferIncomeMap,
      ),
    ).toBe(1170);
    expect(Object.fromEntries(spending.floatBreakdown!)).toEqual({
      R: -720,
      K: -370,
      [UNCATEGORIZED_FLOAT_KEY]: -80,
    });
    expect(spending.floatSkippedInflows).toBe(2);
    // The claimed list is the WHOLE budget's lines, not the subset passed.
    expect(claimedOf(txQbs[0])).toEqual(["G", "H"]);
  });

  describe("the inflows it leaves out", () => {
    const inflow = (total: string, currencyCode = "CAD") => ({
      ...row(UNCATEGORIZED_FLOAT_KEY, "0", {
        skippedInflows: "1",
        skippedInflowTotal: total,
      }),
      currencyCode,
    });
    /** Both reads' inflows, with 1 USD stored at 1.35 CAD and no JPY rate. */
    const read = (whole: unknown[], split: unknown[]) => {
      const manager = makeManager();
      const answer = manager.query.getMockImplementation()!;
      manager.query.mockImplementation(async (sql: string) =>
        sql.includes("exchange_rates")
          ? [
              {
                from_currency: "USD",
                to_currency: "CAD",
                rate: "1.35",
                rate_date: "2026-01-09",
              },
            ]
          : answer(sql),
      );
      const { txRepo, splitRepo } = repos(
        manager,
        [row(UNCATEGORIZED_FLOAT_KEY, "-80"), ...whole],
        split,
      );
      return queryCategorySpending(
        txRepo,
        splitRepo,
        "user-1",
        [floatLine()],
        "2026-01-01",
        "2026-01-31",
        "b-1",
      );
    };

    it("sums them converted, without moving its own figure", async () => {
      const spending = await read(
        [inflow("25.50"), inflow("100", "USD")],
        [inflow("4.50")],
      );

      const inflows = spending.floatSkippedInflowAggregate!;
      expect(inflows.isComplete).toBe(true);
      // 25.50 + 4.50 + 100 USD at 1.35.
      expect(inflows.knownSubtotalAt(2)).toBe(165);
      expect(spending.spendingMap.get(FLOAT_SPENDING_KEY)).toBe(-80);
    });

    it("leaves the sum unknown, naming the pair, when one has no rate", async () => {
      const spending = await read([inflow("25.50")], [inflow("5000", "JPY")]);

      const inflows = spending.floatSkippedInflowAggregate!;
      expect(inflows.isComplete).toBe(false);
      expect(inflows.missingPairs).toEqual(["JPY->CAD"]);
      expect(inflows.knownSubtotalAt(2)).toBe(25.5);
    });
  });

  it("claims the categories a passed line names even before the database lists them", async () => {
    const manager = makeManager();
    const { txRepo, splitRepo, txQbs } = repos(manager, []);

    await queryCategorySpending(
      txRepo,
      splitRepo,
      "user-1",
      [makeLine({ categoryId: "N" }), floatLine()],
      "2026-01-01",
      "2026-01-31",
      "b-1",
    );

    const floatRead = txQbs.find((qb) => claimedOf(qb));
    expect([...claimedOf(floatRead)!].sort()).toEqual(["G", "H", "N"]);
  });

  it("reads no float when the caller passes no float line", async () => {
    const manager = makeManager();
    const { txRepo, splitRepo, txQbs, splitQbs } = repos(manager, []);

    const spending = await queryCategorySpending(
      txRepo,
      splitRepo,
      "user-1",
      [makeLine()],
      "2026-01-01",
      "2026-01-31",
      "b-1",
    );

    expect([...txQbs, ...splitQbs].some((qb) => claimedOf(qb))).toBe(false);
    expect(spending.spendingMap.has(FLOAT_SPENDING_KEY)).toBe(false);
    expect(spending.floatBreakdown).toBeUndefined();
  });

  it("leaves the float unknown, naming the pair, when a posting has no rate", async () => {
    const manager = makeManager();
    const { txRepo, splitRepo } = repos(manager, [
      row("R", "-50"),
      { ...row("R", "-5000"), currencyCode: "JPY" },
    ]);

    const spending = await queryCategorySpending(
      txRepo,
      splitRepo,
      "user-1",
      [floatLine()],
      "2026-01-01",
      "2026-01-31",
      "b-1",
    );

    expect(resolveCategorySpentOrNull(floatLine(), spending)).toBeNull();
    expect(resolveCategoryMissingPairs(floatLine(), spending)).toEqual([
      "JPY->CAD",
    ]);
    expect(spending.spendingMap.get(FLOAT_SPENDING_KEY)).toBe(-50);
  });

  it("marks the breakdown's category a row with no rate left incomplete, and only that one", async () => {
    const manager = makeManager();
    const { txRepo, splitRepo } = repos(manager, [
      row("R", "-80"),
      { ...row("K", "-5000"), currencyCode: "JPY" },
    ]);

    const spending = await queryCategorySpending(
      txRepo,
      splitRepo,
      "user-1",
      [floatLine()],
      "2026-01-01",
      "2026-01-31",
      "b-1",
    );

    expect(spending.floatBreakdownMissingPairs).toEqual(
      new Map([["K", ["JPY->CAD"]]]),
    );
    expect(
      floatBreakdownRows(
        spending.floatBreakdown,
        new Map([
          ["R", "Restaurants"],
          ["K", "Clothing"],
        ]),
        spending.floatBreakdownMissingPairs,
      ),
    ).toEqual([
      { categoryId: "R", categoryName: "Restaurants", spent: 80 },
      // Its only row had no rate: kept, unknown, the pair named.
      {
        categoryId: "K",
        categoryName: "Clothing",
        spent: null,
        knownSpent: 0,
        missingRatePairs: ["JPY->CAD"],
      },
    ]);
  });
});

describe("the float through the line resolvers", () => {
  it("names the float", () => {
    expect(resolveCategoryName(floatLine())).toBe("Float");
  });

  it("reads the float's provisional count under its key", () => {
    expect(
      resolveCategoryProvisionalCount(floatLine(), {
        transferProvisionalCounts: new Map(),
        transferIncomeProvisionalCounts: new Map(),
        categoryProvisionalCounts: new Map([[FLOAT_SPENDING_KEY, 3]]),
      }),
    ).toBe(3);
  });
});
