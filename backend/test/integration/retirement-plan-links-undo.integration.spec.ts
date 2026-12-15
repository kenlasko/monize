import { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";
import { AccountsModule } from "@/accounts/accounts.module";
import { AccountsService } from "@/accounts/accounts.service";
import {
  ActionHistoryService,
  settlePendingHistoryWrites,
} from "@/action-history/action-history.service";
import { CategoriesModule } from "@/categories/categories.module";
import { CategoriesService } from "@/categories/categories.service";
import { withUserContext } from "@/common/db/with-context";
import { PayeesModule } from "@/payees/payees.module";
import { PayeesService } from "@/payees/payees.service";
import { RetirementPlansModule } from "@/retirement-plans/retirement-plans.module";
import { RetirementPlansService } from "@/retirement-plans/retirement-plans.service";
import { Transaction } from "@/transactions/entities/transaction.entity";
import {
  cleanTables,
  createIntegrationModule,
  createTestUserDirect,
} from "../helpers/integration-setup";
import {
  buildTransaction,
  clockStamps,
  createTestAccount,
  createTestCategory,
  createTestPayee,
} from "../helpers/test-factories";

/**
 * A retirement plan kind's category or payee, and an account's plan
 * memberships, across a delete and its undo and redo, against a real
 * database (docs/specs/retirement-accounts.md 6.2 and 6.4):
 *
 * - a delete with a reassign target moves a kind only onto a target with no
 *   subcategory and no row of its own, where it counts exactly the rows that
 *   moved, and clears it onto any other; the undo restores it either way;
 * - a redo records the links as they are at redo time, so the undo after it
 *   restores a link made after the first undo, not the original snapshot.
 */
describe("retirement plan links across undo and redo (integration)", () => {
  jest.setTimeout(60000);

  let module: TestingModule;
  let db: DataSource;
  let plans: RetirementPlansService;
  let categories: CategoriesService;
  let payees: PayeesService;
  let accounts: AccountsService;
  let history: ActionHistoryService;
  let userId: string;
  let cashId: string;

  const asUser = <T>(fn: () => Promise<T>) => withUserContext(userId, fn);
  const undo = async () => {
    await settlePendingHistoryWrites();
    return asUser(() => history.undo(userId));
  };
  const redo = async () => {
    await settlePendingHistoryWrites();
    return asUser(() => history.redo(userId));
  };

  /** A plan with one kind matching on `matcher`, in no account unless given. */
  const planWithKind = (
    name: string,
    matcher: { categoryId?: string; payeeId?: string },
    accountIds: string[] = [],
  ) =>
    asUser(() =>
      plans.create(userId, {
        name,
        currencyCode: "CAD",
        accounts: accountIds.map((accountId) => ({
          accountId,
          validFrom: "2020-01-01",
        })),
        kinds: [
          {
            name: "Contribution",
            limitIndex: 0,
            matchTransfersIn: false,
            ...matcher,
          },
        ],
      }),
    );
  const kind = async (
    kindId: string,
  ): Promise<{ categoryId: string | null; payeeId: string | null }> => {
    const [row] = await db.query(
      `SELECT category_id AS "categoryId", payee_id AS "payeeId"
         FROM retirement_plan_kinds WHERE id = $1`,
      [kindId],
    );
    return row;
  };
  /**
   * The user's own edit of a kind after an undo, as a plan PATCH would leave
   * it: its old matcher dropped for "any transfer in".
   */
  const retarget = (kindId: string, column: "category_id" | "payee_id") =>
    db.query(
      `UPDATE retirement_plan_kinds
          SET ${column} = NULL, match_transfers_in = true
        WHERE id = $1`,
      [kindId],
    );
  const addTransaction = (categoryId: string, status: string) =>
    db.manager.save(
      db.manager.create(Transaction, {
        ...clockStamps(),
        ...buildTransaction(userId, cashId, {
          transactionDate: "2026-02-10",
          amount: 100,
          currencyCode: "CAD",
          status,
        }),
        categoryId,
      } as Partial<Transaction>),
    );

  beforeAll(async () => {
    module = await createIntegrationModule([
      RetirementPlansModule,
      CategoriesModule,
      PayeesModule,
      AccountsModule,
    ]);
    db = module.get(DataSource);
    plans = module.get(RetirementPlansService);
    categories = module.get(CategoriesService);
    payees = module.get(PayeesService);
    accounts = module.get(AccountsService);
    history = module.get(ActionHistoryService, { strict: false });
  });

  afterAll(async () => {
    await settlePendingHistoryWrites();
    await module.close();
  });

  beforeEach(async () => {
    await settlePendingHistoryWrites();
    await cleanTables(db, [
      "action_history",
      "retirement_plan_limit_years",
      "retirement_plan_years",
      "retirement_plan_kinds",
      "retirement_plan_limits",
      "retirement_plan_accounts",
      "retirement_plans",
      "transactions",
      "accounts",
      "payee_aliases",
      "payees",
      "categories",
      "users",
    ]);
    await db.query(
      `INSERT INTO currencies (code, name, symbol, decimal_places)
       VALUES ('CAD', 'Canadian Dollar', '$', 2) ON CONFLICT DO NOTHING`,
    );
    userId = (await createTestUserDirect(db)).id;
    cashId = (
      await createTestAccount(db, userId, {
        name: "Chequing",
        currencyCode: "CAD",
      })
    ).id;
  });

  describe("a category delete with a reassign target", () => {
    let parentId: string;
    let deletedId: string;
    let kindId: string;

    beforeEach(async () => {
      parentId = (await createTestCategory(db, userId, { name: "Savings" })).id;
      deletedId = (
        await createTestCategory(db, userId, {
          name: "RRSP contribution",
          parentId,
        })
      ).id;
      // One row on the deleted category, which the reassign moves.
      await addTransaction(deletedId, "UNRECONCILED");
      kindId = (await planWithKind("RRSP", { categoryId: deletedId })).kinds[0]
        .id;
    });

    it("moves the kind to an empty leaf, and the undo puts it back", async () => {
      const leaf = await createTestCategory(db, userId, { name: "Pension" });

      await asUser(() => categories.remove(userId, deletedId, leaf.id));
      expect((await kind(kindId)).categoryId).toBe(leaf.id);

      await undo();
      expect((await kind(kindId)).categoryId).toBe(deletedId);

      await redo();
      expect((await kind(kindId)).categoryId).toBe(leaf.id);
    });

    it("moves the kind to its parent when the deleted category was the parent's only subcategory and the parent has no row", async () => {
      await asUser(() => categories.remove(userId, deletedId, parentId));

      expect((await kind(kindId)).categoryId).toBe(parentId);
    });

    it("clears the kind on a parent with another subcategory, and the undo puts it back", async () => {
      await createTestCategory(db, userId, { name: "TFSA", parentId });

      await asUser(() => categories.remove(userId, deletedId, parentId));
      expect((await kind(kindId)).categoryId).toBeNull();

      await undo();
      expect((await kind(kindId)).categoryId).toBe(deletedId);
    });

    it("clears the kind on a sibling with a row of its own, even a VOID one, and the undo puts it back", async () => {
      const sibling = await createTestCategory(db, userId, {
        name: "TFSA",
        parentId,
      });
      await addTransaction(sibling.id, "VOID");

      await asUser(() => categories.remove(userId, deletedId, sibling.id));
      expect((await kind(kindId)).categoryId).toBeNull();
      // The ledger row still moved.
      const [{ n }] = await db.query(
        `SELECT COUNT(*)::int AS n FROM transactions WHERE category_id = $1`,
        [sibling.id],
      );
      expect(n).toBe(2);

      await undo();
      expect((await kind(kindId)).categoryId).toBe(deletedId);

      // The redo decides again, and clears it again.
      await redo();
      expect((await kind(kindId)).categoryId).toBeNull();
    });
  });

  // Undo, then a link made to the restored row, then redo: the redo records
  // the link it removes, so the next undo restores it, and not a link the
  // user changed after the first undo.
  describe("a link made after the undo", () => {
    it("of a payee delete is restored by the undo after the redo, and the stale kind is not", async () => {
      const payeeId = (await createTestPayee(db, userId, { name: "Employer" }))
        .id;
      const firstId = (await planWithKind("Group RRSP", { payeeId })).kinds[0]
        .id;

      await asUser(() => payees.remove(userId, payeeId));
      await undo();
      expect((await kind(firstId)).payeeId).toBe(payeeId);

      await retarget(firstId, "payee_id");
      const secondId = (await planWithKind("Pension", { payeeId })).kinds[0].id;

      await redo();
      expect((await kind(secondId)).payeeId).toBeNull();

      await undo();
      expect((await kind(secondId)).payeeId).toBe(payeeId);
      expect((await kind(firstId)).payeeId).toBeNull();
    });

    it("of a category delete is restored by the undo after the redo, and the stale kind is not", async () => {
      const categoryId = (
        await createTestCategory(db, userId, { name: "RRSP contribution" })
      ).id;
      const firstId = (await planWithKind("RRSP", { categoryId })).kinds[0].id;

      await asUser(() => categories.remove(userId, categoryId));
      await undo();
      expect((await kind(firstId)).categoryId).toBe(categoryId);

      await retarget(firstId, "category_id");
      const secondId = (await planWithKind("Pension", { categoryId })).kinds[0]
        .id;

      await redo();
      expect((await kind(secondId)).categoryId).toBeNull();

      await undo();
      expect((await kind(secondId)).categoryId).toBe(categoryId);
      expect((await kind(firstId)).categoryId).toBeNull();
    });

    it("of an account delete restores the memberships' dates at redo time, not the original ones", async () => {
      const spousalId = (
        await createTestAccount(db, userId, {
          name: "Spousal RRSP",
          currencyCode: "CAD",
        })
      ).id;
      const plan = await asUser(() =>
        plans.create(userId, {
          name: "Spousal",
          currencyCode: "CAD",
          accounts: [
            {
              accountId: spousalId,
              validFrom: "2021-01-01",
              validTo: "2023-12-31",
            },
          ],
        }),
      );
      const memberships = () =>
        db.query(
          `SELECT plan_id AS "planId",
                  TO_CHAR(valid_from, 'YYYY-MM-DD') AS "validFrom",
                  TO_CHAR(valid_to, 'YYYY-MM-DD') AS "validTo"
             FROM retirement_plan_accounts WHERE account_id = $1`,
          [spousalId],
        );

      await asUser(() => accounts.delete(userId, spousalId));
      await undo();
      await asUser(() =>
        plans.update(userId, plan.id, {
          accounts: [
            {
              accountId: spousalId,
              validFrom: "2022-06-01",
              validTo: "2024-12-31",
            },
          ],
        }),
      );

      await redo();
      expect(await memberships()).toEqual([]);

      await undo();
      expect(await memberships()).toEqual([
        { planId: plan.id, validFrom: "2022-06-01", validTo: "2024-12-31" },
      ]);
    });
  });
});
