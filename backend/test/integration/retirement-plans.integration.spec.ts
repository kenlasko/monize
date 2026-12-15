import { ConflictException, NotFoundException } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";
import { AccountsModule } from "@/accounts/accounts.module";
import { AccountsService } from "@/accounts/accounts.service";
import {
  Account,
  AccountSubType,
  AccountType,
} from "@/accounts/entities/account.entity";
import {
  ActionHistoryService,
  settlePendingHistoryWrites,
} from "@/action-history/action-history.service";
import { CategoriesModule } from "@/categories/categories.module";
import { CategoriesService } from "@/categories/categories.service";
import { withUserContext } from "@/common/db/with-context";
import { createGlobalValidationPipe } from "@/common/pipes/global-validation.pipe";
import { ParseLowercaseUUIDPipe } from "@/common/pipes/parse-lowercase-uuid.pipe";
import { PayeesModule } from "@/payees/payees.module";
import { PayeesService } from "@/payees/payees.service";
import {
  CreateRetirementPlanDto,
  UpdateRetirementPlanDto,
} from "@/retirement-plans/dto/retirement-plan.dto";
import { PutRetirementPlanYearDto } from "@/retirement-plans/dto/retirement-plan-year.dto";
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
import { holdLock, raceTwo, waitForLockWaiters } from "../helpers/race";

/**
 * Retirement plan CRUD against a real database (docs/specs/retirement-accounts.md
 * section 6.7; docs/future-plans/retirement-accounts.md, "What should be
 * observed", phase 1): the investment pair, a year's own deadline and RA-3,
 * the account overlap across plans (RA-2) refused with no row written, on
 * one connection and on two racing ones, and a deleted category clearing a
 * kind's matcher with no ledger row changed.
 */
