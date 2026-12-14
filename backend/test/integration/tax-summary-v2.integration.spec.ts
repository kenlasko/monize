import { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";
import { settlePendingHistoryWrites } from "@/action-history/action-history.service";
import { BuiltInReportsModule } from "@/built-in-reports/built-in-reports.module";
import { TaxRecurringReportsService } from "@/built-in-reports/tax-recurring-reports.service";
import type { TaxSummaryResponse } from "@/built-in-reports/dto";
import { CategoriesModule } from "@/categories/categories.module";
import { withUserContext } from "@/common/db/with-context";
import { TransactionsModule } from "@/transactions/transactions.module";
import { TransactionsService } from "@/transactions/transactions.service";
import {
  cleanTables,
  createIntegrationModule,
  createTestUserDirect,
} from "../helpers/integration-setup";
import { createTestAccount } from "../helpers/test-factories";

/**
 * Tax Summary v2 against the real query (docs/specs/category-tax-groups.md
 * task B5): a tax year starting 6 April, CT-7's outgoing transfer leg (a whole
 * transfer and a split's transfer line) and its tax-advantaged account rule
 * (issue #3002), VOID left out, and receipt coverage
 * from one aggregate over `transaction_attachments`, a split parent's receipt
 * covering both of its tax lines.
 */
describe("Tax Summary v2 (integration)", () => {
  jest.setTimeout(90000);

  let module: TestingModule;
  let db: DataSource;
  let transactions: TransactionsService;
  let reports: TaxRecurringReportsService;

  let userId: string;
  let chequing: string;
  let rrspAccount: string;
  let tfsaAccount: string;
  let savings: string;
  let rrsp: string;
  let rrspFees: string;
  let medical: string;
  let donations: string;
  let groceries: string;
  let form: string;
  let rrspLine: string;
  let medicalLine: string;

  const asUser = <T>(fn: () => Promise<T>) => withUserContext(userId, fn);

  beforeAll(async () => {
    module = await createIntegrationModule([
      TransactionsModule,
      CategoriesModule,
      BuiltInReportsModule,
    ]);
    db = module.get(DataSource);
    transactions = module.get(TransactionsService);
    reports = module.get(TaxRecurringReportsService, { strict: false });
  });

  afterAll(async () => {
    await settlePendingHistoryWrites();
    await module.close();
  });

  const create = (dto: Record<string, unknown>) =>
    asUser(() =>
      transactions.create(userId, {
        accountId: chequing,
        currencyCode: "USD",
        ...dto,
      } as never),
    );

  const attach = (transactionId: string, name: string) =>
    db.query(
      `INSERT INTO transaction_attachments
         (user_id, transaction_id, filename, content_type, byte_size, sha256, storage_key)
       VALUES ($1, $2, $3, 'image/png', 10, $4, $5)`,
      [userId, transactionId, name, "a".repeat(64), `${name}-${transactionId}`],
    );

  beforeEach(async () => {
    await cleanTables(db, [
      "action_history",
      "category_tax_line_payees",
      "category_tax_line_tags",
      "transaction_split_tags",
      "transaction_tags",
      "tags",
      "transaction_attachments",
      "warranties",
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
    userId = (await createTestUserDirect(db)).id;
    await db.query(
      `INSERT INTO user_preferences
         (user_id, default_currency, tax_year_start_month, tax_year_start_day)
       VALUES ($1, 'USD', 4, 6)`,
      [userId],
    );
    chequing = (await createTestAccount(db, userId, { name: "Chequing" })).id;
    rrspAccount = (await createTestAccount(db, userId, { name: "RRSP" })).id;
    tfsaAccount = (await createTestAccount(db, userId, { name: "TFSA" })).id;
    savings = (await createTestAccount(db, userId, { name: "Savings" })).id;
    await db.query(
      `UPDATE accounts SET is_tax_advantaged = true WHERE id = ANY($1)`,
      [[rrspAccount, tfsaAccount]],
    );

    form = (
      await db.query(
        `INSERT INTO tax_forms (user_id, name) VALUES ($1, 'T1 General') RETURNING id`,
        [userId],
      )
    )[0].id;
    const line = async (lineNumber: string, name: string) =>
      (
        await db.query(
          `INSERT INTO tax_form_lines (user_id, tax_form_id, line_number, name)
           VALUES ($1, $2, $3, $4) RETURNING id`,
          [userId, form, lineNumber, name],
        )
      )[0].id as string;
    rrspLine = await line("20800", "RRSP deduction");
    medicalLine = await line("33099", "Medical expenses");

    const category = async (
      name: string,
      type: string,
      tax: {
        include: boolean;
        treatment: string;
        formId?: string;
        lineId?: string;
      },
    ) => {
      const id = (
        await db.query(
          `INSERT INTO categories
             (user_id, name, category_type, tax_include, tax_treatment)
           VALUES ($1, $2, $3, $4, $5) RETURNING id`,
          [userId, name, type, tax.include, tax.treatment],
        )
      )[0].id as string;
      if (tax.formId) {
        await db.query(
          `INSERT INTO category_tax_lines
             (user_id, category_id, tax_form_id, tax_form_line_id)
           VALUES ($1, $2, $3, $4)`,
          [userId, id, tax.formId, tax.lineId ?? null],
        );
      }
      return id;
    };
    rrsp = await category("RRSP contributions", "transfer", {
      include: true,
      treatment: "DEDUCTIBLE",
      formId: form,
      lineId: rrspLine,
    });
    medical = await category("Medical", "expense", {
      include: true,
      treatment: "CREDIT",
      formId: form,
      lineId: medicalLine,
    });
    donations = await category("Donations", "expense", {
      include: true,
      treatment: "DEDUCTIBLE",
    });
    groceries = await category("Groceries", "expense", {
      include: false,
      treatment: "DEDUCTIBLE",
    });
    rrspFees = await category("RRSP fee transfers", "transfer", {
      include: true,
      treatment: "INFORMATIONAL",
    });
  });

  const summary = (year = 2025): Promise<TaxSummaryResponse> =>
    asUser(() => reports.getTaxSummary(userId, year));

  const section = (result: TaxSummaryResponse, treatment: string) =>
    result.sections.find((s) => s.treatment === treatment);

  it("reads the tax year from 6 April to 5 April, both ends inclusive", async () => {
    await create({
      transactionDate: "2025-04-05",
      amount: -50,
      categoryId: medical,
    });
    await create({
      transactionDate: "2025-04-06",
      amount: -80,
      categoryId: medical,
    });
    await create({
      transactionDate: "2026-04-05",
      amount: -40,
      categoryId: medical,
    });
    await create({
      transactionDate: "2026-04-06",
      amount: -999,
      categoryId: medical,
    });

    const result = await summary();

    expect(result.taxYear).toEqual({
      year: 2025,
      label: "2025-2026",
      startDate: "2025-04-06",
      endDate: "2026-04-05",
    });
    expect(section(result, "CREDIT")).toMatchObject({ total: 120 });
    expect(result.totals.credit).toEqual({ headline: 120, known: 120 });
  });

  it("counts a transfer once, on its outgoing leg, whole or as a split line (CT-7)", async () => {
    await asUser(() =>
      transactions.createTransfer(userId, {
        fromAccountId: chequing,
        toAccountId: rrspAccount,
        transactionDate: "2025-05-01",
        amount: 5000,
        categoryId: rrsp,
      } as never),
    );
    // A split whose transfer line goes out to the RRSP, beside a medical line.
    await create({
      transactionDate: "2025-06-01",
      amount: -300,
      splits: [
        { amount: -200, transferAccountId: rrspAccount, categoryId: rrsp },
        { amount: -100, categoryId: medical },
      ],
    });
    // An uncategorized transfer counts nowhere.
    await asUser(() =>
      transactions.createTransfer(userId, {
        fromAccountId: chequing,
        toAccountId: rrspAccount,
        transactionDate: "2025-08-01",
        amount: 1000,
      } as never),
    );

    const result = await summary();

    const rrspNode = section(result, "DEDUCTIBLE")!.forms[0].lines[0];
    expect(rrspNode).toMatchObject({
      lineId: rrspLine,
      total: 5200,
      transactionCount: 2,
      withAttachmentCount: 0,
    });
    expect(section(result, "CREDIT")).toMatchObject({ total: 100 });
    expect(result.totals.deductible).toEqual({
      headline: 5200,
      known: 5200,
    });
  });

  it("counts a deductible transfer only into a tax-advantaged account, whole or as a split line (CT-7, issue #3002)", async () => {
    const transfer = (
      fromAccountId: string,
      toAccountId: string,
      amount: number,
      categoryId = rrsp,
    ) =>
      asUser(() =>
        transactions.createTransfer(userId, {
          fromAccountId,
          toAccountId,
          transactionDate: "2025-05-01",
          amount,
          categoryId,
        } as never),
      );
    // A split on `accountId` whose transfer line moves `amount` out to `to`.
    const splitOut = (accountId: string, to: string, amount: number) =>
      create({
        accountId,
        transactionDate: "2025-06-01",
        amount: -amount,
        splits: [{ amount: -amount, transferAccountId: to, categoryId: rrsp }],
      });

    // A split on `accountId` whose transfer line takes `amount` in from
    // `from`: its counterpart row there is the outgoing leg, linked to the
    // split parent.
    const splitIn = (accountId: string, from: string, amount: number) =>
      create({
        accountId,
        transactionDate: "2025-07-01",
        amount,
        splits: [{ amount, transferAccountId: from, categoryId: rrsp }],
      });

    // A contribution into the flagged RRSP counts.
    await transfer(chequing, rrspAccount, 1000);
    await splitOut(chequing, rrspAccount, 100);
    await splitIn(rrspAccount, chequing, 60);
    // A withdrawal from it never counts, and is no gap to report.
    await transfer(rrspAccount, chequing, 400);
    await splitOut(rrspAccount, chequing, 40);
    await splitIn(chequing, rrspAccount, 70);
    // Nor a move between two flagged accounts.
    await transfer(rrspAccount, tfsaAccount, 300);
    await splitOut(rrspAccount, tfsaAccount, 30);
    // A move between two unflagged accounts is left out and counted.
    await transfer(chequing, savings, 200);
    await splitOut(chequing, savings, 20);
    // Any other treatment keeps the outgoing-leg rule, flags or not.
    await transfer(chequing, savings, 50, rrspFees);

    const result = await summary();

    expect(section(result, "DEDUCTIBLE")!.forms[0].lines[0]).toMatchObject({
      lineId: rrspLine,
      total: 1160,
      transactionCount: 3,
    });
    expect(result.totals.deductible).toEqual({
      headline: 1160,
      known: 1160,
    });
    expect(section(result, "INFORMATIONAL")).toMatchObject({ total: 50 });
    expect(result.uncountedTransferCount).toBe(2);
    expect(result.untrackedCategoryCount).toBe(0);
  });

  it("counts a row on a line that requires tags only when the row or its split line carries one (issue #3021)", async () => {
    const tag = async (name: string) =>
      (
        await db.query(
          `INSERT INTO tags (user_id, name) VALUES ($1, $2) RETURNING id`,
          [userId, name],
        )
      )[0].id as string;
    const family = await tag("Family");
    const kids = await tag("Kids");
    const other = await tag("Other");
    // Medical's line requires Family or Kids.
    await db.query(
      `INSERT INTO category_tax_line_tags (user_id, category_tax_line_id, tag_id)
       SELECT $1, id, t FROM category_tax_lines, unnest($3::uuid[]) AS t
        WHERE category_id = $2`,
      [userId, medical, [family, kids]],
    );
    // Tagged on the transaction.
    await create({
      transactionDate: "2025-05-01",
      amount: -100,
      categoryId: medical,
      tagIds: [family],
    });
    // A split whose medical line carries Kids and whose other line does not.
    await create({
      transactionDate: "2025-05-02",
      amount: -90,
      splits: [
        { amount: -60, categoryId: medical, tagIds: [kids] },
        { amount: -30, categoryId: medical },
      ],
    });
    // Another tag only, and none at all.
    await create({
      transactionDate: "2025-05-03",
      amount: -25,
      categoryId: medical,
      tagIds: [other],
    });
    await create({
      transactionDate: "2025-05-04",
      amount: -10,
      categoryId: medical,
    });

    const result = await summary();

    const credit = section(result, "CREDIT")!;
    expect(credit.forms[0].lines[0]).toMatchObject({
      lineId: medicalLine,
      total: 160,
      transactionCount: 2,
    });
    expect(credit.forms[0].lines[0].categories[0].requiredTagIds).toEqual(
      [family, kids].sort(),
    );
    expect(credit).toMatchObject({ total: 160 });
    // The split's untagged line, the Other row and the untagged row.
    expect(result.untaggedRowCount).toBe(3);
  });

  it("counts a row on a line that names payees by its transaction's payee, split lines included (issue #3044)", async () => {
    const payee = async (name: string) =>
      (
        await db.query(
          `INSERT INTO payees (user_id, name) VALUES ($1, $2) RETURNING id`,
          [userId, name],
        )
      )[0].id as string;
    const clinic = await payee("Clinic");
    const pharmacy = await payee("Pharmacy");
    const gym = await payee("Gym");
    // Medical's line counts only the clinic and the pharmacy.
    await db.query(
      `INSERT INTO category_tax_line_payees
              (user_id, category_tax_line_id, payee_id, excluded)
       SELECT $1, id, p, false FROM category_tax_lines, unnest($3::uuid[]) AS p
        WHERE category_id = $2`,
      [userId, medical, [clinic, pharmacy]],
    );
    await create({
      transactionDate: "2025-05-01",
      amount: -100,
      categoryId: medical,
      payeeId: clinic,
    });
    // Both lines of a split paid to the pharmacy count.
    await create({
      transactionDate: "2025-05-02",
      amount: -90,
      payeeId: pharmacy,
      splits: [
        { amount: -60, categoryId: medical },
        { amount: -30, categoryId: medical },
      ],
    });
    // Another payee, and none at all.
    await create({
      transactionDate: "2025-05-03",
      amount: -25,
      categoryId: medical,
      payeeId: gym,
    });
    await create({
      transactionDate: "2025-05-04",
      amount: -10,
      categoryId: medical,
    });

    let result = await summary();
    let credit = section(result, "CREDIT")!;
    expect(credit.forms[0].lines[0]).toMatchObject({
      lineId: medicalLine,
      total: 190,
      transactionCount: 2,
    });
    expect(credit.forms[0].lines[0].categories[0]).toMatchObject({
      payeeMode: "only",
      payeeIds: [clinic, pharmacy].sort(),
      payeeNames: ["Clinic", "Pharmacy"],
    });
    expect(result.untaggedRowCount).toBe(2);

    // Every payee but the gym: the row with no payee counts again.
    await db.query(`DELETE FROM category_tax_line_payees WHERE user_id = $1`, [
      userId,
    ]);
    await db.query(
      `INSERT INTO category_tax_line_payees
              (user_id, category_tax_line_id, payee_id, excluded)
       SELECT $1, id, $3, true FROM category_tax_lines WHERE category_id = $2`,
      [userId, medical, gym],
    );
    result = await summary();
    credit = section(result, "CREDIT")!;
    expect(credit).toMatchObject({ total: 200 });
    expect(result.untaggedRowCount).toBe(1);
  });

  it("counts a transfer on a line that requires a tag only when its own leg carries it, as the register filter reads it (issue #3021)", async () => {
    const spouse = (
      await db.query(
        `INSERT INTO tags (user_id, name) VALUES ($1, 'Spouse') RETURNING id`,
        [userId],
      )
    )[0].id as string;
    await db.query(
      `INSERT INTO category_tax_line_tags (user_id, category_tax_line_id, tag_id)
       SELECT $1, id, $3 FROM category_tax_lines WHERE category_id = $2`,
      [userId, rrsp, spouse],
    );
    const transfer = (to: string, date: string, amount: number) =>
      asUser(() =>
        transactions.createTransfer(userId, {
          fromAccountId: chequing,
          toAccountId: to,
          transactionDate: date,
          amount,
          categoryId: rrsp,
        } as never),
      ) as Promise<{
        fromTransaction: { id: string };
        toTransaction: { id: string };
      }>;
    const tagged = await transfer(rrspAccount, "2025-05-01", 5000);
    const receivingOnly = await transfer(rrspAccount, "2025-06-01", 700);
    // The first on its outgoing leg, the counted one; the second only on the
    // receiving (RRSP) leg, which the line does not read.
    await db.query(
      `INSERT INTO transaction_tags (transaction_id, tag_id)
       VALUES ($1, $3), ($2, $3)`,
      [tagged.fromTransaction.id, receivingOnly.toTransaction.id, spouse],
    );

    const result = await summary();

    expect(section(result, "DEDUCTIBLE")!.forms[0].lines[0]).toMatchObject({
      lineId: rrspLine,
      total: 5000,
      transactionCount: 1,
    });
    expect(result.untaggedRowCount).toBe(1);
  });

  it("leaves a VOID row out", async () => {
    const voided = await create({
      transactionDate: "2025-05-01",
      amount: -70,
      categoryId: medical,
    });
    await db.query(`UPDATE transactions SET status = 'VOID' WHERE id = $1`, [
      (voided as { id: string }).id,
    ]);

    const result = await summary();

    expect(result.sections).toEqual([]);
  });

  it("counts receipts per register transaction, a split parent's receipt covering both lines", async () => {
    const split = (await create({
      transactionDate: "2025-05-01",
      amount: -90,
      splits: [
        { amount: -60, categoryId: medical },
        { amount: -30, categoryId: donations },
      ],
    })) as { id: string };
    await attach(split.id, "receipt");
    // A second receipt on the same transaction does not count it twice.
    await attach(split.id, "receipt-2");
    await create({
      transactionDate: "2025-05-02",
      amount: -20,
      categoryId: medical,
    });
    const plain = (await create({
      transactionDate: "2025-05-03",
      amount: -10,
      categoryId: medical,
    })) as { id: string };
    await attach(plain.id, "plain");
    await create({
      transactionDate: "2025-05-04",
      amount: -400,
      categoryId: groceries,
    });

    const result = await summary();

    const medicalNode = section(result, "CREDIT")!.forms[0].lines[0];
    expect(medicalNode).toMatchObject({
      lineId: medicalLine,
      total: 90,
      transactionCount: 3,
      withAttachmentCount: 2,
    });
    const donationsNode = section(result, "DEDUCTIBLE")!.forms[0];
    expect(donationsNode).toMatchObject({ formId: null, total: 30 });
    expect(donationsNode.lines[0].categories[0]).toMatchObject({
      categoryId: donations,
      transactionCount: 1,
      withAttachmentCount: 1,
    });
    expect(result.untrackedCategoryCount).toBe(1);
  });

  /**
   * The receipt set is uncorrelated, so it binds its own owner on the
   * attachment and on the warranty it reaches through: this suite runs at
   * `RLS_MODE=off`, the default, where nothing else would. A second user's
   * rows are planted against this user's transaction; neither may count it
   * as receipted.
   */
  it("counts only the user's own receipts, reached through the user's own warranties", async () => {
    const otherId = (await createTestUserDirect(db)).id;
    const target = (await create({
      transactionDate: "2025-05-01",
      amount: -25,
      categoryId: medical,
    })) as { id: string };
    // The other user's attachment naming this user's transaction.
    await db.query(
      `INSERT INTO transaction_attachments
         (user_id, transaction_id, filename, content_type, byte_size, sha256, storage_key)
       VALUES ($1, $2, 'foreign', 'image/png', 10, $3, 'foreign-key')`,
      [otherId, target.id, "b".repeat(64)],
    );
    // This user's document on the other user's warranty, which links this
    // user's transaction.
    const [{ id: warranty }] = await db.query(
      `INSERT INTO warranties (user_id, name, transaction_id, purchase_date, is_lifetime)
       VALUES ($1, 'Foreign warranty', $2, '2025-05-01', true) RETURNING id`,
      [otherId, target.id],
    );
    await db.query(
      `INSERT INTO transaction_attachments
         (user_id, warranty_id, filename, content_type, byte_size, sha256, storage_key)
       VALUES ($1, $2, 'via-warranty', 'image/png', 10, $3, 'via-warranty-key')`,
      [userId, warranty, "c".repeat(64)],
    );

    const result = await summary();

    expect(section(result, "CREDIT")!.forms[0].lines[0]).toMatchObject({
      total: 25,
      transactionCount: 1,
      withAttachmentCount: 0,
    });
  });
});
