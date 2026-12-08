import { Test, TestingModule } from "@nestjs/testing";
import { NotFoundException } from "@nestjs/common";
import { DataSource } from "typeorm";
import { CategoryDetailService } from "./category-detail.service";
import { CategoriesService } from "./categories.service";
import { Category } from "./entities/category.entity";
import { Payee } from "../payees/entities/payee.entity";
import {
  createScopedDbMocks,
  DataSourceMock,
  ManagerMock,
} from "../test-helpers/scoped-db-testing";
import { Currency } from "../currencies/entities/currency.entity";
import { UserPreference } from "../users/entities/user-preference.entity";
import { currencyPlacesRepoMock } from "../test-helpers/currency-places-testing";

jest.mock("../common/db/scoped-db", () =>
  jest.requireActual("../test-helpers/scoped-db-testing").scopedDbMockModule(),
);

const USER_ID = "user-1";
const CATEGORY_ID = "cat-1";
const CHILD_ID = "cat-1a";

describe("CategoryDetailService", () => {
  let service: CategoryDetailService;
  let categoriesService: Record<string, jest.Mock>;
  let categoryRepository: Record<string, jest.Mock>;
  let payeeRepository: Record<string, jest.Mock>;
  let mockDataSource: DataSourceMock;
  let txManager: ManagerMock;

  const category = {
    id: CATEGORY_ID,
    userId: USER_ID,
    name: "Groceries",
    parentId: null,
    categoryType: "expense",
    isSystem: false,
    color: "#22c55e",
    effectiveColor: "#22c55e",
    children: [{ id: CHILD_ID, name: "Produce" }],
    createdAt: new Date("2025-01-01"),
  } as unknown as Category & { effectiveColor: string | null };

  /** One chainable query-builder mock whose terminal methods a test overrides. */
  function queryBuilder(overrides: Record<string, jest.Mock> = {}) {
    return {
      select: jest.fn().mockReturnThis(),
      addSelect: jest.fn().mockReturnThis(),
      innerJoin: jest.fn().mockReturnThis(),
      leftJoin: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      groupBy: jest.fn().mockReturnThis(),
      addGroupBy: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      addOrderBy: jest.fn().mockReturnThis(),
      setParameter: jest.fn().mockReturnThis(),
      limit: jest.fn().mockReturnThis(),
      distinctOn: jest.fn().mockReturnThis(),
      getRawOne: jest.fn().mockResolvedValue(undefined),
      getRawMany: jest.fn().mockResolvedValue([]),
      ...overrides,
    };
  }

  /**
   * The service builds three raw queries, in creation order: subtree stats,
   * account breakdown, largest transaction. Queue their results in that order;
   * a test states only what it cares about.
   */
  function given(options: {
    stats?: {
      count: string;
      first: string | null;
      last: string | null;
      payeeCount: string;
    };
    accountRows?: Record<string, unknown>[];
    largestRow?: Record<string, unknown>;
    allCategories?: { id: string; parentId: string | null }[];
    defaultPayees?: Record<string, unknown>[];
  }) {
    txManager.createQueryBuilder
      .mockImplementationOnce(() =>
        queryBuilder({
          getRawOne: jest.fn().mockResolvedValue(options.stats),
        }),
      )
      .mockImplementationOnce(() =>
        queryBuilder({
          getRawMany: jest.fn().mockResolvedValue(options.accountRows ?? []),
        }),
      );
    txManager.createQueryBuilder.mockImplementationOnce(() =>
      queryBuilder({
        getRawMany: jest
          .fn()
          .mockResolvedValue(options.largestRow ? [options.largestRow] : []),
      }),
    );
    // getAllCategoryIdsWithChildren reads every category of the user.
    categoryRepository.find.mockResolvedValue(
      options.allCategories ?? [
        { id: CATEGORY_ID, parentId: null },
        { id: CHILD_ID, parentId: CATEGORY_ID },
      ],
    );
    payeeRepository.find.mockResolvedValue(options.defaultPayees ?? []);
  }

  /** No investment postings (spec 9.4); `rates` answers every other read. */
  let postingRows: Record<string, unknown>[][] = [];
  function answerRates(rates: unknown[]) {
    txManager.query.mockImplementation(async (sql: string) =>
      String(sql).includes("investment_transaction_charges")
        ? (postingRows.shift() ?? [])
        : rates,
    );
  }

  beforeEach(async () => {
    categoriesService = {
      findOne: jest.fn().mockResolvedValue(category),
    };
    categoryRepository = { find: jest.fn().mockResolvedValue([]) };
    payeeRepository = { find: jest.fn().mockResolvedValue([]) };

    const { manager, dataSource } = createScopedDbMocks([
      [Currency, currencyPlacesRepoMock({ BTC: 8 })],
      [Category, categoryRepository],
      [Payee, payeeRepository],
      // The reader reports in CAD, the fixtures' fiat currency.
      [
        UserPreference,
        { findOne: jest.fn().mockResolvedValue({ defaultCurrency: "CAD" }) },
      ],
    ]);
    txManager = manager;
    mockDataSource = dataSource;
    postingRows = [];
    answerRates([]);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        CategoryDetailService,
        { provide: DataSource, useValue: mockDataSource },
        { provide: CategoriesService, useValue: categoriesService },
      ],
    }).compile();

    service = module.get(CategoryDetailService);
  });

  it("propagates the not-found error from CategoriesService.findOne", async () => {
    categoriesService.findOne.mockRejectedValue(new NotFoundException());

    await expect(service.getDetail(USER_ID, CATEGORY_ID)).rejects.toThrow(
      NotFoundException,
    );
    expect(mockDataSource.transaction).not.toHaveBeenCalled();
  });

  it("returns the category row it validated, untouched", async () => {
    given({});

    const detail = await service.getDetail(USER_ID, CATEGORY_ID);

    expect(categoriesService.findOne).toHaveBeenCalledWith(
      USER_ID,
      CATEGORY_ID,
    );
    expect(detail.category).toBe(category);
  });

  it("maps subtree stats and counts direct children only", async () => {
    given({
      stats: {
        count: "42",
        first: "2019-03-01",
        last: "2026-07-15",
        payeeCount: "7",
      },
    });

    const detail = await service.getDetail(USER_ID, CATEGORY_ID);

    expect(detail.stats).toEqual({
      transactionCount: 42,
      firstTransactionDate: "2019-03-01",
      lastTransactionDate: "2026-07-15",
      payeeCount: 7,
      subcategoryCount: 1,
    });
  });

  it("counts the investment postings of the subtree and opens the largest one's investment transaction (spec 9.4)", async () => {
    given({
      stats: {
        count: "3",
        first: "2020-01-01",
        last: "2026-01-01",
        payeeCount: "2",
      },
      accountRows: [
        {
          accountId: "acct-1",
          accountName: "Chequing",
          accountType: "CHEQUING",
          currencyCode: "CAD",
          transactionCount: "3",
          total: "-30",
          lastTransactionDate: "2026-01-01",
        },
      ],
      largestRow: {
        id: "tx-1",
        transactionDate: "2026-01-01",
        amount: "-20",
        currencyCode: "CAD",
        accountId: "acct-1",
        accountName: "Chequing",
      },
    });
    postingRows = [
      [{ count: "2", first: "2019-06-01", last: "2026-03-01" }],
      [
        {
          accountId: "acct-1",
          accountName: "Chequing",
          accountType: "CHEQUING",
          currencyCode: "CAD",
          transactionCount: "2",
          total: "-25.25",
          provisionalCount: 0,
          lastTransactionDate: "2026-03-01",
          fx_day: null,
          fx_original_currency: null,
          fx_exchange_rate: null,
          fx_transfer_rate: null,
        },
      ],
      [
        {
          id: "inv-1",
          transactionDate: "2026-03-01",
          amount: "-25.25",
          currencyCode: "CAD",
          description: "Exchange fee",
          accountId: "acct-1",
          accountName: "Chequing",
        },
      ],
    ];

    const detail = await service.getDetail(USER_ID, CATEGORY_ID);

    expect(detail.stats).toMatchObject({
      transactionCount: 5,
      firstTransactionDate: "2019-06-01",
      lastTransactionDate: "2026-03-01",
      payeeCount: 2,
    });
    expect(detail.accounts).toMatchObject([
      { accountId: "acct-1", transactionCount: 5, total: -55.25 },
    ]);
    expect(detail.largestTransaction).toMatchObject({
      id: "inv-1",
      investmentTransactionId: "inv-1",
      amount: -25.25,
      payeeName: null,
      description: "Exchange fee",
    });
    expect(postingRows).toEqual([]);
  });

  it("reports a never-used category as zeros and nulls", async () => {
    // Postgres returns COUNT = "0" with NULL MIN/MAX for an empty group.
    given({
      stats: { count: "0", first: null, last: null, payeeCount: "0" },
    });

    const detail = await service.getDetail(USER_ID, CATEGORY_ID);

    expect(detail.stats.transactionCount).toBe(0);
    expect(detail.stats.firstTransactionDate).toBeNull();
    expect(detail.stats.lastTransactionDate).toBeNull();
    expect(detail.stats.payeeCount).toBe(0);
    expect(detail.accounts).toEqual([]);
    expect(detail.largestTransaction).toBeNull();
    expect(detail.defaultCategoryForPayees).toEqual([]);
  });

  it("maps the per-account breakdown, parsing counts and rounding totals", async () => {
    given({
      accountRows: [
        {
          accountId: "acct-1",
          accountName: "Chequing",
          accountType: "CHEQUING",
          currencyCode: "CAD",
          transactionCount: "37",
          // An imported estimate among the account's rows.
          provisionalCount: "1",
          total: "-1234.56789",
          lastTransactionDate: "2026-06-30",
        },
        {
          accountId: "acct-2",
          accountName: "Visa",
          accountType: "CREDIT_CARD",
          currencyCode: "CAD",
          transactionCount: "4",
          total: "-89.5",
          lastTransactionDate: null,
        },
      ],
    });

    const detail = await service.getDetail(USER_ID, CATEGORY_ID);

    expect(detail.accounts).toEqual([
      {
        accountId: "acct-1",
        accountName: "Chequing",
        accountType: "CHEQUING",
        currencyCode: "CAD",
        transactionCount: 37,
        total: -1234.5679,
        lastTransactionDate: "2026-06-30",
        convertedCurrency: "CAD",
        convertedTotal: -1234.5679,
        provisionalCount: 1,
      },
      {
        accountId: "acct-2",
        accountName: "Visa",
        accountType: "CREDIT_CARD",
        currencyCode: "CAD",
        transactionCount: 4,
        total: -89.5,
        lastTransactionDate: null,
        convertedCurrency: "CAD",
        convertedTotal: -89.5,
        provisionalCount: 0,
      },
    ]);
  });

  it("keeps a BTC account's total and largest row at its eight places (INV-MONEY-001)", async () => {
    answerRates([
      {
        from_currency: "BTC",
        to_currency: "CAD",
        rate: "100000",
        rate_date: "2026-06-29",
      },
    ]);
    given({
      accountRows: [
        // A foreign account's rows come split by day and own rate.
        {
          accountId: "acct-btc",
          accountName: "Wallet",
          accountType: "CRYPTO",
          currencyCode: "BTC",
          transactionCount: "2",
          total: "-0.00045710",
          lastTransactionDate: "2026-06-30",
          fx_day: "2026-06-30",
          fx_original_currency: null,
          fx_exchange_rate: "1",
        },
        {
          accountId: "acct-1",
          accountName: "Chequing",
          accountType: "CHEQUING",
          currencyCode: "CAD",
          transactionCount: "1",
          total: "-12.34567",
          lastTransactionDate: "2026-06-30",
        },
      ],
      largestRow: {
        id: "tx-btc",
        transactionDate: "2026-06-30",
        amount: "-0.00043210",
        currencyCode: "BTC",
        description: undefined,
        payeeName: undefined,
        accountId: "acct-btc",
        accountName: "Wallet",
      },
    });

    const detail = await service.getDetail(USER_ID, CATEGORY_ID);

    // The coin keeps its satoshis; the fiat figure still rounds at four.
    expect(detail.accounts.map((a) => a.total)).toEqual([-0.0004571, -12.3457]);
    // Into CAD at the coin's rate on its own day (issue #2106).
    expect(detail.accounts.map((a) => a.convertedTotal)).toEqual([
      -45.71, -12.3457,
    ]);
    expect(detail.largestTransaction?.amount).toBe(-0.0004321);
  });

  it("folds a foreign account's day parts back into one row from the one read (issue #2130)", async () => {
    answerRates([
      {
        from_currency: "CAD",
        to_currency: "USD",
        rate: "0.8",
        rate_date: "2026-01-10",
      },
      {
        from_currency: "CAD",
        to_currency: "USD",
        rate: "0.7142857143",
        rate_date: "2026-06-10",
      },
    ]);
    const part = (
      day: string,
      count: string,
      total: string,
      own?: { currency: string; rate: string },
      provisional = "0",
    ) => ({
      accountId: "acct-us",
      accountName: "US Card",
      accountType: "CREDIT_CARD",
      currencyCode: "USD",
      transactionCount: count,
      total,
      lastTransactionDate: day,
      fx_day: day,
      fx_original_currency: own?.currency ?? null,
      fx_exchange_rate: own?.rate ?? "1",
      provisionalCount: provisional,
    });
    given({
      accountRows: [
        {
          accountId: "acct-1",
          accountName: "Chequing",
          accountType: "CHEQUING",
          currencyCode: "CAD",
          transactionCount: "2",
          total: "-10",
          lastTransactionDate: "2026-03-01",
          fx_day: null,
          fx_original_currency: null,
          fx_exchange_rate: null,
        },
        // Two imported estimates, one in each market-rate part.
        part("2026-01-12", "1", "-100", undefined, "1"),
        part("2026-06-12", "1", "-100", undefined, "1"),
        // Settled into CAD at its own 1.30 (0.7692307692 USD per CAD).
        part("2026-06-12", "1", "-100", {
          currency: "CAD",
          rate: "0.7692307692",
        }),
      ],
    });

    const detail = await service.getDetail(USER_ID, CATEGORY_ID);

    // 100 at 1.25, 100 at 1.40 and 100 at its own 1.30; most rows first.
    expect(detail.accounts).toEqual([
      {
        accountId: "acct-us",
        accountName: "US Card",
        accountType: "CREDIT_CARD",
        currencyCode: "USD",
        transactionCount: 3,
        total: -300,
        lastTransactionDate: "2026-06-12",
        convertedCurrency: "CAD",
        convertedTotal: -395,
        provisionalCount: 2,
      },
      expect.objectContaining({
        accountId: "acct-1",
        transactionCount: 2,
        convertedTotal: -10,
      }),
    ]);
    // Stats, breakdown and largest transaction: no second breakdown read.
    expect(txManager.createQueryBuilder).toHaveBeenCalledTimes(3);
  });

  describe("a posting in a currency other than its account's (INV-CHARGE-005)", () => {
    /** A reinvestment's posting: in `currency`, on an account of `account`. */
    const posting = (
      accountId: string,
      currency: string,
      account: string,
      total: string,
      day = "2026-01-12",
    ) => ({
      accountId,
      accountName: accountId === "acct-us" ? "US Brokerage" : "Brokerage",
      accountType: "INVESTMENT",
      currencyCode: currency,
      accountCurrency: account,
      transactionCount: "1",
      total,
      provisionalCount: 0,
      lastTransactionDate: day,
      fx_day: day,
      fx_original_currency: null,
      fx_exchange_rate: "1",
      fx_transfer_rate: null,
    });

    it("counts it in its account's total at the rate on its own day", async () => {
      answerRates([
        {
          from_currency: "USD",
          to_currency: "CAD",
          rate: "1.4",
          rate_date: "2026-01-10",
        },
      ]);
      given({});
      postingRows = [[], [posting("acct-ca", "USD", "CAD", "50")], []];

      const detail = await service.getDetail(USER_ID, CATEGORY_ID);

      // 50.00 USD at 1.40, in an account of the reporting currency.
      expect(detail.accounts).toEqual([
        expect.objectContaining({
          accountId: "acct-ca",
          currencyCode: "CAD",
          transactionCount: 1,
          total: 70,
          convertedCurrency: "CAD",
          convertedTotal: 70,
        }),
      ]);
    });

    it("withholds the account's total when it has no rate, never reading it as zero", async () => {
      given({});
      postingRows = [[], [posting("acct-ca", "USD", "CAD", "50")], []];

      const detail = await service.getDetail(USER_ID, CATEGORY_ID);

      expect(detail.accounts).toEqual([
        expect.objectContaining({
          accountId: "acct-ca",
          total: null,
          convertedTotal: null,
        }),
      ]);
    });

    it("converts a part already in the reporting currency as it is, never back through its account's", async () => {
      answerRates([
        {
          from_currency: "CAD",
          to_currency: "USD",
          rate: "0.8",
          rate_date: "2026-01-10",
        },
      ]);
      given({
        accountRows: [
          {
            ...posting("acct-us", "USD", "USD", "-100"),
            accountType: "INVESTMENT",
            accountCurrency: undefined,
          },
        ],
      });
      postingRows = [[], [posting("acct-us", "CAD", "USD", "50")], []];

      const detail = await service.getDetail(USER_ID, CATEGORY_ID);

      expect(detail.accounts).toEqual([
        expect.objectContaining({
          accountId: "acct-us",
          currencyCode: "USD",
          transactionCount: 2,
          // -100 USD and 50.00 CAD at 0.80.
          total: -60,
          convertedCurrency: "CAD",
          // -100 USD at 1.25, and the 50.00 CAD as it is.
          convertedTotal: -75,
        }),
      ]);
    });

    it("leaves the converted figure unknown when the account's own part has no rate", async () => {
      given({
        accountRows: [
          {
            ...posting("acct-us", "USD", "USD", "-100"),
            accountCurrency: undefined,
          },
        ],
      });
      postingRows = [[], [posting("acct-us", "CAD", "USD", "50")], []];

      const detail = await service.getDetail(USER_ID, CATEGORY_ID);

      expect(detail.accounts).toEqual([
        expect.objectContaining({
          accountId: "acct-us",
          total: null,
          convertedTotal: null,
        }),
      ]);
    });
  });

  it("maps the largest transaction and defaults its optional fields to null", async () => {
    given({
      largestRow: {
        id: "tx-9",
        transactionDate: "2024-12-24",
        amount: "-2500.129",
        currencyCode: "CAD",
        description: undefined,
        payeeName: undefined,
        accountId: "acct-1",
        accountName: "Chequing",
      },
    });

    const detail = await service.getDetail(USER_ID, CATEGORY_ID);

    expect(detail.largestTransaction).toEqual({
      id: "tx-9",
      transactionDate: "2024-12-24",
      amount: -2500.129,
      currencyCode: "CAD",
      accountId: "acct-1",
      accountName: "Chequing",
      description: null,
      payeeName: null,
    });
  });

  it("lists payees defaulting to exactly this category, by name", async () => {
    given({
      defaultPayees: [
        { id: "payee-1", name: "Loblaws" },
        { id: "payee-2", name: "Metro" },
      ],
    });

    const detail = await service.getDetail(USER_ID, CATEGORY_ID);

    expect(payeeRepository.find).toHaveBeenCalledWith({
      where: { userId: USER_ID, defaultCategoryId: CATEGORY_ID },
      select: ["id", "name"],
      order: { name: "ASC" },
    });
    expect(detail.defaultCategoryForPayees).toEqual([
      { payeeId: "payee-1", payeeName: "Loblaws" },
      { payeeId: "payee-2", payeeName: "Metro" },
    ]);
  });

  it("runs every read inside one scoped transaction", async () => {
    given({});

    await service.getDetail(USER_ID, CATEGORY_ID);

    expect(mockDataSource.transaction).toHaveBeenCalledTimes(1);
  });

  describe("an account scope (an acting delegate's READ grants)", () => {
    /** Queue three builders and hand them back so a test can read their clauses. */
    function capturedBuilders() {
      // Replaces the builders `given` queued, keeping its other stubs.
      txManager.createQueryBuilder.mockReset();
      const builders = [queryBuilder(), queryBuilder(), queryBuilder()];
      for (const builder of builders) {
        txManager.createQueryBuilder.mockImplementationOnce(() => builder);
      }
      return builders;
    }

    it("narrows every transaction figure to the scoped accounts", async () => {
      given({});
      const builders = capturedBuilders();

      await service.getDetail(USER_ID, CATEGORY_ID, ["acc-a", "acc-b"]);

      for (const builder of builders) {
        expect(builder.andWhere).toHaveBeenCalledWith(
          "t.account_id IN (:...delegateScopeAccountIds)",
          { delegateScopeAccountIds: ["acc-a", "acc-b"] },
        );
      }
    });

    it("matches no transaction for an empty scope, never the whole ledger", async () => {
      given({});
      const builders = capturedBuilders();

      await service.getDetail(USER_ID, CATEGORY_ID, []);

      for (const builder of builders) {
        expect(builder.andWhere).toHaveBeenCalledWith("1 = 0");
      }
    });

    it("leaves the owner's (unscoped) figures across every account", async () => {
      given({});
      const builders = capturedBuilders();

      await service.getDetail(USER_ID, CATEGORY_ID);

      for (const builder of builders) {
        const clauses = builder.andWhere.mock.calls.map((call) => call[0]);
        expect(clauses).not.toContain(
          "t.account_id IN (:...delegateScopeAccountIds)",
        );
        expect(clauses).not.toContain("1 = 0");
      }
    });
  });
});
