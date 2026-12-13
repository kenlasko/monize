import {
  MNY_FIXTURES,
  MnyFixtureName,
  readMnyFixture,
} from "../__fixtures__/mny-fixtures";
import {
  mnyCategory,
  mnyDefaults,
  mnyTaxSource,
  referenceData,
} from "../__fixtures__/mny-row-builders";
import {
  isMoneyNoGroup,
  moneyCategoryGroup,
} from "../model/money-category-groups";
import { moneyTaxCatalogueFor } from "../model/money-tax-lines";
import { MnyCategory, MnyTaxSource } from "../model/mny-rows";
import { openMnyFile } from "../msisam/open-mny";
import { MnyReferenceData } from "../tables/read-reference";
import { readMnyTables } from "../tables/read-mny-tables";
import {
  MappedCategoryAttributes,
  mapCategoryAttributes,
} from "./map-category-attributes";
import { mapCategories } from "./map-reference";

const INCOME_ROOT = 130;
const EXPENSE_ROOT = 131;

/** Money's two roots, which every category below hangs from. */
const ROOTS: MnyCategory[] = [
  mnyCategory({
    handle: INCOME_ROOT,
    name: "INCOME",
    level: 0,
    categoryType: -1,
  }),
  mnyCategory({
    handle: EXPENSE_ROOT,
    name: "EXPENSE",
    level: 0,
    categoryType: -1,
  }),
];

function expense(overrides: Partial<MnyCategory>): MnyCategory {
  return mnyCategory({ parent: EXPENSE_ROOT, categoryType: 0, ...overrides });
}

function income(overrides: Partial<MnyCategory>): MnyCategory {
  return mnyCategory({ parent: INCOME_ROOT, categoryType: 2, ...overrides });
}

function reference(
  categories: MnyCategory[],
  taxSources: MnyTaxSource[] = [],
  localeId = 4105,
): MnyReferenceData {
  return referenceData({
    defaults: mnyDefaults({ localeId }),
    categories: [...ROOTS, ...categories],
    taxSources,
  });
}

function map(ref: MnyReferenceData) {
  return mapCategoryAttributes({
    reference: ref,
    categories: mapCategories(ref, null),
  });
}

function attributesOf(
  ref: MnyReferenceData,
  handle: number,
): MappedCategoryAttributes {
  const found = map(ref).byHandle.get(handle);
  if (!found) {
    throw new Error(`no attributes for ${handle}`);
  }
  return found;
}

