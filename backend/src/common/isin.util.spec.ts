import { readFileSync } from "fs";
import { join } from "path";
import {
  isIsinShaped,
  isValidIsin,
  normalizeIsin,
  providerIsin,
} from "./isin.util";

/** The table `frontend/src/lib/isin.contract.test.ts` asserts too. */
const cases: { valid: string[]; invalid: string[] } = JSON.parse(
  readFileSync(join(__dirname, "isin-cases.json"), "utf8"),
);

describe("isin.util", () => {
  it.each(cases.valid)("accepts %s", (isin) => {
    expect(isValidIsin(isin)).toBe(true);
  });

  it.each(cases.invalid)("rejects %s", (isin) => {
    expect(isValidIsin(isin)).toBe(false);
  });

  it("tells the shape from the check digit", () => {
    expect(isIsinShaped("US0378331006")).toBe(true);
    expect(isValidIsin("US0378331006")).toBe(false);
  });

  it("stores one spelling: upper case, no spaces", () => {
    expect(normalizeIsin(" ie00 b6r5 2259 ")).toBe("IE00B6R52259");
  });

  it.each([[""], ["   "], [null], [undefined]])(
    "reads a blank (%p) as no ISIN",
    (value) => {
      expect(normalizeIsin(value)).toBeNull();
    },
  );

  it("takes a provider's ISIN only when it is one", () => {
    expect(providerIsin("ie00bz043r46")).toBe("IE00BZ043R46");
    expect(providerIsin("IE00BZ043R47")).toBeNull();
    expect(providerIsin("-")).toBeNull();
    expect(providerIsin(undefined)).toBeNull();
  });
});
