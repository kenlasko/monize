import { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";
import {
  Account,
  AccountSubType,
  AccountType,
} from "@/accounts/entities/account.entity";
import { settlePendingHistoryWrites } from "@/action-history/action-history.service";
import { CategoriesModule } from "@/categories/categories.module";
import { withUserContext } from "@/common/db/with-context";
import { RetirementPlansModule } from "@/retirement-plans/retirement-plans.module";
import { RetirementPlansService } from "@/retirement-plans/retirement-plans.service";
import { TransactionsModule } from "@/transactions/transactions.module";
import { TransactionsService } from "@/transactions/transactions.service";
import {
  cleanTables,
  createIntegrationModule,
  createTestUserDirect,
} from "../helpers/integration-setup";
import {
  createTestAccount,
  createTestCategory,
} from "../helpers/test-factories";

/**
 * A plan's summary through the real transfer service and the real query
 * (docs/specs/retirement-accounts.md section 10): Ken's RRSP, CAD, the RRSP
 * pair, one TOTAL limit and one kind on category "RRSP contribution", with
 * 2025's deadline stored as 2026-03-02. Plus a USD account in the CAD plan,
 * converted at the stored rate of the row's date and, without any rate,
 * withheld by name (INV-FX-001).
 */
describe("retirement plan summary (integration)", () => {
  jest.setTimeout(90000);

  let module: TestingModule;
  let db: DataSource;
  let transactions: TransactionsService;
  let plans: RetirementPlansService;

  let userId: string;
  let chequing: string;
  let rrspCash: string;
  let rrspBrokerage: string;
  let usdRrsp: string;
  let rrsp: string;
  let planId: string;
  let limitId: string;

  const asUser = <T>(fn: () => Promise<T>) => withUserContext(userId, fn);

  beforeAll(async () => {
    module = await createIntegrationModule([
      RetirementPlansModule,
      TransactionsModule,
      CategoriesModule,
    ]);
    db = module.get(DataSource);
    transactions = module.get(TransactionsService);
    plans = module.get(RetirementPlansService);
  });

  afterAll(async () => {
    await settlePendingHistoryWrites();
    await module.close();
  });

  beforeEach(async () => {
    await cleanTables(db, [
      "action_history",
      "retirement_plan_limit_years",
      "retirement_plan_years",
      "retirement_plan_kinds",
      "retirement_plan_limits",
      "retirement_plan_accounts",
      "retirement_plans",
      "exchange_rates",
      "investment_transactions",
      "transaction_splits",
      "transactions",
      "accounts",
      "payees",
      "categories",
      "user_preferences",
      "monthly_account_balances",
      "users",
    ]);
    await db.query(
      `INSERT INTO currencies (code, name, symbol, decimal_places)
       VALUES ('CAD', 'Canadian Dollar', '$', 2),
              ('USD', 'US Dollar', '$', 2) ON CONFLICT DO NOTHING`,
    );
    userId = (await createTestUserDirect(db)).id;
    await db.query(
      `INSERT INTO user_preferences (user_id, default_currency) VALUES ($1, 'CAD')`,
      [userId],
    );
    const account = async (name: string, currencyCode = "CAD") =>
      (await createTestAccount(db, userId, { name, currencyCode })).id;
    chequing = await account("Chequing");
    rrspCash = await account("RRSP - Cash");
    rrspBrokerage = await account("RRSP - Brokerage");
    usdRrsp = await account("USD RRSP", "USD");
    await db.manager.update(Account, rrspCash, {
      accountType: AccountType.INVESTMENT,
      accountSubType: AccountSubType.INVESTMENT_CASH,
      linkedAccountId: rrspBrokerage,
    });
    await db.manager.update(Account, rrspBrokerage, {
      accountType: AccountType.INVESTMENT,
      accountSubType: AccountSubType.INVESTMENT_BROKERAGE,
      linkedAccountId: rrspCash,
    });
    rrsp = (
      await createTestCategory(db, userId, {
        name: "RRSP contribution",
        isIncome: true,
      })
    ).id;

    const plan = await asUser(() =>
      plans.create(userId, {
        name: "Ken's RRSP",
        holderName: "Ken",
        currencyCode: "CAD",
        deadlineMonth: 3,
        deadlineDay: 1,
        deadlineYearOffset: 1,
        accounts: [{ accountId: rrspCash, validFrom: "2020-01-01" }],
        kinds: [
          {
            name: "Personal",
            limitIndex: 0,
            categoryId: rrsp,
            matchTransfersIn: false,
          },
        ],
      } as never),
    );
    planId = plan.id;
    limitId = plan.limits[0].id;
    await asUser(() =>
      plans.putYear(userId, planId, 2025, {
        deadline: "2026-03-02",
        limits: [],
      } as never),
    );
    await setFigure(18400);
  });

  const setFigure = (amount: number | null) =>
    asUser(() =>
      plans.putYear(userId, planId, 2026, {
        deadline: null,
        limits: [{ limitId, amount }],
      } as never),
    );

  const transferIn = (
    transactionDate: string,
    amount: number,
    categoryId?: string,
  ) =>
    asUser(() =>
      transactions.createTransfer(userId, {
        fromAccountId: chequing,
        toAccountId: rrspCash,
        transactionDate,
        amount,
        ...(categoryId ? { categoryId } : {}),
      } as never),
    );

  /** The section 10 rows. */
  async function postSection10() {
    await transferIn("2026-02-20", 5000, rrsp);
    await transferIn("2026-03-02", 1000, rrsp);
    await transferIn("2026-03-03", 500, rrsp);
    for (let month = 4; month <= 12; month += 1) {
      await transferIn(`2026-${String(month).padStart(2, "0")}-15`, 600, rrsp);
    }
    await transferIn("2026-09-10", 2000);
    await transferIn("2027-02-15", 4000, rrsp);
    await transferIn("2027-03-02", 700, rrsp);
  }

  const summary = async (taxYear?: number, today?: string) =>
    (await asUser(() => plans.getSummaries(userId, taxYear, today)))[0];

  it("reads the section 10 example: 2026 counted 9,900, room 18,400, remaining 8,500, 2,000 not counted", async () => {
    await postSection10();

    const s = await summary(2026);

    expect(s.window).toEqual({
      startDate: "2026-03-03",
      endDate: "2027-03-01",
      deadline: "2027-03-01",
      deadlineIsDefault: true,
      aligned: false,
    });
    expect(s.kinds[0]).toMatchObject({
      total: 9900,
      knownTotal: 9900,
      transactionCount: 11,
      missingCurrencies: [],
      tracked: true,
    });
    expect(s.limits[0]).toMatchObject({
      amount: 18400,
      room: 18400,
      used: 9900,
      knownUsed: 9900,
      remaining: 8500,
      missingYears: [],
    });
    expect(s.unmatchedTransfersIn).toEqual({
      count: 1,
      total: 2000,
      knownTotal: 2000,
      missingCurrencies: [],
    });
  });

  it("reads 2025 as counted 6,000 with no figure entered", async () => {
    await postSection10();

    const s = await summary(2025);

    expect(s.window.startDate).toBe("2025-03-02");
    expect(s.window.endDate).toBe("2026-03-02");
    expect(s.kinds[0].total).toBe(6000);
    expect(s.limits[0]).toMatchObject({
      amount: null,
      room: null,
      used: 6000,
      remaining: null,
    });
    expect(s.unmatchedTransfersIn.count).toBe(0);
  });

  it("defaults to the plan year today falls in", async () => {
    await postSection10();

    // 2027-02-20 is still plan year 2026 (deadline 1 March 2027).
    expect((await summary(undefined, "2027-02-20")).taxYear).toBe(2026);
    expect((await summary(undefined, "2027-03-02")).taxYear).toBe(2027);
  });

  it("with the 2026 figure removed, leaves amount, room and remaining null and used 9,900", async () => {
    await postSection10();
    await setFigure(null);

    const s = await summary(2026);

    expect(s.limits[0]).toMatchObject({
      amount: null,
      room: null,
      used: 9900,
      remaining: null,
    });
  });

  it("answers each year with contributions as one year's summary does, newest first", async () => {
    await postSection10();

    const [answer] = await asUser(() => plans.getYears(userId, "2027-02-20"));

    expect(answer.planId).toBe(planId);
    expect(answer.currentYear).toBe(2026);
    expect(answer.years.map((s) => [s.taxYear, s.kinds[0].total])).toEqual([
      [2027, 700],
      [2026, 9900],
      [2025, 6000],
    ]);
    for (const year of answer.years) {
      expect(year).toEqual(await summary(year.taxYear));
    }
  });

  describe("an account in another currency", () => {
    beforeEach(async () => {
      await asUser(() =>
        plans.update(userId, planId, {
          accounts: [
            { accountId: rrspCash, validFrom: "2020-01-01" },
            { accountId: usdRrsp, validFrom: "2020-01-01" },
          ],
        } as never),
      );
      await asUser(() =>
        transactions.create(userId, {
          accountId: usdRrsp,
          currencyCode: "USD",
          transactionDate: "2026-06-15",
          amount: 100,
          categoryId: rrsp,
        } as never),
      );
      await transferIn("2026-06-20", 500, rrsp);
    });

    it("converts it at the stored rate of the row's date", async () => {
      // CAD sorts before USD, so the canonical row is CAD->USD 0.8: 1 USD is 1.25 CAD.
      await db.query(
        `INSERT INTO exchange_rates (from_currency, to_currency, rate_date, rate, source)
         VALUES ('CAD', 'USD', '2026-06-01'::DATE, 0.8, 'test')`,
      );

      const s = await summary(2026);

      expect(s.kinds[0]).toMatchObject({
        total: 625,
        knownTotal: 625,
        transactionCount: 2,
        missingCurrencies: [],
      });
      expect(s.limits[0]).toMatchObject({ used: 625, remaining: 17775 });
    });

    it("withholds the total with no rate, keeping the CAD part and naming USD", async () => {
      const s = await summary(2026);

      expect(s.kinds[0]).toMatchObject({
        total: null,
        knownTotal: 500,
        transactionCount: 2,
        missingCurrencies: ["USD"],
      });
      expect(s.limits[0]).toMatchObject({
        used: null,
        knownUsed: 500,
        remaining: null,
      });
    });
  });
});