describe("mapCategoryAttributes", () => {
  describe("groups, marks, abbreviation and comment", () => {
    it("maps a category's group, mark, abbreviation and comment", () => {
      const ref = reference([
        expense({
          handle: 300,
          name: "Automobile",
          concept: 26,
          categoryType: 1,
          abbreviation: "EM",
          comment: "Both cars",
        }),
      ]);

      expect(attributesOf(ref, 300)).toEqual({
        handle: 300,
        fullName: "Automobile",
        categoryType: "expense",
        groupId: 26,
        groupName: "Automobile Expenses",
        budgetMark: "WANT",
        abbreviation: "EM",
        comment: "Both cars",
        taxInclude: false,
        taxLines: [],
        taxTreatment: null,
      });
      expect(map(ref).groups).toEqual([
        { id: 26, name: "Automobile Expenses" },
      ]);
    });

    it("lists each group in use once, in id order", () => {
      const ref = reference([
        income({ handle: 310, name: "Wages & Salary", concept: 32768 }),
        expense({ handle: 301, name: "Fuel", concept: 26 }),
        expense({ handle: 302, name: "Parking", concept: 26 }),
        expense({ handle: 303, name: "Misc", concept: -2 }),
      ]);

      expect(map(ref).groups.map((group) => group.id)).toEqual([26, 32768]);
      expect(attributesOf(ref, 303).groupId).toBeNull();
    });

    it("names groups through the translator it is given", () => {
      const ref = reference([
        expense({ handle: 300, name: "Auto", concept: 26 }),
      ]);
      const result = mapCategoryAttributes({
        reference: ref,
        categories: mapCategories(ref, null),
        translate: (key, fallback) =>
          key === "categories.moneyGroups.g26" ? "Fahrzeugkosten" : fallback,
      });

      expect(result.byHandle.get(300)?.groupName).toBe("Fahrzeugkosten");
      expect(result.groups).toEqual([{ id: 26, name: "Fahrzeugkosten" }]);
    });

    it("warns about a group id outside Money's list", () => {
      const ref = reference([
        expense({ handle: 300, name: "Odd", concept: 5 }),
      ]);
      const result = map(ref);

      expect(result.byHandle.get(300)?.groupId).toBeNull();
      expect(result.warnings).toEqual([
        { code: "unknownCategoryGroup", subject: "Odd", detail: "lConcept=5" },
      ]);
    });

    it.each([
      [0, "expense", "NEED"],
      [1, "expense", "WANT"],
      [2, "income", "REGULAR_INCOME"],
      [3, "income", "IRREGULAR_INCOME"],
    ] as const)(
      "maps lType %i on an %s category to %s",
      (lType, side, mark) => {
        const row =
          side === "income"
            ? income({ handle: 300, name: "Row", categoryType: lType })
            : expense({ handle: 300, name: "Row", categoryType: lType });

        expect(attributesOf(reference([row]), 300).budgetMark).toBe(mark);
      },
    );

    it("drops a mark that does not fit the type the tree gives the category", () => {
      // German Money 2000's Versicherung: income-typed under Ausgaben, beside
      // enough expense-typed categories to outvote it.
      const ref = reference([
        expense({ handle: 300, name: "Versicherung", categoryType: 3 }),
        expense({ handle: 301, name: "Auto" }),
        expense({ handle: 302, name: "Haus" }),
      ]);
      const result = map(ref);

      expect(result.byHandle.get(300)?.categoryType).toBe("expense");
      expect(result.byHandle.get(300)?.budgetMark).toBeNull();
      expect(result.warnings).toEqual([
        {
          code: "categoryMarkDropped",
          subject: "Versicherung",
          detail: "lType=3, type=expense",
        },
      ]);
    });

    it("leaves an unmarked category unmarked without a warning", () => {
      const ref = reference([
        expense({ handle: 300, name: "Zins", categoryType: -1 }),
        expense({ handle: 301, name: "Auto" }),
        expense({ handle: 302, name: "Haus" }),
      ]);
      const result = map(ref);

      expect(result.byHandle.get(300)?.budgetMark).toBeNull();
      expect(
        result.warnings.filter((w) => w.code === "categoryMarkDropped"),
      ).toEqual([]);
    });

    it("keeps an abbreviation on the lowest hcat when two differ only in case", () => {
      const ref = reference([
        expense({ handle: 302, name: "Dining", abbreviation: "do" }),
        expense({ handle: 301, name: "Donations", abbreviation: "DO" }),
      ]);
      const result = map(ref);

      expect(result.byHandle.get(301)?.abbreviation).toBe("DO");
      expect(result.byHandle.get(302)?.abbreviation).toBeNull();
      expect(result.warnings).toEqual([
        {
          code: "duplicateCategoryAbbreviation",
          subject: "Dining",
          detail: "szAls=do, kept on Donations",
        },
      ]);
    });

    it("drops an abbreviation longer than the 20 characters Monize stores", () => {
      const long = "A".repeat(21);
      const ref = reference([
        expense({ handle: 301, name: "Dining", abbreviation: long }),
        expense({
          handle: 302,
          name: "Donations",
          abbreviation: "B".repeat(20),
        }),
      ]);
      const result = map(ref);

      expect(result.byHandle.get(301)?.abbreviation).toBeNull();
      expect(result.byHandle.get(302)?.abbreviation).toBe("B".repeat(20));
      expect(result.warnings).toEqual([
        {
          code: "categoryAbbreviationTooLong",
          subject: "Dining",
          detail: `szAls=${long}`,
        },
      ]);
    });

    it("maps the parent a referenced-only import adds from its own row", () => {
      const ref = reference([
        expense({ handle: 300, name: "Automobile", concept: 26 }),
        expense({ handle: 301, name: "Fuel", parent: 300, level: 2 }),
      ]);
      const result = mapCategoryAttributes({
        reference: ref,
        categories: mapCategories(ref, new Set([301])),
      });

      expect(result.byHandle.get(300)?.groupId).toBe(26);
      expect(result.byHandle.get(301)?.fullName).toBe("Automobile:Fuel");
    });
  });

  describe("tax lines (Ken's file shapes, lcid 4105)", () => {
    const taxes = (overrides: Partial<MnyCategory>): MnyCategory =>
      expense({ parent: 320, level: 2, taxRelated: true, ...overrides });
    const TAXES = expense({ handle: 320, name: "Taxes" });

    it("treats a W-2 withholding line on an expense category as tax paid", () => {
      const ref = reference(
        [
          TAXES,
          taxes({ handle: 321, name: "Federal Income Tax", concept: 4 }),
          taxes({ handle: 322, name: "Local Income Tax", concept: 3 }),
        ],
        [
          mnyTaxSource({ handle: 1, sourceHandle: 321, refnum: 461 }),
          mnyTaxSource({ handle: 2, sourceHandle: 322, refnum: 463 }),
        ],
      );
      const result = map(ref);

      expect(result.byHandle.get(322)).toMatchObject({
        taxInclude: true,
        taxTreatment: "TAX_PAID",
        taxLines: [
          expect.objectContaining({
            formKey: "W-2",
            lineKey: "TXF:463",
            copy: null,
          }),
        ],
      });
      expect(result.forms).toEqual([
        {
          key: "W-2",
          name: "W-2",
          jurisdiction: "US",
          externalRef: "TXF:458",
        },
      ]);
      expect(result.lines).toEqual([
        {
          key: "TXF:461",
          formKey: "W-2",
          lineNumber: "2",
          name: "Federal income tax withheld",
          externalRef: "TXF:461",
        },
        {
          key: "TXF:463",
          formKey: "W-2",
          lineNumber: "19",
          name: "Local income tax withheld",
          externalRef: "TXF:463",
        },
      ]);
    });

    it("treats a tax group as tax paid whatever line it is on", () => {
      // Ken's CPP/QPP Contributions: group 4 on a T1 deduction line.
      const ref = reference(
        [TAXES, taxes({ handle: 321, name: "CPP/QPP", concept: 4 })],
        [mnyTaxSource({ sourceHandle: 321, refnum: 736 })],
      );

      expect(attributesOf(ref, 321)).toMatchObject({
        taxTreatment: "TAX_PAID",
        taxLines: [expect.objectContaining({ formKey: "T1 General" })],
      });
    });

    it("treats an expense line elsewhere as deductible", () => {
      const ref = reference(
        [expense({ handle: 300, name: "Mortgage", taxRelated: true })],
        [mnyTaxSource({ sourceHandle: 300, refnum: 283 })],
      );

      expect(attributesOf(ref, 300)).toMatchObject({
        taxTreatment: "DEDUCTIBLE",
        taxLines: [
          expect.objectContaining({
            formKey: "Schedule A",
            lineKey: "TXF:283",
          }),
        ],
      });
    });

    it("never gives an income category tax paid", () => {
      const ref = reference(
        [income({ handle: 300, name: "Wages", taxRelated: true, concept: 4 })],
        [mnyTaxSource({ sourceHandle: 300, refnum: 461 })],
      );

      expect(attributesOf(ref, 300).taxTreatment).toBe("TAXABLE_INCOME");
    });

    it("gives a transfer category deductible", () => {
      const ref = reference(
        [expense({ handle: 300, name: "RRSP", taxRelated: true, concept: 4 })],
        [mnyTaxSource({ sourceHandle: 300, refnum: 461 })],
      );
      const result = mapCategoryAttributes({
        reference: ref,
        categories: mapCategories(ref, null),
        typeOf: () => "transfer",
      });

      expect(result.byHandle.get(300)?.taxTreatment).toBe("DEDUCTIBLE");
    });

    it("sets a treatment from Include on Tax Reports alone", () => {
      const ref = reference([
        TAXES,
        taxes({ handle: 321, name: "State/Provincial", concept: 2 }),
        expense({ handle: 300, name: "Gifts", taxRelated: true }),
      ]);
      const result = map(ref);

      expect(result.byHandle.get(321)).toMatchObject({
        taxLines: [],
        taxTreatment: "TAX_PAID",
      });
      expect(result.byHandle.get(300)?.taxTreatment).toBe("DEDUCTIBLE");
    });

    it("keeps a line set with Include on Tax Reports off", () => {
      const ref = reference(
        [income({ handle: 300, name: "Interest", taxRelated: false })],
        [mnyTaxSource({ sourceHandle: 300, refnum: 287 })],
      );

      expect(attributesOf(ref, 300)).toMatchObject({
        taxInclude: false,
        taxTreatment: "TAXABLE_INCOME",
        taxLines: [
          expect.objectContaining({
            formKey: "Schedule B",
            lineKey: "TXF:287",
          }),
        ],
      });
    });

    it("leaves a category with neither unset", () => {
      const ref = reference([expense({ handle: 300, name: "Fun" })]);

      expect(attributesOf(ref, 300).taxTreatment).toBeNull();
    });

    it("records a form copy above the default", () => {
      const ref = reference(
        [income({ handle: 300, name: "Second job", taxRelated: true })],
        [mnyTaxSource({ sourceHandle: 300, refnum: 460, copy: 2 })],
      );

      expect(attributesOf(ref, 300).taxLines[0]?.copy).toBe("2");
    });

    it("links a form with no line when the file names a form header", () => {
      const ref = reference(
        [income({ handle: 300, name: "Pay", taxRelated: true })],
        [mnyTaxSource({ sourceHandle: 300, refnum: 458 })],
      );

      expect(attributesOf(ref, 300).taxLines).toEqual([
        { formKey: "W-2", lineKey: null, copy: null },
      ]);
      expect(map(ref).lines).toEqual([]);
    });

    it("shares one line between categories on the same refnum", () => {
      const ref = reference(
        [
          income({ handle: 300, name: "Salary" }),
          income({ handle: 301, name: "Bonus" }),
        ],
        [
          mnyTaxSource({ handle: 1, sourceHandle: 300, refnum: 460 }),
          mnyTaxSource({ handle: 2, sourceHandle: 301, refnum: 460 }),
        ],
      );
      const result = map(ref);

      expect(result.lines).toHaveLength(1);
      expect(result.taxSources).toEqual({
        linked: 2,
        unlinked: 0,
        otherSourceTypes: 0,
      });
    });

    it("keeps every line of a category with several rows, in htxsrc order (#3016)", () => {
      const ref = reference(
        [income({ handle: 300, name: "Salary" })],
        [
          mnyTaxSource({ handle: 9, sourceHandle: 300, refnum: 506 }),
          mnyTaxSource({ handle: 4, sourceHandle: 300, refnum: 460 }),
          mnyTaxSource({ handle: 6, sourceHandle: 300, refnum: 460, copy: 2 }),
        ],
      );
      const result = map(ref);

      expect(
        result.byHandle.get(300)?.taxLines.map((t) => [t.lineKey, t.copy]),
      ).toEqual([
        ["TXF:460", null],
        ["TXF:460", "2"],
        ["TXF:506", null],
      ]);
      expect(result.lines.map((line) => line.key).sort()).toEqual([
        "TXF:460",
        "TXF:506",
      ]);
      expect(result.warnings).toEqual([]);
    });

    it("keeps the first 20 lines of a category with more, and warns (#3016)", () => {
      // 25 distinct copies of the W-2 wages line, in htxsrc order.
      const ref = reference(
        [income({ handle: 300, name: "Salary" })],
        Array.from({ length: 25 }, (_, i) =>
          mnyTaxSource({
            handle: i + 1,
            sourceHandle: 300,
            refnum: 460,
            copy: i + 1,
          }),
        ),
      );
      const result = map(ref);

      const lines = result.byHandle.get(300)?.taxLines ?? [];
      expect(lines).toHaveLength(20);
      expect(lines[0].copy).toBeNull();
      expect(lines[19].copy).toBe("20");
      expect(result.warnings).toEqual([
        {
          code: "categoryTaxLineLimit",
          subject: "Salary",
          detail: "25 lines, kept 20",
        },
      ]);
    });

    it("keeps one line a category's rows name twice once", () => {
      const ref = reference(
        [income({ handle: 300, name: "Salary" })],
        [
          mnyTaxSource({ handle: 1, sourceHandle: 300, refnum: 460 }),
          mnyTaxSource({ handle: 2, sourceHandle: 300, refnum: 460 }),
        ],
      );

      expect(attributesOf(ref, 300).taxLines).toHaveLength(1);
    });

    it("reads only srct 1 rows as category links, and counts the rest", () => {
      const ref = reference(
        [income({ handle: 300, name: "Salary" })],
        [
          mnyTaxSource({ handle: 1, sourceType: 3, sourceHandle: 300 }),
          mnyTaxSource({ handle: 2, sourceHandle: 999 }),
        ],
      );
      const result = map(ref);

      expect(result.byHandle.get(300)?.taxLines).toEqual([]);
      expect(result.taxSources).toEqual({
        linked: 0,
        unlinked: 1,
        otherSourceTypes: 1,
      });
    });
  });

  describe("neutral lines (no catalogue, plan section 10.4)", () => {
    it("puts every refnum of a German file on one neutral form", () => {
      const ref = reference(
        [
          income({ handle: 300, name: "Kapital" }),
          income({ handle: 301, name: "Zinsen" }),
          expense({ handle: 302, name: "Steuer", concept: 4 }),
        ],
        [
          mnyTaxSource({ handle: 1, sourceHandle: 300, refnum: 574 }),
          mnyTaxSource({ handle: 2, sourceHandle: 301, refnum: 574 }),
          mnyTaxSource({ handle: 3, sourceHandle: 302, refnum: 607 }),
        ],
        3079,
      );
      const result = map(ref);

      expect(result.editions).toEqual([]);
      expect(result.forms).toEqual([
        {
          key: "Microsoft Money tax lines",
          name: "Microsoft Money tax lines",
          jurisdiction: "de-AT",
          externalRef: "MNY:3079",
        },
      ]);
      expect(result.lines.map((line) => [line.name, line.externalRef])).toEqual(
        [
          ["Line 574", "MNY:3079:574"],
          ["Line 607", "MNY:3079:607"],
        ],
      );
      // Type only: the tax group does not make a neutral line tax paid.
      expect(result.byHandle.get(302)?.taxTreatment).toBe("DEDUCTIBLE");
      expect(result.byHandle.get(300)?.taxTreatment).toBe("TAXABLE_INCOME");
      expect(result.warnings).toEqual([
        {
          code: "neutralTaxLine",
          subject: "Line 574",
          detail: "txn=574 lcid=3079",
        },
        {
          code: "neutralTaxLine",
          subject: "Line 607",
          detail: "txn=607 lcid=3079",
        },
      ]);
    });

    it("names an unmapped locale by its number", () => {
      const ref = reference(
        [income({ handle: 300, name: "Pay" })],
        [mnyTaxSource({ sourceHandle: 300, refnum: 1 })],
        9999,
      );

      expect(map(ref).forms[0].jurisdiction).toBe("lcid:9999");
    });

    it("makes a refnum the file's catalogue lacks neutral, beside catalogue lines", () => {
      const ref = reference(
        [
          income({ handle: 300, name: "Pay" }),
          income({ handle: 301, name: "Odd" }),
        ],
        [
          mnyTaxSource({ handle: 1, sourceHandle: 300, refnum: 460 }),
          mnyTaxSource({ handle: 2, sourceHandle: 301, refnum: 715 }),
        ],
        1033,
      );
      const result = map(ref);

      expect(result.forms.map((form) => form.name)).toEqual([
        "W-2",
        "Microsoft Money tax lines",
      ]);
      expect(result.byHandle.get(301)?.taxLines[0]?.lineKey).toBe(
        "MNY:1033:715",
      );
      expect(result.warnings).toEqual([
        {
          code: "neutralTaxLine",
          subject: "Line 715",
          detail: "txn=715 not in the US catalogue",
        },
      ]);
    });

    it("translates the neutral form and line names", () => {
      const ref = reference(
        [income({ handle: 300, name: "Kapital" })],
        [mnyTaxSource({ sourceHandle: 300, refnum: 574 })],
        3079,
      );
      const result = mapCategoryAttributes({
        reference: ref,
        categories: mapCategories(ref, null),
        translate: (key, fallback, args) =>
          key === "categories.moneyTaxLines.neutralLine"
            ? `Zeile ${String(args?.number)}`
            : key === "categories.moneyTaxLines.neutralForm"
              ? "Microsoft Money-Steuerzeilen"
              : fallback,
      });

      expect(result.forms[0].name).toBe("Microsoft Money-Steuerzeilen");
      expect(result.lines[0]).toMatchObject({
        name: "Zeile 574",
        formKey: "Microsoft Money-Steuerzeilen",
      });
    });

    it("says the locale is unknown when the file has no DHD row", () => {
      const ref = referenceData({
        categories: [...ROOTS, income({ handle: 300, name: "Pay" })],
        taxSources: [mnyTaxSource({ sourceHandle: 300, refnum: 460 })],
      });
      const result = map(ref);

      expect(result.forms[0]).toMatchObject({
        jurisdiction: "lcid:unknown",
        externalRef: "MNY:0",
      });
    });
  });
});

