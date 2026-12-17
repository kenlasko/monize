import { FxAggregate } from "../common/fx-aggregate";
import { BudgetType } from "./entities/budget.entity";
import {
  budgetExcludedAccountIds,
  CategorySpending,
  excludeBudgetAccounts,
  queryCategorySpending,
  queryCategorySpendingBuckets,
  resolveBudgetLineBudgeted,
  resolveCategoryName,
  resolveCategoryProvisionalCount,
  resolveCategorySpent,
  resolveCategorySpentOrNull,
} from "./budget-spending.util";
import { BudgetCategory } from "./entities/budget-category.entity";

function makeBudgetCategory(
  overrides: Partial<BudgetCategory> = {},
): BudgetCategory {
  return {
    id: "bc-1",
    budgetId: "b-1",
    categoryId: "cat-1",
    isTransfer: false,
    transferAccountId: null,
    isIncome: false,
    amount: 100,
    ...overrides,
  } as unknown as BudgetCategory;
}

describe("budgetExcludedAccountIds", () => {
  it("reads nothing excluded from a missing or empty config", () => {
    expect(budgetExcludedAccountIds(null)).toEqual([]);
    expect(budgetExcludedAccountIds({})).toEqual([]);
  });

  it("reads nothing excluded when the value is not an array", () => {
    expect(budgetExcludedAccountIds({ excludedAccountIds: "x" })).toEqual([]);
  });

  it("keeps only the string entries of the array", () => {
    expect(
      budgetExcludedAccountIds({ excludedAccountIds: ["a", 3, "b"] }),
    ).toEqual(["a", "b"]);
  });
});

describe("excludeBudgetAccounts", () => {
  it("adds no clause when no account is excluded", () => {
    const qb: any = { andWhere: jest.fn().mockReturnThis() };

    expect(excludeBudgetAccounts(qb, [])).toBe(qb);
    expect(qb.andWhere).not.toHaveBeenCalled();
  });

  it("adds the NOT IN clause with the ids as its parameter", () => {
    const qb: any = { andWhere: jest.fn().mockReturnThis() };

    expect(excludeBudgetAccounts(qb, ["a"])).toBe(qb);
    expect(qb.andWhere).toHaveBeenCalledWith(
      "t.account_id NOT IN (:...excludedAccountIds)",
      { excludedAccountIds: ["a"] },
    );
  });
});

describe("resolveCategoryName", () => {
  it("returns the transfer account name for transfer categories", () => {
    const bc = makeBudgetCategory({
      isTransfer: true,
      transferAccountId: "acc-1",
      transferAccount: { name: "Savings" },
    } as any);
    expect(resolveCategoryName(bc)).toBe("Savings");
  });

  it("returns 'Transfer' fallback when transfer account name is missing", () => {
    const bc = makeBudgetCategory({
      isTransfer: true,
      transferAccountId: "acc-1",
      transferAccount: undefined,
    } as any);
    expect(resolveCategoryName(bc)).toBe("Transfer");
  });

  it("falls through to category logic when isTransfer but transferAccountId is missing", () => {
    const bc = makeBudgetCategory({
      isTransfer: true,
      transferAccountId: null,
      category: { name: "Groceries" },
    } as any);
    expect(resolveCategoryName(bc)).toBe("Groceries");
  });

  it("returns 'parent: child' when category has a parent", () => {
    const bc = makeBudgetCategory({
      category: {
        name: "Restaurants",
        parent: { name: "Food" },
      },
    } as any);
    expect(resolveCategoryName(bc)).toBe("Food: Restaurants");
  });

  it("returns the bare category name when no parent is set", () => {
    const bc = makeBudgetCategory({
      category: { name: "Travel" },
    } as any);
    expect(resolveCategoryName(bc)).toBe("Travel");
  });

  it("returns 'Uncategorized' when category is null", () => {
    const bc = makeBudgetCategory({ category: null } as any);
    expect(resolveCategoryName(bc)).toBe("Uncategorized");
  });
});

