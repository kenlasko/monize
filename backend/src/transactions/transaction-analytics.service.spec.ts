import { Test, TestingModule } from "@nestjs/testing";
import { Tag } from "../tags/entities/tag.entity";
import { Brackets, DataSource, type SelectQueryBuilder } from "typeorm";
import { TransactionAnalyticsService } from "./transaction-analytics.service";
import { ExchangeRateService } from "../currencies/exchange-rate.service";
import { withRequestSource, withUserContext } from "../common/db/with-context";
import { Transaction, TransactionStatus } from "./entities/transaction.entity";
import {
  applyRegisterRowNarrowing,
  type RegisterRowNarrowing,
  type RegisterTotalsFilters,
} from "./register-row-narrowing";
import { Category } from "../categories/entities/category.entity";
import { UserPreference } from "../users/entities/user-preference.entity";
import { buildTransactionSearchWhere } from "./transaction-search.util";
import {
  parseTransactionSearch,
  SearchFormats,
} from "./transaction-search-query.util";
import { getActiveScopedManager } from "../common/db/scoped-db";
import { createScopedDbMocks } from "../test-helpers/scoped-db-testing";
import { Currency } from "../currencies/entities/currency.entity";
import { currencyPlacesRepoMock } from "../test-helpers/currency-places-testing";
import { Account } from "../accounts/entities/account.entity";
import { requestContextStorage } from "../common/request-context";
import {
  convertRateBasis,
  transactionRateBasis,
} from "../built-in-reports/report-currency.service";

/**
 * The condition and parameters the search helper adds for `raw`, at the
 * split grain every call site uses (advanced-search plan, question 5).
 */
function expectedSearch(
  raw: string,
  aliases: { transaction: string; splits: string; paramPrefix?: string },
  formats: SearchFormats = {},
): [string, Record<string, unknown>] {
  const clause = buildTransactionSearchWhere(
    parseTransactionSearch(raw, formats).terms,
    { paramPrefix: "srch", ...aliases, grain: "split" },
  );
  if (!clause) throw new Error(`no search clause for ${raw}`);
  return [clause.sql, clause.params];
}

jest.mock("../common/db/scoped-db", () =>
  jest.requireActual("../test-helpers/scoped-db-testing").scopedDbMockModule(),
);

