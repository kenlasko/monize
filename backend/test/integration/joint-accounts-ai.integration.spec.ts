import { DataSource } from "typeorm";
import { ForbiddenException, NotFoundException } from "@nestjs/common";
import { TransactionsModule } from "@/transactions/transactions.module";
import { TransactionToolPrepService } from "@/transactions/transaction-tool-prep.service";
import { JointRegisterService } from "@/transactions/joint-register.service";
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

  async function grant(flags: { create: boolean }): Promise<void> {
    await owner.query(
      `DELETE FROM account_delegate_grants WHERE delegation_id = $1`,
      [delegationId],
    );
    await owner.query(
      `INSERT INTO account_delegate_grants
         (delegation_id, account_id, can_read, can_create, can_edit, can_delete, is_joint)
       VALUES ($1, $2, true, $3, false, false, true)`,
      [delegationId, householdId, flags.create],
    );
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
