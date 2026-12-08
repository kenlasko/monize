import { readFileSync } from "fs";
import { join } from "path";
import { SeriesFetchError } from "../../../bond-adapter";
import { parseBondTerms } from "../../../domain/bond-terms";
import { fetchSeries } from "../series/fetch-series";
import { Answer, fakeFetch } from "../series/fixture-helpers";
import { MAX_RATE_PAGE_BYTES, ratePageUrl } from "./fetch-savings";
import { parseLongDate, parseRatePage } from "./rate-page";

const NOW = () => new Date("2026-12-07T12:00:00.000Z");
const I_URL = ratePageUrl({ program: "I" });
const EE_URL = ratePageUrl({ program: "EE" });

/** The rate pages saved verbatim from www.treasurydirect.gov on 2026-12-07. */
const page = (name: string) =>
  readFileSync(join(__dirname, "fixtures", name), "utf8");
const iPage = () => page("i-bonds-interest-rates.html");
const eePage = () => page("ee-bonds-may-2005-and-later.html");

function fetchOf(answers: Readonly<Record<string, Answer>> = {}) {
  return fakeFetch({ [I_URL]: iPage(), [EE_URL]: eePage(), ...answers });
}

async function refusal(promise: Promise<unknown>): Promise<SeriesFetchError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(SeriesFetchError);
    return error as SeriesFetchError;
  }
  throw new Error("expected a SeriesFetchError");
}

/** The I page with `from` replaced by `to` once, in the fixed-rate table or the current block. */
const iPageWith = (from: string, to: string) => {
  const html = iPage();
  expect(html.includes(from)).toBe(true);
  return html.replace(from, to);
};

describe("fetching a savings bond series", () => {
  it("reads a Series I window's fixed rate into the composite rule", async () => {
    const get = fetchOf();
    const fetched = await fetchSeries("i202611", get, NOW);
    expect(get.calls).toEqual([I_URL]);
    expect(fetched.sources).toEqual([
      {
        provider: "treasurydirect",
        url: I_URL,
        retrievedAt: "2026-12-07T12:00:00.000Z",
      },
    ]);
    expect(fetched.entry.termsVersion).toBe(1);
    expect(fetched.entry.publishedAt).toBe("2026-11-01");
    const terms = parseBondTerms(fetched.entry.terms);
    expect(terms.instrument).toMatchObject({
      seriesCode: "I202611",
      programCode: "I",
      faceValue: "0.01",
      marketability: "RETAIL_REDEEMABLE",
    });
    expect(terms.saleWindow).toEqual({ from: "2026-11-01", to: "2027-04-30" });
    expect(terms.rateRule).toEqual({
      type: "FIXED_PLUS_INFLATION_COMPOSITE",
      fixedRate: "0.014",
      benchmarkId: "US_I_BOND_INFLATION",
      rateDecimals: 4,
    });
    expect(terms.source).toEqual({
      provider: "treasurydirect",
      url: I_URL,
      document: "fixed rate 2026-11-01",
    });
  });

  it.each([
    ["I202605", "0.009"],
    ["I200305", "0.011"],
    ["I202011", "0"],
  ])("reads %s at %s", async (code, rate) => {
    const terms = parseBondTerms(
      (await fetchSeries(code, fetchOf(), NOW)).entry.terms,
    );
    expect(terms.rateRule).toMatchObject({ fixedRate: rate });
  });

  it("reads a Series EE window's rate as a fixed rate for 40 periods with the floor", async () => {
    const get = fetchOf();
    const terms = parseBondTerms(
      (await fetchSeries("EE202611", get, NOW)).entry.terms,
    );
    expect(get.calls).toEqual([EE_URL]);
    expect(terms.rateRule).toEqual({
      type: "FIXED",
      annualRate: "0.029",
      validPeriods: 40,
    });
    expect(terms.valueFloor).toEqual({
      type: "GUARANTEED_MULTIPLE_AT_MONTHS",
      months: 240,
      multiple: "2",
    });
    expect(terms.rounding).toMatchObject({
      basis: "REFERENCE_AMOUNT",
      referenceAmount: "12.5",
    });
    const first = parseBondTerms(
      (await fetchSeries("EE200505", fetchOf(), NOW)).entry.terms,
    );
    expect(first.rateRule).toMatchObject({ annualRate: "0.035" });
  });

  it.each([
    ["I200211", "the window before May 2003"],
    ["EE200411", "the window before May 2005"],
  ])("refuses %s (%s) before any request", async (code) => {
    const get = fetchOf();
    const error = await refusal(fetchSeries(code, get, NOW));
    expect(error.code).toBe("TEMPLATE_NOT_VALIDATED");
    expect(get.calls).toEqual([]);
  });

  it("refuses a window the table does not list yet", async () => {
    const error = await refusal(fetchSeries("I202705", fetchOf(), NOW));
    expect(error.code).toBe("SERIES_NOT_PUBLISHED");
  });

  it("refuses a page that is missing and an answer from another host", async () => {
    expect(
      (await refusal(fetchSeries("I202611", fakeFetch({}), NOW))).code,
    ).toBe("SOURCE_DOCUMENT_MISSING");
    const moved = fetchOf({
      [I_URL]: { status: 200, body: iPage(), url: "https://example.com/" },
    });
    expect((await refusal(fetchSeries("I202611", moved, NOW))).code).toBe(
      "SOURCE_UNAVAILABLE",
    );
    const huge = fetchOf({
      [I_URL]: new Uint8Array(MAX_RATE_PAGE_BYTES + 1),
    });
    expect((await refusal(fetchSeries("I202611", huge, NOW))).params).toEqual({
      field: "size",
    });
  });
});

