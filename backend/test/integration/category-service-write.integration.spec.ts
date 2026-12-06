import { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";
import { CategoriesModule } from "@/categories/categories.module";
import { TransactionsModule } from "@/transactions/transactions.module";
import { CategoriesService } from "@/categories/categories.service";
import { Category } from "@/categories/entities/category.entity";
import { Payee } from "@/payees/entities/payee.entity";
import {
  createIntegrationModule,
  cleanTables,
  createTestUserDirect,
} from "../helpers/integration-setup";
import { withUserContext } from "@/common/db/with-context";
import { createTestCategory } from "../helpers/test-factories";

// Regression: CategoriesService.update/remove were converted to run inside a
// QueryRunner transaction. The service's findOne returns a PLAIN OBJECT
// (`{ ...category, effectiveColor }`), not a Category instance, so
// `queryRunner.manager.save(category)` / `.remove(category)` threw
//   CannotDetermineEntityError: Cannot save/remove, given value must be an
//   instance of entity class ...
// against real TypeORM (the unit-test mocks hid it). The fix passes the
// explicit entity target: `manager.save(Category, ...)` / `.remove(Category, ...)`.
// These tests exercise the service directly so the real persistence path is
// covered.
describe("CategoriesService write paths (integration)", () => {
  let module: TestingModule;
  let dataSource: DataSource;
  let service: CategoriesService;

  beforeAll(async () => {
    // TransactionsModule is included so the harness can resolve (and mock)
    // NetWorthService, matching the sibling category-delete integration test.
    module = await createIntegrationModule([
      CategoriesModule,
      TransactionsModule,
    ]);
    dataSource = module.get(DataSource);
    service = module.get(CategoriesService);
  });

  afterAll(async () => {
    await module.close();
  });

  beforeEach(async () => {
    await cleanTables(dataSource, [
      "action_history",
      "transactions",
      "accounts",
      "user_preferences",
      "categories",
      "payees",
      "users",
    ]);
  });

  it("updates a category and cascades the type change to descendants", async () => {
    const user = await createTestUserDirect(dataSource);
    const parent = await createTestCategory(dataSource, user.id, {
      name: "Parent",
      categoryType: "expense",
    });
    const child = await createTestCategory(dataSource, user.id, {
      name: "Child",
      categoryType: "expense",
      parentId: parent.id,
    });

    const updated = await withUserContext(user.id, () =>
      service.update(user.id, parent.id, {
        name: "Parent Renamed",
        type: "income",
      }),
    );

    expect(updated.name).toBe("Parent Renamed");
    expect(updated.categoryType).toBe("income");

    // The type change must cascade to the descendant within the transaction.
    const reChild = await dataSource.manager.findOneByOrFail(Category, {
      id: child.id,
    });
    expect(reChild.categoryType).toBe("income");
  });

  it("removes a category and clears the default-category reference on payees", async () => {
    const user = await createTestUserDirect(dataSource);
    const category = await createTestCategory(dataSource, user.id, {
      name: "To Delete",
    });
    const payee = await dataSource.manager.save(
      dataSource.manager.create(Payee, {
        userId: user.id,
        name: "Payee With Default",
        defaultCategoryId: category.id,
      }),
    );

    await expect(
      withUserContext(user.id, () => service.remove(user.id, category.id)),
    ).resolves.toBeUndefined();

    // Category gone, and the payee's default reference nulled atomically.
    const reCategory = await dataSource.manager.findOneBy(Category, {
      id: category.id,
    });
    expect(reCategory).toBeNull();

    const rePayee = await dataSource.manager.findOneByOrFail(Payee, {
      id: payee.id,
    });
    expect(rePayee.defaultCategoryId).toBeNull();
  });

  // The reassign locks every candidate row and reads whether any is
  // RECONCILED (`bool_or ... FOR UPDATE`) before its first UPDATE (#2709).
  describe("a reconciled transaction under the strict lock", () => {
    async function seed(lockOn: boolean) {
      const user = await createTestUserDirect(dataSource);
      const from = await createTestCategory(dataSource, user.id, {
        name: "From",
      });
      const to = await createTestCategory(dataSource, user.id, { name: "To" });
      await dataSource.query(
        `INSERT INTO currencies (code, name, symbol, decimal_places)
         VALUES ('USD', 'US Dollar', '$', 2) ON CONFLICT DO NOTHING`,
      );
      await dataSource.query(
        `INSERT INTO user_preferences (user_id, lock_reconciled_transactions)
         VALUES ($1, $2)`,
        [user.id, lockOn],
      );
      const [account] = await dataSource.query(
        `INSERT INTO accounts (user_id, name, account_type, currency_code,
                               current_balance, opening_balance)
         VALUES ($1, 'Chequing', 'CHEQUING', 'USD', 0, 0) RETURNING id`,
        [user.id],
      );
      const [tx] = await dataSource.query(
        `INSERT INTO transactions (user_id, account_id, transaction_date,
                                   amount, currency_code, status, category_id)
         VALUES ($1, $2, '2026-01-15', -10, 'USD', 'RECONCILED', $3)
         RETURNING id`,
        [user.id, account.id, from.id],
      );
      return { user, from, to, txId: tx.id as string };
    }
    const categoryOf = async (txId: string) =>
      (
        await dataSource.query(
          `SELECT category_id FROM transactions WHERE id = $1`,
          [txId],
        )
      )[0].category_id as string;

    it("refuses the reassign with 409 and leaves the row on its category", async () => {
      const { user, from, to, txId } = await seed(true);

      await expect(
        withUserContext(user.id, () =>
          service.reassignTransactions(user.id, from.id, to.id),
        ),
      ).rejects.toMatchObject({ status: 409 });
      expect(await categoryOf(txId)).toBe(from.id);
    });

    it("refuses a delete with reassign and keeps the category", async () => {
      const { user, from, to, txId } = await seed(true);

      await expect(
        withUserContext(user.id, () => service.remove(user.id, from.id, to.id)),
      ).rejects.toMatchObject({ status: 409 });
      expect(await categoryOf(txId)).toBe(from.id);
      expect(
        await dataSource.manager.findOneBy(Category, { id: from.id }),
      ).not.toBeNull();
    });

    it("reassigns when the lock is off", async () => {
      const { user, from, to, txId } = await seed(false);

      await withUserContext(user.id, () =>
        service.reassignTransactions(user.id, from.id, to.id),
      );
      expect(await categoryOf(txId)).toBe(to.id);
    });
  });
});
