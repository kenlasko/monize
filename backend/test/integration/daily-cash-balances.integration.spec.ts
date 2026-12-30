import { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";
import { AccountsModule } from "@/accounts/accounts.module";
import {
  AccountSubType,
  AccountType,
} from "@/accounts/entities/account.entity";
import { withUserContext } from "@/common/db/with-context";
import { NetWorthService } from "@/net-worth/net-worth.service";
import {
  cleanTables,
  createIntegrationModule,
  createTestUserDirect,
} from "../helpers/integration-setup";
import { createTestAccount } from "../helpers/test-factories";

/**
 * The daily value series asks the database only for the days a cash balance
 * changed and carries it over the days between (issue #3419). The running sum,
 * the opening day and what the window leaves out are PostgreSQL's work, so they
 * are evaluated here: every calendar day of the window has the balance the
 * ledger had at its close.
 */
describe("Daily cash balances of an investment valuation (integration)", () => {
  jest.setTimeout(60000);

  let module: TestingModule;
  let dataSource: DataSource;
  let netWorth: NetWorthService;
  let userId: string;
  let movingId: string;

  const window = ["2025-02-27", "2025-03-04"] as const;

  beforeAll(async () => {
    module = await createIntegrationModule([AccountsModule]);
    dataSource = module.get(DataSource);
    netWorth = module.get(NetWorthService, { strict: false });
  });

  afterAll(async () => {
    await module.close();
  });

  const post = (date: string, amount: number, status = "UNRECONCILED") =>
    dataSource.query(
      `INSERT INTO transactions
         (user_id, account_id, transaction_date, amount, currency_code, status)
       VALUES ($1, $2, $3, $4, 'USD', $5)`,
      [userId, movingId, date, amount, status],
    );

  const cashAccount = (name: string, openingBalance: number) =>
    createTestAccount(dataSource, userId, {
      name,
      accountType: AccountType.INVESTMENT,
      accountSubType: AccountSubType.INVESTMENT_CASH,
      currencyCode: "USD",
      openingBalance,
      currentBalance: openingBalance,
    } as never);

  beforeEach(async () => {
    await cleanTables(dataSource, [
      "transactions",
      "accounts",
      "user_preferences",
      "users",
    ]);
    await dataSource.query(
      `INSERT INTO currencies (code, name, symbol, decimal_places)
       VALUES ('USD', 'US Dollar', '$', 2) ON CONFLICT DO NOTHING`,
    );
    userId = (await createTestUserDirect(dataSource)).id;
    await dataSource.query(
      `INSERT INTO user_preferences (user_id, default_currency) VALUES ($1, 'USD')`,
      [userId],
    );
    movingId = (await cashAccount("Moving", 100)).id;

    await post("2025-01-10", 50); // before the window: in its opening balance
    await post("2025-02-27", 10); // on the window's first day
    await post("2025-03-02", -30.25); // two rows on one day
    await post("2025-03-02", 5);
    await post("2025-03-03", 1000, "VOID"); // moved nothing
    await post("2025-03-05", 7); // after the window
  });

  const daily = () =>
    withUserContext(userId, () =>
      netWorth.getDailyInvestments(userId, ...window),
    );

  it("gives every day of the window its closing balance", async () => {
    const series = await daily();

    expect(series.map((point) => [point.date, point.value])).toEqual([
      ["2025-02-27", 160],
      ["2025-02-28", 160],
      ["2025-03-01", 160],
      ["2025-03-02", 134.75],
      ["2025-03-03", 134.75],
      ["2025-03-04", 134.75],
    ]);
    expect(series.every((point) => point.cashComplete)).toBe(true);
  });

  it("adds an account whose ledger never moved on every day", async () => {
    await cashAccount("Still", 1000);

    const series = await daily();

    expect(series.map((point) => point.value)).toEqual([
      1160, 1160, 1160, 1134.75, 1134.75, 1134.75,
    ]);
    expect(series.every((point) => point.cashComplete)).toBe(true);
  });

  // `monthEnd` samples the window's first day, the month end inside it and its
  // last day, off the same daily balances.
  it.each([
    ["daily", [160, 160, 160, 134.75, 134.75, 134.75]],
    ["monthEnd", [160, 160, 134.75]],
  ] as const)(
    "stacks the same cash in the %s by-security breakdown",
    async (granularity, cash) => {
      const breakdown = await withUserContext(userId, () =>
        netWorth.getInvestmentBreakdown(userId, {
          granularity,
          startDate: window[0],
          endDate: window[1],
        }),
      );

      expect(breakdown.points.map((point) => point.values.cash)).toEqual(cash);
    },
  );
});
