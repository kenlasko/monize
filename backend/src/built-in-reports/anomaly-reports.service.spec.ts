import { FxConversion } from "../common/fx-conversion";
import { DataSource } from "typeorm";
import { Test, TestingModule } from "@nestjs/testing";
import { getRepositoryToken } from "@nestjs/typeorm";
import { AnomalyReportsService } from "./anomaly-reports.service";
import { RawRateBasis, ReportCurrencyService } from "./report-currency.service";
import { Transaction } from "../transactions/entities/transaction.entity";
import { Category } from "../categories/entities/category.entity";
import { UserPreference } from "../users/entities/user-preference.entity";
import {
  createScopedDbMocks,
  DataSourceMock,
  ManagerMock,
} from "../test-helpers/scoped-db-testing";
import { requestContextStorage } from "../common/request-context";
import { reportPlacesMock } from "../test-helpers/report-rate-testing";
import { CATEGORY_TAX_DEFAULTS } from "../test-helpers/category-testing";

jest.mock("../common/db/scoped-db", () =>
  jest.requireActual("../test-helpers/scoped-db-testing").scopedDbMockModule(),
);

describe("AnomalyReportsService", () => {
  let scopedManager: ManagerMock;
  let scopedDataSource: DataSourceMock;
  let service: AnomalyReportsService;
  let transactionsRepository: Record<string, jest.Mock>;
  let categoriesRepository: Record<string, jest.Mock>;
  let currencyService: Record<string, jest.Mock>;

  const mockUserId = "user-1";

  const mockCategory: Category = {
    id: "cat-food",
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

  interface MockExpenseRow {
    id: string;
    transaction_date: Date;
    payee_id: string | null;
    payee_name: string | null;
    currency_code: string;
    category_id: string | null;
    amount: string;
  }

  /**
   * Helper to generate a set of "normal" expense rows (small amounts)
   * plus one or more "anomalous" rows (large amounts).
   * All dates fall within the last 6 months so they pass the date filter.
   */
  function buildRawExpenses(
    normalCount: number,
    normalAmount: number,
    anomalies: {
      id: string;
      amount: number;
      payee_name?: string;
      category_id?: string | null;
      transaction_date?: Date;
    }[] = [],
  ): MockExpenseRow[] {
    const now = new Date();
    const rows: MockExpenseRow[] = [];
    for (let i = 0; i < normalCount; i++) {
      const d = new Date(now);
      d.setDate(d.getDate() - i - 10);
      rows.push({
        id: `tx-normal-${i}`,
        transaction_date: d,
        payee_id: null,
        payee_name: `Payee ${i}`,
        currency_code: "USD",
        category_id: null,
        amount: normalAmount.toFixed(2),
      });
    }
    for (const a of anomalies) {
      rows.push({
        id: a.id,
        transaction_date: a.transaction_date ?? new Date(),
        payee_id: null,
        payee_name: a.payee_name ?? "Big Store",
        currency_code: "USD",
        category_id: a.category_id ?? null,
        amount: a.amount.toFixed(2),
      });
    }
    return rows;
  }

  beforeEach(async () => {
    transactionsRepository = {
      query: jest.fn().mockResolvedValue([]),
    };

    categoriesRepository = {
      find: jest.fn().mockResolvedValue([]),
    };

    currencyService = {
      getDefaultCurrency: jest.fn().mockResolvedValue("USD"),
      getReportPlaces: reportPlacesMock(),
      // The converter a report builds, per row; a test swaps its body.
      convertRow: jest.fn().mockImplementation((amount: number) => amount),
      buildConverter: jest.fn(),
    };
    currencyService.buildConverter.mockImplementation(
      async () => (amount: number, row: RawRateBasis) => {
        const value = currencyService.convertRow(amount, row);
        return value === null ? null : FxConversion.identity(value);
      },
    );

    ({ manager: scopedManager, dataSource: scopedDataSource } =
      createScopedDbMocks([
        [Transaction, transactionsRepository as never],
        [
          UserPreference,
          {
            // The copy these surfaces compose is addressed to this user, so the
            // figures in it follow their number locale (issue #1316).
            findOne: jest.fn().mockResolvedValue({
              numberFormat: "en-US",
              language: "en",
            }),
          } as never,
        ],
        [Category, categoriesRepository as never],
      ]));

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AnomalyReportsService,
        {
          provide: ReportCurrencyService,
          useValue: currencyService,
        },
        {
          provide: getRepositoryToken(Transaction),
          useValue: transactionsRepository,
        },
        {
          provide: getRepositoryToken(Category),
          useValue: categoriesRepository,
        },
        { provide: DataSource, useValue: scopedDataSource },
      ],
    }).compile();

    service = module.get<AnomalyReportsService>(AnomalyReportsService);
  });

  // ---------------------------------------------------------------------------
  // getSpendingAnomalies
  // ---------------------------------------------------------------------------
  describe("getSpendingAnomalies", () => {
    describe("the user's day (#2365)", () => {
      const paramsAt = async (now: string, timezone?: string) => {
        jest.useFakeTimers({ now: new Date(now) });
        try {
          scopedManager.query.mockResolvedValue([]);
          await requestContextStorage.run(
            { userId: mockUserId, timezone },
            () => service.getSpendingAnomalies(mockUserId),
          );
          return scopedManager.query.mock.calls[0][1];
        } finally {
          jest.useRealTimers();
        }
      };

      it("ends the window on the user's day ahead of UTC", async () => {
        // 20:00Z on 03-31 is already 2026-04-01 in Auckland.
        const params = await paramsAt(
          "2026-03-31T20:00:00Z",
          "Pacific/Auckland",
        );
        expect(params[1]).toBe("2025-10-01");
        expect(params[2]).toBe("2026-04-01");
      });

      it.each([
        ["2026-08-31T12:00:00Z", "2026-02-28"],
        ["2028-08-31T12:00:00Z", "2028-02-29"],
        ["2026-12-31T12:00:00Z", "2026-06-30"],
        ["2026-06-15T12:00:00Z", "2025-12-15"],
      ])(
        "starts the window at a calendar-safe date: %s -> %s",
        async (now, expected) => {
          const params = await paramsAt(now);
          expect(params[1]).toBe(expected);
        },
      );

      it("ends the window on the user's day behind UTC", async () => {
        // 03:00Z on 04-01 is still 2026-03-31 in Los Angeles.
        const params = await paramsAt(
          "2026-04-01T03:00:00Z",
          "America/Los_Angeles",
        );
        expect(params[2]).toBe("2026-03-31");
      });

      it("ends the window on the UTC day when no zone is in context", async () => {
        const params = await paramsAt("2026-06-15T12:00:00Z");
        expect(params[1]).toBe("2025-12-15");
        expect(params[2]).toBe("2026-06-15");
      });
    });
    it("selects each expense with its day and own rate and converts it by the row (issue #2106)", async () => {
      scopedManager.query.mockResolvedValue([]);

      await service.getSpendingAnomalies(mockUserId);

      const [sql] = scopedManager.query.mock.calls[0];
      expect(sql).toContain("AS tx_date");
      expect(sql).toContain("AS own_rate");
    });

    it("returns empty result when fewer than 10 transactions exist", async () => {
      scopedManager.query.mockResolvedValue(buildRawExpenses(5, 20));

      const result = await service.getSpendingAnomalies(mockUserId);

      expect(result.statistics.mean).toBe(0);
      expect(result.statistics.stdDev).toBe(0);
      expect(result.anomalies).toEqual([]);
      expect(result.counts).toEqual({ high: 0, medium: 0, low: 0 });
    });

    it("returns empty anomalies when exactly 10 uniform transactions exist", async () => {
      // Pin date to mid-month so all 10 transactions (today-10 through today-19)
      // stay within one month and don't trigger date-dependent category spike detection
      jest.useFakeTimers();
      jest.setSystemTime(new Date("2025-06-25T12:00:00Z"));

      scopedManager.query.mockResolvedValue(buildRawExpenses(10, 50));
      categoriesRepository.find.mockResolvedValue([]);

      const result = await service.getSpendingAnomalies(mockUserId);

      // All transactions are 50.00, so stdDev = 0 and z-score would be NaN/Infinity
      // No anomalies should be detected
      expect(result.anomalies).toEqual([]);

      jest.useRealTimers();
    });

    it("requires ten distinct payments, even when a purchase has two expense lines", async () => {
      const first = { id: "split", amount: 60 };
      const second = { id: "split", amount: 40 };
      scopedManager.query.mockResolvedValue(
        buildRawExpenses(8, 10, [first, second]),
      );
      const nine = await service.getSpendingAnomalies(mockUserId);
      expect(nine.statistics).toEqual({ mean: 0, stdDev: 0 });
      expect(
        nine.anomalies.filter((a) => a.type === "large_transaction"),
      ).toEqual([]);

      scopedManager.query.mockResolvedValue(
        buildRawExpenses(8, 10, [
          first,
          { ...second, id: "different-purchase" },
        ]),
      );
      const ten = await service.getSpendingAnomalies(mockUserId);
      expect(ten.statistics).toEqual({ mean: 18, stdDev: 16.61 });
      expect(
        ten.anomalies.filter((a) => a.type === "large_transaction"),
      ).toEqual([
        expect.objectContaining({ transactionId: first.id, amount: 60 }),
      ]);
    });

    it.each([{ parts: [200] }, { parts: [100, 100] }])(
      "scores a purchase once, using all qualifying lines ($parts)",
      async ({ parts }) => {
        const lines = parts.map((amount, i) => ({
          id: "purchase",
          amount,
          category_id: `category-${i}`,
        }));
        scopedManager.query.mockResolvedValue(buildRawExpenses(12, 10, lines));
        const result = await service.getSpendingAnomalies(mockUserId);
        expect(result.statistics).toEqual({ mean: 24.62, stdDev: 50.63 });
        expect(
          result.anomalies.filter((a) => a.type === "large_transaction"),
        ).toEqual([
          expect.objectContaining({
            transactionId: "purchase",
            amount: 200,
            severity: "medium",
          }),
        ]);
      },
    );

    it("keeps category and new-payee alerts below the large-payment sample size", async () => {
      const now = new Date();
      const lastMonth = new Date(now.getFullYear(), now.getMonth() - 1, 15);
      const earlier = buildRawExpenses(8, 10).map((row) => ({
        ...row,
        transaction_date: lastMonth,
      }));
      const part = {
        id: "split",
        amount: 100,
        payee_name: "New Store",
        transaction_date: now,
      };
      scopedManager.query.mockResolvedValue([
        ...earlier,
        ...buildRawExpenses(0, 0, [part, part]),
      ]);
      const result = await service.getSpendingAnomalies(mockUserId);
      expect(result.statistics).toEqual({ mean: 0, stdDev: 0 });
      expect(result.anomalies.map((a) => a.type).sort()).toEqual([
        "category_spike",
        "unusual_payee",
      ]);
      expect(result.anomalies).toContainEqual(
        expect.objectContaining({
          type: "unusual_payee",
          transactionId: part.id,
          amount: 200,
        }),
      );
    });

    it("detects a large single transaction anomaly", async () => {
      // 20 normal transactions at $50, one anomaly at $500
      const raw = buildRawExpenses(20, 50, [
        { id: "tx-anomaly-1", amount: 500, payee_name: "Big Purchase" },
      ]);
      scopedManager.query.mockResolvedValue(raw);
      categoriesRepository.find.mockResolvedValue([]);

      const result = await service.getSpendingAnomalies(mockUserId);

      const largeAnomaly = result.anomalies.find(
        (a) => a.type === "large_transaction",
      );
      expect(largeAnomaly).toBeDefined();
      expect(largeAnomaly!.transactionId).toBe("tx-anomaly-1");
      expect(largeAnomaly!.amount).toBe(500);
      expect(largeAnomaly!.title).toBe("Unusually large transaction");
    });

    it("assigns correct severity levels based on z-score", async () => {
      // Mean ~50, stdDev will be small. Threshold default = 2.
      // We need amounts that produce z-scores at different severity levels.
      // With 20 * $50, mean=50, stdDev=0, so we need a spread.
      // Let's use amounts from 10 to 29 (normal range), then large outliers.
      const raw: MockExpenseRow[] = [];
      const now = new Date();
      for (let i = 0; i < 20; i++) {
        const d = new Date(now);
        d.setDate(d.getDate() - i - 10);
        raw.push({
          id: `tx-${i}`,
          transaction_date: d,
          payee_id: null,
          payee_name: `Payee ${i}`,
          currency_code: "USD",
          category_id: null,
          amount: ((i + 1) * 5).toFixed(2), // 5, 10, 15, ..., 100
        });
      }
      // Add a very large outlier
      raw.push({
        id: "tx-huge",
        transaction_date: now,
        payee_id: null,
        payee_name: "Mega Store",
        currency_code: "USD",
        category_id: null,
        amount: "5000.00",
      });
      scopedManager.query.mockResolvedValue(raw);
      categoriesRepository.find.mockResolvedValue([]);

      const result = await service.getSpendingAnomalies(mockUserId);

      // At least one anomaly should be detected
      expect(result.anomalies.length).toBeGreaterThan(0);
      // The 5000 transaction should be high severity (z-score will be very large)
      const huge = result.anomalies.find((a) => a.transactionId === "tx-huge");
      expect(huge).toBeDefined();
      expect(huge!.severity).toBe("high");
    });

    it("calculates mean and stdDev correctly", async () => {
      // 10 transactions: all $100
      const raw = buildRawExpenses(10, 100);
      scopedManager.query.mockResolvedValue(raw);
      categoriesRepository.find.mockResolvedValue([]);

      const result = await service.getSpendingAnomalies(mockUserId);

      expect(result.statistics.mean).toBe(100);
      expect(result.statistics.stdDev).toBe(0);
    });

    it("uses custom threshold parameter", async () => {
      // With a very high threshold (e.g., 100), even outliers won't be anomalies
      const raw = buildRawExpenses(20, 50, [{ id: "tx-big", amount: 200 }]);
      scopedManager.query.mockResolvedValue(raw);
      categoriesRepository.find.mockResolvedValue([]);

      const result = await service.getSpendingAnomalies(mockUserId, 100);

      const largeTxAnomalies = result.anomalies.filter(
        (a) => a.type === "large_transaction",
      );
      expect(largeTxAnomalies).toHaveLength(0);
    });

    it("detects category spending spikes", async () => {
      const now = new Date();
      const currentMonthDate = new Date(now.getFullYear(), now.getMonth(), 5);
      const prevMonthDate = new Date(now.getFullYear(), now.getMonth() - 1, 15);

      // Build enough transactions for the minimum 10 check
      const raw: MockExpenseRow[] = [];
      for (let i = 0; i < 15; i++) {
        const d = new Date(now);
        d.setDate(d.getDate() - i - 10);
        raw.push({
          id: `tx-filler-${i}`,
          transaction_date: d,
          payee_id: null,
          payee_name: `Filler ${i}`,
          currency_code: "USD",
          category_id: null,
          amount: "20.00",
        });
      }

      // Previous month: category "cat-food" spent $100
      raw.push({
        id: "tx-prev-food",
        transaction_date: prevMonthDate,
        payee_id: null,
        payee_name: "Restaurant A",
        currency_code: "USD",
        category_id: "cat-food",
        amount: "100.00",
      });

      // Current month: category "cat-food" spent $350 (> 200% increase)
      raw.push({
        id: "tx-curr-food",
        transaction_date: currentMonthDate,
        payee_id: null,
        payee_name: "Restaurant B",
        currency_code: "USD",
        category_id: "cat-food",
        amount: "350.00",
      });

      scopedManager.query.mockResolvedValue(raw);
      categoriesRepository.find.mockResolvedValue([mockCategory]);

      const result = await service.getSpendingAnomalies(mockUserId);

      const spike = result.anomalies.find(
        (a) => a.type === "category_spike" && a.categoryId === "cat-food",
      );
      expect(spike).toBeDefined();
      expect(spike!.categoryName).toBe("Food & Dining");
      expect(spike!.percentChange).toBeGreaterThan(100);
    });

    it("leaves a refund out of the large-transaction statistics (INV-REPORT-004)", async () => {
      // The query returns the signed net spend, so a refund is negative: it
      // reduces its category's month and is no payment to judge.
      const raw = buildRawExpenses(12, 20, [
        { id: "tx-refund", amount: -600, payee_name: "Returns Desk" },
      ]);
      scopedManager.query.mockResolvedValue(raw);

      const result = await service.getSpendingAnomalies(mockUserId);

      expect(result.statistics).toEqual({ mean: 20, stdDev: 0 });
      expect(result.anomalies).toEqual([]);
    });

    it("skips category spike when previous month spending is below 50", async () => {
      const now = new Date();
      const currentMonthDate = new Date(now.getFullYear(), now.getMonth(), 5);
      const prevMonthDate = new Date(now.getFullYear(), now.getMonth() - 1, 15);

      const raw = buildRawExpenses(15, 20);

      // Previous month: only $30 in cat-food (below $50 threshold)
      raw.push({
        id: "tx-prev-food",
        transaction_date: prevMonthDate,
        payee_id: null,
        payee_name: "Small cafe",
        currency_code: "USD",
        category_id: "cat-food",
        amount: "30.00",
      });

      // Current month: $200 in cat-food
      raw.push({
        id: "tx-curr-food",
        transaction_date: currentMonthDate,
        payee_id: null,
        payee_name: "Restaurant",
        currency_code: "USD",
        category_id: "cat-food",
        amount: "200.00",
      });

      scopedManager.query.mockResolvedValue(raw);
      categoriesRepository.find.mockResolvedValue([mockCategory]);

      const result = await service.getSpendingAnomalies(mockUserId);

      const spike = result.anomalies.find(
        (a) =>
          a.type === "category_spike" && a.categoryName === "Food & Dining",
      );
      expect(spike).toBeUndefined();
    });

    it("detects new payees with significant spending", async () => {
      const now = new Date();
      // A payee that first appeared within the last month
      const recentDate = new Date(now);
      recentDate.setDate(recentDate.getDate() - 5);

      const raw = buildRawExpenses(15, 20);

      // All transactions for "new shop" are recent
      raw.push({
        id: "tx-new-payee-1",
        transaction_date: recentDate,
        payee_id: null,
        payee_name: "New Shop",
        currency_code: "USD",
        category_id: null,
        amount: "150.00",
      });

      scopedManager.query.mockResolvedValue(raw);
      categoriesRepository.find.mockResolvedValue([]);

      const result = await service.getSpendingAnomalies(mockUserId);

      const newPayee = result.anomalies.find((a) => a.type === "unusual_payee");
      expect(newPayee).toBeDefined();
      expect(newPayee!.payeeName).toBe("New Shop");
      expect(newPayee!.amount).toBe(150);
    });

    it("counts a payee first seen on 1 March as new on 31 March (one month back is 28 February)", async () => {
      jest.useFakeTimers({ now: new Date("2026-03-31T12:00:00Z") });
      try {
        const raw = buildRawExpenses(15, 20);
        raw.push({
          id: "tx-new-payee-1",
          transaction_date: new Date("2026-03-01T00:00:00Z"),
          payee_id: null,
          payee_name: "New Shop",
          currency_code: "USD",
          category_id: null,
          amount: "150.00",
        });
        scopedManager.query.mockResolvedValue(raw);
        categoriesRepository.find.mockResolvedValue([]);

        const result = await service.getSpendingAnomalies(mockUserId);

        expect(
          result.anomalies.find((a) => a.payeeName === "New Shop"),
        ).toBeDefined();
      } finally {
        jest.useRealTimers();
      }
    });

    it("skips new payees with spending under 100", async () => {
      const now = new Date();
      const recentDate = new Date(now);
      recentDate.setDate(recentDate.getDate() - 5);

      const raw = buildRawExpenses(15, 20);

      raw.push({
        id: "tx-small-new-payee",
        transaction_date: recentDate,
        payee_id: null,
        payee_name: "Tiny Shop",
        currency_code: "USD",
        category_id: null,
        amount: "50.00",
      });

      scopedManager.query.mockResolvedValue(raw);
      categoriesRepository.find.mockResolvedValue([]);

      const result = await service.getSpendingAnomalies(mockUserId);

      const newPayee = result.anomalies.find(
        (a) => a.type === "unusual_payee" && a.payeeName === "Tiny Shop",
      );
      expect(newPayee).toBeUndefined();
    });

    it("skips payees that have been around longer than one month", async () => {
      const now = new Date();
      const oldDate = new Date(now);
      oldDate.setMonth(oldDate.getMonth() - 3);
      const recentDate = new Date(now);
      recentDate.setDate(recentDate.getDate() - 5);

      const raw = buildRawExpenses(15, 20);

      // This payee first appeared 3 months ago, so not "new"
      raw.push({
        id: "tx-old-payee-1",
        transaction_date: oldDate,
        payee_id: null,
        payee_name: "Old Shop",
        currency_code: "USD",
        category_id: null,
        amount: "10.00",
      });
      raw.push({
        id: "tx-old-payee-2",
        transaction_date: recentDate,
        payee_id: null,
        payee_name: "Old Shop",
        currency_code: "USD",
        category_id: null,
        amount: "200.00",
      });

      scopedManager.query.mockResolvedValue(raw);
      categoriesRepository.find.mockResolvedValue([]);

      const result = await service.getSpendingAnomalies(mockUserId);

      const oldPayee = result.anomalies.find(
        (a) => a.type === "unusual_payee" && a.payeeName === "Old Shop",
      );
      expect(oldPayee).toBeUndefined();
    });

    it("sorts anomalies by severity then by amount descending", async () => {
      const now = new Date();
      const raw: MockExpenseRow[] = [];
      for (let i = 0; i < 20; i++) {
        const d = new Date(now);
        d.setDate(d.getDate() - i - 10);
        raw.push({
          id: `tx-${i}`,
          transaction_date: d,
          payee_id: null,
          payee_name: `Normal ${i}`,
          currency_code: "USD",
          category_id: null,
          amount: ((i + 1) * 2).toFixed(2), // 2, 4, ..., 40
        });
      }

      // Two outliers: one very large (high severity), one moderate
      raw.push({
        id: "tx-mega",
        transaction_date: now,
        payee_id: null,
        payee_name: "Mega",
        currency_code: "USD",
        category_id: null,
        amount: "10000.00",
      });
      raw.push({
        id: "tx-large",
        transaction_date: now,
        payee_id: null,
        payee_name: "Large",
        currency_code: "USD",
        category_id: null,
        amount: "500.00",
      });

      scopedManager.query.mockResolvedValue(raw);
      categoriesRepository.find.mockResolvedValue([]);

      const result = await service.getSpendingAnomalies(mockUserId);

      // Higher severity should come first
      if (result.anomalies.length >= 2) {
        const severityOrder: Record<string, number> = {
          high: 0,
          medium: 1,
          low: 2,
        };
        for (let i = 0; i < result.anomalies.length - 1; i++) {
          const s1 = severityOrder[result.anomalies[i].severity];
          const s2 = severityOrder[result.anomalies[i + 1].severity];
          expect(s1).toBeLessThanOrEqual(s2);
          if (s1 === s2) {
            expect(result.anomalies[i].amount || 0).toBeGreaterThanOrEqual(
              result.anomalies[i + 1].amount || 0,
            );
          }
        }
      }
    });

    it("returns correct severity counts", async () => {
      const now = new Date();
      const raw: MockExpenseRow[] = [];
      for (let i = 0; i < 20; i++) {
        const d = new Date(now);
        d.setDate(d.getDate() - i - 10);
        raw.push({
          id: `tx-${i}`,
          transaction_date: d,
          payee_id: null,
          payee_name: `Normal ${i}`,
          currency_code: "USD",
          category_id: null,
          amount: "10.00",
        });
      }
      // Very large anomaly
      raw.push({
        id: "tx-huge",
        transaction_date: now,
        payee_id: null,
        payee_name: "Huge",
        currency_code: "USD",
        category_id: null,
        amount: "50000.00",
      });

      scopedManager.query.mockResolvedValue(raw);
      categoriesRepository.find.mockResolvedValue([]);

      const result = await service.getSpendingAnomalies(mockUserId);

      const totalCounts =
        result.counts.high + result.counts.medium + result.counts.low;
      expect(totalCounts).toBe(result.anomalies.length);
    });

    it("converts foreign currency amounts via currency service", async () => {
      currencyService.convertRow.mockImplementation(
        (amount: number, { currency_code: fromCurrency }: RawRateBasis) => {
          if (fromCurrency === "EUR") return amount * 1.1;
          return amount;
        },
      );

      const now = new Date();
      const raw: MockExpenseRow[] = [];
      for (let i = 0; i < 15; i++) {
        const d = new Date(now);
        d.setDate(d.getDate() - i - 10);
        raw.push({
          id: `tx-${i}`,
          transaction_date: d,
          payee_id: null,
          payee_name: `Payee ${i}`,
          currency_code: "EUR",
          category_id: null,
          amount: "50.00",
        });
      }

      scopedManager.query.mockResolvedValue(raw);
      categoriesRepository.find.mockResolvedValue([]);

      const result = await service.getSpendingAnomalies(mockUserId);

      // Mean should be 50 * 1.1 = 55
      expect(result.statistics.mean).toBe(55);
    });

    it("reads each money figure once at the reporting currency's places (issue #2410)", async () => {
      // 100 EUR at 5.0050498 is 500.50498 USD: 500.50, where its four-place
      // reading 500.5050 showed as 500.51.
      currencyService.convertRow.mockImplementation(
        (amount: number, { currency_code: fromCurrency }: RawRateBasis) =>
          fromCurrency === "EUR" ? amount * 5.0050498 : amount,
      );
      const raw = buildRawExpenses(20, 50, [
        { id: "tx-big", amount: 100, payee_name: "Big Purchase" },
      ]).map((row) =>
        row.id === "tx-big" ? { ...row, currency_code: "EUR" } : row,
      );
      scopedManager.query.mockResolvedValue(raw);
      categoriesRepository.find.mockResolvedValue([]);

      const result = await service.getSpendingAnomalies(mockUserId);

      const big = result.anomalies.find((a) => a.transactionId === "tx-big");
      expect(big!.amount).toBe(500.5);
      // (20 x 50 + 500.50498) / 21 = 71.45261...
      expect(result.statistics.mean).toBe(71.45);
    });

    it("calls currency service with correct user id", async () => {
      scopedManager.query.mockResolvedValue([]);

      await service.getSpendingAnomalies(mockUserId);

      expect(currencyService.getDefaultCurrency).toHaveBeenCalledWith(
        mockUserId,
      );
      expect(currencyService.buildConverter).toHaveBeenCalledWith(
        expect.any(Array),
        "USD",
      );
    });

    it("passes correct date range to the query (6 months)", async () => {
      scopedManager.query.mockResolvedValue([]);

      await service.getSpendingAnomalies(mockUserId);

      const queryCall = scopedManager.query.mock.calls[0];
      const [, startDate, endDate] = queryCall[1];
      const start = new Date(startDate);
      const end = new Date(endDate);
      // The range should span approximately 6 months
      const diffMonths =
        (end.getFullYear() - start.getFullYear()) * 12 +
        (end.getMonth() - start.getMonth());
      expect(diffMonths).toBeGreaterThanOrEqual(5);
      expect(diffMonths).toBeLessThanOrEqual(7);
    });

    it("reads the months window it is given, apart from the threshold", async () => {
      scopedManager.query.mockResolvedValue([]);

      // (userId, threshold, months): 12 months of history at threshold 2. The
      // AI and MCP adapters once passed the months as the threshold (A26-M34).
      await service.getSpendingAnomalies(mockUserId, 2, 12);

      const [, startDate, endDate] = scopedManager.query.mock.calls[0][1];
      const start = new Date(startDate);
      const end = new Date(endDate);
      const diffMonths =
        (end.getFullYear() - start.getFullYear()) * 12 +
        (end.getMonth() - start.getMonth());
      expect(diffMonths).toBe(12);
    });

    it("ignores payees with empty or blank names", async () => {
      const now = new Date();
      const recentDate = new Date(now);
      recentDate.setDate(recentDate.getDate() - 5);

      const raw = buildRawExpenses(15, 20);

      raw.push({
        id: "tx-blank-payee",
        transaction_date: recentDate,
        payee_id: null,
        payee_name: "",
        currency_code: "USD",
        category_id: null,
        amount: "500.00",
      });

      raw.push({
        id: "tx-null-payee",
        transaction_date: recentDate,
        payee_id: null,
        payee_name: null,
        currency_code: "USD",
        category_id: null,
        amount: "600.00",
      });

      scopedManager.query.mockResolvedValue(raw);
      categoriesRepository.find.mockResolvedValue([]);

      const result = await service.getSpendingAnomalies(mockUserId);

      const unusualPayees = result.anomalies.filter(
        (a) => a.type === "unusual_payee",
      );
      expect(unusualPayees).toHaveLength(0);
    });

    it("assigns correct severity for new payee amounts", async () => {
      const now = new Date();
      const recentDate = new Date(now);
      recentDate.setDate(recentDate.getDate() - 3);

      const raw = buildRawExpenses(15, 20);

      // > 500 = high
      raw.push({
        id: "tx-np-high",
        transaction_date: recentDate,
        payee_id: null,
        payee_name: "Expensive New",
        currency_code: "USD",
        category_id: null,
        amount: "600.00",
      });

      // > 200 = medium
      raw.push({
        id: "tx-np-medium",
        transaction_date: recentDate,
        payee_id: null,
        payee_name: "Medium New",
        currency_code: "USD",
        category_id: null,
        amount: "300.00",
      });

      // > 100 = low
      raw.push({
        id: "tx-np-low",
        transaction_date: recentDate,
        payee_id: null,
        payee_name: "Small New",
        currency_code: "USD",
        category_id: null,
        amount: "150.00",
      });

      scopedManager.query.mockResolvedValue(raw);
      categoriesRepository.find.mockResolvedValue([]);

      const result = await service.getSpendingAnomalies(mockUserId);

      const highPayee = result.anomalies.find(
        (a) => a.type === "unusual_payee" && a.payeeName === "Expensive New",
      );
      const medPayee = result.anomalies.find(
        (a) => a.type === "unusual_payee" && a.payeeName === "Medium New",
      );
      const lowPayee = result.anomalies.find(
        (a) => a.type === "unusual_payee" && a.payeeName === "Small New",
      );

      expect(highPayee?.severity).toBe("high");
      expect(medPayee?.severity).toBe("medium");
      expect(lowPayee?.severity).toBe("low");
    });

    it("uses 'Unknown payee' in large_transaction description when payee_name is null", async () => {
      const now = new Date();
      const raw: MockExpenseRow[] = [];
      for (let i = 0; i < 20; i++) {
        const d = new Date(now);
        d.setDate(d.getDate() - i - 10);
        raw.push({
          id: `tx-${i}`,
          transaction_date: d,
          payee_id: null,
          payee_name: `Payee ${i}`,
          currency_code: "USD",
          category_id: null,
          amount: "10.00",
        });
      }
      raw.push({
        id: "tx-no-payee",
        transaction_date: now,
        payee_id: null,
        payee_name: null,
        currency_code: "USD",
        category_id: null,
        amount: "50000.00",
      });

      scopedManager.query.mockResolvedValue(raw);
      categoriesRepository.find.mockResolvedValue([]);

      const result = await service.getSpendingAnomalies(mockUserId);

      const anomaly = result.anomalies.find(
        (a) => a.transactionId === "tx-no-payee",
      );
      expect(anomaly).toBeDefined();
      expect(anomaly!.description).toContain("Unknown payee");
      expect(anomaly!.payeeName).toBeUndefined();
    });

    it("assigns correct severity for category spike percentages", async () => {
      const now = new Date();
      const currentMonthDate = new Date(now.getFullYear(), now.getMonth(), 5);
      const prevMonthDate = new Date(now.getFullYear(), now.getMonth() - 1, 15);

      const raw = buildRawExpenses(15, 20);

      // Previous month: $100
      raw.push({
        id: "tx-prev",
        transaction_date: prevMonthDate,
        payee_id: null,
        payee_name: "Food place",
        currency_code: "USD",
        category_id: "cat-food",
        amount: "100.00",
      });

      // Current month: $500 = 400% increase -> high severity (> 300%)
      raw.push({
        id: "tx-curr",
        transaction_date: currentMonthDate,
        payee_id: null,
        payee_name: "Expensive food",
        currency_code: "USD",
        category_id: "cat-food",
        amount: "500.00",
      });

      scopedManager.query.mockResolvedValue(raw);
      categoriesRepository.find.mockResolvedValue([mockCategory]);

      const result = await service.getSpendingAnomalies(mockUserId);

      const spike = result.anomalies.find((a) => a.type === "category_spike");
      expect(spike).toBeDefined();
      expect(spike!.severity).toBe("high");
      expect(spike!.percentChange).toBe(400);
    });
  });

  // ---------------------------------------------------------------------------
  // A missing exchange rate is unknown, never 1:1 (INV-FX-001)
  // ---------------------------------------------------------------------------
  describe("getSpendingAnomalies with a currency that has no rate", () => {
    it("computes statistics over converted rows only and names the gap", async () => {
      jest.useFakeTimers();
      jest.setSystemTime(new Date("2025-06-25T12:00:00Z"));
      currencyService.convertRow.mockImplementation(
        (amount: number, { currency_code: from }: RawRateBasis) =>
          from === "JPY" ? null : amount,
      );
      const raw = buildRawExpenses(12, 50);
      raw.push({
        id: "tx-jpy",
        transaction_date: new Date("2025-06-20T12:00:00Z"),
        payee_id: null,
        payee_name: "Tokyo Shop",
        currency_code: "JPY",
        category_id: null,
        amount: "100000.00",
      });
      scopedManager.query.mockResolvedValue(raw);

      const result = await service.getSpendingAnomalies(mockUserId);
      jest.useRealTimers();

      expect(result.currency).toBe("USD");
      expect(result.missingCurrencies).toEqual(["JPY"]);
      expect(result.excludedCount).toBe(1);
      // The 100,000 JPY row is in no statistic and in no anomaly.
      expect(result.statistics.mean).toBe(50);
      expect(result.statistics.stdDev).toBe(0);
      expect(result.anomalies).toEqual([]);
      expect(JSON.stringify(result)).not.toContain("100000");
    });

    it("reports a complete answer as no gaps", async () => {
      scopedManager.query.mockResolvedValue(buildRawExpenses(12, 50));

      const result = await service.getSpendingAnomalies(mockUserId);

      expect(result.currency).toBe("USD");
      expect(result.missingCurrencies).toEqual([]);
      expect(result.excludedCount).toBe(0);
    });

    it("names the gap even when too few rows converted to analyse", async () => {
      currencyService.convertRow.mockImplementation(
        (amount: number, { currency_code: from }: RawRateBasis) =>
          from === "JPY" ? null : amount,
      );
      const raw = buildRawExpenses(5, 50).map((row) => ({
        ...row,
        currency_code: "JPY",
      }));
      scopedManager.query.mockResolvedValue([
        ...raw,
        ...buildRawExpenses(5, 50),
      ]);

      const result = await service.getSpendingAnomalies(mockUserId);

      expect(result.anomalies).toEqual([]);
      expect(result.missingCurrencies).toEqual(["JPY"]);
      expect(result.excludedCount).toBe(5);
    });
  });
});