describe("resolveCategorySpent", () => {
  it("returns the transfer spending for transfer categories", () => {
    const bc = makeBudgetCategory({
      isTransfer: true,
      transferAccountId: "acc-1",
    } as any);
    const transfers = new Map([["acc-1", 250.5]]);
    expect(resolveCategorySpent(bc, new Map(), transfers, new Map())).toBe(
      250.5,
    );
  });

  it("returns 0 when transfer account has no recorded spending", () => {
    const bc = makeBudgetCategory({
      isTransfer: true,
      transferAccountId: "acc-2",
    } as any);
    expect(resolveCategorySpent(bc, new Map(), new Map(), new Map())).toBe(0);
  });

  it("returns 0 for expense category with no entry in the spending map", () => {
    const bc = makeBudgetCategory();
    expect(resolveCategorySpent(bc, new Map(), new Map(), new Map())).toBe(0);
  });

  it("returns the negated amount for expense categories (expenses are negative in DB)", () => {
    const bc = makeBudgetCategory();
    const spending = new Map([["cat-1", -123.45]]);
    expect(resolveCategorySpent(bc, spending, new Map(), new Map())).toBe(
      123.45,
    );
  });

  it("reports zero when purchases and refunds cancel exactly", () => {
    const bc = makeBudgetCategory();
    const spending = new Map([["cat-1", 0]]);
    expect(resolveCategorySpent(bc, spending, new Map(), new Map())).toBe(0);
  });

  it("reports negative spending when refunds exceed purchases", () => {
    const bc = makeBudgetCategory();
    const spending = new Map([["cat-1", 50]]); // Purchase -100 and refund +150.
    expect(resolveCategorySpent(bc, spending, new Map(), new Map())).toBe(-50);
  });

  it("returns the positive amount for income categories", () => {
    const bc = makeBudgetCategory({ isIncome: true } as any);
    const spending = new Map([["cat-1", 1500]]);
    expect(resolveCategorySpent(bc, spending, new Map(), new Map())).toBe(1500);
  });

  it("reports negative income when reversals exceed receipts", () => {
    const bc = makeBudgetCategory({ isIncome: true } as any);
    const spending = new Map([["cat-1", -75]]);
    expect(resolveCategorySpent(bc, spending, new Map(), new Map())).toBe(-75);
  });

  it("returns 0 when categoryId is missing", () => {
    const bc = makeBudgetCategory({ categoryId: null } as any);
    expect(resolveCategorySpent(bc, new Map(), new Map(), new Map())).toBe(0);
  });
});

