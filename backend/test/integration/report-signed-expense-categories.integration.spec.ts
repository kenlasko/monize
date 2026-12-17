import { formatDateYMD } from "@/common/date-utils";
import { AnomalyReportsService } from "@/built-in-reports/anomaly-reports.service";
import { ComparisonReportsService } from "@/built-in-reports/comparison-reports.service";
import { Account, AccountType } from "@/accounts/entities/account.entity";
import { IncomeReportsService } from "@/built-in-reports/income-reports.service";
import { TaxRecurringReportsService } from "@/built-in-reports/tax-recurring-reports.service";
import { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";
import { ReportCurrencyService } from "@/built-in-reports/report-currency.service";
import { SpendingReportsService } from "@/built-in-reports/spending-reports.service";
import { withUserContext } from "@/common/db/with-context";
import { Transaction } from "@/transactions/entities/transaction.entity";
import { TransactionSplit } from "@/transactions/entities/transaction-split.entity";
import {
  cleanTables,
  createIntegrationModule,
  createTestUserDirect,
} from "../helpers/integration-setup";
import {
  createTestAccount,
  createTestCategory,
} from "../helpers/test-factories";

describe("signed expenses in Spending by Category (integration)", () => {
  const start = "2026-03-01";
  const end = "2026-03-31";
  let module: TestingModule;
  let db: DataSource;
  let anomalies: AnomalyReportsService;
  let comparison: ComparisonReportsService;
  let tax: TaxRecurringReportsService;
  let income: IncomeReportsService;
  let reports: SpendingReportsService;
  let userId: string;
  let accountId: string;
  let groceries: string;
  let salary: string;

  beforeAll(async () => {
    module = await createIntegrationModule([]);
    db = module.get(DataSource);
    const currency = new ReportCurrencyService(db, {
      getRateIndex: async () => new Map(),
    } as never);
    anomalies = new AnomalyReportsService(db, currency);
    comparison = new ComparisonReportsService(db, currency);
    tax = new TaxRecurringReportsService(db, currency);
    income = new IncomeReportsService(db, currency);
    reports = new SpendingReportsService(db, currency);
  });

  afterAll(async () => {
    await module.close();
  });

  beforeEach(async () => {
    await cleanTables(db, [
      "transaction_splits",
      "transactions",
      "accounts",
      "categories",
      "users",
    ]);
    await db.query(
      `INSERT INTO currencies (code, name, symbol, decimal_places)
       VALUES ('USD', 'US Dollar', '$', 2) ON CONFLICT DO NOTHING`,
    );
    userId = (await createTestUserDirect(db)).id;
    accountId = (await createTestAccount(db, userId)).id;
    groceries = (await createTestCategory(db, userId, { name: "Groceries" }))
      .id;
    salary = (
      await createTestCategory(db, userId, { name: "Salary", isIncome: true })
    ).id;
  });

  async function post(amount: number, overrides: Partial<Transaction> = {}) {
    return db.manager.save(
      db.manager.create(Transaction, {
        userId,
        accountId,
        amount,
        categoryId: groceries,
        currencyCode: "USD",
        payeeName: "Co-op",
        transactionDate: "2026-03-10",
        ...overrides,
      }),
    );
  }

  async function includeOnTaxReports(categoryId: string, treatment: string) {
    await db.query(
      `UPDATE categories SET tax_include = true, tax_treatment = $2 WHERE id = $1`,
      [categoryId, treatment],
    );
  }

  function read(rollupToParent = true) {
    return withUserContext(userId, () =>
      reports.getSpendingByCategory(userId, start, end, { rollupToParent }),
    );
  }

  it.each([
    { refund: 30, expected: 70 },
    { refund: 100, expected: 0 },
    { refund: 150, expected: -50 },
  ])(
    "keeps the signed result of a 100 purchase and a $refund refund",
    async ({ refund, expected }) => {
      await post(-100);
      await post(refund);
      await post(500, { categoryId: salary });
      await post(600, { categoryId: null });
      const report = await read();
      expect(report).toMatchObject({
        data: [{ categoryId: groceries, total: expected }],
        totalSpending: expected,
        knownSpending: expected,
        excludedCount: 0,
      });
      expect(
        await withUserContext(userId, () =>
          reports.getSpendingByPayee(userId, start, end),
        ),
      ).toMatchObject({
        data: [{ payeeName: "Co-op", total: expected }],
        totalSpending: expected,
      });
      const trend = await withUserContext(userId, () =>
        reports.getMonthlySpendingTrend(userId, start, end),
      );
      expect(trend.data).toMatchObject([
        {
          month: "2026-03",
          totalSpending: expected,
          categories: [{ categoryId: groceries, total: expected }],
        },
      ]);
      expect(report.data[0].percentage).toEqual(expected > 0 ? 100 : undefined);
    },
  );

  // INV-REPORT-004's behavioural fixture beside its source guard
  // (category-net.guard.spec.ts): an expense and its refund net within
  // Groceries, an income and its reversal net within Salary, and neither
  // nets across the other.
  it("nets an expense with its refund and an income with its reversal, each in its own category", async () => {
    await post(-100);
    await post(30);
    await post(500, { categoryId: salary });
    await post(-50, { categoryId: salary });

    expect(await read()).toMatchObject({
      data: [{ categoryId: groceries, total: 70 }],
      totalSpending: 70,
      knownSpending: 70,
    });
    expect(
      await withUserContext(userId, () =>
        income.getIncomeBySource(userId, start, end),
      ),
    ).toMatchObject({
      data: [{ categoryId: salary, total: 450 }],
      totalIncome: 450,
    });
  });

  it("retains the split refund when its purchase predates the window", async () => {
    await post(-100, { transactionDate: "2026-02-20" });
    const parent = await post(135, { categoryId: null, isSplit: true });
    await db.manager.save(TransactionSplit, [
      { transactionId: parent.id, categoryId: groceries, amount: 35 },
      { transactionId: parent.id, categoryId: salary, amount: 100 },
    ]);
    expect(
      await withUserContext(userId, () =>
        reports.getSpendingByPayee(userId, start, end),
      ),
    ).toMatchObject({
      data: [{ payeeName: "Co-op", total: -35 }],
      totalSpending: -35,
    });
    expect(await read()).toMatchObject({
      data: [{ categoryId: groceries, total: -35 }],
      totalSpending: -35,
    });
  });

  it.each([
    [100, 0],
    [150, -50],
  ])(
    "retains the source after reversing %i of 100 received",
    async (reversed, expected) => {
      await post(100, { categoryId: salary });
      await post(-reversed, { categoryId: salary });
      expect(
        await withUserContext(userId, () =>
          income.getIncomeBySource(userId, start, end),
        ),
      ).toMatchObject({
        totalIncome: expected,
        data: [{ categoryId: salary, total: expected, percentage: null }],
      });
    },
  );

  describe.each([
    { date: "2026-03-03", day: 2, side: "weekday" },
    { date: "2026-03-07", day: 6, side: "weekend" },
  ] as const)(
    "transactions contributing to $side spending",
    ({ date, day, side }) => {
      it.each([
        { shape: "unsplit", count: 2, average: 35 },
        { shape: "split within one category", count: 2, average: 35 },
        { shape: "split across categories", count: 2, average: 35 },
        { shape: "two separate purchases", count: 3, average: 23.33 },
      ])("counts a refund and $shape", async ({ shape, count, average }) => {
        const household = await createTestCategory(db, userId, {
          name: "Household",
        });
        const dated = { transactionDate: date };
        if (shape === "unsplit") {
          await post(-100, dated);
        } else if (shape === "two separate purchases") {
          await post(-60, dated);
          await post(-40, { ...dated, categoryId: household.id });
        } else {
          const parent = await post(-100, {
            ...dated,
            categoryId: null,
            isSplit: true,
          });
          const secondCategory =
            shape === "split across categories" ? household.id : groceries;
          await db.manager.save(TransactionSplit, [
            { transactionId: parent.id, categoryId: groceries, amount: -60 },
            {
              transactionId: parent.id,
              categoryId: secondCategory,
              amount: -40,
            },
          ]);
        }
        await post(30, dated);

        const report = await withUserContext(userId, () =>
          comparison.getWeekendVsWeekday(userId, date, date),
        );
        expect(report.byDay[day]).toEqual({ dayOfWeek: day, total: 70, count });
        expect(report.summary).toMatchObject({
          [`${side}Total`]: 70,
          [`${side}Count`]: count,
          [`${side}Average`]: average,
        });
        if (shape === "split across categories") {
          expect(report.byCategory).toEqual(
            expect.arrayContaining([
              expect.objectContaining({
                categoryId: groceries,
                [`${side}Total`]: 30,
              }),
              expect.objectContaining({
                categoryId: household.id,
                [`${side}Total`]: 40,
              }),
            ]),
          );
        }
      });
    },
  );

  async function createAsset() {
    const appraisal = await createTestCategory(db, userId, {
      name: "Appraisal",
    });
    const asset = await createTestAccount(db, userId, {
      name: "House",
      accountType: AccountType.ASSET,
    });
    await db.manager.update(Account, asset.id, {
      assetCategoryId: appraisal.id,
    });
    return { appraisal, asset };
  }

  it("excludes a write-down from Saturday's purchase count and the anomaly sample", async () => {
    const saturday = new Date();
    saturday.setUTCDate(
      saturday.getUTCDate() - ((saturday.getUTCDay() + 1) % 7),
    );
    const transactionDate = formatDateYMD(saturday);
    const { appraisal, asset } = await createAsset();
    for (let i = 0; i < 10; i++) {
      await post(-3, { transactionDate });
    }
    await post(-75, {
      accountId: asset.id,
      categoryId: appraisal.id,
      transactionDate,
    });
    const pattern = await withUserContext(userId, () =>
      comparison.getWeekendVsWeekday(userId, transactionDate, transactionDate),
    );
    expect(pattern.summary).toMatchObject({
      weekendTotal: 30,
      weekendCount: 10,
    });
    const report = await withUserContext(userId, () =>
      anomalies.getSpendingAnomalies(userId),
    );
    expect(report.statistics).toEqual({ mean: 3, stdDev: 0 });
    expect(
      report.anomalies.filter((row) => row.type === "large_transaction"),
    ).toEqual([]);
  });

  it.each([
    { refund: 600, net: 300, spike: false },
    { refund: 100, net: 800, spike: true },
  ])(
    "nets a $refund refund into the category's month in the spending-spike alert (net $net)",
    async ({ refund, net, spike }) => {
      const now = new Date();
      const thisMonth = formatDateYMD(
        new Date(now.getFullYear(), now.getMonth(), 1),
      );
      const lastMonth = formatDateYMD(
        new Date(now.getFullYear(), now.getMonth() - 1, 15),
      );
      for (let i = 0; i < 10; i++) {
        await post(-20, { categoryId: null, transactionDate: lastMonth });
      }
      await post(-200, { transactionDate: lastMonth });
      await post(-900, { transactionDate: thisMonth });
      await post(refund, { transactionDate: thisMonth });
      // Income is no part of an expense category's month.
      await post(500, { categoryId: salary, transactionDate: thisMonth });

      const report = await withUserContext(userId, () =>
        anomalies.getSpendingAnomalies(userId),
      );
      const spikes = report.anomalies.filter(
        (row) => row.type === "category_spike",
      );
      expect(spikes).toEqual(
        spike
          ? [
              expect.objectContaining({
                categoryId: groceries,
                currentPeriodAmount: net,
                previousPeriodAmount: 200,
                percentChange: 300,
              }),
            ]
          : [],
      );
    },
  );

  it("never nets an uncategorized inflow into Uncategorized's spending spike (#2710 L-22)", async () => {
    const now = new Date();
    const thisMonth = formatDateYMD(
      new Date(now.getFullYear(), now.getMonth(), 1),
    );
    const lastMonth = formatDateYMD(
      new Date(now.getFullYear(), now.getMonth() - 1, 15),
    );
    // Ten outflows: the anomaly report needs a sample to run at all.
    for (let i = 0; i < 10; i++) {
      await post(-20, { categoryId: null, transactionDate: lastMonth });
    }
    await post(-500, { categoryId: null, transactionDate: thisMonth });
    // Netted, this inflow would leave 300 (+50%, no spike).
    await post(200, { categoryId: null, transactionDate: thisMonth });

    const report = await withUserContext(userId, () =>
      anomalies.getSpendingAnomalies(userId),
    );
    expect(
      report.anomalies.filter((row) => row.type === "category_spike"),
    ).toEqual([
      expect.objectContaining({
        categoryName: "Uncategorized",
        currentPeriodAmount: 500,
        previousPeriodAmount: 200,
        percentChange: 150,
      }),
    ]);
  });

  it.each([
    { delta: 75, split: false },
    { delta: -50, split: false },
    { delta: -75, split: true },
  ])(
    "keeps annual income, expenses and savings after a $delta appraisal (split: $split)",
    async ({ delta, split }) => {
      const year = new Date().getFullYear();
      const transactionDate = `${year}-03-10`;
      const medical = await createTestCategory(db, userId, { name: "Medical" });
      const { appraisal, asset } = await createAsset();
      await post(120, { categoryId: salary, transactionDate });
      if (split) {
        const parent = await post(delta - 30, {
          accountId: asset.id,
          categoryId: null,
          isSplit: true,
          transactionDate,
        });
        await db.manager.save(TransactionSplit, [
          { transactionId: parent.id, categoryId: medical.id, amount: -30 },
          { transactionId: parent.id, categoryId: appraisal.id, amount: delta },
        ]);
      } else {
        await post(-30, { categoryId: medical.id, transactionDate });
        await post(delta, {
          accountId: asset.id,
          categoryId: appraisal.id,
          transactionDate,
        });
      }

      const annual = await withUserContext(userId, () =>
        comparison.getYearOverYear(userId, { startYear: year, endYear: year }),
      );
      const expected = { income: 120, expenses: 30, savings: 90 };
      expect(annual.data[0].totals).toMatchObject(expected);
      expect(annual.data[0].months[2]).toMatchObject({ month: 3, ...expected });
      // The appraisal's category is on the tax report too, and still counts
      // nowhere.
      await includeOnTaxReports(salary, "TAXABLE_INCOME");
      await includeOnTaxReports(medical.id, "DEDUCTIBLE");
      await includeOnTaxReports(appraisal.id, "DEDUCTIBLE");
      const taxSummary = await withUserContext(userId, () =>
        tax.getTaxSummary(userId, year),
      );
      expect(taxSummary.totals).toMatchObject({
        taxableIncome: { headline: 120, known: 120 },
        deductible: { headline: 30, known: 30 },
      });
      // The annual reports agree with Income vs Expenses for the same month.
      const monthly = await withUserContext(userId, () =>
        income.getIncomeVsExpenses(userId, `${year}-03-01`, `${year}-03-31`),
      );
      expect(monthly.data).toEqual([
        expect.objectContaining({ income: 120, expenses: 30 }),
      ]);
    },
  );

  it("counts an uncategorized inflow as income, never as a refund of Uncategorized (#2710 L-22)", async () => {
    // 700 went out and 200 came in, neither with a category.
    await post(-500, { categoryId: null });
    await post(-200, { categoryId: null });
    await post(200, { categoryId: null });
    const spending = await read(false);
    expect(spending).toMatchObject({
      data: [{ categoryId: null, total: 700 }],
      totalSpending: 700,
    });
    // Income vs Expenses reads the same rows as 700 out and 200 in, so the
    // Monthly Comparison's two expense figures agree.
    const monthly = await withUserContext(userId, () =>
      income.getIncomeVsExpenses(userId, start, end),
    );
    expect(monthly.data).toEqual([
      expect.objectContaining({ income: 200, expenses: 700 }),
    ]);
  });

  it.each(["recurring", "bill"])(
    "counts only the payment in %s history when an appraisal has the same payee",
    async (report) => {
      const today = new Date().toISOString().slice(0, 10);
      const appraisal = await createTestCategory(db, userId, {
        name: "Appraisal",
      });
      const asset = await createTestAccount(db, userId, {
        name: "House",
        accountType: AccountType.ASSET,
      });
      await db.manager.update(Account, asset.id, {
        assetCategoryId: appraisal.id,
      });
      await post(-30, {
        accountId: asset.id,
        categoryId: appraisal.id,
        transactionDate: "2000-01-01",
      });
      await post(-30, {
        accountId: asset.id,
        categoryId: appraisal.id,
        transactionDate: today,
      });
      const parent = await post(-105, {
        categoryId: null,
        isSplit: true,
        transactionDate: today,
      });
      await db.manager.save(TransactionSplit, [
        { transactionId: parent.id, categoryId: groceries, amount: -30 },
        { transactionId: parent.id, categoryId: appraisal.id, amount: -75 },
      ]);
      if (report === "recurring") {
        const result = await withUserContext(userId, () =>
          tax.getRecurringExpenses(userId, 1, "all"),
        );
        expect(result.summary).toMatchObject({
          monthCount: 1,
          monthlyEstimate: 30,
          totalRecurring: 30,
        });
        expect(result.data).toEqual([
          expect.objectContaining({
            payeeName: "Co-op",
            occurrences: 1,
            averageAmount: 30,
          }),
        ]);
      } else {
        await db.query(
          `INSERT INTO scheduled_transactions (user_id, account_id, name, payee_name, amount, currency_code, frequency, next_due_date, start_date)
           VALUES ($1, $2, 'Food delivery', 'Co-op', -30, 'USD', 'MONTHLY', $3, $3)`,
          [userId, accountId, today],
        );
        const result = await withUserContext(userId, () =>
          tax.getBillPaymentHistory(userId, undefined, today),
        );
        expect(result.summary).toMatchObject({
          totalPayments: 1,
          totalPaid: 30,
        });
        expect(result.billPayments).toEqual([
          expect.objectContaining({
            lastPaymentDate: today,
            averagePayment: 30,
          }),
        ]);
      }
    },
  );

  it.each([100, 150])(
    "keeps a %i refund or reversal in the assigned tax category",
    async (reversal) => {
      const medical = await createTestCategory(db, userId, { name: "Medical" });
      await post(100, { categoryId: salary });
      await post(-reversal, { categoryId: salary });
      const byPayee = () =>
        withUserContext(userId, () =>
          reports.getSpendingByPayee(userId, start, end),
        );
      expect(await read()).toMatchObject({ data: [], totalSpending: 0 });
      expect(await byPayee()).toMatchObject({ data: [], totalSpending: 0 });

      await post(-100, { categoryId: medical.id });
      await post(reversal, { categoryId: medical.id });
      await post(12, { categoryId: null });
      await post(-8, { categoryId: null });
      const net = 100 - reversal;
      await includeOnTaxReports(salary, "TAXABLE_INCOME");
      await includeOnTaxReports(medical.id, "DEDUCTIBLE");
      const report = await withUserContext(userId, () =>
        tax.getTaxSummary(userId, 2026),
      );
      // Uncategorized rows are on no tax report.
      expect(report.totals).toMatchObject({
        taxableIncome: { headline: net, known: net },
        deductible: { headline: net, known: net },
      });
    },
  );

  it("classifies a split by its leaf before rolling up a legacy mixed-type tree", async () => {
    const medical = await createTestCategory(db, userId, {
      name: "Medical",
      parentId: salary,
    });
    // A legacy mixed-type tree: an INSERT takes its parent's type, so the child
    // is given its own type afterwards. An update that leaves the parent alone
    // keeps it, as the backfill keeps such children that exist today.
    await db.query(
      `UPDATE categories SET category_type = 'expense' WHERE id = $1`,
      [medical.id],
    );
    const parent = await post(-50, { isSplit: true, categoryId: null });
    await db.manager.save(TransactionSplit, [
      { transactionId: parent.id, categoryId: medical.id, amount: -100 },
      { transactionId: parent.id, categoryId: salary, amount: 50 },
    ]);
    await post(150, { categoryId: medical.id });
    expect(await read()).toMatchObject({
      data: [{ categoryId: salary, total: -50 }],
      totalSpending: -50,
    });
    expect(
      await withUserContext(userId, () =>
        reports.getSpendingByPayee(userId, start, end),
      ),
    ).toMatchObject({
      data: [{ payeeName: "Co-op", total: -50 }],
      totalSpending: -50,
    });
    await includeOnTaxReports(salary, "TAXABLE_INCOME");
    await includeOnTaxReports(medical.id, "DEDUCTIBLE");
    const report = await withUserContext(userId, () =>
      tax.getTaxSummary(userId, 2026),
    );
    expect(report.totals).toMatchObject({
      taxableIncome: { headline: 50, known: 50 },
      deductible: { headline: -50, known: -50 },
    });
  });

  it("keeps uncategorized movements off the tax summary and counts only their outflows as spending", async () => {
    await post(-100, { categoryId: null });
    await post(150, { categoryId: null });
    // The 150 that came in is income, not a refund (#2710 L-22).
    expect(await read()).toMatchObject({
      data: [{ categoryId: null, total: 100 }],
      totalSpending: 100,
    });
    expect(
      await withUserContext(userId, () =>
        reports.getSpendingByPayee(userId, start, end),
      ),
    ).toMatchObject({
      data: [{ payeeName: "Co-op", total: 100 }],
      totalSpending: 100,
    });
    expect(
      await withUserContext(userId, () => tax.getTaxSummary(userId, 2026)),
    ).toMatchObject({ sections: [], untrackedCategoryCount: 0 });
  });

  it("reconciles expense subcategories and their parent across a net credit", async () => {
    const child = (
      await createTestCategory(db, userId, {
        name: "Produce",
        parentId: groceries,
      })
    ).id;
    await post(-20);
    await post(85, { categoryId: child });
    const detail = await read(false);
    expect(detail).toMatchObject({
      data: [
        { categoryId: groceries, total: 20 },
        { categoryId: child, total: -85 },
      ],
      totalSpending: -65,
    });
    expect(detail.data.every((row) => row.percentage === undefined)).toBe(true);
    expect(await read()).toMatchObject({
      data: [{ categoryId: groceries, total: -65 }],
      totalSpending: -65,
    });
  });
});
