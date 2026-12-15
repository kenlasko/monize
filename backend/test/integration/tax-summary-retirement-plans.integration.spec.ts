import { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";
import { settlePendingHistoryWrites } from "@/action-history/action-history.service";
import { BuiltInReportsModule } from "@/built-in-reports/built-in-reports.module";
import type {
  TaxSummaryPlan,
  TaxSummaryResponse,
} from "@/built-in-reports/dto/tax-summary.dto";
import { TaxRecurringReportsService } from "@/built-in-reports/tax-recurring-reports.service";
import { CategoriesModule } from "@/categories/categories.module";
import { withUserContext } from "@/common/db/with-context";
import { RetirementPlansModule } from "@/retirement-plans/retirement-plans.module";
import { RetirementPlansService } from "@/retirement-plans/retirement-plans.service";
import { TransactionsModule } from "@/transactions/transactions.module";
import { TransactionsService } from "@/transactions/transactions.service";
import {
  cleanTables,
  createIntegrationModule,
  createTestUserDirect,
} from "../helpers/integration-setup";
import { createTestAccount } from "../helpers/test-factories";

/**
 * The Tax Summary over the real reads when a retirement plan counts the rows
 * (docs/specs/retirement-accounts.md section 8, truth table E row for row,
 * and the section 10 example): Ken's RRSP with the deadlines of table A, one
 * DEDUCTIBLE kind on T1 line 20800, and a category DEDUCTIBLE on the same
 * line. A row the kind counts is in its plan year's node and in no category,
 * whichever of the three transfer shapes it has (INV-RETIRE-005), and the
 * page reads the same figure (INV-RETIRE-004).
 */
describe("Tax Summary with retirement plans (integration)", () => {
  jest.setTimeout(90000);

  let module: TestingModule;
  let db: DataSource;
  let transactions: TransactionsService;
  let plans: RetirementPlansService;
  let reports: TaxRecurringReportsService;

  let userId: string;
  let chequing: string;
  let rrspAccount: string;
  let usdRrsp: string;
  let otherRrsp: string;
  let rrsp: string;
  let employer: string;
  let groceries: string;
  let form: string;
  let line: string;
  let planId: string;

  const asUser = <T>(fn: () => Promise<T>) => withUserContext(userId, fn);

  beforeAll(async () => {
    module = await createIntegrationModule([
      RetirementPlansModule,
      TransactionsModule,
      CategoriesModule,
      BuiltInReportsModule,
    ]);
    db = module.get(DataSource);
    transactions = module.get(TransactionsService);
    plans = module.get(RetirementPlansService);
    reports = module.get(TaxRecurringReportsService, { strict: false });
  });

  afterAll(async () => {
    await settlePendingHistoryWrites();
    await module.close();
  });

  const insert = async (sql: string, params: unknown[]): Promise<string> =>
    (await db.query(`${sql} RETURNING id`, params))[0].id;

  /** The plan's one kind as the section 10 example has it. */
  const personal = {
    name: "Contribution",
    limitIndex: 0,
    matchTransfersIn: false,
    taxTreatment: "DEDUCTIBLE",
  };
  const onLine = () => ({
    ...personal,
    categoryId: rrsp,
    taxFormId: form,
    taxFormLineId: line,
  });
  const setPlan = (change: Record<string, unknown>) =>
    asUser(() => plans.update(userId, planId, change as never));

  beforeEach(async () => {
    await cleanTables(db, [
      "action_history",
      "retirement_plan_limit_years",
      "retirement_plan_years",
      "retirement_plan_kinds",
      "retirement_plan_limits",
      "retirement_plan_accounts",
      "retirement_plans",
      "exchange_rates",
      "transaction_attachments",
      "transaction_splits",
      "transactions",
      "accounts",
      "payees",
      "categories",
      "tax_form_lines",
      "tax_forms",
      "user_preferences",
      "monthly_account_balances",
      "users",
    ]);
    await db.query(
      `INSERT INTO currencies (code, name, symbol, decimal_places)
       VALUES ('CAD', 'Canadian Dollar', '$', 2),
              ('USD', 'US Dollar', '$', 2) ON CONFLICT DO NOTHING`,
    );
    userId = (await createTestUserDirect(db)).id;
    await db.query(
      `INSERT INTO user_preferences (user_id, default_currency) VALUES ($1, 'CAD')`,
      [userId],
    );
    const account = async (name: string, currencyCode = "CAD") =>
      (await createTestAccount(db, userId, { name, currencyCode })).id;
    chequing = await account("Chequing");
    rrspAccount = await account("RRSP");
    usdRrsp = await account("USD RRSP", "USD");
    otherRrsp = await account("RRSP in no plan");
    await db.query(
      `UPDATE accounts SET is_tax_advantaged = true WHERE id = ANY($1)`,
      [[rrspAccount, usdRrsp, otherRrsp]],
    );
    form = await insert(
      `INSERT INTO tax_forms (user_id, name) VALUES ($1, 'T1 General')`,
      [userId],
    );
    line = await insert(
      `INSERT INTO tax_form_lines (user_id, tax_form_id, line_number, name)
       VALUES ($1, $2, '20800', 'RRSP deduction')`,
      [userId, form],
    );
    const category = (
      name: string,
      type: string,
      treatment: string | null,
    ): Promise<string> =>
      insert(
        `INSERT INTO categories
           (user_id, name, category_type, tax_include, tax_treatment)
         VALUES ($1, $2, $3, $4, $5)`,
        [userId, name, type, treatment !== null, treatment],
      );
    rrsp = await category("RRSP contribution", "transfer", "DEDUCTIBLE");
    employer = await category("Employer match", "income", "TAXABLE_INCOME");
    groceries = await category("Groceries", "expense", null);
    await db.query(
      `INSERT INTO category_tax_lines
         (user_id, category_id, tax_form_id, tax_form_line_id)
       VALUES ($1, $2, $3, $4)`,
      [userId, rrsp, form, line],
    );

    const plan = await asUser(() =>
      plans.create(userId, {
        name: "Ken's RRSP",
        holderName: "Ken",
        currencyCode: "CAD",
        deadlineMonth: 3,
        deadlineDay: 1,
        deadlineYearOffset: 1,
        accounts: [
          { accountId: rrspAccount, validFrom: "2020-01-01" },
          { accountId: usdRrsp, validFrom: "2020-01-01" },
        ],
        kinds: [onLine()],
      } as never),
    );
    planId = plan.id;
    await asUser(() =>
      plans.putYear(userId, planId, 2025, {
        deadline: "2026-03-02",
        limits: [],
      } as never),
    );
  });

  const transfer = (
    transactionDate: string,
    amount: number,
    {
      categoryId = rrsp,
      from = chequing,
      to = rrspAccount,
    }: { categoryId?: string | null; from?: string; to?: string } = {},
  ) =>
    asUser(() =>
      transactions.createTransfer(userId, {
        fromAccountId: from,
        toAccountId: to,
        transactionDate,
        amount,
        ...(categoryId ? { categoryId } : {}),
      } as never),
    );

  const create = (dto: Record<string, unknown>) =>
    asUser(() =>
      transactions.create(userId, {
        currencyCode: "CAD",
        transactionDate: "2026-06-15",
        ...dto,
      } as never),
    );

  const attach = (transactionId: string) =>
    db.query(
      `INSERT INTO transaction_attachments
         (user_id, transaction_id, filename, content_type, byte_size, sha256, storage_key)
       VALUES ($1, $2, 'r.png', 'image/png', 10, $3, $4)`,
      [userId, transactionId, "a".repeat(64), `r-${transactionId}`],
    );

  const summary = (year: number): Promise<TaxSummaryResponse> =>
    asUser(() => reports.getTaxSummary(userId, year));

  const linesOf = (result: TaxSummaryResponse) =>
    result.sections.flatMap((s) => s.forms.flatMap((f) => f.lines));
  const plansOf = (result: TaxSummaryResponse): TaxSummaryPlan[] =>
    linesOf(result).flatMap((l) => l.plans);
  const categoriesOf = (result: TaxSummaryResponse) =>
    linesOf(result).flatMap((l) =>
      l.categories.map((c) => [c.name, c.total] as const),
    );
  /** What tax year `year` shows, as [plan totals, category totals]. */
  const shown = async (year: number) => {
    const result = await summary(year);
    return {
      plans: plansOf(result).map((p) => p.total),
      categories: categoriesOf(result).map(([, total]) => total),
    };
  };
  const nothing = { plans: [], categories: [] };

  describe("truth table E", () => {
    it("shows a contribution dated 2026-02-20 in neither year: it is plan year 2025's", async () => {
      await transfer("2026-02-20", 5000);

      expect(await shown(2025)).toEqual({ plans: [5000], categories: [] });
      expect(await shown(2026)).toEqual(nothing);
      expect(await shown(2027)).toEqual(nothing);
    });

    it("shows a contribution dated 2026-06-15 in 2026's plan node only", async () => {
      await transfer("2026-06-15", 600);

      expect(await shown(2026)).toEqual({ plans: [600], categories: [] });
      expect(await shown(2027)).toEqual(nothing);
    });

    it("shows a contribution dated 2027-02-15 in 2026's plan node, and not in 2027 under its category", async () => {
      await transfer("2027-02-15", 4000);

      expect(await shown(2026)).toEqual({ plans: [4000], categories: [] });
      expect(await shown(2027)).toEqual(nothing);
    });

    it("shows an uncategorised transfer into the RRSP in neither year", async () => {
      await transfer("2026-06-15", 2000, { categoryId: null });

      expect(await shown(2026)).toEqual(nothing);
      expect(await shown(2027)).toEqual(nothing);
    });

    it("keeps the category's transfer into a flagged account in no plan under the category", async () => {
      await transfer("2026-06-15", 300, { to: otherRrsp });

      expect(await shown(2026)).toEqual({ plans: [], categories: [300] });
      expect(await shown(2027)).toEqual(nothing);
    });
  });

  it("reads the section 10 example: 9,900 on line 20800 for 2026 over the plan's window, 700 for 2027", async () => {
    await transfer("2026-02-20", 5000);
    await transfer("2026-03-02", 1000);
    await transfer("2026-03-03", 500);
    for (let month = 4; month <= 12; month += 1) {
      await transfer(`2026-${String(month).padStart(2, "0")}-15`, 600);
    }
    await transfer("2026-09-10", 2000, { categoryId: null });
    await transfer("2027-02-15", 4000);
    await transfer("2027-03-02", 700);

    const result = await summary(2026);

    expect(result.sections).toHaveLength(1);
    expect(result.sections[0]).toMatchObject({
      treatment: "DEDUCTIBLE",
      total: 9900,
      claimable: 9900,
    });
    expect(result.sections[0].forms).toHaveLength(1);
    expect(result.sections[0].forms[0]).toMatchObject({
      formId: form,
      total: 9900,
    });
    expect(result.sections[0].forms[0].lines).toHaveLength(1);
    expect(result.sections[0].forms[0].lines[0]).toMatchObject({
      lineId: line,
      lineNumber: "20800",
      total: 9900,
      transactionCount: 11,
      categories: [],
    });
    expect(plansOf(result)).toEqual([
      {
        planId,
        kindId: expect.any(String),
        name: "Ken's RRSP: Contribution",
        startDate: "2026-03-03",
        endDate: "2027-03-01",
        aligned: false,
        total: 9900,
        knownTotal: 9900,
        claimable: 9900,
        knownClaimable: 9900,
        transactionCount: 11,
        withAttachmentCount: 0,
        missingCurrencies: [],
      },
    ]);
    expect(result.totals.deductible).toEqual({ headline: 9900, known: 9900 });

    // One answer on the two surfaces (INV-RETIRE-004).
    const [page] = await asUser(() => plans.getSummaries(userId, 2026));
    expect(page.kinds[0].total).toBe(9900);
    expect(page.window).toMatchObject({
      startDate: "2026-03-03",
      endDate: "2027-03-01",
    });

    expect(await shown(2027)).toEqual({ plans: [700], categories: [] });
  });

  it("adds a node to the line its category is on, each counted once", async () => {
    await transfer("2026-06-15", 600);
    await transfer("2026-06-16", 300, { to: otherRrsp });

    const result = await summary(2026);

    const [taxLine] = linesOf(result);
    expect(taxLine).toMatchObject({ total: 900, transactionCount: 2 });
    expect(taxLine.plans.map((p) => p.total)).toEqual([600]);
    expect(taxLine.categories.map((c) => c.total)).toEqual([300]);
    // The category says how many of its own rows the plan reports instead.
    expect(taxLine.categories[0]).toMatchObject({
      transactionCount: 1,
      planTransactionCount: 1,
    });
    expect(result.sections[0].total).toBe(900);
    expect(result.sections[0].forms[0].total).toBe(900);
  });

  it("drops the outgoing split line of a contribution and keeps its sibling lines", async () => {
    await create({
      accountId: chequing,
      amount: -300,
      splits: [
        { amount: -200, transferAccountId: rrspAccount, categoryId: rrsp },
        { amount: -40, transferAccountId: otherRrsp, categoryId: rrsp },
        { amount: -60, categoryId: groceries },
      ],
    });

    const result = await summary(2026);

    expect(plansOf(result).map((p) => p.total)).toEqual([200]);
    expect(categoriesOf(result)).toEqual([["RRSP contribution", 40]]);
    expect(result.untrackedCategoryCount).toBe(1);
  });

  it("drops the outgoing row of a split in the plan account that takes money in", async () => {
    await create({
      accountId: rrspAccount,
      amount: 50,
      splits: [
        { amount: 60, transferAccountId: chequing, categoryId: rrsp },
        { amount: -10, categoryId: groceries },
      ],
    });
    // CT-7 counts the row the line created in chequing.
    const [created] = await db.query(
      `SELECT amount::float AS amount, category_id FROM transactions WHERE account_id = $1`,
      [chequing],
    );
    expect(created).toEqual({ amount: -60, category_id: rrsp });

    expect(await shown(2026)).toEqual({ plans: [60], categories: [] });
    expect(await shown(2027)).toEqual(nothing);
  });

  it("lowers the plan's figure by a transfer out with its category, and keeps it whole for a transfers-in kind", async () => {
    await transfer("2026-06-15", 600);
    await transfer("2026-07-10", 250, { from: rrspAccount, to: chequing });

    expect(await shown(2026)).toEqual({ plans: [350], categories: [] });

    await setPlan({ kinds: [{ ...onLine(), matchTransfersIn: true }] });
    // The transfer out is back with its category, which never counts one
    // leaving a tax-advantaged account (CT-7).
    expect(await shown(2026)).toEqual({ plans: [600], categories: [] });
  });

  it("drops a contribution whose legs are dated in two years, in both", async () => {
    // Left chequing in tax year 2026, arrived in plan year 2027, past both
    // the 2026 tax year and the plan's 2026 window.
    const late = await transfer("2026-12-31", 800);
    await db.query(
      `UPDATE transactions SET transaction_date = '2027-03-05' WHERE id = $1`,
      [late.toTransaction.id],
    );
    // Left chequing in tax year 2027, arrived in plan year 2025.
    const early = await transfer("2027-06-01", 90);
    await db.query(
      `UPDATE transactions SET transaction_date = '2025-12-30' WHERE id = $1`,
      [early.toTransaction.id],
    );

    expect(await shown(2025)).toEqual({ plans: [90], categories: [] });
    expect(await shown(2026)).toEqual(nothing);
    expect(await shown(2027)).toEqual({ plans: [800], categories: [] });
  });

  it("moves an ordinary deposit from its tax category to the plan", async () => {
    await setPlan({
      kinds: [
        onLine(),
        {
          name: "Employer",
          limitIndex: 0,
          categoryId: employer,
          matchTransfersIn: false,
          taxTreatment: "INFORMATIONAL",
        },
      ],
    });
    await create({ accountId: rrspAccount, amount: 150, categoryId: employer });
    await create({
      accountId: rrspAccount,
      amount: -50,
      categoryId: employer,
      transactionDate: "2026-06-16",
    });
    // The same category in an account of no plan stays taxable income.
    await create({ accountId: chequing, amount: 25, categoryId: employer });

    const result = await summary(2026);

    expect(
      result.sections.map((s) => [
        s.treatment,
        s.total,
        s.forms[0].formId,
        s.forms[0].lines[0].plans.map((p) => p.name),
      ]),
    ).toEqual([
      ["TAXABLE_INCOME", 25, null, []],
      ["INFORMATIONAL", 100, null, ["Ken's RRSP: Employer"]],
    ]);
  });

  it("leaves the report as it was for a kind with no treatment, and gives a deleted plan's rows back to the category", async () => {
    await transfer("2026-06-15", 600);
    await transfer("2027-02-15", 4000);
    expect(await shown(2026)).toEqual({ plans: [4600], categories: [] });

    await setPlan({
      kinds: [{ ...personal, categoryId: rrsp, taxTreatment: null }],
    });
    const untreated = [await summary(2026), await summary(2027)];

    await asUser(() => plans.remove(userId, planId));
    const without = [await summary(2026), await summary(2027)];

    expect(untreated).toEqual(without);
    expect(without.map(categoriesOf)).toEqual([
      [["RRSP contribution", 600]],
      [["RRSP contribution", 4000]],
    ]);
    // With no plan, every line still carries an empty list.
    expect(without.flatMap(linesOf).map((l) => l.plans)).toEqual([[], []]);
  });

  it("leaves a row with its category when an untreated kind takes it first", async () => {
    await setPlan({
      kinds: [
        {
          name: "Untreated",
          limitIndex: 0,
          matchTransfersIn: true,
          taxTreatment: null,
        },
        onLine(),
      ],
    });
    await transfer("2026-06-15", 600);

    expect(await shown(2026)).toEqual({ plans: [], categories: [600] });
  });

  it("reports no uncounted transfer for a contribution into an account not marked tax-advantaged", async () => {
    await db.query(
      `UPDATE accounts SET is_tax_advantaged = false WHERE id = $1`,
      [rrspAccount],
    );
    await transfer("2026-06-15", 600);

    const result = await summary(2026);

    expect(result.uncountedTransferCount).toBe(0);
    expect(plansOf(result).map((p) => p.total)).toEqual([600]);
  });

  it("withholds the node's total for a USD contribution with no rate, and converts it once there is one", async () => {
    await transfer("2026-06-20", 500);
    await create({
      accountId: usdRrsp,
      currencyCode: "USD",
      amount: 100,
      categoryId: employer,
    });
    await setPlan({
      kinds: [onLine(), { ...onLine(), name: "Match", categoryId: employer }],
    });

    const result = await summary(2026);

    const byName = new Map(plansOf(result).map((p) => [p.name, p]));
    expect(byName.get("Ken's RRSP: Match")).toMatchObject({
      total: null,
      knownTotal: 0,
      claimable: null,
      transactionCount: 1,
      missingCurrencies: ["USD"],
    });
    expect(byName.get("Ken's RRSP: Contribution")).toMatchObject({
      total: 500,
      missingCurrencies: [],
    });
    expect(result.totals.deductible).toEqual({ headline: null, known: 500 });
    expect(result.missingCurrencies).toEqual(["USD"]);
    expect(result.excludedCount).toBe(1);

    // CAD sorts before USD, so the canonical row is CAD->USD 0.8.
    await db.query(
      `INSERT INTO exchange_rates (from_currency, to_currency, rate_date, rate, source)
       VALUES ('CAD', 'USD', '2026-06-01'::DATE, 0.8, 'test')`,
    );
    expect((await summary(2026)).totals.deductible).toEqual({
      headline: 625,
      known: 625,
    });
  });

  it("counts a receipt on either leg, once", async () => {
    const onOutgoing = await transfer("2026-06-15", 100);
    const onIncoming = await transfer("2026-06-16", 100);
    const onBoth = await transfer("2026-06-17", 100);
    await transfer("2026-06-18", 100);
    await attach(onOutgoing.fromTransaction.id);
    await attach(onIncoming.toTransaction.id);
    await attach(onBoth.fromTransaction.id);
    await attach(onBoth.toTransaction.id);

    const result = await summary(2026);

    expect(plansOf(result)[0]).toMatchObject({
      transactionCount: 4,
      withAttachmentCount: 3,
    });
    expect(linesOf(result)[0]).toMatchObject({
      transactionCount: 4,
      withAttachmentCount: 3,
    });
  });
});
