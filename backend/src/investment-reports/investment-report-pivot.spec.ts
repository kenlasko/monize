import { BadRequestException } from "@nestjs/common";
import {
  PivotPercentOf,
  PivotSortBy,
} from "../reports/entities/custom-report.entity";
import {
  InvestmentPivotField,
  InvestmentSortDirection,
  type InvestmentPivotConfig,
} from "./entities/investment-report.entity";
import type { ComputedHolding } from "./investment-report-data.service";
import { buildInvestmentPivot } from "./investment-report-pivot";
import { MAX_PIVOT_COLUMNS } from "../reports/report-pivot";

function holding(over: Partial<ComputedHolding>): ComputedHolding {
  return {
    accountId: "a1",
    accountName: "RRSP",
    securityId: "s1",
    symbol: "AAA",
    securityName: "Alpha",
    currencyCode: "USD",
    exchangeRate: 1,
    values: { securityType: "Stock", marketValue: 0 },
    ...over,
  };
}

const byAccountAndType: InvestmentPivotConfig = {
  rows: { field: InvestmentPivotField.ACCOUNT },
  columns: { field: InvestmentPivotField.SECURITY_TYPE },
  measure: "marketValue",
};

const holdings = [
  holding({ values: { securityType: "Stock", marketValue: 100 } }),
  holding({
    securityId: "s2",
    symbol: "BBB",
    values: { securityType: "ETF", marketValue: 50 },
  }),
  holding({
    accountId: "a2",
    accountName: "TFSA",
    securityId: "s3",
    symbol: "CCC",
    currencyCode: "EUR",
    exchangeRate: 1.5,
    values: { securityType: "Stock", marketValue: 20 },
  }),
];

/** A pivot in a two-place base currency unless told otherwise. */
const pivotOf = (
  rows: readonly ComputedHolding[],
  config: InvestmentPivotConfig,
  places = 2,
) => buildInvestmentPivot(rows, config, places);

describe("buildInvestmentPivot", () => {
  it("sums each holding's measure in the base currency into its cell and totals", () => {
    const pivot = pivotOf(holdings, byAccountAndType);
    expect(pivot.rows.headers.map((h) => h.label)).toEqual(["RRSP", "TFSA"]);
    expect(pivot.columns.headers.map((h) => h.label)).toEqual(["ETF", "Stock"]);
    expect(pivot.cells.a1).toEqual({
      ETF: { value: 50, count: 1 },
      Stock: { value: 100, count: 1 },
    });
    expect(pivot.cells.a2.Stock.value).toBe(30);
    expect(pivot.rowTotals.a1.value).toBe(150);
    expect(pivot.columnTotals.Stock.value).toBe(130);
    expect(pivot.grandTotal).toEqual({ value: 180, count: 3 });
  });

  it("withholds every figure a holding with no rate or value is part of, naming the known part", () => {
    const pivot = pivotOf(
      [
        ...holdings,
        holding({
          accountId: "a2",
          accountName: "TFSA",
          securityId: "s4",
          values: { securityType: "Stock", marketValue: 10 },
          exchangeRate: null,
        }),
      ],
      byAccountAndType,
    );
    expect(pivot.cells.a2.Stock).toEqual({
      value: null,
      knownValue: 30,
      incomplete: true,
      count: 2,
    });
    expect(pivot.rowTotals.a1.value).toBe(150);
    expect(pivot.grandTotal).toMatchObject({ value: null, knownValue: 180 });
  });

  it("counts holdings, which needs no rate", () => {
    const pivot = pivotOf(
      [...holdings, holding({ securityId: "s9", exchangeRate: null })],
      { ...byAccountAndType, measure: "count" },
    );
    expect(pivot.rowTotals.a1.value).toBe(3);
    expect(pivot.grandTotal?.value).toBe(4);
  });

  it("gives each cell its share of the stated whole", () => {
    const share = (percentOf: PivotPercentOf) =>
      pivotOf(holdings, { ...byAccountAndType, percentOf }).cells.a1.Stock
        .percentage;
    expect(share(PivotPercentOf.ROW)).toBeCloseTo(66.667);
    expect(share(PivotPercentOf.COLUMN)).toBeCloseTo(76.923);
    expect(share(PivotPercentOf.GRAND)).toBeCloseTo(55.556);
    expect(share(PivotPercentOf.NONE)).toBeUndefined();
  });

  it("orders an axis by its total when asked", () => {
    const pivot = pivotOf(holdings, {
      ...byAccountAndType,
      columns: {
        field: InvestmentPivotField.SECURITY_TYPE,
        sortBy: PivotSortBy.TOTAL,
        sortDirection: InvestmentSortDirection.DESC,
      },
    });
    expect(pivot.columns.headers.map((h) => h.label)).toEqual(["Stock", "ETF"]);
  });

  it("lays securities against currencies", () => {
    const pivot = pivotOf(holdings, {
      rows: { field: InvestmentPivotField.SECURITY },
      columns: { field: InvestmentPivotField.CURRENCY },
      measure: "marketValue",
    });
    expect(pivot.rows.headers.map((h) => h.label)).toEqual([
      "AAA",
      "BBB",
      "CCC",
    ]);
    expect(pivot.columnTotals.EUR.value).toBe(30);
  });

  it("refuses one field on both axes", () => {
    expect(() =>
      pivotOf(holdings, {
        ...byAccountAndType,
        columns: { field: InvestmentPivotField.ACCOUNT },
      }),
    ).toThrow(BadRequestException);
  });

  it("rounds each figure once, from its unrounded sum, at the base currency's places", () => {
    const thirds = [1, 2, 3].map((n) =>
      holding({
        securityId: `t${n}`,
        symbol: `T${n}`,
        exchangeRate: 1.0005,
        values: { securityType: "Stock", marketValue: 3.333 },
      }),
    );
    // 3 x 3.333 x 1.0005 = 10.0039985: 10.00 at two places, where summing
    // three cells already rounded to 3.33 would give 9.99.
    expect(pivotOf(thirds, byAccountAndType).grandTotal?.value).toBe(10);
    expect(pivotOf(thirds, byAccountAndType, 0).grandTotal?.value).toBe(10);
    expect(
      pivotOf(
        [holding({ values: { securityType: "Stock", marketValue: 10.00495 } })],
        byAccountAndType,
      ).grandTotal?.value,
    ).toBe(10);
  });

  it("refuses more columns than a pivot table can show", () => {
    const many = Array.from({ length: MAX_PIVOT_COLUMNS + 1 }, (_, n) =>
      holding({ securityId: `s${n}`, symbol: `S${n}` }),
    );
    expect(() =>
      pivotOf(many, {
        rows: { field: InvestmentPivotField.ACCOUNT },
        columns: { field: InvestmentPivotField.SECURITY },
        measure: "marketValue",
      }),
    ).toThrow(BadRequestException);
  });

  it("has no grand total without holdings", () => {
    expect(pivotOf([], byAccountAndType).grandTotal).toBeNull();
  });
});
