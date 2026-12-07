import { BenchmarkData } from "../domain/benchmark";
import { BondTerms, parseBondTerms } from "../domain/bond-terms";
import { BondEngineInput } from "./bond-engine-types";

/**
 * Terms and data for the specs of the monthly-compounding primitives
 * (`docs/specs/us-savings-bonds.md`). Neutral names: the engine knows no
 * country. The benchmark values are the semiannual rates section 6 lists.
 */

type Doc = Record<string, any>;

export const MONTHLY_BENCHMARK = "TEST_SEMIANNUAL_INFLATION";

/** A composite-rate bond: 60 half-years from the first of the purchase month, a reference amount of 25. */
export function compositeDocument(fixedRate: string): Doc {
  return {
    schemaVersion: 1,
    instrument: {
      issuerCountryCode: "XX",
      issuerCode: "XX_ISSUER",
      programCode: "TEST",
      seriesCode: "TEST-1",
      currency: "XXX",
      marketability: "RETAIL_REDEEMABLE",
      faceValue: "0.01",
    },
    saleWindow: null,
    schedule: {
      anchor: "LOT_PURCHASE_DATE",
      periodMonths: 6,
      periodCount: 60,
      rollDay: "FIRST_OF_PURCHASE_MONTH",
      calendarId: "NEUTRAL",
    },
    accrual: { type: "WHOLE_MONTHS_COMPOUND" },
    principalRule: { type: "FIXED_NOMINAL" },
    rateRule: {
      type: "FIXED_PLUS_INFLATION_COMPOSITE",
      fixedRate,
      benchmarkId: MONTHLY_BENCHMARK,
      rateDecimals: 4,
    },
    capitalization: {
      type: "COMPOUND_AT_PERIOD_END",
      baseRounding: "PER_PERIOD",
    },
    redemption: {
      type: "ON_DEMAND",
      earliestDaysAfterPurchase: 0,
      earliestMonthsAfterPurchase: 12,
      latestDaysBeforeMaturity: 0,
      blackouts: [],
      penalties: [
        {
          type: "FORFEIT_LAST_MONTHS_INTEREST",
          months: 3,
          untilMonthsAfterPurchase: 60,
        },
      ],
      proceedsFloor: null,
    },
    rounding: {
      moneyDecimals: 2,
      mode: "HALF_UP",
      basis: "REFERENCE_AMOUNT",
      referenceAmount: "25",
    },
    source: { provider: "TEST", url: "https://example.test", document: "doc" },
  };
}

/** A fixed-rate bond stated for 40 periods, doubled at 240 months, a reference amount of 12.5. */
export function fixedDocument(annualRate: string): Doc {
  const doc = compositeDocument("0");
  doc.rateRule = { type: "FIXED", annualRate, validPeriods: 40 };
  doc.valueFloor = {
    type: "GUARANTEED_MULTIPLE_AT_MONTHS",
    months: 240,
    multiple: "2",
  };
  doc.rounding.referenceAmount = "12.5";
  return doc;
}

export const compositeTerms = (
  fixedRate: string,
  change: (doc: Doc) => void = () => undefined,
): BondTerms => {
  const doc = compositeDocument(fixedRate);
  change(doc);
  return parseBondTerms(doc);
};

export const fixedTerms = (
  annualRate: string,
  change: (doc: Doc) => void = () => undefined,
): BondTerms => {
  const doc = fixedDocument(annualRate);
  change(doc);
  return parseBondTerms(doc);
};

/** The semiannual rates announced each 1 May and 1 November, as fractions. */
const CHANGES: readonly (readonly [string, string])[] = [
  ["2001-05-01", "0.0144"],
  ["2001-11-01", "0.0119"],
  ["2014-11-01", "0.0074"],
  ["2015-05-01", "-0.0080"],
  ["2015-11-01", "0.0077"],
  ["2016-05-01", "0.0008"],
  ["2021-11-01", "0.0356"],
  ["2022-05-01", "0.0481"],
  ["2022-11-01", "0.0324"],
  ["2023-05-01", "0.0169"],
  ["2023-11-01", "0.0197"],
  ["2024-05-01", "0.0148"],
  ["2024-11-01", "0.0095"],
  ["2025-05-01", "0.0143"],
  ["2025-11-01", "0.0156"],
  ["2026-05-01", "0.0167"],
  ["2026-11-01", "0.0204"],
];

export function inflationData(coveredThrough = "2027-04-30"): BenchmarkData {
  return {
    kind: "STEP",
    publisher: "Test publisher",
    changes: CHANGES.filter(([from]) => from <= coveredThrough).map(
      ([effectiveFrom, value]) => ({ effectiveFrom, value }),
    ),
    coveredThrough,
  };
}

const everyDay = { id: "NEUTRAL", isBusinessDay: () => true };

/** An engine input for `quantity` units (cents) bought on `purchaseDate`. */
export function monthlyInput(
  terms: BondTerms,
  purchaseDate: string,
  quantity: number,
  asOf: string,
  extra: Partial<BondEngineInput> = {},
): BondEngineInput {
  return {
    terms,
    termsVersion: 1,
    announcedRates: new Map(),
    benchmarks: new Map([[MONTHLY_BENCHMARK, inflationData()]]),
    calendars: new Map([[everyDay.id, everyDay]]),
    lot: { purchaseDate, quantity },
    asOf,
    ...extra,
  };
}