/**
 * The plan section 10.1 facts, over every committed fixture. Money 99 files
 * have no `TXSRC`; every fixture has the `CAT` columns.
 */
describe("category attributes over every fixture", () => {
  const ALL_FIXTURES = Object.keys(MNY_FIXTURES) as MnyFixtureName[];
  const tablesOf = (fixture: MnyFixtureName) =>
    readMnyTables(
      openMnyFile(readMnyFixture(fixture), MNY_FIXTURES[fixture].password),
    );

  it.each(ALL_FIXTURES)(
    "%s: every lConcept is a known group or no group",
    (fixture) => {
      const unknown = tablesOf(fixture)
        .reference.categories.map((row) => row.concept)
        .filter((id) => !moneyCategoryGroup(id) && !isMoneyNoGroup(id));
      expect(unknown).toEqual([]);
    },
  );

  it.each(ALL_FIXTURES)("%s: every lType is within -1..3", (fixture) => {
    const outside = tablesOf(fixture)
      .reference.categories.map((row) => row.categoryType)
      .filter((lType) => lType < -1 || lType > 3);
    expect(outside).toEqual([]);
  });

  it.each(ALL_FIXTURES)(
    "%s: every category link in TXSRC names a CAT row, and a catalogue file's refnums resolve",
    (fixture) => {
      const { reference } = tablesOf(fixture);
      const handles = new Set(reference.categories.map((row) => row.handle));
      const links = reference.taxSources.filter((row) => row.sourceType === 1);
      const catalogue = moneyTaxCatalogueFor(
        reference.defaults?.localeId ?? null,
      );

      expect(links.filter((row) => !handles.has(row.sourceHandle))).toEqual([]);
      if (catalogue) {
        expect(
          links
            .filter((row) => !catalogue.line(row.refnum))
            .map((r) => r.refnum),
        ).toEqual([]);
      }
    },
  );

  it.each(["money99", "money99Investments"] as const)(
    "%s has no TXSRC, so no tax line",
    (fixture) => {
      const tables = tablesOf(fixture);
      const result = mapCategoryAttributes({
        reference: tables.reference,
        categories: mapCategories(tables.reference, null),
      });

      expect(tables.reference.taxSources).toEqual([]);
      expect(result.lines).toEqual([]);
      // Its lcid (3082, Spanish) has no catalogue either.
      expect(result.editions).toEqual([]);
    },
  );

  it("German Money 2000: 21 neutral lines on one form, 41 categories, none included", () => {
    const tables = tablesOf("money2000De");
    const result = mapCategoryAttributes({
      reference: tables.reference,
      categories: mapCategories(tables.reference, null),
    });
    const linked = [...result.byHandle.values()].filter(
      (category) => category.taxLines.length > 0,
    );

    expect(tables.reference.defaults?.localeId).toBe(3079);
    expect(result.forms).toHaveLength(1);
    expect(result.forms[0].jurisdiction).toBe("de-AT");
    expect(result.lines).toHaveLength(21);
    expect(linked).toHaveLength(41);
    expect([...result.byHandle.values()].some((c) => c.taxInclude)).toBe(false);
    expect(
      result.warnings.filter((w) => w.code === "neutralTaxLine"),
    ).toHaveLength(21);
  });

  it("money2008: 39 category links on 26 US lines, and 9 srct 3 rows left out", () => {
    const tables = tablesOf("money2008");
    const result = mapCategoryAttributes({
      reference: tables.reference,
      categories: mapCategories(tables.reference, null),
    });
    const byName = new Map(
      [...result.byHandle.values()].map((c) => [c.fullName, c]),
    );

    expect(result.editions).toEqual(["US"]);
    expect(result.taxSources).toEqual({
      linked: 39,
      unlinked: 0,
      otherSourceTypes: 9,
    });
    expect(result.lines).toHaveLength(26);
    expect(result.forms).toHaveLength(7);
    expect(byName.get("Healthcare")?.groupName).toBe("Medical/Dental Expenses");
    expect(byName.get("Wages & Salary:Bonus")).toMatchObject({
      groupName: "Periodic Income",
      taxTreatment: "TAXABLE_INCOME",
      taxLines: [
        expect.objectContaining({ formKey: "W-2", lineKey: "TXF:460" }),
      ],
    });
    expect(byName.get("Taxes:Medicare Tax")?.taxTreatment).toBe("TAX_PAID");
    expect(result.warnings).toEqual([]);
  });
});
