import { ForbiddenException } from "@nestjs/common";
import { DataSource } from "typeorm";
import { settlePendingHistoryWrites } from "@/action-history/action-history.service";
import { CategoriesModule } from "@/categories/categories.module";
import { CategoriesService } from "@/categories/categories.service";
import { withDelegateContext, withUserContext } from "@/common/db/with-context";
import { PayeesModule } from "@/payees/payees.module";
import { PayeesService } from "@/payees/payees.service";
import { TaxFormsController } from "@/tax-forms/tax-forms.controller";
import { TaxFormLinesController } from "@/tax-forms/tax-form-lines.controller";
import { TaxFormsModule } from "@/tax-forms/tax-forms.module";
import { TaxFormsService } from "@/tax-forms/tax-forms.service";
import { TaxFormLinesService } from "@/tax-forms/tax-form-lines.service";
import {
  cleanTables,
  createEnforcedIntegrationModule,
  createTestUserDirect,
  EnforcedIntegrationHarness,
} from "../helpers/integration-setup";

/**
 * A delegate's delete of what the owner's retirement plans use
 * (docs/specs/retirement-accounts.md decision 13 and section 6.4), against a
 * real PostgreSQL enforcing RLS, as the runtime role in a real delegate
 * context (`withDelegateContext`: the owner's ledger, the delegate's login).
 *
 * Plans are owner-only, so a delegate may not clear (or learn of) a kind's
 * category, payee, tax form or line: each delete is refused (403) while a kind
 * names the row, with nothing written, and goes through when none does. The
 * owner's delete still clears the kind. The tax form lists give the delegate
 * no kind count. What a mocked manager cannot show and this does: that the
 * delegate's own scope sees the owner's kinds to count them, and that the
 * refused delete left every row as it was.
 */
