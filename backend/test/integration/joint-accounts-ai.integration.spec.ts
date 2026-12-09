import { DataSource } from "typeorm";
import { ForbiddenException, NotFoundException } from "@nestjs/common";
import { TransactionsModule } from "@/transactions/transactions.module";
import { TransactionToolPrepService } from "@/transactions/transaction-tool-prep.service";
import { JointRegisterService } from "@/transactions/joint-register.service";
import { TransactionsService } from "@/transactions/transactions.service";
import { TransactionAnalyticsService } from "@/transactions/transaction-analytics.service";
import { CategoriesModule } from "@/categories/categories.module";
import { AccountsService } from "@/accounts/accounts.service";
import {
  cleanTables,
  createEnforcedIntegrationModule,
  createTestUserDirect,
  EnforcedIntegrationHarness,
} from "../helpers/integration-setup";
import { withDelegateContext, withUserContext } from "@/common/db/with-context";
import { createTestAccount } from "../helpers/test-factories";

/**
 * Issue #2953: the assistant and the MCP server see, and add a transaction
 * to, an account shared with the user as joint -- under the unprivileged role
 * with RLS enforced, so the grantee-session reads the joint path relies on
 * (the account rows and the owner's categories, through the migration-134
 * read arms) are the real policies' answer, not the table owner's.
 *
 * Alice owns "Household" and shares it with Bob as joint; Bob asks from his
 * own login. The row is written on Alice's ledger with Alice's category.
 */