describe("queryCategorySpending", () => {
  function makeQbReturning(rows: any[]) {
    const qb: any = {
      select: jest.fn().mockReturnThis(),
      addSelect: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      groupBy: jest.fn().mockReturnThis(),
      addGroupBy: jest.fn().mockReturnThis(),
      innerJoin: jest.fn().mockReturnThis(),
      setParameter: jest.fn().mockReturnThis(),
      getRawMany: jest.fn().mockResolvedValue(rows),
    };
    return qb;
  }

  /** A manager whose budget is CAD and whose rate table is empty. */
  function makeManager(rateRows: any[] = [], postingRows: any[] = []) {
    return {
      query: jest
        .fn()
        .mockImplementation(async (sql: string) =>
          sql.includes("FROM budgets")
            ? [{ currency_code: "CAD" }]
            : sql.includes("investment_transaction_charges")
              ? postingRows
              : rateRows,
        ),
    };
  }
  const rateReads = (manager: { query: jest.Mock }) =>
    manager.query.mock.calls.filter(([sql]) =>
      String(sql).includes("exchange_rates"),
    );

  it("returns empty maps when there are no budget categories", async () => {
    const txRepo = { createQueryBuilder: jest.fn(), manager: makeManager() };
    const splitRepo = { createQueryBuilder: jest.fn() };

    const result = await queryCategorySpending(
      txRepo as any,
      splitRepo as any,
      "user-1",
      [],
      "2026-01-01",
      "2026-01-31",
    );

    expect(result.spendingMap.size).toBe(0);
    expect(result.transferSpendingMap.size).toBe(0);
    expect(txRepo.createQueryBuilder).not.toHaveBeenCalled();
    expect(splitRepo.createQueryBuilder).not.toHaveBeenCalled();
  });

  it("passes the budget's excluded accounts into the direct and split queries", async () => {
    const directQb = makeQbReturning([]);
    const splitQb = makeQbReturning([]);
    const manager = {
      query: jest.fn().mockImplementation(async (sql: string) =>
        sql.includes("FROM budgets")
          ? [
              {
                currency_code: "CAD",
                config: { excludedAccountIds: ["acc-x"] },
              },
            ]
          : [],
      ),
    };
    const txRepo: any = {
      manager,
      createQueryBuilder: jest.fn().mockReturnValue(directQb),
    };
    const splitRepo: any = {
      createQueryBuilder: jest.fn().mockReturnValue(splitQb),
    };

    await queryCategorySpending(
      txRepo,
      splitRepo,
      "user-1",
      [makeBudgetCategory({ categoryId: "cat-1" })],
      "2026-01-01",
      "2026-01-31",
    );

    const clause = "t.account_id NOT IN (:...excludedAccountIds)";
    const params = { excludedAccountIds: ["acc-x"] };
    expect(directQb.andWhere).toHaveBeenCalledWith(clause, params);
    expect(splitQb.andWhere).toHaveBeenCalledWith(clause, params);
  });

  it("aggregates transaction and split spending for category budgets", async () => {
    const txRepo: any = {
      manager: makeManager(),
      createQueryBuilder: jest.fn().mockImplementation(() =>
        makeQbReturning([
          {
            key: "cat-1",
            currencyCode: "CAD",
            txDate: "2026-01-10",
            total: "-50",
          },
        ]),
      ),
    };
    const splitRepo: any = {
      createQueryBuilder: jest.fn().mockImplementation(() =>
        makeQbReturning([
          {
            key: "cat-1",
            currencyCode: "CAD",
            txDate: "2026-01-10",
            total: "-25",
          },
        ]),
      ),
    };

    const result = await queryCategorySpending(
      txRepo,
      splitRepo,
      "user-1",
      [makeBudgetCategory({ categoryId: "cat-1" })],
      "2026-01-01",
      "2026-01-31",
    );

    expect(result.spendingMap.get("cat-1")).toBe(-75);
  });

  it("converts a row at its own rate into the budget's currency (INV-FX-002)", async () => {
    // USD 125 settled at 1.25 USD per CAD, on a day the market said 1.30:
    // CAD 100, the figure the reports and the assistant state for it.
    const directQb = makeQbReturning([
      {
        key: "cat-1",
        currencyCode: "USD",
        txDate: "2026-01-10",
        total: "-125",
        fx_original_currency: "CAD",
        fx_exchange_rate: "1.25000000",
      },
    ]);
    const manager = makeManager([
      {
        from_currency: "CAD",
        to_currency: "USD",
        rate: "1.3",
        rate_date: "2026-01-09",
      },
    ]);
    const txRepo: any = {
      manager,
      createQueryBuilder: jest.fn().mockReturnValue(directQb),
    };
    const splitRepo: any = {
      createQueryBuilder: jest
        .fn()
        .mockImplementation(() => makeQbReturning([])),
    };

    const result = await queryCategorySpending(
      txRepo,
      splitRepo,
      "user-1",
      [makeBudgetCategory({ categoryId: "cat-1" })],
      "2026-01-01",
      "2026-01-31",
    );

    expect(result.spendingMap.get("cat-1")).toBe(-100);
    expect(directQb.addGroupBy).toHaveBeenCalledWith("fx_exchange_rate");
    expect(directQb.setParameter).toHaveBeenCalledWith(
      "fxReportingCurrency",
      "CAD",
    );
    // Its own rate reaches CAD, so no rate history is read.
    expect(rateReads(manager)).toHaveLength(0);
  });

  it("adds the investment category postings and leaves linked cash rows out (spec 9.3)", async () => {
    const directQb = makeQbReturning([
      { key: "cat-1", currencyCode: "CAD", txDate: "2026-01-10", total: "-40" },
    ]);
    const splitQb = makeQbReturning([]);
    const manager = makeManager(
      [],
      [
        {
          key: "cat-1",
          currencyCode: "CAD",
          txDate: "2026-01-12",
          total: "-25.25",
          purchases: "25.25",
          trading: "20.3",
          fx_original_currency: null,
          fx_exchange_rate: null,
        },
      ],
    );
    const txRepo: any = {
      manager,
      createQueryBuilder: jest.fn().mockReturnValue(directQb),
    };
    const splitRepo: any = {
      createQueryBuilder: jest.fn().mockReturnValue(splitQb),
    };

    const result = await queryCategorySpending(
      txRepo,
      splitRepo,
      "user-1",
      [makeBudgetCategory({ categoryId: "cat-1" })],
      "2026-01-01",
      "2026-01-31",
    );

    expect(result.spendingMap.get("cat-1")).toBe(-65.25);
    // Of it, the trading charges also inside an investment gain (spec 10).
    expect(result.tradingChargesMap?.get("cat-1")).toBe(20.3);
    expect(directQb.andWhere).toHaveBeenCalledWith(
      expect.stringContaining(
        "NOT EXISTS (SELECT 1 FROM investment_transactions it WHERE it.transaction_id = t.id)",
      ),
    );
    expect(splitQb.andWhere).toHaveBeenCalledWith(
      expect.stringContaining("s.kind IS DISTINCT FROM 'investment'"),
    );
    const [sql, params] = manager.query.mock.calls.find(([text]) =>
      String(text).includes("investment_transaction_charges"),
    )!;
    expect(String(sql)).toContain("p.category_id = ANY($4::uuid[])");
    expect(params).toEqual([
      "user-1",
      "2026-01-01",
      "2026-01-31",
      ["cat-1"],
      "CAD",
    ]);
  });

  it("aggregates transfer spending separately for transfer budgets", async () => {
    const txRepo: any = {
      manager: makeManager(),
      createQueryBuilder: jest
        .fn()
        // first call: category SUM (no category, returns nothing as no categoryId budgets)
        .mockReturnValueOnce(
          makeQbReturning([
            {
              key: "acc-1",
              currencyCode: "CAD",
              txDate: "2026-01-10",
              total: "300",
            },
          ]),
        ),
    };
    const splitRepo: any = {
      createQueryBuilder: jest
        .fn()
        .mockImplementation(() => makeQbReturning([])),
    };

    const result = await queryCategorySpending(
      txRepo,
      splitRepo,
      "user-1",
      [
        makeBudgetCategory({
          categoryId: null,
          isTransfer: true,
          transferAccountId: "acc-1",
        } as any),
      ],
      "2026-01-01",
      "2026-01-31",
    );

    expect(result.transferSpendingMap.get("acc-1")).toBe(300);
  });

  it("includes a transfer that is a child of a split (P5-007)", async () => {
    // A monthly transfer budget to Savings of 100, spent as one mixed line:
    // a -100 parent with a -60 Groceries child and a -40 transfer child.
    //
    // The transfer query keys off `is_transfer` on the PARENT, and a split
    // parent is not a transfer row -- so this progress was invisible and the
    // budget read 0 of 100 spent. Savings, debt-payment and
    // investment-contribution budgets all under-reported whenever the user
    // recorded the transfer alongside a category on one transaction.
    const txRepo: any = {
      manager: makeManager(),
      createQueryBuilder: jest
        .fn()
        // No plain transfer rows in the period.
        .mockImplementation(() => makeQbReturning([])),
    };
    const splitRepo: any = {
      createQueryBuilder: jest.fn().mockImplementation(() =>
        makeQbReturning([
          {
            key: "acc-1",
            currencyCode: "CAD",
            txDate: "2026-01-10",
            total: "40",
          },
        ]),
      ),
    };

    const result = await queryCategorySpending(
      txRepo,
      splitRepo,
      "user-1",
      [
        makeBudgetCategory({
          categoryId: null,
          isTransfer: true,
          transferAccountId: "acc-1",
        } as any),
      ],
      "2026-01-01",
      "2026-01-31",
    );

    expect(result.transferSpendingMap.get("acc-1")).toBe(40);
  });

  it("sums a plain transfer and a split transfer to the same account", async () => {
    // Counted once each, not once in total and not twice: the split query reads
    // the split row's own target, and a counterpart row is not itself a split.
    const txRepo: any = {
      manager: makeManager(),
      createQueryBuilder: jest.fn().mockImplementation(() =>
        makeQbReturning([
          {
            key: "acc-1",
            currencyCode: "CAD",
            txDate: "2026-01-10",
            total: "300",
          },
        ]),
      ),
    };
    const splitRepo: any = {
      createQueryBuilder: jest.fn().mockImplementation(() =>
        makeQbReturning([
          {
            key: "acc-1",
            currencyCode: "CAD",
            txDate: "2026-01-10",
            total: "40",
          },
        ]),
      ),
    };

    const result = await queryCategorySpending(
      txRepo,
      splitRepo,
      "user-1",
      [
        makeBudgetCategory({
          categoryId: null,
          isTransfer: true,
          transferAccountId: "acc-1",
        } as any),
      ],
      "2026-01-01",
      "2026-01-31",
    );

    expect(result.transferSpendingMap.get("acc-1")).toBe(340);
  });

  it("counts each transfer line's provisional legs once, over the rows that converted (design section 6, P5)", async () => {
    // An outgoing line to acc-1 and a transfer income line from acc-1 both
    // read the -300 leg whose counterpart is in acc-1.
    const outgoing = makeQbReturning([
      {
        key: "acc-1",
        currencyCode: "CAD",
        txDate: "2026-01-10",
        total: "300",
        provisionalIds: ["leg-1"],
      },
      // No JPY rate: the group is in no figure, so its estimate counts nowhere.
      {
        key: "acc-1",
        currencyCode: "JPY",
        txDate: "2026-01-12",
        total: "10000",
        provisionalIds: ["leg-2"],
      },
    ]);
    const incoming = makeQbReturning([
      {
        key: "acc-1",
        currencyCode: "CAD",
        txDate: "2026-01-10",
        total: "-220",
        provisionalIds: ["leg-1", "leg-3"],
      },
    ]);
    const txRepo: any = {
      manager: makeManager(),
      createQueryBuilder: jest
        .fn()
        .mockReturnValueOnce(outgoing)
        .mockReturnValueOnce(incoming),
    };
    const splitRepo: any = {
      createQueryBuilder: jest
        .fn()
        .mockImplementation(() => makeQbReturning([])),
    };
    const outgoingLine = makeBudgetCategory({
      id: "bc-out",
      categoryId: null,
      isTransfer: true,
      transferAccountId: "acc-1",
    } as any);
    const incomeLine = makeBudgetCategory({
      id: "bc-in",
      categoryId: null,
      isTransfer: true,
      isIncome: true,
      transferAccountId: "acc-1",
    } as any);

    const result = await queryCategorySpending(
      txRepo,
      splitRepo,
      "user-1",
      [outgoingLine, incomeLine],
      "2026-01-01",
      "2026-01-31",
    );

    expect(result.transferSpendingMap.get("acc-1")).toBe(300);
    expect(result.transferProvisionalCounts.get("acc-1")).toBe(1);
    expect(result.transferIncomeProvisionalCounts.get("acc-1")).toBe(2);
    expect(result.provisionalCount).toBe(2);
    expect(resolveCategoryProvisionalCount(outgoingLine, result)).toBe(1);
    expect(resolveCategoryProvisionalCount(incomeLine, result)).toBe(2);
    expect(resolveCategoryProvisionalCount(makeBudgetCategory(), result)).toBe(
      0,
    );
    for (const qb of [outgoing, incoming]) {
      expect(qb.addSelect).toHaveBeenCalledWith(
        "ARRAY_AGG(DISTINCT t.id::text) FILTER (WHERE t.amount_is_provisional = true)",
        "provisionalIds",
      );
    }
  });

  it("treats null totals as 0", async () => {
    const txRepo: any = {
      manager: makeManager(),
      createQueryBuilder: jest.fn().mockImplementation(() =>
        makeQbReturning([
          {
            key: "cat-1",
            currencyCode: "CAD",
            txDate: "2026-01-10",
            total: null,
          },
        ]),
      ),
    };
    const splitRepo: any = {
      createQueryBuilder: jest.fn().mockImplementation(() =>
        makeQbReturning([
          {
            key: "cat-1",
            currencyCode: "CAD",
            txDate: "2026-01-10",
            total: null,
          },
        ]),
      ),
    };

    const result = await queryCategorySpending(
      txRepo,
      splitRepo,
      "user-1",
      [makeBudgetCategory({ categoryId: "cat-1" })],
      "2026-01-01",
      "2026-01-31",
    );

    expect(result.spendingMap.get("cat-1")).toBe(0);
  });

  it("converts a foreign row at its own date's rate and keeps the line complete", async () => {
    const txRepo: any = {
      manager: makeManager([
        {
          from_currency: "JPY",
          to_currency: "CAD",
          rate: "0.009",
          rate_date: "2026-01-01",
        },
      ]),
      createQueryBuilder: jest.fn().mockImplementation(() =>
        makeQbReturning([
          {
            key: "cat-1",
            currencyCode: "CAD",
            txDate: "2026-01-10",
            total: "-200",
          },
          {
            key: "cat-1",
            currencyCode: "JPY",
            txDate: "2026-01-12",
            total: "-10000",
          },
        ]),
      ),
    };
    const splitRepo: any = {
      createQueryBuilder: jest
        .fn()
        .mockImplementation(() => makeQbReturning([])),
    };

    const result = await queryCategorySpending(
      txRepo,
      splitRepo,
      "user-1",
      [makeBudgetCategory({ categoryId: "cat-1" })],
      "2026-01-01",
      "2026-01-31",
    );

    expect(result.currency).toBe("CAD");
    expect(result.spendingMap.get("cat-1")).toBe(-290);
    expect(result.incompleteCategoryIds.size).toBe(0);
    expect(result.missingRatePairs).toEqual([]);
  });

  it("keeps the known part and names the pair when a rate is missing", async () => {
    const txRepo: any = {
      manager: makeManager(),
      createQueryBuilder: jest.fn().mockImplementation(() =>
        makeQbReturning([
          {
            key: "cat-1",
            currencyCode: "CAD",
            txDate: "2026-01-10",
            total: "-200",
          },
          {
            key: "cat-1",
            currencyCode: "JPY",
            txDate: "2026-01-12",
            total: "-10000",
          },
        ]),
      ),
    };
    const splitRepo: any = {
      createQueryBuilder: jest
        .fn()
        .mockImplementation(() => makeQbReturning([])),
    };

    const result = await queryCategorySpending(
      txRepo,
      splitRepo,
      "user-1",
      [makeBudgetCategory({ categoryId: "cat-1" })],
      "2026-01-01",
      "2026-01-31",
    );

    expect(result.spendingMap.get("cat-1")).toBe(-200);
    expect([...result.incompleteCategoryIds]).toEqual(["cat-1"]);
    expect(result.missingRatePairs).toEqual(["JPY->CAD"]);
  });

  it("buckets one range's rows, netting and flagging each bucket on its own", async () => {
    const txRepo: any = {
      manager: makeManager(),
      createQueryBuilder: jest.fn().mockImplementation(() =>
        makeQbReturning([
          {
            key: "cat-1",
            currencyCode: "CAD",
            txDate: "2026-01-10",
            total: "-100",
          },
          {
            key: "cat-1",
            currencyCode: "CAD",
            txDate: "2026-01-20",
            total: "30",
          },
          {
            key: "cat-1",
            currencyCode: "CAD",
            txDate: "2026-02-03",
            total: "-50",
          },
          {
            key: "cat-1",
            currencyCode: "JPY",
            txDate: "2026-02-04",
            total: "-9000",
          },
        ]),
      ),
    };
    const splitRepo: any = {
      createQueryBuilder: jest
        .fn()
        .mockImplementation(() => makeQbReturning([])),
    };

    const { buckets } = await queryCategorySpendingBuckets(
      txRepo,
      splitRepo,
      "user-1",
      [makeBudgetCategory({ categoryId: "cat-1" })],
      "2026-01-01",
      "2026-02-28",
      (txDate) => txDate.slice(0, 7),
    );

    // One query pair for the whole range, not one per bucket.
    expect(txRepo.createQueryBuilder).toHaveBeenCalledTimes(1);
    expect([...buckets.keys()].sort()).toEqual(["2026-01", "2026-02"]);
    expect(buckets.get("2026-01")!.spendingMap.get("cat-1")).toBe(-70);
    expect(buckets.get("2026-01")!.incompleteCategoryIds.size).toBe(0);
    expect(buckets.get("2026-01")!.missingRatePairs).toEqual([]);
    expect(buckets.get("2026-02")!.spendingMap.get("cat-1")).toBe(-50);
    expect([...buckets.get("2026-02")!.incompleteCategoryIds]).toEqual([
      "cat-1",
    ]);
    expect(buckets.get("2026-02")!.missingRatePairs).toEqual(["JPY->CAD"]);
  });
});