describe("retirement plans (integration)", () => {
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
  let brokerageId: string;
  let rrspCategoryId: string;

  const asUser = <T>(fn: () => Promise<T>) => withUserContext(userId, fn);

  const createRrsp = () =>
    asUser(() =>
      plans.create(userId, {
        name: "Ken's RRSP",
        holderName: "Ken",
        currencyCode: "CAD",
        deadlineMonth: 3,
        deadlineDay: 1,
        deadlineYearOffset: 1,
        // Only the cash half: the brokerage half comes with it.
        accounts: [{ accountId: cashId, validFrom: "2020-01-01" }],
        kinds: [
          {
            name: "Personal",
            limitIndex: 0,
            categoryId: rrspCategoryId,
            matchTransfersIn: false,
            taxTreatment: "DEDUCTIBLE",
          },
        ],
      }),
    );

  const count = async (table: string): Promise<number> => {
    const [{ n }] = await db.query(`SELECT COUNT(*)::int AS n FROM ${table}`);
    return n;
  };

  /** Every ledger row, as stored, so a plan write can be shown to change none. */
  const ledger = () =>
    db.query(
      `SELECT id, account_id, category_id, payee_id, amount::text,
              TO_CHAR(transaction_date, 'YYYY-MM-DD') AS date, status,
              updated_at
         FROM transactions ORDER BY id`,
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
    const cash = await createTestAccount(db, userId, {
      name: "RRSP - Cash",
      currencyCode: "CAD",
    });
    const brokerage = await createTestAccount(db, userId, {
      name: "RRSP - Brokerage",
      currencyCode: "CAD",
    });
    cashId = cash.id;
    brokerageId = brokerage.id;
    await db.manager.update(Account, cashId, {
      accountType: AccountType.INVESTMENT,
      accountSubType: AccountSubType.INVESTMENT_CASH,
      linkedAccountId: brokerageId,
    });
    await db.manager.update(Account, brokerageId, {
      accountType: AccountType.INVESTMENT,
      accountSubType: AccountSubType.INVESTMENT_BROKERAGE,
      linkedAccountId: cashId,
    });
    rrspCategoryId = (
      await createTestCategory(db, userId, { name: "RRSP contribution" })
    ).id;
    // A contribution already in the ledger, which no plan write may touch.
    await db.manager.save(
      db.manager.create(Transaction, {
        ...clockStamps(),
        ...buildTransaction(userId, cashId, {
          transactionDate: "2026-02-10",
          amount: 5000,
          currencyCode: "CAD",
        }),
      } as Partial<Transaction>),
    );
  });

  it("stores both halves of the pair, takes the 2025 deadline 2026-03-02, and refuses a 2026 deadline on or before it", async () => {
    const before = await ledger();
    const plan = await createRrsp();

    const stored = await db.query(
      `SELECT account_id AS "accountId",
              TO_CHAR(valid_from, 'YYYY-MM-DD') AS "validFrom", valid_to AS "validTo"
         FROM retirement_plan_accounts WHERE plan_id = $1 ORDER BY account_id`,
      [plan.id],
    );
    expect(stored).toEqual(
      [cashId, brokerageId].sort().map((accountId) => ({
        accountId,
        validFrom: "2020-01-01",
        validTo: null,
      })),
    );
    expect(plan.limits.map((l) => l.name)).toEqual(["Contribution limit"]);
    expect(plan.kinds[0].limitId).toBe(plan.limits[0].id);

    const limitId = plan.limits[0].id;
    const withYear = await asUser(() =>
      plans.putYear(userId, plan.id, 2025, {
        deadline: "2026-03-02",
        limits: [{ limitId, amount: 32490 }],
      }),
    );
    expect(withYear.years).toEqual([{ taxYear: 2025, deadline: "2026-03-02" }]);
    expect(withYear.limits[0].years).toEqual([
      { taxYear: 2025, amount: 32490 },
    ]);

    for (const deadline of ["2026-03-02", "2026-02-27"]) {
      await expect(
        asUser(() =>
          plans.putYear(userId, plan.id, 2026, {
            deadline,
            limits: [{ limitId, amount: 18400 }],
          }),
        ),
      ).rejects.toBeInstanceOf(ConflictException);
    }
    expect(await count("retirement_plan_years")).toBe(1);
    expect(
      await db.query(
        `SELECT tax_year AS "taxYear" FROM retirement_plan_limit_years`,
      ),
    ).toEqual([{ taxYear: 2025 }]);
    expect(await ledger()).toEqual(before);
  });

  it("refuses a second plan naming the other half of the pair over overlapping dates, writing nothing", async () => {
    await createRrsp();
    const rows = {
      plans: await count("retirement_plans"),
      accounts: await count("retirement_plan_accounts"),
      limits: await count("retirement_plan_limits"),
      kinds: await count("retirement_plan_kinds"),
    };

    await expect(
      asUser(() =>
        plans.create(userId, {
          name: "Spousal RRSP",
          currencyCode: "CAD",
          accounts: [{ accountId: brokerageId, validFrom: "2024-01-01" }],
        }),
      ),
    ).rejects.toBeInstanceOf(ConflictException);

    expect({
      plans: await count("retirement_plans"),
      accounts: await count("retirement_plan_accounts"),
      limits: await count("retirement_plan_limits"),
      kinds: await count("retirement_plan_kinds"),
    }).toEqual(rows);
  });

  it("lets only one of two concurrent plans naming the same account commit (RA-2 under the owner lock)", async () => {
    const createAs = (name: string, accountId: string) =>
      asUser(() =>
        plans.create(userId, {
          name,
          currencyCode: "CAD",
          accounts: [{ accountId, validFrom: "2024-01-01" }],
        }),
      );

    // The gate holds the user row, so the first plan insert (its foreign key
    // takes KEY SHARE on it) parks one racer after its overlap check. With the
    // owner lock the other racer parks on that lock, before its check; without
    // it, both would pass the check on an empty table and both commit.
    const outcome = await raceTwo(
      db,
      () => createAs("Plan A", cashId),
      () => createAs("Plan B", brokerageId),
      {
        gate: {
          sql: "SELECT 1 FROM users WHERE id = $1 FOR UPDATE",
          params: [userId],
          parked: 2,
        },
      },
    );

    expect(outcome.fulfilled).toBe(1);
    expect(outcome.reasons).toHaveLength(1);
    expect(outcome.reasons[0]).toBeInstanceOf(ConflictException);
    expect(await count("retirement_plans")).toBe(1);
    expect(await count("retirement_plan_accounts")).toBe(2);
  });

  it("clears a kind's category when the category is deleted, leaving the kind and the ledger as they were", async () => {
    const plan = await createRrsp();
    const before = await ledger();

    await asUser(() => categories.remove(userId, rrspCategoryId));

    const [kind] = await db.query(
      `SELECT id, name, category_id AS "categoryId", limit_id AS "limitId",
              tax_treatment AS "taxTreatment"
         FROM retirement_plan_kinds WHERE plan_id = $1`,
      [plan.id],
    );
    expect(kind).toEqual({
      id: plan.kinds[0].id,
      name: "Personal",
      categoryId: null,
      limitId: plan.limits[0].id,
      taxTreatment: "DEDUCTIBLE",
    });
    expect(await ledger()).toEqual(before);
  });

  describe("a category delete with a reassign target", () => {
    const kindCategory = async (planId: string): Promise<string | null> => {
      const [kind] = await db.query(
        `SELECT category_id AS "categoryId" FROM retirement_plan_kinds
          WHERE plan_id = $1`,
        [planId],
      );
      return kind.categoryId;
    };

    it("moves the kind to the target category", async () => {
      const plan = await createRrsp();
      const target = await createTestCategory(db, userId, {
        name: "RRSP merged",
      });

      await asUser(() => categories.remove(userId, rrspCategoryId, target.id));

      expect(await kindCategory(plan.id)).toBe(target.id);
    });

    it("clears the kind's category on uncategorized", async () => {
      const plan = await createRrsp();

      await asUser(() =>
        categories.remove(userId, rrspCategoryId, "uncategorized"),
      );

      expect(await kindCategory(plan.id)).toBeNull();
    });
  });

  // The delete's undo entry lists the kinds it moved or cleared, so the undo
  // names the restored category again and the redo repeats the delete.
  describe("undo and redo of a category delete", () => {
    const kindCategory = async (planId: string): Promise<string | null> => {
      const [kind] = await db.query(
        `SELECT category_id AS "categoryId" FROM retirement_plan_kinds
          WHERE plan_id = $1`,
        [planId],
      );
      return kind.categoryId;
    };
    const undo = async () => {
      await settlePendingHistoryWrites();
      return asUser(() => history.undo(userId));
    };
    const redo = async () => {
      await settlePendingHistoryWrites();
      return asUser(() => history.redo(userId));
    };

    it("with a reassign target: undo puts the kind back on the restored category, redo moves it to the target again", async () => {
      const plan = await createRrsp();
      const target = await createTestCategory(db, userId, {
        name: "RRSP merged",
      });

      await asUser(() => categories.remove(userId, rrspCategoryId, target.id));
      expect(await kindCategory(plan.id)).toBe(target.id);

      await undo();
      expect(await kindCategory(plan.id)).toBe(rrspCategoryId);

      await redo();
      expect(await kindCategory(plan.id)).toBe(target.id);
    });

    it("plain: undo puts the cleared kind back on the restored category, redo clears it again", async () => {
      const plan = await createRrsp();
      const before = await ledger();

      await asUser(() => categories.remove(userId, rrspCategoryId));
      expect(await kindCategory(plan.id)).toBeNull();

      await undo();
      expect(await kindCategory(plan.id)).toBe(rrspCategoryId);

      await redo();
      expect(await kindCategory(plan.id)).toBeNull();
      expect(await ledger()).toEqual(before);
    });
  });

  // assertKindsValid reads the category FOR KEY SHARE: a delete that arrives
  // after the check waits for the plan's commit instead of committing between
  // the check and the kind's insert, whose foreign key would then fail (500).
  it("makes a category delete wait for a plan write that checked the category, rather than failing its insert", async () => {
    // The gate holds the user row: the plan's insert (its foreign key takes
    // KEY SHARE on it) parks after every check.
    const gate = await holdLock(
      db,
      "SELECT 1 FROM users WHERE id = $1 FOR UPDATE",
      [userId],
    );
    let writing: Promise<unknown> | undefined;
    let deleting: Promise<unknown> | undefined;
    try {
      writing = createRrsp();
      writing.catch(() => undefined);
      await waitForLockWaiters(db, 1);
      let deleted = false;
      deleting = asUser(() => categories.remove(userId, rrspCategoryId));
      deleting
        .finally(() => {
          deleted = true;
        })
        .catch(() => undefined);
      // The delete parks on the category's key-share lock (or, without it,
      // commits and its history write parks on the gate).
      await waitForLockWaiters(db, 2, { stop: () => deleted });
    } finally {
      await gate.release();
    }
    const [wrote, deletedOutcome] = await Promise.allSettled([
      writing,
      deleting,
    ]);

    expect(wrote.status).toBe("fulfilled");
    expect(deletedOutcome.status).toBe("fulfilled");
    const [kind] = await db.query(
      `SELECT category_id AS "categoryId" FROM retirement_plan_kinds`,
    );
    // The plan committed first; the delete then cleared the kind.
    expect(kind).toEqual({ categoryId: null });
  });

  it("refuses a kind naming a category deleted while the write waited, with the translated 404", async () => {
    // The gate is the delete itself, uncommitted: the plan's key-share read
    // waits for it and then finds no row. Without that read the unlocked
    // check saw the row and the kind's foreign key failed after the commit.
    const gate = await holdLock(db, "DELETE FROM categories WHERE id = $1", [
      rrspCategoryId,
    ]);
    let writing: Promise<unknown> | undefined;
    try {
      writing = createRrsp();
      writing.catch(() => undefined);
      await waitForLockWaiters(db, 1);
    } finally {
      await gate.release();
    }
    await expect(writing).rejects.toBeInstanceOf(NotFoundException);
    expect(await count("retirement_plans")).toBe(0);
  });

  describe("a kind on a payee", () => {
    let employerId: string;
    let survivorId: string;

    beforeEach(async () => {
      employerId = (await createTestPayee(db, userId, { name: "Employer" })).id;
      survivorId = (await createTestPayee(db, userId, { name: "Employer Inc" }))
        .id;
    });

    const createWithPayeeKind = () =>
      asUser(() =>
        plans.create(userId, {
          name: "Group RRSP",
          currencyCode: "CAD",
          accounts: [{ accountId: cashId, validFrom: "2020-01-01" }],
          kinds: [
            {
              name: "Employer match",
              limitIndex: 0,
              payeeId: employerId,
              matchTransfersIn: false,
            },
          ],
        }),
      );
    const kindPayee = async (): Promise<string | null> => {
      const [kind] = await db.query(
        `SELECT payee_id AS "payeeId" FROM retirement_plan_kinds`,
      );
      return kind.payeeId;
    };

    // lockMergedPayees: the merge row-locks its source before its first
    // UPDATE. Without it the UPDATE passes over the kind the plan write has
    // not committed yet, and the source's delete then clears the kind by
    // ON DELETE SET NULL.
    it("moves a kind a concurrent plan write adds on the merge's source to the survivor", async () => {
      // The gate holds the user row: the plan's insert (its foreign key
      // takes KEY SHARE on it) parks after every check, holding the source
      // payee FOR KEY SHARE.
      const gate = await holdLock(
        db,
        "SELECT 1 FROM users WHERE id = $1 FOR UPDATE",
        [userId],
      );
      let writing: Promise<unknown> | undefined;
      let merging: Promise<unknown> | undefined;
      try {
        writing = createWithPayeeKind();
        writing.catch(() => undefined);
        await waitForLockWaiters(db, 1);
        let merged = false;
        merging = asUser(() =>
          payees.mergePayees(userId, {
            targetPayeeId: survivorId,
            sourcePayeeId: employerId,
            addAsAlias: false,
          }),
        );
        merging
          .finally(() => {
            merged = true;
          })
          .catch(() => undefined);
        // The merge parks on the source's key-share lock.
        await waitForLockWaiters(db, 2, { stop: () => merged });
      } finally {
        await gate.release();
      }
      const [wrote, mergedOutcome] = await Promise.allSettled([
        writing,
        merging,
      ]);

      expect(wrote.status).toBe("fulfilled");
      expect(mergedOutcome.status).toBe("fulfilled");
      expect(await kindPayee()).toBe(survivorId);
      expect(await count("payees")).toBe(1);
    });

    // A plain delete clears the kind's payee itself and records it, so the
    // undo puts the kind back on the restored payee and the redo clears it
    // again.
    it("undo of a payee delete puts the kind back on the restored payee, redo clears it again", async () => {
      await createWithPayeeKind();
      const before = await ledger();

      await asUser(() => payees.remove(userId, employerId));
      expect(await kindPayee()).toBeNull();

      await settlePendingHistoryWrites();
      await asUser(() => history.undo(userId));
      expect(await kindPayee()).toBe(employerId);

      await settlePendingHistoryWrites();
      await asUser(() => history.redo(userId));
      expect(await kindPayee()).toBeNull();
      expect(await ledger()).toEqual(before);
    });
  });

  // The DTOs accept an uppercase UUID and PostgreSQL matches it, but the
  // service compares the ids it was sent with the lowercase ids it reads
  // back: the request pipes hand it every id in lower case.
  it("accepts uppercase account, category, limit and plan ids through the request pipes", async () => {
    const pipe = createGlobalValidationPipe();
    const body = <T>(metatype: new () => T, value: object) =>
      pipe.transform(value, { type: "body", metatype }) as Promise<T>;
    const param = (id: string) =>
      new ParseLowercaseUUIDPipe().transform(id.toUpperCase(), {
        type: "param",
        data: "id",
      });

    const created = await body(CreateRetirementPlanDto, {
      name: "Ken's RRSP",
      currencyCode: "CAD",
      accounts: [{ accountId: cashId.toUpperCase(), validFrom: "2020-01-01" }],
      kinds: [
        {
          name: "Personal",
          limitIndex: 0,
          categoryId: rrspCategoryId.toUpperCase(),
          matchTransfersIn: false,
        },
      ],
    });
    const plan = await asUser(() => plans.create(userId, created));
    expect(plan.kinds[0].categoryId).toBe(rrspCategoryId);
    const limitId = plan.limits[0].id;

    const patch = await body(UpdateRetirementPlanDto, {
      accounts: [
        { accountId: brokerageId.toUpperCase(), validFrom: "2021-01-01" },
      ],
      limits: [{ id: limitId.toUpperCase(), name: "Room", roomMode: "TOTAL" }],
    });
    const updated = await asUser(async () =>
      plans.update(userId, await param(plan.id), patch),
    );
    expect(updated.limits.map((l) => [l.id, l.name])).toEqual([
      [limitId, "Room"],
    ]);

    const year = await body(PutRetirementPlanYearDto, {
      deadline: "2026-03-02",
      limits: [{ limitId: limitId.toUpperCase(), amount: 32490 }],
    });
    const withYear = await asUser(async () =>
      plans.putYear(userId, await param(plan.id), 2025, year),
    );
    expect(withYear.limits[0].years).toEqual([
      { taxYear: 2025, amount: 32490 },
    ]);
  });

  // The memberships go with the account (ON DELETE CASCADE); the delete
  // records them and its undo puts them back (spec 6.2).
  describe("undo and redo of an account delete", () => {
    let spousalId: string;
    let planId: string;

    const memberships = () =>
      db.query(
        `SELECT id, plan_id AS "planId",
                TO_CHAR(valid_from, 'YYYY-MM-DD') AS "validFrom",
                TO_CHAR(valid_to, 'YYYY-MM-DD') AS "validTo"
           FROM retirement_plan_accounts WHERE account_id = $1`,
        [spousalId],
      );
    const undo = async () => {
      await settlePendingHistoryWrites();
      return asUser(() => history.undo(userId));
    };

    beforeEach(async () => {
      // An account with no ledger row, so its delete is not refused.
      spousalId = (
        await createTestAccount(db, userId, {
          name: "Spousal RRSP",
          currencyCode: "CAD",
        })
      ).id;
      planId = (
        await asUser(() =>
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
        )
      ).id;
    });

    it("undo puts the membership back with its id and dates, redo removes it again, and a second undo restores it", async () => {
      const stored = await memberships();
      expect(stored).toEqual([
        {
          id: expect.any(String),
          planId,
          validFrom: "2021-01-01",
          validTo: "2023-12-31",
        },
      ]);

      await asUser(() => accounts.delete(userId, spousalId));
      expect(await memberships()).toEqual([]);

      await undo();
      expect(await memberships()).toEqual(stored);

      await settlePendingHistoryWrites();
      await asUser(() => history.redo(userId));
      expect(await memberships()).toEqual([]);

      await undo();
      expect(await memberships()).toEqual(stored);
    });

    it("undo restores the account but no membership in a plan deleted since", async () => {
      await asUser(() => accounts.delete(userId, spousalId));
      await asUser(() => plans.remove(userId, planId));

      await undo();

      expect(await count("retirement_plans")).toBe(0);
      expect(await memberships()).toEqual([]);
      const [account] = await db.query(
        "SELECT id FROM accounts WHERE id = $1",
        [spousalId],
      );
      expect(account).toEqual({ id: spousalId });
    });
  });

  // assertKnownCurrency reads the currency FOR KEY SHARE: a create that
  // arrives while a delete of the code is uncommitted waits for it and finds
  // no row (the translated 404). The unlocked read saw the row; against
  // database/schema.sql the plan's foreign key then failed after the delete
  // committed (a 500), and in this synchronize-built schema, which has no
  // currency foreign key on the plan, the plan committed naming a deleted code.
  it("refuses a plan in a currency deleted while the write waited, with the translated 404", async () => {
    await db.query(
      `INSERT INTO currencies (code, name, symbol, decimal_places)
       VALUES ('NZD', 'New Zealand Dollar', '$', 2) ON CONFLICT DO NOTHING`,
    );
    const gate = await holdLock(db, "DELETE FROM currencies WHERE code = $1", [
      "NZD",
    ]);
    let writing: Promise<unknown> | undefined;
    try {
      writing = asUser(() =>
        plans.create(userId, { name: "Kiwi", currencyCode: "NZD" }),
      );
      writing.catch(() => undefined);
      await waitForLockWaiters(db, 1);
    } finally {
      await gate.release();
    }
    await expect(writing).rejects.toBeInstanceOf(NotFoundException);
    expect(await count("retirement_plans")).toBe(0);
  });

  it("deletes a plan with everything under it and no ledger row", async () => {
    const plan = await createRrsp();
    await asUser(() =>
      plans.putYear(userId, plan.id, 2025, {
        deadline: "2026-03-02",
        limits: [{ limitId: plan.limits[0].id, amount: 32490 }],
      }),
    );
    const before = await ledger();

    await asUser(() => plans.remove(userId, plan.id));

    for (const table of [
      "retirement_plans",
      "retirement_plan_accounts",
      "retirement_plan_limits",
      "retirement_plan_kinds",
      "retirement_plan_years",
      "retirement_plan_limit_years",
    ]) {
      expect(await count(table)).toBe(0);
    }
    expect(await ledger()).toEqual(before);
  });
});
