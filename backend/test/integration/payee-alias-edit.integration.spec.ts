import { ConflictException } from "@nestjs/common";
import { DataSource } from "typeorm";

import { withUserContext } from "@/common/db/with-context";
import { PayeesModule } from "@/payees/payees.module";
import { PayeesService } from "@/payees/payees.service";

import {
  cleanTables,
  createEnforcedIntegrationModule,
  createTestUserDirect,
  EnforcedIntegrationHarness,
} from "../helpers/integration-setup";

/**
 * A payee edit from the AI or MCP tools (`manage_payees` update, #3008)
 * carries an alias edit and a backfill beside its field changes, and
 * `PayeesService.update` writes all of them in one transaction.
 *
 * What a mocked manager cannot show and this does: that an alias refused at
 * commit rolls back the rename, the default category and the backfill already
 * issued in the same transaction, under RLS as the runtime role; and that the
 * backfill leaves a RECONCILED row alone while the reconciled lock is on, as a
 * rule run does.
 */
describe("Payee alias edit and backfill (integration)", () => {
  jest.setTimeout(240000);

  let harness: EnforcedIntegrationHarness;
  /** The table owner: seeds and inspects. Never the connection under test. */
  let db: DataSource;
  let payees: PayeesService;
  let userId: string;

  const query = <T = Record<string, unknown>>(
    sql: string,
    params?: unknown[],
  ) => db.query(sql, params) as Promise<T[]>;

  async function seed(lockOn: boolean) {
    await query(
      `INSERT INTO user_preferences (user_id, lock_reconciled_transactions)
       VALUES ($1, $2)`,
      [userId, lockOn],
    );
    const [category] = await query<{ id: string }>(
      `INSERT INTO categories (user_id, name, category_type)
       VALUES ($1, 'Groceries', 'expense') RETURNING id`,
      [userId],
    );
    const [store] = await query<{ id: string }>(
      `INSERT INTO payees (user_id, name) VALUES ($1, 'JMP S.A. BIEDRONKA 7495')
       RETURNING id`,
      [userId],
    );
    const [other] = await query<{ id: string }>(
      `INSERT INTO payees (user_id, name) VALUES ($1, 'Rossmann') RETURNING id`,
      [userId],
    );
    await query(
      `INSERT INTO payee_aliases (user_id, payee_id, alias)
       VALUES ($1, $2, 'ROSSMANN*')`,
      [userId, other.id],
    );
    const [account] = await query<{ id: string }>(
      `INSERT INTO accounts (user_id, name, account_type, currency_code,
                             current_balance, opening_balance)
       VALUES ($1, 'Chequing', 'CHEQUING', 'USD', 0, 0) RETURNING id`,
      [userId],
    );
    const insertTx = async (status: string) =>
      (
        await query<{ id: string }>(
          `INSERT INTO transactions (user_id, account_id, transaction_date,
                                     amount, currency_code, status, payee_id)
           VALUES ($1, $2, '2026-01-15', -10, 'USD', $3, $4) RETURNING id`,
          [userId, account.id, status, store.id],
        )
      )[0].id;
    return {
      categoryId: category.id,
      storeId: store.id,
      openTx: await insertTx("UNRECONCILED"),
      reconciledTx: await insertTx("RECONCILED"),
    };
  }

  const categoryOf = async (txId: string) =>
    (
      await query<{ category_id: string | null }>(
        `SELECT category_id FROM transactions WHERE id = $1`,
        [txId],
      )
    )[0].category_id;

  const payeeRow = async (id: string) =>
    (
      await query<{ name: string; default_category_id: string | null }>(
        `SELECT name, default_category_id FROM payees WHERE id = $1`,
        [id],
      )
    )[0];

  const aliasesOf = async (payeeId: string) =>
    (
      await query<{ alias: string }>(
        `SELECT alias FROM payee_aliases WHERE payee_id = $1 ORDER BY alias`,
        [payeeId],
      )
    ).map((r) => r.alias);

  beforeAll(async () => {
    harness = await createEnforcedIntegrationModule([PayeesModule]);
    db = harness.owner;
    payees = harness.module.get(PayeesService);
    await db.query(
      `INSERT INTO currencies (code, name, symbol, decimal_places)
       VALUES ('USD', 'US Dollar', '$', 2) ON CONFLICT DO NOTHING`,
    );
  });

  afterAll(async () => {
    if (harness) await harness.close();
  });

  beforeEach(async () => {
    await cleanTables(db, [
      "transactions",
      "accounts",
      "user_preferences",
      "payee_aliases",
      "payees",
      "categories",
      "users",
    ]);
    userId = (await createTestUserDirect(db)).id;
  });

  it("rolls back the rename, the default and the backfill when an alias is refused", async () => {
    const s = await seed(false);

    await expect(
      withUserContext(userId, () =>
        payees.update(
          userId,
          s.storeId,
          {
            name: "Biedronka",
            defaultCategoryId: s.categoryId,
            applyCategoryToTransactions: "uncategorized",
          },
          // Overlaps the other payee's ROSSMANN* pattern.
          { addAliases: ["JMP S.A. BIEDRONKA*", "ROSSMANN 09"] },
        ),
      ),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(await payeeRow(s.storeId)).toEqual({
      name: "JMP S.A. BIEDRONKA 7495",
      default_category_id: null,
    });
    expect(await categoryOf(s.openTx)).toBeNull();
    expect(await aliasesOf(s.storeId)).toEqual([]);
  });

  it("writes the edit, its aliases and its backfill together", async () => {
    const s = await seed(false);

    const result = await withUserContext(userId, () =>
      payees.update(
        userId,
        s.storeId,
        {
          name: "Biedronka",
          defaultCategoryId: s.categoryId,
          applyCategoryToTransactions: "uncategorized",
        },
        { addAliases: ["JMP S.A. BIEDRONKA*"] },
      ),
    );

    expect(result.transactionsCategorized).toBe(2);
    expect(await payeeRow(s.storeId)).toEqual({
      name: "Biedronka",
      default_category_id: s.categoryId,
    });
    expect(await aliasesOf(s.storeId)).toEqual(["JMP S.A. BIEDRONKA*"]);
    expect(await categoryOf(s.reconciledTx)).toBe(s.categoryId);
  });

  it("leaves a reconciled row uncategorized while the reconciled lock is on", async () => {
    const s = await seed(true);

    const preview = await withUserContext(userId, () =>
      payees.previewUpdatePayee(userId, {
        name: "JMP S.A. BIEDRONKA 7495",
        categoryName: "Groceries",
        applyCategoryToUncategorized: true,
      }),
    );
    expect(preview.transactionsToCategorize).toBe(1);

    const result = await withUserContext(userId, () =>
      payees.update(userId, s.storeId, {
        defaultCategoryId: s.categoryId,
        applyCategoryToTransactions: "uncategorized",
      }),
    );

    expect(result.transactionsCategorized).toBe(1);
    expect(await categoryOf(s.openTx)).toBe(s.categoryId);
    expect(await categoryOf(s.reconciledTx)).toBeNull();
  });
});
