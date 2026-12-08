import { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";
import { withUserContext } from "@/common/db/with-context";
import { ImportModule } from "@/import/import.module";
import { ImportService } from "@/import/import.service";
import { SecuritiesModule } from "@/securities/securities.module";
import {
  cleanTables,
  createIntegrationModule,
  createTestUserDirect,
} from "../helpers/integration-setup";

/**
 * A QIF file's charges through the real importer, against PostgreSQL with the
 * commit check `investment_commission_is_charge_sum` the harness installs
 * (docs/specs/investment-charges.md 7.4, INV-CHARGE-002 and INV-CHARGE-003):
 * a dividend's `O` is its one FEE line and its deposit the net, whether the
 * file states the net (`T`) or the importer derives it from the price; a
 * commission on an action that takes no lines is kept and owns none; and a
 * distribution whose charges are above what it paid is refused before it
 * writes anything.
 */
describe("QIF investment charges (integration)", () => {
  jest.setTimeout(120000);

  let module: TestingModule;
  let db: DataSource;
  let importer: ImportService;
  let userId: string;
  let brokerageId: string;
  let cashId: string;
  let securityId: string;

  beforeAll(async () => {
    module = await createIntegrationModule([SecuritiesModule, ImportModule]);
    db = module.get(DataSource);
    importer = module.get(ImportService);
  });

  afterAll(async () => {
    await module.close();
  });

  beforeEach(async () => {
    await cleanTables(db, [
      "action_history",
      "holdings",
      "investment_transaction_charges",
      "investment_transactions",
      "transaction_splits",
      "transactions",
      "monthly_account_balances",
      "securities",
      "accounts",
      "payees",
      "users",
    ]);
    await db.query(
      `INSERT INTO currencies (code, name, symbol, decimal_places)
       VALUES ('USD', 'US Dollar', '$', 2) ON CONFLICT DO NOTHING`,
    );
    userId = (await createTestUserDirect(db)).id;
    cashId = (
      await db.query(
        `INSERT INTO accounts (user_id, account_type, account_sub_type, name,
                               currency_code, current_balance, opening_balance)
         VALUES ($1, 'INVESTMENT', 'INVESTMENT_CASH', 'Brokerage Cash', 'USD', 1000, 1000)
         RETURNING id`,
        [userId],
      )
    )[0].id;
    brokerageId = (
      await db.query(
        `INSERT INTO accounts (user_id, account_type, account_sub_type, name,
                               currency_code, current_balance, opening_balance,
                               linked_account_id)
         VALUES ($1, 'INVESTMENT', 'INVESTMENT_BROKERAGE', 'Brokerage', 'USD', 0, 0, $2)
         RETURNING id`,
        [userId, cashId],
      )
    )[0].id;
    securityId = (
      await db.query(
        `INSERT INTO securities (user_id, symbol, name, security_type, currency_code)
         VALUES ($1, 'GEV', 'GE Vernova', 'STOCK', 'USD') RETURNING id`,
        [userId],
      )
    )[0].id;
  });

  const importQif = (body: string) =>
    withUserContext(userId, () =>
      importer.importQifFile(userId, {
        content: `!Type:Invst\n${body}`,
        accountId: brokerageId,
        categoryMappings: [],
        accountMappings: [],
        securityMappings: [{ originalName: "GEV", securityId }],
        dateFormat: "MM/DD/YYYY",
      } as never),
    );

  const stored = async () => {
    const rows = await db.query(
      `SELECT it.id, it.action::text AS action, it.total_amount::text AS total,
              it.commission::text AS commission, t.amount::text AS cash
         FROM investment_transactions it
         LEFT JOIN transactions t ON t.id = it.transaction_id
        WHERE it.user_id = $1 ORDER BY it.transaction_date`,
      [userId],
    );
    const lines = await db.query(
      `SELECT investment_transaction_id AS id, kind::text AS kind,
              amount::text AS amount, category_id
         FROM investment_transaction_charges ORDER BY sort_order`,
    );
    return { rows, lines };
  };

  const cashBalance = async (): Promise<string> =>
    (
      await db.query(
        `SELECT current_balance::text AS balance FROM accounts WHERE id = $1`,
        [cashId],
      )
    )[0].balance;

  it.each([
    ["states the net it deposited", "T7.50\nO2.50"],
    ["states only the price, so the net is derived", "I10.00\nO2.50"],
  ])(
    "deposits the 7.50 of a 10.00 dividend with 2.50 withheld when the file %s",
    async (_label, fields) => {
      const result = await importQif(`D03/02/2026\nNDiv\nYGEV\n${fields}\n^\n`);

      expect(result.errors).toBe(0);
      const { rows, lines } = await stored();
      expect(rows).toEqual([
        expect.objectContaining({
          action: "DIVIDEND",
          total: "7.50000000",
          commission: "2.50000000",
          cash: "7.50000000",
        }),
      ]);
      // One uncategorized FEE line: the commission is its sum, and the gross
      // the income reports is total + commission = 10.00.
      expect(lines).toEqual([
        {
          id: rows[0].id,
          kind: "FEE",
          amount: "2.50000000",
          category_id: null,
        },
      ]);
      expect(await cashBalance()).toBe("1007.50000000");
    },
  );

  it("keeps a commission on a share split, which owns no line", async () => {
    await importQif(
      "D01/02/2026\nNBuy\nYGEV\nI10.00\nQ10\nT100.00\n^\n" +
        "D03/02/2026\nNStkSplit\nYGEV\nQ20\nO1.00\n^\n",
    );
    const { rows, lines } = await stored();
    const split = rows.find(
      (row: { action: string }) => row.action === "SPLIT",
    );
    expect(split).toMatchObject({
      commission: "1.00000000",
      total: "0.00000000",
    });
    expect(
      lines.filter((line: { id: string }) => line.id === split.id),
    ).toEqual([]);
  });

  it("refuses a dividend whose charges are above what it paid, and writes nothing for it", async () => {
    const result = await importQif(
      "D03/02/2026\nNDiv\nYGEV\nI2.00\nO2.50\n^\n" +
        "D03/03/2026\nNDiv\nYGEV\nT7.50\nO2.50\n^\n",
    );

    expect(result.errors).toBe(1);
    expect(result.imported).toBe(1);
    const { rows, lines } = await stored();
    // Only the second dividend: no row, no cash row and no line for the
    // refused one, and the cash account moved by the other's 7.50 alone.
    expect(rows).toEqual([
      expect.objectContaining({ total: "7.50000000", cash: "7.50000000" }),
    ]);
    expect(lines).toHaveLength(1);
    expect(await cashBalance()).toBe("1007.50000000");
  });
});
