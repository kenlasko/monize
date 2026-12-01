import { DataSource } from "typeorm";

import { withUserContext } from "@/common/db/with-context";
import { PayeeDetailService } from "@/payees/payee-detail.service";
import { PayeesModule } from "@/payees/payees.module";

import {
  cleanTables,
  createEnforcedIntegrationModule,
  createTestUserDirect,
  EnforcedIntegrationHarness,
} from "../helpers/integration-setup";

/**
 * The category a payee was last used with (issue #2615), which the
 * transaction form fills in for a payee that has no default category.
 *
 * What a mocked query builder cannot show and this does: that the newest row
 * is the register's newest (date, then entry time), that the rows a category
 * row should not copy from (uncategorized, void, split, transfer) are passed
 * over rather than answering, and that the read works for the runtime role
 * under RLS.
 */
describe("Payee last-used category (integration)", () => {
  jest.setTimeout(240000);

  let harness: EnforcedIntegrationHarness;
  /** The table owner: seeds and inspects. Never the connection under test. */
  let db: DataSource;
  let detail: PayeeDetailService;
  let userId: string;
  let accountId: string;
  let payeeId: string;

  const query = <T = Record<string, unknown>>(
    sql: string,
    params?: unknown[],
  ) => db.query(sql, params) as Promise<T[]>;

  async function seedCategory(
    name: string,
    type: "income" | "expense" | "transfer" = "expense",
  ): Promise<string> {
    const [row] = await query<{ id: string }>(
      `INSERT INTO categories (user_id, name, category_type)
       VALUES ($1, $2, $3) RETURNING id`,
      [userId, name, type],
    );
    return row.id;
  }

  async function seedRow(
    date: string,
    categoryId: string | null,
    extra: {
      status?: string;
      isSplit?: boolean;
      isTransfer?: boolean;
      createdAt?: string;
      accountId?: string;
    } = {},
  ): Promise<void> {
    await query(
      `INSERT INTO transactions (user_id, account_id, payee_id, transaction_date,
                                 amount, currency_code, category_id, status,
                                 is_split, is_transfer, created_at)
       VALUES ($1, $2, $3, $4, -10, 'USD', $5, $6, $7, $8,
               COALESCE($9::timestamptz, NOW()))`,
      [
        userId,
        extra.accountId ?? accountId,
        payeeId,
        date,
        categoryId,
        extra.status ?? "UNRECONCILED",
        extra.isSplit ?? false,
        extra.isTransfer ?? false,
        extra.createdAt ?? null,
      ],
    );
  }

  async function seedAccount(name: string): Promise<string> {
    const [row] = await query<{ id: string }>(
      `INSERT INTO accounts (user_id, name, account_type, currency_code,
                             current_balance, opening_balance)
       VALUES ($1, $2, 'CHEQUING', 'USD', 0, 0) RETURNING id`,
      [userId, name],
    );
    return row.id;
  }

  const lastUsed = (scope?: string[]) =>
    withUserContext(userId, () =>
      detail.getLastUsedCategory(userId, payeeId, scope),
    );

  beforeAll(async () => {
    harness = await createEnforcedIntegrationModule([PayeesModule]);
    db = harness.owner;
    detail = harness.module.get(PayeeDetailService);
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
      "categories",
      "payee_aliases",
      "payees",
      "users",
    ]);
    userId = (await createTestUserDirect(db)).id;
    accountId = await seedAccount("Chequing");
    const [payee] = await query<{ id: string }>(
      `INSERT INTO payees (user_id, name) VALUES ($1, 'Corner Store') RETURNING id`,
      [userId],
    );
    payeeId = payee.id;
  });

  it("answers null for a payee with no transactions", async () => {
    await expect(lastUsed()).resolves.toEqual({ categoryId: null });
  });

  it("answers the category of the newest row by date, not by entry", async () => {
    const groceries = await seedCategory("Groceries");
    const snacks = await seedCategory("Snacks");
    await seedRow("2026-11-20", groceries, {
      createdAt: "2026-11-01T00:00:00Z",
    });
    // Entered later, but dated earlier: the register lists it below.
    await seedRow("2026-11-10", snacks, { createdAt: "2026-11-25T00:00:00Z" });

    await expect(lastUsed()).resolves.toEqual({ categoryId: groceries });
  });

  it("breaks a same-day tie by entry time", async () => {
    const groceries = await seedCategory("Groceries");
    const snacks = await seedCategory("Snacks");
    await seedRow("2026-11-20", groceries, {
      createdAt: "2026-11-20T09:00:00Z",
    });
    await seedRow("2026-11-20", snacks, { createdAt: "2026-11-20T10:00:00Z" });

    await expect(lastUsed()).resolves.toEqual({ categoryId: snacks });
  });

  it("passes over uncategorized, void, split and transfer rows", async () => {
    const groceries = await seedCategory("Groceries");
    const other = await seedCategory("Other");
    const transferType = await seedCategory("Moving money", "transfer");
    await seedRow("2026-11-01", groceries);
    await seedRow("2026-11-02", null);
    await seedRow("2026-11-03", other, { status: "VOID" });
    await seedRow("2026-11-04", other, { isSplit: true });
    await seedRow("2026-11-05", transferType, { isTransfer: true });

    await expect(lastUsed()).resolves.toEqual({ categoryId: groceries });
  });

  it("answers an acting delegate only from the accounts they may read", async () => {
    const groceries = await seedCategory("Groceries");
    const snacks = await seedCategory("Snacks");
    const savings = await seedAccount("Savings");
    await seedRow("2026-11-01", groceries);
    await seedRow("2026-11-20", snacks, { accountId: savings });

    await expect(lastUsed()).resolves.toEqual({ categoryId: snacks });
    await expect(lastUsed([accountId])).resolves.toEqual({
      categoryId: groceries,
    });
    await expect(lastUsed([])).resolves.toEqual({ categoryId: null });
  });
});
