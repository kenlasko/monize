import {
  isMinorUnitCurrency,
  minorUnitMajorCurrency,
  majorQuoteCurrency,
  convertMinorUnitToMajor,
} from "./minor-unit-currency.util";

describe("minor-unit-currency.util", () => {
  describe("isMinorUnitCurrency", () => {
    it("returns true for Yahoo Finance pence notation 'GBp'", () => {
      expect(isMinorUnitCurrency("GBp")).toBe(true);
    });

    it("returns true for 'GBX' (uppercase)", () => {
      expect(isMinorUnitCurrency("GBX")).toBe(true);
    });

    it("returns true for 'gbx' (lowercase)", () => {
      expect(isMinorUnitCurrency("gbx")).toBe(true);
    });

    it("returns true for 'GBx' (mixed case)", () => {
      expect(isMinorUnitCurrency("GBx")).toBe(true);
    });

    it("returns false for 'GBP' (pounds sterling)", () => {
      expect(isMinorUnitCurrency("GBP")).toBe(false);
    });

    it("returns false for 'USD'", () => {
      expect(isMinorUnitCurrency("USD")).toBe(false);
    });

    it("returns false for null", () => {
      expect(isMinorUnitCurrency(null)).toBe(false);
    });

    it("returns false for undefined", () => {
      expect(isMinorUnitCurrency(undefined)).toBe(false);
    });

    it("returns false for empty string", () => {
      expect(isMinorUnitCurrency("")).toBe(false);
    });

    it("returns true for South African cents and Israeli agorot", () => {
      expect(isMinorUnitCurrency("ZAc")).toBe(true);
      expect(isMinorUnitCurrency("ZAC")).toBe(true);
      expect(isMinorUnitCurrency("ILA")).toBe(true);
    });

    it("returns false for the rand and the shekel themselves", () => {
      expect(isMinorUnitCurrency("ZAR")).toBe(false);
      expect(isMinorUnitCurrency("ILS")).toBe(false);
    });

    it("handles leading/trailing whitespace", () => {
      expect(isMinorUnitCurrency("  GBp  ")).toBe(true);
      expect(isMinorUnitCurrency(" GBX ")).toBe(true);
    });
  });

  describe("minorUnitMajorCurrency", () => {
    it("maps pence sterling to GBP in both spellings", () => {
      expect(minorUnitMajorCurrency("GBp")).toBe("GBP");
      expect(minorUnitMajorCurrency("GBX")).toBe("GBP");
    });

    it("maps Yahoo's JSE cents 'ZAc' to ZAR, whatever the case", () => {
      expect(minorUnitMajorCurrency("ZAc")).toBe("ZAR");
      expect(minorUnitMajorCurrency("ZAC")).toBe("ZAR");
      expect(minorUnitMajorCurrency(" zac ")).toBe("ZAR");
    });

    it("maps Tel Aviv agorot 'ILA' to ILS", () => {
      expect(minorUnitMajorCurrency("ILA")).toBe("ILS");
    });

    it("returns null for a major currency, including the ones above", () => {
      expect(minorUnitMajorCurrency("GBP")).toBeNull();
      expect(minorUnitMajorCurrency("ZAR")).toBeNull();
      expect(minorUnitMajorCurrency("ILS")).toBeNull();
      expect(minorUnitMajorCurrency("USD")).toBeNull();
    });

    it("returns null for no code", () => {
      expect(minorUnitMajorCurrency(null)).toBeNull();
      expect(minorUnitMajorCurrency(undefined)).toBeNull();
      expect(minorUnitMajorCurrency("")).toBeNull();
    });
  });

  describe("majorQuoteCurrency", () => {
    it("names the major currency for a minor unit", () => {
      expect(majorQuoteCurrency("GBp")).toBe("GBP");
      expect(majorQuoteCurrency("ZAc")).toBe("ZAR");
    });

    it("passes any other code through as reported", () => {
      expect(majorQuoteCurrency("USD")).toBe("USD");
      expect(majorQuoteCurrency("ZAR")).toBe("ZAR");
    });
  });

  describe("convertMinorUnitToMajor", () => {
    it("converts JSE cents to rand (26600 ZAc = 266 ZAR)", () => {
      expect(convertMinorUnitToMajor(26600)).toBe(266);
    });

    it("converts 100 pence to 1 pound", () => {
      expect(convertMinorUnitToMajor(100)).toBe(1);
    });

    it("converts 520 pence to 5.20 pounds", () => {
      expect(convertMinorUnitToMajor(520)).toBe(5.2);
    });

    it("converts 1190 pence to 11.90 pounds", () => {
      expect(convertMinorUnitToMajor(1190)).toBe(11.9);
    });

    it("converts 105 pence to 1.05 pounds", () => {
      expect(convertMinorUnitToMajor(105)).toBe(1.05);
    });

    it("converts 0 pence to 0 pounds", () => {
      expect(convertMinorUnitToMajor(0)).toBe(0);
    });

    it("converts fractional pence (0.5p = 0.005 GBP)", () => {
      expect(convertMinorUnitToMajor(0.5)).toBe(0.005);
    });

    it("rounds to 6 decimal places", () => {
      // 33.333333 pence / 100 = 0.33333333 GBP, rounded to 6 places
      expect(convertMinorUnitToMajor(33.333333)).toBe(0.333333);
    });

    it("preserves sub-penny prices that 4-decimal rounding would zero out", () => {
      // 0.0318 GBX = 0.000318 GBP. At 4 decimals this rounded to 0.0003,
      // collapsing adjacent days to the same value and zeroing daily change.
      expect(convertMinorUnitToMajor(0.0318)).toBe(0.000318);
      // A prior day ~11.4% lower must round to a distinct value, not the same.
      expect(convertMinorUnitToMajor(0.02854)).toBe(0.000285);
      expect(convertMinorUnitToMajor(0.0318)).not.toBe(
        convertMinorUnitToMajor(0.02854),
      );
    });

    it("handles large values", () => {
      // 100000 pence = 1000 GBP
      expect(convertMinorUnitToMajor(100000)).toBe(1000);
    });

    it("handles negative values (for sell transactions)", () => {
      expect(convertMinorUnitToMajor(-520)).toBe(-5.2);
    });
  });
});
