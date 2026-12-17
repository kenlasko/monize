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

describe("buildInvestmentPivot", () => {
  it("sums each holding's measure in the base currency into its cell and totals", () => {
    const pivot = buildInvestmentPivot(holdings, byAccountAndType);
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
    const pivot = buildInvestmentPivot(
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
    const pivot = buildInvestmentPivot(
      [...holdings, holding({ securityId: "s9", exchangeRate: null })],
      { ...byAccountAndType, measure: "count" },
    );
    expect(pivot.rowTotals.a1.value).toBe(3);
    expect(pivot.grandTotal?.value).toBe(4);
  });

  it("gives each cell its share of the stated whole", () => {
    const share = (percentOf: PivotPercentOf) =>
      buildInvestmentPivot(holdings, { ...byAccountAndType, percentOf }).cells
        .a1.Stock.percentage;
    expect(share(PivotPercentOf.ROW)).toBeCloseTo(66.667);
    expect(share(PivotPercentOf.COLUMN)).toBeCloseTo(76.923);
    expect(share(PivotPercentOf.GRAND)).toBeCloseTo(55.556);
    expect(share(PivotPercentOf.NONE)).toBeUndefined();
  });

  it("orders an axis by its total when asked", () => {
    const pivot = buildInvestmentPivot(holdings, {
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
    const pivot = buildInvestmentPivot(holdings, {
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
      buildInvestmentPivot(holdings, {
        ...byAccountAndType,
        columns: { field: InvestmentPivotField.ACCOUNT },
      }),
    ).toThrow(BadRequestException);
  });

  it("has no grand total without holdings", () => {
    expect(buildInvestmentPivot([], byAccountAndType).grandTotal).toBeNull();
  });
});
