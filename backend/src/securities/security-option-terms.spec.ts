import { BadRequestException } from "@nestjs/common";
import {
  NO_OPTION_TERMS,
  OptionTerms,
  assertNotAnUnderlying,
  assertUnderlyingSecurity,
  isOptionSecurityType,
  optionTermsOf,
  resolveOptionTerms,
  statedOptionTerms,
} from "./security-option-terms";

// docs/specs/stock-options.md section 6.1.
describe("security option terms", () => {
  const UNDERLYING = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const storedCall: OptionTerms = {
    underlyingSecurityId: UNDERLYING,
    optionRight: "CALL",
    strikePrice: 200,
    expirationDate: "2027-01-15",
    contractSize: 100,
    grantDate: null,
    optionTaxKind: null,
  };

  it("knows the two option types", () => {
    expect(isOptionSecurityType("OPTION")).toBe(true);
    expect(isOptionSecurityType("EMPLOYEE_OPTION")).toBe(true);
    expect(isOptionSecurityType("STOCK")).toBe(false);
    expect(isOptionSecurityType(null)).toBe(false);
  });

  describe("resolveOptionTerms on a create", () => {
    it("holds no terms on a security that is not an option", () => {
      expect(resolveOptionTerms("STOCK", {})).toEqual({
        terms: NO_OPTION_TERMS,
        newUnderlyingId: null,
      });
      expect(resolveOptionTerms(null, {}).terms).toEqual(NO_OPTION_TERMS);
    });

    it("defaults a traded option to 100 units a contract and lower-cases its underlying", () => {
      const { terms, newUnderlyingId } = resolveOptionTerms("OPTION", {
        underlyingSecurityId: UNDERLYING.toUpperCase(),
        optionRight: "PUT",
      });
      expect(terms).toMatchObject({
        underlyingSecurityId: UNDERLYING,
        optionRight: "PUT",
        contractSize: 100,
        optionTaxKind: null,
      });
      expect(newUnderlyingId).toBe(UNDERLYING);
    });

    it("defaults an employee option to one unit an option and NSO, keeping a stated ISO", () => {
      expect(resolveOptionTerms("EMPLOYEE_OPTION", {}).terms).toMatchObject({
        contractSize: 1,
        optionTaxKind: "NSO",
      });
      expect(
        resolveOptionTerms("EMPLOYEE_OPTION", {
          optionTaxKind: "ISO",
          contractSize: 1,
        }).terms,
      ).toMatchObject({ optionTaxKind: "ISO", contractSize: 1 });
    });

    it("reads an empty string as no value", () => {
      expect(
        resolveOptionTerms("STOCK", { strikePrice: "", grantDate: "" }).terms,
      ).toEqual(NO_OPTION_TERMS);
    });

    it.each([
      ["strikePrice", 10, /can only be set on an option/],
      ["underlyingSecurityId", UNDERLYING, /can only be set on an option/],
      ["grantDate", "2026-01-01", /employee stock option/],
    ] as const)("refuses %s on a stock", (key, value, message) => {
      expect(() => resolveOptionTerms("STOCK", { [key]: value })).toThrow(
        message,
      );
    });

    it.each([
      ["grantDate", "2026-01-01"],
      ["optionTaxKind", "ISO"],
    ] as const)("refuses %s on a traded option", (key, value) => {
      expect(() => resolveOptionTerms("OPTION", { [key]: value })).toThrow(
        BadRequestException,
      );
    });
  });

  describe("resolveOptionTerms on an update", () => {
    it("keeps the stored terms a request leaves out, and asks no underlying check", () => {
      const { terms, newUnderlyingId } = resolveOptionTerms(
        "OPTION",
        { strikePrice: 210 },
        storedCall,
        "OPTION",
      );
      expect(terms).toEqual({ ...storedCall, strikePrice: 210 });
      expect(newUnderlyingId).toBeNull();
    });

    it("compares numbers by value, so a resent '200.0000' is no change", () => {
      expect(
        resolveOptionTerms(
          "STOCK",
          { strikePrice: 200, contractSize: 100 },
          storedCall,
          "OPTION",
        ).terms,
      ).toEqual(NO_OPTION_TERMS);
    });

    it("refuses a changed term on a type change away from an option", () => {
      expect(() =>
        resolveOptionTerms("STOCK", { strikePrice: 210 }, storedCall, "OPTION"),
      ).toThrow(BadRequestException);
    });

    it("lets a request clear a term with null", () => {
      expect(
        resolveOptionTerms(
          "OPTION",
          { expirationDate: null },
          storedCall,
          "OPTION",
        ).terms.expirationDate,
      ).toBeNull();
    });

    it("leaves a stored null contract size alone while the type is unchanged", () => {
      expect(
        resolveOptionTerms(
          "OPTION",
          {},
          { ...storedCall, contractSize: null },
          "OPTION",
        ).terms.contractSize,
      ).toBeNull();
    });

    it("drops the grant terms when an employee option becomes a traded one", () => {
      const grant: OptionTerms = {
        ...storedCall,
        contractSize: 1,
        grantDate: "2026-03-01",
        optionTaxKind: "ISO",
      };
      expect(
        resolveOptionTerms("OPTION", {}, grant, "EMPLOYEE_OPTION").terms,
      ).toMatchObject({
        grantDate: null,
        optionTaxKind: null,
        contractSize: 1,
      });
    });

    it("asks the check for an underlying that changed", () => {
      const other = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
      expect(
        resolveOptionTerms(
          "OPTION",
          { underlyingSecurityId: other },
          storedCall,
          "OPTION",
        ).newUnderlyingId,
      ).toBe(other);
    });
  });

  it("reads a raw row's NUMERIC strings and absent columns", () => {
    expect(
      optionTermsOf({ strikePrice: "200.0000", contractSize: "100" }),
    ).toEqual({
      ...NO_OPTION_TERMS,
      strikePrice: 200,
      contractSize: 100,
    });
  });

  it("lists only the terms a tool row states", () => {
    expect(statedOptionTerms({})).toBeUndefined();
    expect(statedOptionTerms({ underlying: "AAPL" })).toEqual({});
    expect(statedOptionTerms({ strikePrice: 5, optionRight: null })).toEqual({
      strikePrice: 5,
      optionRight: null,
    });
  });

  describe("assertUnderlyingSecurity", () => {
    const manager = (rows: unknown[]) =>
      ({ query: jest.fn().mockResolvedValue(rows) }) as never;

    it("refuses the option itself without reading", async () => {
      const m = manager([]);
      await expect(
        assertUnderlyingSecurity(
          m,
          "user-1",
          UNDERLYING.toUpperCase(),
          UNDERLYING,
        ),
      ).rejects.toThrow(/its own underlying/);
    });

    it("reads the underlying for the caller only, and refuses one not found", async () => {
      const m = manager([]);
      await expect(
        assertUnderlyingSecurity(m, "user-1", null, UNDERLYING),
      ).rejects.toThrow(/not found/);
      expect((m as { query: jest.Mock }).query).toHaveBeenCalledWith(
        expect.stringContaining("user_id = $2"),
        [UNDERLYING, "user-1"],
      );
    });

    it("refuses an option as the underlying and accepts a stock", async () => {
      await expect(
        assertUnderlyingSecurity(
          manager([{ security_type: "EMPLOYEE_OPTION", symbol: "GRANT" }]),
          "user-1",
          null,
          UNDERLYING,
        ),
      ).rejects.toThrow(/GRANT is an option itself/);
      await expect(
        assertUnderlyingSecurity(
          manager([{ security_type: "STOCK", symbol: "AAPL" }]),
          "user-1",
          null,
          UNDERLYING,
        ),
      ).resolves.toBeUndefined();
    });
  });

  describe("assertNotAnUnderlying", () => {
    it("refuses while an option names the security, and passes otherwise", async () => {
      await expect(
        assertNotAnUnderlying(
          {
            query: jest.fn().mockResolvedValue([{ symbol: "AAPL C200" }]),
          } as never,
          "user-1",
          UNDERLYING,
        ),
      ).rejects.toThrow(/underlying of the option AAPL C200/);
      await expect(
        assertNotAnUnderlying(
          { query: jest.fn().mockResolvedValue([]) } as never,
          "user-1",
          UNDERLYING,
        ),
      ).resolves.toBeUndefined();
    });
  });
});
