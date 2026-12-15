import type {
  TaxSummaryCategory,
  TaxSummaryPlan,
  TaxSummaryResponse,
  TaxSummarySection,
  TaxTotalFigure,
} from "./dto/tax-summary.dto";
import type { TaxTreatment } from "../categories/category-tax.types";
import {
  HIDDEN_PLAN_NAME,
  TAX_SUMMARY_LLM_MAX_CATEGORIES,
  toLlmTaxSummary,
} from "./tax-summary-llm";

const known = (value: number): TaxTotalFigure => ({
  headline: value,
  known: value,
});

function category(
  name: string,
  total: number | null,
  knownTotal: number,
  extra: Partial<TaxSummaryCategory> = {},
): TaxSummaryCategory {
  return {
    categoryId: `id-${name}`,
    name,
    percentage: null,
    total,
    knownTotal,
    claimable: total,
    knownClaimable: knownTotal,
    transactionCount: 2,
    withAttachmentCount: 1,
    missingCurrencies: [],
    requiredTagIds: [],
    requiredTagNames: [],
    payeeMode: "any",
    payeeIds: [],
    payeeNames: [],
    mixedRules: false,
    planTransactionCount: 0,
    ...extra,
  };
}

/** One section holding one form and one line over `categories`. */
function section(
  treatment: TaxTreatment,
  categories: TaxSummaryCategory[],
): TaxSummarySection {
  const total = categories.some((c) => c.total === null)
    ? null
    : categories.reduce((sum, c) => sum + (c.total ?? 0), 0);
  const knownTotal = categories.reduce((sum, c) => sum + c.knownTotal, 0);
  const claimable = categories.some((c) => c.claimable === null)
    ? null
    : categories.reduce((sum, c) => sum + (c.claimable ?? 0), 0);
  const knownClaimable = categories.reduce(
    (sum, c) => sum + c.knownClaimable,
    0,
  );
  const figures = { total, knownTotal, claimable, knownClaimable };
  return {
    treatment,
    ...figures,
    forms: [
      {
        formId: "form-1",
        formName: "Schedule A",
        copy: null,
        ...figures,
        lines: [
          {
            lineId: "line-1",
            lineNumber: "1",
            lineName: "Medical",
            ...figures,
            transactionCount: categories.length * 2,
            withAttachmentCount: categories.length,
            categories,
            plans: [],
          },
        ],
      },
    ],
  };
}

function response(
  overrides: Partial<TaxSummaryResponse> = {},
): TaxSummaryResponse {
  return {
    taxYear: {
      year: 2025,
      label: "2025-2026",
      startDate: "2025-04-06",
      endDate: "2026-04-05",
    },
    sections: [],
    totals: {
      taxableIncome: known(0),
      nonTaxableIncome: known(0),
      deductible: known(0),
      deductibleClaimable: known(0),
      credit: known(0),
      creditClaimable: known(0),
      taxPaid: known(0),
    },
    untrackedCategoryCount: 3,
    uncountedTransferCount: 0,
    untaggedRowCount: 0,
    currency: "CAD",
    missingCurrencies: [],
    excludedCount: 0,
    ...overrides,
  };
}

