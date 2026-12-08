import { readFileSync } from "fs";
import { join } from "path";
import { BenchmarkData } from "../../domain/benchmark";
import { BondTerms, parseBondTerms } from "../../domain/bond-terms";
import { valueBondLot } from "../../engine/bond-engine";
import { calendars } from "./golden-support";
import savingsCases from "./savings-cases.json";
import { ratePageUrl } from "./savings/fetch-savings";
import { fetchSeries } from "./series/fetch-series";
import { fakeFetch } from "./series/fixture-helpers";
import { US_I_BOND_INFLATION } from "./us-benchmarks";
import { parseIBondInflation } from "./us-i-bond-inflation";

// The savings bond goldens of `docs/specs/us-savings-bonds.md` section 6, end
// to end: each series is fetched from the rate page saved from TreasuryDirect
// on 2026-12-07 into the adapter's own template, and valued with the inflation
// rates of the Fiscal Data answer saved the same day. Every expected figure is
// Treasury's published redemption value (or the regulation's proration of it)
// named in the case's `source`, never the engine's output.

interface SavingsCase {
  id: string;
  description: string;
  source: string;
  seriesCode: string;
  lot: { purchaseDate: string; quantity: number };
  asOf: string;
  expect: Record<string, unknown>;
  announcedRates?: Record<string, string>;
}

const fixture = (...path: string[]) =>
  readFileSync(join(__dirname, ...path), "utf8");

const pages = fakeFetch({
  [ratePageUrl({ program: "I" })]: fixture(
    "savings",
    "fixtures",
    "i-bonds-interest-rates.html",
  ),
  [ratePageUrl({ program: "EE" })]: fixture(
    "savings",
    "fixtures",
    "ee-bonds-may-2005-and-later.html",
  ),
});

function inflation(): BenchmarkData {
  const { observations, coveredThrough } = parseIBondInflation(
    fixture("benchmark-fixtures", "fiscaldata-i-bonds-1998-09.json"),
    "2026-12-07",
  );
  return {
    kind: "STEP",
    publisher: "Treasury",
    changes: observations.map((o) => ({
      effectiveFrom: o.observationDate,
      value: o.value,
    })),
    coveredThrough,
  };
}

async function termsOf(seriesCode: string): Promise<BondTerms> {
  return parseBondTerms((await fetchSeries(seriesCode, pages)).entry.terms);
}

const cases = (savingsCases as { cases: SavingsCase[] }).cases;

describe("US savings bond goldens (Treasury's published values)", () => {
  it("covers the numbered examples S4 to S14", () => {
    expect(cases.map((c) => c.id)).toEqual([
      "S4",
      "S5",
      "S5b",
      "S6",
      "S7",
      "S8",
      "S8b",
      "S9",
      "S11",
      "S12",
      "S12b",
      "S13",
      "S13b",
      "S14",
      "S14b",
    ]);
    for (const c of cases) expect(c.source).not.toBe("");
  });

  it.each(cases.map((c) => [c.id, c] as const))("%s", async (_id, c) => {
    const valuation = valueBondLot({
      terms: await termsOf(c.seriesCode),
      termsVersion: 1,
      announcedRates: new Map(
        Object.entries(c.announcedRates ?? {}).map(([period, rate]) => [
          Number(period),
          rate,
        ]),
      ),
      benchmarks: new Map([[US_I_BOND_INFLATION, inflation()]]),
      calendars,
      lot: c.lot,
      asOf: c.asOf,
    });
    expect(valuation).toMatchObject(c.expect);
  });

  it("reads the fixed rates the examples name from the saved pages", async () => {
    const rates = await Promise.all(
      ["I202411", "I202111", "I202511", "I201411"].map(async (code) => {
        const { rateRule } = await termsOf(code);
        return rateRule.type === "FIXED_PLUS_INFLATION_COMPOSITE"
          ? rateRule.fixedRate
          : null;
      }),
    );
    expect(rates).toEqual(["0.012", "0", "0.009", "0"]);
    const ee = await Promise.all(
      ["EE202411", "EE200705", "EE200605", "EE202111"].map(async (code) => {
        const { rateRule } = await termsOf(code);
        return rateRule.type === "FIXED" ? rateRule.annualRate : null;
      }),
    );
    expect(ee).toEqual(["0.026", "0.034", "0.037", "0.001"]);
  });
});
