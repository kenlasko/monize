import { SeriesFetchError } from "../../../bond-adapter";
import { UNITED_STATES_BOND_ADAPTER } from "..";
import {
  isSavingsProgram,
  parseSavingsCode,
  readSavingsCode,
  savingsSeriesCodeFor,
  windowEnd,
} from "./savings-code";

describe("the savings series code", () => {
  it("names a program and a six-month window from 1 May or 1 November", () => {
    expect(readSavingsCode("I202611")).toEqual({
      code: "I202611",
      program: "I",
      windowFrom: "2026-11-01",
      windowTo: "2027-04-30",
    });
    expect(readSavingsCode(" ee202605 ")).toEqual({
      code: "EE202605",
      program: "EE",
      windowFrom: "2026-05-01",
      windowTo: "2026-10-31",
    });
  });

  it.each([
    "I202612",
    "I202601",
    "EE2026",
    "E202611",
    "IE202611",
    "I20261",
    "912797WM5",
    "EDO1036",
    "",
    "I202611X",
  ])("is not %p", (raw) => {
    expect(readSavingsCode(raw)).toBeNull();
  });

  it("refuses a code outside the grammar, echoing only letters and digits", () => {
    expect(() => parseSavingsCode("I2026<b>")).toThrow(SeriesFetchError);
    try {
      parseSavingsCode("I2026<b>");
    } catch (error) {
      expect((error as SeriesFetchError).code).toBe("SERIES_CODE_INVALID");
      expect((error as SeriesFetchError).params).toEqual({ seriesCode: "" });
    }
    expect(readSavingsCode(42)).toBeNull();
    expect(readSavingsCode("I".repeat(17))).toBeNull();
  });

  it("ends a window on the day before the next one starts", () => {
    expect(windowEnd("2027-11-01")).toBe("2028-04-30");
    expect(windowEnd("2028-05-01")).toBe("2028-10-31");
  });

  it.each([
    ["2026-11-20", "I202611"],
    ["2027-04-30", "I202611"],
    ["2027-05-01", "I202705"],
    ["2026-10-31", "I202605"],
    ["2026-01-15", "I202511"],
  ])("a bond bought on %s is series %s", (date, code) => {
    expect(savingsSeriesCodeFor("I", date)).toBe(code);
    expect(savingsSeriesCodeFor("EE", date)).toBe(code.replace("I", "EE"));
  });

  it("knows the two programs", () => {
    expect(isSavingsProgram("I")).toBe(true);
    expect(isSavingsProgram("EE")).toBe(true);
    expect(isSavingsProgram("NOTE")).toBe(false);
  });
});

describe("the adapter's savings programs", () => {
  const adapter = UNITED_STATES_BOND_ADAPTER;

  it("reads the program of a savings code and keeps the bill's", () => {
    expect(adapter.programOf?.("I202611")).toBe("I");
    expect(adapter.programOf?.("ee202605")).toBe("EE");
    expect(adapter.programOf?.("912797WM5261001")).toBe("BILL");
    expect(adapter.programOf?.("I202612")).toBeNull();
  });

  it("names the series of a sale date for a savings program only", () => {
    expect(adapter.seriesCodeFor?.("I", "2026-12-07")).toBe("I202611");
    expect(adapter.seriesCodeFor?.("EE", "2026-06-30")).toBe("EE202605");
    expect(adapter.seriesCodeFor?.("NOTE", "2026-12-07")).toBeNull();
    expect(adapter.seriesCodeFor?.("I", "2026-02-30")).toBeNull();
  });

  it("declares I and EE as retail programs sold in windows, of one cent of face", () => {
    const savings = adapter.programs.filter((p) => p.soldInWindows === true);
    expect(savings).toEqual([
      {
        issuerCountryCode: "US",
        issuerCode: "US_TREASURY",
        programCode: "I",
        currency: "USD",
        faceValue: "0.01",
        cashPriced: false,
        indexedPrincipal: false,
        soldInWindows: true,
        infoUrl: "https://www.treasurydirect.gov/savings-bonds/i-bonds/",
      },
      {
        issuerCountryCode: "US",
        issuerCode: "US_TREASURY",
        programCode: "EE",
        currency: "USD",
        faceValue: "0.01",
        cashPriced: false,
        indexedPrincipal: false,
        soldInWindows: true,
        infoUrl: "https://www.treasurydirect.gov/savings-bonds/ee-bonds/",
      },
    ]);
  });
});
