import { Test, TestingModule } from "@nestjs/testing";
import { ConfigModule } from "@nestjs/config";
import { TypeOrmModule } from "@nestjs/typeorm";
import { I18nService } from "nestjs-i18n";
import { DataSource } from "typeorm";

import { UsersService } from "@/users/users.service";
import { CurrenciesService } from "@/currencies/currencies.service";
import { NetWorthService } from "@/net-worth/net-worth.service";
import { SecuritiesService } from "@/securities/securities.service";
import { SecurityPriceService } from "@/securities/security-price.service";
import { ExchangeRateService } from "@/currencies/exchange-rate.service";
import { HoldingsService } from "@/securities/holdings.service";
import { TransactionRulesApplierService } from "@/transaction-rules/transaction-rules-applier.service";
import { TagsService } from "@/tags/tags.service";
import { ActionHistoryService } from "@/action-history/action-history.service";
import { ImportPostProcessingService } from "@/import/import-post-processing.service";
import { RateHistoryCatchUpService } from "@/currencies/rate-history-catch-up.service";
import { MnyImportJobService } from "@/import/mny/mny-import-job.service";
import { MnyImportService } from "@/import/mny/mny-import.service";
import { MnyParserService } from "@/import/mny/mny-parser.service";
import { MnyMarketRateService } from "@/import/mny/mny-market-rates.service";
import { MnyStagingService } from "@/import/mny/mny-staging.service";
import { ImportJob } from "@/import/mny/entities/import-job.entity";
import {
  MNY_FIXTURES,
  MnyFixtureName,
  readMnyFixture,
} from "@/import/mny/__fixtures__/mny-fixtures";
import { decryptMsisamInPlace } from "@/import/mny/msisam/msisam-decrypt";
import { withUserContext } from "@/common/db/with-context";
import { withScopedDb } from "@/common/db/scoped-db";
import {
  MappedCategoryAttributeSet,
  MappedCategoryAttributes,
} from "@/import/mny/map/map-category-attributes";
import { writeCategoryAttributes } from "@/import/mny/writers/write-category-attributes";

import {
  INTEGRATION_TYPEORM_OPTIONS,
  cleanTables,
  createTestUserDirect,
} from "../helpers/integration-setup";
import { applyRlsPolicies } from "../helpers/rls-setup";
import { holdLock, waitForLockWaiters } from "../helpers/race";
import { createTestCategory } from "../helpers/test-factories";

/**
 * Money's category groups, marks and tax lines, imported end to end
 * (docs/specs/category-tax-groups.md section 10, task I1): a real
 * fixture through `MnyImportService` into a fresh user on a real database,
 * where the composite same-owner foreign keys and the line-belongs-to-form key
 * (CT-2) decide, then the same file again into the same user, which must
 * reuse every group, form and line rather than add a second set.
 *
 * Every category is imported (`referencedOnlyCategories: false`): neither
 * fixture has banking rows, so by default no category would be.
 *
 * The translator is a double that marks German text, so the German case shows
 * that the names come from the user's stored language.
 */