describe("toLlmTaxSummary", () => {
  it("names each line's categories with their amount, percentage and receipt count", () => {
    const result = toLlmTaxSummary(
      response({
        sections: [
          section("DEDUCTIBLE", [
            category("Client meals", 1200, 1200, {
              percentage: 50,
              claimable: 600,
              knownClaimable: 600,
            }),
          ]),
          section("TAXABLE_INCOME", [category("Salary", 80000, 80000)]),
        ],
        totals: {
          ...response().totals,
          taxableIncome: known(80000),
          deductible: known(1200),
          deductibleClaimable: known(600),
        },
      }),
    );

    expect(result).toMatchObject({
      taxYear: { label: "2025-2026", startDate: "2025-04-06" },
      currency: "CAD",
      fxComplete: true,
      missingCurrencies: [],
      untrackedCategoryCount: 3,
      categoryCount: 2,
      truncated: false,
    });
    expect(result.totals).toEqual({
      taxableIncome: 80000,
      nonTaxableIncome: 0,
      deductible: 1200,
      deductibleClaimable: 600,
      credit: 0,
      creditClaimable: 0,
      taxPaid: 0,
    });
    expect(result).not.toHaveProperty("knownSubtotals");
    expect(result).not.toHaveProperty("uncountedTransferCount");
    expect(result).not.toHaveProperty("omittedCategories");
    expect(result.sections[0]).toEqual({
      treatment: "DEDUCTIBLE",
      total: 1200,
      claimable: 600,
      forms: [
        {
          formName: "Schedule A",
          total: 1200,
          claimable: 600,
          lines: [
            {
              lineNumber: "1",
              lineName: "Medical",
              total: 1200,
              claimable: 600,
              transactionCount: 2,
              withAttachmentCount: 1,
              categories: [
                {
                  name: "Client meals",
                  total: 1200,
                  claimable: 600,
                  percentage: 50,
                  transactionCount: 2,
                  withAttachmentCount: 1,
                },
              ],
            },
          ],
        },
      ],
    });
    // A section no percentage can apply to carries no claimable figure.
    expect(result.sections[1]).not.toHaveProperty("claimable");
    expect(result.sections[1].forms[0].lines[0].categories[0]).toEqual({
      name: "Salary",
      total: 80000,
      transactionCount: 2,
      withAttachmentCount: 1,
    });
  });

  it("names the tags a line requires of a category, and the rows it left out for want of one (#3021)", () => {
    const result = toLlmTaxSummary(
      response({
        sections: [
          section("CREDIT", [
            category("Medical", 140, 140, {
              requiredTagIds: ["t1"],
              requiredTagNames: ["Family"],
            }),
            category("Vision", 40, 40),
          ]),
        ],
        untaggedRowCount: 2,
      }),
    );
    const [medical, vision] = result.sections[0].forms[0].lines[0].categories;
    expect(medical.requiredTags).toEqual(["Family"]);
    expect(vision).not.toHaveProperty("requiredTags");
    expect(JSON.stringify(result)).not.toContain('"t1"');
    expect(result.untaggedRowCount).toBe(2);
    expect(toLlmTaxSummary(response())).not.toHaveProperty("untaggedRowCount");
  });

  it("names the payees a line counts a category for, by name only (#3044)", () => {
    const result = toLlmTaxSummary(
      response({
        sections: [
          section("DEDUCTIBLE", [
            category("Donations", 300, 300, {
              payeeMode: "only",
              payeeIds: ["p1"],
              payeeNames: ["Red Cross"],
            }),
            category("Gifts", 50, 50, {
              payeeMode: "except",
              payeeIds: ["p2"],
              payeeNames: ["Cousin"],
            }),
            category("Dues", 20, 20),
            category("Medical", 70, 70, { mixedRules: true }),
          ]),
        ],
      }),
    );
    const [donations, gifts, dues, medical] =
      result.sections[0].forms[0].lines[0].categories;
    expect(medical).toMatchObject({ mixedRules: true });
    expect(medical).not.toHaveProperty("payeeMode");
    expect(dues).not.toHaveProperty("mixedRules");
    expect(donations).toMatchObject({
      payeeMode: "only",
      payees: ["Red Cross"],
    });
    expect(gifts).toMatchObject({ payeeMode: "except", payees: ["Cousin"] });
    expect(dues).not.toHaveProperty("payeeMode");
    expect(dues).not.toHaveProperty("payees");
    expect(JSON.stringify(result)).not.toContain('"p1"');
  });

  it("keeps a withheld total null, its known subtotal beside it, and names the currency", () => {
    const result = toLlmTaxSummary(
      response({
        sections: [
          section("DEDUCTIBLE", [
            category("Client meals", null, 100, {
              percentage: 50,
              claimable: null,
              knownClaimable: 50,
              missingCurrencies: ["EUR"],
            }),
            category("Donations", 300, 300),
          ]),
        ],
        totals: {
          ...response().totals,
          deductible: { headline: null, known: 400 },
          deductibleClaimable: { headline: null, known: 350 },
        },
        missingCurrencies: ["EUR"],
        excludedCount: 1,
      }),
    );

    expect(result.fxComplete).toBe(false);
    expect(result.missingCurrencies).toEqual(["EUR"]);
    expect(result.totals.deductible).toBeNull();
    expect(result.totals.deductibleClaimable).toBeNull();
    expect(result.knownSubtotals).toMatchObject({
      deductible: 400,
      deductibleClaimable: 350,
      taxableIncome: 0,
    });
    const deductible = result.sections[0];
    expect(deductible).toMatchObject({
      total: null,
      knownTotal: 400,
      claimable: null,
      knownClaimable: 350,
    });
    expect(deductible.forms[0].lines[0].categories).toEqual([
      {
        name: "Client meals",
        total: null,
        knownTotal: 100,
        claimable: null,
        knownClaimable: 50,
        percentage: 50,
        transactionCount: 2,
        withAttachmentCount: 1,
        missingCurrencies: ["EUR"],
      },
      {
        name: "Donations",
        total: 300,
        claimable: 300,
        transactionCount: 2,
        withAttachmentCount: 1,
      },
    ]);
  });

  it("is incomplete when only an informational section left a group out", () => {
    const result = toLlmTaxSummary(
      response({
        sections: [
          section("INFORMATIONAL", [
            category("Gifts", null, 0, { missingCurrencies: ["JPY"] }),
          ]),
        ],
        missingCurrencies: ["JPY"],
        excludedCount: 1,
      }),
    );

    expect(result.fxComplete).toBe(false);
    expect(result.sections[0]).toMatchObject({ total: null, knownTotal: 0 });
  });

  it("keeps the largest categories, says how many it left out and where, and keeps every total", () => {
    const small = [1, 2, 3].map((n) => category(`Small ${n}`, n, n));
    const large = [category("Large", 900, 900), category("Refund", -500, -500)];
    const result = toLlmTaxSummary(
      response({
        sections: [
          section("DEDUCTIBLE", [small[0], large[0], small[1]]),
          section("CREDIT", [small[2]]),
          section("TAX_PAID", [large[1]]),
        ],
      }),
      2,
    );

    expect(result).toMatchObject({
      categoryCount: 5,
      truncated: true,
      omittedCategories: 3,
    });
    const [deductible, credit, taxPaid] = result.sections;
    expect(deductible.total).toBe(903);
    expect(deductible.omittedCategories).toBe(2);
    expect(deductible.forms[0].omittedCategories).toBe(2);
    expect(deductible.forms[0].lines[0]).toMatchObject({
      total: 903,
      omittedCategories: 2,
    });
    expect(deductible.forms[0].lines[0].categories.map((c) => c.name)).toEqual([
      "Large",
    ]);
    // A section whose every category was left out keeps its figures.
    expect(credit).toMatchObject({
      total: 3,
      forms: [],
      omittedCategories: 1,
    });
    expect(taxPaid.forms[0].lines[0].categories.map((c) => c.name)).toEqual([
      "Refund",
    ]);
  });

  it("counts and keeps a category on several lines once, and sends it under each (#3016)", () => {
    const big = category("Interest", 900, 900);
    const small = category("Fees", 5, 5);
    const other = category("Tolls", 50, 50);
    const base = section("DEDUCTIBLE", [big, small]);
    const twoLines: TaxSummarySection = {
      ...base,
      forms: [
        {
          ...base.forms[0],
          lines: [
            base.forms[0].lines[0],
            {
              ...base.forms[0].lines[0],
              lineId: "line-2",
              lineNumber: "2",
              categories: [big, other],
            },
          ],
        },
      ],
    };
    const result = toLlmTaxSummary(response({ sections: [twoLines] }), 2);

    // Three categories, not four placements; the two largest are kept.
    expect(result).toMatchObject({
      categoryCount: 3,
      truncated: true,
      omittedCategories: 1,
    });
    const [line1, line2] = result.sections[0].forms[0].lines;
    expect(line1.categories.map((c) => c.name)).toEqual(["Interest"]);
    expect(line2.categories.map((c) => c.name)).toEqual(["Interest", "Tolls"]);
  });

  it("caps at the documented row count", () => {
    const many = Array.from(
      { length: TAX_SUMMARY_LLM_MAX_CATEGORIES + 1 },
      (_, i) => category(`C${i}`, i + 1, i + 1),
    );
    const result = toLlmTaxSummary(
      response({ sections: [section("DEDUCTIBLE", many)] }),
    );

    expect(result.omittedCategories).toBe(1);
    expect(
      result.sections[0].forms[0].lines[0].categories.map((c) => c.name),
    ).not.toContain("C0");
  });

  it("says how many deductible or credit transfers were left out (CT-7)", () => {
    const result = toLlmTaxSummary(response({ uncountedTransferCount: 2 }));

    expect(result.uncountedTransferCount).toBe(2);
  });

  describe("retirement plans on a line", () => {
    const plan = (extra: Partial<TaxSummaryPlan> = {}): TaxSummaryPlan => ({
      planId: "plan-1",
      kindId: "kind-1",
      name: "Ken's RRSP: Contribution",
      startDate: "2025-03-04",
      endDate: "2026-03-02",
      aligned: false,
      total: 9900,
      knownTotal: 9900,
      claimable: 9900,
      knownClaimable: 9900,
      transactionCount: 11,
      withAttachmentCount: 2,
      missingCurrencies: [],
      ...extra,
    });
    const withPlan = (
      treatment: TaxTreatment,
      categories: TaxSummaryCategory[],
      planNode = plan(),
    ) => {
      const base = section(treatment, categories);
      const [form] = base.forms;
      return response({
        sections: [
          {
            ...base,
            forms: [
              { ...form, lines: [{ ...form.lines[0], plans: [planNode] }] },
            ],
          },
        ],
      });
    };
    const lineOf = (llm: ReturnType<typeof toLlmTaxSummary>) =>
      llm.sections[0].forms[0].lines[0];

    it("carries the plan with its window and figures, and no id", () => {
      const line = lineOf(
        toLlmTaxSummary(withPlan("DEDUCTIBLE", [category("Fees", 10, 10)])),
      );

      expect(line.plans).toEqual([
        {
          name: "Ken's RRSP: Contribution",
          startDate: "2025-03-04",
          endDate: "2026-03-02",
          aligned: false,
          total: 9900,
          claimable: 9900,
          transactionCount: 11,
          withAttachmentCount: 2,
        },
      ]);
    });

    it("omits plans on a line that has none", () => {
      const line = lineOf(
        toLlmTaxSummary(
          response({
            sections: [section("DEDUCTIBLE", [category("Fees", 10, 10)])],
          }),
        ),
      );

      expect(line).not.toHaveProperty("plans");
    });

    it("keeps a line that has only a plan, and counts no category for it", () => {
      const llm = toLlmTaxSummary(withPlan("INFORMATIONAL", []));

      expect(lineOf(llm)).toMatchObject({ categories: [] });
      expect(lineOf(llm).plans).toHaveLength(1);
      expect(lineOf(llm).plans![0]).not.toHaveProperty("claimable");
      expect(llm).toMatchObject({ categoryCount: 0, truncated: false });
    });

    it("keeps a plan whose line lost every category to the cap", () => {
      const llm = toLlmTaxSummary(
        withPlan("DEDUCTIBLE", [category("Fees", 10, 10)]),
        0,
      );

      expect(lineOf(llm)).toMatchObject({
        categories: [],
        omittedCategories: 1,
      });
      expect(lineOf(llm).plans).toHaveLength(1);
    });

    it("keeps a withheld plan null beside its known part and names the currency", () => {
      const line = lineOf(
        toLlmTaxSummary(
          withPlan(
            "DEDUCTIBLE",
            [],
            plan({ total: null, claimable: null, missingCurrencies: ["USD"] }),
          ),
        ),
      );

      expect(line.plans![0]).toMatchObject({
        total: null,
        knownTotal: 9900,
        claimable: null,
        knownClaimable: 9900,
        missingCurrencies: ["USD"],
      });
    });

    it("hides the plan's name, and nothing else, when asked to", () => {
      const source = withPlan("DEDUCTIBLE", []);
      const shown = lineOf(toLlmTaxSummary(source)).plans![0];
      const hidden = lineOf(
        toLlmTaxSummary(source, undefined, { hidePlanNames: true }),
      ).plans![0];

      expect(hidden).toEqual({ ...shown, name: HIDDEN_PLAN_NAME });
    });
  });
});