describe("queryCategorySpending with lines that include subcategories (INV-BUDGET-004)", () => {
  // P > C > G and P > D (docs/specs/budget-subcategory-rollup.md section 2).
  const TREE = [
    { id: "P", parentId: null },
    { id: "C", parentId: "P" },
    { id: "G", parentId: "C" },
    { id: "D", parentId: "P" },
  ];

  function makeQb(rows: any[]) {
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

  /** The budget's own lines, as the database reports them. */
  function makeManager(budget: {
    lined: string[];
    rollup: string[];
    transfer?: string[];
  }) {
    return {
      query: jest.fn().mockImplementation(async (sql: string) =>
        sql.includes("FROM budgets")
          ? [
              {
                currency_code: "CAD",
                lined_category_ids: budget.lined,
                rollup_category_ids: budget.rollup,
                transfer_category_ids: budget.transfer ?? [],
              },
            ]
          : sql.includes("FROM categories")
            ? TREE
            : [],
      ),
    };
  }

  /** Repositories whose direct read returns `rows`, and whose split read none. */
  function repos(manager: any, rows: any[]) {
    const qbs: any[] = [];
    const txRepo: any = {
      manager,
      createQueryBuilder: jest.fn().mockImplementation(() => {
        const qb = makeQb(qbs.length === 0 ? rows : []);
        qbs.push(qb);
        return qb;
      }),
    };
    const splitRepo: any = {
      createQueryBuilder: jest.fn().mockImplementation(() => {
        const qb = makeQb([]);
        qbs.push(qb);
        return qb;
      }),
    };
    return { txRepo, splitRepo, qbs };
  }

  const row = (key: string, total: string, currencyCode = "CAD") => ({
    key,
    currencyCode,
    txDate: "2026-03-10",
    total,
  });

  /** Every category id list a read filtered by. */
  const readIds = (qbs: any[]): string[][] =>
    qbs.flatMap((qb) =>
      qb.andWhere.mock.calls
        .filter(([, params]: [string, any]) => params?.categoryIds)
        .map(([, params]: [string, any]) => [...params.categoryIds].sort()),
    );

  it("counts each descendant once, on its closest covering line", async () => {
    const manager = makeManager({ lined: ["P", "C"], rollup: ["P"] });
    const { txRepo, splitRepo, qbs } = repos(manager, [
      row("P", "-10"),
      row("C", "-120"),
      row("G", "-30"),
      row("D", "-50"),
    ]);

    const result = await queryCategorySpending(
      txRepo,
      splitRepo,
      "user-1",
      [
        makeBudgetCategory({
          id: "bc-p",
          categoryId: "P",
          includeSubcategories: true,
        }),
        makeBudgetCategory({ id: "bc-c", categoryId: "C" }),
      ],
      "2026-03-01",
      "2026-03-31",
    );

    // G has no line, and C's line covers only C: G goes up to P.
    expect(result.spendingMap.get("P")).toBe(-90);
    expect(result.spendingMap.get("C")).toBe(-120);
    expect(result.spendingMap.has("G")).toBe(false);
    expect(result.spendingMap.has("D")).toBe(false);
    expect(readIds(qbs)[0]).toEqual(["C", "D", "G", "P"]);
  });

  it("decides the owners over the budget's whole lines when a caller passes a subset", async () => {
    // The budget has a line on C too; the caller evaluates P alone.
    const manager = makeManager({ lined: ["P", "C"], rollup: ["P"] });
    const { txRepo, splitRepo, qbs } = repos(manager, [
      row("P", "-10"),
      row("D", "-50"),
    ]);

    const result = await queryCategorySpending(
      txRepo,
      splitRepo,
      "user-1",
      [
        makeBudgetCategory({
          id: "bc-p",
          categoryId: "P",
          includeSubcategories: true,
        }),
      ],
      "2026-03-01",
      "2026-03-31",
      "b-1",
    );

    // C's rows are C's line's, never P's as well.
    expect(readIds(qbs)[0]).toEqual(["D", "G", "P"]);
    expect(result.spendingMap.get("P")).toBe(-60);
  });

  it("marks the owner incomplete when a descendant's row has no rate", async () => {
    const manager = makeManager({ lined: ["P"], rollup: ["P"] });
    const { txRepo, splitRepo } = repos(manager, [
      row("P", "-10"),
      row("D", "-5000", "JPY"),
    ]);

    const result = await queryCategorySpending(
      txRepo,
      splitRepo,
      "user-1",
      [
        makeBudgetCategory({
          id: "bc-p",
          categoryId: "P",
          includeSubcategories: true,
        }),
      ],
      "2026-03-01",
      "2026-03-31",
    );

    expect(result.spendingMap.get("P")).toBe(-10);
    expect([...result.incompleteCategoryIds]).toEqual(["P"]);
    expect(result.categoryMissingPairs.get("P")).toEqual(["JPY->CAD"]);
  });

  it("reads no category tree and widens nothing when no line rolls up", async () => {
    const manager = makeManager({ lined: ["P", "C"], rollup: [] });
    const { txRepo, splitRepo, qbs } = repos(manager, [row("P", "-10")]);

    const result = await queryCategorySpending(
      txRepo,
      splitRepo,
      "user-1",
      [
        makeBudgetCategory({ id: "bc-p", categoryId: "P" }),
        makeBudgetCategory({ id: "bc-c", categoryId: "C" }),
      ],
      "2026-03-01",
      "2026-03-31",
    );

    expect(result.spendingMap.get("P")).toBe(-10);
    expect(readIds(qbs)[0]).toEqual(["C", "P"]);
    expect(
      manager.query.mock.calls.some(([sql]: [string]) =>
        sql.includes("FROM categories"),
      ),
    ).toBe(false);
  });

  it("takes a Transfer category's owned descendants off the per-account lines", async () => {
    // P is a Transfer category whose line rolls up; the budget also has a
    // per-account transfer line, whose reads must leave P's subtree out.
    const manager = makeManager({
      lined: ["P"],
      rollup: ["P"],
      transfer: ["P"],
    });
    const { txRepo, splitRepo, qbs } = repos(manager, []);

    await queryCategorySpending(
      txRepo,
      splitRepo,
      "user-1",
      [
        makeBudgetCategory({
          id: "bc-p",
          categoryId: "P",
          includeSubcategories: true,
        }),
        makeBudgetCategory({
          id: "bc-t",
          categoryId: null,
          isTransfer: true,
          transferAccountId: "acct-hisa",
        }),
      ],
      "2026-03-01",
      "2026-03-31",
    );

    const leftOut = qbs.flatMap((qb) =>
      qb.andWhere.mock.calls
        .filter(([, params]: [string, any]) => params?.lineTransferCategoryIds)
        .map(([, params]: [string, any]) =>
          [...params.lineTransferCategoryIds].sort(),
        ),
    );
    expect(leftOut.length).toBeGreaterThan(0);
    for (const ids of leftOut) expect(ids).toEqual(["C", "D", "G", "P"]);
    // And the subtree is read on the transfer basis, with P.
    expect(readIds(qbs)).toContainEqual(["C", "D", "G", "P"]);
  });
});

describe("resolveCategorySpentOrNull", () => {
  function spendingOf(
    overrides: Partial<CategorySpending> = {},
  ): CategorySpending {
    return {
      spendingMap: new Map(),
      transferSpendingMap: new Map(),
      currency: "CAD",
      incompleteCategoryIds: new Set(),
      incompleteTransferAccountIds: new Set(),
      transferIncomeMap: new Map(),
      incompleteTransferIncomeAccountIds: new Set(),
      outsideTransferIncome: 0,
      outsideTransferIncomeAggregate: new FxAggregate(),
      outsideTransferIncomeComplete: true,
      missingRatePairs: [],
      categoryMissingPairs: new Map(),
      transferMissingPairs: new Map(),
      transferIncomeMissingPairs: new Map(),
      outsideMissingPairs: [],
      transferProvisionalCounts: new Map(),
      transferIncomeProvisionalCounts: new Map(),
      outsideTransferIncomeProvisionalCount: 0,
      categoryProvisionalCounts: new Map(),
      provisionalCount: 0,
      ...overrides,
    };
  }

  it("returns null for an incomplete category", () => {
    const spending = spendingOf({
      spendingMap: new Map([["cat-1", -200]]),
      incompleteCategoryIds: new Set(["cat-1"]),
    });
    expect(
      resolveCategorySpentOrNull(makeBudgetCategory(), spending),
    ).toBeNull();
  });

  it("returns null for an incomplete transfer destination", () => {
    const bc = makeBudgetCategory({
      isTransfer: true,
      transferAccountId: "acc-1",
    } as any);
    const spending = spendingOf({
      incompleteTransferAccountIds: new Set(["acc-1"]),
    });
    expect(resolveCategorySpentOrNull(bc, spending)).toBeNull();
  });

  it("matches the signed actuals for complete data", () => {
    const spending = spendingOf({
      spendingMap: new Map([
        ["cat-1", -123.45],
        ["cat-2", 50],
        ["cat-3", 1500],
        ["cat-4", -75],
      ]),
      transferSpendingMap: new Map([["acc-1", 250.5]]),
    });
    const at = (o: Partial<BudgetCategory>) =>
      resolveCategorySpentOrNull(makeBudgetCategory(o), spending);
    expect(at({ categoryId: "cat-1" })).toBe(123.45);
    expect(at({ categoryId: "cat-2" })).toBe(-50);
    expect(at({ categoryId: "cat-3", isIncome: true } as any)).toBe(1500);
    expect(at({ categoryId: "cat-4", isIncome: true } as any)).toBe(-75);
    expect(at({ categoryId: null } as any)).toBe(0);
    expect(at({ isTransfer: true, transferAccountId: "acc-1" } as any)).toBe(
      250.5,
    );
    expect(at({ isTransfer: true, transferAccountId: "acc-9" } as any)).toBe(0);
  });
});

const LINKED = { incomeLinked: true, budgetType: BudgetType.MONTHLY };
const FIXED = { incomeLinked: false, budgetType: BudgetType.MONTHLY };

describe("resolveBudgetLineBudgeted", () => {
  it("reads an expense line of an income-linked budget as a share of income", () => {
    expect(
      resolveBudgetLineBudgeted(
        { amount: 33.33, isIncome: false },
        LINKED,
        3333.33,
        "2027-01-01",
      ),
    ).toBe(1110.9989);
  });

  it("keeps the line's own amount otherwise", () => {
    expect(
      resolveBudgetLineBudgeted(
        { amount: 4000, isIncome: true },
        LINKED,
        5000,
        "2027-01-01",
      ),
    ).toBe(4000);
    expect(
      resolveBudgetLineBudgeted(
        { amount: 250, isIncome: false },
        FIXED,
        5000,
        "2027-01-01",
      ),
    ).toBe(250);
  });

  it("reads the period's month amount when the line has one (INV-BUDGET-007)", () => {
    const line = {
      amount: 2000,
      isIncome: true,
      monthAmounts: [{ month: "2027-04-01", amount: 4000 }],
    } as any;
    expect(resolveBudgetLineBudgeted(line, FIXED, 0, "2027-04-01")).toBe(4000);
    expect(resolveBudgetLineBudgeted(line, FIXED, 0, "2027-05-01")).toBe(2000);
    // An income line of an income-linked budget is money too.
    expect(resolveBudgetLineBudgeted(line, LINKED, 0, "2027-04-01")).toBe(4000);
  });

  it("never replaces an income-linked expense line's percentage", () => {
    const line = {
      amount: 10,
      isIncome: false,
      monthAmounts: [{ month: "2027-04-01", amount: 999 }],
    } as any;
    expect(resolveBudgetLineBudgeted(line, LINKED, 5000, "2027-04-01")).toBe(
      500,
    );
  });
});

describe("resolveBudgetLineBudgeted by budget type (#2710 M-14)", () => {
  it("plans a twelfth of an annual line and a month of pay periods", () => {
    const line = { amount: 3000, isIncome: false };
    expect(
      resolveBudgetLineBudgeted(
        line,
        { incomeLinked: false, budgetType: BudgetType.ANNUAL },
        0,
        "2027-04-01",
      ),
    ).toBe(250);
    expect(
      resolveBudgetLineBudgeted(
        { amount: 1000, isIncome: false },
        {
          incomeLinked: false,
          budgetType: BudgetType.PAY_PERIOD,
          config: { payFrequency: "BIWEEKLY" },
        },
        0,
        "2027-04-01",
      ),
    ).toBe(2166.66666667);
  });
});