describe("mny import: category groups, marks and tax lines (integration)", () => {
  let module: TestingModule;
  let dataSource: DataSource;
  let importService: MnyImportService;
  let staging: MnyStagingService;
  let jobs: MnyImportJobService;
  let userId: string;

  async function ensureCurrency(code: string): Promise<void> {
    await dataSource.query(
      `INSERT INTO currencies (code, name, symbol, decimal_places, is_active)
       VALUES ($1, $1, $1, 2, true) ON CONFLICT (code) DO NOTHING`,
      [code],
    );
  }

  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        TypeOrmModule.forRoot(INTEGRATION_TYPEORM_OPTIONS),
      ],
      providers: [
        MnyStagingService,
        MnyParserService,
        MnyMarketRateService,
        MnyImportJobService,
        MnyImportService,
        ImportPostProcessingService,
        TagsService,
        ActionHistoryService,
        {
          provide: I18nService,
          useValue: {
            translate: (
              _key: string,
              options: { lang?: string; defaultValue?: string },
            ) =>
              options.lang === "de"
                ? `DE ${options.defaultValue}`
                : options.defaultValue,
          },
        },
        {
          provide: NetWorthService,
          useValue: { recalculateAccount: async () => undefined },
        },
        {
          provide: SecurityPriceService,
          useValue: {
            backfillHistoricalPrices: async () => undefined,
            backfillTransactionPrices: async () => undefined,
          },
        },
        {
          provide: SecuritiesService,
          useValue: { recomputeBondPricesOfAccounts: async () => undefined },
        },
        {
          provide: ExchangeRateService,
          useValue: {
            backfillHistoricalRates: async () => undefined,
            resolveStoredRate: async () => ({ rate: null }),
            fillRateWindow: async () => ({ stored: 0, answered: true }),
          },
        },
        {
          provide: RateHistoryCatchUpService,
          useValue: { start: () => undefined },
        },
        { provide: UsersService, useValue: { deleteData: jest.fn() } },
        {
          provide: TransactionRulesApplierService,
          useValue: {
            loadRulesFor: async () => [],
            applyToNew: async () => [],
          },
        },
        {
          provide: CurrenciesService,
          useValue: {
            ensureCurrencyForUser: (_userId: string, code: string) =>
              ensureCurrency(code),
          },
        },
        {
          provide: HoldingsService,
          useFactory: (source: DataSource) =>
            new HoldingsService(null as never, null as never, source),
          inject: [DataSource],
        },
      ],
    }).compile();

    dataSource = module.get(DataSource);
    await applyRlsPolicies(dataSource);
    importService = module.get(MnyImportService);
    staging = module.get(MnyStagingService);
    jobs = module.get(MnyImportJobService);
    await ensureCurrency("USD");
    await ensureCurrency("EUR");
  });

  afterAll(async () => {
    await module?.close();
  });

  beforeEach(async () => {
    await cleanTables(dataSource, [
      "holdings",
      "investment_transactions",
      "transaction_splits",
      "transactions",
      "scheduled_transaction_splits",
      "scheduled_transactions",
      "security_prices",
      "securities",
      "import_jobs",
      "import_staged_files",
      "accounts",
      "categories",
      "category_groups",
      "tax_form_lines",
      "tax_forms",
      "payees",
      "exchange_rates",
    ]);
    // A fresh user for each case.
    userId = (await createTestUserDirect(dataSource)).id;
  });

  async function setLanguage(language: string): Promise<void> {
    await dataSource.query(
      `INSERT INTO user_preferences (user_id, language) VALUES ($1, $2)
       ON CONFLICT (user_id) DO UPDATE SET language = EXCLUDED.language`,
      [userId, language],
    );
  }

  async function runImport(fixture: MnyFixtureName): Promise<ImportJob> {
    const staged = await withUserContext(userId, () =>
      staging.stage(userId, {
        filename: MNY_FIXTURES[fixture].file,
        data: decryptMsisamInPlace(
          readMnyFixture(fixture),
          MNY_FIXTURES[fixture].password,
        ).buffer,
      }),
    );
    const job = await withUserContext(userId, () =>
      importService.start(userId, {
        stagedFileId: staged.id,
        options: { referencedOnlyCategories: false },
      }),
    );
    for (let attempt = 0; attempt < 300; attempt += 1) {
      const current = await withUserContext(userId, () =>
        jobs.findOne(userId, job.id),
      );
      if (
        current &&
        current.status !== "pending" &&
        current.status !== "running"
      ) {
        return current;
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error("import job did not finish");
  }

  /** The same file again: the content key a completed import keeps is what a wipe releases. */
  async function importAgain(fixture: MnyFixtureName): Promise<ImportJob> {
    await withUserContext(userId, () => jobs.releaseCommittedContent(userId));
    return runImport(fixture);
  }

  const count = async (sql: string): Promise<number> =>
    Number((await dataSource.query(sql, [userId]))[0].count);

  async function snapshot() {
    return {
      groups: await count(
        `SELECT COUNT(*) FROM category_groups WHERE user_id = $1`,
      ),
      forms: await count(`SELECT COUNT(*) FROM tax_forms WHERE user_id = $1`),
      lines: await count(
        `SELECT COUNT(*) FROM tax_form_lines WHERE user_id = $1`,
      ),
      categoriesInGroups: await count(
        `SELECT COUNT(*) FROM categories
          WHERE user_id = $1 AND category_group_id IS NOT NULL`,
      ),
      categoriesWithForm: await count(
        `SELECT COUNT(DISTINCT category_id) FROM category_tax_lines
          WHERE user_id = $1`,
      ),
      categoriesWithLine: await count(
        `SELECT COUNT(DISTINCT category_id) FROM category_tax_lines
          WHERE user_id = $1 AND tax_form_line_id IS NOT NULL`,
      ),
      links: await count(
        `SELECT COUNT(*) FROM category_tax_lines WHERE user_id = $1`,
      ),
    };
  }

  async function treatments(): Promise<Record<string, number>> {
    const rows: { tax_treatment: string; count: string }[] =
      await dataSource.query(
        `SELECT tax_treatment, COUNT(*) AS count FROM categories
          WHERE user_id = $1 AND tax_treatment IS NOT NULL
          GROUP BY tax_treatment`,
        [userId],
      );
    return Object.fromEntries(
      rows.map((row) => [row.tax_treatment, Number(row.count)]),
    );
  }

  describe("money2008.mny (US edition)", () => {
    it("creates the groups, the 7 US forms and 26 lines, and the 43 tax categories", async () => {
      const job = await runImport("money2008");

      expect(job.status).toBe("completed");
      const after = await snapshot();
      expect(after).toMatchObject({
        forms: 7,
        lines: 26,
        categoriesWithForm: 39,
      });
      expect(after.groups).toBeGreaterThan(0);
      expect(after.categoriesInGroups).toBeGreaterThanOrEqual(after.groups);
      expect(await treatments()).toEqual({
        TAXABLE_INCOME: 19,
        DEDUCTIBLE: 18,
        TAX_PAID: 6,
      });
      expect(
        await count(
          `SELECT COUNT(*) FROM tax_forms
            WHERE user_id = $1 AND jurisdiction = 'US'`,
        ),
      ).toBe(7);
      expect(
        await count(
          `SELECT COUNT(*) FROM tax_form_lines
            WHERE user_id = $1 AND external_ref LIKE 'TXF:%'`,
        ),
      ).toBe(26);
      // Import never sets a percentage (CT-3 is the user's to decide).
      expect(
        await count(
          `SELECT COUNT(*) FROM categories
            WHERE user_id = $1 AND tax_percentage IS NOT NULL`,
        ),
      ).toBe(0);
      expect(job.result!.categoryAttributes).toMatchObject({
        groupsCreated: after.groups,
        groupsReused: 0,
        taxFormsCreated: 7,
        taxFormsReused: 0,
        taxFormLinesCreated: 26,
        taxFormLinesReused: 0,
        taxCategoriesKept: 0,
      });
    });

    it("reuses every group, form and line on a second import into the same user", async () => {
      await runImport("money2008");
      const first = await snapshot();
      const firstTreatments = await treatments();

      const again = await importAgain("money2008");

      expect(again.status).toBe("completed");
      expect(await snapshot()).toEqual(first);
      expect(await treatments()).toEqual(firstTreatments);
      // Every category already holds its own settings: nothing is written.
      expect(again.result!.categoryAttributes).toMatchObject({
        groupsCreated: 0,
        taxFormsCreated: 0,
        taxFormLinesCreated: 0,
        categoriesUpdated: 0,
        taxCategoriesSet: 0,
      });
    });

    it("fills a blank form onto the form the user renamed, case ignored, and keeps the treatment the user set", async () => {
      await runImport("money2008");
      // Rename a form and a group to another case, clear the tax line off
      // one category and give it a treatment of the user's own.
      const [{ id: formId }] = await dataSource.query(
        `SELECT id FROM tax_forms WHERE user_id = $1 AND name = 'Schedule A'`,
        [userId],
      );
      await dataSource.query(
        `UPDATE tax_forms SET name = 'SCHEDULE A' WHERE id = $1`,
        [formId],
      );
      const [{ id: categoryId }] = await dataSource.query(
        `SELECT c.id FROM categories c
          WHERE c.user_id = $1
            AND EXISTS (SELECT 1 FROM category_tax_lines t
                         WHERE t.category_id = c.id AND t.tax_form_id = $2)
          ORDER BY c.name LIMIT 1`,
        [userId, formId],
      );
      await dataSource.query(
        `DELETE FROM category_tax_lines WHERE category_id = $1`,
        [categoryId],
      );
      await dataSource.query(
        `UPDATE categories SET tax_treatment = 'INFORMATIONAL' WHERE id = $1`,
        [categoryId],
      );
      const before = await snapshot();

      await importAgain("money2008");

      const after = await snapshot();
      expect(after.forms).toBe(before.forms);
      expect(after.lines).toBe(before.lines);
      const [row] = await dataSource.query(
        `SELECT c.tax_treatment, f.name AS form_name
           FROM categories c
           LEFT JOIN category_tax_lines t ON t.category_id = c.id
           LEFT JOIN tax_forms f ON f.id = t.tax_form_id
          WHERE c.id = $1
          ORDER BY t.position
          LIMIT 1`,
        [categoryId],
      );
      // The blank form is filled from the file, onto the user's renamed form;
      // the treatment the user set stays.
      expect(row).toEqual({
        tax_treatment: "INFORMATIONAL",
        form_name: "SCHEDULE A",
      });
    });
  });

  describe("sample-money2000-de.mny (no catalogue)", () => {
    it("puts its 21 lines on one neutral form in the user's language, with tax_include off on all 41 linked categories", async () => {
      await setLanguage("de");

      const job = await runImport("money2000De");

      expect(job.status).toBe("completed");
      const forms: { name: string; jurisdiction: string }[] =
        await dataSource.query(
          `SELECT name, jurisdiction FROM tax_forms WHERE user_id = $1`,
          [userId],
        );
      expect(forms).toEqual([
        { name: "DE Microsoft Money tax lines", jurisdiction: "de-AT" },
      ]);
      expect(await snapshot()).toMatchObject({
        forms: 1,
        lines: 21,
        categoriesWithForm: 41,
        categoriesWithLine: 41,
      });
      expect(
        await count(
          `SELECT COUNT(*) FROM categories
            WHERE user_id = $1 AND tax_include`,
        ),
      ).toBe(0);
      // CT-4: the settings are kept although the box is off.
      expect(
        await count(
          `SELECT COUNT(*) FROM categories c
            WHERE c.user_id = $1 AND c.tax_treatment IS NULL
              AND EXISTS (SELECT 1 FROM category_tax_lines t
                           WHERE t.category_id = c.id)`,
        ),
      ).toBe(0);
      const groups: { name: string }[] = await dataSource.query(
        `SELECT name FROM category_groups WHERE user_id = $1`,
        [userId],
      );
      expect(groups.length).toBeGreaterThan(0);
      expect(groups.every((group) => group.name.startsWith("DE "))).toBe(true);
      expect(job.result!.warnings).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ code: "neutralTaxLine", count: 21 }),
        ]),
      );
    });

    it("reuses the neutral form and lines on a second import", async () => {
      await setLanguage("de");
      await runImport("money2000De");
      const first = await snapshot();

      const again = await importAgain("money2000De");

      expect(again.status).toBe("completed");
      expect(await snapshot()).toEqual(first);
      expect(again.result!.categoryAttributes).toMatchObject({
        groupsCreated: 0,
        taxFormsCreated: 0,
        taxFormsReused: 0,
        taxFormLinesCreated: 0,
        categoriesUpdated: 0,
      });
    });
  });

  // VER-002: the abbreviation holders are read without a lock, so a person
  // may commit the same abbreviation on another category while the import
  // runs. Two real connections: the edit holds its uncommitted write, the
  // import's write waits on the unique index, the edit commits.
  describe("a concurrent abbreviation edit", () => {
    it("becomes the duplicate warning, and the import writes the category's other fields and commits", async () => {
      const parking = await createTestCategory(dataSource, userId, {
        name: "Parking",
      });
      const pets = await createTestCategory(dataSource, userId, {
        name: "Pets",
      });
      const entry: MappedCategoryAttributes = {
        handle: 10,
        fullName: "Automobile:Parking",
        categoryType: "expense",
        groupId: null,
        groupName: null,
        budgetMark: "WANT",
        abbreviation: "PK",
        comment: "Downtown lot",
        taxInclude: false,
        taxLines: [],
        taxTreatment: null,
      };
      const set: MappedCategoryAttributeSet = {
        byHandle: new Map([[entry.handle, entry]]),
        groups: [],
        forms: [],
        lines: [],
        editions: [],
        taxSources: { linked: 0, unlinked: 0, otherSourceTypes: 0 },
        warnings: [],
      };

      const edit = await holdLock(
        dataSource,
        `UPDATE categories SET abbreviation = 'pk' WHERE id = $1`,
        [pets.id],
      );
      let settled = false;
      const imported = withUserContext(userId, () =>
        withScopedDb(dataSource, (m) =>
          writeCategoryAttributes(
            m,
            userId,
            set,
            new Map([[entry.fullName, parking.id]]),
          ),
        ),
      ).finally(() => {
        settled = true;
      });
      imported.catch(() => undefined);
      await waitForLockWaiters(dataSource, 1, { stop: () => settled });
      await edit.release();
      const written = await imported;

      expect(written.warnings).toEqual([
        {
          code: "duplicateCategoryAbbreviation",
          subject: "Automobile:Parking",
          detail: "szAls=PK, kept on existing Pets",
        },
      ]);
      const rows: {
        id: string;
        abbreviation: string | null;
        budget_mark: string | null;
        description: string | null;
      }[] = await dataSource.query(
        `SELECT id, abbreviation, budget_mark, description FROM categories
          WHERE id = ANY($1::uuid[])`,
        [[parking.id, pets.id]],
      );
      const byId = new Map(rows.map((row) => [row.id, row]));
      expect(byId.get(parking.id)).toMatchObject({
        abbreviation: null,
        budget_mark: "WANT",
        description: "Downtown lot",
      });
      expect(byId.get(pets.id)?.abbreviation).toBe("pk");
    });
  });
});
