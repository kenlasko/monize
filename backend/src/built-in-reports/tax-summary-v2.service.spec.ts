import { DataSource } from "typeorm";
import { Test, TestingModule } from "@nestjs/testing";
import { FxConversion } from "../common/fx-conversion";
import { TaxRecurringReportsService } from "./tax-recurring-reports.service";
import { RawRateBasis, ReportCurrencyService } from "./report-currency.service";
import { Category } from "../categories/entities/category.entity";
import { TaxForm } from "../tax-forms/entities/tax-form.entity";
import { CategoryTaxLine } from "../categories/entities/category-tax-line.entity";
import { TaxFormLine } from "../tax-forms/entities/tax-form-line.entity";
import { Tag } from "../tags/entities/tag.entity";
import { RetirementPlan } from "../retirement-plans/entities/retirement-plan.entity";
import type { TaxTreatment } from "../categories/category-tax.types";
import type { CategoryTaxLineRef } from "../categories/category-tax-line.types";
import {
  createScopedDbMocks,
  ManagerMock,
} from "../test-helpers/scoped-db-testing";
import { reportPlacesMock } from "../test-helpers/report-rate-testing";
import { CATEGORY_TAX_DEFAULTS } from "../test-helpers/category-testing";
import type { TaxSummaryResponse } from "./dto";

jest.mock("../common/db/scoped-db", () =>
  jest.requireActual("../test-helpers/scoped-db-testing").scopedDbMockModule(),
);

/**
 * Tax Summary v2 (docs/specs/category-tax-groups.md sections 8.3, 9
 * and 12): the sections, the claimable figures, receipt coverage, the tax
 * year and the FX gaps, over the rows the query returns. What the query
 * itself selects (CT-7's outgoing leg, the coverage join) is held by
 * test/integration/tax-summary-v2.integration.spec.ts.
 */
