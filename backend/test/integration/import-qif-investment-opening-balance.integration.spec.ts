import { DataSource } from "typeorm";
import { withUserContext } from "@/common/db/with-context";
import { ImportModule } from "@/import/import.module";
import { ImportService } from "@/import/import.service";
import { PortfolioService } from "@/securities/portfolio.service";
import {
  cleanTables,
  createEnforcedIntegrationModule,
  createTestUserDirect,
  EnforcedIntegrationHarness,
} from "../helpers/integration-setup";

/**
 * An investment account's "Opening Balance" record is cash (issue #3387). It
 * used to be set on the brokerage half of the pair, whose balance no portfolio
 * figure reads, so the portfolio was short by the whole opening balance. It
 * belongs on the linked cash account, where every cash leg is posted.
 */
describe("QIF investment opening balance (integration, INV-BALANCE-001)", () => {
  jest.setTimeout(180000);

  let harness: EnforcedIntegrationHarness;
  let db: DataSource;
  let importer: ImportService;
  let portfolio: PortfolioService;
  let userId: string;

  beforeAll(async () => {
    harness = await createEnforcedIntegrationModule([ImportModule]);
    db = harness.owner;
    importer = harness.module.get(ImportService);
    portfolio = harness.module.get(PortfolioService, { strict: false });
  });

  afterAll(async () => {
    await harness.close();
  });

  beforeEach(async () => {
    await cleanTables(db, [
      "action_history",
      "holdings",
      "investment_transactions",
      "transaction_splits",
      "transactions",
      "monthly_account_balances",
      "security_prices",
      "securities",
      "accounts",
      "payees",
      "user_preferences",
      "users",
    ]);
    await db.query(
      `INSERT INTO currencies (code, name, symbol, decimal_places)
       VALUES ('USD', 'US Dollar', '$', 2) ON CONFLICT DO NOTHING`,
    );
    userId = (await createTestUserDirect(db)).id;
    await db.query(
      `INSERT INTO user_preferences (user_id, default_currency)
       VALUES ($1, 'USD')
       ON CONFLICT (user_id) DO UPDATE SET default_currency = 'USD'`,
      [userId],
    );
  });

  const OPENING_CASH =
    "D1/2'24\nNCash\nPOpening Balance\nT5,000.00\nL[Broker]\n^\n";
  // 100 shares at 10.00, so what is left of the opening cash is 4,000.00.
  const BUY = "D1/3'24\nNBuy\nYAcme\nI10\nQ100\nT1,000.00\n^\n";

  const importFullFile = (records: string) =>
    withUserContext(userId, () =>
      importer.importQifMultiAccountFile(userId, {
        content: `!Account\nNBroker\nTInvst\n^\n!Type:Invst\n${records}`,
        currencyCode: "USD",
        dateFormat: "MM/DD/YYYY",
      } as never),
    );

  const importSingleFile = async (records: string) => {
    const insert = async (subType: string, name: string): Promise<string> =>
      (
        await db.query(
          `INSERT INTO accounts (user_id, account_type, account_sub_type,
                                 name, currency_code)
           VALUES ($1, 'INVESTMENT', $2, $3, 'USD') RETURNING id`,
          [userId, subType, name],
        )
      )[0].id;
    const cash = await insert("INVESTMENT_CASH", "Broker - Cash");
    const brokerage = await insert("INVESTMENT_BROKERAGE", "Broker");
    await db.query(
      `UPDATE accounts
          SET linked_account_id = CASE id WHEN $1::uuid THEN $2::uuid ELSE $1::uuid END
        WHERE id IN ($1::uuid, $2::uuid)`,
      [cash, brokerage],
    );
    return withUserContext(userId, () =>
      importer.importQifFile(userId, {
        content: `!Type:Invst\n${records}`,
        accountId: brokerage,
        categoryMappings: [],
        accountMappings: [],
        dateFormat: "MM/DD/YYYY",
      } as never),
    );
  };

  const PATHS: [string, (records: string) => Promise<{ errors: number }>][] = [
    ["full-file", importFullFile],
    ["single-account", importSingleFile],
  ];

  /** Opening and current balance of each half, by sub-type. */
  const balances = async () => {
    const rows: { half: string; opening: number; current: number }[] =
      await db.query(
        `SELECT account_sub_type AS half, opening_balance::float8 AS opening,
                current_balance::float8 AS current
           FROM accounts`,
      );
    return Object.fromEntries(
      rows.map(({ half, opening, current }) => [half, [opening, current]]),
    );
  };
  const summary = () =>
    withUserContext(userId, () => portfolio.getPortfolioSummary(userId));

  it.each(PATHS)(
    "counts it in the cash and the portfolio total of a %s import",
    async (_path, importRecords) => {
      const result = await importRecords(OPENING_CASH + BUY);

      expect(result.errors).toBe(0);
      expect(await balances()).toEqual({
        INVESTMENT_CASH: [5000, 4000],
        INVESTMENT_BROKERAGE: [0, 0],
      });
      const { totalCashValue, totalHoldingsValue, totalPortfolioValue } =
        await summary();
      expect({
        totalCashValue,
        totalHoldingsValue,
        totalPortfolioValue,
      }).toEqual({
        totalCashValue: 4000,
        totalHoldingsValue: 1000,
        totalPortfolioValue: 5000,
      });
    },
  );

  it.each(PATHS)(
    "keeps opening shares as shares, not cash, in a %s import",
    async (_path, importRecords) => {
      const result = await importRecords(
        "D1/2'24\nNShrsIn\nPOpening Balance\nYAcme\nI10\nQ50\nT500.00\n^\n",
      );

      expect(result.errors).toBe(0);
      expect(await balances()).toEqual({
        INVESTMENT_CASH: [0, 0],
        INVESTMENT_BROKERAGE: [0, 0],
      });
      const { holdings } = await summary();
      expect(holdings.map((h) => h.quantity)).toEqual([50]);
    },
  );
});
