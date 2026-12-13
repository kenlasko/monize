import { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";

import { withUserContext } from "@/common/db/with-context";
import { ImportModule } from "@/import/import.module";
import { ImportService } from "@/import/import.service";

import {
  cleanTables,
  createEnforcedIntegrationModule,
  createTestUserDirect,
  EnforcedIntegrationHarness,
} from "../helpers/integration-setup";
import { createTestCategory } from "../helpers/test-factories";

/**
 * QIF `T` (tax-related) and `R` (TXF refnum) on a `!Type:Cat` record reach the
 * category's tax settings (docs/specs/category-tax-groups.md sections
 * 10.3 and 10.4), filling blanks only.
 */
describe("QIF category tax settings (integration)", () => {
  jest.setTimeout(120000);

  let harness: EnforcedIntegrationHarness;
  let module: TestingModule;
  let db: DataSource;
  let importer: ImportService;
  let aliceId: string;

  const QIF =
    "!Type:Cat\n" +
    "NWithheld\nE\nT\nR461\n^\n" + // W-2 box 2: a catalogue line, withholding
    "NSubscriptions\nE\nR271\n^\n" + // Schedule A line, no T
    "NWages\nI\nT\nR460\n^\n" + // W-2 box 1 on an income category
    "NMystery\nE\nT\nR99999\n^\n" + // not in the catalogue
    "NPlain\nE\n^\n" +
    "!Account\nNCar Card\nTBank\n^\n" +
    "!Type:Bank\nD01/15/2025\nT-50.00\nPShell\nLPlain\n^\n";

  const importQif = (content: string) =>
    withUserContext(aliceId, () =>
      importer.importQifMultiAccountFile(aliceId, {
        content,
        currencyCode: "USD",
        dateFormat: "MM/DD/YYYY",
      } as never),
    );

  type Row = {
    name: string;
    tax_include: boolean;
    tax_treatment: string | null;
    form: string | null;
    line_number: string | null;
    line: string | null;
    external_ref: string | null;
  };
  const rows = async (): Promise<Map<string, Row>> => {
    const found = (await db.query(
      `SELECT c.name, c.tax_include, c.tax_treatment, f.name AS form,
              l.line_number, l.name AS line, l.external_ref
         FROM categories c
         LEFT JOIN category_tax_lines t ON t.category_id = c.id
         LEFT JOIN tax_forms f ON f.id = t.tax_form_id
         LEFT JOIN tax_form_lines l ON l.id = t.tax_form_line_id
        WHERE c.user_id = $1`,
      [aliceId],
    )) as Row[];
    return new Map(found.map((row) => [row.name, row]));
  };

  beforeAll(async () => {
    harness = await createEnforcedIntegrationModule([ImportModule]);
    module = harness.module;
    db = harness.owner;
    importer = module.get(ImportService);
  });

  afterAll(async () => {
    await harness.close();
  });

  beforeEach(async () => {
    await cleanTables(db, [
      "transaction_splits",
      "transactions",
      "monthly_account_balances",
      "accounts",
      "categories",
      "tax_form_lines",
      "tax_forms",
      "payees",
      "users",
    ]);
    await db.query(
      `INSERT INTO currencies (code, name, symbol, decimal_places) VALUES ('USD', 'US Dollar', '$', 2) ON CONFLICT DO NOTHING`,
    );
    aliceId = (await createTestUserDirect(db, { firstName: "Alice" })).id;
  });

  it("sets include, form and line from T and R, neutral for an unknown refnum", async () => {
    const result = await importQif(QIF);

    expect(result.neutralTaxLines).toBe(1);
    const byName = await rows();

    expect(byName.get("Withheld")).toMatchObject({
      tax_include: true,
      tax_treatment: "TAX_PAID",
      form: "W-2",
      line_number: "2",
      external_ref: "TXF:461",
    });
    expect(byName.get("Subscriptions")).toMatchObject({
      tax_include: false,
      tax_treatment: "DEDUCTIBLE",
      form: "Schedule A",
      line_number: "20",
    });
    // An income category never takes a treatment it does not fit.
    expect(byName.get("Wages")).toMatchObject({
      tax_include: true,
      tax_treatment: "TAXABLE_INCOME",
      form: "W-2",
      line_number: "1",
    });
    expect(byName.get("Mystery")).toMatchObject({
      tax_include: true,
      tax_treatment: "DEDUCTIBLE",
      form: "Microsoft Money tax lines",
      line_number: null,
      line: "Line 99999",
      external_ref: "QIF:99999",
    });
    expect(byName.get("Plain")).toMatchObject({
      tax_include: false,
      tax_treatment: null,
      form: null,
    });
  });

  it("keeps what an existing category already holds and reuses forms on a re-import", async () => {
    await createTestCategory(db, aliceId, { name: "Withheld" });
    await db.query(
      `UPDATE categories SET tax_include = true, tax_treatment = 'CREDIT'
        WHERE user_id = $1 AND name = 'Withheld'`,
      [aliceId],
    );
    const formId = (
      (await db.query(
        `INSERT INTO tax_forms (user_id, name) VALUES ($1, 'My own form') RETURNING id`,
        [aliceId],
      )) as Array<{ id: string }>
    )[0].id;
    await db.query(
      `INSERT INTO category_tax_lines (user_id, category_id, tax_form_id)
       SELECT $1, id, $2 FROM categories
        WHERE user_id = $1 AND name = 'Withheld'`,
      [aliceId, formId],
    );

    await importQif(QIF);
    const first = await rows();
    expect(first.get("Withheld")).toMatchObject({
      tax_include: true,
      tax_treatment: "CREDIT",
      form: "My own form",
      line: null,
    });

    await importQif(QIF);
    const forms = (await db.query(
      `SELECT name FROM tax_forms WHERE user_id = $1 ORDER BY name`,
      [aliceId],
    )) as Array<{ name: string }>;
    expect(forms.map((f) => f.name)).toEqual([
      "Microsoft Money tax lines",
      "My own form",
      "Schedule A",
      "W-2",
    ]);
    const lines = (await db.query(
      `SELECT COUNT(*)::int AS n FROM tax_form_lines WHERE user_id = $1`,
      [aliceId],
    )) as Array<{ n: number }>;
    // Subscriptions' Schedule A line, Wages' W-2 box 1 and Mystery's neutral line.
    expect(lines[0].n).toBe(3);
  });
});