describe("TaxRecurringReportsService.getTaxSummary sections", () => {
  const userId = "user-1";
  let manager: ManagerMock;
  let service: TaxRecurringReportsService;
  let categoriesRepository: { find: jest.Mock };
  let formsRepository: { find: jest.Mock };
  let linesRepository: { find: jest.Mock };
  let taxLinesRepository: { find: jest.Mock };
  let currencyService: Record<string, jest.Mock>;

  const category = (
    id: string,
    name: string,
    categoryType: Category["categoryType"],
    tax: Partial<Category> = {},
    parentId: string | null = null,
  ): Category => ({
    id,
    userId,
    parentId,
    parent: null,
    children: [],
    name,
    description: null,
    icon: null,
    color: null,
    categoryType,
    autoSign: null,
    isSystem: false,
    ...CATEGORY_TAX_DEFAULTS,
    ...tax,
    createdAt: new Date("2025-01-01"),
  });

  const included = (
    treatment: TaxTreatment,
    extra: Partial<Category> = {},
  ): Partial<Category> => ({
    taxInclude: true,
    taxTreatment: treatment,
    ...extra,
  });

  const taxLine = (
    taxFormId: string,
    taxFormLineId: string | null = null,
    taxFormCopy: string | null = null,
    requiredTagIds: string[] = [],
    treatment: Pick<CategoryTaxLineRef, "taxTreatment" | "taxPercentage"> = {
      taxTreatment: null,
      taxPercentage: null,
    },
  ): CategoryTaxLineRef => ({
    taxFormId,
    taxFormLineId,
    taxFormCopy,
    requiredTagIds,
    ...treatment,
    payeeMode: "any" as const,
    payeeIds: [] as string[],
  });

  const form = (id: string, name: string): TaxForm =>
    ({ id, userId, name }) as TaxForm;
  const line = (
    id: string,
    taxFormId: string,
    lineNumber: string | null,
    name: string,
  ): TaxFormLine =>
    ({ id, userId, taxFormId, lineNumber, name }) as TaxFormLine;

  const row = (
    categoryId: string | null,
    amount: string,
    transactionId: string | null,
    extra: Record<string, unknown> = {},
  ) => ({
    category_id: categoryId,
    currency_code: "USD",
    amount,
    transaction_id: transactionId,
    has_attachment: false,
    transfer_leg: false,
    ...extra,
  });

  beforeEach(async () => {
    categoriesRepository = { find: jest.fn().mockResolvedValue([]) };
    formsRepository = { find: jest.fn().mockResolvedValue([]) };
    linesRepository = { find: jest.fn().mockResolvedValue([]) };
    // Each category's links, from the categories the read returned.
    taxLinesRepository = {
      find: jest.fn(async () => {
        const results = categoriesRepository.find.mock.results;
        const read = results[results.length - 1];
        const categories: Category[] = read ? await read.value : [];
        return categories.flatMap((c) =>
          (c.taxLines ?? []).map((link, position) => ({
            categoryId: c.id,
            position,
            taxFormId: link.taxFormId,
            taxFormLineId: link.taxFormLineId,
            taxFormCopy: link.taxFormCopy,
            requiredTags: link.requiredTagIds.map((tagId) => ({ tagId })),
            taxTreatment: link.taxTreatment,
            taxPercentage: link.taxPercentage,
            payees: link.payeeIds.map((payeeId) => ({
              payeeId,
              excluded: link.payeeMode === "except",
            })),
          })),
        );
      }),
    };
    currencyService = {
      getDefaultCurrency: jest.fn().mockResolvedValue("USD"),
      getReportPlaces: reportPlacesMock(),
      convertRow: jest.fn().mockImplementation((amount: number) => amount),
      buildConverter: jest.fn(),
    };
    currencyService.buildConverter.mockImplementation(
      async () => (amount: number, raw: RawRateBasis) => {
        const value = currencyService.convertRow(amount, raw);
        return value === null ? null : FxConversion.identity(value);
      },
    );
    const mocks = createScopedDbMocks([
      [Category, categoriesRepository as never],
      [TaxForm, formsRepository as never],
      [TaxFormLine, linesRepository as never],
      [CategoryTaxLine, taxLinesRepository as never],
      [Tag, { find: jest.fn().mockResolvedValue([]) } as never],
      // No plan: the summary is what its categories make it.
      [RetirementPlan, { find: jest.fn().mockResolvedValue([]) } as never],
    ]);
    manager = mocks.manager;
    manager.findOne.mockResolvedValue(null);
    manager.query.mockResolvedValue([]);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TaxRecurringReportsService,
        { provide: ReportCurrencyService, useValue: currencyService },
        { provide: DataSource, useValue: mocks.dataSource },
      ],
    }).compile();
    service = module.get(TaxRecurringReportsService);
  });

  const sectionOf = (result: TaxSummaryResponse, treatment: TaxTreatment) =>
    result.sections.find((s) => s.treatment === treatment);

  describe("the section 9 truth table, row for row", () => {
    const categories = [
      category(
        "salary",
        "Salary",
        "income",
        included("TAXABLE_INCOME", {
          taxLines: [taxLine("t1", "l-employment")],
        }),
      ),
      category("dining", "Dining", "expense"),
      category(
        "meals",
        "Client meals",
        "expense",
        included("DEDUCTIBLE", {
          taxPercentage: 50,
          taxLines: [taxLine("t2125", "l-meals")],
        }),
        "dining",
      ),
      category("health", "Healthcare", "expense"),
      category(
        "dental",
        "Dental",
        "expense",
        included("CREDIT", { taxLines: [taxLine("t1", "l-medical")] }),
        "health",
      ),
      category(
        "rrsp",
        "RRSP",
        "transfer",
        included("DEDUCTIBLE", {
          taxLines: [taxLine("t1", "l-rrsp")],
        }),
      ),
      category("taxes", "Taxes", "expense"),
      category(
        "federal",
        "Federal",
        "expense",
        included("TAX_PAID", { taxLines: [taxLine("t1", "l-tax")] }),
        "taxes",
      ),
      // Unticked: the treatment is kept (CT-4) and the report ignores it.
      category("groceries", "Groceries", "expense", {
        taxInclude: false,
        taxTreatment: "DEDUCTIBLE",
      }),
      category("donations", "Donations", "expense", included("DEDUCTIBLE")),
    ];
    const rows = [
      row("salary", "80000.00", "tx-salary"),
      row("meals", "-1200.00", "tx-meals"),
      row("dental", "-900.00", "tx-dental"),
      row("dental", "100.00", "tx-dental-refund"),
      // The outgoing leg only: the query returns no incoming leg (CT-7).
      row("rrsp", "-5000.00", "tx-rrsp-out", {
        transfer_leg: true,
        to_tax_advantaged: true,
      }),
      row("federal", "-12000.00", "tx-federal"),
      row("groceries", "-7000.00", "tx-groceries"),
      row("donations", "-300.00", "tx-donations"),
    ];
    let result: TaxSummaryResponse;

    beforeEach(async () => {
      categoriesRepository.find.mockResolvedValue(categories);
      formsRepository.find.mockResolvedValue([
        form("t1", "T1 General"),
        form("t2125", "T2125"),
      ]);
      linesRepository.find.mockResolvedValue([
        line("l-employment", "t1", "10100", "Employment income"),
        line("l-rrsp", "t1", "20800", "RRSP deduction"),
        line("l-medical", "t1", "33099", "Medical expenses"),
        line("l-tax", "t1", "43700", "Total income tax deducted"),
        line("l-meals", "t2125", "8523", "Meals and entertainment"),
      ]);
      manager.query.mockResolvedValue(rows);
      result = await service.getTaxSummary(userId, 2025);
    });

    it("Salary: Taxable income 80,000, claimable 80,000", () => {
      const section = sectionOf(result, "TAXABLE_INCOME")!;
      expect(section.forms[0].lines[0].categories[0]).toMatchObject({
        categoryId: "salary",
        name: "Salary",
        total: 80000,
        claimable: 80000,
        percentage: null,
      });
    });

    it("Dining : Client meals: Deductible 1,200, claimable 600 at 50%", () => {
      const section = sectionOf(result, "DEDUCTIBLE")!;
      const t2125 = section.forms.find((f) => f.formId === "t2125")!;
      expect(t2125.lines[0]).toMatchObject({
        lineId: "l-meals",
        lineNumber: "8523",
        lineName: "Meals and entertainment",
        total: 1200,
        claimable: 600,
      });
      expect(t2125.lines[0].categories[0]).toMatchObject({
        name: "Dining: Client meals",
        percentage: 50,
        total: 1200,
        knownTotal: 1200,
        claimable: 600,
        knownClaimable: 600,
      });
    });

    it("Healthcare : Dental: Tax credit 800, the refund lowering it", () => {
      const section = sectionOf(result, "CREDIT")!;
      expect(section).toMatchObject({ total: 800, claimable: 800 });
      expect(section.forms[0].lines[0].categories[0].name).toBe(
        "Healthcare: Dental",
      );
    });

    it("RRSP, outgoing leg: Deductible 5,000; no incoming leg counted", () => {
      const t1 = sectionOf(result, "DEDUCTIBLE")!.forms.find(
        (f) => f.formId === "t1",
      )!;
      expect(t1.lines).toEqual([
        expect.objectContaining({
          lineId: "l-rrsp",
          total: 5000,
          claimable: 5000,
        }),
      ]);
      const sql: string = manager.query.mock.calls[0][0];
      expect(sql).toMatch(/AND t\.is_transfer = true\s+AND t\.amount < 0/);
      expect(sql).toMatch(
        /AND ts\.transfer_account_id IS NOT NULL\s+AND ts\.amount < 0/,
      );
      expect(sql).toContain("tc.tax_include = true");
    });

    it("Taxes : Federal: Tax paid 12,000", () => {
      expect(sectionOf(result, "TAX_PAID")).toMatchObject({
        total: 12000,
        claimable: 12000,
      });
    });

    it("Groceries: not shown, counted in untrackedCategoryCount", () => {
      const ids = result.sections.flatMap((s) =>
        s.forms.flatMap((f) =>
          f.lines.flatMap((l) => l.categories.map((c) => c.categoryId)),
        ),
      );
      expect(ids).not.toContain("groceries");
      expect(result.untrackedCategoryCount).toBe(1);
    });

    it("Donations, no form: Deductible under Unassigned, last", () => {
      const forms = sectionOf(result, "DEDUCTIBLE")!.forms;
      expect(forms.map((f) => f.formName)).toEqual([
        "T1 General",
        "T2125",
        null,
      ]);
      expect(forms[2]).toMatchObject({
        formId: null,
        copy: null,
        total: 300,
        claimable: 300,
        lines: [expect.objectContaining({ lineId: null, lineNumber: null })],
      });
    });

    it("orders the sections by treatment and totals them", () => {
      expect(result.sections.map((s) => s.treatment)).toEqual([
        "TAXABLE_INCOME",
        "DEDUCTIBLE",
        "CREDIT",
        "TAX_PAID",
      ]);
      expect(sectionOf(result, "DEDUCTIBLE")).toMatchObject({
        total: 6500,
        claimable: 5900,
      });
      expect(result.totals).toEqual({
        taxableIncome: { headline: 80000, known: 80000 },
        nonTaxableIncome: { headline: 0, known: 0 },
        deductible: { headline: 6500, known: 6500 },
        deductibleClaimable: { headline: 5900, known: 5900 },
        credit: { headline: 800, known: 800 },
        creditClaimable: { headline: 800, known: 800 },
        taxPaid: { headline: 12000, known: 12000 },
      });
    });
  });

  it("counts a split's two tax categories once each and its parent once on their shared line", async () => {
    categoriesRepository.find.mockResolvedValue([
      category(
        "medical",
        "Medical",
        "expense",
        included("CREDIT", {
          taxLines: [taxLine("t1", "l-medical")],
        }),
      ),
      category(
        "vision",
        "Vision",
        "expense",
        included("CREDIT", {
          taxLines: [taxLine("t1", "l-medical")],
        }),
      ),
    ]);
    formsRepository.find.mockResolvedValue([form("t1", "T1 General")]);
    linesRepository.find.mockResolvedValue([
      line("l-medical", "t1", "33099", "Medical expenses"),
    ]);
    // One register transaction, split over two tax categories, with a
    // receipt on the parent; and a second, unreceipted one.
    manager.query.mockResolvedValue([
      row("medical", "-60.00", "tx-split", { has_attachment: true }),
      row("vision", "-40.00", "tx-split", { has_attachment: true }),
      row("medical", "-25.00", "tx-plain"),
    ]);

    const result = await service.getTaxSummary(userId, 2025);

    const medicalLine = sectionOf(result, "CREDIT")!.forms[0].lines[0];
    expect(medicalLine).toMatchObject({
      total: 125,
      transactionCount: 2,
      withAttachmentCount: 1,
    });
    expect(
      medicalLine.categories.map((c) => [
        c.name,
        c.total,
        c.transactionCount,
        c.withAttachmentCount,
      ]),
    ).toEqual([
      ["Medical", 85, 2, 1],
      ["Vision", 40, 1, 1],
    ]);
  });

  describe("a category on several tax form lines (#3016)", () => {
    beforeEach(() => {
      categoriesRepository.find.mockResolvedValue([
        category(
          "interest",
          "Mortgage interest",
          "expense",
          included("DEDUCTIBLE", {
            taxPercentage: 50,
            taxLines: [
              taxLine("schA", "l-8a"),
              taxLine("schA", "l-8b"),
              taxLine("state", "l-s1"),
              taxLine("schA", null, "2"),
            ],
          }),
        ),
        category(
          "points",
          "Points",
          "expense",
          included("DEDUCTIBLE", { taxLines: [taxLine("schA", "l-8a")] }),
        ),
      ]);
      formsRepository.find.mockResolvedValue([
        form("schA", "Schedule A"),
        form("state", "State return"),
      ]);
      linesRepository.find.mockResolvedValue([
        line("l-8a", "schA", "8a", "Home mortgage interest"),
        line("l-8b", "schA", "8b", "Interest not on a 1098"),
        line("l-s1", "state", "1", "Mortgage interest"),
      ]);
      manager.query.mockResolvedValue([
        row("interest", "-1000.00", "tx-interest"),
        row("points", "-200.00", "tx-points"),
      ]);
    });

    it("lists it under each of its lines", async () => {
      const result = await service.getTaxSummary(userId, 2025);
      const forms = sectionOf(result, "DEDUCTIBLE")!.forms;
      expect(
        forms.map((f) => [
          f.formName,
          f.copy,
          f.lines.map((l) => [
            l.lineNumber,
            l.total,
            l.categories.map((c) => c.name),
          ]),
        ]),
      ).toEqual([
        [
          "Schedule A",
          null,
          [
            ["8a", 1200, ["Mortgage interest", "Points"]],
            ["8b", 1000, ["Mortgage interest"]],
          ],
        ],
        ["Schedule A", "2", [[null, 1000, ["Mortgage interest"]]]],
        ["State return", null, [["1", 1000, ["Mortgage interest"]]]],
      ]);
    });

    it("counts it once in each form and once in its section and the totals", async () => {
      const result = await service.getTaxSummary(userId, 2025);
      const section = sectionOf(result, "DEDUCTIBLE")!;
      expect(section.forms[0]).toMatchObject({ total: 1200, claimable: 700 });
      expect(section).toMatchObject({ total: 1200, claimable: 700 });
      expect(result.totals.deductible).toEqual({
        headline: 1200,
        known: 1200,
      });
      expect(result.totals.deductibleClaimable).toEqual({
        headline: 700,
        known: 700,
      });
    });

    it("puts it in the Unassigned bucket when none of its forms resolves", async () => {
      formsRepository.find.mockResolvedValue([]);
      linesRepository.find.mockResolvedValue([]);
      const result = await service.getTaxSummary(userId, 2025);
      const forms = sectionOf(result, "DEDUCTIBLE")!.forms;
      expect(forms).toHaveLength(1);
      expect(forms[0]).toMatchObject({ formId: null, total: 1200 });
      expect(forms[0].lines[0].categories).toHaveLength(2);
    });
  });

  describe("a category treated differently on each line (#3047)", () => {
    beforeEach(() => {
      categoriesRepository.find.mockResolvedValue([
        category(
          "office",
          "Home office",
          "expense",
          included("DEDUCTIBLE", {
            taxPercentage: 50,
            taxLines: [
              taxLine("t2125", "l-office", null, [], {
                taxTreatment: "DEDUCTIBLE",
                taxPercentage: 30,
              }),
              taxLine("t1", "l-info", null, [], {
                taxTreatment: "INFORMATIONAL",
                taxPercentage: null,
              }),
              // A line from before #3047, holding no treatment of its own,
              // reports the category's: deductible at 50%.
              taxLine("state", "l-s1"),
            ],
          }),
        ),
      ]);
      formsRepository.find.mockResolvedValue([
        form("t2125", "T2125"),
        form("t1", "T1 General"),
        form("state", "State return"),
      ]);
      linesRepository.find.mockResolvedValue([
        line("l-office", "t2125", "9945", "Business-use-of-home expenses"),
        line("l-info", "t1", null, "Notes"),
        line("l-s1", "state", "1", "Home office"),
      ]);
      manager.query.mockResolvedValue([row("office", "-1000.00", "tx-office")]);
    });

    it("lists it in each line's treatment section, with that line's percentage", async () => {
      const result = await service.getTaxSummary(userId, 2025);
      const deductible = sectionOf(result, "DEDUCTIBLE")!;
      expect(
        deductible.forms.map((f) => [
          f.formName,
          f.lines.map((l) =>
            l.categories.map((c) => [
              c.name,
              c.percentage,
              c.total,
              c.claimable,
            ]),
          ),
        ]),
      ).toEqual([
        ["State return", [[["Home office", 50, 1000, 500]]]],
        ["T2125", [[["Home office", 30, 1000, 300]]]],
      ]);
      const informational = sectionOf(result, "INFORMATIONAL")!;
      expect(informational).toMatchObject({ total: 1000, claimable: 1000 });
      expect(informational.forms.map((f) => f.formName)).toEqual([
        "T1 General",
      ]);
    });

    it("counts its rows once in each section, the claim by its first line there", async () => {
      const result = await service.getTaxSummary(userId, 2025);
      // T2125 is the first deductible line in the category's order.
      expect(sectionOf(result, "DEDUCTIBLE")).toMatchObject({
        total: 1000,
        claimable: 300,
      });
      expect(result.totals.deductible).toEqual({ headline: 1000, known: 1000 });
      expect(result.totals.deductibleClaimable).toEqual({
        headline: 300,
        known: 300,
      });
    });
  });

  describe("a tax form line that requires tags (#3021)", () => {
    beforeEach(() => {
      categoriesRepository.find.mockResolvedValue([
        // Medical counts on line 330 only when tagged Family or Dependant, and
        // on the informational line with no tag required.
        category(
          "medical",
          "Medical",
          "expense",
          included("CREDIT", {
            taxLines: [
              taxLine("t1", "l-330", null, ["tag-family", "tag-dependant"]),
              taxLine("t1", "l-info"),
            ],
          }),
        ),
        // Daycare counts only on line 214, only when tagged Kids.
        category(
          "daycare",
          "Daycare",
          "expense",
          included("DEDUCTIBLE", {
            taxLines: [taxLine("t1", "l-214", null, ["tag-kids"])],
          }),
        ),
      ]);
      formsRepository.find.mockResolvedValue([form("t1", "T1 General")]);
      linesRepository.find.mockResolvedValue([
        line("l-330", "t1", "33099", "Medical expenses"),
        line("l-info", "t1", null, "Medical (all)"),
        line("l-214", "t1", "21400", "Child care expenses"),
      ]);
      manager.query.mockResolvedValue([
        row("medical", "-100.00", "tx-family", { tag_ids: ["tag-family"] }),
        row("medical", "-40.00", "tx-dep", {
          tag_ids: ["tag-dependant", "tag-other"],
        }),
        row("medical", "-25.00", "tx-mine", { tag_ids: ["tag-other"] }),
        row("medical", "-10.00", "tx-none", { tag_ids: null }),
        row("daycare", "-300.00", "tx-kids", { tag_ids: ["tag-kids"] }),
        row("daycare", "-50.00", "tx-untagged", { tag_ids: [] }),
      ]);
    });

    const linesOf = (result: TaxSummaryResponse, treatment: TaxTreatment) =>
      sectionOf(result, treatment)!.forms.flatMap((f) =>
        f.lines.map((l) => [
          l.lineName,
          l.total,
          l.transactionCount,
          l.categories.map((c) => [c.name, c.total]),
        ]),
      );

    it("counts a row on a line only when it carries one of the line's tags", async () => {
      const result = await service.getTaxSummary(userId, 2025);
      expect(linesOf(result, "CREDIT")).toEqual([
        ["Medical expenses", 140, 2, [["Medical", 140]]],
        ["Medical (all)", 175, 4, [["Medical", 175]]],
      ]);
      expect(linesOf(result, "DEDUCTIBLE")).toEqual([
        ["Child care expenses", 300, 1, [["Daycare", 300]]],
      ]);
    });

    it("names the tags each category's link to a line requires, for its drill", async () => {
      const result = await service.getTaxSummary(userId, 2025);
      const tagsByLine = sectionOf(result, "CREDIT")!.forms[0].lines.map(
        (l) => [l.lineName, l.categories.map((c) => c.requiredTagIds)],
      );
      expect(tagsByLine).toEqual([
        ["Medical expenses", [["tag-dependant", "tag-family"]]],
        ["Medical (all)", [[]]],
      ]);
    });

    it("counts each admitted row once in its form and section, whatever the lines it reached", async () => {
      const result = await service.getTaxSummary(userId, 2025);
      const credit = sectionOf(result, "CREDIT")!;
      expect(credit.forms[0]).toMatchObject({ total: 175 });
      expect(credit).toMatchObject({ total: 175 });
      expect(result.totals.credit).toEqual({ headline: 175, known: 175 });
    });

    it("leaves out, and counts, a row no line of its category admits", async () => {
      const result = await service.getTaxSummary(userId, 2025);
      expect(sectionOf(result, "DEDUCTIBLE")).toMatchObject({ total: 300 });
      expect(result.totals.deductible).toEqual({ headline: 300, known: 300 });
      expect(result.untaggedRowCount).toBe(1);
    });

    it("lets no left-out row withhold its category's currency group for want of a rate", async () => {
      currencyService.convertRow.mockImplementation(
        (amount: number, raw: RawRateBasis & { transaction_id?: string }) =>
          raw.transaction_id === "tx-untagged" ? null : amount,
      );
      const result = await service.getTaxSummary(userId, 2025);
      expect(sectionOf(result, "DEDUCTIBLE")).toMatchObject({ total: 300 });
      expect(result.missingCurrencies).toEqual([]);
      expect(result.excludedCount).toBe(0);
    });

    it("counts each transaction or split line left out", async () => {
      manager.query.mockResolvedValue([
        row("daycare", "-50.00", "tx-split", { tag_ids: [] }),
        row("daycare", "-20.00", "tx-split", { tag_ids: [] }),
        row("daycare", "-5.00", "tx-other", { tag_ids: [] }),
      ]);
      const result = await service.getTaxSummary(userId, 2025);
      expect(result.untaggedRowCount).toBe(3);
    });

    it("drops a category from its section when none of its rows carries a required tag", async () => {
      manager.query.mockResolvedValue([
        row("daycare", "-50.00", "tx-untagged", { tag_ids: [] }),
      ]);
      const result = await service.getTaxSummary(userId, 2025);
      expect(sectionOf(result, "DEDUCTIBLE")).toBeUndefined();
      expect(result.totals.deductible).toEqual({ headline: 0, known: 0 });
      expect(result.untaggedRowCount).toBe(1);
    });

    it("counts every row, and none untagged, when no line requires a tag", async () => {
      categoriesRepository.find.mockResolvedValue([
        category(
          "daycare",
          "Daycare",
          "expense",
          included("DEDUCTIBLE", { taxLines: [taxLine("t1", "l-214")] }),
        ),
      ]);
      const result = await service.getTaxSummary(userId, 2025);
      expect(sectionOf(result, "DEDUCTIBLE")).toMatchObject({ total: 350 });
      expect(result.untaggedRowCount).toBe(0);
    });
  });

  describe("a tax form line that counts or leaves out payees (#3044)", () => {
    const payeeLine = (
      taxFormLineId: string,
      payeeMode: "only" | "except",
      payeeIds: string[],
      requiredTagIds: string[] = [],
    ) => ({
      ...taxLine("t1", taxFormLineId, null, requiredTagIds),
      payeeMode,
      payeeIds,
    });

    beforeEach(() => {
      categoriesRepository.find.mockResolvedValue([
        // Donations count on line 349 only when paid to the charity, and on
        // line 999 for every payee but the cousin.
        category(
          "donations",
          "Donations",
          "expense",
          included("DEDUCTIBLE", {
            taxLines: [
              payeeLine("l-349", "only", ["p-charity"]),
              payeeLine("l-999", "except", ["p-cousin"]),
            ],
          }),
        ),
      ]);
      formsRepository.find.mockResolvedValue([form("t1", "T1 General")]);
      linesRepository.find.mockResolvedValue([
        line("l-349", "t1", "34900", "Donations and gifts"),
        line("l-999", "t1", "99900", "Other gifts"),
      ]);
      rowsRead = [
        row("donations", "-100.00", "tx-charity", { payee_id: "p-charity" }),
        row("donations", "-40.00", "tx-cousin", { payee_id: "p-cousin" }),
        row("donations", "-25.00", "tx-other", { payee_id: "p-other" }),
        row("donations", "-10.00", "tx-none", { payee_id: null }),
      ];
      // The rows, and the names of the payees the links name.
      manager.query.mockImplementation(async (sql: string) =>
        sql.includes("FROM payees")
          ? [
              { id: "p-charity", name: "Red Cross" },
              { id: "p-cousin", name: "Cousin" },
            ]
          : rowsRead,
      );
    });
    let rowsRead: ReturnType<typeof row>[] = [];

    const linesOf = (result: TaxSummaryResponse) =>
      sectionOf(result, "DEDUCTIBLE")!.forms[0].lines.map((l) => [
        l.lineName,
        l.total,
        l.transactionCount,
      ]);

    it("counts a row on an only-these line only when it is paid to one of them, and on an all-but line unless it is", async () => {
      const result = await service.getTaxSummary(userId, 2025);
      expect(linesOf(result)).toEqual([
        // Only the charity; a row with no payee is not one of them.
        ["Donations and gifts", 100, 1],
        // Every payee but the cousin; a row with no payee is kept.
        ["Other gifts", 135, 3],
      ]);
      expect(sectionOf(result, "DEDUCTIBLE")).toMatchObject({ total: 135 });
      expect(result.untaggedRowCount).toBe(1);
    });

    it("flags a category whose links with different payee rules share a line, naming no rule it does not follow", async () => {
      // One link names no line; the other's line was deleted, so both land on
      // the form with no line, each with its own payee rule.
      categoriesRepository.find.mockResolvedValue([
        category(
          "donations",
          "Donations",
          "expense",
          included("DEDUCTIBLE", {
            taxLines: [
              {
                ...taxLine("t1", null),
                payeeMode: "except",
                payeeIds: ["p-cousin"],
              },
              payeeLine("l-gone", "only", ["p-cousin"]),
            ],
          }),
        ),
      ]);
      const result = await service.getTaxSummary(userId, 2025);
      const [formOnly] = sectionOf(result, "DEDUCTIBLE")!.forms[0].lines;
      // Every row: the cousin's through one link, the rest through the other.
      expect(formOnly.total).toBe(175);
      expect(formOnly.categories[0]).toMatchObject({
        mixedRules: true,
        payeeMode: "any",
        payeeIds: [],
        requiredTagIds: [],
      });
    });

    it("does not flag links sharing a line when one of them counts every row", async () => {
      categoriesRepository.find.mockResolvedValue([
        category(
          "donations",
          "Donations",
          "expense",
          included("DEDUCTIBLE", {
            taxLines: [
              taxLine("t1", null),
              payeeLine("l-gone", "only", ["p-charity"]),
            ],
          }),
        ),
      ]);
      const result = await service.getTaxSummary(userId, 2025);
      const [formOnly] = sectionOf(result, "DEDUCTIBLE")!.forms[0].lines;
      expect(formOnly.total).toBe(175);
      expect(formOnly.categories[0]).toMatchObject({
        mixedRules: false,
        payeeMode: "any",
      });
    });

    it("keeps one payee rule for links sharing a line that agree on it", async () => {
      categoriesRepository.find.mockResolvedValue([
        category(
          "donations",
          "Donations",
          "expense",
          included("DEDUCTIBLE", {
            taxLines: [
              {
                ...taxLine("t1", null),
                payeeMode: "only",
                payeeIds: ["p-charity"],
              },
              payeeLine("l-gone", "only", ["p-charity"]),
            ],
          }),
        ),
      ]);
      const result = await service.getTaxSummary(userId, 2025);
      const [formOnly] = sectionOf(result, "DEDUCTIBLE")!.forms[0].lines;
      expect(formOnly.total).toBe(100);
      expect(formOnly.categories[0]).toMatchObject({
        mixedRules: false,
        payeeMode: "only",
        payeeIds: ["p-charity"],
      });
    });

    it("names the payee rule of each category's link to a line", async () => {
      const result = await service.getTaxSummary(userId, 2025);
      const rules = sectionOf(result, "DEDUCTIBLE")!.forms[0].lines.map((l) =>
        l.categories.map((c) => [c.payeeMode, c.payeeIds, c.payeeNames]),
      );
      expect(rules).toEqual([
        [["only", ["p-charity"], ["Red Cross"]]],
        [["except", ["p-cousin"], ["Cousin"]]],
      ]);
    });

    it("counts a row only when its tags and its payee both admit it", async () => {
      categoriesRepository.find.mockResolvedValue([
        category(
          "donations",
          "Donations",
          "expense",
          included("DEDUCTIBLE", {
            taxLines: [payeeLine("l-349", "only", ["p-charity"], ["tag-rcpt"])],
          }),
        ),
      ]);
      rowsRead = [
        row("donations", "-100.00", "tx-both", {
          payee_id: "p-charity",
          tag_ids: ["tag-rcpt"],
        }),
        row("donations", "-60.00", "tx-payee-only", {
          payee_id: "p-charity",
          tag_ids: [],
        }),
        row("donations", "-30.00", "tx-tag-only", {
          payee_id: "p-other",
          tag_ids: ["tag-rcpt"],
        }),
      ];
      const result = await service.getTaxSummary(userId, 2025);
      expect(sectionOf(result, "DEDUCTIBLE")).toMatchObject({ total: 100 });
      expect(result.untaggedRowCount).toBe(2);
    });
  });

  it("counts an investment posting in the amount and in neither coverage count", async () => {
    categoriesRepository.find.mockResolvedValue([
      category("fees", "Investment fees", "expense", included("DEDUCTIBLE")),
    ]);
    manager.query.mockResolvedValue([
      row("fees", "-10.00", "tx-fee", { has_attachment: true }),
      row("fees", "-15.00", null),
    ]);

    const result = await service.getTaxSummary(userId, 2025);

    expect(sectionOf(result, "DEDUCTIBLE")!.forms[0].lines[0]).toMatchObject({
      total: 25,
      transactionCount: 1,
      withAttachmentCount: 1,
    });
  });

  it("leaves a category with an unconvertible row out whole and names the currency", async () => {
    categoriesRepository.find.mockResolvedValue([
      category(
        "meals",
        "Client meals",
        "expense",
        included("DEDUCTIBLE", {
          taxPercentage: 50,
        }),
      ),
      category("donations", "Donations", "expense", included("DEDUCTIBLE")),
      category("salary", "Salary", "income"),
    ]);
    currencyService.convertRow.mockImplementation(
      (amount: number, raw: RawRateBasis) =>
        raw.currency_code === "EUR" ? null : amount,
    );
    manager.query.mockResolvedValue([
      row("meals", "-100.00", "tx-usd"),
      row("meals", "-80.00", "tx-eur", {
        currency_code: "EUR",
        tx_date: "2025-03-01",
      }),
      row("donations", "-300.00", "tx-donation"),
      row("salary", "1000.00", "tx-salary"),
    ]);

    const result = await service.getTaxSummary(userId, 2025);

    const deductible = sectionOf(result, "DEDUCTIBLE")!;
    const meals = deductible.forms[0].lines[0].categories.find(
      (c) => c.categoryId === "meals",
    )!;
    // The EUR group is excluded whole; the USD group of the same category
    // converts, so the known part is the USD row alone.
    expect(meals).toMatchObject({
      total: null,
      knownTotal: 100,
      claimable: null,
      knownClaimable: 50,
      missingCurrencies: ["EUR"],
    });
    expect(deductible).toMatchObject({
      total: null,
      knownTotal: 400,
      claimable: null,
      knownClaimable: 350,
    });
    expect(result.totals.deductible).toEqual({
      headline: null,
      known: 400,
    });
    expect(result.totals.deductibleClaimable).toEqual({
      headline: null,
      known: 350,
    });
    expect(result.missingCurrencies).toEqual(["EUR"]);
  });

  it("names a transfer leg's missing rate", async () => {
    categoriesRepository.find.mockResolvedValue([
      category("rrsp", "RRSP", "transfer", included("DEDUCTIBLE")),
      category("salary", "Salary", "income"),
    ]);
    currencyService.convertRow.mockImplementation(
      (amount: number, raw: RawRateBasis) =>
        raw.currency_code === "CAD" ? null : amount,
    );
    manager.query.mockResolvedValue([
      row("salary", "1000.00", "tx-salary"),
      row("rrsp", "-500.00", "tx-rrsp", {
        currency_code: "CAD",
        tx_date: "2025-03-01",
        transfer_leg: true,
        to_tax_advantaged: true,
      }),
    ]);

    const result = await service.getTaxSummary(userId, 2025);

    expect(result.totals.taxableIncome).toEqual({ headline: 0, known: 0 });
    expect(result.totals.deductible).toEqual({ headline: null, known: 0 });
    expect(result.missingCurrencies).toEqual(["CAD"]);
    expect(result.excludedCount).toBe(1);
  });

  it("withholds nothing for an unconvertible category the report does not show", async () => {
    categoriesRepository.find.mockResolvedValue([
      category("salary", "Salary", "income", included("TAXABLE_INCOME")),
      category("travel", "Travel", "expense"),
    ]);
    currencyService.convertRow.mockImplementation(
      (amount: number, raw: RawRateBasis) =>
        raw.currency_code === "JPY" ? null : amount,
    );
    manager.query.mockResolvedValue([
      row("salary", "1000.00", "tx-salary"),
      row("travel", "-5000", "tx-travel", {
        currency_code: "JPY",
        tx_date: "2025-03-01",
      }),
    ]);

    const result = await service.getTaxSummary(userId, 2025);

    expect(result.totals.taxableIncome).toEqual({
      headline: 1000,
      known: 1000,
    });
    expect(result.missingCurrencies).toEqual([]);
    expect(result.excludedCount).toBe(0);
    expect(result.untrackedCategoryCount).toBe(1);
  });

  it("reports a tax-included category with no treatment as informational, its type's direction", async () => {
    categoriesRepository.find.mockResolvedValue([
      category("moved", "Moved", "expense", {
        taxInclude: true,
        taxTreatment: null,
      }),
      category("gift", "Gift", "income", included("INFORMATIONAL")),
    ]);
    manager.query.mockResolvedValue([
      row("moved", "-70.00", "tx-1"),
      row("gift", "50.00", "tx-2"),
    ]);

    const result = await service.getTaxSummary(userId, 2025);

    const categories = sectionOf(result, "INFORMATIONAL")!.forms[0].lines[0]
      .categories;
    expect(categories.map((c) => [c.categoryId, c.total])).toEqual([
      ["gift", 50],
      ["moved", 70],
    ]);
  });

  it("reads no form when nothing tax-included moved", async () => {
    categoriesRepository.find.mockResolvedValue([
      category("salary", "Salary", "income"),
    ]);
    manager.query.mockResolvedValue([row("salary", "10.00", "tx")]);

    const result = await service.getTaxSummary(userId, 2025);

    expect(result.sections).toEqual([]);
    expect(formsRepository.find).not.toHaveBeenCalled();
    expect(result.untrackedCategoryCount).toBe(1);
  });

  it("leaves an uncounted deductible transfer out of every figure and counts it (CT-7)", async () => {
    categoriesRepository.find.mockResolvedValue([
      category("rrsp", "RRSP", "transfer", included("DEDUCTIBLE")),
    ]);
    manager.query.mockResolvedValue([
      row("rrsp", "-5000.00", "tx-in", {
        transfer_leg: true,
        to_tax_advantaged: true,
      }),
      row("rrsp", "-700.00", "tx-unflagged", { transfer_leg: true }),
      row("rrsp", "-300.00", "tx-withdrawal", {
        transfer_leg: true,
        from_tax_advantaged: true,
        to_tax_advantaged: false,
      }),
    ]);

    const result = await service.getTaxSummary(userId, 2025);

    expect(sectionOf(result, "DEDUCTIBLE")).toMatchObject({ total: 5000 });
    expect(
      sectionOf(result, "DEDUCTIBLE")!.forms[0].lines[0].transactionCount,
    ).toBe(1);
    expect(result.uncountedTransferCount).toBe(1);
    expect(result.untrackedCategoryCount).toBe(0);
    // The query returns both accounts' flags, for both the whole row and a
    // split's transfer line, and each line applies the rule under its own
    // treatment (#3047): a leg out of a tax-advantaged account counts on no
    // deductible line and is not reported.
    const sql: string = manager.query.mock.calls[0][0];
    expect(
      sql.match(
        /COALESCE\(a\.is_tax_advantaged, false\) as from_tax_advantaged/g,
      ),
    ).toHaveLength(2);
    expect(
      sql.match(
        /COALESCE\(da\.is_tax_advantaged, false\) as to_tax_advantaged/g,
      ),
    ).toHaveLength(2);
    expect(sql).not.toContain("tc.tax_treatment");
    expect(sql).toContain(
      "LEFT JOIN accounts da ON da.id = lt.account_id AND da.user_id = $1",
    );
    expect(sql).toMatch(
      /LEFT JOIN accounts da ON da\.id = ts\.transfer_account_id\s+AND da\.user_id = \$1/,
    );
  });

  describe("CT-7 under each line's own treatment (#3047)", () => {
    beforeEach(() => {
      // The category is informational; its T1 line claims the transfer as a
      // deduction.
      categoriesRepository.find.mockResolvedValue([
        category(
          "rrsp",
          "RRSP",
          "transfer",
          included("INFORMATIONAL", {
            taxLines: [
              taxLine("t1", "l-rrsp", null, [], {
                taxTreatment: "DEDUCTIBLE",
                taxPercentage: null,
              }),
            ],
          }),
        ),
      ]);
      formsRepository.find.mockResolvedValue([form("t1", "T1 General")]);
      linesRepository.find.mockResolvedValue([
        line("l-rrsp", "t1", "20800", "RRSP deduction"),
      ]);
    });

    it("leaves a withdrawal out of a deductible line though the category is informational", async () => {
      manager.query.mockResolvedValue([
        row("rrsp", "-5000.00", "tx-in", {
          transfer_leg: true,
          to_tax_advantaged: true,
        }),
        row("rrsp", "-2000.00", "tx-out", {
          transfer_leg: true,
          from_tax_advantaged: true,
        }),
        row("rrsp", "-700.00", "tx-unflagged", { transfer_leg: true }),
      ]);

      const result = await service.getTaxSummary(userId, 2025);

      expect(sectionOf(result, "DEDUCTIBLE")).toMatchObject({ total: 5000 });
      expect(sectionOf(result, "INFORMATIONAL")).toBeUndefined();
      expect(result.uncountedTransferCount).toBe(1);
      expect(result.untaggedRowCount).toBe(0);
    });

    it("counts a withdrawal on an informational line of a deductible category, and names the deductible line's refusal", async () => {
      categoriesRepository.find.mockResolvedValue([
        category(
          "rrsp",
          "RRSP",
          "transfer",
          included("DEDUCTIBLE", {
            taxLines: [
              taxLine("t1", "l-rrsp"),
              taxLine("t1", "l-info", null, [], {
                taxTreatment: "INFORMATIONAL",
                taxPercentage: null,
              }),
            ],
          }),
        ),
      ]);
      linesRepository.find.mockResolvedValue([
        line("l-rrsp", "t1", "20800", "RRSP deduction"),
        line("l-info", "t1", null, "Notes"),
      ]);
      manager.query.mockResolvedValue([
        row("rrsp", "-2000.00", "tx-out", {
          transfer_leg: true,
          from_tax_advantaged: true,
        }),
        row("rrsp", "-700.00", "tx-unflagged", { transfer_leg: true }),
      ]);

      const result = await service.getTaxSummary(userId, 2025);

      expect(sectionOf(result, "DEDUCTIBLE")).toBeUndefined();
      expect(sectionOf(result, "INFORMATIONAL")).toMatchObject({
        total: 2700,
      });
      expect(result.uncountedTransferCount).toBe(1);
    });
  });

  it("reports no uncounted transfer when every transfer counted", async () => {
    manager.query.mockResolvedValue([]);

    const result = await service.getTaxSummary(userId, 2025);

    expect(result.uncountedTransferCount).toBe(0);
  });

  describe("the tax year", () => {
    it("runs 6 April to 5 April from the user's preference, labelled N-(N+1)", async () => {
      manager.findOne.mockResolvedValue({
        taxYearStartMonth: 4,
        taxYearStartDay: 6,
      });

      const result = await service.getTaxSummary(userId, 2025);

      expect(result.taxYear).toEqual({
        year: 2025,
        label: "2025-2026",
        startDate: "2025-04-06",
        endDate: "2026-04-05",
      });
      expect(manager.query.mock.calls[0][1]).toEqual([
        userId,
        "2025-04-06",
        "2026-04-05",
        "USD",
      ]);
    });

    it("is the one today falls in when no year is asked for", async () => {
      manager.findOne.mockResolvedValue({
        taxYearStartMonth: 4,
        taxYearStartDay: 6,
      });

      const before = await service.getTaxSummary(
        userId,
        undefined,
        "2026-04-05",
      );
      const on = await service.getTaxSummary(userId, undefined, "2026-04-06");

      expect(before.taxYear.label).toBe("2025-2026");
      expect(on.taxYear.label).toBe("2026-2027");
      expect(manager.query.mock.calls[0][1].slice(1, 3)).toEqual([
        "2025-04-06",
        "2026-04-05",
      ]);
    });

    it("is the calendar year, labelled N, with no preference row", async () => {
      const result = await service.getTaxSummary(userId, 2024);

      expect(result.taxYear).toEqual({
        year: 2024,
        label: "2024",
        startDate: "2024-01-01",
        endDate: "2024-12-31",
      });
    });
  });
});