describe("parseRatePage refuses a page it cannot read (INV-BOND-006)", () => {
  const read = (html: string) =>
    parseRatePage(new TextEncoder().encode(html), "I", "2003-05");
  const refused = (html: string): SeriesFetchError => {
    try {
      read(html);
    } catch (error) {
      expect(error).toBeInstanceOf(SeriesFetchError);
      return error as SeriesFetchError;
    }
    throw new Error("expected a refusal");
  };

  it("reads the recorded page, skipping the September 1998 row", () => {
    const parsed = read(iPage());
    expect(parsed.current).toEqual({
      windowFrom: "2026-11-01",
      fixedRate: "0.014",
    });
    expect(parsed.fixedRates.get("2003-05-01")).toBe("0.011");
    expect(parsed.fixedRates.has("1998-09-01")).toBe(false);
    expect([...parsed.fixedRates.keys()].every((d) => d >= "2003-05-01")).toBe(
      true,
    );
  });

  it.each([
    [
      "no table",
      () => iPageWith("Date the fixed rate was set", "Fixed rates"),
      "SOURCE_FORMAT_CHANGED",
      { field: "rateTable" },
    ],
    [
      "a second table",
      () =>
        iPageWith(
          "<h3>Inflation rates</h3>",
          "<h3>Date the fixed rate was set</h3>",
        ),
      "SOURCE_FORMAT_CHANGED",
      { field: "rateTable" },
    ],
    [
      "a date that is not 1 May or 1 November",
      () => iPageWith("May 1, 2026</th>", "June 1, 2026</th>"),
      "SOURCE_FORMAT_CHANGED",
      { field: "rateDate", value: "2026-06-01" },
    ],
    [
      "a row that is not a date",
      () => iPageWith("May 1, 2026</th>", "Spring 2026</th>"),
      "SOURCE_FORMAT_CHANGED",
      { field: "rateDate", value: "?" },
    ],
    [
      "a repeated date",
      () => iPageWith("May 1, 2026</th>", "November 1, 2026</th>"),
      "SOURCE_FORMAT_CHANGED",
      { field: "rateDate", value: "2026-11-01" },
    ],
    [
      "a rate that is not a percent",
      () => iPageWith("<td>0.90%</td>", "<td>0.9 percent</td>"),
      "SOURCE_FORMAT_CHANGED",
      { field: "fixedRate", value: "?" },
    ],
    [
      "a rate above 20 percent",
      () => iPageWith("<td>0.90%</td>", "<td>20.01%</td>"),
      "SOURCE_INCONSISTENT",
      { field: "fixedRate", value: "20.01%" },
    ],
    [
      "a current fixed rate that disagrees with the table",
      () => iPageWith("fixed rate of 1.40%", "fixed rate of 1.50%"),
      "SOURCE_INCONSISTENT",
      { field: "currentRate", value: "0.015", expected: "0.014" },
    ],
    [
      "no current block",
      () => iPageWith("Current Interest Rate", "Rates"),
      "SOURCE_FORMAT_CHANGED",
      { field: "currentRate" },
    ],
    [
      "a current block with no window",
      () => iPageWith("For I bonds issued November 1, 2026", "For I bonds"),
      "SOURCE_FORMAT_CHANGED",
      { field: "currentWindow" },
    ],
  ])("refuses %s", (_name, html, code, params) => {
    const error = refused(html());
    expect(error.code).toBe(code);
    expect(error.params).toEqual(params);
  });

  it("refuses a current window the table does not list", () => {
    const html = iPageWith(
      "For I bonds issued November 1, 2026",
      "For I bonds issued May 1, 2027",
    );
    expect(refused(html).params).toEqual({
      field: "currentRate",
      value: "0.014",
      expected: "?",
    });
  });

  it("reads a megabyte of rows in linear time", () => {
    const row = "<tr><th>May 1, 2026</th><td>0.90%</td></tr>";
    const html =
      "<table><thead><tr><th>Date the fixed rate was set</th></tr></thead><tbody>" +
      "<tr".repeat(250_000) +
      row;
    const started = Date.now();
    expect(() => read(html)).toThrow(SeriesFetchError);
    expect(Date.now() - started).toBeLessThan(500);
  });
});

describe("parseLongDate", () => {
  it("reads the page's dates and nothing else", () => {
    expect(parseLongDate("November 1, 2026")).toBe("2026-11-01");
    expect(parseLongDate("September 1, 1998")).toBe("1998-09-01");
    expect(parseLongDate("Smarch 1, 2026")).toBeNull();
    expect(parseLongDate("February 30, 2026")).toBeNull();
    expect(parseLongDate("2026-11-01")).toBeNull();
  });
});
