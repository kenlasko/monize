import * as fs from "fs";
import * as path from "path";
import { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";
import { SecuritiesModule } from "@/securities/securities.module";
import {
  cleanTables,
  createIntegrationModule,
  createTestUserDirect,
} from "../helpers/integration-setup";
import {
  installInvestmentCommissionCheck,
  removeInvestmentCommissionCheck,
} from "../helpers/investment-commission-check";

const MIGRATION = fs.readFileSync(
  path.join(
    __dirname,
    "../../../database/migrations/20261208033446_investment_commission_check_triggers.sql",
  ),
  "utf8",
);

/**
 * INV-CHARGE-001's commit check, installed by
 * 20261208033446_investment_commission_check_triggers.sql, against
 * PostgreSQL. The rows below are what a pod of the release before the lines
 * writes during a rolling update (a commission and no line, a commission
 * changed beside lines it never saw, an action changed under its lines),
 * written with the check removed as that schema had it. The migration
 * settles each by its stated rule and installs the triggers; from then on a
 * direct write whose commission is not its lines' sum, or a line on an action
 * that takes none, is refused at commit, and a replacement of the lines in
 * one transaction is judged only at its end.
 */
describe("the commission check migration (integration, INV-CHARGE-001)", () => {
  jest.setTimeout(120000);

  let module: TestingModule;
  let db: DataSource;
  let userId: string;
  let accountId: string;

  beforeAll(async () => {
    module = await createIntegrationModule([SecuritiesModule]);
    db = module.get(DataSource);
  });

  afterAll(async () => {
    await installInvestmentCommissionCheck(db);
    await module.close();
  });

  beforeEach(async () => {
    await removeInvestmentCommissionCheck(db);
    await cleanTables(db, [
      "action_history",
      "scheduled_investment_charges",
      "scheduled_transaction_overrides",
      "scheduled_transaction_splits",
      "scheduled_transactions",
      "holdings",
      "investment_transaction_charges",
      "investment_transactions",
      "transaction_splits",
      "transactions",
      "securities",
      "accounts",
      "categories",
      "users",
    ]);
    await db.query(
      `INSERT INTO currencies (code, name, symbol, decimal_places)
       VALUES ('USD', 'US Dollar', '$', 2) ON CONFLICT DO NOTHING`,
    );
    userId = (await createTestUserDirect(db)).id;
    accountId = (
      await db.query(
        `INSERT INTO accounts (user_id, account_type, account_sub_type, name,
                               currency_code, current_balance, opening_balance)
         VALUES ($1, 'INVESTMENT', 'INVESTMENT_BROKERAGE', 'Brokerage', 'USD', 0, 0)
         RETURNING id`,
        [userId],
      )
    )[0].id;
  });

  /** An investment row as the previous release writes it: no line. */
  const row = async (
    action: string,
    commission: number,
    totalAmount = 1000,
  ): Promise<string> =>
    (
      await db.query(
        `INSERT INTO investment_transactions
           (user_id, account_id, action, transaction_date, quantity, price,
            commission, total_amount, status)
         VALUES ($1, $2, $3, '2026-01-15', 10, 100, $4, $5, 'UNRECONCILED')
         RETURNING id`,
        [userId, accountId, action, commission, totalAmount],
      )
    )[0].id;

  const line = (
    id: string,
    kind: string,
    amount: number,
    sortOrder: number,
    categoryId: string | null = null,
    memo: string | null = null,
  ) =>
    db.query(
      `INSERT INTO investment_transaction_charges
         (user_id, investment_transaction_id, kind, amount, sort_order,
          category_id, memo, needs_review)
       VALUES ($1, $2, $3, $4, $5, $6, $7, false)`,
      [userId, id, kind, amount, sortOrder, categoryId, memo],
    );

  const linesOf = (id: string) =>
    db.query(
      `SELECT kind::text AS kind, amount::text AS amount, category_id, memo
         FROM investment_transaction_charges
        WHERE investment_transaction_id = $1 ORDER BY sort_order, id`,
      [id],
    );

  const commissionOf = async (id: string): Promise<string> =>
    (
      await db.query(
        `SELECT commission::text AS commission, total_amount::text AS total
           FROM investment_transactions WHERE id = $1`,
        [id],
      )
    )[0];

  const triggers = async (): Promise<string[]> =>
    (
      await db.query(
        `SELECT tgname FROM pg_trigger
          WHERE tgname IN ('trg_investment_transactions_charge_sum',
                           'trg_investment_transaction_charges_charge_sum')
            AND tgdeferrable AND tginitdeferred
          ORDER BY tgname`,
      )
    ).map((r: { tgname: string }) => r.tgname);

  it("settles what a previous-release pod wrote, keeps the legacy exceptions, and installs the check", async () => {
    const fees = (
      await db.query(
        `INSERT INTO categories (user_id, name, category_type)
         VALUES ($1, 'Fees', 'expense') RETURNING id`,
        [userId],
      )
    )[0].id;

    // A commission with no line.
    const scalarOnly = await row("BUY", 9.99, 1009.99);
    // A commission changed beside its one line.
    const oneLine = await row("SELL", 7);
    await line(oneLine, "TAX", 5, 0, fees, "Levy");
    // Changed beside several lines: below them, and above them.
    const below = await row("BUY", 25, 1025);
    await line(below, "FEE", 4.95, 0, fees);
    await line(below, "TAX", 15, 1);
    const above = await row("BUY", 10, 1010);
    await line(above, "FEE", 4.95, 0, fees, "Broker");
    await line(above, "TAX", 15, 1);
    // Below its lines on a row already at the limit of 20.
    const full = await row("BUY", 30, 1030);
    for (let order = 0; order < 20; order++) {
      await line(full, "FEE", 1, order);
    }
    // A rebate beside a line, and a commission set to zero beside one.
    const rebate = await row("SELL", -3);
    await line(rebate, "FEE", 2, 0);
    const zeroed = await row("BUY", 0);
    await line(zeroed, "FEE", 2, 0);
    // An action changed under its lines to one that takes none.
    const split = await row("SPLIT", 1.5, 0);
    await line(split, "FEE", 1.5, 0);
    // The legacy exceptions, already as they may stay.
    const legacySplit = await row("ADD_SHARES", 4.95, 0);
    const legacyRebate = await row("SELL", -2);

    await db.query(MIGRATION);

    expect(await triggers()).toEqual([
      "trg_investment_transaction_charges_charge_sum",
      "trg_investment_transactions_charge_sum",
    ]);
    expect(await linesOf(scalarOnly)).toEqual([
      { kind: "FEE", amount: "9.99000000", category_id: null, memo: null },
    ]);
    expect(await linesOf(oneLine)).toEqual([
      { kind: "TAX", amount: "7.00000000", category_id: fees, memo: "Levy" },
    ]);
    expect(await linesOf(below)).toEqual([
      { kind: "FEE", amount: "4.95000000", category_id: fees, memo: null },
      { kind: "TAX", amount: "15.00000000", category_id: null, memo: null },
      { kind: "FEE", amount: "5.05000000", category_id: null, memo: null },
    ]);
    expect(await linesOf(above)).toEqual([
      { kind: "FEE", amount: "10.00000000", category_id: fees, memo: "Broker" },
    ]);
    // The difference goes on the last line: no 21st line no form could save.
    const fullLines = await linesOf(full);
    expect(fullLines).toHaveLength(20);
    expect(fullLines[19].amount).toBe("11.00000000");
    expect(await linesOf(rebate)).toEqual([]);
    expect(await linesOf(zeroed)).toEqual([]);
    expect(await linesOf(split)).toEqual([]);
    expect(await linesOf(legacySplit)).toEqual([]);
    expect(await linesOf(legacyRebate)).toEqual([]);
    // The commission is the fact every basis reads: none of them moved.
    expect(await commissionOf(below)).toEqual({
      commission: "25.00000000",
      total: "1025.00000000",
    });
    expect(await commissionOf(split)).toMatchObject({
      commission: "1.50000000",
    });
    expect(await commissionOf(legacySplit)).toMatchObject({
      commission: "4.95000000",
    });

    // A re-apply writes nothing.
    const before = await db.query(
      `SELECT id, investment_transaction_id, amount::text, updated_at
         FROM investment_transaction_charges ORDER BY id`,
    );
    await db.query(MIGRATION);
    await expect(
      db.query(
        `SELECT id, investment_transaction_id, amount::text, updated_at
           FROM investment_transaction_charges ORDER BY id`,
      ),
    ).resolves.toEqual(before);

    // Every row passes the check now installed: touching each commits.
    await db.query(
      `UPDATE investment_transactions SET commission = commission
        WHERE user_id = $1`,
      [userId],
    );
  });

  it("leaves a scheduled split distribution's commission, the sum of its template lines, as it is", async () => {
    // The shape scheduled-investment-charges.integration.spec.ts writes: a
    // DIVIDEND split line whose commission is its 1.50 + 0.50 TAX lines, and
    // an occurrence override whose distribution line states that commission.
    const securityId = (
      await db.query(
        `INSERT INTO securities (user_id, symbol, name, security_type, currency_code)
         VALUES ($1, 'GEV', 'GE Vernova', 'STOCK', 'USD') RETURNING id`,
        [userId],
      )
    )[0].id;
    const scheduleId = (
      await db.query(
        `INSERT INTO scheduled_transactions
           (user_id, account_id, name, amount, currency_code, frequency,
            next_due_date, start_date, is_split)
         VALUES ($1, $2, 'GEV dividend', 8, 'USD', 'QUARTERLY',
                 '2026-03-16', '2026-03-16', true)
         RETURNING id`,
        [userId, accountId],
      )
    )[0].id;
    const splitId = (
      await db.query(
        `INSERT INTO scheduled_transaction_splits
           (scheduled_transaction_id, kind, amount, investment_action,
            investment_security_id, investment_commission)
         VALUES ($1, 'investment', 8, 'DIVIDEND', $2, 2) RETURNING id`,
        [scheduleId, securityId],
      )
    )[0].id;
    for (const [amount, order] of [
      [1.5, 0],
      [0.5, 1],
    ]) {
      await db.query(
        `INSERT INTO scheduled_investment_charges
           (user_id, scheduled_transaction_id, scheduled_transaction_split_id,
            kind, amount, sort_order)
         VALUES ($1, $2, $3, 'TAX', $4, $5)`,
        [userId, scheduleId, splitId, amount, order],
      );
    }
    const overrideSplits = [
      {
        amount: 8,
        investment: { action: "DIVIDEND", securityId, commission: 2 },
      },
    ];
    await db.query(
      `INSERT INTO scheduled_transaction_overrides
         (scheduled_transaction_id, original_date, override_date, splits)
       VALUES ($1, '2026-03-16', '2026-03-16', $2::jsonb)`,
      [scheduleId, JSON.stringify(overrideSplits)],
    );

    await db.query(MIGRATION);
    // And as a restore runs it, for the restoring user's rows
    // (restore-legacy-normalizations.ts).
    await db.query(`SELECT settle_investment_charge_lines($1::uuid)`, [userId]);

    const [split] = await db.query(
      `SELECT investment_commission::text AS commission
         FROM scheduled_transaction_splits WHERE id = $1`,
      [splitId],
    );
    expect(split.commission).toBe("2.00000000");
    const [override] = await db.query(
      `SELECT splits FROM scheduled_transaction_overrides
        WHERE scheduled_transaction_id = $1`,
      [scheduleId],
    );
    expect(override.splits).toEqual(overrideSplits);
    await expect(
      db.query(
        `SELECT amount::text AS amount FROM scheduled_investment_charges
          WHERE scheduled_transaction_split_id = $1 ORDER BY sort_order`,
        [splitId],
      ),
    ).resolves.toEqual([{ amount: "1.50000000" }, { amount: "0.50000000" }]);
  });

  describe("once installed", () => {
    beforeEach(async () => {
      await db.query(MIGRATION);
    });

    it("refuses at commit a scalar-only write from a previous-release pod", async () => {
      await expect(row("BUY", 9.99, 1009.99)).rejects.toMatchObject({
        driverError: { constraint: "investment_commission_is_charge_sum" },
      });
      expect(
        await db.query(`SELECT 1 FROM investment_transactions`),
      ).toHaveLength(0);
    });

    it("judges a replacement of the lines at the end of its transaction, not statement by statement", async () => {
      await db.transaction(async (m) => {
        const [{ id }] = await m.query(
          `INSERT INTO investment_transactions
             (user_id, account_id, action, transaction_date, quantity, price,
              commission, total_amount, status)
           VALUES ($1, $2, 'BUY', '2026-01-15', 10, 100, 5.30, 1005.30, 'UNRECONCILED')
           RETURNING id`,
          [userId, accountId],
        );
        for (const [kind, amount, order] of [
          ["FEE", 4.95, 0],
          ["FEE", 0.35, 1],
        ] as const) {
          await m.query(
            `INSERT INTO investment_transaction_charges
               (user_id, investment_transaction_id, kind, amount, sort_order, needs_review)
             VALUES ($1, $2, $3, $4, $5, false)`,
            [userId, id, kind, amount, order],
          );
        }
      });
      const [{ id }] = await db.query(`SELECT id FROM investment_transactions`);

      // Every line out, the commission moved, the new lines in: mismatched
      // after each statement, agreeing at commit.
      await db.transaction(async (m) => {
        await m.query(
          `DELETE FROM investment_transaction_charges WHERE investment_transaction_id = $1`,
          [id],
        );
        await m.query(
          `UPDATE investment_transactions
              SET commission = 20.30, total_amount = 1020.30 WHERE id = $1`,
          [id],
        );
        for (const [kind, amount, order] of [
          ["FEE", 4.95, 0],
          ["FEE", 0.35, 1],
          ["TAX", 15, 2],
        ] as const) {
          await m.query(
            `INSERT INTO investment_transaction_charges
               (user_id, investment_transaction_id, kind, amount, sort_order, needs_review)
             VALUES ($1, $2, $3, $4, $5, false)`,
            [userId, id, kind, amount, order],
          );
        }
      });
      expect(await commissionOf(id)).toMatchObject({
        commission: "20.30000000",
      });
      expect(await linesOf(id)).toHaveLength(3);
    });

    it("refuses a direct write that leaves the sum wrong, and a line on an action that takes none", async () => {
      const [{ id }] = await db.transaction(async (m) => {
        const inserted = await m.query(
          `INSERT INTO investment_transactions
             (user_id, account_id, action, transaction_date, quantity, price,
              commission, total_amount, status)
           VALUES ($1, $2, 'BUY', '2026-01-15', 10, 100, 4.95, 1004.95, 'UNRECONCILED')
           RETURNING id`,
          [userId, accountId],
        );
        await m.query(
          `INSERT INTO investment_transaction_charges
             (user_id, investment_transaction_id, kind, amount, sort_order, needs_review)
           VALUES ($1, $2, 'FEE', 4.95, 0, false)`,
          [userId, inserted[0].id],
        );
        return inserted;
      });

      await expect(
        db.query(
          `UPDATE investment_transaction_charges SET amount = 5
            WHERE investment_transaction_id = $1`,
          [id],
        ),
      ).rejects.toMatchObject({
        driverError: { constraint: "investment_commission_is_charge_sum" },
      });
      await expect(
        db.query(
          `UPDATE investment_transactions SET commission = 6 WHERE id = $1`,
          [id],
        ),
      ).rejects.toMatchObject({
        driverError: { constraint: "investment_commission_is_charge_sum" },
      });
      // An action that takes no lines cannot own one.
      await expect(
        db.query(
          `UPDATE investment_transactions
              SET action = 'SPLIT', commission = 4.95 WHERE id = $1`,
          [id],
        ),
      ).rejects.toMatchObject({
        driverError: { constraint: "investment_commission_is_charge_sum" },
      });
      expect(await linesOf(id)).toEqual([
        { kind: "FEE", amount: "4.95000000", category_id: null, memo: null },
      ]);

      // The legacy exceptions commit: a rebate with no line, and a
      // commission on an action that takes none.
      await expect(row("SELL", -3)).resolves.toEqual(expect.any(String));
      await expect(row("REMOVE_SHARES", 2, 0)).resolves.toEqual(
        expect.any(String),
      );
    });
  });
});
