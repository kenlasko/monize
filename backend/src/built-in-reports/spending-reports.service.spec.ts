import { DataSource } from "typeorm";
import { Test, TestingModule } from "@nestjs/testing";
import { getRepositoryToken } from "@nestjs/typeorm";
import { SpendingReportsService } from "./spending-reports.service";
import { ReportCurrencyService } from "./report-currency.service";
import { Transaction } from "../transactions/entities/transaction.entity";
import { Category } from "../categories/entities/category.entity";
import { Payee } from "../payees/entities/payee.entity";
import { UserPreference } from "../users/entities/user-preference.entity";
import { ExchangeRateService } from "../currencies/exchange-rate.service";
import { Currency } from "../currencies/entities/currency.entity";
import {
  createScopedDbMocks,
  DataSourceMock,
  ManagerMock,
} from "../test-helpers/scoped-db-testing";
import {
  FIXTURE_TX_DATE,
  rateIndexOf,
} from "../test-helpers/report-rate-testing";
import { CATEGORY_TAX_DEFAULTS } from "../test-helpers/category-testing";

jest.mock("../common/db/scoped-db", () =>
  jest.requireActual("../test-helpers/scoped-db-testing").scopedDbMockModule(),
);

describe("SpendingReportsService", () => {
  let scopedManager: ManagerMock;
  let scopedDataSource: DataSourceMock;
  let service: SpendingReportsService;
  let transactionsRepository: Record<string, jest.Mock>;
  let categoriesRepository: Record<string, jest.Mock>;
  let payeesRepository: Record<string, jest.Mock>;
  let userPreferenceRepository: Record<string, jest.Mock>;
  let exchangeRateService: Record<string, jest.Mock>;

  const mockUserId = "user-1";

  const mockParentCategory: Category = {
    id: "cat-parent",
    userId: mockUserId,
    parentId: null,
    parent: null,
    children: [],
    name: "Food & Dining",
    description: null,
    icon: null,
    color: "#FF5733",
    categoryType: "expense",
    autoSign: null,
    isSystem: false,
    ...CATEGORY_TAX_DEFAULTS,
    createdAt: new Date("2025-01-01"),
  };

  const mockChildCategory: Category = {
    id: "cat-child",
    userId: mockUserId,
    parentId: "cat-parent",
    parent: null,
    children: [],
    name: "Groceries",
    description: null,
    icon: null,
    color: "#33FF57",
    categoryType: "expense",
    autoSign: null,
    isSystem: false,
    ...CATEGORY_TAX_DEFAULTS,
    createdAt: new Date("2025-01-02"),
  };

  const mockExchangeRates = [
    { fromCurrency: "EUR", toCurrency: "USD", rate: 1.1 },
    { fromCurrency: "GBP", toCurrency: "USD", rate: 1.27 },
    { fromCurrency: "USD", toCurrency: "CAD", rate: 1.36 },
  ];

  beforeEach(async () => {
    transactionsRepository = {
      query: jest.fn().mockResolvedValue([]),
    };

    categoriesRepository = {
      find: jest.fn().mockResolvedValue([]),
    };

    payeesRepository = {
      findByIds: jest.fn().mockResolvedValue([]),
    };

    userPreferenceRepository = {
      findOne: jest.fn().mockResolvedValue({ defaultCurrency: "USD" }),
    };

    exchangeRateService = {
      getRateIndex: jest.fn().mockResolvedValue(rateIndexOf(mockExchangeRates)),
    };

    ({ manager: scopedManager, dataSource: scopedDataSource } =
      createScopedDbMocks([
        [Transaction, transactionsRepository as never],
        [Category, categoriesRepository as never],
        [Payee, payeesRepository as never],
        [UserPreference, userPreferenceRepository as never],
        // A coin's places come from its row, as the real service reads them.
        [
          Currency,
          {
            find: jest
              .fn()
              .mockResolvedValue([{ code: "BTC", decimalPlaces: 8 }]),
          } as never,
        ],
      ]));

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SpendingReportsService,
        ReportCurrencyService,
        {
          provide: getRepositoryToken(Transaction),
          useValue: transactionsRepository,
        },
        {
          provide: getRepositoryToken(Category),
          useValue: categoriesRepository,
        },
        {
          provide: getRepositoryToken(Payee),
          useValue: payeesRepository,
        },
        {
          provide: getRepositoryToken(UserPreference),
          useValue: userPreferenceRepository,
        },
        {
          provide: ExchangeRateService,
          useValue: exchangeRateService,
        },
        { provide: DataSource, useValue: scopedDataSource },
      ],
    }).compile();

    service = module.get<SpendingReportsService>(SpendingReportsService);
  });

  // ---------------------------------------------------------------------------
  // getSpendingByCategory
  // ---------------------------------------------------------------------------
  describe("getSpendingByCategory", () => {
    it("returns empty data when no transactions exist", async () => {
      scopedManager.query.mockResolvedValue([]);
      categoriesRepository.find.mockResolvedValue([]);

      const result = await service.getSpendingByCategory(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
      );

      expect(result.data).toEqual([]);
      expect(result.totalSpending).toBe(0);
    });

    it("unions the investment category postings and reports the trading charges inside the total (spec 9.3 and 10)", async () => {
      categoriesRepository.find.mockResolvedValue([mockParentCategory]);
      scopedManager.query.mockResolvedValue([
        {
          category_id: mockParentCategory.id,
          currency_code: "USD",
          total: "100",
          trading_charges: null,
        },
        {
          category_id: mockParentCategory.id,
          currency_code: "USD",
          total: "25.25",
          trading_charges: "20.3",
        },
      ]);

      const result = await service.getSpendingByCategory(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
        { accountIds: ["acc-1"] },
      );

      const [sql, params] = scopedManager.query.mock.calls[0];
      const text = String(sql).replace(/\s+/g, " ");
      expect(text).toContain("UNION ALL");
      expect(text).toContain("FROM ( SELECT");
      expect(text).toContain("p.user_id = $1");
      expect(text).toContain("p.transaction_date <= $2");
      expect(text).toContain("p.transaction_date >= $4");
      expect(text).toContain("p.account_id = ANY($5::uuid[])");
      expect(params).toEqual([
        mockUserId,
        "2025-12-31",
        "USD",
        "2025-01-01",
        ["acc-1"],
      ]);
      expect(result.data).toEqual([
        expect.objectContaining({
          categoryId: mockParentCategory.id,
          total: 125.25,
          tradingCharges: 20.3,
        }),
      ]);
      expect(result.tradingCharges).toBe(20.3);
    });

    it("leaves the postings out of a tag view: a posting has no tag", async () => {
      scopedManager.query.mockResolvedValue([]);
      await service.getSpendingByCategory(mockUserId, undefined, "2025-12-31", {
        tagKey: "who",
        tagValue: "me",
      });
      const [sql] = scopedManager.query.mock.calls[0];
      expect(String(sql)).not.toContain("UNION ALL");
    });

    it("uses the net direction when a stored category has no type", async () => {
      categoriesRepository.find.mockResolvedValue([
        { ...mockParentCategory, categoryType: null },
      ]);
      scopedManager.query.mockResolvedValue([
        {
          category_id: mockParentCategory.id,
          bucket_id: mockParentCategory.id,
          classified: false,
          payee_id: null,
          payee_name: "Co-op",
          currency_code: "USD",
          tx_date: FIXTURE_TX_DATE,
          total: "-50",
        },
      ]);
      expect(
        await service.getSpendingByCategory(
          mockUserId,
          undefined,
          "2026-12-31",
        ),
      ).toMatchObject({ data: [], totalSpending: 0 });
      expect(
        await service.getSpendingByPayee(mockUserId, undefined, "2026-12-31"),
      ).toMatchObject({ data: [], totalSpending: 0 });
    });

    it("aggregates spending by parent category with rollup", async () => {
      scopedManager.query.mockResolvedValue([
        {
          category_id: "cat-child",
          currency_code: "USD",
          tx_date: FIXTURE_TX_DATE,
          total: "150.00",
        },
        {
          category_id: "cat-parent",
          currency_code: "USD",
          tx_date: FIXTURE_TX_DATE,
          total: "50.00",
        },
      ]);
      categoriesRepository.find.mockResolvedValue([
        mockParentCategory,
        mockChildCategory,
      ]);

      const result = await service.getSpendingByCategory(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
      );

      expect(result.data).toHaveLength(1);
      expect(result.data[0].categoryId).toBe("cat-parent");
      expect(result.data[0].categoryName).toBe("Food & Dining");
      expect(result.data[0].total).toBe(200);
      expect(result.totalSpending).toBe(200);
    });

    it("withholds the total and names the currency when a rate is missing", async () => {
      // JPY has no rate into USD in the fixture. The honest answer is neither
      // the smaller number presented as a total nor the raw yen added to
      // dollars, which is what the report did before.
      scopedManager.query.mockResolvedValue([
        {
          category_id: "cat-parent",
          currency_code: "USD",
          tx_date: FIXTURE_TX_DATE,
          total: "100.00",
        },
        {
          category_id: "cat-parent",
          currency_code: "JPY",
          tx_date: FIXTURE_TX_DATE,
          total: "50000.00",
        },
      ]);
      categoriesRepository.find.mockResolvedValue([mockParentCategory]);

      const result = await service.getSpendingByCategory(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
      );

      expect(result.totalSpending).toBeNull();
      expect(result.knownSpending).toBe(100);
      expect(result.data[0].total).toBe(100);
      expect(result.data[0].percentage).toBeUndefined();
      expect(result.missingCurrencies).toEqual(["JPY"]);
      expect(result.excludedCount).toBe(1);
      expect(result.currency).toBe("USD");
    });

    describe("a past period's rate (issue #2106)", () => {
      beforeEach(() => {
        categoriesRepository.find.mockResolvedValue([mockParentCategory]);
        exchangeRateService.getRateIndex.mockResolvedValue(
          rateIndexOf([
            {
              fromCurrency: "EUR",
              toCurrency: "USD",
              rate: 1.05,
              rateDate: "2025-01-10",
            },
            {
              fromCurrency: "EUR",
              toCurrency: "USD",
              rate: 1.15,
              rateDate: "2025-06-02",
            },
            // Today's rate, which a past row must never be converted at.
            {
              fromCurrency: "EUR",
              toCurrency: "USD",
              rate: 1.3,
              rateDate: "2026-11-01",
            },
          ]),
        );
      });

      it("converts each foreign row at the rate on its own date", async () => {
        scopedManager.query.mockResolvedValue([
          {
            category_id: "cat-parent",
            currency_code: "EUR",
            tx_date: "2025-01-15",
            own_rate: null,
            total: "100.00",
          },
          {
            category_id: "cat-parent",
            currency_code: "EUR",
            tx_date: "2025-06-20",
            own_rate: null,
            total: "100.00",
          },
        ]);

        const result = await service.getSpendingByCategory(
          mockUserId,
          "2025-01-01",
          "2025-12-31",
        );

        // 100 EUR at 1.05 plus 100 EUR at 1.15; at today's 1.30 it read 260.
        expect(result.totalSpending).toBe(220);
        expect(result.data[0].total).toBe(220);
        const [currencies, to, start, end] =
          exchangeRateService.getRateIndex.mock.calls[0];
        expect([...currencies]).toEqual(["EUR"]);
        expect([to, start, end]).toEqual(["USD", "2025-01-15", "2025-06-20"]);
      });

      it("leaves a category out whole when one of its days has no rate", async () => {
        // A 100 EUR debit in June converts; its 100 EUR refund from 2024, with
        // no admissible rate, does not. Keeping the debit alone would report
        // spending that netted to nothing.
        scopedManager.query.mockResolvedValue([
          {
            category_id: "cat-parent",
            currency_code: "EUR",
            tx_date: "2025-06-20",
            own_rate: null,
            total: "100.00",
          },
          {
            category_id: "cat-parent",
            currency_code: "EUR",
            tx_date: "2024-01-05",
            own_rate: null,
            total: "-100.00",
          },
        ]);

        const result = await service.getSpendingByCategory(
          mockUserId,
          "2024-01-01",
          "2025-12-31",
        );

        expect(result.data).toEqual([]);
        expect(result.totalSpending).toBeNull();
        expect(result.excludedCount).toBe(1);
        expect(result.missingCurrencies).toEqual(["EUR"]);
      });

      it("converts a row that settled into the reporting currency at its own rate", async () => {
        scopedManager.query.mockResolvedValue([
          {
            category_id: "cat-parent",
            currency_code: "EUR",
            tx_date: "2025-01-15",
            // 0.80 EUR per USD: 100 EUR settled 125 USD.
            own_rate: "0.8",
            total: "100.00",
          },
        ]);

        const result = await service.getSpendingByCategory(
          mockUserId,
          "2025-01-01",
          "2025-12-31",
        );

        expect(result.totalSpending).toBe(125);
        expect(exchangeRateService.getRateIndex).not.toHaveBeenCalled();
      });

      it("splits a foreign aggregate by day and keeps a home one whole, in SQL", async () => {
        scopedManager.query.mockResolvedValue([]);

        await service.getSpendingByCategory(
          mockUserId,
          "2025-01-01",
          "2025-12-31",
        );

        const [sql, params] = scopedManager.query.mock.calls[0];
        expect(sql).toContain("WHEN t.currency_code = $3::text THEN NULL");
        expect(sql).toContain("AS own_rate");
        expect(sql).toMatch(/GROUP BY .*tx_date, own_rate/);
        expect(params[2]).toBe("USD");
      });
    });

    it("reports a complete total when every row converted", async () => {
      scopedManager.query.mockResolvedValue([
        {
          category_id: "cat-parent",
          currency_code: "USD",
          tx_date: FIXTURE_TX_DATE,
          total: "100.00",
        },
        {
          category_id: "cat-parent",
          currency_code: "EUR",
          tx_date: FIXTURE_TX_DATE,
          total: "100.00",
        },
      ]);
      categoriesRepository.find.mockResolvedValue([mockParentCategory]);

      const result = await service.getSpendingByCategory(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
      );

      expect(result.totalSpending).toBe(210);
      expect(result.knownSpending).toBe(210);
      expect(result.missingCurrencies).toEqual([]);
      expect(result.excludedCount).toBe(0);
    });

    it("restricts the window to the requested accounts", async () => {
      scopedManager.query.mockResolvedValue([]);
      categoriesRepository.find.mockResolvedValue([]);

      await service.getSpendingByCategory(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
        { accountIds: ["acct-1", "acct-2"] },
      );

      const [sql, params] = scopedManager.query.mock.calls[0];
      expect(sql).toContain("t.account_id = ANY($5::uuid[])");
      expect(params[4]).toEqual(["acct-1", "acct-2"]);
    });

    it("numbers the account parameter around an absent start date", async () => {
      // The filter is appended after the optional start date, so its position
      // is not a constant. A hardcoded $5 here silently filtered on the date.
      scopedManager.query.mockResolvedValue([]);
      categoriesRepository.find.mockResolvedValue([]);

      await service.getSpendingByCategory(mockUserId, undefined, "2025-12-31", {
        accountIds: ["acct-1"],
      });

      const [sql, params] = scopedManager.query.mock.calls[0];
      expect(sql).toContain("t.account_id = ANY($4::uuid[])");
      expect(params[3]).toEqual(["acct-1"]);
    });

    it("adds no account filter for an empty selection", async () => {
      scopedManager.query.mockResolvedValue([]);
      categoriesRepository.find.mockResolvedValue([]);

      await service.getSpendingByCategory(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
        { accountIds: [] },
      );

      const [sql] = scopedManager.query.mock.calls[0];
      expect(sql).not.toContain("account_id = ANY");
    });

    describe("tag key and value filter", () => {
      it("is today's query, byte for byte, without a tag filter", async () => {
        scopedManager.query.mockResolvedValue([]);
        categoriesRepository.find.mockResolvedValue([]);

        await service.getSpendingByCategory(
          mockUserId,
          "2025-01-01",
          "2025-12-31",
        );
        await service.getSpendingByCategory(
          mockUserId,
          "2025-01-01",
          "2025-12-31",
          { tagKey: undefined, tagValue: undefined },
        );

        const [plainSql, plainParams] = scopedManager.query.mock.calls[0];
        const [sameSql, sameParams] = scopedManager.query.mock.calls[1];
        expect(plainSql).not.toContain("transaction_tags");
        expect(plainSql).not.toContain("transaction_split_tags");
        expect(plainParams).toEqual([
          mockUserId,
          "2025-12-31",
          "USD",
          "2025-01-01",
        ]);
        expect(sameSql).toBe(plainSql);
        expect(sameParams).toEqual(plainParams);
      });

      it("keeps rows whose own tag values include the value, with bound parameters", async () => {
        scopedManager.query.mockResolvedValue([]);
        categoriesRepository.find.mockResolvedValue([]);

        await service.getSpendingByCategory(
          mockUserId,
          "2025-01-01",
          "2025-12-31",
          { accountIds: ["acct-1"], tagKey: "scope", tagValue: "household" },
        );

        const [sql, params] = scopedManager.query.mock.calls[0];
        // After the account filter ($5): key $6, value $7; never interpolated.
        expect(params).toEqual([
          mockUserId,
          "2025-12-31",
          "USD",
          "2025-01-01",
          ["acct-1"],
          "scope",
          "household",
        ]);
        expect(sql).toContain("$7::text = ANY(");
        expect(sql).toContain("LOWER($6)");
        expect(sql).not.toContain("household");
        // Reads BOTH levels: the transaction's tags and this split's tags.
        expect(sql).toContain("FROM transaction_tags");
        expect(sql).toContain("FROM transaction_split_tags");
        // The filter narrows; every exclusion of the base query still holds.
        expect(sql).toContain("t.is_transfer = false");
        expect(sql).toContain("status != 'VOID'");
        expect(sql).toContain("t.parent_transaction_id IS NULL");
        expect(sql).toContain(
          "GROUP BY COALESCE(ts.category_id, t.category_id)",
        );
      });

      it("numbers the tag parameters around an absent start date and accounts", async () => {
        scopedManager.query.mockResolvedValue([]);
        categoriesRepository.find.mockResolvedValue([]);

        await service.getSpendingByCategory(
          mockUserId,
          undefined,
          "2025-12-31",
          {
            tagKey: "scope",
            tagValue: "household",
          },
        );

        const [sql, params] = scopedManager.query.mock.calls[0];
        expect(params).toEqual([
          mockUserId,
          "2025-12-31",
          "USD",
          "scope",
          "household",
        ]);
        expect(sql).toContain("$5::text = ANY(");
        expect(sql).toContain("LOWER($4)");
      });

      it("filters on nothing when only one half is given", async () => {
        scopedManager.query.mockResolvedValue([]);
        categoriesRepository.find.mockResolvedValue([]);

        await service.getSpendingByCategory(
          mockUserId,
          undefined,
          "2025-12-31",
          {
            tagKey: "scope",
          },
        );

        const [sql, params] = scopedManager.query.mock.calls[0];
        expect(sql).not.toContain("transaction_tags");
        expect(params).toEqual([mockUserId, "2025-12-31", "USD"]);
      });
    });

    it("handles uncategorized transactions (null category_id)", async () => {
      scopedManager.query.mockResolvedValue([
        {
          category_id: null,
          currency_code: "USD",
          tx_date: FIXTURE_TX_DATE,
          total: "75.50",
        },
      ]);
      categoriesRepository.find.mockResolvedValue([]);

      const result = await service.getSpendingByCategory(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
      );

      expect(result.data).toHaveLength(1);
      expect(result.data[0].categoryId).toBeNull();
      expect(result.data[0].categoryName).toBe("Uncategorized");
      expect(result.data[0].total).toBe(75.5);
    });

    it("treats unknown category_id as uncategorized", async () => {
      scopedManager.query.mockResolvedValue([
        {
          category_id: "unknown-cat",
          currency_code: "USD",
          tx_date: FIXTURE_TX_DATE,
          total: "30.00",
        },
      ]);
      categoriesRepository.find.mockResolvedValue([mockParentCategory]);

      const result = await service.getSpendingByCategory(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
      );

      expect(result.data).toHaveLength(1);
      expect(result.data[0].categoryId).toBeNull();
      expect(result.data[0].categoryName).toBe("Uncategorized");
    });

    it("converts foreign currency amounts to default currency", async () => {
      scopedManager.query.mockResolvedValue([
        {
          category_id: "cat-parent",
          currency_code: "EUR",
          tx_date: FIXTURE_TX_DATE,
          total: "100.00",
        },
      ]);
      categoriesRepository.find.mockResolvedValue([mockParentCategory]);

      const result = await service.getSpendingByCategory(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
      );

      expect(result.data[0].total).toBe(110);
    });

    it("sorts results by total descending and returns every category", async () => {
      const rawResults = Array.from({ length: 20 }, (_, i) => ({
        category_id: `cat-gen-${i}`,
        currency_code: "USD",
        tx_date: FIXTURE_TX_DATE,
        total: `${(20 - i) * 10}.00`,
      }));
      const categories: Category[] = Array.from({ length: 20 }, (_, i) => ({
        id: `cat-gen-${i}`,
        userId: mockUserId,
        parentId: null,
        parent: null,
        children: [],
        name: `Category ${i}`,
        description: null,
        icon: null,
        color: null,
        categoryType: "expense",
        autoSign: null,
        isSystem: false,
        ...CATEGORY_TAX_DEFAULTS,
        createdAt: new Date(),
      }));
      scopedManager.query.mockResolvedValue(rawResults);
      categoriesRepository.find.mockResolvedValue(categories);

      const result = await service.getSpendingByCategory(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
      );

      // Every category, not a top-N. Truncating here made `totalSpending` the
      // sum of the largest fifteen under a name that says "total"; the caller
      // decides how many to draw and can still say what it merged.
      expect(result.data).toHaveLength(20);
      expect(result.data[0].total).toBeGreaterThanOrEqual(result.data[1].total);
      expect(result.totalSpending).toBe(
        result.data.reduce((sum, item) => sum + item.total, 0),
      );
    });

    it("uses default currency USD when user preference not found", async () => {
      userPreferenceRepository.findOne.mockResolvedValue(null);
      scopedManager.query.mockResolvedValue([
        {
          category_id: "cat-parent",
          currency_code: "USD",
          tx_date: FIXTURE_TX_DATE,
          total: "100.00",
        },
      ]);
      categoriesRepository.find.mockResolvedValue([mockParentCategory]);

      const result = await service.getSpendingByCategory(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
      );

      expect(result.data[0].total).toBe(100);
    });

    it("passes startDate parameter when provided", async () => {
      scopedManager.query.mockResolvedValue([]);
      categoriesRepository.find.mockResolvedValue([]);

      await service.getSpendingByCategory(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
      );

      const queryCall = scopedManager.query.mock.calls[0];
      expect(queryCall[1]).toEqual([
        mockUserId,
        "2025-12-31",
        "USD",
        "2025-01-01",
      ]);
    });

    it("omits startDate filter when startDate is undefined", async () => {
      scopedManager.query.mockResolvedValue([]);
      categoriesRepository.find.mockResolvedValue([]);

      await service.getSpendingByCategory(mockUserId, undefined, "2025-12-31");

      const queryCall = scopedManager.query.mock.calls[0];
      expect(queryCall[1]).toEqual([mockUserId, "2025-12-31", "USD"]);
      expect(queryCall[0]).not.toContain("transaction_date >= $");
    });

    it("returns color from parent category in response", async () => {
      scopedManager.query.mockResolvedValue([
        {
          category_id: "cat-child",
          currency_code: "USD",
          tx_date: FIXTURE_TX_DATE,
          total: "100.00",
        },
      ]);
      categoriesRepository.find.mockResolvedValue([
        mockParentCategory,
        mockChildCategory,
      ]);

      const result = await service.getSpendingByCategory(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
      );

      expect(result.data[0].color).toBe("#FF5733");
    });

    it("merges multiple uncategorized rows", async () => {
      scopedManager.query.mockResolvedValue([
        {
          category_id: null,
          currency_code: "USD",
          tx_date: FIXTURE_TX_DATE,
          total: "50.00",
        },
        {
          category_id: null,
          currency_code: "EUR",
          tx_date: FIXTURE_TX_DATE,
          total: "100.00",
        },
      ]);
      categoriesRepository.find.mockResolvedValue([]);

      const result = await service.getSpendingByCategory(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
      );

      expect(result.data).toHaveLength(1);
      expect(result.data[0].categoryId).toBeNull();
      // 50 USD + 100 EUR * 1.1 = 160
      expect(result.data[0].total).toBe(160);
    });

    it("uses inverse rate for currency conversion when direct not available", async () => {
      scopedManager.query.mockResolvedValue([
        {
          category_id: "cat-parent",
          currency_code: "CAD",
          tx_date: FIXTURE_TX_DATE,
          total: "136.00",
        },
      ]);
      categoriesRepository.find.mockResolvedValue([mockParentCategory]);

      const result = await service.getSpendingByCategory(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
      );

      // 136 CAD / 1.36 = 100 USD
      expect(result.data[0].total).toBe(100);
    });

    it("filters out the asset value change category in the SQL query", async () => {
      scopedManager.query.mockResolvedValue([]);
      categoriesRepository.find.mockResolvedValue([]);

      await service.getSpendingByCategory(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
      );

      const sql = scopedManager.query.mock.calls[0][0];
      expect(sql).toContain("NOT EXISTS");
      expect(sql).toContain("asset_category_id");
      expect(sql).toMatch(
        /ax\.asset_category_id\s*=\s*COALESCE\(ts\.category_id,\s*t\.category_id\)/,
      );
    });

    // Issue #1125: a credit filed against an expense category (a refund, a
    // return) was dropped row by row, so the report disagreed with the
    // register's own balance for the same filter.
    describe("credits filed against an expense category", () => {
      it("reads rows of both signs and sums the negated amount", async () => {
        scopedManager.query.mockResolvedValue([]);
        categoriesRepository.find.mockResolvedValue([]);

        await service.getSpendingByCategory(
          mockUserId,
          "2025-01-01",
          "2025-12-31",
        );

        const sql: string = scopedManager.query.mock.calls[0][0];
        expect(sql).toContain("SUM(-COALESCE(ts.amount, t.amount))");
        expect(sql).toContain("COALESCE(ts.amount, t.amount) <> 0");
        // The two shapes that discard credits.
        // Only an uncategorized row is held to an outflow (#2710 L-22); a
        // categorized credit still nets.
        expect(sql).not.toMatch(
          /(?<!IS NULL )AND COALESCE\(ts\.amount, t\.amount\) < 0/,
        );
        expect(sql).toContain(
          "c.id IS NULL AND COALESCE(ts.amount, t.amount) < 0",
        );
        expect(sql).not.toContain("ABS(COALESCE(ts.amount, t.amount))");
      });

      it("reports the debits net of the credits", async () => {
        // The issue's figures: $23,212.25 of travel spending against a $6.18
        // credit, which the register totals as $23,206.07.
        scopedManager.query.mockResolvedValue([
          {
            category_id: "cat-parent",
            currency_code: "USD",
            tx_date: FIXTURE_TX_DATE,
            total: "23206.07",
          },
        ]);
        categoriesRepository.find.mockResolvedValue([mockParentCategory]);

        const result = await service.getSpendingByCategory(
          mockUserId,
          "2025-01-01",
          "2025-12-31",
        );

        expect(result.data[0].total).toBe(23206.07);
        expect(result.totalSpending).toBe(23206.07);
      });

      it("retains expense categories whose credits outweigh their debits", async () => {
        scopedManager.query.mockResolvedValue([
          {
            category_id: "cat-parent",
            currency_code: "USD",
            tx_date: FIXTURE_TX_DATE,
            total: "-500.00",
          },
          {
            category_id: "cat-child",
            currency_code: "USD",
            tx_date: FIXTURE_TX_DATE,
            total: "-25.00",
          },
          {
            category_id: null,
            currency_code: "USD",
            tx_date: FIXTURE_TX_DATE,
            total: "40.00",
          },
        ]);
        categoriesRepository.find.mockResolvedValue([
          { ...mockParentCategory, parentId: null },
          { ...mockChildCategory, parentId: null },
        ]);

        const result = await service.getSpendingByCategory(
          mockUserId,
          "2025-01-01",
          "2025-12-31",
        );

        expect(result.data.map((d) => d.categoryId)).toEqual([
          null,
          "cat-child",
          "cat-parent",
        ]);
        expect(result.totalSpending).toBe(-485);
        expect(result.data.every((row) => row.percentage === undefined)).toBe(
          true,
        );
      });

      it("retains an expense category refunded back to exactly zero", async () => {
        scopedManager.query.mockResolvedValue([
          {
            category_id: "cat-parent",
            currency_code: "USD",
            tx_date: FIXTURE_TX_DATE,
            total: "0.00",
          },
        ]);
        categoriesRepository.find.mockResolvedValue([mockParentCategory]);

        const result = await service.getSpendingByCategory(
          mockUserId,
          "2025-01-01",
          "2025-12-31",
        );

        expect(result.data).toMatchObject([
          { categoryId: "cat-parent", total: 0 },
        ]);
        expect(result.data[0].percentage).toBeUndefined();
        expect(result.totalSpending).toBe(0);
      });

      it("nets a subcategory's refund against its parent's spending", async () => {
        scopedManager.query.mockResolvedValue([
          {
            category_id: "cat-parent",
            currency_code: "USD",
            tx_date: FIXTURE_TX_DATE,
            total: "150.00",
          },
          {
            category_id: "cat-child",
            currency_code: "USD",
            tx_date: FIXTURE_TX_DATE,
            total: "-20.00",
          },
        ]);
        categoriesRepository.find.mockResolvedValue([
          mockParentCategory,
          mockChildCategory,
        ]);

        const result = await service.getSpendingByCategory(
          mockUserId,
          "2025-01-01",
          "2025-12-31",
        );

        expect(result.data).toHaveLength(1);
        expect(result.data[0].categoryId).toBe("cat-parent");
        expect(result.data[0].total).toBe(130);
      });
    });

    describe("rollupToParent = false", () => {
      it("keeps subcategories separate with 'Parent: Child' name format", async () => {
        scopedManager.query.mockResolvedValue([
          {
            category_id: "cat-child",
            currency_code: "USD",
            tx_date: FIXTURE_TX_DATE,
            total: "150.00",
          },
          {
            category_id: "cat-parent",
            currency_code: "USD",
            tx_date: FIXTURE_TX_DATE,
            total: "50.00",
          },
        ]);
        categoriesRepository.find.mockResolvedValue([
          mockParentCategory,
          mockChildCategory,
        ]);

        const result = await service.getSpendingByCategory(
          mockUserId,
          "2025-01-01",
          "2025-12-31",
          { rollupToParent: false },
        );

        expect(result.data).toHaveLength(2);
        const child = result.data.find((d) => d.categoryId === "cat-child");
        const parent = result.data.find((d) => d.categoryId === "cat-parent");
        expect(child).toBeDefined();
        expect(child!.categoryName).toBe("Food & Dining: Groceries");
        expect(child!.total).toBe(150);
        expect(parent).toBeDefined();
        expect(parent!.categoryName).toBe("Food & Dining");
        expect(parent!.total).toBe(50);
      });

      it("keeps parent-only categories with their own name", async () => {
        scopedManager.query.mockResolvedValue([
          {
            category_id: "cat-parent",
            currency_code: "USD",
            tx_date: FIXTURE_TX_DATE,
            total: "200.00",
          },
        ]);
        categoriesRepository.find.mockResolvedValue([mockParentCategory]);

        const result = await service.getSpendingByCategory(
          mockUserId,
          "2025-01-01",
          "2025-12-31",
          { rollupToParent: false },
        );

        expect(result.data).toHaveLength(1);
        expect(result.data[0].categoryName).toBe("Food & Dining");
      });

      it("uses the subcategory's own color", async () => {
        scopedManager.query.mockResolvedValue([
          {
            category_id: "cat-child",
            currency_code: "USD",
            tx_date: FIXTURE_TX_DATE,
            total: "100.00",
          },
        ]);
        categoriesRepository.find.mockResolvedValue([
          mockParentCategory,
          mockChildCategory,
        ]);

        const result = await service.getSpendingByCategory(
          mockUserId,
          "2025-01-01",
          "2025-12-31",
          { rollupToParent: false },
        );

        expect(result.data[0].color).toBe("#33FF57");
      });

      it("merges multi-currency rows for the same subcategory", async () => {
        scopedManager.query.mockResolvedValue([
          {
            category_id: "cat-child",
            currency_code: "USD",
            tx_date: FIXTURE_TX_DATE,
            total: "100.00",
          },
          {
            category_id: "cat-child",
            currency_code: "EUR",
            tx_date: FIXTURE_TX_DATE,
            total: "50.00",
          },
        ]);
        categoriesRepository.find.mockResolvedValue([
          mockParentCategory,
          mockChildCategory,
        ]);

        const result = await service.getSpendingByCategory(
          mockUserId,
          "2025-01-01",
          "2025-12-31",
          { rollupToParent: false },
        );

        expect(result.data).toHaveLength(1);
        expect(result.data[0].categoryId).toBe("cat-child");
        // 100 USD + 50 EUR * 1.1 = 155
        expect(result.data[0].total).toBe(155);
      });
    });
  });

  // ---------------------------------------------------------------------------
  // Rounded once (issue #2384)
  // ---------------------------------------------------------------------------
  describe("rounded once, after the parts are folded (issues #2384, #2410)", () => {
    // 100.01 EUR at 1.2474 is 124.752474 USD: two such rows read 124.75 each,
    // and 249.504948 together, which reads 249.50. A total that added the
    // rows' four-place readings came to 249.5050 and showed as 249.51. Two
    // 1.00 EUR rows are 1.2474 each, 1.25 alone, and 2.4948 together, 2.49.
    const eur = (row: Record<string, unknown>) => ({
      currency_code: "EUR",
      tx_date: FIXTURE_TX_DATE,
      total: "100.0100",
      ...row,
    });

    beforeEach(() => {
      exchangeRateService.getRateIndex.mockResolvedValue(
        rateIndexOf([{ fromCurrency: "EUR", toCurrency: "USD", rate: 1.2474 }]),
      );
      categoriesRepository.find.mockResolvedValue([
        mockParentCategory,
        mockChildCategory,
      ]);
    });

    it.each([
      ["rolled up", true, 1],
      ["with subcategories", false, 2],
    ])(
      "totals two subcategories %s at 249.50",
      async (_label, rollupToParent, rows) => {
        scopedManager.query.mockResolvedValue([
          eur({ category_id: "cat-child" }),
          eur({ category_id: "cat-parent" }),
        ]);

        const result = await service.getSpendingByCategory(
          mockUserId,
          "2025-01-01",
          "2026-12-31",
          { rollupToParent },
        );

        expect(result.data).toHaveLength(rows);
        expect(result.totalSpending).toBe(249.5);
        expect(result.knownSpending).toBe(249.5);
      },
    );

    it("hands each listed category on as an aggregate (issue #2407)", async () => {
      scopedManager.query.mockResolvedValue([
        eur({ category_id: "cat-child" }),
        eur({ category_id: "cat-parent" }),
        eur({ category_id: null, total: "-5" }),
      ]);

      const plain = await service.getSpendingByCategory(
        mockUserId,
        "2025-01-01",
        "2026-12-31",
        { rollupToParent: false },
      );
      const { response, categories } =
        await service.getSpendingByCategoryWithAggregates(
          mockUserId,
          "2025-01-01",
          "2026-12-31",
          { rollupToParent: false },
        );

      // Keyed by the row's categoryId; a category that did not net to
      // spending (the uncategorized refund) is neither a row nor a key.
      expect(response).toEqual(plain);
      expect([...categories.keys()].sort()).toEqual([
        "cat-child",
        "cat-parent",
      ]);
      expect(categories.get("cat-child")!.unroundedSubtotal).toBe(124.752474);
      expect(categories.get("cat-child")!.knownSubtotalAt(2)).toBe(
        response.data.find((c) => c.categoryId === "cat-child")!.total,
      );
    });

    it("keeps a category that cost less than a cent", async () => {
      // 100.00 EUR spent at 1.2000003 and refunded at 1.2 cost 0.00003 USD:
      // spending, though it reads 0.00. Judged on its reading it was not.
      exchangeRateService.getRateIndex.mockResolvedValue(
        rateIndexOf([
          {
            fromCurrency: "EUR",
            toCurrency: "USD",
            rate: 1.2000003,
            rateDate: "2026-01-10",
          },
          {
            fromCurrency: "EUR",
            toCurrency: "USD",
            rate: 1.2,
            rateDate: "2026-01-20",
          },
        ]),
      );
      scopedManager.query.mockResolvedValue([
        eur({ category_id: "cat-parent", tx_date: "2026-01-12", total: "100" }),
        eur({
          category_id: "cat-parent",
          tx_date: "2026-01-22",
          total: "-100",
        }),
      ]);

      const result = await service.getSpendingByCategory(
        mockUserId,
        "2025-01-01",
        "2026-12-31",
      );

      expect(result.data).toHaveLength(1);
      expect(result.data[0].total).toBe(0);
      expect(result.totalSpending).toBe(0);
    });

    it("derives category shares from the unrounded parts and whole", async () => {
      scopedManager.query.mockResolvedValue([
        eur({ category_id: "cat-parent", total: "1" }),
        eur({ category_id: "cat-child", total: "1" }),
      ]);
      const result = await service.getSpendingByCategory(
        mockUserId,
        undefined,
        "2026-12-31",
        { rollupToParent: false },
      );
      expect(result.totalSpending).toBe(2.49);
      expect(
        result.data.map(({ total, percentage }) => ({ total, percentage })),
      ).toEqual([
        { total: 1.25, percentage: 50 },
        { total: 1.25, percentage: 50 },
      ]);
    });

    it("omits every share when a net credit rounds to zero", async () => {
      scopedManager.query.mockResolvedValue([
        eur({ category_id: "cat-parent", total: "10" }),
        eur({ category_id: "cat-child", total: "-0.001" }),
      ]);
      const result = await service.getSpendingByCategory(
        mockUserId,
        undefined,
        "2026-12-31",
        { rollupToParent: false },
      );
      expect(result.data.map((row) => row.total)).toEqual([12.47, 0]);
      expect(result.data.every((row) => row.percentage === undefined)).toBe(
        true,
      );
    });

    it.each([
      ["100.0100", 124.75, 249.5],
      ["1.0000", 1.25, 2.49],
    ])(
      "totals the listed payees of %s EUR each once",
      async (total, row, headline) => {
        scopedManager.query.mockResolvedValue([
          eur({ payee_id: null, payee_name: "Cafe", total }),
          eur({ payee_id: null, payee_name: "Bakery", total }),
        ]);

        const result = await service.getSpendingByPayee(
          mockUserId,
          "2025-01-01",
          "2026-12-31",
        );

        expect(result.data.map((d) => d.total)).toEqual([row, row]);
        expect(result.totalSpending).toBe(headline);
      },
    );

    it.each([
      ["100.0100", 124.75, 249.5],
      ["1.0000", 1.25, 2.49],
    ])(
      "totals a month's categories of %s EUR each once",
      async (total, row, headline) => {
        const other: Category = {
          ...mockParentCategory,
          id: "cat-other",
          name: "Other",
        };
        categoriesRepository.find.mockResolvedValue([
          mockParentCategory,
          other,
        ]);
        scopedManager.query.mockResolvedValue([
          eur({ month: "2026-01", category_id: "cat-parent", total }),
          eur({ month: "2026-01", category_id: "cat-other", total }),
        ]);

        const result = await service.getMonthlySpendingTrend(
          mockUserId,
          "2025-01-01",
          "2026-12-31",
        );

        expect(result.data).toHaveLength(1);
        expect(result.data[0].categories.map((c) => c.total)).toEqual([
          row,
          row,
        ]);
        expect(result.data[0].totalSpending).toBe(headline);
      },
    );

    it("reads a 2.50498 figure as 2.50, not through 2.5050 as 2.51 (issue #2410)", async () => {
      exchangeRateService.getRateIndex.mockResolvedValue(
        rateIndexOf([
          { fromCurrency: "EUR", toCurrency: "USD", rate: 2.50498 },
        ]),
      );
      scopedManager.query.mockResolvedValue([
        eur({ category_id: "cat-parent", total: "1.0000" }),
      ]);

      const result = await service.getSpendingByCategory(
        mockUserId,
        "2025-01-01",
        "2026-12-31",
      );

      expect(result.data[0].total).toBe(2.5);
      expect(result.totalSpending).toBe(2.5);
    });

    it("reads a coin reader's figures at its row's eight places (issue #2410)", async () => {
      userPreferenceRepository.findOne.mockResolvedValue({
        defaultCurrency: "BTC",
      });
      exchangeRateService.getRateIndex.mockResolvedValue(
        rateIndexOf([
          { fromCurrency: "USD", toCurrency: "BTC", rate: 0.0000123457 },
        ]),
      );
      const usd = (category_id: string) => ({
        category_id,
        currency_code: "USD",
        tx_date: FIXTURE_TX_DATE,
        total: "1.0000",
      });
      scopedManager.query.mockResolvedValue([
        usd("cat-child"),
        usd("cat-parent"),
      ]);

      const result = await service.getSpendingByCategory(
        mockUserId,
        "2025-01-01",
        "2026-12-31",
        { rollupToParent: false },
      );

      // 0.0000123457 BTC each, 0.00001235 alone; 0.0000246914 together reads
      // 0.00002469, where the two readings add to 0.0000247 and four places
      // would read nothing at all.
      expect(result.currency).toBe("BTC");
      expect(result.data.map((d) => d.total)).toEqual([0.00001235, 0.00001235]);
      expect(result.totalSpending).toBe(0.00002469);
    });

    it("reads whole yen for a JPY reader (issue #2410)", async () => {
      userPreferenceRepository.findOne.mockResolvedValue({
        defaultCurrency: "JPY",
      });
      exchangeRateService.getRateIndex.mockResolvedValue(
        rateIndexOf([
          { fromCurrency: "EUR", toCurrency: "JPY", rate: 162.3456 },
        ]),
      );
      scopedManager.query.mockResolvedValue([
        eur({ category_id: "cat-child", total: "1.0000" }),
        eur({ category_id: "cat-parent", total: "1.0000" }),
      ]);

      const result = await service.getSpendingByCategory(
        mockUserId,
        "2025-01-01",
        "2026-12-31",
        { rollupToParent: false },
      );

      // 162.3456 each, 162 alone; 324.6912 together reads 325.
      expect(result.currency).toBe("JPY");
      expect(result.data.map((d) => d.total)).toEqual([162, 162]);
      expect(result.totalSpending).toBe(325);
    });
  });

  // ---------------------------------------------------------------------------
  // getSpendingByPayee
  // ---------------------------------------------------------------------------
  describe("getSpendingByPayee", () => {
    it("returns empty data when no transactions exist", async () => {
      scopedManager.query.mockResolvedValue([]);

      const result = await service.getSpendingByPayee(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
      );

      expect(result.data).toEqual([]);
      expect(result.totalSpending).toBe(0);
    });

    it("aggregates spending by payee and merges multi-currency rows", async () => {
      scopedManager.query.mockResolvedValue([
        {
          payee_id: "payee-1",
          payee_name: "Starbucks",
          currency_code: "USD",
          tx_date: FIXTURE_TX_DATE,
          total: "50.00",
        },
        {
          payee_id: "payee-1",
          payee_name: "Starbucks",
          currency_code: "EUR",
          tx_date: FIXTURE_TX_DATE,
          total: "20.00",
        },
      ]);
      payeesRepository.findByIds.mockResolvedValue([
        { id: "payee-1", name: "Starbucks" },
      ]);

      const result = await service.getSpendingByPayee(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
      );

      expect(result.data).toHaveLength(1);
      expect(result.data[0].payeeName).toBe("Starbucks");
      // 50 USD + 20 EUR * 1.1 = 50 + 22 = 72
      expect(result.data[0].total).toBe(72);
    });

    it("handles transactions without payee_id using payee_name", async () => {
      scopedManager.query.mockResolvedValue([
        {
          payee_id: null,
          payee_name: "Corner Store",
          currency_code: "USD",
          tx_date: FIXTURE_TX_DATE,
          total: "25.00",
        },
      ]);

      const result = await service.getSpendingByPayee(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
      );

      expect(result.data).toHaveLength(1);
      expect(result.data[0].payeeName).toBe("Corner Store");
      expect(result.data[0].payeeId).toBeNull();
      expect(result.data[0].total).toBe(25);
    });

    it("sorts all payees by total descending", async () => {
      const rawResults = Array.from({ length: 25 }, (_, i) => ({
        payee_id: `payee-${i}`,
        payee_name: `Payee ${i}`,
        currency_code: "USD",
        tx_date: FIXTURE_TX_DATE,
        total: `${(25 - i) * 10}.00`,
      }));
      payeesRepository.findByIds.mockResolvedValue(
        Array.from({ length: 25 }, (_, i) => ({
          id: `payee-${i}`,
          name: `Payee ${i}`,
        })),
      );
      scopedManager.query.mockResolvedValue(rawResults);

      const result = await service.getSpendingByPayee(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
      );

      expect(result.data).toHaveLength(25);
      expect(result.totalSpending).toBe(3250);
      expect(result.data[0].total).toBeGreaterThanOrEqual(result.data[1].total);
    });

    it("skips payee lookup when no payee_ids in results", async () => {
      scopedManager.query.mockResolvedValue([
        {
          payee_id: null,
          payee_name: "Cash Payment",
          currency_code: "USD",
          tx_date: FIXTURE_TX_DATE,
          total: "10.00",
        },
      ]);

      await service.getSpendingByPayee(mockUserId, "2025-01-01", "2025-12-31");

      expect(payeesRepository.findByIds).not.toHaveBeenCalled();
    });

    it("displays 'Unknown' for payee with neither payee_id nor payee_name", async () => {
      scopedManager.query.mockResolvedValue([
        {
          payee_id: null,
          payee_name: null,
          currency_code: "USD",
          tx_date: FIXTURE_TX_DATE,
          total: "15.00",
        },
      ]);

      const result = await service.getSpendingByPayee(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
      );

      expect(result.data).toHaveLength(1);
      expect(result.data[0].payeeName).toBe("Unknown");
    });

    it("passes startDate when provided", async () => {
      scopedManager.query.mockResolvedValue([]);

      await service.getSpendingByPayee(mockUserId, "2025-06-01", "2025-12-31");

      const queryCall = scopedManager.query.mock.calls[0];
      expect(queryCall[1]).toEqual([
        mockUserId,
        "2025-12-31",
        "USD",
        "2025-06-01",
      ]);
    });

    it("omits startDate filter when undefined", async () => {
      scopedManager.query.mockResolvedValue([]);

      await service.getSpendingByPayee(mockUserId, undefined, "2025-12-31");

      const queryCall = scopedManager.query.mock.calls[0];
      expect(queryCall[1]).toEqual([mockUserId, "2025-12-31", "USD"]);
    });

    it("calculates totalSpending from every qualifying payee", async () => {
      scopedManager.query.mockResolvedValue([
        {
          payee_id: "payee-1",
          payee_name: "Store A",
          currency_code: "USD",
          tx_date: FIXTURE_TX_DATE,
          total: "100.00",
        },
        {
          payee_id: "payee-2",
          payee_name: "Store B",
          currency_code: "USD",
          tx_date: FIXTURE_TX_DATE,
          total: "200.00",
        },
      ]);
      payeesRepository.findByIds.mockResolvedValue([
        { id: "payee-1", name: "Store A" },
        { id: "payee-2", name: "Store B" },
      ]);

      const result = await service.getSpendingByPayee(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
      );

      expect(result.totalSpending).toBe(300);
    });

    it("filters out the asset value change category in the SQL query", async () => {
      scopedManager.query.mockResolvedValue([]);

      await service.getSpendingByPayee(mockUserId, "2025-01-01", "2025-12-31");

      const sql = scopedManager.query.mock.calls[0][0];
      expect(sql).toContain("NOT EXISTS");
      expect(sql).toContain("asset_category_id");
      expect(sql).toContain(
        "ax.asset_category_id = COALESCE(ts.category_id, t.category_id)",
      );
    });
  });

  // ---------------------------------------------------------------------------
  // getMonthlySpendingTrend
  // ---------------------------------------------------------------------------
  describe("getMonthlySpendingTrend", () => {
    it("returns empty data when no transactions exist", async () => {
      scopedManager.query.mockResolvedValue([]);
      categoriesRepository.find.mockResolvedValue([]);

      const result = await service.getMonthlySpendingTrend(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
      );

      expect(result.data).toEqual([]);
    });

    it("groups spending by month and category with parent rollup", async () => {
      scopedManager.query.mockResolvedValue([
        {
          month: "2025-01",
          category_id: "cat-child",
          currency_code: "USD",
          tx_date: FIXTURE_TX_DATE,
          total: "100.00",
        },
        {
          month: "2025-01",
          category_id: "cat-parent",
          currency_code: "USD",
          tx_date: FIXTURE_TX_DATE,
          total: "50.00",
        },
        {
          month: "2025-02",
          category_id: "cat-child",
          currency_code: "USD",
          tx_date: FIXTURE_TX_DATE,
          total: "120.00",
        },
      ]);
      categoriesRepository.find.mockResolvedValue([
        mockParentCategory,
        mockChildCategory,
      ]);

      const result = await service.getMonthlySpendingTrend(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
      );

      expect(result.data).toHaveLength(2);
      expect(result.data[0].month).toBe("2025-01");
      expect(result.data[0].totalSpending).toBe(150);
      expect(result.data[1].month).toBe("2025-02");
      expect(result.data[1].totalSpending).toBe(120);
    });

    it("limits the chart to ten categories while keeping refunds in the monthly total", async () => {
      const manyCategories: Category[] = Array.from({ length: 11 }, (_, i) => ({
        id: `cat-${i}`,
        userId: mockUserId,
        parentId: null,
        parent: null,
        children: [],
        name: `Category ${i}`,
        description: null,
        icon: null,
        color: null,
        categoryType: "expense",
        autoSign: null,
        isSystem: false,
        ...CATEGORY_TAX_DEFAULTS,
        createdAt: new Date(),
      }));

      const rawResults = manyCategories.map((c, i) => ({
        month: "2025-01",
        category_id: c.id,
        currency_code: "USD",
        tx_date: FIXTURE_TX_DATE,
        total: i === 10 ? "-150.00" : "10.00",
      }));

      scopedManager.query.mockResolvedValue(rawResults);
      categoriesRepository.find.mockResolvedValue(manyCategories);

      const result = await service.getMonthlySpendingTrend(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
      );

      expect(result.data[0].categories).toHaveLength(10);
      expect(result.data[0].totalSpending).toBe(-50);
    });

    it("sorts months in ascending order", async () => {
      scopedManager.query.mockResolvedValue([
        {
          month: "2025-03",
          category_id: "cat-parent",
          currency_code: "USD",
          tx_date: FIXTURE_TX_DATE,
          total: "100.00",
        },
        {
          month: "2025-01",
          category_id: "cat-parent",
          currency_code: "USD",
          tx_date: FIXTURE_TX_DATE,
          total: "200.00",
        },
      ]);
      categoriesRepository.find.mockResolvedValue([mockParentCategory]);

      const result = await service.getMonthlySpendingTrend(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
      );

      expect(result.data[0].month).toBe("2025-01");
      expect(result.data[1].month).toBe("2025-03");
    });

    it("handles uncategorized spending in trend data", async () => {
      scopedManager.query.mockResolvedValue([
        {
          month: "2025-01",
          category_id: null,
          currency_code: "USD",
          tx_date: FIXTURE_TX_DATE,
          total: "80.00",
        },
      ]);
      categoriesRepository.find.mockResolvedValue([]);

      const result = await service.getMonthlySpendingTrend(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
      );

      expect(result.data).toHaveLength(1);
      const uncatEntry = result.data[0].categories.find(
        (c) => c.categoryId === null,
      );
      expect(uncatEntry).toBeDefined();
      expect(uncatEntry!.categoryName).toBe("Uncategorized");
      expect(uncatEntry!.total).toBe(80);
    });

    it("converts foreign currency amounts in trend", async () => {
      scopedManager.query.mockResolvedValue([
        {
          month: "2025-01",
          category_id: "cat-parent",
          currency_code: "EUR",
          tx_date: FIXTURE_TX_DATE,
          total: "100.00",
        },
      ]);
      categoriesRepository.find.mockResolvedValue([mockParentCategory]);

      const result = await service.getMonthlySpendingTrend(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
      );

      // EUR->USD at 1.1 = 110
      expect(result.data[0].totalSpending).toBe(110);
    });

    it("fills zero for months where a category has no spending", async () => {
      scopedManager.query.mockResolvedValue([
        {
          month: "2025-01",
          category_id: "cat-parent",
          currency_code: "USD",
          tx_date: FIXTURE_TX_DATE,
          total: "100.00",
        },
        {
          month: "2025-02",
          category_id: null,
          currency_code: "USD",
          tx_date: FIXTURE_TX_DATE,
          total: "50.00",
        },
      ]);
      categoriesRepository.find.mockResolvedValue([mockParentCategory]);

      const result = await service.getMonthlySpendingTrend(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
      );

      // Feb should have cat-parent with 0 total since it only has uncategorized
      const febParent = result.data[1].categories.find(
        (c) => c.categoryId === "cat-parent",
      );
      expect(febParent).toBeDefined();
      expect(febParent!.total).toBe(0);
    });

    // Issue #1125, the trend's half of it.
    describe("credits filed against an expense category", () => {
      it("reads rows of both signs and sums the negated amount", async () => {
        scopedManager.query.mockResolvedValue([]);
        categoriesRepository.find.mockResolvedValue([]);

        await service.getMonthlySpendingTrend(
          mockUserId,
          "2025-01-01",
          "2025-12-31",
        );

        const sql: string = scopedManager.query.mock.calls[0][0];
        expect(sql).toContain("SUM(-COALESCE(ts.amount, t.amount))");
        expect(sql).toContain("COALESCE(ts.amount, t.amount) <> 0");
        // Only an uncategorized row is held to an outflow (#2710 L-22); a
        // categorized credit still nets.
        expect(sql).not.toMatch(
          /(?<!IS NULL )AND COALESCE\(ts\.amount, t\.amount\) < 0/,
        );
        expect(sql).toContain(
          "c.id IS NULL AND COALESCE(ts.amount, t.amount) < 0",
        );
        expect(sql).not.toContain("ABS(COALESCE(ts.amount, t.amount))");
      });

      it("nets a later month's refund against the same category", async () => {
        scopedManager.query.mockResolvedValue([
          {
            month: "2025-01",
            category_id: "cat-parent",
            currency_code: "USD",
            tx_date: FIXTURE_TX_DATE,
            total: "100.00",
          },
          {
            month: "2025-02",
            category_id: "cat-parent",
            currency_code: "USD",
            tx_date: FIXTURE_TX_DATE,
            total: "-30.00",
          },
        ]);
        categoriesRepository.find.mockResolvedValue([mockParentCategory]);

        const result = await service.getMonthlySpendingTrend(
          mockUserId,
          "2025-01-01",
          "2025-12-31",
        );

        expect(result.data.map((m) => m.totalSpending)).toEqual([100, -30]);
      });

      it("includes a net-credit expense category in the series and the monthly total", async () => {
        scopedManager.query.mockResolvedValue([
          {
            month: "2025-01",
            category_id: "cat-parent",
            currency_code: "USD",
            tx_date: FIXTURE_TX_DATE,
            total: "100.00",
          },
          {
            month: "2025-01",
            category_id: "cat-child",
            currency_code: "USD",
            tx_date: FIXTURE_TX_DATE,
            total: "-80.00",
          },
        ]);
        categoriesRepository.find.mockResolvedValue([
          { ...mockParentCategory, parentId: null },
          { ...mockChildCategory, parentId: null },
        ]);

        const result = await service.getMonthlySpendingTrend(
          mockUserId,
          "2025-01-01",
          "2025-12-31",
        );

        expect(result.data[0].categories.map((c) => c.categoryId)).toEqual([
          "cat-parent",
          "cat-child",
        ]);
        expect(result.data[0].totalSpending).toBe(20);
      });

      it("drops a month that holds only credits", async () => {
        scopedManager.query.mockResolvedValue([
          {
            month: "2025-01",
            category_id: "cat-parent",
            currency_code: "USD",
            tx_date: FIXTURE_TX_DATE,
            total: "100.00",
          },
          {
            month: "2025-02",
            category_id: "cat-income",
            currency_code: "USD",
            tx_date: FIXTURE_TX_DATE,
            total: "-4000.00",
          },
        ]);
        categoriesRepository.find.mockResolvedValue([mockParentCategory]);

        const result = await service.getMonthlySpendingTrend(
          mockUserId,
          "2025-01-01",
          "2025-12-31",
        );

        expect(result.data.map((m) => m.month)).toEqual(["2025-01"]);
      });
    });

    it("filters out the asset value change category in the SQL query", async () => {
      scopedManager.query.mockResolvedValue([]);
      categoriesRepository.find.mockResolvedValue([]);

      await service.getMonthlySpendingTrend(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
      );

      const sql = scopedManager.query.mock.calls[0][0];
      expect(sql).toContain("NOT EXISTS");
      expect(sql).toContain("asset_category_id");
      expect(sql).toMatch(
        /ax\.asset_category_id\s*=\s*COALESCE\(ts\.category_id,\s*t\.category_id\)/,
      );
    });
  });

  // ---------------------------------------------------------------------------
  // A missing exchange rate is unknown, never 1:1 (INV-FX-001)
  // ---------------------------------------------------------------------------
  describe("partial FX coverage within a payee report", () => {
    const march2 = "2024-03-02";
    const march22 = "2024-03-22";
    const rate = (rateDate: string, rate: number) => ({
      fromCurrency: "EUR",
      toCurrency: "USD",
      rateDate,
      rate,
    });
    const posting = (
      payee_id: string | null,
      payee_name: string,
      tx_date: string,
      total: string,
      category: string | null = "groceries",
    ) => ({
      payee_id,
      payee_name,
      tx_date,
      total,
      category_id: category,
      bucket_id: category,
      classified: category !== null,
      currency_code: "EUR",
    });
    const report = () =>
      service.getSpendingByPayee(mockUserId, "2024-03-01", "2024-03-31");
    beforeEach(() => {
      exchangeRateService.getRateIndex.mockResolvedValue(
        rateIndexOf([rate(march22, 2)]),
      );
    });

    it.each([
      ["linked", "payee-a", "payee-c"],
      ["free-text", null, null],
    ])(
      "keeps a fully priced %s payee in the known subtotal",
      async (_, a, c) => {
        scopedManager.query.mockResolvedValue([
          posting(a, "A", march2, "100"),
          posting(c, "C", march22, "10"),
        ]);
        expect(await report()).toMatchObject({
          data: [{ payeeId: c, payeeName: "C", total: 20 }],
          knownSpending: 20,
          totalSpending: null,
          excludedCount: 1,
          missingCurrencies: ["EUR"],
        });

        exchangeRateService.getRateIndex.mockResolvedValue(
          rateIndexOf([rate(march2, 1.5), rate(march22, 2)]),
        );
        expect(await report()).toMatchObject({
          data: [
            { payeeId: a, total: 150 },
            { payeeId: c, total: 20 },
          ],
          knownSpending: 170,
          totalSpending: 170,
          excludedCount: 0,
          missingCurrencies: [],
        });
      },
    );

    it.each([
      ["groceries", "payee-a"],
      [null, "payee-b"],
    ])(
      "withholds the incomplete net for category %s and refund payee %s",
      async (category, refundPayee) => {
        scopedManager.query.mockResolvedValue([
          posting("payee-a", "Original", march22, "100", category),
          posting(refundPayee, "Other name", march2, "-100", category),
        ]);
        expect(await report()).toMatchObject({
          data: [],
          knownSpending: 0,
          totalSpending: null,
          excludedCount: 1,
          missingCurrencies: ["EUR"],
        });
      },
    );
  });

  describe("a currency that has no rate", () => {
    beforeEach(() => {
      exchangeRateService.getRateIndex.mockResolvedValue(rateIndexOf([]));
    });

    it("getSpendingByPayee withholds the total and drops the unconverted payee row", async () => {
      scopedManager.query.mockResolvedValue([
        {
          payee_id: "payee-1",
          payee_name: "Starbucks",
          currency_code: "USD",
          tx_date: FIXTURE_TX_DATE,
          total: "50.00",
        },
        {
          payee_id: "payee-2",
          payee_name: "Tokyo Shop",
          currency_code: "JPY",
          tx_date: FIXTURE_TX_DATE,
          total: "100000",
        },
      ]);
      payeesRepository.findByIds.mockResolvedValue([
        { id: "payee-1", name: "Starbucks" },
      ]);

      const result = await service.getSpendingByPayee(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
      );

      expect(result.totalSpending).toBeNull();
      expect(result.knownSpending).toBe(50);
      expect(result.currency).toBe("USD");
      expect(result.missingCurrencies).toEqual(["JPY"]);
      expect(result.excludedCount).toBe(1);
      expect(result.data).toHaveLength(1);
      expect(JSON.stringify(result)).not.toContain("100000");
    });

    it("getSpendingByPayee answers zero, not null, for no rows", async () => {
      scopedManager.query.mockResolvedValue([]);

      const result = await service.getSpendingByPayee(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
      );

      expect(result.totalSpending).toBe(0);
      expect(result.knownSpending).toBe(0);
      expect(result.missingCurrencies).toEqual([]);
      expect(result.excludedCount).toBe(0);
    });

    it("getMonthlySpendingTrend leaves the unconverted row out of every month", async () => {
      scopedManager.query.mockResolvedValue([
        {
          month: "2025-01",
          category_id: "cat-parent",
          currency_code: "USD",
          tx_date: FIXTURE_TX_DATE,
          total: "50.00",
        },
        {
          month: "2025-01",
          category_id: "cat-parent",
          currency_code: "JPY",
          tx_date: FIXTURE_TX_DATE,
          total: "100000",
        },
        {
          month: "2025-02",
          category_id: "cat-parent",
          currency_code: "JPY",
          tx_date: FIXTURE_TX_DATE,
          total: "100000",
        },
      ]);
      categoriesRepository.find.mockResolvedValue([mockParentCategory]);

      const result = await service.getMonthlySpendingTrend(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
      );

      expect(result.data).toHaveLength(1);
      expect(result.data[0].month).toBe("2025-01");
      expect(result.data[0].totalSpending).toBe(50);
      expect(result.currency).toBe("USD");
      expect(result.missingCurrencies).toEqual(["JPY"]);
      expect(result.excludedCount).toBe(2);
      expect(JSON.stringify(result)).not.toContain("100000");
    });

    it("getMonthlySpendingTrend reports no gaps when everything converted", async () => {
      scopedManager.query.mockResolvedValue([]);

      const result = await service.getMonthlySpendingTrend(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
      );

      expect(result.missingCurrencies).toEqual([]);
      expect(result.excludedCount).toBe(0);
    });
  });

  // ---------------------------------------------------------------------------
  // A coin's per-currency sum is read at its stored scale before it converts
  // (INV-MONEY-001): rounding 0.000025 BTC at the fiat four places gave zero,
  // and 136,000 CAD per BTC turned that into a 3.40 CAD expense that vanished.
  // ---------------------------------------------------------------------------
  describe("getSpendingByCategory with a coin's total", () => {
    beforeEach(() => {
      userPreferenceRepository.findOne.mockResolvedValue({
        defaultCurrency: "CAD",
      });
      exchangeRateService.getRateIndex.mockResolvedValue(
        rateIndexOf([
          { fromCurrency: "BTC", toCurrency: "CAD", rate: 136000 },
          { fromCurrency: "USD", toCurrency: "CAD", rate: 1.36 },
        ]),
      );
      categoriesRepository.find.mockResolvedValue([mockParentCategory]);
    });

    it("converts a 2,500-sat total instead of rounding it to zero", async () => {
      // The query negates a debit (NET_SPEND_AMOUNT), so a spend is positive.
      scopedManager.query.mockResolvedValue([
        {
          category_id: "cat-parent",
          currency_code: "BTC",
          tx_date: FIXTURE_TX_DATE,
          total: "0.00002500",
        },
      ]);

      const result = await service.getSpendingByCategory(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
      );

      expect(result.currency).toBe("CAD");
      expect(result.data).toHaveLength(1);
      expect(result.data[0].total).toBe(3.4);
      expect(result.totalSpending).toBe(3.4);
      expect(result.excludedCount).toBe(0);
    });

    it("reads a fiat total once, at the reporting currency's places", async () => {
      scopedManager.query.mockResolvedValue([
        {
          category_id: "cat-parent",
          currency_code: "USD",
          tx_date: FIXTURE_TX_DATE,
          total: "12.34567800",
        },
      ]);

      const result = await service.getSpendingByCategory(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
      );

      // 12.345678 USD x 1.36 = 16.79012208, rounded once at CAD's two places
      // (issue #2410). The fiat row reads at eight places before converting.
      expect(result.data[0].total).toBe(16.79);
    });
  });
});