describe("Joint accounts through the AI tools (integration, RLS enforced)", () => {
  jest.setTimeout(60000);

  let harness: EnforcedIntegrationHarness;
  let owner: DataSource;
  let accounts: AccountsService;
  let prep: TransactionToolPrepService;
  let jointRegister: JointRegisterService;
  let transactions: TransactionsService;
  let analytics: TransactionAnalyticsService;

  let aliceId: string;
  let bobId: string;
  let householdId: string;
  let delegationId: string;
  let aliceGroceriesId: string;

  beforeAll(async () => {
    harness = await createEnforcedIntegrationModule([
      TransactionsModule,
      CategoriesModule,
    ]);
    owner = harness.owner;
    accounts = harness.module.get(AccountsService, { strict: false });
    prep = harness.module.get(TransactionToolPrepService);
    jointRegister = harness.module.get(JointRegisterService);
    transactions = harness.module.get(TransactionsService);
    analytics = harness.module.get(TransactionAnalyticsService);
  });

  afterAll(async () => {
    await harness.close();
  });

  beforeEach(async () => {
    await cleanTables(owner, [
      "action_history",
      "transaction_splits",
      "transactions",
      "categories",
      "payees",
      "account_delegate_grants",
      "account_delegates",
      "accounts",
      "monthly_account_balances",
      "users",
    ]);
    aliceId = (
      await createTestUserDirect(owner, {
        firstName: "Alice",
        lastName: "Owner",
      })
    ).id;
    bobId = (
      await createTestUserDirect(owner, {
        firstName: "Bob",
        lastName: "Grantee",
      })
    ).id;
    householdId = (
      await createTestAccount(owner, aliceId, {
        name: "Household",
        openingBalance: 500,
        currentBalance: 500,
      })
    ).id;
    await createTestAccount(owner, bobId, {
      name: "Bob Savings",
      openingBalance: 100,
      currentBalance: 100,
    });
    [{ id: aliceGroceriesId }] = await owner.query(
      `INSERT INTO categories (user_id, name) VALUES ($1, 'Groceries') RETURNING id`,
      [aliceId],
    );
    // Bob's own category of the same name: the joint row must not take it.
    await owner.query(
      `INSERT INTO categories (user_id, name) VALUES ($1, 'Groceries')`,
      [bobId],
    );
    await owner.query(
      `INSERT INTO categories (user_id, name) VALUES ($1, 'Bob Hobbies')`,
      [bobId],
    );
    [{ id: delegationId }] = await owner.query(
      `INSERT INTO account_delegates (owner_user_id, delegate_user_id, status)
       VALUES ($1, $2, 'active') RETURNING id`,
      [aliceId, bobId],
    );
    await grant({ create: true });
  });

  async function grant(flags: {
    create: boolean;
    edit?: boolean;
    del?: boolean;
  }): Promise<void> {
    await owner.query(
      `DELETE FROM account_delegate_grants WHERE delegation_id = $1`,
      [delegationId],
    );
    await owner.query(
      `INSERT INTO account_delegate_grants
         (delegation_id, account_id, can_read, can_create, can_edit, can_delete, is_joint)
       VALUES ($1, $2, true, $3, $4, $5, true)`,
      [
        delegationId,
        householdId,
        flags.create,
        flags.edit ?? false,
        flags.del ?? false,
      ],
    );
  }

  /** Alice's row in Household, written as she would write it. */
  async function aliceRow(amount: number): Promise<string> {
    const [{ id }] = await owner.query(
      `INSERT INTO transactions
         (user_id, account_id, amount, currency_code, transaction_date, payee_name)
       VALUES ($1, $2, $3, 'USD', '2026-01-10', 'Market') RETURNING id`,
      [aliceId, householdId, amount],
    );
    await owner.query(
      `UPDATE accounts SET current_balance = current_balance + $2 WHERE id = $1`,
      [householdId, amount],
    );
    return id;
  }

  async function balance(): Promise<number> {
    const [row] = await owner.query(
      `SELECT current_balance FROM accounts WHERE id = $1`,
      [householdId],
    );
    return Number(row.current_balance);
  }

  it("list_accounts lists the joint account beside the user's own, with its owner", async () => {
    const data = await withUserContext(bobId, () =>
      accounts.getLlmAccounts(bobId),
    );

    expect(data.accounts.map((a) => a.name).sort()).toEqual([
      "Bob Savings",
      "Household",
    ]);
    expect(data.accounts.find((a) => a.id === householdId)).toMatchObject({
      isJoint: true,
      ownerName: "Alice Owner",
      jointPermissions: { canCreate: true, canEdit: false, canDelete: false },
      balance: 500,
    });
    expect(
      data.accounts.find((a) => a.name === "Bob Savings"),
    ).not.toHaveProperty("isJoint");
  });

  it("list_accounts leaves it out while a delegate acts for the user", async () => {
    const data = await withDelegateContext(bobId, aliceId, () =>
      accounts.getLlmAccounts(bobId),
    );

    expect(data.accounts.map((a) => a.name)).toEqual(["Bob Savings"]);
  });

  it("a create previews with the owner's category and commits on the owner's ledger", async () => {
    const { preview, joint } = await withUserContext(bobId, () =>
      prep.prepareCreateSingle(bobId, {
        accountName: "household",
        amount: -42.5,
        date: "2026-01-15",
        categoryName: "Groceries",
      }),
    );
    expect(joint).toMatchObject({ id: householdId, ownerUserId: aliceId });
    expect(preview).toMatchObject({
      accountId: householdId,
      categoryId: aliceGroceriesId,
      jointOwnerName: "Alice Owner",
    });

    const row = await withUserContext(bobId, () =>
      jointRegister.createInAccount(bobId, {
        accountId: preview.accountId,
        amount: preview.amount,
        transactionDate: preview.transactionDate,
        categoryId: preview.categoryId ?? undefined,
        currencyCode: preview.currencyCode,
      }),
    );

    const [stored] = await owner.query(
      `SELECT user_id, account_id, category_id FROM transactions WHERE id = $1`,
      [row.id],
    );
    expect(stored).toEqual({
      user_id: aliceId,
      account_id: householdId,
      category_id: aliceGroceriesId,
    });
    const [account] = await owner.query(
      `SELECT current_balance FROM accounts WHERE id = $1`,
      [householdId],
    );
    expect(Number(account.current_balance)).toBe(457.5);
  });

  it("list_transactions reads the joint account as its owner, with her category", async () => {
    const id = await aliceRow(-20);
    await owner.query(
      `UPDATE transactions SET category_id = $2 WHERE id = $1`,
      [id, aliceGroceriesId],
    );

    const scope = await withUserContext(bobId, () =>
      accounts.resolveLedgerReadScope(bobId, ["Household"]),
    );
    expect(scope).toEqual({
      readAsUserId: aliceId,
      accountIds: [householdId],
      jointOwnerName: "Alice Owner",
    });
    const [groceries] = (
      await withUserContext(bobId, () =>
        analytics.resolveLlmCategoryIds(scope.readAsUserId, ["Groceries"]),
      )
    ).categoryIds;
    expect(groceries).toBe(aliceGroceriesId);
    const rows = await withUserContext(bobId, () =>
      transactions.getLlmTransactionRows(scope.readAsUserId, {
        accountIds: scope.accountIds,
        categoryIds: [groceries],
        startDate: "2026-01-01",
        endDate: "2026-01-31",
        limit: 50,
      }),
    );
    expect(rows.transactions.map((t) => t.id)).toEqual([id]);
    const totals = await withUserContext(bobId, () =>
      analytics.getLlmListTransactions(scope.readAsUserId, {
        startDate: "2026-01-01",
        endDate: "2026-01-31",
        accountIds: scope.accountIds,
      }),
    );
    expect(totals).toMatchObject({ transactionCount: 1, totalExpenses: 20 });
  });

  it("an edit previews as the owner and commits on her ledger, holding the card's revision", async () => {
    await grant({ create: true, edit: true, del: true });
    const id = await aliceRow(-20);

    const result = await withUserContext(bobId, () =>
      prep.prepareUpdate(bobId, {
        transactionId: id,
        amount: -35,
        categoryName: "Groceries",
      }),
    );
    if (result.kind !== "standard") throw new Error("expected a standard edit");
    expect(result.preview).toMatchObject({
      accountId: householdId,
      amount: -35,
      categoryId: aliceGroceriesId,
    });
    expect(result.preview.revision).toEqual(expect.any(String));

    await withUserContext(bobId, () =>
      jointRegister.updateInAccount(
        bobId,
        id,
        {
          accountId: householdId,
          amount: -35,
          categoryId: aliceGroceriesId,
          currencyCode: "USD",
        },
        { expectedRevision: result.preview.revision },
      ),
    );
    const [stored] = await owner.query(
      `SELECT user_id, amount, category_id FROM transactions WHERE id = $1`,
      [id],
    );
    expect(stored.user_id).toBe(aliceId);
    expect(Number(stored.amount)).toBe(-35);
    expect(stored.category_id).toBe(aliceGroceriesId);
    expect(await balance()).toBe(465);

    // The card's revision is spent: the same card cannot overwrite again.
    await expect(
      withUserContext(bobId, () =>
        jointRegister.updateInAccount(
          bobId,
          id,
          { accountId: householdId, amount: -1, currencyCode: "USD" },
          { expectedRevision: result.preview.revision },
        ),
      ),
    ).rejects.toThrow();
    expect(await balance()).toBe(465);
  });

  it("a delete previews as the owner and removes the row from her ledger", async () => {
    await grant({ create: true, edit: true, del: true });
    const id = await aliceRow(-20);

    const preview = await withUserContext(bobId, () =>
      prep.prepareDelete(bobId, id),
    );
    expect(preview).toMatchObject({ transactionId: id, amount: -20 });

    await withUserContext(bobId, () =>
      jointRegister.removeInAccount(bobId, id),
    );
    const [{ count }] = await owner.query(
      `SELECT COUNT(*)::int AS count FROM transactions WHERE id = $1`,
      [id],
    );
    expect(count).toBe(0);
    expect(await balance()).toBe(500);
  });

  it("refuses an edit or delete the grant does not allow, before writing", async () => {
    const id = await aliceRow(-20);

    await expect(
      withUserContext(bobId, () =>
        prep.prepareUpdate(bobId, { transactionId: id, amount: -1 }),
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      withUserContext(bobId, () => prep.prepareDelete(bobId, id)),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      withUserContext(bobId, () => jointRegister.removeInAccount(bobId, id)),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(await balance()).toBe(480);
  });

  it("says only 'not found' about a row in an account not shared with the user", async () => {
    const carol = (await createTestUserDirect(owner)).id;
    const carolAccount = (
      await createTestAccount(owner, carol, { name: "Carol Private" })
    ).id;
    const [{ id }] = await owner.query(
      `INSERT INTO transactions
         (user_id, account_id, amount, currency_code, transaction_date, is_transfer)
       VALUES ($1, $2, -5, 'USD', '2026-01-10', true) RETURNING id`,
      [carol, carolAccount],
    );

    const attempts: Array<() => Promise<unknown>> = [
      () => prep.prepareUpdate(bobId, { transactionId: id, amount: -1 }),
      () => prep.prepareDelete(bobId, id),
      () => jointRegister.removeInAccount(bobId, id),
    ];
    for (const attempt of attempts) {
      await expect(withUserContext(bobId, attempt)).rejects.toThrow(
        `Transaction with ID ${id} not found`,
      );
    }
  });

  it("refuses a category that is only the user's own", async () => {
    await expect(
      withUserContext(bobId, () =>
        prep.prepareCreateSingle(bobId, {
          accountName: "Household",
          amount: -1,
          date: "2026-01-15",
          categoryName: "Bob Hobbies",
        }),
      ),
    ).rejects.toThrow(/Alice Owner's categories, not the user's/);
  });

  it("refuses a create the grant does not allow, before writing", async () => {
    await grant({ create: false });

    await expect(
      withUserContext(bobId, () =>
        prep.prepareCreateSingle(bobId, {
          accountName: "Household",
          amount: -1,
          date: "2026-01-15",
        }),
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      withUserContext(bobId, () =>
        jointRegister.createInAccount(bobId, {
          accountId: householdId,
          amount: -1,
          transactionDate: "2026-01-15",
          currencyCode: "USD",
        }),
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    const [{ count }] = await owner.query(
      `SELECT COUNT(*)::int AS count FROM transactions`,
    );
    expect(count).toBe(0);
  });

  it("does not reach an account that is not shared with the user as joint", async () => {
    await owner.query(
      `UPDATE account_delegate_grants SET is_joint = false WHERE delegation_id = $1`,
      [delegationId],
    );

    await expect(
      withUserContext(bobId, () =>
        prep.prepareCreateSingle(bobId, {
          accountName: "Household",
          amount: -1,
          date: "2026-01-15",
        }),
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});
