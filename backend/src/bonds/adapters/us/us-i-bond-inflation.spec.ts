import { readFileSync } from "fs";
import { join } from "path";
import { BenchmarkFetchError } from "../../bond-adapter";
import { ExactDecimal } from "../../domain/exact-decimal";
import { UNITED_STATES_BOND_ADAPTER } from ".";
import {
  compositeRate,
  fetchIBondInflation,
  iBondInflationUrl,
  issueMonthsRead,
  parseIBondInflation,
} from "./us-i-bond-inflation";

type Row = Record<string, unknown>;
type Answer = { data: Row[]; meta: Row };

const TODAY = "2026-12-07";
/** Saved verbatim from api.fiscaldata.treasury.gov on 2026-12-07. */
const recorded = (): Answer =>
  JSON.parse(
    readFileSync(
      join(__dirname, "benchmark-fixtures", "fiscaldata-i-bonds-1998-09.json"),
      "utf8",
    ),
  );

const withRow = (index: number, change: Row): Answer => {
  const answer = recorded();
  answer.data[index] = { ...answer.data[index], ...change };
  return answer;
};

const parse = (answer: unknown, today = TODAY) =>
  parseIBondInflation(JSON.stringify(answer), today);

const bytes = (value: unknown) =>
  new TextEncoder().encode(JSON.stringify(value));

describe("the Series I inflation rate (US_I_BOND_INFLATION)", () => {
  it("reads one observation per earning period, dated its first day", () => {
    const { observations, coveredThrough } = parse(recorded());
    expect(observations).toHaveLength(58);
    expect(observations[0]).toEqual({
      observationDate: "1998-09-01",
      value: "0.0062",
      publishedOn: null,
    });
    expect(observations.slice(-3)).toEqual([
      { observationDate: "2025-11-01", value: "0.0156", publishedOn: null },
      { observationDate: "2026-05-01", value: "0.0167", publishedOn: null },
      { observationDate: "2026-11-01", value: "0.0204", publishedOn: null },
    ]);
    expect(coveredThrough).toBe("2027-04-30");
  });

  it("keeps a negative rate, never floored or dropped", () => {
    const { observations } = parse(recorded());
    const byDate = new Map(
      observations.map((o) => [o.observationDate, o.value]),
    );
    expect(byDate.get("2009-05-01")).toBe("-0.0278");
    expect(byDate.get("2015-05-01")).toBe("-0.008");
  });

  it("is the composite of 31 CFR 359.14, floored at zero", () => {
    const d = (text: string) => ExactDecimal.parse(text);
    expect(compositeRate(d("0.014"), d("0.0204")).toFixed(4)).toBe("0.0551");
    expect(compositeRate(d("0.02"), d("0.0028")).toFixed(4)).toBe("0.0257");
    expect(compositeRate(d("0"), d("-0.008")).toFixed(4)).toBe("0.0000");
  });

  it.each([
    [
      "a combined rate that is not the composite",
      () => withRow(57, { combined_rate: "7.56" }),
      "not the composite",
    ],
    [
      "a rate that is not a percent",
      () => withRow(3, { semi_annual_inflation_rate: "1.7" }),
      "not a percent",
    ],
    [
      "a row of another issue month",
      () => withRow(3, { issue_year_month: "2026-11" }),
      "another issue month",
    ],
    [
      "a period that does not start on the first",
      () => withRow(3, { earning_period_start: "1999-11-02" }),
      "malformed earning period",
    ],
    [
      "a date that is not a date",
      () => withRow(3, { earning_period_end: "2000-02-30" }),
      "not a date",
    ],
    [
      "a missing period",
      () => {
        const answer = recorded();
        answer.data.splice(20, 1);
        answer.meta["total-count"] = answer.data.length;
        return answer;
      },
      "does not follow",
    ],
    [
      "a repeated period",
      () => {
        const answer = recorded();
        answer.data.splice(20, 0, answer.data[20]);
        answer.meta["total-count"] = answer.data.length;
        return answer;
      },
      "does not follow",
    ],
    [
      "unordered periods",
      () => {
        const answer = recorded();
        answer.data.reverse();
        return answer;
      },
      "does not follow",
    ],
    [
      "a truncated answer",
      () => {
        const answer = recorded();
        answer.meta["total-count"] = 59;
        return answer;
      },
      "every row",
    ],
    ["no rows", () => ({ data: [], meta: { "total-count": 0 } }), "no rows"],
    [
      "a value that is a number",
      () => withRow(3, { semi_annual_inflation_rate: 1.76 }),
      "not a string",
    ],
  ])("refuses %s", (_name, answer, message) => {
    expect(() => parse(answer())).toThrow(message);
  });

  it("refuses a period that starts after today, and an answer that is not JSON", () => {
    expect(() => parse(recorded(), "2026-10-31")).toThrow("is after");
    expect(() => parseIBondInflation("<html>", TODAY)).toThrow("not JSON");
    expect(() => parse([1])).toThrow("not an object");
    expect(() => parse({ meta: {} })).toThrow("no data array");
  });

  it("fetches the one URL and refuses a status, a host and a size", async () => {
    const calls: string[] = [];
    const result = await fetchIBondInflation(async (url) => {
      calls.push(url);
      return { status: 200, body: bytes(recorded()), url };
    }, TODAY);
    const url =
      "https://api.fiscaldata.treasury.gov/services/api/fiscal_service/v1/accounting/od/i_bonds_interest_rates" +
      "?filter=issue_year_month:in:(1998-09)&sort=issue_year_month,earning_period_start&page%5Bsize%5D=1000";
    expect(calls).toEqual([url]);
    expect(iBondInflationUrl(TODAY)).toBe(url);
    expect(result.coveredThrough).toBe("2027-04-30");
    expect(result.sourceUrl).toBe(url);

    await expect(
      fetchIBondInflation(
        async () => ({ status: 503, body: new Uint8Array() }),
        TODAY,
      ),
    ).rejects.toThrow(BenchmarkFetchError);
    await expect(
      fetchIBondInflation(
        async () => ({
          status: 200,
          body: bytes(recorded()),
          url: "https://example.com/",
        }),
        TODAY,
      ),
    ).rejects.toThrow("another host");
    await expect(
      fetchIBondInflation(
        async () => ({ status: 200, body: new Uint8Array(1024 * 1024 + 1) }),
        TODAY,
      ),
    ).rejects.toThrow("too large");
  });

  it("is fetched through the adapter by its code", async () => {
    const result = await UNITED_STATES_BOND_ADAPTER.fetchBenchmark(
      "US_I_BOND_INFLATION",
      async (url) => ({ status: 200, body: bytes(recorded()), url }),
    );
    expect(result.observations.length).toBeGreaterThan(50);
  });
});