describe("A delegate's delete of what a retirement plan uses (integration)", () => {
  jest.setTimeout(120000);

  let harness: EnforcedIntegrationHarness;
  /** The table owner: seeds and inspects, never the connection under test. */
  let db: DataSource;
  let categories: CategoriesService;
  let payees: PayeesService;
  let forms: TaxFormsService;
  let lines: TaxFormLinesService;
  let formsController: TaxFormsController;
  let linesController: TaxFormLinesController;

  let ownerId: string;
  let delegateId: string;
  let kindId: string;
  let usedCategoryId: string;
  let freeCategoryId: string;
  let usedPayeeId: string;
  let freePayeeId: string;
  let usedFormId: string;
  let usedLineId: string;
  let freeFormId: string;
  let freeLineId: string;

  const asDelegate = <T>(fn: () => Promise<T>) =>
    withDelegateContext(ownerId, delegateId, fn);
  const asOwner = <T>(fn: () => Promise<T>) => withUserContext(ownerId, fn);
  const delegateReq = () => ({
    user: { id: ownerId, realUserId: delegateId },
  });
  const ownerReq = () => ({ user: { id: ownerId, realUserId: ownerId } });

  const insert = async (sql: string, params: unknown[]): Promise<string> => {
    const [row] = await db.query(`${sql} RETURNING id`, params);
    return row.id;
  };
  const kind = async () => {
    const [row] = await db.query(
      `SELECT category_id AS "categoryId", payee_id AS "payeeId",
              tax_form_id AS "formId", tax_form_line_id AS "lineId"
         FROM retirement_plan_kinds WHERE id = $1`,
      [kindId],
    );
    return row;
  };
  const exists = async (table: string, id: string): Promise<boolean> => {
    const [{ n }] = await db.query(
      `SELECT COUNT(*)::int AS n FROM ${table} WHERE id = $1`,
      [id],
    );
    return n === 1;
  };
  const refusal = (promise: Promise<unknown>) =>
    promise.then(
      () => {
        throw new Error("expected the delete to be refused");
      },
      (e: unknown) => e,
    );

  beforeAll(async () => {
    harness = await createEnforcedIntegrationModule([
      CategoriesModule,
      PayeesModule,
      TaxFormsModule,
    ]);
    db = harness.owner;
    categories = harness.module.get(CategoriesService);
    payees = harness.module.get(PayeesService);
    forms = harness.module.get(TaxFormsService);
    lines = harness.module.get(TaxFormLinesService);
    formsController = harness.module.get(TaxFormsController);
    linesController = harness.module.get(TaxFormLinesController);
  });

  afterAll(async () => {
    await settlePendingHistoryWrites();
    await harness.close();
  });

  beforeEach(async () => {
    await settlePendingHistoryWrites();
    await cleanTables(db, [
      "action_history",
      "account_delegate_grants",
      "account_delegates",
      "retirement_plan_kinds",
      "retirement_plans",
      "category_tax_lines",
      "payees",
      "categories",
      "tax_form_lines",
      "tax_forms",
      "users",
    ]);
    await db.query(
      `INSERT INTO currencies (code, name, symbol, decimal_places)
       VALUES ('CAD', 'Canadian Dollar', '$', 2) ON CONFLICT DO NOTHING`,
    );
    ownerId = (await createTestUserDirect(db)).id;
    delegateId = (await createTestUserDirect(db)).id;
    await db.query(
      `INSERT INTO account_delegates (owner_user_id, delegate_user_id, status)
       VALUES ($1, $2, 'active')`,
      [ownerId, delegateId],
    );
    usedCategoryId = await insert(
      `INSERT INTO categories (user_id, name) VALUES ($1, 'RRSP contribution')`,
      [ownerId],
    );
    freeCategoryId = await insert(
      `INSERT INTO categories (user_id, name) VALUES ($1, 'Hobbies')`,
      [ownerId],
    );
    usedPayeeId = await insert(
      `INSERT INTO payees (user_id, name) VALUES ($1, 'Plan trustee')`,
      [ownerId],
    );
    freePayeeId = await insert(
      `INSERT INTO payees (user_id, name) VALUES ($1, 'Corner shop')`,
      [ownerId],
    );
    usedFormId = await insert(
      `INSERT INTO tax_forms (user_id, name) VALUES ($1, 'T1')`,
      [ownerId],
    );
    usedLineId = await insert(
      `INSERT INTO tax_form_lines (user_id, tax_form_id, name, line_number)
       VALUES ($1, $2, 'RRSP deduction', '20800')`,
      [ownerId, usedFormId],
    );
    freeFormId = await insert(
      `INSERT INTO tax_forms (user_id, name) VALUES ($1, 'Schedule A')`,
      [ownerId],
    );
    freeLineId = await insert(
      `INSERT INTO tax_form_lines (user_id, tax_form_id, name)
       VALUES ($1, $2, 'Charity')`,
      [ownerId, freeFormId],
    );
    const planId = await insert(
      `INSERT INTO retirement_plans (user_id, name, currency_code)
       VALUES ($1, 'RRSP', 'CAD')`,
      [ownerId],
    );
    kindId = await insert(
      `INSERT INTO retirement_plan_kinds
         (user_id, plan_id, name, category_id, payee_id, tax_treatment,
          tax_form_id, tax_form_line_id)
       VALUES ($1, $2, 'Personal', $3, $4, 'DEDUCTIBLE', $5, $6)`,
      [ownerId, planId, usedCategoryId, usedPayeeId, usedFormId, usedLineId],
    );
  });

  it("refuses a delegate's category delete while a kind names it, writing nothing", async () => {
    const error = await refusal(
      asDelegate(() =>
        categories.remove(ownerId, usedCategoryId, undefined, {
          byDelegate: true,
        }),
      ),
    );
    expect(error).toBeInstanceOf(ForbiddenException);
    expect(await exists("categories", usedCategoryId)).toBe(true);
    expect(await kind()).toMatchObject({ categoryId: usedCategoryId });
  });

  it("refuses a delegate's payee delete while a kind names it, writing nothing", async () => {
    const error = await refusal(
      asDelegate(() =>
        payees.remove(ownerId, usedPayeeId, { byDelegate: true }),
      ),
    );
    expect(error).toBeInstanceOf(ForbiddenException);
    expect(await exists("payees", usedPayeeId)).toBe(true);
    expect(await kind()).toMatchObject({ payeeId: usedPayeeId });
  });

  it("refuses a delegate's form and line deletes while a kind names them, even with clearReferences", async () => {
    const formError = await refusal(
      asDelegate(() => forms.remove(ownerId, usedFormId, true, {}, true)),
    );
    expect(formError).toBeInstanceOf(ForbiddenException);
    const lineError = await refusal(
      asDelegate(() =>
        lines.remove(ownerId, usedFormId, usedLineId, true, {}, true),
      ),
    );
    expect(lineError).toBeInstanceOf(ForbiddenException);
    expect((lineError as Error).message).not.toMatch(/\d/);
    expect(await exists("tax_forms", usedFormId)).toBe(true);
    expect(await exists("tax_form_lines", usedLineId)).toBe(true);
    expect(await kind()).toMatchObject({
      formId: usedFormId,
      lineId: usedLineId,
    });
  });

  it("refuses through the controllers an acting delegate reaches", async () => {
    const error = await refusal(
      asDelegate(() =>
        formsController.remove(delegateReq(), usedFormId, {
          clearReferences: true,
        }),
      ),
    );
    expect(error).toBeInstanceOf(ForbiddenException);
    expect(await exists("tax_forms", usedFormId)).toBe(true);
  });

  it("lets a delegate delete what no kind names, answering no kind count", async () => {
    await asDelegate(() =>
      categories.remove(ownerId, freeCategoryId, undefined, {
        byDelegate: true,
      }),
    );
    await asDelegate(() =>
      payees.remove(ownerId, freePayeeId, { byDelegate: true }),
    );
    const lineResult = await asDelegate(() =>
      linesController.remove(delegateReq(), freeFormId, freeLineId, {}),
    );
    expect(lineResult).toEqual({ categoriesCleared: 0 });
    const formResult = await asDelegate(() =>
      formsController.remove(delegateReq(), freeFormId, {}),
    );
    expect(formResult).toEqual({ categoriesCleared: 0 });
    expect(await exists("categories", freeCategoryId)).toBe(false);
    expect(await exists("payees", freePayeeId)).toBe(false);
    expect(await exists("tax_form_lines", freeLineId)).toBe(false);
    expect(await exists("tax_forms", freeFormId)).toBe(false);
  });

  it("leaves the owner's deletes as they were: each clears the kind's reference", async () => {
    await asOwner(() => categories.remove(ownerId, usedCategoryId));
    await asOwner(() => payees.remove(ownerId, usedPayeeId));
    await expect(
      asOwner(() =>
        lines.remove(ownerId, usedFormId, usedLineId, true, {
          expectedRetirementKinds: 1,
        }),
      ),
    ).resolves.toEqual({ categoriesCleared: 0, retirementKindsCleared: 1 });
    expect(await kind()).toEqual({
      categoryId: null,
      payeeId: null,
      formId: usedFormId,
      lineId: null,
    });
  });

  it("gives the kind counts in the tax form lists to the owner and never to a delegate", async () => {
    const owned = await asOwner(() => formsController.findAll(ownerReq(), {}));
    const ownedT1 = owned.find((f) => f.id === usedFormId);
    expect(ownedT1).toMatchObject({ retirementKindCount: 1 });
    expect(ownedT1?.lines[0]).toMatchObject({ retirementKindCount: 1 });

    const seen = await asDelegate(() =>
      formsController.findAll(delegateReq(), {}),
    );
    const seenT1 = seen.find((f) => f.id === usedFormId);
    expect(seenT1).toBeDefined();
    expect(seenT1).not.toHaveProperty("retirementKindCount");
    expect(seenT1?.lines[0]).not.toHaveProperty("retirementKindCount");

    const seenLines = await asDelegate(() =>
      linesController.findAll(delegateReq(), usedFormId),
    );
    expect(seenLines).toHaveLength(1);
    expect(seenLines[0]).not.toHaveProperty("retirementKindCount");
    const ownedLines = await asOwner(() =>
      linesController.findAll(ownerReq(), usedFormId),
    );
    expect(ownedLines[0]).toMatchObject({ retirementKindCount: 1 });
  });
});
