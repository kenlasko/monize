import { DataSource } from "typeorm";
import { Category } from "../categories/entities/category.entity";
import { CategoryTaxLine } from "../categories/entities/category-tax-line.entity";
import { FxConversion } from "../common/fx-conversion";
import { Tag } from "../tags/entities/tag.entity";
import { TaxForm } from "../tax-forms/entities/tax-form.entity";
import { TaxFormLine } from "../tax-forms/entities/tax-form-line.entity";
import { CATEGORY_TAX_DEFAULTS } from "../test-helpers/category-testing";
import {
  createScopedDbMocks,
  ManagerMock,
} from "../test-helpers/scoped-db-testing";
import type { RetirementPlanRow } from "../retirement-plans/retirement-plan-row";
import {
  loadRetirementPlanTaxRows,
  type RetirementPlanTaxKind,
} from "../retirement-plans/retirement-plan-tax";
import type {
  RawRateBasis,
  ReportCurrencyService,
} from "./report-currency.service";
import { TaxRecurringReportsService } from "./tax-recurring-reports.service";
import type { RawTaxRow } from "./tax-summary-query";

jest.mock("../common/db/scoped-db", () =>
  jest.requireActual("../test-helpers/scoped-db-testing").scopedDbMockModule(),
);
jest.mock("../retirement-plans/retirement-plan-tax", () => ({
  ...jest.requireActual("../retirement-plans/retirement-plan-tax"),
  loadRetirementPlanTaxRows: jest.fn(),
}));

const loadPlans = jest.mocked(loadRetirementPlanTaxRows);

/**
 * The retirement plan nodes in the Tax Summary (docs/specs/retirement-accounts.md
 * section 8) over the rows the two reads return. What the reads select is held
 * by test/integration/tax-summary-retirement-plans.integration.spec.ts.
 */
