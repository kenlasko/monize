import { BadRequestException } from "@nestjs/common";
import {
  NO_OPTION_TERMS,
  OptionTerms,
  assertExercisedTermsUnchanged,
  assertExerciseStockCurrencyUnchanged,
  assertNotAnUnderlying,
  assertRetypeKeepsExpirations,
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

  describe("the strike's range", () => {
    it.each([0, -5, 1e15, Number.NaN])(
      "refuses a strike of %s, whatever path states it",
      (strikePrice) => {
        expect(() => resolveOptionTerms("OPTION", { strikePrice })).toThrow(
          /strike price must be above 0/,
        );
      },
    );

    it("accepts the largest strike, and a stored out-of-range strike resent unchanged", () => {
      expect(
        resolveOptionTerms("OPTION", { strikePrice: 999_999_999_999 }).terms
          .strikePrice,
      ).toBe(999_999_999_999);
      expect(() =>
        resolveOptionTerms(
          "OPTION",
          { strikePrice: 1e15 },
          { ...NO_OPTION_TERMS, strikePrice: 1e15 },
          "OPTION",
        ),
      ).not.toThrow();
    });
  });

  describe("assertExercisedTermsUnchanged", () => {
    const call = {
      securityType: "OPTION",
      currencyCode: "USD",
      underlyingSecurityId: "11111111-1111-4111-8111-111111111111",
      optionRight: "CALL" as const,
      strikePrice: 60,
      optionTaxKind: null,
    };
    const manager = (rows: unknown[]) => ({
      query: jest.fn().mockResolvedValue(rows),
    });

    it.each([
      ["optionRight", { optionRight: "PUT" as const }],
      ["securityType", { securityType: "STOCK", optionRight: null }],
      ["currencyCode", { currencyCode: "CAD" }],
      ["strikePrice", { strikePrice: 65 }],
      [
        "underlyingSecurityId",
        { underlyingSecurityId: "22222222-2222-4222-8222-222222222222" },
      ],
    ])(
      "refuses a change to %s once the option has an exercise",
      async (field, change) => {
        const m = manager([{ n: 1 }]);
        await expect(
          assertExercisedTermsUnchanged(m as never, "u1", "opt-1", call, {
            ...call,
            ...change,
          }),
        ).rejects.toThrow(field);
        expect(m.query).toHaveBeenCalledWith(
          expect.stringContaining("'EXERCISE', 'ASSIGNMENT'"),
          ["opt-1", "u1"],
        );
      },
    );

    it("refuses a new tax kind on an employee grant with an exercise group, and only checks groups with legs", async () => {
      const grant = {
        ...call,
        securityType: "EMPLOYEE_OPTION",
        optionRight: null,
        optionTaxKind: "NSO" as const,
      };
      const m = manager([{ n: 1 }]);
      await expect(
        assertExercisedTermsUnchanged(m as never, "u1", "eso-1", grant, {
          ...grant,
          optionTaxKind: "ISO",
        }),
      ).rejects.toThrow("optionTaxKind");
      expect(m.query).toHaveBeenCalledWith(
        expect.stringContaining("leg.linked_transaction_id = ex.id"),
        ["eso-1", "u1"],
      );
    });

    it("lets a traded option's tax kind and a grant's right pass unchecked", async () => {
      const m = manager([{ n: 1 }]);
      await assertExercisedTermsUnchanged(m as never, "u1", "opt-1", call, {
        ...call,
        optionTaxKind: "ISO",
      });
      expect(m.query).not.toHaveBeenCalled();
    });

    it("allows the change while the option has no exercise or assignment", async () => {
      await expect(
        assertExercisedTermsUnchanged(
          manager([]) as never,
          "u1",
          "opt-1",
          call,
          {
            ...call,
            optionRight: "PUT",
          },
        ),
      ).resolves.toBeUndefined();
    });

    it("does not query when no fixed term changed, or the security is no option", async () => {
      const m = manager([{ n: 1 }]);
      await assertExercisedTermsUnchanged(m as never, "u1", "opt-1", call, {
        ...call,
      });
      await assertExercisedTermsUnchanged(
        m as never,
        "u1",
        "s-1",
        { ...call, securityType: "STOCK", optionRight: null },
        { ...call, securityType: "OPTION" },
      );
      expect(m.query).not.toHaveBeenCalled();
    });
  });

  describe("assertExerciseStockCurrencyUnchanged (SO-6)", () => {
    const manager = (rows: unknown[]) => ({
      query: jest.fn().mockResolvedValue(rows),
    });

    it("refuses a currency change on a stock holding an exercise's stock leg", async () => {
      const m = manager([{ n: 1 }]);
      await expect(
        assertExerciseStockCurrencyUnchanged(
          m as never,
          "u1",
          "stock-1",
          "USD",
          "CAD",
        ),
      ).rejects.toThrow(
        "The currency of this security cannot change while it holds the stock trade of an option exercise or assignment",
      );
      const [sql, params] = m.query.mock.calls[0];
      expect(sql).toContain("leg.action IN ('BUY', 'SELL')");
      expect(sql).toContain("ex.action IN ('EXERCISE', 'ASSIGNMENT')");
      expect(params).toEqual(["stock-1", "u1"]);
    });

    it("allows the change with no stock leg, and asks nothing when the currency stays", async () => {
      await expect(
        assertExerciseStockCurrencyUnchanged(
          manager([]) as never,
          "u1",
          "stock-1",
          "USD",
          "CAD",
        ),
      ).resolves.toBeUndefined();
      const m = manager([{ n: 1 }]);
      await assertExerciseStockCurrencyUnchanged(
        m as never,
        "u1",
        "stock-1",
        "USD",
        "USD",
      );
      expect(m.query).not.toHaveBeenCalled();
    });
  });

  describe("assertRetypeKeepsExpirations (spec 6.2, 7.1)", () => {
    const manager = (rows: unknown[]) => ({
      query: jest.fn().mockResolvedValue(rows),
    });
    const option = { id: "opt-1", symbol: "AAPL260116C00200000" };

    it.each([["STOCK"], [null], ["EMPLOYEE_OPTION"]])(
      "refuses retyping an option with an expiry to %s",
      async (toType) => {
        const m = manager([{ n: 1 }]);
        await expect(
          assertRetypeKeepsExpirations(
            m as never,
            "u1",
            option,
            "OPTION",
            toType,
          ),
        ).rejects.toThrow(
          "AAPL260116C00200000 has an expiry recorded, and only an option expires. Delete the expiry before changing the security's type.",
        );
        expect(m.query).toHaveBeenCalledWith(
          expect.stringContaining("action = 'EXPIRATION'"),
          ["opt-1", "u1"],
        );
      },
    );

    it("allows the retype with no expiry, and asks nothing unless an option stops being one", async () => {
      await expect(
        assertRetypeKeepsExpirations(
          manager([]) as never,
          "u1",
          option,
          "OPTION",
          "STOCK",
        ),
      ).resolves.toBeUndefined();
      const m = manager([{ n: 1 }]);
      await assertRetypeKeepsExpirations(
        m as never,
        "u1",
        option,
        "OPTION",
        "OPTION",
      );
      await assertRetypeKeepsExpirations(
        m as never,
        "u1",
        option,
        "STOCK",
        "BOND",
      );
      expect(m.query).not.toHaveBeenCalled();
    });
  });
});
