import { FxAggregate, unroundedFigure } from "./fx-aggregate";
import { FxConversion, decimalOf } from "./fx-conversion";

describe("FxConversion (INV-REPORT-005)", () => {
  it("reads a double as the decimal it prints", () => {
    expect(decimalOf(1915209.2725)).toEqual({
      digits: 19152092725n,
      scale: 4,
    });
    expect(decimalOf(-0.0007)).toEqual({ digits: -7n, scale: 4 });
    expect(decimalOf(1e21)).toEqual({ digits: 10n ** 21n, scale: 0 });
    expect(decimalOf(0)).toEqual({ digits: 0n, scale: 0 });
  });

  it("multiplies the two decimals exactly", () => {
    // 18 significant digits: more than a double holds.
    expect(FxConversion.multiply(1915209.2725, 1.8886341581).unitsAt(14)).toBe(
      361712965195335098225n,
    );
  });

  it("divides once, rounding half away from zero at the scale", () => {
    expect(FxConversion.divide(1, 3).unitsAt(4)).toBe(3333n);
    expect(FxConversion.divide(2, 3).unitsAt(4)).toBe(6667n);
    expect(FxConversion.divide(-2, 3).unitsAt(4)).toBe(-6667n);
    expect(FxConversion.divide(896085.1577, 0.1024).unitsAt(8)).toBe(
      875083161816406n,
    );
  });

  it("negates the amount and keeps the rate", () => {
    const c = FxConversion.multiply(2.5, 1.2).negated();
    expect(c.value).toBe(-3);
    expect(c.unitsAt(2)).toBe(-300n);
  });

  it("reads its double value as before", () => {
    expect(FxConversion.multiply(100.01, 1.2474).value).toBe(100.01 * 1.2474);
    expect(FxConversion.divide(10, 4).value).toBe(2.5);
    expect(FxConversion.identity(7).value).toBe(7);
  });

  describe("in FxAggregate", () => {
    it("reads an eight-place midpoint at the same scale as the client", () => {
      const total = FxAggregate.of(FxConversion.divide(0.01, 2000000.00000001));
      expect(total.knownSubtotalAt(8)).toBe(0.00000001);
    });

    // 1,915,209.2725 at 1.8886341581 and at 0.1113658419 is exactly
    // 3,830,418.545. Each product has eighteen significant digits; the exact
    // sum sits on the midpoint and reads up in integers.
    it("reads a sum of products on a midpoint as its exact value", () => {
      const exact = new FxAggregate();
      exact.add(
        FxConversion.multiply(1915209.2725, 1.8886341581),
        "EUR",
        "USD",
      );
      exact.add(
        FxConversion.multiply(1915209.2725, 0.1113658419),
        "EUR",
        "USD",
      );

      expect(exact.knownSubtotalAt(2)).toBe(3830418.55);
      expect(exact.unitsAt(2)).toBe(383041855n);
    });

    // 22,349,822.5976 over a row's own rate of 2.9432616628 is exactly
    // 7,593,556.11499999727..., under the midpoint. Its double, and the nudge
    // that reads a double's artefact up, said .12.
    it("reads a quotient just under a midpoint down", () => {
      const exact = new FxAggregate();
      exact.add(FxConversion.divide(22349822.5976, 2.9432616628), "EUR", "USD");
      const doubles = new FxAggregate();
      doubles.add(22349822.5976 / 2.9432616628, "EUR", "USD");

      expect(exact.knownSubtotalAt(2)).toBe(7593556.11);
      expect(doubles.knownSubtotalAt(2)).toBe(7593556.12);
    });

    // 896,085.1577 and 0.0007 over 0.1024 come to exactly 8,750,831.625.
    it("reads a sum of quotients on a midpoint up", () => {
      const exact = new FxAggregate();
      exact.add(FxConversion.divide(896085.1577, 0.1024), "EUR", "USD");
      exact.add(FxConversion.divide(0.0007, 0.1024), "EUR", "USD");
      expect(exact.knownSubtotalAt(2)).toBe(8750831.63);
    });

    it("reads a conversion of a computed double with the nudge too", () => {
      // A same-currency holding's quantity x price, wrapped as a conversion.
      const agg = new FxAggregate();
      agg.add(FxConversion.identity(41919.852249999996), "USD", "USD");
      expect(agg.knownSubtotalAt(4)).toBe(41919.8523);
      expect(FxConversion.identity(41919.852249999996).hasComputedParts).toBe(
        true,
      );
      expect(
        FxConversion.divide(22349822.5976, 2.9432616628).hasComputedParts,
      ).toBe(false);
    });

    it("keeps reading a computed double with the nudge", () => {
      // 41919.852249999996 is the float artefact of 41919.85225.
      const agg = new FxAggregate();
      agg.add(41919.852249999996, "EUR", "USD");
      expect(agg.knownSubtotalAt(4)).toBe(41919.8523);
      const merged = new FxAggregate();
      merged.add(FxConversion.multiply(1, 1), "EUR", "USD");
      merged.merge(agg);
      expect(merged.knownSubtotalAt(4)).toBe(41920.8523);
    });

    it("holds a non-terminating quotient to twenty places", () => {
      const agg = new FxAggregate();
      agg.add(FxConversion.divide(0.01, 3), "EUR", "USD");
      agg.add(FxConversion.divide(0.01, 6), "EUR", "USD");
      expect(agg.knownSubtotalAt(2)).toBe(0.01);
      expect(agg.sign).toBe(1);
    });

    it("keeps a missing rate missing and a non-finite one non-finite", () => {
      const agg = new FxAggregate();
      agg.add(null, "EUR", "USD");
      agg.add(FxConversion.divide(1, 0), "EUR", "USD");
      expect(agg.missingPairs).toEqual(["EUR->USD"]);
      expect(agg.knownSubtotal).toBe(Infinity);
    });
  });

  // INV-REPORT-005: a figure a page sums leaves the server unrounded, at its
  // fifteen significant digits: the replay's noise goes, its digits stay.
  describe("unroundedFigure", () => {
    it("drops a double's noise and keeps a figure's own digits", () => {
      expect(unroundedFigure(1500 * 1.35)).toBe(2025);
      expect(unroundedFigure(9.5824999999996)).toBe(9.5824999999996);
      expect(unroundedFigure(1.00004)).toBe(1.00004);
    });

    it("lets two sales of 1.00004 total 2.0001 where their readings say 2.0000", () => {
      const sum = new FxAggregate();
      sum.addConverted(unroundedFigure(1.00004));
      sum.addConverted(unroundedFigure(1.00004));
      expect(sum.knownSubtotalAt(4)).toBe(2.0001);
    });
  });
});