describe("TransactionAnalyticsService", () => {
  let service: TransactionAnalyticsService;
  let exchangeRates: { ensureRatesForDate: jest.Mock };
  let transactionsRepository: Record<string, jest.Mock>;
  let categoriesRepository: Record<string, jest.Mock>;
  let userPreferenceRepository: Record<string, jest.Mock>;
  let accountsRepository: Record<string, jest.Mock>;
  let postingReads: Record<string, unknown>[][] = [];
  let postingQuery: jest.Mock;
  let managerMock: Record<string, jest.Mock>;

  const userId = "user-1";

  let mockQueryBuilder: Record<string, jest.Mock>;

  beforeEach(async () => {
    mockQueryBuilder = {} as Record<string, jest.Mock>;
    const executeBrackets = (condition: unknown) => {
      if (condition instanceof Brackets) {
        (condition as any).whereFactory(mockQueryBuilder);
      }
    };
    Object.assign(mockQueryBuilder, {
      select: jest.fn().mockReturnValue(mockQueryBuilder),
      addSelect: jest.fn().mockReturnValue(mockQueryBuilder),
      where: jest.fn().mockImplementation((condition: unknown) => {
        executeBrackets(condition);
        return mockQueryBuilder;
      }),
      andWhere: jest.fn().mockImplementation((condition: unknown) => {
        executeBrackets(condition);
        return mockQueryBuilder;
      }),
      orWhere: jest.fn().mockImplementation((condition: unknown) => {
        executeBrackets(condition);
        return mockQueryBuilder;
      }),
      leftJoin: jest.fn().mockReturnValue(mockQueryBuilder),
      innerJoin: jest.fn().mockReturnValue(mockQueryBuilder),
      groupBy: jest.fn().mockReturnValue(mockQueryBuilder),
      addGroupBy: jest.fn().mockReturnValue(mockQueryBuilder),
      having: jest.fn().mockReturnValue(mockQueryBuilder),
      orderBy: jest.fn().mockReturnValue(mockQueryBuilder),
      addOrderBy: jest.fn().mockReturnValue(mockQueryBuilder),
      limit: jest.fn().mockReturnValue(mockQueryBuilder),
      setParameter: jest.fn().mockReturnValue(mockQueryBuilder),
      setParameters: jest.fn().mockReturnValue(mockQueryBuilder),
      distinct: jest.fn().mockReturnValue(mockQueryBuilder),
      getRawMany: jest.fn().mockResolvedValue([]),
      getQueryAndParameters: jest.fn().mockReturnValue(["SELECT grouped", []]),
    });

    transactionsRepository = {
      createQueryBuilder: jest.fn().mockReturnValue(mockQueryBuilder),
    };

    categoriesRepository = {
      // The default chart of accounts for these specs. It deliberately holds
      // two categories named "Cell Phone" under different parents, because
      // that is the shape that broke labelling: every LLM-facing result
      // resolves its display name from this list, so a fixture without a
      // collision cannot show whether the right one was named.
      find: jest.fn().mockResolvedValue([
        {
          id: "cat-food",
          name: "Food",
          parentId: null,
          categoryType: "expense",
        },
        {
          id: "cat-travel",
          name: "Travel",
          parentId: null,
          categoryType: "expense",
        },
        {
          id: "cat-bills",
          name: "Bills",
          parentId: null,
          categoryType: "expense",
        },
        {
          id: "cat-bills-cell",
          name: "Cell Phone",
          parentId: "cat-bills",
          categoryType: "expense",
        },
        {
          id: "cat-biz",
          name: "Business",
          parentId: null,
          categoryType: "expense",
        },
        {
          id: "cat-biz-cell",
          name: "Cell Phone",
          parentId: "cat-biz",
          categoryType: "expense",
        },
      ]),
    };

    userPreferenceRepository = {
      findOne: jest.fn().mockResolvedValue(null),
    };

    // The FX fee summary reads its account's currency; CAD unless a case
    // says otherwise.
    exchangeRates = { ensureRatesForDate: jest.fn().mockResolvedValue(0) };
    accountsRepository = {
      findOne: jest
        .fn()
        .mockResolvedValue({ id: "acc-1", currencyCode: "CAD" }),
    };

    const { dataSource, manager } = createScopedDbMocks([
      [Currency, currencyPlacesRepoMock({ BTC: 8 })],
      [Account, accountsRepository],
      [Transaction, transactionsRepository],
      [Category, categoriesRepository],
      [UserPreference, userPreferenceRepository],
    ]);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TransactionAnalyticsService,
        { provide: DataSource, useValue: dataSource },
        { provide: ExchangeRateService, useValue: exchangeRates },
      ],
    }).compile();

    service = module.get<TransactionAnalyticsService>(
      TransactionAnalyticsService,
    );
    // The exchange-rate history `buildRateIndex` loads: none unless a case
    // supplies rows.
    // The investment category postings (spec 9.4) are read on the same
    // manager; a case states them in `postingReads`, one answer per read, and
    // `managerMock.query` answers every other statement as before.
    const otherReads = manager.query;
    manager.query = jest.fn((sql: string, params?: unknown[]) =>
      String(sql).includes("investment_transaction_charges")
        ? Promise.resolve(postingReads.shift() ?? [])
        : otherReads(sql, params),
    );
    postingQuery = manager.query;
    managerMock = { ...manager, query: otherReads };
    postingReads = [];
    managerMock.query.mockResolvedValue([]);
  });

  /** One stored `exchange_rates` row, in the shape the rate index reads. */
  const storedRate = (
    from: string,
    to: string,
    rate: number,
    date: string,
  ) => ({
    from_currency: from,
    to_currency: to,
    rate: String(rate),
    rate_date: date,
  });

  describe("a missing foreign rate is fetched before a figure is withheld", () => {
    // A person's request: a job or an LLM tool reads stored rates only.
    const appRequest = <T>(fn: () => T): T =>
      withUserContext("00000000-0000-4000-8000-000000000001", () =>
        withRequestSource("app", fn),
      );
    const jpyRate = () => [storedRate("JPY", "CAD", 0.01, "2026-01-10")];
    const summaryRead = () =>
      service.getSummary(
        userId,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        { inReportingCurrency: true },
      );
    const summaryOf = () => appRequest(summaryRead);
    const jpyBucket = () => ({
      currencyCode: "JPY",
      fx_day: "2026-01-12",
      fx_original_currency: null,
      fx_exchange_rate: "1",
      totalIncome: "0",
      totalExpenses: "1000",
      transactionCount: "1",
    });

    beforeEach(() => {
      userPreferenceRepository.findOne.mockResolvedValue({
        defaultCurrency: "CAD",
      });
      mockQueryBuilder.getRawMany.mockResolvedValueOnce([jpyBucket()]);
    });

    it("summary: fetches the pair and day, re-reads the history and completes the figure", async () => {
      managerMock.query
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce(jpyRate());
      exchangeRates.ensureRatesForDate.mockResolvedValue(30);

      const result = await summaryOf();

      expect(exchangeRates.ensureRatesForDate).toHaveBeenCalledWith(
        [{ from: "JPY", to: "CAD" }],
        "2026-01-12",
      );
      expect(result.converted).toMatchObject({
        totalExpenses: 10,
        missingCurrencies: [],
      });
    });

    it("summary: a provider failure still withholds and names the currency, and the read does not fail", async () => {
      managerMock.query.mockResolvedValue([]);
      exchangeRates.ensureRatesForDate.mockRejectedValue(
        new Error("provider down"),
      );

      const result = await summaryOf();

      expect(exchangeRates.ensureRatesForDate).toHaveBeenCalledTimes(1);
      expect(result.converted).toMatchObject({
        totalExpenses: null,
        missingCurrencies: ["JPY"],
      });
    });

    it("summary: a pair the provider does not carry stays withheld", async () => {
      managerMock.query.mockResolvedValue([]);
      exchangeRates.ensureRatesForDate.mockResolvedValue(0);

      const result = await summaryOf();

      expect(result.converted?.missingCurrencies).toEqual(["JPY"]);
    });

    it("summary: a job or an LLM tool reads stored rates only", async () => {
      managerMock.query.mockResolvedValue([]);

      const result = await withUserContext(
        "00000000-0000-4000-8000-000000000001",
        () => withRequestSource("mcp", summaryRead),
      );

      expect(exchangeRates.ensureRatesForDate).not.toHaveBeenCalled();
      expect(result.converted?.missingCurrencies).toEqual(["JPY"]);
    });

    it("summary: inside a caller's transaction only stored rates are read", async () => {
      managerMock.query.mockResolvedValue([]);
      const active = jest.mocked(getActiveScopedManager);
      active.mockReturnValue({} as never);

      try {
        const result = await appRequest(summaryRead);

        expect(exchangeRates.ensureRatesForDate).not.toHaveBeenCalled();
        expect(result.converted?.missingCurrencies).toEqual(["JPY"]);
      } finally {
        active.mockReturnValue(undefined);
      }
    });

    it("trading charges: a fetched rate completes the figure", async () => {
      mockQueryBuilder.getRawMany.mockReset();
      mockQueryBuilder.getRawMany.mockResolvedValueOnce([
        { ...jpyBucket(), tradingCharges: "500" },
      ]);
      managerMock.query
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce(jpyRate())
        .mockResolvedValue(jpyRate());
      exchangeRates.ensureRatesForDate.mockResolvedValue(30);

      const result = await appRequest(() =>
        service.getSummary(
          userId,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          { inReportingCurrency: true, withInvestmentPostings: true },
        ),
      );

      expect(exchangeRates.ensureRatesForDate).toHaveBeenCalled();
      expect(result.converted?.tradingCharges).toBe(5);
    });

    it("fee totals: fetches the missing rate, and withholds the month when the provider fails", async () => {
      accountsRepository.find = jest.fn().mockResolvedValue([
        { id: "acc-jpy", currencyCode: "JPY" },
        { id: "acc-cad", currencyCode: "CAD" },
      ]);
      const fees = [
        {
          month: "2026-01",
          currencyCode: "EUR",
          txDate: "2026-01-12",
          exchangeRate: "1.5",
          feeTotal: "300",
          count: "1",
        },
      ];
      mockQueryBuilder.getRawMany.mockReset();
      const feeTotals = () => {
        mockQueryBuilder.getRawMany
          .mockResolvedValueOnce(fees)
          .mockResolvedValueOnce([]);
        return appRequest(() =>
          service.getFxFeeTotals(userId, ["acc-jpy", "acc-cad"]),
        );
      };

      // Reporting currency CAD, fee account JPY: converted at JPY->CAD.
      managerMock.query
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce(jpyRate());
      exchangeRates.ensureRatesForDate.mockResolvedValue(30);
      const fetched = await feeTotals();
      expect(fetched.missingCurrencies).toEqual([]);
      expect(fetched.total).toBe(3);

      managerMock.query.mockReset();
      managerMock.query.mockResolvedValue([]);
      exchangeRates.ensureRatesForDate.mockRejectedValue(new Error("down"));
      const failed = await feeTotals();
      expect(failed.missingCurrencies).toEqual(["JPY"]);
      expect(failed.total).toBeNull();
    });

    // Issue #2365: these three converted inside their read's transaction,
    // where the fetch is switched off, so they never asked for the rate.
    describe.each([
      {
        name: "grouped totals",
        rows: [
          {
            id: "cat-1",
            name: "Food",
            categoryType: "EXPENSE",
            currencyCode: "JPY",
            fx_day: "2026-01-12",
            fx_original_currency: null,
            fx_exchange_rate: "1",
            total: "-1000",
            magnitude: "1000",
            count: "1",
            group_key: "cat-1#Food|JPY",
          },
        ],
        read: async () =>
          (await service.getGroupedTotals(userId, { groupBy: "payee" }))[0]
            .convertedTotal,
        expected: -10,
      },
      {
        name: "tag key breakdown",
        rows: [
          {
            value: "home",
            currencyCode: "JPY",
            fx_day: "2026-01-12",
            fx_original_currency: null,
            fx_exchange_rate: "1",
            total: "1000",
            count: "1",
            group_key: "home|JPY",
          },
        ],
        read: async () =>
          (await service.getTransactionBreakdownByTagKey(userId, "scope"))[0]
            .convertedTotal,
        expected: 10,
      },
      {
        name: "recurring charges",
        rows: [
          {
            payeeName: "Spotify",
            currencyCode: "JPY",
            amounts: [1000, 1000, 1000],
            dates: ["2025-11-12", "2025-12-12", "2026-01-12"],
            originalCurrencies: [null, null, null],
            exchangeRates: ["1", "1", "1"],
            txnCount: "3",
          },
        ],
        read: async () =>
          (
            await service.getRecurringCharges(
              userId,
              "2025-11-01",
              "2026-01-31",
              { reportingCurrency: "CAD" },
            )
          )[0].converted?.currentAmount,
        expected: 10,
      },
    ])("$name", ({ rows, read, expected }) => {
      let stored: unknown[] = [];

      beforeEach(() => {
        stored = [];
        mockQueryBuilder.getRawMany.mockReset();
        mockQueryBuilder.getRawMany.mockResolvedValue(rows);
        // The grouped reads run as SQL of their own (`readTopGroupParts`).
        managerMock.query.mockImplementation(async (sql: string) => {
          if (sql.includes("WITH parts")) return rows;
          return sql.includes("exchange_rates") ? stored : [];
        });
      });

      it("fetches the missing rate and completes the figure", async () => {
        exchangeRates.ensureRatesForDate.mockImplementation(async () => {
          stored = jpyRate();
          return 30;
        });

        expect(await appRequest(read)).toBe(expected);
        expect(exchangeRates.ensureRatesForDate).toHaveBeenCalledWith(
          [{ from: "JPY", to: "CAD" }],
          "2026-01-12",
        );
      });

      it("reads stored rates only for an LLM tool, and withholds the figure", async () => {
        const figure = await withUserContext(
          "00000000-0000-4000-8000-000000000001",
          () => withRequestSource("mcp", read),
        );

        expect(figure).toBeNull();
        expect(exchangeRates.ensureRatesForDate).not.toHaveBeenCalled();
      });
    });

    it("fee summary: fetches the missing rate after its read", async () => {
      accountsRepository.findOne = jest
        .fn()
        .mockResolvedValue({ id: "acc-jpy", currencyCode: "JPY" });
      const fee = {
        month: "2026-01",
        currencyCode: "EUR",
        txDate: "2026-01-12",
        exchangeRate: "1.5",
        feeTotal: "300",
        count: "1",
      };
      mockQueryBuilder.getRawMany.mockReset();
      mockQueryBuilder.getRawMany.mockResolvedValue([fee]);
      let stored: unknown[] = [];
      managerMock.query.mockImplementation(async (sql: string) =>
        sql.includes("exchange_rates") ? stored : [],
      );
      exchangeRates.ensureRatesForDate.mockImplementation(async () => {
        stored = jpyRate();
        return 30;
      });

      const [row] = await appRequest(() =>
        service.getFxFeeSummary(userId, "acc-jpy"),
      );

      expect(exchangeRates.ensureRatesForDate).toHaveBeenCalled();
      expect(row.convertedFeeTotal).toBe(3);
    });
  });

  describe("getRegisterFilterOptions", () => {
    /**
     * Four raw queries run in order: payees, the rows' own categories, the
     * split lines' categories, then the original currencies. Each `getRawMany` answer is consumed by the
     * next call, so a case describes the register in that order.
     */
    const answerWith = (
      payees: { id: string; name: string }[],
      ownCategoryIds: string[],
      splitCategoryIds: string[] = [],
      currencyCodes: string[] = [],
    ) => {
      mockQueryBuilder.getRawMany
        .mockResolvedValueOnce(payees)
        .mockResolvedValueOnce(ownCategoryIds.map((id) => ({ id })))
        .mockResolvedValueOnce(splitCategoryIds.map((id) => ({ id })))
        .mockResolvedValueOnce(currencyCodes.map((code) => ({ code })));
    };

    it("offers the currencies some row was paid in other than its account's", async () => {
      answerWith([], [], [], ["EUR", "USD"]);

      const result = await service.getRegisterFilterOptions(userId, {});

      expect(result.originalCurrencyCodes).toEqual(["EUR", "USD"]);
      expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
        "transaction.originalCurrencyCode IS NOT NULL",
      );
    });

    it("offers the payees the rows actually use", async () => {
      answerWith([{ id: "payee-1", name: "Payroll" }], []);

      const result = await service.getRegisterFilterOptions(userId, {
        accountIds: ["acc-1"],
      });

      expect(result.payees).toEqual([{ id: "payee-1", name: "Payroll" }]);
    });

    it("restricts to the accounts asked for", async () => {
      answerWith([], []);

      await service.getRegisterFilterOptions(userId, { accountIds: ["acc-1"] });

      expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
        "transaction.accountId IN (:...filterAccountIds)",
        { filterAccountIds: ["acc-1"] },
      );
    });

    it("carries the ancestors of a used sub-category", async () => {
      // A tree picker builds its top level from the rows with no parent, so a
      // child offered without its parent is a child nobody can see.
      answerWith([], ["cat-bills-cell"]);

      const result = await service.getRegisterFilterOptions(userId, {});

      expect(result.categories.map((c) => c.id).sort()).toEqual([
        "cat-bills",
        "cat-bills-cell",
      ]);
    });

    it("offers a category used only by a split line", async () => {
      // A split parent's own categoryId is NULL: reading it alone would leave
      // the picker narrower than the filter it feeds.
      answerWith([], [], ["cat-travel"]);

      const result = await service.getRegisterFilterOptions(userId, {});

      expect(result.categories).toEqual([
        { id: "cat-travel", name: "Travel", parentId: null },
      ]);
    });

    it("offers no categories when the rows use none", async () => {
      // Known and empty, not unknown: these accounts have nothing filed under
      // a category, and the picker says so rather than listing the whole tree.
      answerWith([{ id: "payee-1", name: "Payroll" }], []);

      const result = await service.getRegisterFilterOptions(userId, {});

      expect(result.categories).toEqual([]);
      expect(categoriesRepository.find).not.toHaveBeenCalled();
    });

    it("widens the ownership predicate by the authorized joint accounts", async () => {
      answerWith([], []);

      await service.getRegisterFilterOptions(userId, {
        jointAccountIds: ["joint-1"],
      });

      expect(mockQueryBuilder.orWhere).toHaveBeenCalledWith(
        "transaction.accountId IN (:...analyticsScopeJointIds)",
        { analyticsScopeJointIds: ["joint-1"] },
      );
    });
  });

  describe("getSummary", () => {
    it("returns zeroed summary when no transactions exist", async () => {
      mockQueryBuilder.getRawMany.mockResolvedValue([]);

      const result = await service.getSummary(userId);

      expect(result).toEqual({
        totalIncome: 0,
        totalExpenses: 0,
        netCashFlow: 0,
        transactionCount: 0,
        firstTransactionDate: null,
        lastTransactionDate: null,
        byCurrency: {},
        provisionalCount: 0,
      });
    });

    it("reports a category figure's trading charges in the reporting currency (spec 10)", async () => {
      mockQueryBuilder.getRawMany.mockResolvedValue([]);
      postingReads = [
        [
          {
            currencyCode: "USD",
            totalIncome: "0",
            totalExpenses: "25.25",
            transactionCount: 0,
            splitIds: ["inv-1", "inv-2"],
            tradingCharges: "20.3",
            firstDate: "2026-01-15",
            lastDate: "2026-01-20",
          },
        ],
      ];

      const result = await service.getSummary(
        userId,
        undefined,
        undefined,
        undefined,
        ["cat-fees"],
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        { inReportingCurrency: true, withInvestmentPostings: true },
      );

      expect(result.converted).toMatchObject({
        totalExpenses: 25.25,
        tradingCharges: 20.3,
      });
    });

    it("adds the investment postings for a category figure, and only when asked (spec 9.4)", async () => {
      mockQueryBuilder.getRawMany.mockResolvedValue([
        {
          currencyCode: "USD",
          totalIncome: "0",
          totalExpenses: "100",
          transactionCount: "1",
          firstDate: "2026-03-01",
          lastDate: "2026-03-01",
        },
      ]);
      postingReads = [
        [
          {
            currencyCode: "USD",
            totalIncome: "0",
            totalExpenses: "25.25",
            transactionCount: 0,
            splitIds: ["inv-1", "inv-2"],
            firstDate: "2026-01-15",
            lastDate: "2026-01-20",
          },
        ],
      ];

      const result = await service.getSummary(
        userId,
        undefined,
        undefined,
        undefined,
        ["cat-fees"],
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        { withInvestmentPostings: true },
      );

      expect(result).toMatchObject({
        totalExpenses: 125.25,
        transactionCount: 3,
        firstTransactionDate: "2026-01-15",
      });
      expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
        "NOT EXISTS (SELECT 1 FROM investment_transactions it WHERE it.transaction_id = transaction.id)",
      );

      // The register's own summary reads the ledger alone.
      postingQuery.mockClear();
      await service.getSummary(userId, undefined, undefined, undefined, [
        "cat-fees",
      ]);
      expect(
        postingQuery.mock.calls.filter(([text]) =>
          String(text).includes("investment_transaction_charges"),
        ),
      ).toEqual([]);
    });

    it("converts each foreign bucket at its rows' own dates into the reporting currency (issue #2106)", async () => {
      userPreferenceRepository.findOne.mockResolvedValue({
        defaultCurrency: "CAD",
      });
      // One read: the CAD bucket whole, the USD bucket by day (100 in January,
      // 100 in June).
      mockQueryBuilder.getRawMany.mockResolvedValueOnce([
        {
          currencyCode: "CAD",
          fx_day: null,
          fx_original_currency: null,
          fx_exchange_rate: null,
          totalIncome: "0",
          totalExpenses: "50",
          transactionCount: "1",
          firstDate: "2026-03-01",
          lastDate: "2026-03-01",
        },
        {
          currencyCode: "USD",
          fx_day: "2026-01-12",
          fx_original_currency: null,
          fx_exchange_rate: "1",
          totalIncome: "0",
          totalExpenses: "100",
          transactionCount: "1",
          firstDate: "2026-01-12",
          lastDate: "2026-01-12",
        },
        {
          currencyCode: "USD",
          fx_day: "2026-06-12",
          fx_original_currency: null,
          fx_exchange_rate: "1",
          totalIncome: "0",
          totalExpenses: "100",
          transactionCount: "1",
          firstDate: "2026-06-12",
          lastDate: "2026-06-12",
        },
      ]);
      managerMock.query.mockResolvedValue([
        storedRate("USD", "CAD", 1.25, "2026-01-10"),
        storedRate("USD", "CAD", 1.4, "2026-06-10"),
      ]);

      const result = await service.getSummary(
        userId,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        { inReportingCurrency: true },
      );

      // 50 CAD + 100 USD at 1.25 + 100 USD at 1.40; at one rate it read 330.
      expect(result.converted).toEqual({
        currency: "CAD",
        totalIncome: 0,
        totalExpenses: 315,
        netCashFlow: -315,
        knownIncome: 0,
        knownExpenses: 315,
        knownNet: -315,
        includedTransactionCount: 3,
        excludedTransactionCount: 0,
        provisionalCount: 0,
        missingCurrencies: [],
      });
      // The per-currency view folds the day parts back together.
      expect(result.byCurrency.USD).toEqual({
        totalIncome: 0,
        totalExpenses: 200,
        netCashFlow: -200,
        transactionCount: 2,
      });
      expect(result.transactionCount).toBe(3);
      expect(result.firstTransactionDate).toBe("2026-01-12");
      expect(result.lastTransactionDate).toBe("2026-06-12");
      // The filtered rows are read once (issue #2130), split by day and own
      // rate outside the reporting currency.
      expect(mockQueryBuilder.getRawMany).toHaveBeenCalledTimes(1);
      expect(mockQueryBuilder.setParameter).toHaveBeenCalledWith(
        "fxReportingCurrency",
        "CAD",
      );
      expect(mockQueryBuilder.addGroupBy).toHaveBeenCalledWith("fx_day");
      expect(mockQueryBuilder.addGroupBy).toHaveBeenCalledWith(
        "fx_exchange_rate",
      );
    });

    it("converts a part at its own rate in the same read (INV-FX-002)", async () => {
      userPreferenceRepository.findOne.mockResolvedValue({
        defaultCurrency: "CAD",
      });
      // USD 100 settled into CAD at its own 1.30 (0.7692307692 USD per CAD).
      mockQueryBuilder.getRawMany.mockResolvedValueOnce([
        {
          currencyCode: "USD",
          fx_day: "2026-06-12",
          fx_original_currency: "CAD",
          fx_exchange_rate: "0.7692307692",
          totalIncome: "0",
          totalExpenses: "100",
          transactionCount: "1",
        },
      ]);

      const result = await service.getSummary(
        userId,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        { inReportingCurrency: true },
      );

      expect(result.converted?.totalExpenses).toBe(130);
      // Its own rate reaches CAD, so no rate history is loaded.
      expect(managerMock.query).not.toHaveBeenCalled();
    });

    it("adds no reporting-currency read unless the caller asks for it", async () => {
      mockQueryBuilder.getRawMany.mockResolvedValueOnce([
        {
          currencyCode: "USD",
          totalIncome: "0",
          totalExpenses: "5",
          transactionCount: "1",
        },
        {
          currencyCode: "EUR",
          totalIncome: "0",
          totalExpenses: "5",
          transactionCount: "1",
        },
      ]);

      const result = await service.getSummary(userId);

      expect(result).not.toHaveProperty("converted");
      expect(mockQueryBuilder.getRawMany).toHaveBeenCalledTimes(1);
      // Nor is the read split by day and rate.
      expect(mockQueryBuilder.addGroupBy).not.toHaveBeenCalledWith("fx_day");
    });

    it("leaves a bucket with no admissible rate out and names it", async () => {
      userPreferenceRepository.findOne.mockResolvedValue({
        defaultCurrency: "CAD",
      });
      mockQueryBuilder.getRawMany.mockResolvedValueOnce([
        {
          currencyCode: "CAD",
          fx_day: null,
          fx_original_currency: null,
          fx_exchange_rate: null,
          totalIncome: "10",
          totalExpenses: "50",
          transactionCount: "1",
        },
        {
          currencyCode: "JPY",
          fx_day: "2026-01-12",
          fx_original_currency: null,
          fx_exchange_rate: "1",
          totalIncome: "0",
          totalExpenses: "1000",
          transactionCount: "1",
        },
      ]);
      managerMock.query.mockResolvedValue([]);

      const result = await service.getSummary(
        userId,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        { inReportingCurrency: true },
      );

      expect(result.converted).toMatchObject({
        totalIncome: null,
        totalExpenses: null,
        netCashFlow: null,
        knownIncome: 10,
        knownExpenses: 50,
        knownNet: -40,
        includedTransactionCount: 1,
        excludedTransactionCount: 1,
        missingCurrencies: ["JPY"],
      });
    });

    it("rounds the converted totals once, across currencies and days (issue #2384)", async () => {
      // 100.01 EUR and 100.01 GBP, each at 1.2474 into CAD, are 124.752474
      // each: 249.504948 together, which reads 249.5049. Adding the two
      // currencies' four-place readings came to 249.5050.
      userPreferenceRepository.findOne.mockResolvedValue({
        defaultCurrency: "CAD",
      });
      mockQueryBuilder.getRawMany.mockResolvedValueOnce(
        ["EUR", "GBP"].map((currencyCode) => ({
          currencyCode,
          fx_day: "2026-01-12",
          fx_original_currency: null,
          fx_exchange_rate: "1",
          totalIncome: "100.01",
          totalExpenses: "0",
          transactionCount: "1",
        })),
      );
      managerMock.query.mockResolvedValue(
        ["EUR", "GBP"].map((from) => ({
          from_currency: from,
          to_currency: "CAD",
          rate: "1.2474",
          rate_date: "2026-01-10",
        })),
      );

      const result = await service.getSummary(
        userId,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        { inReportingCurrency: true },
      );

      expect(result.converted).toMatchObject({
        totalIncome: 249.5049,
        totalExpenses: 0,
        netCashFlow: 249.5049,
        knownNet: 249.5049,
      });
    });

    it("nets a partial summary's known sides before either is rounded (issue #2409)", async () => {
      // 100.01 EUR in and 0.00004 EUR out at 1.2474 are 124.752474 and
      // 0.000049896 CAD: a known net of 124.752424104, which reads 124.7524.
      // JPY has no rate, so the summary is partial; the difference of its two
      // readings, 124.7525 and 0, was 124.7525.
      userPreferenceRepository.findOne.mockResolvedValue({
        defaultCurrency: "CAD",
      });
      mockQueryBuilder.getRawMany.mockResolvedValueOnce([
        {
          currencyCode: "EUR",
          fx_day: "2026-01-12",
          fx_original_currency: null,
          fx_exchange_rate: "1",
          totalIncome: "100.01",
          totalExpenses: "0.00004",
          transactionCount: "2",
        },
        {
          currencyCode: "JPY",
          fx_day: "2026-01-12",
          fx_original_currency: null,
          fx_exchange_rate: "1",
          totalIncome: "0",
          totalExpenses: "1000",
          transactionCount: "1",
        },
      ]);
      managerMock.query.mockResolvedValue([
        {
          from_currency: "EUR",
          to_currency: "CAD",
          rate: "1.2474",
          rate_date: "2026-01-10",
        },
      ]);

      const result = await service.getSummary(
        userId,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        { inReportingCurrency: true },
      );

      expect(result.converted).toMatchObject({
        netCashFlow: null,
        knownIncome: 124.7525,
        knownExpenses: 0,
        knownNet: 124.7524,
        missingCurrencies: ["JPY"],
      });
    });

    it("reduces first/last transaction dates across currency rows", async () => {
      mockQueryBuilder.getRawMany.mockResolvedValue([
        {
          currencyCode: "USD",
          totalIncome: "100",
          totalExpenses: "50",
          transactionCount: "3",
          firstDate: "2026-02-01",
          lastDate: "2026-05-20",
        },
        {
          currencyCode: "CAD",
          totalIncome: "200",
          totalExpenses: "80",
          transactionCount: "4",
          firstDate: "2026-01-15",
          lastDate: "2026-04-30",
        },
      ]);

      const result = await service.getSummary(userId);

      expect(result.firstTransactionDate).toBe("2026-01-15");
      expect(result.lastTransactionDate).toBe("2026-05-20");
    });

    it("filters by tagIds with EXISTS on the transaction and split tags", async () => {
      await service.getSummary(
        userId,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        ["tag-1"],
      );

      expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
        expect.stringContaining("EXISTS (SELECT 1 FROM transaction_tags"),
        { summaryTagIds: ["tag-1"] },
      );
    });

    it("treats split lines without a category as uncategorised", async () => {
      await service.getSummary(userId, undefined, undefined, undefined, [
        "uncategorized",
      ]);

      // Non-split uncategorised transactions...
      expect(mockQueryBuilder.where).toHaveBeenCalledWith(
        expect.stringContaining(
          "transaction.categoryId IS NULL AND transaction.isSplit = false",
        ),
      );
      // ...plus split transactions whose split line has no category, matching
      // the account-detail category breakdown.
      expect(mockQueryBuilder.orWhere).toHaveBeenCalledWith(
        expect.stringContaining(
          "transaction.isSplit = true AND transaction.isTransfer = false AND splits.categoryId IS NULL",
        ),
      );
    });

    it("aggregates single currency data correctly", async () => {
      mockQueryBuilder.getRawMany.mockResolvedValue([
        {
          currencyCode: "USD",
          totalIncome: "1500.00",
          totalExpenses: "800.50",
          transactionCount: "25",
        },
      ]);

      const result = await service.getSummary(userId);

      expect(result.totalIncome).toBe(1500);
      expect(result.totalExpenses).toBe(800.5);
      expect(result.netCashFlow).toBe(699.5);
      expect(result.transactionCount).toBe(25);
      expect(result.byCurrency).toEqual({
        USD: {
          totalIncome: 1500,
          totalExpenses: 800.5,
          netCashFlow: 699.5,
          transactionCount: 25,
        },
      });
    });

    it("aggregates multiple currencies correctly", async () => {
      mockQueryBuilder.getRawMany.mockResolvedValue([
        {
          currencyCode: "USD",
          totalIncome: "1000",
          totalExpenses: "500",
          transactionCount: "10",
        },
        {
          currencyCode: "EUR",
          totalIncome: "2000",
          totalExpenses: "1200",
          transactionCount: "15",
        },
      ]);

      const result = await service.getSummary(userId);

      // Deliberate change: USD and EUR are unlike units, so the top-level
      // totals are null across currencies (#2365 R3); `converted` answers.
      expect(result.totalIncome).toBeNull();
      expect(result.totalExpenses).toBeNull();
      expect(result.netCashFlow).toBeNull();
      expect(result.transactionCount).toBe(25);

      expect(result.byCurrency.USD).toEqual({
        totalIncome: 1000,
        totalExpenses: 500,
        netCashFlow: 500,
        transactionCount: 10,
      });
      expect(result.byCurrency.EUR).toEqual({
        totalIncome: 2000,
        totalExpenses: 1200,
        netCashFlow: 800,
        transactionCount: 15,
      });
    });

    it("keeps the top-level totals for a single currency (#2365 R3)", async () => {
      mockQueryBuilder.getRawMany.mockResolvedValue([
        {
          currencyCode: "USD",
          totalIncome: "1000",
          totalExpenses: "500",
          transactionCount: "10",
        },
      ]);
      const one = await service.getSummary(userId);
      expect(one.totalIncome).toBe(1000);
      expect(one.totalExpenses).toBe(500);
      expect(one.netCashFlow).toBe(500);
    });

    it("rounds a net at its currency's places, never a bare float delta", async () => {
      // 0.3 - 0.1 is 0.19999999999999998 in doubles.
      mockQueryBuilder.getRawMany.mockResolvedValue([
        {
          currencyCode: "USD",
          totalIncome: "0.3",
          totalExpenses: "0.1",
          transactionCount: "2",
        },
      ]);
      const usd = await service.getSummary(userId);
      expect(usd.netCashFlow).toBe(0.2);
      expect(usd.byCurrency.USD.netCashFlow).toBe(0.2);

      // A coin keeps its eight places.
      mockQueryBuilder.getRawMany.mockResolvedValue([
        {
          currencyCode: "BTC",
          totalIncome: "0.00000003",
          totalExpenses: "0.00000001",
          transactionCount: "2",
        },
      ]);
      const btc = await service.getSummary(userId);
      expect(btc.netCashFlow).toBe(0.00000002);
      expect(btc.byCurrency.BTC.netCashFlow).toBe(0.00000002);
    });

    it("handles null values in raw query results", async () => {
      mockQueryBuilder.getRawMany.mockResolvedValue([
        {
          currencyCode: "USD",
          totalIncome: null,
          totalExpenses: null,
          transactionCount: null,
        },
      ]);

      const result = await service.getSummary(userId);

      expect(result.totalIncome).toBe(0);
      expect(result.totalExpenses).toBe(0);
      expect(result.netCashFlow).toBe(0);
      expect(result.transactionCount).toBe(0);
      expect(result.byCurrency.USD).toEqual({
        totalIncome: 0,
        totalExpenses: 0,
        netCashFlow: 0,
        transactionCount: 0,
      });
    });

    it("skips rows with null currencyCode in byCurrency map", async () => {
      mockQueryBuilder.getRawMany.mockResolvedValue([
        {
          currencyCode: null,
          totalIncome: "100",
          totalExpenses: "50",
          transactionCount: "3",
        },
      ]);

      const result = await service.getSummary(userId);

      // Totals should still be aggregated
      expect(result.totalIncome).toBe(100);
      expect(result.totalExpenses).toBe(50);
      expect(result.transactionCount).toBe(3);
      // But byCurrency should not have a null key
      expect(result.byCurrency).toEqual({});
    });

    it("always filters by userId", async () => {
      await service.getSummary(userId);

      expect(mockQueryBuilder.where).toHaveBeenCalledWith(
        "transaction.userId = :analyticsScopeUserId",
        { analyticsScopeUserId: userId },
      );
    });

    // Joint accounts: the grantee owns none of the rows, so without the
    // widened ownership predicate every total came back zero while the same
    // account's register (which has always had it) showed the transactions.
    it("widens the ownership predicate by the authorized joint ids", async () => {
      await service.getSummary(
        userId,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        ["acc-joint-1", "acc-joint-2"],
      );

      expect(mockQueryBuilder.where).toHaveBeenCalledWith(
        "transaction.userId = :analyticsScopeUserId",
        { analyticsScopeUserId: userId },
      );
      expect(mockQueryBuilder.orWhere).toHaveBeenCalledWith(
        "transaction.accountId IN (:...analyticsScopeJointIds)",
        { analyticsScopeJointIds: ["acc-joint-1", "acc-joint-2"] },
      );
    });

    it("leaves the predicate owner-only when no joint ids are authorized", async () => {
      await service.getSummary(userId);

      expect(mockQueryBuilder.orWhere).not.toHaveBeenCalledWith(
        "transaction.accountId IN (:...analyticsScopeJointIds)",
        expect.anything(),
      );
    });

    it("always joins account table", async () => {
      await service.getSummary(userId);

      expect(mockQueryBuilder.leftJoin).toHaveBeenCalledWith(
        "transaction.account",
        "summaryAccount",
      );
    });

    it("groups results by currencyCode", async () => {
      await service.getSummary(userId);

      expect(mockQueryBuilder.groupBy).toHaveBeenCalledWith(
        "transaction.currencyCode",
      );
    });

    describe("provisionalCount (provisional-amounts design section 6, P5)", () => {
      it("counts each part's provisional legs, whole rows only", async () => {
        mockQueryBuilder.getRawMany.mockResolvedValueOnce([
          {
            currencyCode: "EUR",
            totalIncome: "80",
            totalExpenses: "0",
            transactionCount: "1",
            provisionalCount: "1",
          },
        ]);

        const result = await service.getSummary(userId);

        expect(mockQueryBuilder.addSelect).toHaveBeenCalledWith(
          "COUNT(DISTINCT transaction.id) FILTER (WHERE splits.id IS NULL AND transaction.amountIsProvisional = true)",
          "provisionalCount",
        );
        expect(result.provisionalCount).toBe(1);
        expect(result.totalIncome).toBe(80);
      });

      it("counts in the converted figures only the buckets that converted (design section 8)", async () => {
        userPreferenceRepository.findOne.mockResolvedValue({
          defaultCurrency: "EUR",
        });
        mockQueryBuilder.getRawMany.mockResolvedValueOnce([
          {
            currencyCode: "EUR",
            fx_day: null,
            totalIncome: "80",
            totalExpenses: "0",
            transactionCount: "1",
            provisionalCount: "1",
          },
          {
            currencyCode: "USD",
            fx_day: "2026-01-12",
            fx_exchange_rate: "1",
            totalIncome: "0",
            totalExpenses: "112.5",
            transactionCount: "1",
            provisionalCount: "1",
          },
        ]);
        // No USD rate on file: the USD bucket is in no converted figure.
        managerMock.query.mockResolvedValue([]);

        const result = await service.getSummary(
          userId,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          { inReportingCurrency: true },
        );

        expect(result.provisionalCount).toBe(2);
        expect(result.converted).toMatchObject({
          missingCurrencies: ["USD"],
          knownIncome: 80,
          provisionalCount: 1,
        });
      });
    });

    describe("account exclusion", () => {
      it("excludes investment brokerage accounts", async () => {
        await service.getSummary(userId);

        expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
          "(summaryAccount.accountSubType IS NULL OR summaryAccount.accountSubType != 'INVESTMENT_BROKERAGE')",
        );
      });

      it("does not exclude transfers by default", async () => {
        await service.getSummary(userId);

        expect(mockQueryBuilder.andWhere).not.toHaveBeenCalledWith(
          "transaction.isTransfer = false",
        );
      });
    });

    describe("excludeTransfers flag", () => {
      const TRANSFER_EXCLUSION = "transaction.isTransfer = false";

      it("does not apply the transfer exclusion by default", async () => {
        await service.getSummary(userId);

        expect(mockQueryBuilder.andWhere).not.toHaveBeenCalledWith(
          TRANSFER_EXCLUSION,
        );
      });

      it("applies the transfer exclusion when the flag is true", async () => {
        await service.getSummary(
          userId,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          true,
        );

        expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
          TRANSFER_EXCLUSION,
        );
      });

      it("does not apply the exclusion when the flag is explicitly false", async () => {
        await service.getSummary(
          userId,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          false,
        );

        expect(mockQueryBuilder.andWhere).not.toHaveBeenCalledWith(
          TRANSFER_EXCLUSION,
        );
      });
    });

    describe("excludeInvestmentLinked flag", () => {
      const INVESTMENT_EXCLUSION =
        "NOT EXISTS (SELECT 1 FROM investment_transactions it WHERE it.transaction_id = transaction.id)";

      it("does not apply the investment-linked exclusion by default", async () => {
        await service.getSummary(userId);

        expect(mockQueryBuilder.andWhere).not.toHaveBeenCalledWith(
          INVESTMENT_EXCLUSION,
        );
      });

      it("applies the investment-linked exclusion when the flag is true", async () => {
        await service.getSummary(
          userId,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          true,
        );

        expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
          INVESTMENT_EXCLUSION,
        );
      });

      it("does not apply the exclusion when the flag is explicitly false", async () => {
        await service.getSummary(
          userId,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          false,
        );

        expect(mockQueryBuilder.andWhere).not.toHaveBeenCalledWith(
          INVESTMENT_EXCLUSION,
        );
      });
    });

    describe("accountIds filter", () => {
      it("applies accountIds filter when provided", async () => {
        await service.getSummary(userId, ["acc-1", "acc-2"]);

        expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
          "transaction.accountId IN (:...accountIds)",
          { accountIds: ["acc-1", "acc-2"] },
        );
      });

      it("does not apply accountIds filter when array is empty", async () => {
        await service.getSummary(userId, []);

        expect(mockQueryBuilder.andWhere).not.toHaveBeenCalledWith(
          "transaction.accountId IN (:...accountIds)",
          expect.anything(),
        );
      });

      it("does not apply accountIds filter when undefined", async () => {
        await service.getSummary(userId, undefined);

        expect(mockQueryBuilder.andWhere).not.toHaveBeenCalledWith(
          "transaction.accountId IN (:...accountIds)",
          expect.anything(),
        );
      });
    });

    describe("date range filter", () => {
      it("applies startDate filter when provided", async () => {
        await service.getSummary(userId, undefined, "2026-01-01");

        expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
          "transaction.transactionDate >= :startDate",
          { startDate: "2026-01-01" },
        );
      });

      it("applies endDate filter when provided", async () => {
        await service.getSummary(userId, undefined, undefined, "2026-12-31");

        expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
          "transaction.transactionDate <= :endDate",
          { endDate: "2026-12-31" },
        );
      });

      it("applies both startDate and endDate when provided", async () => {
        await service.getSummary(userId, undefined, "2026-01-01", "2026-06-30");

        expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
          "transaction.transactionDate >= :startDate",
          { startDate: "2026-01-01" },
        );
        expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
          "transaction.transactionDate <= :endDate",
          { endDate: "2026-06-30" },
        );
      });

      it("does not apply date filters when not provided", async () => {
        await service.getSummary(userId);

        expect(mockQueryBuilder.andWhere).not.toHaveBeenCalledWith(
          "transaction.transactionDate >= :startDate",
          expect.anything(),
        );
        expect(mockQueryBuilder.andWhere).not.toHaveBeenCalledWith(
          "transaction.transactionDate <= :endDate",
          expect.anything(),
        );
      });
    });

    describe("categoryIds filter", () => {
      it("applies regular category filter with child categories", async () => {
        categoriesRepository.find.mockResolvedValue([
          { id: "cat-1", parentId: null },
          { id: "cat-1-child", parentId: "cat-1" },
          { id: "cat-1-grandchild", parentId: "cat-1-child" },
          { id: "cat-2", parentId: null },
        ]);

        await service.getSummary(userId, undefined, undefined, undefined, [
          "cat-1",
        ]);

        expect(categoriesRepository.find).toHaveBeenCalledWith({
          where: { userId },
          select: ["id", "parentId", "categoryType"],
        });

        // Should pass category IDs inline via Brackets
        expect(mockQueryBuilder.where).toHaveBeenCalledWith(
          "transaction.categoryId = ANY(:summaryCategoryIds)",
          {
            summaryCategoryIds: expect.arrayContaining([
              "cat-1",
              "cat-1-child",
              "cat-1-grandchild",
            ]),
          },
        );

        // Should join splits for category matching
        expect(mockQueryBuilder.leftJoin).toHaveBeenCalledWith(
          "transaction.splits",
          "splits",
        );
      });

      it("handles uncategorized filter", async () => {
        await service.getSummary(userId, undefined, undefined, undefined, [
          "uncategorized",
        ]);

        expect(mockQueryBuilder.leftJoin).toHaveBeenCalledWith(
          "transaction.account",
          "summaryAccount",
        );

        // Uncategorized condition is now inside a Brackets callback
        expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
          expect.any(Brackets),
        );
        expect(mockQueryBuilder.where).toHaveBeenCalledWith(
          expect.stringContaining("transaction.categoryId IS NULL"),
        );
      });

      it("handles transfer filter", async () => {
        await service.getSummary(userId, undefined, undefined, undefined, [
          "transfer",
        ]);

        // Transfer condition is now inside a Brackets callback
        expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
          expect.any(Brackets),
        );
        expect(mockQueryBuilder.where).toHaveBeenCalledWith(
          "(transaction.isTransfer = true OR splits.transferAccountId IS NOT NULL)",
        );
      });

      it("handles combined uncategorized, transfer, and regular category filters", async () => {
        categoriesRepository.find.mockResolvedValue([
          { id: "cat-1", parentId: null },
        ]);

        await service.getSummary(userId, undefined, undefined, undefined, [
          "uncategorized",
          "transfer",
          "cat-1",
        ]);

        // All three conditions should be OR-ed together via Brackets
        expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
          expect.any(Brackets),
        );
        // Uncategorized is the first condition (uses where)
        expect(mockQueryBuilder.where).toHaveBeenCalledWith(
          expect.stringContaining("transaction.categoryId IS NULL"),
        );
        // Transfer and category conditions use orWhere
        expect(mockQueryBuilder.orWhere).toHaveBeenCalledWith(
          "(transaction.isTransfer = true OR splits.transferAccountId IS NOT NULL)",
        );

        // Splits join for regular categories
        expect(mockQueryBuilder.leftJoin).toHaveBeenCalledWith(
          "transaction.splits",
          "splits",
        );
      });

      it("does not apply category filter when array is empty", async () => {
        await service.getSummary(userId, undefined, undefined, undefined, []);

        expect(categoriesRepository.find).not.toHaveBeenCalled();
      });

      it("does not apply category filter when undefined", async () => {
        await service.getSummary(userId);

        expect(categoriesRepository.find).not.toHaveBeenCalled();
      });

      it("uses split-aware amounts when category filter joins splits", async () => {
        categoriesRepository.find.mockResolvedValue([
          { id: "cat-1", parentId: null },
        ]);

        await service.getSummary(userId, undefined, undefined, undefined, [
          "cat-1",
        ]);

        // Should use COALESCE(splits.amount, transaction.amount) in aggregations
        expect(mockQueryBuilder.addSelect).toHaveBeenCalledWith(
          expect.stringContaining(
            "COALESCE(splits.amount, transaction.amount)",
          ),
          "totalIncome",
        );
        expect(mockQueryBuilder.addSelect).toHaveBeenCalledWith(
          expect.stringContaining(
            "COALESCE(splits.amount, transaction.amount)",
          ),
          "totalExpenses",
        );
        // Should count distinct transactions to avoid double-counting
        expect(mockQueryBuilder.addSelect).toHaveBeenCalledWith(
          expect.stringContaining("COUNT(DISTINCT transaction.id)"),
          "transactionCount",
        );
      });

      it("always uses split-aware amounts even with no category filter", async () => {
        await service.getSummary(userId);

        // Summary must expand split parents so mixed-sign splits are
        // bucketed into the correct income/expense direction per split.
        expect(mockQueryBuilder.addSelect).toHaveBeenCalledWith(
          expect.stringContaining(
            "COALESCE(splits.amount, transaction.amount)",
          ),
          "totalIncome",
        );
        expect(mockQueryBuilder.addSelect).toHaveBeenCalledWith(
          expect.stringContaining(
            "COALESCE(splits.amount, transaction.amount)",
          ),
          "totalExpenses",
        );
        expect(mockQueryBuilder.addSelect).toHaveBeenCalledWith(
          expect.stringContaining("COUNT(DISTINCT transaction.id)"),
          "transactionCount",
        );
      });

      it("uses split-aware amounts with uncategorized/transfer filters", async () => {
        await service.getSummary(userId, undefined, undefined, undefined, [
          "uncategorized",
          "transfer",
        ]);

        expect(mockQueryBuilder.addSelect).toHaveBeenCalledWith(
          expect.stringContaining(
            "COALESCE(splits.amount, transaction.amount)",
          ),
          "totalIncome",
        );
        expect(mockQueryBuilder.addSelect).toHaveBeenCalledWith(
          expect.stringContaining(
            "COALESCE(splits.amount, transaction.amount)",
          ),
          "totalExpenses",
        );
      });

      it("always joins splits table for split-aware aggregation", async () => {
        await service.getSummary(userId);

        expect(mockQueryBuilder.leftJoin).toHaveBeenCalledWith(
          "transaction.splits",
          "splits",
        );
      });

      it("leaves transfer splits out only with the whole transfer rows", async () => {
        await service.getSummary(userId);
        expect(mockQueryBuilder.andWhere).not.toHaveBeenCalledWith(
          "(splits.transferAccountId IS NULL OR splits.id IS NULL)",
        );

        mockQueryBuilder.andWhere.mockClear();
        await service.getSummary(
          userId,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          true,
        );
        expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
          "transaction.isTransfer = false",
        );
        expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
          "(splits.transferAccountId IS NULL OR splits.id IS NULL)",
        );
      });

      it("counts a split once across the parts its lines sit in", async () => {
        mockQueryBuilder.getRawMany.mockResolvedValue([
          {
            currencyCode: "USD",
            totalIncome: "0",
            totalExpenses: "60",
            transactionCount: "1",
            splitIds: ["split-1"],
          },
          {
            currencyCode: "USD",
            totalIncome: "0",
            totalExpenses: "100",
            transactionCount: "0",
            splitIds: ["split-1"],
          },
        ]);

        const result = await service.getSummary(userId);

        expect(result.totalExpenses).toBe(160);
        expect(result.transactionCount).toBe(2);
        expect(result.byCurrency.USD.transactionCount).toBe(2);
      });

      it("deduplicates category IDs including children", async () => {
        categoriesRepository.find.mockResolvedValue([
          { id: "cat-1", parentId: null },
          { id: "cat-child", parentId: "cat-1" },
        ]);

        // Pass cat-1 and cat-child separately -- cat-child is a child of cat-1
        // so it should appear in the resolved set from cat-1 already
        await service.getSummary(userId, undefined, undefined, undefined, [
          "cat-1",
          "cat-child",
        ]);

        // Find the where call that passes summaryCategoryIds inline
        const whereCall = mockQueryBuilder.where.mock.calls.find(
          (call: unknown[]) =>
            typeof call[0] === "string" &&
            (call[0] as string).includes("summaryCategoryIds"),
        );
        expect(whereCall).toBeDefined();
        const ids = (whereCall[1] as { summaryCategoryIds: string[] })
          .summaryCategoryIds;
        // Should be deduplicated (cat-child appears only once)
        const uniqueIds = [...new Set(ids)];
        expect(ids.length).toBe(uniqueIds.length);
      });
    });

    describe("payeeIds filter", () => {
      it("applies payeeIds filter when provided", async () => {
        await service.getSummary(
          userId,
          undefined,
          undefined,
          undefined,
          undefined,
          ["payee-1", "payee-2"],
        );

        expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
          "transaction.payeeId = ANY(:payeeFilterInclude)",
          { payeeFilterInclude: ["payee-1", "payee-2"] },
        );
      });

      it("hides excluded payees but keeps rows with no payee", async () => {
        await service.getSummary(
          userId,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          { excludePayeeIds: ["payee-3"] },
        );

        expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
          "(transaction.payeeId IS NULL OR transaction.payeeId <> ALL(:payeeFilterExclude))",
          { payeeFilterExclude: ["payee-3"] },
        );
      });

      it("does not apply payeeIds filter when empty", async () => {
        await service.getSummary(
          userId,
          undefined,
          undefined,
          undefined,
          undefined,
          [],
        );

        expect(mockQueryBuilder.andWhere).not.toHaveBeenCalledWith(
          "transaction.payeeId = ANY(:payeeFilterInclude)",
          expect.anything(),
        );
      });
    });

    describe("search filter", () => {
      it("applies search filter with ILIKE pattern", async () => {
        await service.getSummary(
          userId,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          "grocery",
        );

        expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
          ...expectedSearch("grocery", {
            transaction: "transaction",
            splits: "splits",
          }),
        );
      });

      it("trims whitespace from search term", async () => {
        await service.getSummary(
          userId,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          "  coffee  ",
        );

        expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
          ...expectedSearch("coffee", {
            transaction: "transaction",
            splits: "splits",
          }),
        );
      });

      it("joins splits table for search when no categoryIds filter", async () => {
        await service.getSummary(
          userId,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          "test",
        );

        expect(mockQueryBuilder.leftJoin).toHaveBeenCalledWith(
          "transaction.splits",
          "splits",
        );
      });

      it("does not re-join splits when categoryIds already caused a join", async () => {
        categoriesRepository.find.mockResolvedValue([
          { id: "cat-1", parentId: null },
        ]);

        await service.getSummary(
          userId,
          undefined,
          undefined,
          undefined,
          ["cat-1"],
          undefined,
          "test",
        );

        // splits join should only be called once (from the categoryIds handling)
        const splitsJoinCalls = mockQueryBuilder.leftJoin.mock.calls.filter(
          (call: unknown[]) =>
            call[0] === "transaction.splits" && call[1] === "splits",
        );
        expect(splitsJoinCalls.length).toBe(1);
      });

      it("does not apply search filter for empty string", async () => {
        await service.getSummary(
          userId,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          "",
        );

        expect(mockQueryBuilder.andWhere).not.toHaveBeenCalledWith(
          expect.stringContaining("ILIKE"),
          expect.anything(),
        );
      });

      it("does not apply search filter for whitespace-only string", async () => {
        await service.getSummary(
          userId,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          "   ",
        );

        expect(mockQueryBuilder.andWhere).not.toHaveBeenCalledWith(
          expect.stringContaining("ILIKE"),
          expect.anything(),
        );
      });
    });

    describe("combined filters", () => {
      it("applies all filters simultaneously", async () => {
        categoriesRepository.find.mockResolvedValue([
          { id: "cat-1", parentId: null },
        ]);

        await service.getSummary(
          userId,
          ["acc-1"],
          "2026-01-01",
          "2026-12-31",
          ["cat-1"],
          ["payee-1"],
          "rent",
        );

        expect(mockQueryBuilder.where).toHaveBeenCalledWith(
          "transaction.userId = :analyticsScopeUserId",
          { analyticsScopeUserId: userId },
        );
        expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
          "transaction.accountId IN (:...accountIds)",
          { accountIds: ["acc-1"] },
        );
        expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
          "transaction.transactionDate >= :startDate",
          { startDate: "2026-01-01" },
        );
        expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
          "transaction.transactionDate <= :endDate",
          { endDate: "2026-12-31" },
        );
        expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
          "transaction.payeeId = ANY(:payeeFilterInclude)",
          { payeeFilterInclude: ["payee-1"] },
        );
        expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
          ...expectedSearch("rent", {
            transaction: "transaction",
            splits: "splits",
          }),
        );
      });

      it("handles only accountIds and date filters without categories", async () => {
        mockQueryBuilder.getRawMany.mockResolvedValue([
          {
            currencyCode: "CAD",
            totalIncome: "3000",
            totalExpenses: "2000",
            transactionCount: "40",
          },
        ]);

        const result = await service.getSummary(
          userId,
          ["acc-1", "acc-2"],
          "2026-06-01",
          "2026-06-30",
        );

        expect(result.totalIncome).toBe(3000);
        expect(result.totalExpenses).toBe(2000);
        expect(result.netCashFlow).toBe(1000);
        expect(result.transactionCount).toBe(40);
        expect(result.byCurrency.CAD.totalIncome).toBe(3000);
      });
    });

    describe("getCategoryIdsWithChildren (via getSummary)", () => {
      it("resolves a flat category with no children", async () => {
        categoriesRepository.find.mockResolvedValue([
          { id: "cat-1", parentId: null },
          { id: "cat-2", parentId: null },
        ]);

        await service.getSummary(userId, undefined, undefined, undefined, [
          "cat-1",
        ]);

        expect(mockQueryBuilder.where).toHaveBeenCalledWith(
          "transaction.categoryId = ANY(:summaryCategoryIds)",
          { summaryCategoryIds: ["cat-1"] },
        );
      });

      it("resolves a category with deeply nested children", async () => {
        categoriesRepository.find.mockResolvedValue([
          { id: "root", parentId: null },
          { id: "child-1", parentId: "root" },
          { id: "child-2", parentId: "root" },
          { id: "grandchild-1", parentId: "child-1" },
          { id: "great-grandchild", parentId: "grandchild-1" },
        ]);

        await service.getSummary(userId, undefined, undefined, undefined, [
          "root",
        ]);

        expect(mockQueryBuilder.where).toHaveBeenCalledWith(
          "transaction.categoryId = ANY(:summaryCategoryIds)",
          {
            summaryCategoryIds: expect.arrayContaining([
              "root",
              "child-1",
              "child-2",
              "grandchild-1",
              "great-grandchild",
            ]),
          },
        );
      });

      it("resolves multiple independent categories with their children", async () => {
        categoriesRepository.find.mockResolvedValue([
          { id: "cat-a", parentId: null },
          { id: "cat-a-child", parentId: "cat-a" },
          { id: "cat-b", parentId: null },
          { id: "cat-b-child", parentId: "cat-b" },
        ]);

        await service.getSummary(userId, undefined, undefined, undefined, [
          "cat-a",
          "cat-b",
        ]);

        expect(mockQueryBuilder.where).toHaveBeenCalledWith(
          "transaction.categoryId = ANY(:summaryCategoryIds)",
          {
            summaryCategoryIds: expect.arrayContaining([
              "cat-a",
              "cat-a-child",
              "cat-b",
              "cat-b-child",
            ]),
          },
        );
      });

      it("does not include unrelated categories in resolution", async () => {
        categoriesRepository.find.mockResolvedValue([
          { id: "cat-1", parentId: null },
          { id: "cat-1-child", parentId: "cat-1" },
          { id: "cat-2", parentId: null },
          { id: "cat-2-child", parentId: "cat-2" },
        ]);

        await service.getSummary(userId, undefined, undefined, undefined, [
          "cat-1",
        ]);

        const whereCall = mockQueryBuilder.where.mock.calls.find(
          (call: unknown[]) =>
            typeof call[0] === "string" &&
            (call[0] as string).includes("summaryCategoryIds"),
        );
        const ids = (whereCall[1] as { summaryCategoryIds: string[] })
          .summaryCategoryIds;
        expect(ids).toContain("cat-1");
        expect(ids).toContain("cat-1-child");
        expect(ids).not.toContain("cat-2");
        expect(ids).not.toContain("cat-2-child");
      });
    });
  });

  describe("getTransfersByAccount", () => {
    it("filters to transfer rows in the requested date range", async () => {
      mockQueryBuilder.getRawMany.mockResolvedValue([]);

      await service.getTransfersByAccount(userId, "2026-01-01", "2026-01-31");

      expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
        "((splits.id IS NULL AND transaction.isTransfer = true) OR splits.transferAccountId IS NOT NULL)",
      );
      expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
        "transaction.transactionDate >= :startDate",
        { startDate: "2026-01-01" },
      );
      expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
        "transaction.transactionDate <= :endDate",
        { endDate: "2026-01-31" },
      );
      expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
        "(transaction.status IS NULL OR transaction.status != :balanceAffectingVoid)",
        { balanceAffectingVoid: "VOID" },
      );
      expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
        "transaction.parentTransactionId IS NULL",
      );
    });

    it("counts each account's provisional legs, and in the total only those that converted", async () => {
      const rows = (eurDay: string | null) => [
        {
          accountId: "acc-usd",
          accountName: "US Chequing",
          currencyCode: "USD",
          inbound: "0",
          outbound: "100",
          count: "1",
          provisionalCount: "0",
        },
        {
          accountId: "acc-eur",
          accountName: "Euro Savings",
          currencyCode: "EUR",
          inbound: "80",
          outbound: "0",
          count: "1",
          provisionalCount: "1",
          fx_day: eurDay,
        },
      ];
      mockQueryBuilder.getRawMany.mockResolvedValue(rows("2026-01-15"));
      managerMock.query.mockResolvedValue([
        storedRate("EUR", "USD", 1.25, "2026-01-10"),
      ]);

      const result = await service.getTransfersByAccount(
        userId,
        "2026-01-01",
        "2026-01-31",
      );

      expect(mockQueryBuilder.addSelect).toHaveBeenCalledWith(
        "COUNT(DISTINCT transaction.id) FILTER (WHERE splits.id IS NULL AND transaction.amountIsProvisional = true)",
        "provisionalCount",
      );
      // Accounts come back sorted by name: Euro Savings, then US Chequing.
      expect(result.accounts.map((a) => a.provisionalCount)).toEqual([1, 0]);
      expect(result.provisionalCount).toBe(1);

      // Deliberate change (docs/specs/provisional-amounts.md section 8): with
      // no EUR->USD rate the EUR row is outside the subtotal and its count.
      managerMock.query.mockReset();
      managerMock.query.mockResolvedValue([]);
      const unconverted = await service.getTransfersByAccount(
        userId,
        "2026-01-01",
        "2026-01-31",
      );
      expect(unconverted.accounts.map((a) => a.provisionalCount)).toEqual([
        1, 0,
      ]);
      expect(unconverted.provisionalCount).toBe(0);
      expect(unconverted.fxComplete).toBe(false);
    });

    it("aggregates inbound, outbound, net, and count per account", async () => {
      mockQueryBuilder.getRawMany.mockResolvedValue([
        {
          accountId: "acc-chequing",
          accountName: "Chequing",
          currencyCode: "USD",
          inbound: "0",
          outbound: "1500",
          count: "3",
        },
        {
          accountId: "acc-savings",
          accountName: "Savings",
          currencyCode: "USD",
          inbound: "1500",
          outbound: "0",
          count: "3",
        },
      ]);

      const result = await service.getTransfersByAccount(
        userId,
        "2026-01-01",
        "2026-01-31",
      );

      expect(result.accounts).toHaveLength(2);
      expect(result.accounts[0]).toMatchObject({
        accountId: "acc-chequing",
        accountName: "Chequing",
        currency: "USD",
        inbound: 0,
        outbound: 1500,
        net: -1500,
        transferCount: 3,
      });
      expect(result.totalInbound).toBe(1500);
      expect(result.totalOutbound).toBe(1500);
      expect(result.transferCount).toBe(6);
    });

    it("keeps a BTC wallet's transfers at its eight places (INV-MONEY-001)", async () => {
      mockQueryBuilder.getRawMany.mockResolvedValue([
        {
          accountId: "acc-wallet",
          accountName: "Wallet",
          currencyCode: "BTC",
          inbound: "0.01249993",
          outbound: "0.00502500",
          count: "2",
        },
      ]);

      const result = await service.getTransfersByAccount(
        userId,
        "2026-01-01",
        "2026-01-31",
      );

      // At the fiat four places the inbound read 0.0125 and the outbound 0.005.
      expect(result.accounts[0]).toMatchObject({
        currency: "BTC",
        inbound: 0.01249993,
        outbound: 0.005025,
        net: 0.00747493,
      });
      // Deliberate change: a BTC wallet with no BTC->USD rate has no converted
      // total (it was the raw BTC sum); the native figures stay on the row.
      expect(result.totalInbound).toBeNull();
      expect(result.totalOutbound).toBeNull();
      expect(result.fxComplete).toBe(false);
      expect(result.missingRatePairs).toEqual(["BTC->USD"]);
    });

    it("converts the rollup per row into the default currency, or withholds it with the known subtotal and the gap", async () => {
      // USD reporting (no preference row); EUR has a rate, GBP has none.
      const raw = (
        accountId: string,
        currencyCode: string,
        inbound: string,
        outbound: string,
        extra: Record<string, unknown> = {},
      ) => ({
        accountId,
        accountName: accountId,
        currencyCode,
        inbound,
        outbound,
        count: "1",
        ...(currencyCode === "USD" ? {} : { fx_day: "2026-01-15" }),
        ...extra,
      });
      const answer = () =>
        managerMock.query.mockResolvedValue([
          storedRate("EUR", "USD", 1.25, "2026-01-10"),
        ]);

      answer();
      mockQueryBuilder.getRawMany.mockResolvedValue([
        raw("a-usd", "USD", "100", "0"),
        raw("a-eur", "EUR", "80", "40"),
      ]);
      const complete = await service.getTransfersByAccount(
        userId,
        "2026-01-01",
        "2026-01-31",
      );
      expect(complete).toMatchObject({
        totalInbound: 200,
        totalOutbound: 50,
        knownInboundSubtotal: 200,
        knownOutboundSubtotal: 50,
        totalsCurrency: "USD",
        fxComplete: true,
        missingRatePairs: [],
      });
      // Per-account rows stay in their own currency.
      expect(
        complete.accounts.find((a) => a.accountId === "a-eur"),
      ).toMatchObject({ currency: "EUR", inbound: 80, outbound: 40 });

      // A row carrying its own rate converts at it, not at the market rate
      // (INV-FX-002): 100 EUR settled at 2 EUR per USD is 50 USD.
      managerMock.query.mockReset();
      answer();
      mockQueryBuilder.getRawMany.mockResolvedValue([
        raw("a-eur", "EUR", "100", "0", {
          fx_original_currency: "USD",
          fx_exchange_rate: "2.00000000",
        }),
      ]);
      const own = await service.getTransfersByAccount(
        userId,
        "2026-01-01",
        "2026-01-31",
      );
      expect(own.totalInbound).toBe(50);

      managerMock.query.mockReset();
      answer();
      mockQueryBuilder.getRawMany.mockResolvedValue([
        raw("a-usd", "USD", "100", "0"),
        raw("a-eur", "EUR", "80", "40"),
        raw("a-gbp", "GBP", "10", "5"),
      ]);
      const partial = await service.getTransfersByAccount(
        userId,
        "2026-01-01",
        "2026-01-31",
      );
      expect(partial).toMatchObject({
        totalInbound: null,
        totalOutbound: null,
        knownInboundSubtotal: 200,
        knownOutboundSubtotal: 50,
        totalsCurrency: "USD",
        fxComplete: false,
        missingRatePairs: ["GBP->USD"],
      });
    });

    it("reads the rollup totals at the default currency's places (BTC 8, JPY 0)", async () => {
      const row = {
        accountId: "a-eur",
        accountName: "a-eur",
        currencyCode: "EUR",
        inbound: "1",
        outbound: "0",
        count: "1",
        fx_day: "2026-01-15",
      };
      mockQueryBuilder.getRawMany.mockResolvedValue([row]);

      // 1 EUR at 0.00001234567 BTC per EUR keeps eight places in BTC.
      userPreferenceRepository.findOne.mockResolvedValue({
        defaultCurrency: "BTC",
      });
      managerMock.query.mockResolvedValue([
        storedRate("EUR", "BTC", 0.00001234567, "2026-01-10"),
      ]);
      const btc = await service.getTransfersByAccount(
        userId,
        "2026-01-01",
        "2026-01-31",
      );
      expect(btc.totalsCurrency).toBe("BTC");
      expect(btc.totalInbound).toBe(0.00001235);

      // 1 EUR at 157.4 JPY per EUR is whole yen.
      userPreferenceRepository.findOne.mockResolvedValue({
        defaultCurrency: "JPY",
      });
      managerMock.query.mockReset();
      managerMock.query.mockResolvedValue([
        storedRate("EUR", "JPY", 157.4, "2026-01-10"),
      ]);
      const jpy = await service.getTransfersByAccount(
        userId,
        "2026-01-01",
        "2026-01-31",
      );
      expect(jpy.totalInbound).toBe(157);
    });

    it("selects the account id for deep-links and maps a missing id to null", async () => {
      mockQueryBuilder.getRawMany.mockResolvedValue([
        {
          accountName: "Orphaned",
          currencyCode: "USD",
          inbound: "100",
          outbound: "0",
          count: "4",
        },
      ]);

      const result = await service.getTransfersByAccount(
        userId,
        "2026-01-01",
        "2026-01-31",
      );

      expect(mockQueryBuilder.addSelect).toHaveBeenCalledWith(
        "summaryAccount.id",
        "accountId",
      );
      expect(result.accounts[0].accountId).toBeNull();
    });

    it("applies accountIds filter when provided", async () => {
      mockQueryBuilder.getRawMany.mockResolvedValue([]);

      await service.getTransfersByAccount(userId, "2026-01-01", "2026-01-31", [
        "acc-1",
        "acc-2",
      ]);

      expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
        "transaction.accountId IN (:...accountIds)",
        { accountIds: ["acc-1", "acc-2"] },
      );
    });

    it("merges split transfer lines per account and currency", async () => {
      mockQueryBuilder.getRawMany.mockResolvedValue([
        {
          accountId: "acc-1",
          accountName: "Chequing",
          currencyCode: "USD",
          inbound: "0",
          outbound: "100",
          count: "1",
        },
        {
          accountId: "acc-1",
          accountName: "Chequing",
          currencyCode: "USD",
          inbound: "5.25",
          outbound: "100",
          count: "1",
        },
        {
          accountId: "acc-2",
          accountName: "Mortgage",
          currencyCode: "USD",
          inbound: "0",
          outbound: "40",
          count: "2",
        },
      ]);

      const result = await service.getTransfersByAccount(
        userId,
        "2026-01-01",
        "2026-01-31",
        ["acc-1", "acc-2"],
      );

      expect(result.accounts).toEqual([
        expect.objectContaining({
          accountId: "acc-1",
          inbound: 5.25,
          outbound: 200,
          transferCount: 2,
        }),
        expect.objectContaining({
          accountId: "acc-2",
          outbound: 40,
          transferCount: 2,
        }),
      ]);
      expect(result.totalOutbound).toBe(240);
      expect(result.transferCount).toBe(4);
    });

    it("returns zeroed totals when there are no transfers", async () => {
      mockQueryBuilder.getRawMany.mockResolvedValue([]);

      const result = await service.getTransfersByAccount(
        userId,
        "2026-01-01",
        "2026-01-31",
      );

      expect(result.accounts).toEqual([]);
      expect(result.totalInbound).toBe(0);
      expect(result.totalOutbound).toBe(0);
      expect(result.transferCount).toBe(0);
    });
  });

  describe("getMonthlyTotals", () => {
    // The default reporting currency of these specs is USD (no preference row).
    const usdDay = (month: string, txDate: string) => ({
      month,
      currencyCode: "USD",
      txDate,
    });

    it("returns empty array when no transactions exist", async () => {
      mockQueryBuilder.getRawMany.mockResolvedValue([]);

      const result = await service.getMonthlyTotals(userId);

      expect(result).toEqual([]);
    });

    it("adds a category's investment postings to their months when asked (spec 9.4)", async () => {
      mockQueryBuilder.getRawMany.mockResolvedValue([
        { ...usdDay("2025-01", "2025-01-10"), total: "-100", count: "1" },
      ]);
      postingReads = [
        [
          {
            ...usdDay("2025-01", "2025-01-15"),
            total: "-20.3",
            count: 0,
            splitIds: ["inv-1"],
          },
          {
            ...usdDay("2025-02", "2025-02-15"),
            total: "-4.95",
            count: 0,
            splitIds: ["inv-2"],
          },
        ],
      ];

      const result = await service.getMonthlyTotals(
        userId,
        undefined,
        undefined,
        undefined,
        ["cat-fees"],
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        { withInvestmentPostings: true },
      );

      expect(result).toEqual([
        expect.objectContaining({ month: "2025-01", total: -120.3, count: 2 }),
        expect.objectContaining({ month: "2025-02", total: -4.95, count: 1 }),
      ]);
    });

    it("returns monthly totals sorted by month", async () => {
      mockQueryBuilder.getRawMany.mockResolvedValue([
        { ...usdDay("2025-01", "2025-01-10"), total: "-500.50", count: "10" },
        { ...usdDay("2025-02", "2025-02-10"), total: "-300.25", count: "8" },
        { ...usdDay("2025-03", "2025-03-10"), total: "200.00", count: "5" },
      ]);

      const result = await service.getMonthlyTotals(userId);

      expect(result).toEqual([
        {
          month: "2025-01",
          currency: "USD",
          total: -500.5,
          count: 10,
          provisionalCount: 0,
        },
        {
          month: "2025-02",
          currency: "USD",
          total: -300.25,
          count: 8,
          provisionalCount: 0,
        },
        {
          month: "2025-03",
          currency: "USD",
          total: 200,
          count: 5,
          provisionalCount: 0,
        },
      ]);
    });

    it("counts a split once across the parts its lines sit in", async () => {
      mockQueryBuilder.getRawMany.mockResolvedValue([
        {
          ...usdDay("2025-01", "2025-01-10"),
          total: "-60",
          count: "2",
          splitIds: ["split-1"],
        },
        {
          ...usdDay("2025-01", "2025-01-10"),
          total: "-100",
          count: "0",
          splitIds: ["split-1", "split-2"],
        },
        {
          ...usdDay("2025-02", "2025-02-10"),
          total: "-40",
          count: "1",
          splitIds: null,
        },
      ]);

      const result = await service.getMonthlyTotals(userId);

      expect(result).toEqual([
        {
          month: "2025-01",
          currency: "USD",
          total: -160,
          count: 4,
          provisionalCount: 0,
        },
        {
          month: "2025-02",
          currency: "USD",
          total: -40,
          count: 1,
          provisionalCount: 0,
        },
      ]);
    });

    it("rounds totals to storage precision (four decimal places)", async () => {
      mockQueryBuilder.getRawMany.mockResolvedValue([
        { ...usdDay("2025-01", "2025-01-10"), total: "-123.456", count: "3" },
      ]);

      const result = await service.getMonthlyTotals(userId);

      expect(result[0].total).toBe(-123.456);
    });

    it("handles null values in raw query results", async () => {
      mockQueryBuilder.getRawMany.mockResolvedValue([
        { ...usdDay("2025-01", "2025-01-10"), total: null, count: null },
      ]);

      const result = await service.getMonthlyTotals(userId);

      expect(result[0]).toEqual({
        month: "2025-01",
        currency: "USD",
        total: 0,
        count: 0,
        provisionalCount: 0,
      });
    });

    it("converts each currency at its own date instead of adding them", async () => {
      managerMock.query.mockResolvedValue([
        storedRate("EUR", "USD", 2, "2025-01-01"),
      ]);
      mockQueryBuilder.getRawMany.mockResolvedValue([
        { ...usdDay("2025-01", "2025-01-10"), total: "-10", count: "1" },
        {
          month: "2025-01",
          currencyCode: "EUR",
          txDate: "2025-01-12",
          total: "-5",
          count: "1",
        },
      ]);

      const result = await service.getMonthlyTotals(userId);

      expect(result).toEqual([
        {
          month: "2025-01",
          currency: "USD",
          total: -20,
          count: 2,
          provisionalCount: 0,
        },
      ]);
    });

    it("withholds the total of a month with an unconvertible currency", async () => {
      mockQueryBuilder.getRawMany.mockResolvedValue([
        { ...usdDay("2025-01", "2025-01-10"), total: "-10", count: "1" },
        {
          month: "2025-01",
          currencyCode: "EUR",
          txDate: "2025-01-12",
          total: "-5",
          count: "1",
        },
      ]);

      const result = await service.getMonthlyTotals(userId);

      expect(result).toEqual([
        {
          month: "2025-01",
          currency: "USD",
          total: null,
          knownSubtotal: -10,
          count: 2,
          provisionalCount: 0,
        },
      ]);
    });

    it("keeps a single-currency result in that currency, unconverted", async () => {
      mockQueryBuilder.getRawMany.mockResolvedValue([
        {
          month: "2025-01",
          currencyCode: "EUR",
          txDate: "2025-01-12",
          total: "-5",
          count: "1",
        },
      ]);

      const result = await service.getMonthlyTotals(userId);

      expect(result).toEqual([
        {
          month: "2025-01",
          currency: "EUR",
          total: -5,
          count: 1,
          provisionalCount: 0,
        },
      ]);
    });

    it("converts a part at its own rate, reading no rate history (INV-FX-002)", async () => {
      userPreferenceRepository.findOne.mockResolvedValue({
        defaultCurrency: "EUR",
      });
      // USD 125 settled at 1.25 USD per EUR: EUR 100, whatever the market said.
      mockQueryBuilder.getRawMany.mockResolvedValue([
        {
          month: "2025-12",
          currencyCode: "EUR",
          txDate: "2025-12-02",
          total: "-50",
          count: "1",
        },
        {
          month: "2025-12",
          currencyCode: "USD",
          txDate: "2025-12-31",
          fx_original_currency: "EUR",
          fx_exchange_rate: "1.25000000",
          total: "-125",
          count: "1",
        },
      ]);

      const result = await service.getMonthlyTotals(userId);

      expect(result).toEqual([
        {
          month: "2025-12",
          currency: "EUR",
          total: -150,
          count: 2,
          provisionalCount: 0,
        },
      ]);
      expect(mockQueryBuilder.addGroupBy).toHaveBeenCalledWith(
        "fx_exchange_rate",
      );
      expect(managerMock.query).not.toHaveBeenCalled();
    });

    it("counts a month's provisional legs over the parts that converted (design section 8)", async () => {
      mockQueryBuilder.getRawMany.mockResolvedValue([
        {
          ...usdDay("2025-01", "2025-01-10"),
          total: "80",
          count: "1",
          provisionalCount: "1",
        },
        // No EUR rate on file: this part is outside January's known subtotal.
        {
          month: "2025-01",
          currencyCode: "EUR",
          txDate: "2025-01-12",
          total: "-5",
          count: "1",
          provisionalCount: "1",
        },
        {
          ...usdDay("2025-02", "2025-02-10"),
          total: "-40",
          count: "1",
        },
      ]);

      const result = await service.getMonthlyTotals(userId);

      expect(mockQueryBuilder.addSelect).toHaveBeenCalledWith(
        "COUNT(DISTINCT transaction.id) FILTER (WHERE splits.id IS NULL AND transaction.amountIsProvisional = true)",
        "provisionalCount",
      );
      expect(
        result.map((r) => [
          r.month,
          r.knownSubtotal ?? r.total,
          r.provisionalCount,
        ]),
      ).toEqual([
        ["2025-01", 80, 1],
        ["2025-02", -40, 0],
      ]);
    });

    it("leaves voided rows and legacy split children out of the monthly totals", async () => {
      await service.getMonthlyTotals(userId);

      expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
        "(transaction.status IS NULL OR transaction.status != :balanceAffectingVoid)",
        { balanceAffectingVoid: "VOID" },
      );
      expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
        "transaction.parentTransactionId IS NULL",
      );
    });

    it("always filters by userId", async () => {
      await service.getMonthlyTotals(userId);

      expect(mockQueryBuilder.where).toHaveBeenCalledWith(
        "transaction.userId = :analyticsScopeUserId",
        { analyticsScopeUserId: userId },
      );
    });

    it("widens the ownership predicate by the authorized joint ids", async () => {
      await service.getMonthlyTotals(
        userId,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        ["acc-joint-1"],
      );

      expect(mockQueryBuilder.orWhere).toHaveBeenCalledWith(
        "transaction.accountId IN (:...analyticsScopeJointIds)",
        { analyticsScopeJointIds: ["acc-joint-1"] },
      );
    });

    it("groups by month and orders ascending", async () => {
      await service.getMonthlyTotals(userId);

      expect(mockQueryBuilder.groupBy).toHaveBeenCalledWith("month");
      expect(mockQueryBuilder.orderBy).toHaveBeenCalledWith("month", "ASC");
    });

    it("excludes investment brokerage accounts", async () => {
      await service.getMonthlyTotals(userId);

      expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
        "(summaryAccount.accountSubType IS NULL OR summaryAccount.accountSubType != 'INVESTMENT_BROKERAGE')",
      );
    });

    it("reads a split's transfer line at its counterpart row, beside whole legs", async () => {
      await requestContextStorage.run({ userId }, () =>
        service.getMonthlyTotals(userId),
      );

      const transferRate = mockQueryBuilder.addSelect.mock.calls.find(
        ([, alias]) => alias === "fx_transfer_rate",
      );
      expect(transferRate?.[0]).toContain("COALESCE(");
      expect(transferRate?.[0]).toContain(
        '"splits".transfer_account_id IS NOT NULL',
      );
      expect(transferRate?.[0]).toContain('"transaction".is_transfer');
    });

    it("keeps whole transfers and a split's transfer lines", async () => {
      await service.getMonthlyTotals(userId);

      // Whole transfer transactions are still counted.
      expect(mockQueryBuilder.andWhere).not.toHaveBeenCalledWith(
        "transaction.isTransfer = false",
      );
      // So is a split's transfer line, the outgoing side of a transfer whose
      // incoming row the chart counts (issue #2337).
      expect(mockQueryBuilder.andWhere).not.toHaveBeenCalledWith(
        "(splits.transferAccountId IS NULL OR splits.id IS NULL)",
      );
    });

    it("applies accountIds filter when provided", async () => {
      await service.getMonthlyTotals(userId, ["acc-1", "acc-2"]);

      expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
        "transaction.accountId IN (:...accountIds)",
        { accountIds: ["acc-1", "acc-2"] },
      );
    });

    it("applies date range filters when provided", async () => {
      await service.getMonthlyTotals(
        userId,
        undefined,
        "2025-01-01",
        "2025-12-31",
      );

      expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
        "transaction.transactionDate >= :startDate",
        { startDate: "2025-01-01" },
      );
      expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
        "transaction.transactionDate <= :endDate",
        { endDate: "2025-12-31" },
      );
    });

    it("applies categoryIds filter with child resolution", async () => {
      categoriesRepository.find.mockResolvedValue([
        { id: "cat-1", parentId: null },
        { id: "cat-child", parentId: "cat-1" },
      ]);

      await service.getMonthlyTotals(userId, undefined, undefined, undefined, [
        "cat-1",
      ]);

      expect(mockQueryBuilder.where).toHaveBeenCalledWith(
        "transaction.categoryId = ANY(:summaryCategoryIds)",
        {
          summaryCategoryIds: expect.arrayContaining(["cat-1", "cat-child"]),
        },
      );
    });

    it("uses split-aware amounts when category filter joins splits", async () => {
      categoriesRepository.find.mockResolvedValue([
        { id: "cat-1", parentId: null },
      ]);

      await service.getMonthlyTotals(userId, undefined, undefined, undefined, [
        "cat-1",
      ]);

      // Should use COALESCE(splits.amount, transaction.amount)
      expect(mockQueryBuilder.addSelect).toHaveBeenCalledWith(
        expect.stringContaining("COALESCE(splits.amount, transaction.amount)"),
        "total",
      );
      // Should count distinct transactions
      expect(mockQueryBuilder.addSelect).toHaveBeenCalledWith(
        expect.stringContaining("COUNT(DISTINCT transaction.id)"),
        "count",
      );
    });

    it("always uses split-aware amounts via the shared summary query", async () => {
      await service.getMonthlyTotals(userId);

      // The shared query always expands splits, so the per-month total uses
      // COALESCE(splits.amount, transaction.amount) even with no category
      // filter -- keeping the chart total consistent with the summary.
      expect(mockQueryBuilder.addSelect).toHaveBeenCalledWith(
        expect.stringContaining("COALESCE(splits.amount, transaction.amount)"),
        "total",
      );
    });

    it("applies payeeIds filter when provided", async () => {
      await service.getMonthlyTotals(
        userId,
        undefined,
        undefined,
        undefined,
        undefined,
        ["payee-1"],
      );

      expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
        "transaction.payeeId = ANY(:payeeFilterInclude)",
        { payeeFilterInclude: ["payee-1"] },
      );
    });

    it("applies search filter with ILIKE pattern", async () => {
      await service.getMonthlyTotals(
        userId,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        "grocery",
      );

      expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
        ...expectedSearch("grocery", {
          transaction: "transaction",
          splits: "splits",
        }),
      );
    });

    describe("tagIds filter", () => {
      it("tests both transaction tags and split tags when tagIds provided", async () => {
        await service.getMonthlyTotals(
          userId,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          ["tag-1"],
        );

        expect(mockQueryBuilder.leftJoin).toHaveBeenCalledWith(
          "transaction.splits",
          "splits",
        );
        expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
          expect.stringContaining("transaction_split_tags"),
          { summaryTagIds: ["tag-1"] },
        );
      });

      it("filters by tag on both transaction and split tags using OR", async () => {
        await service.getMonthlyTotals(
          userId,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          ["tag-1", "tag-2"],
        );

        expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
          expect.stringMatching(/EXISTS.*transaction_tags.* OR .*EXISTS/),
          { summaryTagIds: ["tag-1", "tag-2"] },
        );
      });

      it("uses split-aware amounts when tag filter is active", async () => {
        await service.getMonthlyTotals(
          userId,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          ["tag-1"],
        );

        expect(mockQueryBuilder.addSelect).toHaveBeenCalledWith(
          expect.stringContaining(
            "COALESCE(splits.amount, transaction.amount)",
          ),
          "total",
        );
        expect(mockQueryBuilder.addSelect).toHaveBeenCalledWith(
          expect.stringContaining("COUNT(DISTINCT transaction.id)"),
          "count",
        );
      });

      it("does not duplicate splits join when category filter already joined splits", async () => {
        categoriesRepository.find.mockResolvedValue([
          { id: "cat-1", parentId: null },
        ]);

        await service.getMonthlyTotals(
          userId,
          undefined,
          undefined,
          undefined,
          ["cat-1"],
          undefined,
          undefined,
          undefined,
          undefined,
          ["tag-1"],
        );

        const splitsJoinCalls = mockQueryBuilder.leftJoin.mock.calls.filter(
          (call: unknown[]) =>
            call[0] === "transaction.splits" && call[1] === "splits",
        );
        expect(splitsJoinCalls.length).toBe(1);
      });

      it("does not duplicate splits join when search filter already joined splits", async () => {
        await service.getMonthlyTotals(
          userId,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          "test",
          undefined,
          undefined,
          ["tag-1"],
        );

        const splitsJoinCalls = mockQueryBuilder.leftJoin.mock.calls.filter(
          (call: unknown[]) =>
            call[0] === "transaction.splits" && call[1] === "splits",
        );
        expect(splitsJoinCalls.length).toBe(1);
      });

      it("does not apply tag filter when tagIds is empty", async () => {
        await service.getMonthlyTotals(
          userId,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          [],
        );

        expect(
          mockQueryBuilder.andWhere.mock.calls.some(
            ([c]: unknown[]) =>
              typeof c === "string" && c.includes("transaction_tags"),
          ),
        ).toBe(false);
      });

      it("does not apply tag filter when tagIds is undefined", async () => {
        await service.getMonthlyTotals(userId);

        expect(
          mockQueryBuilder.andWhere.mock.calls.some(
            ([c]: unknown[]) =>
              typeof c === "string" && c.includes("transaction_tags"),
          ),
        ).toBe(false);
      });
    });
  });

  describe("amount range filter", () => {
    describe("getSummary", () => {
      it("applies amountFrom filter when provided", async () => {
        await service.getSummary(
          userId,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          -100.5,
        );

        expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
          "transaction.amount >= :amountFrom",
          { amountFrom: -100.5 },
        );
      });

      it("applies amountTo filter when provided", async () => {
        await service.getSummary(
          userId,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          500.25,
        );

        expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
          "transaction.amount <= :amountTo",
          { amountTo: 500.25 },
        );
      });

      it("applies both amountFrom and amountTo when provided", async () => {
        await service.getSummary(
          userId,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          10,
          200,
        );

        expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
          "transaction.amount >= :amountFrom",
          { amountFrom: 10 },
        );
        expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
          "transaction.amount <= :amountTo",
          { amountTo: 200 },
        );
      });

      it("does not apply amount filters when not provided", async () => {
        await service.getSummary(userId);

        expect(mockQueryBuilder.andWhere).not.toHaveBeenCalledWith(
          "transaction.amount >= :amountFrom",
          expect.anything(),
        );
        expect(mockQueryBuilder.andWhere).not.toHaveBeenCalledWith(
          "transaction.amount <= :amountTo",
          expect.anything(),
        );
      });
    });

    describe("getMonthlyTotals", () => {
      it("applies amountFrom filter when provided", async () => {
        await service.getMonthlyTotals(
          userId,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          -50,
        );

        expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
          "transaction.amount >= :amountFrom",
          { amountFrom: -50 },
        );
      });

      it("applies amountTo filter when provided", async () => {
        await service.getMonthlyTotals(
          userId,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          1000,
        );

        expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
          "transaction.amount <= :amountTo",
          { amountTo: 1000 },
        );
      });

      it("applies both amount filters together", async () => {
        await service.getMonthlyTotals(
          userId,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          -100,
          500,
        );

        expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
          "transaction.amount >= :amountFrom",
          { amountFrom: -100 },
        );
        expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
          "transaction.amount <= :amountTo",
          { amountTo: 500 },
        );
      });

      it("does not apply amount filters when not provided", async () => {
        await service.getMonthlyTotals(userId);

        expect(mockQueryBuilder.andWhere).not.toHaveBeenCalledWith(
          "transaction.amount >= :amountFrom",
          expect.anything(),
        );
        expect(mockQueryBuilder.andWhere).not.toHaveBeenCalledWith(
          "transaction.amount <= :amountTo",
          expect.anything(),
        );
      });
    });
  });

  // INV-REPORT-006: a figure drawn above the register describes the rows the
  // register lists, so each totals read takes the register's own filters.
  describe("the register's filters on the totals", () => {
    /** Each totals read of a category's figure, with its postings asked for. */
    const reads: ReadonlyArray<
      [string, (filters: RegisterTotalsFilters) => Promise<unknown>]
    > = [
      [
        "getSummary",
        (filters) =>
          service.getSummary(
            userId,
            undefined,
            undefined,
            undefined,
            ["cat-fees"],
            undefined,
            undefined,
            undefined,
            undefined,
            undefined,
            undefined,
            undefined,
            undefined,
            { withInvestmentPostings: true, ...filters },
          ),
      ],
      [
        "getMonthlyTotals",
        (filters) =>
          service.getMonthlyTotals(
            userId,
            undefined,
            undefined,
            undefined,
            ["cat-fees"],
            undefined,
            undefined,
            undefined,
            undefined,
            undefined,
            undefined,
            undefined,
            { withInvestmentPostings: true, ...filters },
          ),
      ],
      [
        "getGroupedTotals",
        (filters) =>
          service.getGroupedTotals(userId, {
            groupBy: "category",
            categoryIds: ["cat-fees"],
            ...filters,
          }),
      ],
    ];
    const tagKeyBreakdown = (filters: RegisterTotalsFilters) =>
      service.getTransactionBreakdownByTagKey(userId, "country", {
        categoryIds: ["cat-fees"],
        ...filters,
      });

    const conditions = () =>
      mockQueryBuilder.andWhere.mock.calls.filter(
        ([sql]) => typeof sql === "string",
      );
    const postingReadCount = () =>
      postingQuery.mock.calls.filter(([text]) =>
        String(text).includes("investment_transaction_charges"),
      ).length;

    const ROW_FILTERS: ReadonlyArray<[string, RegisterTotalsFilters]> = [
      ["a status", { statuses: [TransactionStatus.CLEARED] }],
      ["an entry currency", { originalCurrencyCodes: ["USD"] }],
      ["with attachments", { hasAttachments: true }],
      ["without attachments", { hasAttachments: false }],
      ["a tag key", { tagKeyFilter: { key: "trip", op: "hasValue" } }],
    ];

    it.each([
      ...reads,
      ["getTransactionBreakdownByTagKey", tagKeyBreakdown],
    ] as typeof reads)(
      "%s applies the listing's own row predicate, VOID rows still out",
      async (_name, read) => {
        const filters: RegisterRowNarrowing = {
          statuses: [TransactionStatus.CLEARED, TransactionStatus.VOID],
          originalCurrencyCodes: ["USD"],
          hasAttachments: false,
          tagKeyFilter: { key: "trip", op: "contains", value: "rome" },
        };
        const listing = { andWhere: jest.fn() };
        applyRegisterRowNarrowing(
          listing as unknown as SelectQueryBuilder<Transaction>,
          "transaction",
          filters,
          "totals",
        );
        expect(listing.andWhere).toHaveBeenCalledTimes(4);

        await read(filters);

        expect(conditions()).toEqual(
          expect.arrayContaining(listing.andWhere.mock.calls),
        );
        expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
          "(transaction.status IS NULL OR transaction.status != :balanceAffectingVoid)",
          { balanceAffectingVoid: TransactionStatus.VOID },
        );
      },
    );

    it.each(reads)(
      "%s asks for no more than before when none of them is set",
      async (_name, read) => {
        await read({});
        const before = conditions();
        mockQueryBuilder.andWhere.mockClear();
        await read({
          statuses: undefined,
          originalCurrencyCodes: undefined,
          hasAttachments: undefined,
          tagKeyFilter: undefined,
          amountDirection: undefined,
        });

        expect(conditions()).toEqual(before);
        expect(
          before.filter(([sql]) =>
            /totals|attachments|ABS\(/.test(String(sql)),
          ),
        ).toEqual([]);
        expect(postingReadCount()).toBe(2);
      },
    );

    // An investment charge is no row of the register, so it has no status,
    // entry currency, attachment or tag to match.
    it.each(
      reads.flatMap(([name, read]) =>
        ROW_FILTERS.map(
          ([label, filters]) => [name, label, read, filters] as const,
        ),
      ),
    )(
      "%s adds no investment posting under a filter on %s",
      async (_name, _label, read, filters) => {
        await read(filters);
        expect(postingReadCount()).toBe(0);
      },
    );

    it.each(reads)(
      "%s adds no investment posting under in or out alone, and keeps them under any",
      async (_name, read) => {
        await read({ amountDirection: "in" });
        await read({ amountDirection: "out" });
        expect(postingReadCount()).toBe(0);

        await read({ amountDirection: "any" });
        expect(postingReadCount()).toBe(1);
      },
    );

    it.each([
      ["any", []],
      ["in", ["COALESCE(splits.amount, transaction.amount) > 0"]],
      ["out", ["COALESCE(splits.amount, transaction.amount) < 0"]],
    ] as const)(
      "bounds the size of the shown line under %s, as the register does",
      async (amountDirection, sign) => {
        await service.getGroupedTotals(userId, {
          groupBy: "payee",
          categoryIds: ["cat-fees"],
          amountFrom: 20,
          amountTo: 30,
          amountDirection,
        });

        const line = "COALESCE(splits.amount, transaction.amount)";
        expect(
          conditions().filter(([sql]) => String(sql).includes(line)),
        ).toEqual([
          [`ABS(${line}) >= :amountFrom`, { amountFrom: 20 }],
          [`ABS(${line}) <= :amountTo`, { amountTo: 30 }],
          ...sign.map((sql) => [sql]),
        ]);
      },
    );
  });

  describe("resolveLlmCategoryIds", () => {
    const food = { id: "id-food", name: "Food", parentId: null };
    const dining = { id: "id-dining", name: "Dining Out", parentId: "id-food" };
    const groceries = {
      id: "id-groceries",
      name: "Groceries",
      parentId: "id-food",
    };
    const rent = { id: "id-rent", name: "Rent", parentId: null };
    const allCategories = [food, dining, groceries, rent];

    beforeEach(() => {
      // resolveLlmCategoryIds calls categoriesRepository.find twice:
      // once for the lookup index, once via getAllCategoryIdsWithChildren.
      categoriesRepository.find.mockResolvedValue(allCategories);
    });

    it("returns empty result for empty input", async () => {
      const result = await service.resolveLlmCategoryIds(userId, []);
      expect(result).toEqual({
        categoryIds: [],
        unresolved: [],
        suggestions: [],
      });
    });

    it("matches an exact category name and expands to descendants", async () => {
      const result = await service.resolveLlmCategoryIds(userId, ["Food"]);
      expect(result.unresolved).toEqual([]);
      // Food expands to itself + Dining Out + Groceries
      expect(result.categoryIds).toEqual(
        expect.arrayContaining(["id-food", "id-dining", "id-groceries"]),
      );
      expect(result.categoryIds).not.toContain("id-rent");
    });

    it("matches Parent: Child notation for a subcategory", async () => {
      const result = await service.resolveLlmCategoryIds(userId, [
        "Food: Dining Out",
      ]);
      expect(result.unresolved).toEqual([]);
      expect(result.categoryIds).toContain("id-dining");
      // Should not include sibling subcategories of Food
      expect(result.categoryIds).not.toContain("id-groceries");
    });

    it("accepts alternate separators (/, >, ->)", async () => {
      for (const input of [
        "Food / Dining Out",
        "Food > Dining Out",
        "Food -> Dining Out",
      ]) {
        const result = await service.resolveLlmCategoryIds(userId, [input]);
        expect(result.unresolved).toEqual([]);
        expect(result.categoryIds).toContain("id-dining");
      }
    });

    it("is case-insensitive and tolerates extra whitespace", async () => {
      const result = await service.resolveLlmCategoryIds(userId, [
        "  food   :   DINING  out  ",
      ]);
      expect(result.unresolved).toEqual([]);
      expect(result.categoryIds).toContain("id-dining");
    });

    it("falls back to last segment when full Parent: Child key misses", async () => {
      // "Mystery: Dining Out" — parent doesn't exist but child does
      const result = await service.resolveLlmCategoryIds(userId, [
        "Mystery: Dining Out",
      ]);
      expect(result.unresolved).toEqual([]);
      expect(result.categoryIds).toContain("id-dining");
    });

    it("reports unknown categories in unresolved", async () => {
      const result = await service.resolveLlmCategoryIds(userId, [
        "Bogus",
        "Food",
      ]);
      expect(result.unresolved).toEqual(["Bogus"]);
      expect(result.categoryIds).toContain("id-food");
    });

    it("returns no IDs when nothing resolves", async () => {
      const result = await service.resolveLlmCategoryIds(userId, [
        "Bogus",
        "AlsoBogus",
      ]);
      expect(result.categoryIds).toEqual([]);
      expect(result.unresolved).toEqual(["Bogus", "AlsoBogus"]);
    });

    it("suggests the closest valid name for a near-miss", async () => {
      const result = await service.resolveLlmCategoryIds(userId, ["Grocries"]);
      expect(result.unresolved).toEqual(["Grocries"]);
      // Qualified, because that is what the model has to send back: a bare
      // leaf name is only usable when nothing else shares it.
      expect(result.suggestions).toContain("Food: Groceries");
    });

    it("returns no suggestions when every name resolves", async () => {
      const result = await service.resolveLlmCategoryIds(userId, ["Food"]);
      expect(result.suggestions).toEqual([]);
    });
  });

  describe("resolveLlmCategoryIdFor", () => {
    // INV-CATEGORY-001: a model's category lands where it fits, and a name
    // ambiguous among the categories asked is never guessed from another group.
    const savings = {
      id: "id-savings",
      name: "Savings",
      parentId: null,
      categoryType: "transfer",
    };
    const brokerage = {
      id: "id-brokerage",
      name: "Brokerage",
      parentId: null,
      categoryType: "transfer",
    };
    const savingsMove = {
      id: "id-savings-move",
      name: "Move",
      parentId: "id-savings",
      categoryType: "transfer",
    };
    const brokerageMove = {
      id: "id-brokerage-move",
      name: "Move",
      parentId: "id-brokerage",
      categoryType: "transfer",
    };
    const fees = {
      id: "id-fees",
      name: "Fees",
      parentId: null,
      categoryType: "expense",
    };
    const feesMove = {
      id: "id-fees-move",
      name: "Move",
      parentId: "id-fees",
      categoryType: "expense",
    };
    const refunds = {
      id: "id-refunds",
      name: "Refunds",
      parentId: null,
      categoryType: "income",
    };
    const refundsMove = {
      id: "id-refunds-move",
      name: "Move",
      parentId: "id-refunds",
      categoryType: "income",
    };
    const rent = {
      id: "id-rent",
      name: "Rent",
      parentId: null,
      categoryType: "expense",
    };
    const rentTransfer = {
      id: "id-rent-t",
      name: "Rent",
      parentId: null,
      categoryType: "transfer",
    };

    it("on a transfer, prefers the Transfer category a name names", async () => {
      categoriesRepository.find.mockResolvedValue([rent, rentTransfer]);
      await expect(
        service.resolveLlmCategoryIdFor(userId, "Rent", "transfer"),
      ).resolves.toBe("id-rent-t");
    });

    it("on a transfer, never resolves a name ambiguous among Transfer categories to another type's", async () => {
      categoriesRepository.find.mockResolvedValue([
        savings,
        brokerage,
        savingsMove,
        brokerageMove,
        fees,
        feesMove,
      ]);
      await expect(
        service.resolveLlmCategoryIdFor(userId, "Move", "transfer"),
      ).resolves.toBeNull();
    });

    it("on an ordinary row, never reports an ambiguous name as a Transfer category", async () => {
      categoriesRepository.find.mockResolvedValue([
        fees,
        feesMove,
        refunds,
        refundsMove,
        savings,
        savingsMove,
      ]);
      await expect(
        service.resolveLlmCategoryIdFor(userId, "Move", "category"),
      ).resolves.toBeNull();
    });

    it("on an ordinary row, refuses an exact Transfer path rather than a same-named Expense leaf", async () => {
      const transfersRoot = {
        id: "id-transfers",
        name: "Transfers",
        parentId: null,
        categoryType: "transfer",
      };
      const transferSavings = {
        id: "id-t-savings",
        name: "Savings",
        parentId: "id-transfers",
        categoryType: "transfer",
      };
      const banking = {
        id: "id-banking",
        name: "Banking",
        parentId: null,
        categoryType: "expense",
      };
      const bankingSavings = {
        id: "id-b-savings",
        name: "Savings",
        parentId: "id-banking",
        categoryType: "expense",
      };
      categoriesRepository.find.mockResolvedValue([
        transfersRoot,
        transferSavings,
        banking,
        bankingSavings,
      ]);
      await expect(
        service.resolveLlmCategoryIdFor(
          userId,
          "Transfers: Savings",
          "category",
        ),
      ).rejects.toThrow(/Transfer category/);
      // On a transfer, an exact Expense path is that category, not a
      // Transfer category of the same last segment.
      await expect(
        service.resolveLlmCategoryIdFor(userId, "Banking: Savings", "transfer"),
      ).resolves.toBe("id-b-savings");
      // A bare name both share is chosen by the row's type.
      await expect(
        service.resolveLlmCategoryIdFor(userId, "Savings", "transfer"),
      ).resolves.toBe("id-t-savings");
      await expect(
        service.resolveLlmCategoryIdFor(userId, "Savings", "category"),
      ).resolves.toBe("id-b-savings");
    });

    it("on an ordinary row, refuses a name that names only a Transfer category", async () => {
      categoriesRepository.find.mockResolvedValue([savings, fees]);
      await expect(
        service.resolveLlmCategoryIdFor(userId, "Savings", "category"),
      ).rejects.toThrow(/Transfer category/);
    });
  });

  describe("getLlmQueryTransactions", () => {
    it("returns summary fields without breakdown when groupBy is not set", async () => {
      mockQueryBuilder.getRawMany.mockResolvedValue([
        {
          currencyCode: "USD",
          totalIncome: "1000",
          totalExpenses: "200",
          transactionCount: "5",
        },
      ]);

      const result = await service.getLlmQueryTransactions(userId, {
        startDate: "2026-01-01",
        endDate: "2026-01-31",
      });

      expect(result.totalIncome).toBe(1000);
      expect(result.totalExpenses).toBe(200);
      expect(result.netCashFlow).toBe(800);
      expect(result.totalsCurrency).toBe("USD");
      expect(result.fxComplete).toBe(true);
      expect(result.missingRatePairs).toEqual([]);
      expect(result.transactionCount).toBe(5);
      expect(result.byCurrency).toBeUndefined();
      expect(result.breakdown).toBeUndefined();
    });

    it("includes byCurrency breakdown when multiple currencies are present", async () => {
      mockQueryBuilder.getRawMany.mockResolvedValue([
        {
          currencyCode: "USD",
          txDate: "2026-01-10",
          totalIncome: "1000",
          totalExpenses: "200",
          transactionCount: "5",
        },
        {
          currencyCode: "EUR",
          txDate: "2026-01-10",
          totalIncome: "500",
          totalExpenses: "100",
          transactionCount: "3",
        },
      ]);
      managerMock.query.mockResolvedValue([
        storedRate("EUR", "USD", 1.1, "2026-01-05"),
      ]);

      const result = await service.getLlmQueryTransactions(userId, {
        startDate: "2026-01-01",
        endDate: "2026-01-31",
      });

      expect(result.byCurrency).toBeDefined();
      expect(Object.keys(result.byCurrency || {})).toEqual(
        expect.arrayContaining(["USD", "EUR"]),
      );
      // Each row converted at its own date's rate: 1000 + 500 * 1.1 income.
      expect(result.totalIncome).toBe(1550);
      expect(result.totalExpenses).toBe(310);
      expect(result.netCashFlow).toBe(1240);
    });

    it("includes breakdown when groupBy is provided", async () => {
      mockQueryBuilder.getRawMany
        .mockResolvedValueOnce([
          {
            currencyCode: "USD",
            totalIncome: "1000",
            totalExpenses: "200",
            transactionCount: "5",
          },
        ])
        .mockResolvedValueOnce([]) // converted totals
        .mockResolvedValueOnce([
          { currencyCode: "USD", label: "Food", total: "150", count: "10" },
        ]);

      const result = await service.getLlmQueryTransactions(userId, {
        startDate: "2026-01-01",
        endDate: "2026-01-31",
        groupBy: "category",
      });

      expect(result.breakdown).toBeDefined();
    });

    it("forwards filters and search to the breakdown query", async () => {
      mockQueryBuilder.getRawMany.mockResolvedValue([]);

      await service.getLlmQueryTransactions(userId, {
        startDate: "2026-01-01",
        endDate: "2026-01-31",
        groupBy: "month",
        direction: "expenses",
        accountIds: ["acc-1"],
        categoryIds: ["cat-1"],
        searchText: "starbucks",
      });

      const allWhereCalls = (mockQueryBuilder.andWhere.mock.calls as any[][])
        .map((c) => c[0])
        .join(" | ");
      expect(allWhereCalls).toContain("ILIKE");
    });
  });

  describe("getLlmFlowTotals", () => {
    const TRANSFER_SPLITS_OUT =
      "(splits.transferAccountId IS NULL OR splits.id IS NULL)";

    it("counts a split's transfer lines when transfers are in scope", async () => {
      mockQueryBuilder.getRawMany.mockResolvedValue([]);

      await service.getLlmFlowTotals(userId, {
        startDate: "2026-01-01",
        endDate: "2026-01-31",
        excludeTransfers: false,
      });

      expect(mockQueryBuilder.andWhere).not.toHaveBeenCalledWith(
        "transaction.isTransfer = false",
      );
      expect(mockQueryBuilder.andWhere).not.toHaveBeenCalledWith(
        TRANSFER_SPLITS_OUT,
      );
    });

    it("nets income and expenses before either is rounded (issues #2384, #2410)", async () => {
      // 1.00 EUR in and 0.004 EUR out at 1.2474 are 1.2474 and 0.0049896
      // CAD: a net of 1.2424104, which reads 1.24 at CAD's two places. The
      // difference of the two readings, 1.25 and 0.00, was 1.25.
      userPreferenceRepository.findOne.mockResolvedValue({
        defaultCurrency: "CAD",
      });
      mockQueryBuilder.getRawMany.mockResolvedValue([
        {
          currencyCode: "EUR",
          txDate: "2026-01-12",
          fx_original_currency: null,
          fx_exchange_rate: "1",
          totalIncome: "1.00",
          totalExpenses: "0.004",
        },
      ]);
      managerMock.query.mockResolvedValue([
        storedRate("EUR", "CAD", 1.2474, "2026-01-10"),
      ]);

      const result = await service.getLlmFlowTotals(userId, {
        startDate: "2026-01-01",
        endDate: "2026-01-31",
      });

      expect(result.totalIncome).toBe(1.25);
      expect(result.totalExpenses).toBe(0);
      expect(result.netCashFlow).toBe(1.24);
    });

    it("counts the provisional legs of the parts that converted (design section 8)", async () => {
      userPreferenceRepository.findOne.mockResolvedValue({
        defaultCurrency: "EUR",
      });
      mockQueryBuilder.getRawMany.mockResolvedValue([
        {
          currencyCode: "EUR",
          txDate: "2026-01-12",
          totalIncome: "80",
          totalExpenses: "0",
          provisionalCount: "1",
        },
        // No USD rate on file: in neither known subtotal, so not counted.
        {
          currencyCode: "USD",
          txDate: "2026-01-12",
          fx_exchange_rate: "1",
          totalIncome: "0",
          totalExpenses: "112.5",
          provisionalCount: "1",
        },
      ]);
      managerMock.query.mockResolvedValue([]);

      const result = await service.getLlmFlowTotals(userId, {
        startDate: "2026-01-01",
        endDate: "2026-01-31",
        excludeTransfers: false,
      });

      expect(mockQueryBuilder.addSelect).toHaveBeenCalledWith(
        "COUNT(DISTINCT transaction.id) FILTER (WHERE splits.id IS NULL AND transaction.amountIsProvisional = true)",
        "provisionalCount",
      );
      expect(result.fxComplete).toBe(false);
      expect(result.knownIncomeSubtotal).toBe(80);
      expect(result.provisionalCount).toBe(1);
    });

    it("leaves every transfer out by default", async () => {
      mockQueryBuilder.getRawMany.mockResolvedValue([]);

      await service.getLlmFlowTotals(userId, {
        startDate: "2026-01-01",
        endDate: "2026-01-31",
      });

      expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
        "transaction.isTransfer = false",
      );
      expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
        TRANSFER_SPLITS_OUT,
      );
    });
  });

  describe("getLlmListTransactions", () => {
    it("returns totals and groupedBy 'none' without a breakdown when groupBy is omitted", async () => {
      mockQueryBuilder.getRawMany.mockResolvedValue([
        {
          currencyCode: "USD",
          totalIncome: "1000",
          totalExpenses: "200",
          transactionCount: "5",
        },
      ]);

      const result = await service.getLlmListTransactions(userId, {
        startDate: "2026-01-01",
        endDate: "2026-01-31",
      });

      expect(result.totalIncome).toBe(1000);
      expect(result.totalExpenses).toBe(200);
      expect(result.netCashFlow).toBe(800);
      expect(result.totalsCurrency).toBe("USD");
      expect(result.fxComplete).toBe(true);
      expect(result.missingRatePairs).toEqual([]);
      expect(result.transactionCount).toBe(5);
      expect(result.groupedBy).toBe("none");
      expect(result.breakdown).toBeUndefined();
      expect(result.transfers).toBeUndefined();
      expect(result.byCurrency).toBeUndefined();
    });

    it("does not compute a breakdown when groupBy is explicitly 'none'", async () => {
      mockQueryBuilder.getRawMany.mockResolvedValue([]);

      const result = await service.getLlmListTransactions(userId, {
        startDate: "2026-01-01",
        endDate: "2026-01-31",
        groupBy: "none",
      });

      expect(result.groupedBy).toBe("none");
      expect(result.breakdown).toBeUndefined();
      // Only the summary and its converted totals run, not a breakdown query.
      expect(transactionsRepository.createQueryBuilder).toHaveBeenCalledTimes(
        2,
      );
    });

    it("includes a breakdown when groupBy is a real grouping", async () => {
      mockQueryBuilder.getRawMany
        .mockResolvedValueOnce([
          {
            currencyCode: "USD",
            totalIncome: "1000",
            totalExpenses: "200",
            transactionCount: "5",
          },
        ])
        .mockResolvedValueOnce([]) // converted totals
        .mockResolvedValueOnce([
          { currencyCode: "USD", label: "Food", total: "150", count: "10" },
        ]);

      const result = await service.getLlmListTransactions(userId, {
        startDate: "2026-01-01",
        endDate: "2026-01-31",
        groupBy: "category",
      });

      expect(result.groupedBy).toBe("category");
      expect(result.breakdown).toBeDefined();
    });

    it("includes the transfer rollup when transfersOnly is true", async () => {
      mockQueryBuilder.getRawMany
        .mockResolvedValueOnce([]) // summary
        .mockResolvedValueOnce([]) // converted totals
        .mockResolvedValueOnce([
          {
            accountName: "Savings",
            currencyCode: "USD",
            inbound: "1500",
            outbound: "0",
            count: "3",
          },
        ]); // transfers

      const result = await service.getLlmListTransactions(userId, {
        startDate: "2026-01-01",
        endDate: "2026-01-31",
        transfersOnly: true,
      });

      expect(result.transfers).toBeDefined();
      expect(result.transfers?.totalInbound).toBe(1500);
      expect(result.transfers?.accounts).toHaveLength(1);
    });

    it("omits the transfer rollup when transfersOnly is false", async () => {
      mockQueryBuilder.getRawMany.mockResolvedValue([]);

      const result = await service.getLlmListTransactions(userId, {
        startDate: "2026-01-01",
        endDate: "2026-01-31",
        transfersOnly: false,
      });

      expect(result.transfers).toBeUndefined();
    });

    it("computes both a breakdown and the transfer rollup together", async () => {
      mockQueryBuilder.getRawMany
        .mockResolvedValueOnce([]) // summary
        .mockResolvedValueOnce([]) // converted totals
        .mockResolvedValueOnce([
          { currencyCode: "USD", label: "Food", total: "100", count: "5" },
        ]) // breakdown
        .mockResolvedValueOnce([]); // transfers

      const result = await service.getLlmListTransactions(userId, {
        startDate: "2026-01-01",
        endDate: "2026-01-31",
        groupBy: "category",
        transfersOnly: true,
      });

      expect(result.breakdown).toBeDefined();
      expect(result.transfers).toBeDefined();
    });

    it("exposes byCurrency when multiple currencies are present", async () => {
      mockQueryBuilder.getRawMany.mockResolvedValue([
        {
          currencyCode: "USD",
          txDate: "2026-01-10",
          totalIncome: "1000",
          totalExpenses: "200",
          transactionCount: "5",
        },
        {
          currencyCode: "EUR",
          txDate: "2026-01-10",
          totalIncome: "500",
          totalExpenses: "100",
          transactionCount: "3",
        },
      ]);
      managerMock.query.mockResolvedValue([
        storedRate("EUR", "USD", 1.1, "2026-01-05"),
      ]);

      const result = await service.getLlmListTransactions(userId, {
        startDate: "2026-01-01",
        endDate: "2026-01-31",
      });

      expect(result.byCurrency).toBeDefined();
      expect(Object.keys(result.byCurrency || {})).toEqual(
        expect.arrayContaining(["USD", "EUR"]),
      );
    });

    it("forwards payee, amount, and search filters to the summary query", async () => {
      mockQueryBuilder.getRawMany.mockResolvedValue([]);

      await service.getLlmListTransactions(userId, {
        startDate: "2026-01-01",
        endDate: "2026-01-31",
        payeeIds: ["payee-1"],
        minAmount: -100,
        maxAmount: -10,
        searchText: "coffee",
      });

      expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
        "transaction.payeeId = ANY(:payeeFilterInclude)",
        { payeeFilterInclude: ["payee-1"] },
      );
      expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
        "COALESCE(splits.amount, transaction.amount) >= :amountFrom",
        { amountFrom: -100 },
      );
      expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
        "COALESCE(splits.amount, transaction.amount) <= :amountTo",
        { amountTo: -10 },
      );
      expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
        ...expectedSearch("coffee", {
          transaction: "transaction",
          splits: "splits",
        }),
      );
    });

    it("forwards payee/amount filters into the grouped breakdown query", async () => {
      mockQueryBuilder.getRawMany.mockResolvedValue([]);

      await service.getLlmListTransactions(userId, {
        startDate: "2026-01-01",
        endDate: "2026-01-31",
        groupBy: "month",
        payeeIds: ["payee-1"],
        minAmount: -200,
        maxAmount: -5,
      });

      const calls = (mockQueryBuilder.andWhere.mock.calls as any[][]).map(
        (c) => c[0],
      );
      expect(calls).toContain("t.payeeId IN (:...payeeIds)");
      expect(
        calls.some((c) => typeof c === "string" && c.includes(":minAmount")),
      ).toBe(true);
      expect(
        calls.some((c) => typeof c === "string" && c.includes(":maxAmount")),
      ).toBe(true);
    });

    it("applies the expenses direction to the breakdown query", async () => {
      mockQueryBuilder.getRawMany.mockResolvedValue([]);

      await service.getLlmListTransactions(userId, {
        startDate: "2026-01-01",
        endDate: "2026-01-31",
        groupBy: "payee",
        direction: "expenses",
      });

      const calls = (mockQueryBuilder.andWhere.mock.calls as any[][])
        .map((c) => c[0])
        .join(" | ");
      expect(calls).toContain("expenseCategory.category_type = 'expense'");
      expect(calls).toContain("COALESCE(ts.amount, t.amount) <> 0");
    });

    it("applies the income direction to the breakdown query", async () => {
      mockQueryBuilder.getRawMany.mockResolvedValue([]);

      await service.getLlmListTransactions(userId, {
        startDate: "2026-01-01",
        endDate: "2026-01-31",
        groupBy: "category",
        direction: "income",
      });

      const calls = (mockQueryBuilder.andWhere.mock.calls as any[][])
        .map((c) => c[0])
        .join(" | ");
      expect(calls).toMatch(/> 0/);
    });
  });

  describe("getLlmGroupedBreakdown (via getLlmQueryTransactions)", () => {
    async function runWithGroupBy(groupBy: string, rows: any[]) {
      mockQueryBuilder.getRawMany
        .mockResolvedValueOnce([]) // summary
        .mockResolvedValueOnce([]) // converted totals
        .mockResolvedValueOnce(
          rows.map((r) => ({
            currencyCode: "USD",
            txDate: "2026-01-10",
            ...r,
          })),
        ); // breakdown
      const result = await service.getLlmQueryTransactions(userId, {
        startDate: "2026-01-01",
        endDate: "2026-01-31",
        groupBy: groupBy as any,
      });
      return result.breakdown as any[];
    }

    it("reads each group's figure once at the reporting currency's places (issue #2410)", async () => {
      const rows = await runWithGroupBy("month", [
        { period: "2026-01", total: "-12.345", count: "5" },
      ]);

      expect(rows[0].total).toBe(-12.35);
    });

    it("groups by category and sorts by total descending", async () => {
      const rows = await runWithGroupBy("category", [
        { categoryId: "cat-food", total: "100", count: "5" },
        { categoryId: "cat-travel", total: "300", count: "2" },
      ]);

      expect(rows[0].category).toBe("Travel");
      expect(rows[0].categoryId).toBe("cat-travel");
      expect(rows[1].category).toBe("Food");
      expect(rows[1].categoryId).toBe("cat-food");
    });

    it("qualifies each label so two same-named categories stay apart", async () => {
      // The reported defect: grouping on the leaf name merged "Cell Phone"
      // under Bills with "Cell Phone" under Business into one row, and the
      // row's id was an arbitrary one of the two. Whichever parent the answer
      // then named was a guess.
      const rows = await runWithGroupBy("category", [
        { categoryId: "cat-bills-cell", total: "40", count: "2" },
        { categoryId: "cat-biz-cell", total: "90", count: "3" },
      ]);

      expect(rows.map((r) => r.category)).toEqual([
        "Business: Cell Phone",
        "Bills: Cell Phone",
      ]);
      expect(rows.map((r) => r.categoryId)).toEqual([
        "cat-biz-cell",
        "cat-bills-cell",
      ]);
    });

    it("groups on the category id, not its name", async () => {
      await runWithGroupBy("category", []);

      const grouped = (mockQueryBuilder.groupBy.mock.calls as any[][]).map(
        (c) => c[0],
      );
      expect(grouped).toContain("COALESCE(ts.categoryId, t.categoryId)::text");
      expect(grouped.join(" | ")).not.toMatch(/name/);
    });

    it("maps a missing category id (Uncategorized bucket) to null", async () => {
      const rows = await runWithGroupBy("category", [
        { label: "Uncategorized", categoryId: null, total: "50", count: "3" },
      ]);

      expect(rows[0].category).toBe("Uncategorized");
      expect(rows[0].categoryId).toBeNull();
    });

    it("groups by payee and aggregates small payees into Other (aggregated)", async () => {
      const rows = await runWithGroupBy("payee", [
        { label: "Costco", payeeId: "payee-costco", total: "500", count: "10" },
        { label: "Tiny", payeeId: "payee-tiny", total: "5", count: "1" },
      ]);

      const labels = rows.map((r) => r.payee);
      expect(labels).toContain("Costco");
      expect(labels).toContain("Other (aggregated)");
      const costco = rows.find((r) => r.payee === "Costco");
      expect(costco.payeeId).toBe("payee-costco");
      // The synthetic bucket must never expose a folded payee's id.
      const other = rows.find((r) => r.payee === "Other (aggregated)");
      expect(other.payeeId).toBeNull();
    });

    it("maps free-text payee groups (no payee record) to a null payeeId", async () => {
      const rows = await runWithGroupBy("payee", [
        { label: "Cash lunch", payeeId: null, total: "90", count: "4" },
      ]);

      expect(rows[0].payee).toBe("Cash lunch");
      expect(rows[0].payeeId).toBeNull();
    });

    it("groups by year and returns one row per year", async () => {
      const rows = await runWithGroupBy("year", [
        { period: "2024", total: "100", count: "5" },
        { period: "2025", total: "200", count: "10" },
      ]);

      expect(rows).toHaveLength(2);
      expect(rows[0].year).toBe("2024");
    });

    it("groups by month and returns one row per month", async () => {
      const rows = await runWithGroupBy("month", [
        { period: "2026-01", total: "100", count: "5" },
      ]);

      expect(rows[0].month).toBe("2026-01");
    });

    it("groups by week", async () => {
      const rows = await runWithGroupBy("week", [
        { period: "2026-01-05", total: "50", count: "2" },
      ]);

      expect(rows[0].week).toBe("2026-01-05");
    });

    it("applies expenses direction filter", async () => {
      mockQueryBuilder.getRawMany.mockResolvedValue([]);

      await service.getLlmQueryTransactions(userId, {
        startDate: "2026-01-01",
        endDate: "2026-01-31",
        groupBy: "payee",
        direction: "expenses",
      });

      const calls = (mockQueryBuilder.andWhere.mock.calls as any[][])
        .map((c) => c[0])
        .join(" | ");
      expect(calls).toContain("expenseCategory.category_type = 'expense'");
      expect(calls).toContain("COALESCE(ts.amount, t.amount) <> 0");
    });

    it("nets a refund into its category instead of adding it", async () => {
      // Groceries: -100 spent, +30 refunded -> the signed sum, negated, is 70.
      mockQueryBuilder.getRawMany
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([
          {
            categoryId: "cat-food",
            currencyCode: "USD",
            txDate: "2026-01-10",
            total: "70",
            count: "2",
          },
          {
            categoryId: "cat-travel",
            currencyCode: "USD",
            txDate: "2026-01-10",
            total: "-20",
            count: "1",
          },
        ]);

      const result = await service.getLlmQueryTransactions(userId, {
        startDate: "2026-01-01",
        endDate: "2026-01-31",
        groupBy: "category",
        direction: "expenses",
      });

      const selects = (mockQueryBuilder.select.mock.calls as any[][])
        .concat(mockQueryBuilder.addSelect.mock.calls as any[][])
        .map((c) => c[0])
        .join(" | ");
      expect(selects).toContain("SUM(-COALESCE(ts.amount, t.amount))");
      expect(selects).not.toContain("SUM(ABS(");
      // A classified refund remains part of category spending.
      expect(
        (result.breakdown as any[]).map((r) => [r.categoryId, r.total]),
      ).toEqual([
        ["cat-food", 70],
        ["cat-travel", -20],
      ]);
    });

    it("nets a correction into its income category and drops a net-negative one", async () => {
      // Salary: +5000 and a -200 correction -> 4800, as the income report shows.
      mockQueryBuilder.getRawMany
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([
          {
            categoryId: "cat-food",
            currencyCode: "USD",
            txDate: "2026-01-10",
            total: "4800",
            count: "2",
          },
          {
            categoryId: "cat-travel",
            currencyCode: "USD",
            txDate: "2026-01-10",
            total: "-20",
            count: "1",
          },
        ]);

      const result = await service.getLlmQueryTransactions(userId, {
        startDate: "2026-01-01",
        endDate: "2026-01-31",
        groupBy: "category",
        direction: "income",
      });

      const wheres = (mockQueryBuilder.andWhere.mock.calls as any[][]).map(
        (c) => c[0],
      );
      expect(wheres).toContain("COALESCE(ts.amount, t.amount) <> 0");
      expect(wheres).not.toContain("COALESCE(ts.amount, t.amount) > 0");
      expect(
        (result.breakdown as any[]).map((r) => [r.categoryId, r.total]),
      ).toEqual([["cat-food", 4800]]);
    });

    it("applies income direction filter", async () => {
      mockQueryBuilder.getRawMany.mockResolvedValue([]);

      await service.getLlmQueryTransactions(userId, {
        startDate: "2026-01-01",
        endDate: "2026-01-31",
        groupBy: "category",
        direction: "income",
      });

      const calls = (mockQueryBuilder.andWhere.mock.calls as any[][])
        .map((c) => c[0])
        .join(" | ");
      expect(calls).toMatch(/> 0/);
    });
  });

  describe("getLlmPeriodComparison", () => {
    const periods = {
      period1Start: "2026-01-01",
      period1End: "2026-01-31",
      period2Start: "2026-02-01",
      period2End: "2026-02-28",
    };
    const row = (fields: Record<string, string>) => ({
      currencyCode: "USD",
      txDate: "2026-01-10",
      ...fields,
    });

    it("compares two periods grouped by category by default", async () => {
      mockQueryBuilder.getRawMany
        .mockResolvedValueOnce([
          row({ categoryId: "cat-food", total: "100", count: "5" }),
        ])
        .mockResolvedValueOnce([
          row({ categoryId: "cat-food", total: "150", count: "8" }),
        ]);

      const result = await service.getLlmPeriodComparison(userId, periods);

      expect(result.period1.total).toBe(100);
      expect(result.period2.total).toBe(150);
      expect(result.totalChange).toBe(50);
      expect(result.totalChangePercent).toBe(50);
      expect(result.totalsCurrency).toBe("USD");
      expect(result.fxComplete).toBe(true);
      expect(result.missingRatePairs).toEqual([]);
      expect(result.comparison[0].label).toBe("Food");
      expect(result.comparison[0].change).toBe(50);
    });

    it("counts each period's provisional legs beside its total", async () => {
      mockQueryBuilder.getRawMany
        .mockResolvedValueOnce([
          row({
            categoryId: "cat-food",
            total: "100",
            count: "5",
            provisionalCount: "1",
          }),
        ])
        .mockResolvedValueOnce([
          row({ categoryId: "cat-food", total: "150", count: "8" }),
        ]);

      const result = await service.getLlmPeriodComparison(userId, periods);

      expect(mockQueryBuilder.addSelect).toHaveBeenCalledWith(
        "COUNT(DISTINCT t.id) FILTER (WHERE ts.id IS NULL AND t.amountIsProvisional = true)",
        "provisionalCount",
      );
      expect(result.period1.provisionalCount).toBe(1);
      expect(result.period2.provisionalCount).toBe(0);
    });

    it("reads each figure and each change once at the reporting currency's places (issue #2410)", async () => {
      // 100.004 and 150.005 read 100.00 and 150.01; their exact change,
      // 50.001, reads 50.00, where the difference of the readings is 50.01.
      // Its percentage is 50.001 over 100.004, 50.00 (rule 8); the two
      // readings' 50.01 over 100.00 would be 50.01.
      mockQueryBuilder.getRawMany
        .mockResolvedValueOnce([
          row({ categoryId: "cat-food", total: "100.004", count: "5" }),
        ])
        .mockResolvedValueOnce([
          row({ categoryId: "cat-food", total: "150.005", count: "8" }),
        ]);

      const result = await service.getLlmPeriodComparison(userId, periods);

      expect(result.period1.total).toBe(100);
      expect(result.period2.total).toBe(150.01);
      expect(result.totalChange).toBe(50);
      expect(result.totalChangePercent).toBe(50);
      expect(result.comparison[0]).toMatchObject({
        period1Amount: 100,
        period2Amount: 150.01,
        change: 50,
        changePercent: 50,
      });
    });

    it("divides nothing by a first period that reads 0.00: the row is new (100) and the total 0 (issue #2410)", async () => {
      // 0.003 shows as 0.00 and is no base: a change over it is "new", not
      // 3,333,233%.
      mockQueryBuilder.getRawMany
        .mockResolvedValueOnce([
          row({ categoryId: "cat-food", total: "0.003", count: "1" }),
        ])
        .mockResolvedValueOnce([
          row({ categoryId: "cat-food", total: "100", count: "1" }),
        ]);

      const result = await service.getLlmPeriodComparison(userId, periods);

      expect(result.period1.total).toBe(0);
      expect(result.comparison[0].changePercent).toBe(100);
      expect(result.totalChangePercent).toBe(0);
    });

    it("converts a part at its own rate, reading no rate history (INV-FX-002)", async () => {
      userPreferenceRepository.findOne.mockResolvedValue({
        defaultCurrency: "EUR",
      });
      mockQueryBuilder.getRawMany
        .mockResolvedValueOnce([
          // USD 125 settled at 1.25 USD per EUR: EUR 100.
          row({
            categoryId: "cat-food",
            total: "125",
            count: "1",
            fx_original_currency: "EUR",
            fx_exchange_rate: "1.25000000",
          }),
        ])
        .mockResolvedValueOnce([
          row({
            currencyCode: "EUR",
            categoryId: "cat-food",
            total: "150",
            count: "1",
          }),
        ]);

      const result = await service.getLlmPeriodComparison(userId, periods);

      expect(result.period1.total).toBe(100);
      expect(result.period2.total).toBe(150);
      expect(result.fxComplete).toBe(true);
      expect(mockQueryBuilder.addGroupBy).toHaveBeenCalledWith(
        "fx_exchange_rate",
      );
      expect(managerMock.query).not.toHaveBeenCalled();
    });

    it("converts each part at the rate for its own date into the default currency", async () => {
      userPreferenceRepository.findOne.mockResolvedValue({
        defaultCurrency: "PLN",
      });
      mockQueryBuilder.getRawMany
        .mockResolvedValueOnce([
          row({
            currencyCode: "PLN",
            categoryId: "cat-food",
            total: "400",
            count: "1",
          }),
        ])
        .mockResolvedValueOnce([
          row({
            currencyCode: "PLN",
            txDate: "2026-02-10",
            categoryId: "cat-food",
            total: "4000",
            count: "1",
          }),
          row({
            currencyCode: "USD",
            txDate: "2026-02-15",
            categoryId: "cat-food",
            total: "1000",
            count: "1",
          }),
        ]);
      // PLN->USD 0.2739726027 is USD->PLN 3.65, struck before the USD row.
      managerMock.query.mockResolvedValue([
        storedRate("PLN", "USD", 0.2739726027, "2026-02-12"),
      ]);

      const result = await service.getLlmPeriodComparison(userId, periods);

      expect(result.totalsCurrency).toBe("PLN");
      expect(result.fxComplete).toBe(true);
      expect(result.period1.total).toBe(400);
      expect(result.period2.total).toBe(7650);
      expect(result.totalChange).toBe(7250);
      expect(result.totalChangePercent).toBe(1812.5);
      expect(result.comparison).toEqual([
        {
          groupKey: "category:cat-food",
          label: "Food",
          period1Amount: 400,
          period2Amount: 7650,
          change: 7250,
          changePercent: 1812.5,
        },
      ]);
      // One rate load per period, for the foreign currency only.
      const loads = managerMock.query.mock.calls.filter(([sql]) =>
        String(sql).includes("exchange_rates"),
      );
      expect(loads).toHaveLength(1);
      expect(loads[0][1][0]).toEqual(["USD"]);
    });

    it("withholds the totals and names the pair when a rate is missing", async () => {
      userPreferenceRepository.findOne.mockResolvedValue({
        defaultCurrency: "PLN",
      });
      mockQueryBuilder.getRawMany
        .mockResolvedValueOnce([
          row({
            currencyCode: "PLN",
            categoryId: "cat-food",
            total: "400",
            count: "1",
          }),
        ])
        .mockResolvedValueOnce([
          row({
            currencyCode: "PLN",
            txDate: "2026-02-10",
            categoryId: "cat-food",
            total: "4000",
            count: "1",
          }),
          row({
            currencyCode: "USD",
            txDate: "2026-02-15",
            categoryId: "cat-food",
            total: "1000",
            count: "1",
          }),
        ]);

      const result = await service.getLlmPeriodComparison(userId, periods);

      expect(result.fxComplete).toBe(false);
      expect(result.missingRatePairs).toEqual(["USD->PLN"]);
      expect(result.period1.total).toBe(400);
      expect(result.period2.total).toBeNull();
      expect(result.period2.knownSubtotal).toBe(4000);
      expect(result.totalChange).toBeNull();
      expect(result.totalChangePercent).toBeNull();
      expect(result.comparison[0]).toMatchObject({
        period1Amount: 400,
        period2Amount: null,
        period2KnownSubtotal: 4000,
        change: null,
        changePercent: null,
      });
    });

    it("does not price a date with a rate struck after it", async () => {
      userPreferenceRepository.findOne.mockResolvedValue({
        defaultCurrency: "PLN",
      });
      mockQueryBuilder.getRawMany
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([
          row({
            currencyCode: "USD",
            txDate: "2026-02-10",
            categoryId: "cat-food",
            total: "1000",
            count: "1",
          }),
        ]);
      managerMock.query.mockResolvedValue([
        storedRate("PLN", "USD", 0.2739726027, "2026-02-12"),
      ]);

      const result = await service.getLlmPeriodComparison(userId, periods);

      expect(result.fxComplete).toBe(false);
      expect(result.missingRatePairs).toEqual(["USD->PLN"]);
      expect(result.period2.total).toBeNull();
    });

    it("sums expenses over rows of both signs, so a refund reduces its category", async () => {
      mockQueryBuilder.getRawMany
        .mockResolvedValueOnce([
          row({ categoryId: "cat-food", total: "100", count: "5" }),
        ])
        .mockResolvedValueOnce([
          // Food: 120 spent, 20 refunded -> 100 net (the SQL sums -amount).
          row({ categoryId: "cat-food", total: "100", count: "6" }),
          // Travel refunds exceed purchases, reducing the overall spending.
          row({ categoryId: "cat-travel", total: "-30", count: "2" }),
        ]);

      const result = await service.getLlmPeriodComparison(userId, periods);

      expect(result.comparison.map((c) => c.label)).toEqual(["Travel", "Food"]);
      expect(result.period2.total).toBe(70);
      const selected = (mockQueryBuilder.addSelect.mock.calls as any[][]).map(
        (c) => c[0],
      );
      expect(selected).toContain("SUM(-COALESCE(ts.amount, t.amount))");
      const wheres = (mockQueryBuilder.andWhere.mock.calls as any[][]).map(
        (c) => c[0],
      );
      expect(wheres).toContain("COALESCE(ts.amount, t.amount) <> 0");
      expect(wheres).not.toContain("COALESCE(ts.amount, t.amount) < 0");
    });

    it("omits expense growth against a net refund but keeps its signed change", async () => {
      mockQueryBuilder.getRawMany
        .mockResolvedValueOnce([
          row({ categoryId: "cat-travel", total: "-10", count: "1" }),
        ])
        .mockResolvedValueOnce([
          row({ categoryId: "cat-travel", total: "90", count: "1" }),
        ]);
      const result = await service.getLlmPeriodComparison(userId, periods);
      expect(result.comparison[0]).toMatchObject({
        change: 100,
        changePercent: null,
      });
      expect(result.totalChange).toBe(100);
      expect(result.totalChangePercent).toBeNull();
    });

    it("returns 100% change when period1 is zero but period2 is non-zero", async () => {
      mockQueryBuilder.getRawMany
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([
          row({ categoryId: "cat-travel", total: "50", count: "3" }),
        ]);

      const result = await service.getLlmPeriodComparison(userId, periods);

      const newRow = result.comparison.find((c) => c.label === "Travel");
      expect(newRow?.changePercent).toBe(100);
      // A complete answer: the overall percentage over a zero base is 0, as
      // it always was, not a withheld figure.
      expect(result.totalChangePercent).toBe(0);
      expect(result.totalChange).toBe(50);
    });

    it("returns 0% change when both periods are zero", async () => {
      mockQueryBuilder.getRawMany
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([]);

      const result = await service.getLlmPeriodComparison(userId, periods);

      expect(result.totalChange).toBe(0);
      expect(result.totalChangePercent).toBe(0);
      expect(result.fxComplete).toBe(true);
    });

    it("supports payee groupBy with aggregation threshold", async () => {
      mockQueryBuilder.getRawMany
        .mockResolvedValueOnce([
          row({ label: "Costco", total: "500", count: "10" }),
          row({ label: "Small", total: "10", count: "1" }),
        ])
        .mockResolvedValueOnce([
          row({ label: "Costco", total: "600", count: "12" }),
        ]);

      const result = await service.getLlmPeriodComparison(userId, {
        ...periods,
        groupBy: "payee",
        direction: "expenses",
      });

      const labels = result.comparison.map((c) => c.label);
      expect(labels).toContain("Costco");
      expect(labels).toContain("Other (aggregated)");
    });

    it("keeps a named merchant separate from a hidden group with the same label", async () => {
      const label = "Other (aggregated)";
      mockQueryBuilder.getRawMany
        .mockResolvedValueOnce([
          row({ label, total: "60", count: "3" }),
          row({ label: "Books", total: "30", count: "3" }),
          row({ label: "Newspaper", total: "5", count: "1" }),
        ])
        .mockResolvedValueOnce([
          row({ label, total: "90", count: "4" }),
          row({ label: "Books", total: "30", count: "2" }),
          row({ label: "New shop", total: "45", count: "3" }),
        ]);
      const result = await service.getLlmPeriodComparison(userId, {
        ...periods,
        groupBy: "payee",
      });
      expect(result.comparison).toMatchObject([
        { label: "New shop", period1Amount: 0, period2Amount: 45 },
        { label, period1Amount: 60, period2Amount: 90 },
        { label, period1Amount: 35, period2Amount: 30 },
      ]);
      expect(result.period1.total).toBe(95);
      expect(result.period2.total).toBe(165);
    });

    it("supports income direction", async () => {
      mockQueryBuilder.getRawMany
        .mockResolvedValueOnce([
          row({ label: "Salary", total: "1000", count: "1" }),
        ])
        .mockResolvedValueOnce([
          row({ label: "Salary", total: "1100", count: "1" }),
        ]);

      const result = await service.getLlmPeriodComparison(userId, {
        ...periods,
        direction: "income",
      });

      expect(result.totalChange).toBe(100);
    });

    it("supports 'both' direction (no direction filter applied)", async () => {
      mockQueryBuilder.getRawMany
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([]);

      await service.getLlmPeriodComparison(userId, {
        ...periods,
        direction: "both",
      });

      // direction "both" means no extra direction filter clause
      const calls = (mockQueryBuilder.andWhere.mock.calls as any[][]).map(
        (c) => c[0],
      );
      const directionCalls = calls.filter(
        (c) => typeof c === "string" && /[<>] 0/.test(c),
      );
      expect(directionCalls).toHaveLength(0);
    });
  });

  describe("converted totals of the LLM list", () => {
    const list = () =>
      service.getLlmListTransactions(userId, {
        startDate: "2026-09-01",
        endDate: "2026-09-30",
      });
    const flowRows = [
      {
        currencyCode: "PLN",
        txDate: "2026-09-10",
        totalIncome: "0",
        totalExpenses: "4000",
        transactionCount: "1",
      },
      {
        currencyCode: "USD",
        txDate: "2026-09-15",
        totalIncome: "0",
        totalExpenses: "1000",
        transactionCount: "1",
      },
    ];

    beforeEach(() => {
      userPreferenceRepository.findOne.mockResolvedValue({
        defaultCurrency: "PLN",
      });
      mockQueryBuilder.getRawMany.mockResolvedValue(flowRows);
    });

    it("converts every row at its own date and names the currency", async () => {
      managerMock.query.mockResolvedValue([
        storedRate("PLN", "USD", 0.2739726027, "2026-09-12"),
      ]);

      const result = await list();

      expect(result.totalsCurrency).toBe("PLN");
      expect(result.fxComplete).toBe(true);
      expect(result.totalExpenses).toBe(7650);
      expect(result.totalIncome).toBe(0);
      expect(result.netCashFlow).toBe(-7650);
      expect(result.knownExpensesSubtotal).toBe(7650);
      // The unconverted per-currency view is kept, each in its own currency.
      expect(Object.keys(result.byCurrency ?? {}).sort()).toEqual([
        "PLN",
        "USD",
      ]);
    });

    it("withholds the totals while a pair has no rate and keeps the known part", async () => {
      const result = await list();

      expect(result.fxComplete).toBe(false);
      expect(result.missingRatePairs).toEqual(["USD->PLN"]);
      expect(result.totalIncome).toBeNull();
      expect(result.totalExpenses).toBeNull();
      expect(result.netCashFlow).toBeNull();
      expect(result.knownExpensesSubtotal).toBe(4000);
      expect(result.knownIncomeSubtotal).toBe(0);
    });

    it("withholds the totals when only a breakdown row cannot be converted", async () => {
      mockQueryBuilder.getRawMany
        .mockResolvedValueOnce([]) // summary
        .mockResolvedValueOnce([
          {
            currencyCode: "PLN",
            txDate: "2026-09-10",
            totalIncome: "0",
            totalExpenses: "4000",
          },
        ]) // converted totals: all PLN
        .mockResolvedValueOnce([
          {
            currencyCode: "PLN",
            txDate: "2026-09-10",
            label: "Food",
            total: "4000",
            count: "3",
          },
          {
            currencyCode: "USD",
            txDate: "2026-09-15",
            label: "Food",
            total: "1000",
            count: "3",
          },
        ]);

      const result = await service.getLlmListTransactions(userId, {
        startDate: "2026-09-01",
        endDate: "2026-09-30",
        groupBy: "payee",
      });

      expect(result.fxComplete).toBe(false);
      expect(result.totalExpenses).toBeNull();
      expect(result.breakdown).toEqual([
        {
          payee: "Food",
          payeeId: null,
          total: null,
          knownSubtotal: 4000,
          count: 6,
        },
      ]);
    });

    describe("a row carrying its own rate (INV-FX-002)", () => {
      // EUR 100 charged to a USD card as USD 125 (1 EUR = 1.25 USD) on a day
      // the market said 1.175: the row's own rate converts it, as Spending by
      // Category does, not the market's EUR 106.383 (discussion #2105).
      const ownRateRow = {
        currencyCode: "USD",
        txDate: "2025-12-31",
        fx_original_currency: "EUR",
        fx_exchange_rate: "1.25000000",
      };
      const reportRule = () =>
        convertRateBasis(
          125,
          transactionRateBasis(
            {
              currencyCode: "USD",
              transactionDate: "2025-12-31",
              originalCurrencyCode: "EUR",
              exchangeRate: "1.25000000",
            },
            "EUR",
          ),
          "EUR",
          new Map(),
        );

      beforeEach(() => {
        userPreferenceRepository.findOne.mockResolvedValue({
          defaultCurrency: "EUR",
        });
        managerMock.query.mockResolvedValue([
          storedRate("EUR", "USD", 1.175, "2025-12-31"),
        ]);
      });

      it("converts the totals at the row's own rate, the reports' figure", async () => {
        mockQueryBuilder.getRawMany.mockResolvedValue([
          { ...ownRateRow, totalIncome: "0", totalExpenses: "125" },
        ]);

        const result = await service.getLlmListTransactions(userId, {
          startDate: "2025-12-01",
          endDate: "2025-12-31",
        });

        expect(result.fxComplete).toBe(true);
        expect(result.totalExpenses).toBe(100);
        expect(result.totalExpenses).toBe(reportRule());
        // Each foreign part is grouped by the rate it settled at.
        expect(mockQueryBuilder.addSelect).toHaveBeenCalledWith(
          "CASE WHEN transaction.currencyCode <> :fxReportingCurrency THEN transaction.exchangeRate END",
          "fx_exchange_rate",
        );
        expect(mockQueryBuilder.addGroupBy).toHaveBeenCalledWith(
          "fx_exchange_rate",
        );
        expect(mockQueryBuilder.setParameter).toHaveBeenCalledWith(
          "fxReportingCurrency",
          "EUR",
        );
        // Its own rate reaches EUR, so no market history is read.
        expect(managerMock.query).not.toHaveBeenCalled();
      });

      it("filters the postings by the exact category ids the ledger rows match (spec 9.4)", async () => {
        mockQueryBuilder.getRawMany.mockResolvedValue([]);
        postingReads = [
          [
            {
              categoryId: "cat-fees",
              total: "4.95",
              count: "1",
              currencyCode: "USD",
              txDate: "2025-12-05",
            },
          ],
        ];

        const result = await service.getLlmQueryTransactions(userId, {
          startDate: "2025-12-01",
          endDate: "2025-12-31",
          groupBy: "category",
          direction: "expenses",
          categoryIds: ["cat-fees"],
        });

        const [, params] = postingQuery.mock.calls.find(([text]) =>
          String(text).includes("investment_transaction_charges"),
        )!;
        // No subtree expansion: the breakdown's ledger filter is exact.
        expect(params).toContainEqual(["cat-fees"]);
        expect(result.breakdown).toEqual([
          expect.objectContaining({ categoryId: "cat-fees" }),
        ]);
      });

      it("converts a breakdown row at its own rate", async () => {
        mockQueryBuilder.getRawMany.mockResolvedValue([
          { ...ownRateRow, categoryId: "cat-travel", total: "125", count: "1" },
        ]);

        const result = await service.getLlmQueryTransactions(userId, {
          startDate: "2025-12-01",
          endDate: "2025-12-31",
          groupBy: "category",
          direction: "expenses",
        });

        expect(result.breakdown).toEqual([
          expect.objectContaining({ categoryId: "cat-travel", total: 100 }),
        ]);
        expect(mockQueryBuilder.addSelect).toHaveBeenCalledWith(
          "CASE WHEN t.currencyCode <> :fxReportingCurrency THEN t.originalCurrencyCode END",
          "fx_original_currency",
        );
      });

      it("converts a foreign entry recorded at exactly 1:1 at 1, not the market's 1.175", async () => {
        // EUR 100 charged as USD 100 (issue #2344): EUR 100, never EUR 85.11.
        mockQueryBuilder.getRawMany.mockResolvedValue([
          {
            ...ownRateRow,
            fx_exchange_rate: "1.00000000",
            totalIncome: "0",
            totalExpenses: "100",
          },
        ]);

        const result = await service.getLlmListTransactions(userId, {
          startDate: "2025-12-01",
          endDate: "2025-12-31",
        });

        expect(result.fxComplete).toBe(true);
        expect(result.totalExpenses).toBe(100);
        expect(managerMock.query).not.toHaveBeenCalled();
      });

      it("takes the market rate for a row with no foreign entry", async () => {
        mockQueryBuilder.getRawMany.mockResolvedValue([
          {
            ...ownRateRow,
            fx_original_currency: null,
            fx_exchange_rate: "1.00000000",
            totalIncome: "0",
            totalExpenses: "117.5",
          },
        ]);

        const result = await service.getLlmListTransactions(userId, {
          startDate: "2025-12-01",
          endDate: "2025-12-31",
        });

        expect(result.totalExpenses).toBe(100);
      });
    });

    it("needs no rate for a zero amount", async () => {
      mockQueryBuilder.getRawMany.mockResolvedValue([
        {
          currencyCode: "USD",
          txDate: "2026-09-15",
          totalIncome: "0",
          totalExpenses: "0",
        },
      ]);

      const result = await list();

      expect(result.fxComplete).toBe(true);
      expect(result.totalExpenses).toBe(0);
    });
  });

  describe("getRecurringCharges", () => {
    const start = "2025-01-01";
    const end = "2025-12-31";

    it("detects a recurring charge with consistent monthly timing", async () => {
      mockQueryBuilder.getRawMany.mockResolvedValue([
        {
          payeeName: "Netflix",
          payeeId: "payee-1",
          categoryName: "Entertainment",
          categoryId: "cat-1",
          amounts: [15.99, 15.99, 15.99, 17.99],
          dates: ["2025-09-01", "2025-10-01", "2025-11-01", "2025-12-01"],
          txnCount: "4",
        },
      ]);

      const result = await service.getRecurringCharges(userId, start, end);

      expect(result).toHaveLength(1);
      expect(result[0].payeeName).toBe("Netflix");
      expect(result[0].payeeId).toBe("payee-1");
      expect(result[0].frequency).toBe("monthly");
      expect(result[0].currentAmount).toBe(17.99);
      expect(result[0].previousAmount).toBe(15.99);
      expect(result[0].categoryName).toBe("Entertainment");
      expect(result[0].categoryId).toBe("cat-1");
    });

    it("returns null payeeId and categoryId for free-text charges", async () => {
      mockQueryBuilder.getRawMany.mockResolvedValue([
        {
          payeeName: "Corner Shop",
          categoryName: null,
          amounts: [12.5, 12.5, 12.5],
          dates: ["2025-10-01", "2025-11-01", "2025-12-01"],
          txnCount: "3",
        },
      ]);

      const result = await service.getRecurringCharges(userId, start, end);

      expect(result).toHaveLength(1);
      expect(result[0].payeeId).toBeNull();
      expect(result[0].categoryId).toBeNull();
    });

    it("treats a single repeated amount as both current and previous", async () => {
      mockQueryBuilder.getRawMany.mockResolvedValue([
        {
          payeeName: "Service",
          categoryName: "Utilities",
          amounts: [29.99, 29.99, 29.99],
          dates: ["2025-10-15", "2025-11-15", "2025-12-15"],
          txnCount: "3",
        },
      ]);

      const result = await service.getRecurringCharges(userId, start, end);

      expect(result).toHaveLength(1);
      expect(result[0].currentAmount).toBe(29.99);
      expect(result[0].previousAmount).toBe(29.99);
    });

    it("filters out charges with irregular timing", async () => {
      mockQueryBuilder.getRawMany.mockResolvedValue([
        {
          payeeName: "Random Store",
          categoryName: "Shopping",
          amounts: [50, 20, 150],
          dates: ["2025-08-10", "2025-09-25", "2025-12-01"],
          txnCount: "3",
        },
      ]);

      const result = await service.getRecurringCharges(userId, start, end);

      expect(result).toHaveLength(0);
    });

    it("excludes investment-linked cash debits from the query", async () => {
      await service.getRecurringCharges(userId, start, end);

      const andWhereClauses = (
        mockQueryBuilder.andWhere.mock.calls as any[][]
      ).map((c) => c[0] as string);
      expect(andWhereClauses).toContain(
        "NOT EXISTS (SELECT 1 FROM investment_transactions it WHERE it.transaction_id = t.id)",
      );
      expect(andWhereClauses).toContain("t.status != 'VOID'");
      expect(andWhereClauses).toContain("t.isTransfer = false");
      expect(andWhereClauses).toContain("t.parentTransactionId IS NULL");
    });

    it("selects a bare category name by default", async () => {
      await service.getRecurringCharges(userId, start, end);

      const addSelectClauses = (
        mockQueryBuilder.addSelect.mock.calls as any[][]
      ).map((c) => c[0] as string);
      expect(addSelectClauses).toContain("cat.name");
      expect(mockQueryBuilder.setParameters).toHaveBeenCalledWith({});
    });

    it("substitutes an uncategorized label when requested", async () => {
      await service.getRecurringCharges(userId, start, end, {
        uncategorizedLabel: "Uncategorized",
      });

      const addSelectClauses = (
        mockQueryBuilder.addSelect.mock.calls as any[][]
      ).map((c) => c[0] as string);
      expect(addSelectClauses).toContain(
        "COALESCE(cat.name, :uncategorizedLabel)",
      );
      expect(mockQueryBuilder.setParameters).toHaveBeenCalledWith({
        uncategorizedLabel: "Uncategorized",
      });
    });

    it("resolves names through the payee relation so id-linked payees are included", async () => {
      await service.getRecurringCharges(userId, start, end);

      expect(mockQueryBuilder.leftJoin).toHaveBeenCalledWith(
        "t.payee",
        "chargePayee",
      );
      expect(mockQueryBuilder.select).toHaveBeenCalledWith(
        "COALESCE(chargePayee.name, t.payeeName)",
        "payeeName",
      );
      // Rows linked by payeeId carry a NULL payeeName, so the filter must
      // accept either identifier.
      const andWhereClauses = (
        mockQueryBuilder.andWhere.mock.calls as any[][]
      ).map((c) => c[0] as string);
      expect(andWhereClauses).toContain(
        "(t.payeeId IS NOT NULL OR t.payeeName IS NOT NULL)",
      );
    });

    it("filters by payeeIds only when provided", async () => {
      await service.getRecurringCharges(userId, start, end);
      expect(mockQueryBuilder.andWhere).not.toHaveBeenCalledWith(
        "t.payeeId IN (:...payeeIds)",
        expect.anything(),
      );

      await service.getRecurringCharges(userId, start, end, {
        payeeIds: ["payee-1"],
      });
      expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
        "t.payeeId IN (:...payeeIds)",
        { payeeIds: ["payee-1"] },
      );
    });

    it("filters by accountId only when provided", async () => {
      await service.getRecurringCharges(userId, start, end);
      expect(mockQueryBuilder.andWhere).not.toHaveBeenCalledWith(
        "t.accountId = :accountId",
        expect.anything(),
      );

      await service.getRecurringCharges(userId, start, end, {
        accountId: "acc-1",
      });
      expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
        "t.accountId = :accountId",
        { accountId: "acc-1" },
      );
    });

    it("narrows the rows the cadence is measured from, not the result", async () => {
      // The behaviour change this option introduces: with an accountId the
      // >= 3 threshold and the amounts are the account's own, so a charge
      // recurring on another card is not reported as recurring on this one.
      // Asserting the predicate reaches the grouped query -- rather than a
      // filter applied to the rows it returns -- is what pins that down.
      await service.getRecurringCharges(userId, start, end, {
        accountId: "acc-1",
      });

      const andWhereClauses = (
        mockQueryBuilder.andWhere.mock.calls as any[][]
      ).map((c) => c[0] as string);
      expect(andWhereClauses).toContain("t.accountId = :accountId");
      expect(mockQueryBuilder.having).toHaveBeenCalledWith("COUNT(*) >= 3");
    });

    it("detects a charge per currency and says which", async () => {
      mockQueryBuilder.getRawMany.mockResolvedValue([
        {
          payeeName: "Spotify",
          currencyCode: "USD",
          amounts: [10, 10, 10],
          dates: ["2025-10-01", "2025-11-01", "2025-12-01"],
          txnCount: "3",
        },
      ]);

      const result = await service.getRecurringCharges(userId, start, end);

      // A payee billed in two currencies is two series, never one whose
      // "price change" is a change of unit (issue #2155).
      expect(mockQueryBuilder.addGroupBy).toHaveBeenCalledWith(
        "t.currencyCode",
      );
      expect(result[0].currencyCode).toBe("USD");
      // No reporting currency asked for, so nothing converted and no rate read.
      expect(result[0].converted).toBeUndefined();
      expect(managerMock.query).not.toHaveBeenCalled();
    });

    it("orders every per-occurrence array the same way, ties included", async () => {
      await service.getRecurringCharges(userId, start, end);

      const arrays = (mockQueryBuilder.addSelect.mock.calls as any[][])
        .map((c) => c[0] as string)
        .filter((sql) => sql.startsWith("ARRAY_AGG("));
      expect(arrays).toHaveLength(4);
      // Two charges on one day keep their own amount, date and rate.
      for (const sql of arrays) {
        expect(sql).toMatch(/ORDER BY t\.transactionDate ASC, t\.id ASC\)$/);
      }
    });

    describe("with a reporting currency", () => {
      const usdCharge = {
        payeeName: "Spotify",
        currencyCode: "USD",
        amounts: [12.5, 12.5, 13.2],
        dates: ["2025-10-01", "2025-11-03", "2025-12-01"],
        // The latest settled into EUR at its own 1.10 USD per EUR; the
        // previous is a plain USD row whose default 1 is not a rate.
        originalCurrencies: [null, null, "EUR"],
        exchangeRates: ["1", "1", "1.10000000"],
        txnCount: "3",
      };

      it("converts the latest at its own rate and the previous at its date's", async () => {
        mockQueryBuilder.getRawMany.mockResolvedValue([usdCharge]);
        // EUR->USD 1.25 struck on the previous occurrence's day, and a later
        // 1.30 that must not reach it (INV-FX-001's look-ahead clause).
        managerMock.query.mockResolvedValue([
          storedRate("EUR", "USD", 1.25, "2025-11-03"),
          storedRate("EUR", "USD", 1.3, "2025-11-20"),
        ]);

        const result = await service.getRecurringCharges(userId, start, end, {
          reportingCurrency: "EUR",
        });

        expect(result[0].currentAmount).toBe(13.2);
        expect(result[0].converted).toEqual({
          currency: "EUR",
          // 13.20 / 1.10, never 13.20 / 1.30 and never 13.20 itself.
          currentAmount: 12,
          // 12.50 / 1.25 on its own date.
          previousAmount: 10,
        });
      });

      it("reports an occurrence with no rate as unknown, not the native amount", async () => {
        mockQueryBuilder.getRawMany.mockResolvedValue([usdCharge]);

        const result = await service.getRecurringCharges(userId, start, end, {
          reportingCurrency: "EUR",
        });

        expect(result[0].converted).toEqual({
          currency: "EUR",
          currentAmount: 12,
          previousAmount: null,
        });
      });

      it("needs no rate for a charge already in the reporting currency", async () => {
        mockQueryBuilder.getRawMany.mockResolvedValue([
          { ...usdCharge, currencyCode: "EUR" },
        ]);

        const result = await service.getRecurringCharges(userId, start, end, {
          reportingCurrency: "EUR",
        });

        expect(result[0].converted).toEqual({
          currency: "EUR",
          currentAmount: 13.2,
          previousAmount: 12.5,
        });
        expect(managerMock.query).not.toHaveBeenCalled();
      });
    });

    it("accepts an account and payees together", async () => {
      // Neither option supersedes the other; the payee surfaces send one id,
      // the account panel sends an account, and nothing stops a caller
      // narrowing by both.
      await service.getRecurringCharges(userId, start, end, {
        accountId: "acc-1",
        payeeIds: ["payee-1"],
      });

      expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
        "t.accountId = :accountId",
        { accountId: "acc-1" },
      );
      expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
        "t.payeeId IN (:...payeeIds)",
        { payeeIds: ["payee-1"] },
      );
    });
  });

  describe("getGroupedTotals", () => {
    /**
     * `readTopGroupParts` runs the grouped read as SQL of its own on the
     * manager. Serve it from the query builder's mocked rows, each keyed as the
     * read keys its group and bounded to the largest `limit` groups as the SQL
     * bounds them; every other `query` is the rate history in `rates`.
     */
    let rates: unknown[] = [];
    const givenRates = (rows: unknown[]) => {
      rates = rows;
    };
    const routeGroupedRead = () => {
      rates = [];
      managerMock.query.mockImplementation(
        async (sql: string, params: unknown[] = []) => {
          if (!sql.includes("WITH parts")) return rates;
          const magnitude = /SUM\(parts\."(\w+)"\)/.exec(sql)?.[1] ?? "total";
          const limit = params[params.length - 1] as number;
          const rows = (
            (await mockQueryBuilder.getRawMany()) as Record<string, any>[]
          ).map((row) => ({
            ...row,
            group_key:
              "value" in row
                ? `${row.value}|${row.currencyCode}`
                : `${row.id ?? ""}#${row.name ?? ""}|${row.currencyCode}`,
          }));
          const sizes = new Map<string, number>();
          for (const row of rows) {
            sizes.set(
              row.group_key,
              (sizes.get(row.group_key) ?? 0) +
                Math.abs(Number(row[magnitude])),
            );
          }
          const kept = new Set(
            [...sizes.entries()]
              .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
              .slice(0, limit)
              .map(([key]) => key),
          );
          return rows.filter((row) => kept.has(row.group_key));
        },
      );
    };

    beforeEach(routeGroupedRead);

    it("adds the investment category postings to their categories, whole, and leaves linked cash rows out (spec 9.4)", async () => {
      userPreferenceRepository.findOne.mockResolvedValue({
        defaultCurrency: "CAD",
      });
      const ledger = (id: string, name: string, total: string) => ({
        id,
        name,
        currencyCode: "CAD",
        total,
        magnitude: total.replace("-", ""),
        count: "1",
        group_key: `${id}#${name}|CAD`,
      });
      mockQueryBuilder.getRawMany
        // The top read: Taxes is outside the top one.
        .mockResolvedValueOnce([
          ledger("cat-1", "Groceries", "-100"),
          ledger("cat-2", "Taxes", "-5"),
        ])
        // The ledger parts of the categories the postings reach.
        .mockResolvedValueOnce([
          ledger("cat-1", "Groceries", "-100"),
          ledger("cat-2", "Taxes", "-5"),
        ]);
      const posting = (
        id: string,
        name: string,
        total: string,
        inv: string,
      ) => ({
        id,
        name,
        categoryType: "expense",
        currencyCode: "CAD",
        total,
        magnitude: total.replace("-", ""),
        count: 0,
        splitIds: [inv],
        provisionalCount: 0,
        group_key: `${id}#${name}|CAD`,
      });
      postingReads = [
        [
          posting("cat-1", "Groceries", "-20.3", "inv-1"),
          posting("cat-2", "Taxes", "-100", "inv-2"),
        ],
      ];

      const result = await service.getGroupedTotals(userId, {
        groupBy: "category",
        limit: 1,
      });

      // Taxes comes to 105 with its posting and Groceries to 120.3, so
      // Groceries keeps the one place, counted with its posting's transaction.
      expect(result).toEqual([
        expect.objectContaining({ id: "cat-1", total: -120.3, count: 2 }),
      ]);
      expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
        "NOT EXISTS (SELECT 1 FROM investment_transactions it WHERE it.transaction_id = transaction.id)",
      );
      const [sql, params] = postingQuery.mock.calls.find(([text]) =>
        String(text).includes("investment_transaction_charges"),
      )!;
      expect(String(sql)).toContain("p.user_id = $1");
      expect(params).toEqual([userId, "CAD"]);
    });

    it("takes an unreconciled posting from before a cycle's start, as the ledger half does", async () => {
      await service.getGroupedTotals(userId, {
        groupBy: "category",
        startDate: "2026-06-01",
        includeUnreconciledBeforeStart: true,
      });
      const [sql, params] = postingQuery.mock.calls.find(([text]) =>
        String(text).includes("investment_transaction_charges"),
      )!;
      expect(String(sql)).toContain("p.status IS DISTINCT FROM 'RECONCILED'");
      expect(String(sql)).not.toContain("p.transaction_date >= $3\n");
      expect(params).toContain("2026-06-01");
    });

    it("reads no posting for a filter a posting has no field for", async () => {
      await service.getGroupedTotals(userId, {
        groupBy: "category",
        payeeIds: ["payee-1"],
      });
      expect(
        postingQuery.mock.calls.filter(([text]) =>
          String(text).includes("investment_transaction_charges"),
        ),
      ).toEqual([]);
    });

    it("widens the ownership predicate by the authorized joint ids", async () => {
      await service.getGroupedTotals(userId, {
        groupBy: "payee",
        jointAccountIds: ["acc-joint-1"],
      });

      expect(mockQueryBuilder.orWhere).toHaveBeenCalledWith(
        "transaction.accountId IN (:...analyticsScopeJointIds)",
        { analyticsScopeJointIds: ["acc-joint-1"] },
      );
    });

    it("groups by category with split-aware id and name expressions", async () => {
      userPreferenceRepository.findOne.mockResolvedValue({
        defaultCurrency: "CAD",
      });
      mockQueryBuilder.getRawMany.mockResolvedValue([
        {
          id: "cat-1",
          name: "Groceries",
          categoryType: "expense",
          currencyCode: "CAD",
          total: "-450.7512",
          magnitude: "450.7512",
          count: "12",
        },
        {
          id: null,
          name: null,
          currencyCode: "CAD",
          total: "-25.25",
          magnitude: "25.25",
          count: "2",
        },
      ]);

      const result = await service.getGroupedTotals(userId, {
        groupBy: "category",
      });

      expect(mockQueryBuilder.leftJoin).toHaveBeenCalledWith(
        "transaction.category",
        "groupCat",
      );
      expect(mockQueryBuilder.leftJoin).toHaveBeenCalledWith(
        "splits.category",
        "groupSplitCat",
      );
      expect(mockQueryBuilder.select).toHaveBeenCalledWith(
        "COALESCE(splits.categoryId, transaction.categoryId)",
        "id",
      );
      // Transfers with no category are excluded from the Uncategorized bucket:
      // keep rows with a resolved category, or that are not transfers.
      expect(mockQueryBuilder.where).toHaveBeenCalledWith(
        "COALESCE(splits.categoryId, transaction.categoryId) IS NOT NULL",
      );
      // A split's transfer line is a transfer too, not uncategorised.
      expect(mockQueryBuilder.orWhere).toHaveBeenCalledWith(
        "transaction.isTransfer = false AND splits.transferAccountId IS NULL",
      );
      // The group's type labels a Transfer category's group a transfer
      // (docs/specs/transfer-categories.md section 9).
      expect(mockQueryBuilder.addSelect).toHaveBeenCalledWith(
        "COALESCE(groupSplitCat.categoryType, groupCat.categoryType)",
        "categoryType",
      );
      expect(result).toEqual([
        {
          id: "cat-1",
          name: "Groceries",
          categoryType: "expense",
          currencyCode: "CAD",
          total: -450.7512,
          count: 12,
          provisionalCount: 0,
          convertedCurrency: "CAD",
          convertedTotal: -450.7512,
        },
        {
          id: null,
          name: null,
          categoryType: null,
          currencyCode: "CAD",
          total: -25.25,
          count: 2,
          provisionalCount: 0,
          convertedCurrency: "CAD",
          convertedTotal: -25.25,
        },
      ]);
    });

    it("keeps free-text payees apart when converting them (issue #2106)", async () => {
      userPreferenceRepository.findOne.mockResolvedValue({
        defaultCurrency: "CAD",
      });
      const part = (name: string, total: string) => ({
        id: null,
        name,
        currencyCode: "USD",
        fx_day: "2026-01-12",
        fx_original_currency: null,
        fx_exchange_rate: "1",
        total,
        magnitude: total.replace("-", ""),
        count: "1",
      });
      mockQueryBuilder.getRawMany.mockResolvedValueOnce([
        part("Cafe A", "-10"),
        part("Shop B", "-90"),
      ]);
      givenRates([storedRate("USD", "CAD", 1.25, "2026-01-10")]);

      const result = await service.getGroupedTotals(userId, {
        groupBy: "payee",
      });

      // Largest first, as the read used to order them.
      expect(result.map((r) => [r.name, r.convertedTotal])).toEqual([
        ["Shop B", -112.5],
        ["Cafe A", -12.5],
      ]);
    });

    it("counts each group's provisional legs over its parts", async () => {
      userPreferenceRepository.findOne.mockResolvedValue({
        defaultCurrency: "CAD",
      });
      const part = (id: string | null, provisionalCount: string) => ({
        id,
        name: id === null ? null : "Groceries",
        currencyCode: "CAD",
        total: "80",
        magnitude: "80",
        count: "1",
        provisionalCount,
      });
      mockQueryBuilder.getRawMany.mockResolvedValueOnce([
        part("cat-1", "1"),
        part("cat-1", "1"),
        part(null, "0"),
      ]);

      const result = await service.getGroupedTotals(userId, {
        groupBy: "category",
      });

      expect(mockQueryBuilder.addSelect).toHaveBeenCalledWith(
        "COUNT(DISTINCT transaction.id) FILTER (WHERE splits.id IS NULL AND transaction.amountIsProvisional = true)",
        "provisionalCount",
      );
      expect(result.map((r) => [r.id, r.provisionalCount])).toEqual([
        ["cat-1", 2],
        [null, 0],
      ]);
    });

    it("converts a foreign group at its rows' own rates and dates (issue #2106)", async () => {
      userPreferenceRepository.findOne.mockResolvedValue({
        defaultCurrency: "CAD",
      });
      const part = (
        id: string | null,
        day: string,
        total: string,
        own?: { currency: string; rate: string },
      ) => ({
        id,
        name: id === null ? null : "Groceries",
        currencyCode: "USD",
        fx_day: day,
        fx_original_currency: own?.currency ?? null,
        fx_exchange_rate: own?.rate ?? "1",
        total,
        magnitude: total.replace("-", ""),
        count: "1",
      });
      mockQueryBuilder.getRawMany.mockResolvedValueOnce([
        part("cat-1", "2026-01-12", "-100"),
        // Settled into CAD at its own 1.30: 130 CAD, whatever the market said.
        part("cat-1", "2026-06-12", "-100", {
          currency: "CAD",
          rate: "0.7692307692",
        }),
        part("cat-1", "2026-06-12", "-100"),
        part(null, "2026-01-12", "-10"),
      ]);
      givenRates([
        storedRate("USD", "CAD", 1.25, "2026-01-10"),
        storedRate("USD", "CAD", 1.4, "2026-06-10"),
      ]);

      const result = await service.getGroupedTotals(userId, {
        groupBy: "category",
      });

      expect(result).toEqual([
        {
          id: "cat-1",
          name: "Groceries",
          categoryType: null,
          currencyCode: "USD",
          total: -300,
          count: 3,
          provisionalCount: 0,
          convertedCurrency: "CAD",
          convertedTotal: -395,
        },
        {
          id: null,
          name: null,
          categoryType: null,
          currencyCode: "USD",
          total: -10,
          count: 1,
          provisionalCount: 0,
          convertedCurrency: "CAD",
          convertedTotal: -12.5,
        },
      ]);
      // One read of the filtered rows (issue #2130), split by day and own
      // rate outside the reporting currency.
      expect(mockQueryBuilder.getRawMany).toHaveBeenCalledTimes(1);
      expect(mockQueryBuilder.setParameter).toHaveBeenCalledWith(
        "fxReportingCurrency",
        "CAD",
      );
    });

    it("withholds a group's converted total while a part has no rate", async () => {
      userPreferenceRepository.findOne.mockResolvedValue({
        defaultCurrency: "CAD",
      });
      mockQueryBuilder.getRawMany.mockResolvedValueOnce([
        {
          id: "cat-1",
          name: "Groceries",
          currencyCode: "USD",
          fx_day: "2026-01-12",
          fx_original_currency: null,
          fx_exchange_rate: "1",
          total: "-100",
          magnitude: "100",
          count: "1",
        },
        // No rate on or before this day.
        {
          id: "cat-1",
          name: "Groceries",
          currencyCode: "USD",
          fx_day: "2025-01-12",
          fx_original_currency: null,
          fx_exchange_rate: "1",
          total: "20",
          magnitude: "20",
          count: "1",
        },
      ]);
      givenRates([storedRate("USD", "CAD", 1.25, "2026-01-10")]);

      const result = await service.getGroupedTotals(userId, {
        groupBy: "category",
      });

      expect(result).toEqual([
        expect.objectContaining({
          id: "cat-1",
          total: -80,
          count: 2,
          convertedTotal: null,
        }),
      ]);
    });

    it("groups by payee falling back to the free-text payee name", async () => {
      await service.getGroupedTotals(userId, {
        groupBy: "payee",
        payeeIds: undefined,
        categoryIds: ["cat-9"],
      });

      expect(mockQueryBuilder.leftJoin).toHaveBeenCalledWith(
        "transaction.payee",
        "groupPayee",
      );
      expect(mockQueryBuilder.select).toHaveBeenCalledWith(
        "transaction.payeeId",
        "id",
      );
      expect(mockQueryBuilder.addSelect).toHaveBeenCalledWith(
        "COALESCE(groupPayee.name, transaction.payeeName)",
        "name",
      );
      // Category filter flows through the shared filtered query.
      expect(categoriesRepository.find).toHaveBeenCalled();
    });

    it("orders by absolute total and clamps the limit", async () => {
      // 600 payees in the reporting currency, the smallest first.
      const rows = Array.from({ length: 600 }, (_, i) => ({
        id: `payee-${i}`,
        name: `Payee ${i}`,
        currencyCode: "USD",
        fx_day: null,
        fx_original_currency: null,
        fx_exchange_rate: null,
        total: String(-(i + 1)),
        magnitude: String(i + 1),
        count: "1",
      }));
      mockQueryBuilder.getRawMany.mockResolvedValue(rows);

      const clamped = await service.getGroupedTotals(userId, {
        groupBy: "payee",
        limit: 9999,
      });

      expect(mockQueryBuilder.addSelect).toHaveBeenCalledWith(
        "SUM(ABS(COALESCE(splits.amount, transaction.amount)))",
        "magnitude",
      );
      expect(clamped).toHaveLength(500);
      expect(clamped[0].id).toBe("payee-599");
      expect(clamped[499].id).toBe("payee-100");

      const byDefault = await service.getGroupedTotals(userId, {
        groupBy: "payee",
      });
      expect(byDefault).toHaveLength(100);
    });

    it("ranks a group by the magnitude of all its parts", async () => {
      userPreferenceRepository.findOne.mockResolvedValue({
        defaultCurrency: "CAD",
      });
      const part = (id: string, day: string, magnitude: string) => ({
        id,
        name: id,
        currencyCode: "USD",
        fx_day: day,
        fx_original_currency: null,
        fx_exchange_rate: "1",
        total: `-${magnitude}`,
        magnitude,
        count: "1",
      });
      // "split" is 30 + 30 over two days: larger than "single"'s 50 once
      // folded, though each of its parts is smaller.
      mockQueryBuilder.getRawMany.mockResolvedValueOnce([
        part("single", "2026-01-12", "50"),
        part("split", "2026-01-12", "30"),
        part("split", "2026-01-13", "30"),
      ]);

      const result = await service.getGroupedTotals(userId, {
        groupBy: "payee",
        limit: 1,
      });

      expect(result.map((r) => [r.id, r.total])).toEqual([["split", -60]]);
    });

    it("returns an empty array when nothing matches", async () => {
      mockQueryBuilder.getRawMany.mockResolvedValue([]);

      const result = await service.getGroupedTotals(userId, {
        groupBy: "category",
        startDate: "2026-01-01",
        endDate: "2026-06-30",
      });

      expect(result).toEqual([]);
      expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
        "transaction.transactionDate >= :startDate",
        { startDate: "2026-01-01" },
      );
    });

    it("also keeps unreconciled pre-start charges when the flag is set", async () => {
      await service.getGroupedTotals(userId, {
        groupBy: "payee",
        startDate: "2026-06-10",
        endDate: "2026-07-09",
        includeUnreconciledBeforeStart: true,
      });

      // The plain start-date lower bound is replaced by an OR that also keeps
      // pre-cycle charges that are not yet reconciled (or voided).
      expect(mockQueryBuilder.where).toHaveBeenCalledWith(
        "transaction.transactionDate >= :startDate",
        { startDate: "2026-06-10" },
      );
      expect(mockQueryBuilder.orWhere).toHaveBeenCalledWith(
        "(transaction.status IS NULL OR transaction.status NOT IN ('RECONCILED', 'VOID'))",
      );
      // endDate stays a hard upper bound.
      expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
        "transaction.transactionDate <= :endDate",
        { endDate: "2026-07-09" },
      );
      // The unconditional start-date andWhere is not used in this mode.
      expect(mockQueryBuilder.andWhere).not.toHaveBeenCalledWith(
        "transaction.transactionDate >= :startDate",
        { startDate: "2026-06-10" },
      );
    });
  });

  describe("getTransactionBreakdownByTagKey", () => {
    /**
     * `readTopGroupParts` runs the grouped read as SQL of its own on the
     * manager. Serve it from the query builder's mocked rows, each keyed as the
     * read keys its group and bounded to the largest `limit` groups as the SQL
     * bounds them; every other `query` is the rate history in `rates`.
     */
    let rates: unknown[] = [];
    const givenRates = (rows: unknown[]) => {
      rates = rows;
    };
    const routeGroupedRead = () => {
      rates = [];
      managerMock.query.mockImplementation(
        async (sql: string, params: unknown[] = []) => {
          if (!sql.includes("WITH parts")) return rates;
          const magnitude = /SUM\(parts\."(\w+)"\)/.exec(sql)?.[1] ?? "total";
          const limit = params[params.length - 1] as number;
          const rows = (
            (await mockQueryBuilder.getRawMany()) as Record<string, any>[]
          ).map((row) => ({
            ...row,
            group_key:
              "value" in row
                ? `${row.value}|${row.currencyCode}`
                : `${row.id ?? ""}#${row.name ?? ""}|${row.currencyCode}`,
          }));
          const sizes = new Map<string, number>();
          for (const row of rows) {
            sizes.set(
              row.group_key,
              (sizes.get(row.group_key) ?? 0) +
                Math.abs(Number(row[magnitude])),
            );
          }
          const kept = new Set(
            [...sizes.entries()]
              .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
              .slice(0, limit)
              .map(([key]) => key),
          );
          return rows.filter((row) => kept.has(row.group_key));
        },
      );
    };

    beforeEach(routeGroupedRead);

    it("maps per-currency rows keyed by the parsed tag value", async () => {
      userPreferenceRepository.findOne.mockResolvedValue({
        defaultCurrency: "CAD",
      });
      mockQueryBuilder.getRawMany.mockResolvedValue([
        {
          value: "poland",
          currencyCode: "CAD",
          total: "100",
          magnitude: "100",
          count: "1",
        },
        {
          value: "usa",
          currencyCode: "CAD",
          total: "200",
          magnitude: "200",
          count: "2",
        },
      ]);

      const result = await service.getTransactionBreakdownByTagKey(
        "user-1",
        "country",
        { accountIds: ["a1"] },
      );

      expect(result).toEqual([
        {
          id: "usa",
          name: "usa",
          currencyCode: "CAD",
          total: 200,
          count: 2,
          provisionalCount: 0,
          convertedCurrency: "CAD",
          convertedTotal: 200,
        },
        {
          id: "poland",
          name: "poland",
          currencyCode: "CAD",
          total: 100,
          count: 1,
          provisionalCount: 0,
          convertedCurrency: "CAD",
          convertedTotal: 100,
        },
      ]);
      // Each value counts its provisional legs, as the grouped totals do.
      expect(mockQueryBuilder.addSelect).toHaveBeenCalledWith(
        "COUNT(DISTINCT transaction.id) FILTER (WHERE splits.id IS NULL AND transaction.amountIsProvisional = true)",
        "provisionalCount",
      );
      // Joins the posting's tags -- its row's and a split line's own -- and
      // groups by value + currency (INV-REPORT-006).
      expect(mockQueryBuilder.innerJoin).toHaveBeenCalledWith(
        Tag,
        "brkTag",
        expect.stringContaining("transaction_split_tags"),
      );
      expect(mockQueryBuilder.addGroupBy).toHaveBeenCalledWith(
        "transaction.currencyCode",
      );
    });

    it("converts a foreign value's parts at their own dates in the one read", async () => {
      userPreferenceRepository.findOne.mockResolvedValue({
        defaultCurrency: "CAD",
      });
      const part = (day: string, total: string) => ({
        value: "usa",
        currencyCode: "USD",
        fx_day: day,
        fx_original_currency: null,
        fx_exchange_rate: "1",
        total,
        magnitude: total,
        count: "1",
      });
      mockQueryBuilder.getRawMany.mockResolvedValueOnce([
        part("2026-01-12", "100"),
        part("2026-06-12", "100"),
      ]);
      givenRates([
        storedRate("USD", "CAD", 1.25, "2026-01-10"),
        storedRate("USD", "CAD", 1.4, "2026-06-10"),
      ]);

      const result = await service.getTransactionBreakdownByTagKey(
        "user-1",
        "country",
        {},
      );

      expect(result).toEqual([
        {
          id: "usa",
          name: "usa",
          currencyCode: "USD",
          total: 200,
          count: 2,
          provisionalCount: 0,
          convertedCurrency: "CAD",
          convertedTotal: 265,
        },
      ]);
      expect(mockQueryBuilder.getRawMany).toHaveBeenCalledTimes(1);
    });

    it("binds the key (never interpolates it)", async () => {
      mockQueryBuilder.getRawMany.mockResolvedValue([]);

      await service.getTransactionBreakdownByTagKey("user-1", "Country", {});

      expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
        "LOWER(TRIM(SPLIT_PART(brkTag.name, ':', 1))) = LOWER(:brkKey)",
        { brkKey: "Country" },
      );
    });
  });

  describe("getFxFeeSummary", () => {
    it("returns empty array when the account has no foreign transactions", async () => {
      mockQueryBuilder.getRawMany.mockResolvedValue([]);

      const result = await service.getFxFeeSummary(userId, "acc-1");

      expect(result).toEqual([]);
    });

    it("maps monthly rows per paid currency with numeric fee totals", async () => {
      userPreferenceRepository.findOne.mockResolvedValue({
        defaultCurrency: "CAD",
      });
      mockQueryBuilder.getRawMany.mockResolvedValue([
        { month: "2026-01", currencyCode: "EUR", feeTotal: "12.5", count: "3" },
        { month: "2026-01", currencyCode: "USD", feeTotal: "0", count: "2" },
        { month: "2026-02", currencyCode: "EUR", feeTotal: "4.25", count: "1" },
      ]);

      const result = await service.getFxFeeSummary(userId, "acc-1");

      // The account is in the reporting currency, so the fee is its own figure.
      const same = { convertedCurrency: "CAD" };
      expect(result).toEqual([
        {
          month: "2026-01",
          currencyCode: "EUR",
          feeTotal: 12.5,
          count: 3,
          ...same,
          convertedFeeTotal: 12.5,
        },
        {
          month: "2026-01",
          currencyCode: "USD",
          feeTotal: 0,
          count: 2,
          ...same,
          convertedFeeTotal: 0,
        },
        {
          month: "2026-02",
          currencyCode: "EUR",
          feeTotal: 4.25,
          count: 1,
          ...same,
          convertedFeeTotal: 4.25,
        },
      ]);
    });

    it("converts a foreign account's fees at each transaction's own date (issue #2106)", async () => {
      userPreferenceRepository.findOne.mockResolvedValue({
        defaultCurrency: "USD",
      });
      mockQueryBuilder.getRawMany
        .mockResolvedValueOnce([
          { month: "2026-01", currencyCode: "EUR", feeTotal: "20", count: "2" },
        ])
        .mockResolvedValueOnce([
          {
            month: "2026-01",
            currencyCode: "EUR",
            txDate: "2026-01-05",
            exchangeRate: "1.5",
            feeTotal: "10",
          },
          {
            month: "2026-01",
            currencyCode: "EUR",
            txDate: "2026-01-25",
            exchangeRate: "1.5",
            feeTotal: "10",
          },
        ]);
      managerMock.query.mockResolvedValue([
        storedRate("USD", "CAD", 1.25, "2026-01-04"),
        storedRate("USD", "CAD", 1.6, "2026-01-24"),
      ]);

      const result = await service.getFxFeeSummary(userId, "acc-1");

      // 10 CAD at 1.25 plus 10 CAD at 1.60 per USD.
      expect(result).toEqual([
        {
          month: "2026-01",
          currencyCode: "EUR",
          feeTotal: 20,
          count: 2,
          convertedCurrency: "USD",
          convertedFeeTotal: 14.25,
        },
      ]);
    });

    it("reads a converted fee total once at the reporting currency's places (issue #2413)", async () => {
      userPreferenceRepository.findOne.mockResolvedValue({
        defaultCurrency: "USD",
      });
      mockQueryBuilder.getRawMany
        .mockResolvedValueOnce([
          {
            month: "2026-01",
            currencyCode: "EUR",
            feeTotal: "3.1312",
            count: "1",
          },
        ])
        .mockResolvedValueOnce([
          {
            month: "2026-01",
            currencyCode: "EUR",
            txDate: "2026-01-05",
            exchangeRate: "1.5",
            feeTotal: "3.1312",
          },
        ]);
      managerMock.query.mockResolvedValue([
        storedRate("USD", "CAD", 1.25, "2026-01-04"),
      ]);

      const result = await service.getFxFeeSummary(userId, "acc-1");

      // 3.1312 CAD at 1.25 is 2.50496 USD, read once at USD's two places:
      // 2.50, where four places then two read 2.505 and 2.51. No page adds
      // these rows any more; the report's totals come from getFxFeeTotals.
      // The fee in the account's own currency is the posted figure and keeps
      // its precision.
      expect(result[0].convertedFeeTotal).toBe(2.5);
      expect(result[0].feeTotal).toBe(3.1312);
    });

    it("scopes to the user and account and excludes void and child rows", async () => {
      mockQueryBuilder.getRawMany.mockResolvedValue([]);

      await service.getFxFeeSummary(userId, "acc-1");

      expect(mockQueryBuilder.where).toHaveBeenCalledWith(
        "transaction.userId = :userId",
        { userId },
      );
      expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
        "transaction.accountId = :accountId",
        { accountId: "acc-1" },
      );
      expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
        "transaction.originalCurrencyCode IS NOT NULL",
      );
      expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
        "transaction.parentTransactionId IS NULL",
      );
      expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
        "transaction.status != :voidStatus",
        { voidStatus: "VOID" },
      );
      expect(mockQueryBuilder.addGroupBy).toHaveBeenCalledWith(
        "transaction.originalCurrencyCode",
      );
    });

    it("derives the fee from the folded-in amount for every foreign entry", async () => {
      mockQueryBuilder.getRawMany.mockResolvedValue([]);

      await service.getFxFeeSummary(userId, "acc-1");

      const feeSelect = mockQueryBuilder.addSelect.mock.calls.find(
        ([, alias]) => alias === "feeTotal",
      );
      expect(feeSelect).toBeDefined();
      const expr = feeSelect[0] as string;
      // The fee is folded into amount for both ordinary and split entries.
      expect(expr).toContain(
        "ROUND(transaction.originalAmount * transaction.exchangeRate, CAST(:feeDecimals AS int)) - transaction.amount",
      );
      // A fiat account re-derives the base at the four places it always did.
      expect(mockQueryBuilder.setParameter).toHaveBeenCalledWith(
        "feeDecimals",
        4,
      );
      // No dependency on any fee-split join.
      expect(expr).not.toContain("fxFeeSplit");
      expect(mockQueryBuilder.leftJoin).not.toHaveBeenCalled();
    });

    it("re-derives a BTC account's fee at the coin's eight places (INV-MONEY-001)", async () => {
      accountsRepository.findOne.mockResolvedValue({
        id: "acc-1",
        currencyCode: "BTC",
      });
      mockQueryBuilder.getRawMany.mockResolvedValue([
        {
          month: "2026-03",
          currencyCode: "CAD",
          feeTotal: "0.00002500",
          count: "1",
        },
      ]);

      const result = await service.getFxFeeSummary(userId, "acc-1");

      expect(mockQueryBuilder.setParameter).toHaveBeenCalledWith(
        "feeDecimals",
        8,
      );
      // A 2,500-sat fee, which four places read as zero.
      expect(result).toMatchObject([
        { month: "2026-03", currencyCode: "CAD", feeTotal: 0.000025, count: 1 },
      ]);
    });
  });

  describe("getFxFeeTotals", () => {
    const feeRow = (month: string, txDate: string, feeTotal: string) => ({
      month,
      currencyCode: "EUR",
      txDate,
      exchangeRate: "1.5",
      feeTotal,
      count: "1",
    });

    // Three CAD fees of 3.1312 at 1.25 CAD per USD are 2.50496 USD each: the
    // page added the three rows' readings into a quarter and a grand total of
    // 7.50 where the fees come to 7.51 (issue #2413).
    it("folds every fee before reading a column, the total or an average", async () => {
      userPreferenceRepository.findOne.mockResolvedValue({
        defaultCurrency: "USD",
      });
      accountsRepository.find = jest.fn().mockResolvedValue([
        { id: "acc-cad", currencyCode: "CAD" },
        { id: "acc-usd", currencyCode: "USD" },
      ]);
      mockQueryBuilder.getRawMany
        .mockResolvedValueOnce([
          feeRow("2026-01", "2026-01-05", "3.1312"),
          feeRow("2026-02", "2026-02-05", "3.1312"),
          feeRow("2026-03", "2026-03-05", "3.1312"),
        ])
        .mockResolvedValueOnce([]);
      managerMock.query.mockResolvedValue([
        storedRate("USD", "CAD", 1.25, "2026-01-04"),
        storedRate("USD", "CAD", 1.25, "2026-02-04"),
        storedRate("USD", "CAD", 1.25, "2026-03-04"),
      ]);

      const result = await service.getFxFeeTotals(userId, [
        "acc-cad",
        "acc-usd",
      ]);

      expect(result.currency).toBe("USD");
      expect(result.total).toBe(7.51);
      expect(result.count).toBe(3);
      expect(
        result.byGranularity.month.buckets.map((bucket) => bucket.total),
      ).toEqual([2.5, 2.5, 2.5]);
      expect(result.byGranularity.quarter.buckets[0].total).toBe(7.51);
      expect(result.missingCurrencies).toEqual([]);
      expect(result.excludedCount).toBe(0);
    });

    it("keeps one shared account currency unconverted", async () => {
      userPreferenceRepository.findOne.mockResolvedValue({
        defaultCurrency: "USD",
      });
      accountsRepository.find = jest.fn().mockResolvedValue([
        { id: "acc-1", currencyCode: "CAD" },
        { id: "acc-2", currencyCode: "CAD" },
      ]);
      mockQueryBuilder.getRawMany
        .mockResolvedValueOnce([feeRow("2026-01", "2026-01-05", "1.005")])
        .mockResolvedValueOnce([feeRow("2026-01", "2026-01-09", "1.005")]);

      const result = await service.getFxFeeTotals(userId, ["acc-1", "acc-2"]);

      expect(result.currency).toBe("CAD");
      expect(result.total).toBe(2.01);
      expect(result.byGranularity.month.buckets).toEqual([
        {
          key: "2026-01",
          periodStart: "2026-01-01",
          total: 2.01,
          knownTotal: 2.01,
          count: 2,
        },
      ]);
      expect(managerMock.query).not.toHaveBeenCalled();
    });

    it("leaves out a month's fees with no rate, naming the account's currency", async () => {
      userPreferenceRepository.findOne.mockResolvedValue({
        defaultCurrency: "USD",
      });
      accountsRepository.find = jest.fn().mockResolvedValue([
        { id: "acc-cad", currencyCode: "CAD" },
        { id: "acc-usd", currencyCode: "USD" },
      ]);
      mockQueryBuilder.getRawMany
        .mockResolvedValueOnce([feeRow("2026-01", "2026-01-05", "5")])
        .mockResolvedValueOnce([feeRow("2026-01", "2026-01-05", "2")]);

      const result = await service.getFxFeeTotals(userId, [
        "acc-cad",
        "acc-usd",
      ]);

      // The USD fee alone is a subtotal: no figure over January is a total.
      expect(result.total).toBeNull();
      expect(result.knownTotal).toBe(2);
      expect(result.byGranularity.month.buckets).toEqual([
        expect.objectContaining({ key: "2026-01", total: null, knownTotal: 2 }),
      ]);
      expect(result.byGranularity.month.periodAverage).toBeNull();
      expect(result.byGranularity.month.knownPeriodAverage).toBe(2);
      expect(result.missingCurrencies).toEqual(["CAD"]);
      expect(result.excludedCount).toBe(1);
      expect(JSON.stringify(result)).not.toContain('"knownTotal":7');
    });

    it("narrows to the paid currencies asked for and scopes to the user", async () => {
      accountsRepository.find = jest
        .fn()
        .mockResolvedValue([{ id: "acc-1", currencyCode: "CAD" }]);

      await service.getFxFeeTotals(userId, ["acc-1"], ["EUR"]);

      expect(accountsRepository.find).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ userId }),
        }),
      );
      expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
        "transaction.originalCurrencyCode IN (:...currencyCodes)",
        { currencyCodes: ["EUR"] },
      );
      expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
        "transaction.status != :voidStatus",
        { voidStatus: "VOID" },
      );
    });

    it("answers no figures for no accounts without reading any", async () => {
      accountsRepository.find = jest.fn();

      const result = await service.getFxFeeTotals(userId, []);

      expect(accountsRepository.find).not.toHaveBeenCalled();
      expect(result.total).toBe(0);
      expect(result.byGranularity.year.buckets).toEqual([]);
    });
  });
});