describe("getTaxSummary with retirement plans", () => {
  const userId = "user-1";
  let manager: ManagerMock;
  let service: TaxRecurringReportsService;
  let categoryRows: RawTaxRow[];
  let attachedIds: string[];
  let categories: Category[];
  let taxLines: Partial<CategoryTaxLine>[];
  const formsRepository = { find: jest.fn() };

  const category = (id: string, over: Partial<Category> = {}): Category =>
    ({
      id,
      userId,
      parentId: null,
      name: id,
      categoryType: "expense",
      ...CATEGORY_TAX_DEFAULTS,
      ...over,
    }) as Category;

  const link = (categoryId: string, taxFormLineId: string | null) => ({
    categoryId,
    position: 0,
    taxFormId: "t1",
    taxFormLineId,
    taxFormCopy: null,
    requiredTags: [],
    taxTreatment: null,
    taxPercentage: null,
    payees: [],
  });

  const taxRow = (
    categoryId: string,
    amount: string,
    transactionId: string,
    extra: Partial<RawTaxRow> = {},
  ): RawTaxRow => ({
    category_id: categoryId,
    currency_code: "CAD",
    amount,
    transaction_id: transactionId,
    split_id: null,
    has_attachment: false,
    transfer_leg: false,
    ...extra,
  });

  const planRow = (
    transactionId: string,
    amount: string,
    extra: Partial<RetirementPlanRow> = {},
  ): RetirementPlanRow => ({
    transactionId,
    splitId: null,
    accountId: "acc",
    date: "2026-06-15",
    amount,
    transferIn: true,
    kindId: "k",
    otherLeg: { transactionId: `${transactionId}-out`, splitId: null },
    currency_code: "CAD",
    ...extra,
  });

  const planKind = (
    over: Partial<RetirementPlanTaxKind> = {},
  ): RetirementPlanTaxKind => ({
    planId: "rrsp",
    planName: "Ken's RRSP",
    kindId: "k",
    kindName: "Contribution",
    treatment: "DEDUCTIBLE",
    taxFormId: "t1",
    taxFormLineId: "l20800",
    taxFormCopy: null,
    startDate: "2026-03-03",
    endDate: "2027-03-01",
    aligned: false,
    rows: [planRow("p1", "600"), planRow("p2", "400")],
    ...over,
  });

  const withPlans = (kinds: RetirementPlanTaxKind[], keys: string[] = []) =>
    loadPlans.mockResolvedValue({ kinds, countedKeys: new Set(keys) });

  const summary = () => service.getTaxSummary(userId, 2026);

  beforeEach(() => {
    jest.clearAllMocks();
    categoryRows = [];
    attachedIds = [];
    categories = [];
    taxLines = [];
    formsRepository.find.mockResolvedValue([
      { id: "t1", userId, name: "T1 General" },
      { id: "t2", userId, name: "T2" },
    ]);
    const mocks = createScopedDbMocks([
      [Category, { find: jest.fn(async () => categories) }],
      [TaxForm, formsRepository],
      [
        TaxFormLine,
        {
          find: jest.fn().mockResolvedValue([
            {
              id: "l20800",
              taxFormId: "t1",
              lineNumber: "20800",
              name: "RRSP",
            },
            {
              id: "l22100",
              taxFormId: "t1",
              lineNumber: "22100",
              name: "Fees",
            },
          ]),
        },
      ],
      [CategoryTaxLine, { find: jest.fn(async () => taxLines) }],
      [Tag, { find: jest.fn().mockResolvedValue([]) }],
    ]);
    manager = mocks.manager;
    manager.findOne.mockResolvedValue(null);
    manager.query.mockImplementation(async (sql: string) =>
      sql.includes("ANY($2::uuid[])")
        ? attachedIds.map((id) => ({ transaction_id: id }))
        : categoryRows,
    );
    const currency: Pick<
      jest.Mocked<ReportCurrencyService>,
      "getDefaultCurrency" | "getReportPlaces" | "buildConverter"
    > = {
      getDefaultCurrency: jest.fn().mockResolvedValue("CAD"),
      getReportPlaces: jest.fn().mockResolvedValue(2),
      buildConverter: jest
        .fn()
        .mockResolvedValue((amount: number, row: RawRateBasis) =>
          row.currency_code === "CAD" ? FxConversion.identity(amount) : null,
        ),
    };
    service = new TaxRecurringReportsService(
      mocks.dataSource as unknown as DataSource,
      currency as unknown as ReportCurrencyService,
    );
    withPlans([]);
  });

  const deductible = { taxInclude: true, taxTreatment: "DEDUCTIBLE" } as const;

  it("folds a node once into its line, its form and its section, with no category row", async () => {
    withPlans([planKind()]);

    const result = await summary();

    const figures = {
      total: 1000,
      knownTotal: 1000,
      claimable: 1000,
      knownClaimable: 1000,
    };
    expect(result.sections).toEqual([
      {
        treatment: "DEDUCTIBLE",
        ...figures,
        forms: [
          {
            formId: "t1",
            formName: "T1 General",
            copy: null,
            ...figures,
            lines: [
              {
                lineId: "l20800",
                lineNumber: "20800",
                lineName: "RRSP",
                ...figures,
                transactionCount: 2,
                withAttachmentCount: 0,
                categories: [],
                plans: [
                  {
                    planId: "rrsp",
                    kindId: "k",
                    name: "Ken's RRSP: Contribution",
                    startDate: "2026-03-03",
                    endDate: "2027-03-01",
                    aligned: false,
                    ...figures,
                    transactionCount: 2,
                    withAttachmentCount: 0,
                    missingCurrencies: [],
                  },
                ],
              },
            ],
          },
        ],
      },
    ]);
    expect(result.totals.deductible).toEqual({ headline: 1000, known: 1000 });
    expect(result.totals.deductibleClaimable).toEqual({
      headline: 1000,
      known: 1000,
    });
    expect(result.excludedCount).toBe(0);
  });

  it("shares the line of a category there, and adds to its form and section beside another line", async () => {
    categories = [
      category("spousal", deductible),
      category("fees", deductible),
    ];
    taxLines = [link("spousal", "l20800"), link("fees", "l22100")];
    categoryRows = [
      taxRow("spousal", "-250", "tx-1"),
      taxRow("fees", "-30", "tx-2"),
    ];
    withPlans([
      planKind({ planId: "b", planName: "Plan 10" }),
      planKind({ planId: "a", planName: "Plan 2", rows: [planRow("p3", "5")] }),
    ]);

    const [section] = (await summary()).sections;

    expect(section.total).toBe(1285);
    expect(section.forms).toHaveLength(1);
    expect(section.forms[0].total).toBe(1285);
    const [line, other] = section.forms[0].lines;
    expect(line).toMatchObject({
      lineId: "l20800",
      total: 1255,
      claimable: 1255,
      transactionCount: 4,
    });
    expect(line.categories.map((c) => [c.name, c.total])).toEqual([
      ["spousal", 250],
    ]);
    // Names sort with their numbers in order.
    expect(line.plans.map((p) => [p.name, p.total])).toEqual([
      ["Plan 2: Contribution", 5],
      ["Plan 10: Contribution", 1000],
    ]);
    expect(other).toMatchObject({ lineId: "l22100", total: 30, plans: [] });
  });

  it("puts a kind with no form, or a form since deleted, in Unassigned, and one with no line under the form", async () => {
    withPlans([
      planKind({ kindId: "none", taxFormId: null, taxFormLineId: null }),
      // The copy a deleted form leaves behind names no form's copy.
      planKind({ kindId: "gone", taxFormId: "deleted", taxFormCopy: "Ken" }),
      planKind({ kindId: "form-only", taxFormLineId: null }),
    ]);

    const [section] = (await summary()).sections;

    expect(
      section.forms.map((f) => [
        f.formId,
        f.copy,
        f.lines.map((l) => [l.lineId, l.plans.map((p) => p.kindId)]),
      ]),
    ).toEqual([
      ["t1", null, [[null, ["form-only"]]]],
      [null, null, [[null, ["none", "gone"]]]],
    ]);
    expect(section.total).toBe(3000);
  });

  it("keeps each copy of a form apart", async () => {
    withPlans([
      planKind({ kindId: "ken", taxFormCopy: "Ken" }),
      planKind({ kindId: "any" }),
    ]);

    const [section] = (await summary()).sections;

    expect(section.forms.map((f) => [f.copy, f.total])).toEqual([
      [null, 1000],
      ["Ken", 1000],
    ]);
  });

  it.each(["CREDIT", "INFORMATIONAL"] as const)(
    "raises a %s section by what was contributed, a reversal lowering it",
    async (treatment) => {
      withPlans([
        planKind({
          treatment,
          rows: [
            planRow("p1", "600"),
            planRow("p2", "-150", { transferIn: false, otherLeg: null }),
          ],
        }),
      ]);

      const result = await summary();

      expect(result.sections.map((s) => [s.treatment, s.total])).toEqual([
        [treatment, 450],
      ]);
      expect(result.totals.credit.headline).toBe(
        treatment === "CREDIT" ? 450 : 0,
      );
      expect(result.totals.deductible.headline).toBe(0);
    },
  );

  it("withholds a node's total for a row with no rate, keeps the known part and names the currency", async () => {
    withPlans([
      planKind({
        rows: [
          planRow("p1", "600"),
          planRow("p2", "50", { currency_code: "USD", tx_date: "2026-06-15" }),
          planRow("p3", "70", { currency_code: "USD", tx_date: "2026-07-15" }),
        ],
      }),
    ]);

    const result = await summary();

    const withheld = {
      total: null,
      knownTotal: 600,
      claimable: null,
      knownClaimable: 600,
    };
    expect(result.sections[0]).toMatchObject(withheld);
    expect(result.sections[0].forms[0].lines[0].plans[0]).toMatchObject({
      ...withheld,
      transactionCount: 3,
      missingCurrencies: ["USD"],
    });
    expect(result.totals.deductible).toEqual({ headline: null, known: 600 });
    expect(result.missingCurrencies).toEqual(["USD"]);
    expect(result.excludedCount).toBe(1);
  });

  it("counts a split's two lines as one transaction, and a receipt on either leg once", async () => {
    attachedIds = ["p1", "p2-out"];
    withPlans([
      planKind({
        rows: [
          planRow("p1", "10", { splitId: "s1" }),
          planRow("p1", "20", { splitId: "s2" }),
          planRow("p2", "30"),
          planRow("p3", "40"),
        ],
      }),
    ]);

    const [section] = (await summary()).sections;

    expect(section.forms[0].lines[0].plans[0]).toMatchObject({
      total: 100,
      transactionCount: 3,
      withAttachmentCount: 2,
    });
    expect(section.forms[0].lines[0]).toMatchObject({
      transactionCount: 3,
      withAttachmentCount: 2,
    });
  });

  it("drops every row a treated kind counted from each figure and count, and keeps a sibling split line", async () => {
    categories = [
      category("rrsp", { ...deductible, categoryType: "transfer" }),
      category("plain"),
    ];
    categoryRows = [
      // Into an account not flagged tax-advantaged: CT-7 would report it.
      taxRow("rrsp", "-600", "t1", { transfer_leg: true }),
      taxRow("rrsp", "-5", "t2", {
        transfer_leg: true,
        split_id: "s1",
        currency_code: "USD",
        to_tax_advantaged: true,
      }),
      taxRow("plain", "80", "t3"),
      taxRow("rrsp", "-40", "t2", {
        transfer_leg: true,
        split_id: "s2",
        to_tax_advantaged: true,
      }),
      // An investment posting names no transaction and is never dropped.
      taxRow("rrsp", "-1", "", { transaction_id: null }),
    ];
    withPlans([], ["t1|", "t2|s1", "t3|"]);

    const result = await summary();

    expect(result.totals.deductible).toEqual({ headline: 41, known: 41 });
    expect(result.uncountedTransferCount).toBe(0);
    expect(result.untrackedCategoryCount).toBe(0);
    expect(result.missingCurrencies).toEqual([]);
    // t1 and t2, whose two lines are one transaction the plan took part of.
    expect(
      result.sections[0].forms[0].lines[0].categories[0].planTransactionCount,
    ).toBe(2);
  });

  it("asks the plans for the tax year and the incoming legs' dates, in the report's currency", async () => {
    categoryRows = [
      taxRow("rrsp", "-600", "t1", { counterpart_date: "2027-01-02" }),
      taxRow("rrsp", "-600", "t2", { counterpart_date: null }),
    ];

    await summary();

    expect(loadPlans).toHaveBeenCalledWith(expect.anything(), userId, {
      taxYear: expect.objectContaining({ year: 2026 }),
      convertTo: "CAD",
      incomingDates: ["2027-01-02"],
    });
  });

  it("with no plan reads no receipt and no form, and shows nothing", async () => {
    const result = await summary();

    expect(result.sections).toEqual([]);
    expect(manager.query).toHaveBeenCalledTimes(1);
    expect(formsRepository.find).not.toHaveBeenCalled();
  });
});