describe("the Series I inflation rate after the first bonds mature (September 2028)", () => {
  // Constructed: the recorded 1998-09 rows, continued to their maturity, and
  // the rows of the second link of the chain, 2027-09, as Fiscal Data writes
  // an issue month (its first period runs to the next rate change).
  const AFTER = "2028-12-15";
  const row = (
    issueMonth: string,
    fixed: string,
    start: string,
    end: string,
    inflation: string,
  ): Row => ({
    earning_period: start.slice(0, 7),
    earning_period_start: start,
    earning_period_end: end,
    issue_year_month: issueMonth,
    fixed_rate: fixed,
    semi_annual_inflation_rate: inflation,
    combined_rate: compositeRate(
      ExactDecimal.parse(fixed).div(ExactDecimal.fromInt(100)),
      ExactDecimal.parse(inflation).div(ExactDecimal.fromInt(100)),
    )
      .mul(ExactDecimal.fromInt(100))
      .toFixed(2),
  });
  const first = (): Row[] => [
    ...recorded().data,
    row("1998-09", "3.40", "2027-05-01", "2027-10-31", "1.50"),
    row("1998-09", "3.40", "2027-11-01", "2028-04-30", "1.20"),
    // The last period ends at maturity, before the next rate change.
    row("1998-09", "3.40", "2028-05-01", "2028-08-31", "1.10"),
  ];
  const second = (overrides: Record<string, string> = {}): Row[] => [
    row("2027-09", "1.00", "2027-09-01", "2027-10-31", "1.50"),
    row(
      "2027-09",
      "1.00",
      "2027-11-01",
      "2028-04-30",
      overrides["2027-11-01"] ?? "1.20",
    ),
    row("2027-09", "1.00", "2028-05-01", "2028-10-31", "1.10"),
    row("2027-09", "1.00", "2028-11-01", "2029-04-30", "0.90"),
  ];
  const answer = (data: Row[]): Answer => ({
    data,
    meta: { "total-count": data.length },
  });

  it("reads one issue month every 29 years from 1998-09", () => {
    expect(issueMonthsRead("2027-08-31")).toEqual(["1998-09"]);
    expect(issueMonthsRead("2027-09-01")).toEqual(["1998-09", "2027-09"]);
    expect(issueMonthsRead("2056-09-01")).toEqual([
      "1998-09",
      "2027-09",
      "2056-09",
    ]);
    expect(iBondInflationUrl(AFTER)).toContain(
      "filter=issue_year_month:in:(1998-09,2027-09)",
    );
  });

  it("continues the rates with the next issue month, each period once", () => {
    const { observations, coveredThrough } = parse(
      answer([...first(), ...second()]),
      AFTER,
    );
    expect(coveredThrough).toBe("2029-04-30");
    expect(observations.slice(-4)).toEqual([
      { observationDate: "2027-05-01", value: "0.015", publishedOn: null },
      { observationDate: "2027-11-01", value: "0.012", publishedOn: null },
      { observationDate: "2028-05-01", value: "0.011", publishedOn: null },
      { observationDate: "2028-11-01", value: "0.009", publishedOn: null },
    ]);
    const dates = observations.map((o) => o.observationDate);
    expect(new Set(dates).size).toBe(dates.length);
  });

  it("without the next issue month's rows yet, the coverage ends where the first bonds stop", () => {
    expect(parse(answer(first()), AFTER).coveredThrough).toBe("2028-08-31");
  });

  it("refuses two issue months that state different rates for one period", () => {
    expect(() =>
      parse(answer([...first(), ...second({ "2027-11-01": "1.30" })]), AFTER),
    ).toThrow("states another rate for 2027-11-01");
  });

  it("refuses a next issue month that leaves a gap", () => {
    expect(() =>
      parse(answer([...first(), ...second().slice(3)]), AFTER),
    ).toThrow("begins after 2028-08-31");
  });
});
