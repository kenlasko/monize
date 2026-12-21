import { MappedSecurities } from "../model/mny-import-model";
import {
  mnyInvestmentDetail,
  mnySecurity,
  mnyTransaction,
} from "../__fixtures__/mny-row-builders";
import {
  MAX_SECURITY_SYMBOL_LENGTH,
  MapSecuritiesInput,
  employeeOptionFacts,
  mapSecurities,
  placeholderSymbol,
  shareMovingSecurityHandles,
  stripMarketPrefix,
} from "./map-securities";

/**
 * Every security the case hands in counts as held, so a test about symbols or
 * currencies is not also a test about the activity filter. The cases that care
 * about that filter call `mapSecurities` directly.
 */
function mapHeld(
  input: Omit<MapSecuritiesInput, "activeHandles">,
): MappedSecurities {
  return mapSecurities({
    ...input,
    activeHandles: new Set(
      input.securities
        .map((security) => security.handle)
        .filter((handle): handle is number => handle !== null),
    ),
  });
}

describe("mapSecurities", () => {
  const base = {
    currencyByHandle: new Map<number, string>([
      [1, "USD"],
      [2, "GBP"],
    ]),
    baseCurrency: "USD",
  };

  it("maps a plain security", () => {
    const result = mapHeld({
      ...base,
      securities: [
        mnySecurity({
          handle: 7,
          symbol: "VOO",
          name: "Vanguard S&P 500",
          currency: 2,
        }),
      ],
    });

    expect(result.securities).toEqual([
      {
        handle: 7,
        symbol: "VOO",
        moneySymbol: "VOO",
        name: "Vanguard S&P 500",
        currencyCode: "GBP",
        securityType: null,
        skipPriceUpdates: false,
      },
    ]);
    expect(result.byHandle.get(7)?.symbol).toBe("VOO");
    expect(result.warnings).toHaveLength(0);
  });

  it("types a security through the version's own sct table, and only there", () => {
    const result = mapHeld({
      ...base,
      securityTypes: new Map([[0, "MUTUAL_FUND"]]),
      securities: [
        mnySecurity({ handle: 1, symbol: "FUND", securityType: 0 }),
        mnySecurity({ handle: 2, symbol: "IDX", securityType: 6 }),
      ],
    });

    expect(
      result.securities.map((security) => [
        security.symbol,
        security.securityType,
      ]),
    ).toEqual([
      ["FUND", "MUTUAL_FUND"],
      ["IDX", null],
    ]);
  });

  it("falls back to the base currency when the security names none", () => {
    const result = mapHeld({
      ...base,
      securities: [mnySecurity({ handle: 1, currency: null })],
    });

    expect(result.securities[0].currencyCode).toBe("USD");
    expect(result.warnings).toHaveLength(0);
  });

  it("warns and falls back when the currency handle is not in the file", () => {
    const result = mapHeld({
      ...base,
      securities: [mnySecurity({ handle: 1, currency: 99 })],
    });

    expect(result.securities[0].currencyCode).toBe("USD");
    expect(result.warnings).toEqual([
      {
        code: "unknownCurrency",
        subject: "Vanguard S&P 500",
        detail: "hcrnc=99",
      },
    ]);
  });

  describe("the activity filter", () => {
    // Money's SEC doubles as its watch list and its index-quote store. In the
    // maintainer's file 31 of 98 securities appear in no TRN row and no LOT,
    // and they carry 17,025 of the 69,076 prices -- the Dow, the NASDAQ, the
    // DAX, the FTSE, the Nikkei and the TSX among them, under the same `sct`
    // as two ETFs actually owned. Only activity separates the two.
    it("keeps a security the user transacted in", () => {
      const result = mapSecurities({
        ...base,
        securities: [mnySecurity({ handle: 7, symbol: "VOO" })],
        activeHandles: new Set([7]),
      });

      expect(result.securities.map((s) => s.handle)).toEqual([7]);
      expect(result.skipped).toBe(0);
    });

    it("drops a security with no transaction and no lot", () => {
      const result = mapSecurities({
        ...base,
        securities: [
          mnySecurity({ handle: 7, symbol: "VOO" }),
          mnySecurity({ handle: 8, symbol: "$INDU", name: "Dow Jones" }),
        ],
        activeHandles: new Set([7]),
      });

      expect(result.securities.map((s) => s.handle)).toEqual([7]);
      expect(result.skipped).toBe(1);
      // Nothing to warn about: the user never held it.
      expect(result.warnings).toEqual([]);
    });

    it("does not spend a symbol on a security it drops", () => {
      // The dropped row must not push the held one onto `VOO-2`, which would
      // leave the user's real holding under a symbol no quote provider knows.
      const result = mapSecurities({
        ...base,
        securities: [
          mnySecurity({ handle: 8, symbol: "VOO", name: "Watched" }),
          mnySecurity({ handle: 7, symbol: "VOO", name: "Held" }),
        ],
        activeHandles: new Set([7]),
      });

      expect(result.securities.map((s) => s.symbol)).toEqual(["VOO"]);
      expect(result.warnings).toEqual([]);
    });
  });

  describe("currency pseudo-securities", () => {
    it("excludes rows whose symbol has Money's currency-quote shape", () => {
      const result = mapHeld({
        ...base,
        securities: [
          mnySecurity({ handle: 1, symbol: "/GBPUS", name: "British pound" }),
          mnySecurity({ handle: 2, symbol: "VOO" }),
        ],
      });

      expect(result.securities.map((s) => s.handle)).toEqual([2]);
      expect(result.skipped).toBe(1);
    });

    // `sct` 4 was read as "currency" and is Money's money-market fund. It
    // skipped the security, and with it every transaction pointing at it: 829
    // in the maintainer's file, reported as missingInvestmentDetail.
    it("imports a money-market fund, which is what the sct 4 code means", () => {
      const result = mapHeld({
        ...base,
        securities: [
          mnySecurity({
            handle: 1,
            symbol: "TDB164",
            name: "TD Canadian Money Market",
            securityType: 4,
          }),
        ],
      });

      expect(result.securities.map((s) => s.symbol)).toEqual(["TDB164"]);
      expect(result.skipped).toBe(0);
    });

    it("excludes a currency by symbol shape whatever its security type", () => {
      const result = mapHeld({
        ...base,
        securities: [
          mnySecurity({ handle: 1, symbol: "/EURUS", securityType: 6 }),
        ],
      });

      expect(result.securities).toHaveLength(0);
      expect(result.skipped).toBe(1);
    });
  });

  describe("symbol collisions", () => {
    // PR #192 upserted on (user_id, symbol), so two funds sharing a ticker
    // became one security with one price history.
    it("suffixes the second security instead of collapsing the two", () => {
      const result = mapHeld({
        ...base,
        securities: [
          mnySecurity({ handle: 1, symbol: "VOO", name: "Vanguard S&P 500" }),
          mnySecurity({ handle: 2, symbol: "VOO", name: "Other VOO fund" }),
        ],
      });

      expect(result.securities.map((s) => s.symbol)).toEqual(["VOO", "VOO-2"]);
      expect(result.securities).toHaveLength(2);
      expect(result.warnings).toEqual([
        { code: "duplicateSecuritySymbol", subject: "VOO", detail: "VOO-2" },
      ]);
    });

    it("keeps suffixing past the second collision", () => {
      const result = mapHeld({
        ...base,
        securities: [1, 2, 3, 4].map((handle) =>
          mnySecurity({ handle, symbol: "VOO", name: `Fund ${handle}` }),
        ),
      });

      expect(result.securities.map((s) => s.symbol)).toEqual([
        "VOO",
        "VOO-2",
        "VOO-3",
        "VOO-4",
      ]);
    });

    it("compares case-insensitively, as the app's own uniqueness does", () => {
      const result = mapHeld({
        ...base,
        securities: [
          mnySecurity({ handle: 1, symbol: "voo" }),
          mnySecurity({ handle: 2, symbol: "VOO" }),
        ],
      });

      expect(result.securities.map((s) => s.symbol)).toEqual(["voo", "VOO-2"]);
    });

    it("trims the stem so a suffixed symbol still fits the column", () => {
      const long = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
      const result = mapHeld({
        ...base,
        securities: [
          mnySecurity({ handle: 1, symbol: long }),
          mnySecurity({ handle: 2, symbol: long }),
        ],
      });

      for (const security of result.securities) {
        expect(security.symbol.length).toBeLessThanOrEqual(
          MAX_SECURITY_SYMBOL_LENGTH,
        );
      }
      expect(result.securities[0].symbol).not.toBe(result.securities[1].symbol);
    });
  });

  describe("empty symbols", () => {
    it("generates a placeholder and disables price updates", () => {
      const result = mapHeld({
        ...base,
        securities: [
          mnySecurity({ handle: 1, symbol: "  ", name: "Acme Growth Fund" }),
        ],
      });

      expect(result.securities[0]).toMatchObject({
        symbol: "AGF*",
        moneySymbol: "",
        name: "Acme Growth Fund",
        skipPriceUpdates: true,
      });
      expect(result.warnings).toEqual([
        {
          code: "generatedSecuritySymbol",
          subject: "Acme Growth Fund",
          detail: "AGF*",
        },
      ]);
    });

    it("keeps two similarly-named funds apart", () => {
      const result = mapHeld({
        ...base,
        securities: [
          mnySecurity({ handle: 1, symbol: "", name: "Acme Growth Fund" }),
          mnySecurity({ handle: 2, symbol: "", name: "Acme Growth Fund II" }),
          mnySecurity({ handle: 3, symbol: "", name: "Acme Growth Fund" }),
        ],
      });

      const symbols = result.securities.map((s) => s.symbol);
      expect(new Set(symbols).size).toBe(3);
      expect(symbols[0]).toBe("AGF*");
      expect(symbols[2]).toBe("AGF*-2");
    });

    it("skips a row with neither symbol nor name", () => {
      const result = mapHeld({
        ...base,
        securities: [mnySecurity({ handle: 1, symbol: "", name: "  " })],
      });

      expect(result.securities).toHaveLength(0);
      expect(result.skipped).toBe(1);
    });
  });

  it("skips a row with no handle: nothing can reference it", () => {
    const result = mapHeld({
      ...base,
      securities: [mnySecurity({ handle: null })],
    });

    expect(result.securities).toHaveLength(0);
    expect(result.skipped).toBe(1);
  });
});

describe("placeholderSymbol", () => {
  it("uses the initials of a multi-word name", () => {
    expect(placeholderSymbol("Vanguard Total Stock Market")).toBe("VTSM*");
  });

  it("falls back to the first letters of a one-word name", () => {
    expect(placeholderSymbol("Berkshire")).toBe("BERK*");
  });

  it("survives a name with no usable letters", () => {
    expect(placeholderSymbol("--- ---")).toBe("SEC*");
  });

  it("stays inside the column width", () => {
    const symbol = placeholderSymbol("A B C D E F G H I J K L M N O P Q R S T");
    expect(symbol.length).toBeLessThanOrEqual(MAX_SECURITY_SYMBOL_LENGTH);
  });
});

describe("stripMarketPrefix", () => {
  // Money qualifies a symbol with the market it trades on. Real Money Plus
  // files hold both shapes side by side: `US:VTI` for a holding and
  // `$US:INDU`, `$DE:DAX` for an index, where `$` is Money's index marker.
  it("removes the market a holding trades on", () => {
    expect(stripMarketPrefix("US:VTI")).toBe("VTI");
    expect(stripMarketPrefix("US:GLDM")).toBe("GLDM");
  });

  it("keeps an index an index, dropping only the market", () => {
    expect(stripMarketPrefix("$US:INDU")).toBe("$INDU");
    expect(stripMarketPrefix("$DE:DAX")).toBe("$DAX");
    expect(stripMarketPrefix("$JP:NI225")).toBe("$NI225");
  });

  it("leaves a symbol Money never qualified alone", () => {
    expect(stripMarketPrefix("XIU")).toBe("XIU");
    expect(stripMarketPrefix("$OSPTX")).toBe("$OSPTX");
    expect(stripMarketPrefix("BMO146")).toBe("BMO146");
    // A currency pseudo-security, which must survive to be recognised as one.
    expect(stripMarketPrefix("/GBPUS")).toBe("/GBPUS");
  });

  it("does not treat a longer prefix as a market", () => {
    expect(stripMarketPrefix("NYSE:VTI")).toBe("NYSE:VTI");
  });

  it("keeps what Money stored when stripping would leave nothing", () => {
    expect(stripMarketPrefix("US:")).toBe("US:");
    expect(stripMarketPrefix("$US:")).toBe("$US:");
  });
});

describe("mapSecurities market prefixes", () => {
  const base = {
    currencyByHandle: new Map<number, string>([[1, "USD"]]),
    baseCurrency: "USD",
  };

  it("imports a qualified symbol under its bare ticker", () => {
    // The defect this guards: `writeSecurities` matches existing holdings by
    // symbol, so an imported `US:VTI` sat beside the user's own `VTI` as a
    // second security and asked the quote providers for a symbol that does
    // not exist.
    const result = mapHeld({
      ...base,
      securities: [
        mnySecurity({ handle: 1, symbol: "US:VTI", name: "Vanguard" }),
      ],
    });

    expect(result.securities[0].symbol).toBe("VTI");
    // The file's own spelling is still recorded.
    expect(result.securities[0].moneySymbol).toBe("US:VTI");
  });

  it("suffixes rather than merges when stripping collides", () => {
    const result = mapHeld({
      ...base,
      securities: [
        mnySecurity({ handle: 1, symbol: "VTI", name: "Held directly" }),
        mnySecurity({ handle: 2, symbol: "US:VTI", name: "Held in the US" }),
      ],
    });

    expect(result.securities.map((s) => s.symbol)).toEqual(["VTI", "VTI-2"]);
    expect(result.warnings).toContainEqual(
      expect.objectContaining({ code: "duplicateSecuritySymbol" }),
    );
  });
});

describe("employee stock options (issue #3166)", () => {
  // The maintainer's Money Plus file: a grant security (sct 8) linked to a
  // company stock that was never traded, with grant, vest and expiry rows.
  const stock = mnySecurity({
    handle: 138,
    symbol: "",
    name: "Nectar Corporation",
    securityType: 1,
  });
  const grant = mnySecurity({
    handle: 139,
    symbol: "",
    name: "Nectar Corporation 2019 Grant",
    securityType: 8,
    link: 138,
  });
  const events = [
    mnyTransaction({
      handle: 1,
      security: 139,
      action: 17,
      date: "2019-04-16",
    }),
    mnyTransaction({
      handle: 2,
      security: 139,
      action: 18,
      date: "2020-04-16",
    }),
    mnyTransaction({
      handle: 3,
      security: 139,
      action: 20,
      date: "2029-04-16",
    }),
  ];
  const details = [
    mnyInvestmentDetail({ transaction: 1, price: 350, quantity: 50 }),
    mnyInvestmentDetail({ transaction: 2, price: Number.NaN, quantity: 16 }),
    mnyInvestmentDetail({ transaction: 3, price: Number.NaN, quantity: 48 }),
  ];
  const base = {
    currencyByHandle: new Map<number, string>(),
    baseCurrency: "USD",
  };

  it("reads the grant date, strike and expiry off the events", () => {
    const facts = employeeOptionFacts(events, details, "moneyPlus");

    expect([...facts]).toEqual([
      [
        139,
        {
          grantDate: "2019-04-16",
          strike: 350,
          expirationDate: "2029-04-16",
        },
      ],
    ]);
  });

  it("takes the earliest grant and the latest expiry, and ignores other actions", () => {
    const facts = employeeOptionFacts(
      [
        mnyTransaction({
          handle: 4,
          security: 139,
          action: 17,
          date: "2020-01-01",
        }),
        ...events,
        mnyTransaction({
          handle: 5,
          security: 139,
          action: 20,
          date: "2030-01-01",
        }),
        mnyTransaction({
          handle: 6,
          security: 7,
          action: 1,
          date: "2020-01-01",
        }),
      ],
      [...details, mnyInvestmentDetail({ transaction: 4, price: 999 })],
      "moneyPlus",
    );

    expect(facts.get(139)).toEqual({
      grantDate: "2019-04-16",
      strike: 350,
      expirationDate: "2030-01-01",
    });
    expect(facts.has(7)).toBe(false);
  });

  it("leaves the strike unknown when the grant row carries no price", () => {
    const facts = employeeOptionFacts(
      [events[0]],
      [mnyInvestmentDetail({ transaction: 1, price: 0 })],
      "moneyPlus",
    );

    expect(facts.get(139)?.strike).toBeNull();
  });

  it("imports the grant as an employee option and its never-traded stock as the underlying", () => {
    const result = mapSecurities({
      ...base,
      securities: [grant, stock],
      activeHandles: new Set([139]),
      employeeOptions: employeeOptionFacts(events, details, "moneyPlus"),
    });

    expect(result.byHandle.get(138)?.securityType).toBeNull();
    expect(result.byHandle.get(139)).toMatchObject({
      securityType: "EMPLOYEE_OPTION",
      optionTerms: {
        underlyingHandle: 138,
        optionRight: "CALL",
        strikePrice: 350,
        expirationDate: "2029-04-16",
        contractSize: 1,
        grantDate: "2019-04-16",
        optionTaxKind: "NSO",
      },
    });
  });

  it.each([
    ["an sct with no measured type", undefined],
    ["a measured option", "OPTION"],
    ["a measured employee option", "EMPLOYEE_OPTION"],
  ] as const)("types it from the events over %s", (_label, measured) => {
    const result = mapSecurities({
      ...base,
      securities: [{ ...grant, securityType: 3 }, stock],
      activeHandles: new Set([139]),
      ...(measured ? { securityTypes: new Map([[3, measured]]) } : {}),
      employeeOptions: employeeOptionFacts(events, details, "moneyPlus"),
    });

    expect(result.byHandle.get(139)?.securityType).toBe("EMPLOYEE_OPTION");
  });

  // An EMPLOYEE_OPTION holds no position and is never valued, so a security
  // Money measured as a stock keeps that type and its events are skipped.
  it("keeps a measured stock's type, terms and underlying unread", () => {
    const result = mapSecurities({
      ...base,
      securities: [{ ...grant, securityType: 3 }, stock],
      activeHandles: new Set([139]),
      securityTypes: new Map([[3, "STOCK"]]),
      employeeOptions: employeeOptionFacts(events, details, "moneyPlus"),
    });

    expect(result.byHandle.get(139)?.securityType).toBe("STOCK");
    expect(result.byHandle.get(139)?.optionTerms).toBeUndefined();
    // Its company stock is no longer pulled in as an underlying.
    expect(result.byHandle.has(138)).toBe(false);
  });

  it("leaves a security some row moves shares of untyped, its events or not", () => {
    const moved = [
      ...events,
      mnyTransaction({
        handle: 7,
        security: 139,
        action: 1,
        date: "2020-01-01",
      }),
    ];
    const result = mapSecurities({
      ...base,
      securities: [{ ...grant, securityType: 7 }],
      activeHandles: new Set([139]),
      // Money 2000's measured employee option code.
      securityTypes: new Map([[7, "EMPLOYEE_OPTION"]]),
      employeeOptions: employeeOptionFacts(moved, details, "moneyPlus"),
      shareMovingHandles: shareMovingSecurityHandles(moved, "moneyPlus"),
    });

    expect(result.byHandle.get(139)?.securityType).toBeNull();
    expect(result.byHandle.get(139)?.optionTerms).toBeUndefined();
  });

  // The app's grant writes an employee option with no price updates of its
  // own (spec 8); a symbol Money gave the grant is not a ticker to quote.
  it.each([
    ["typed from its events", undefined],
    ["Money 2000's measured code", "EMPLOYEE_OPTION"],
  ] as const)(
    "turns price updates off for an employee option with a Money symbol, %s",
    (_label, measured) => {
      const result = mapSecurities({
        ...base,
        securities: [
          { ...grant, symbol: "NCTR-G19", securityType: 7 },
          { ...stock, symbol: "NCTR" },
        ],
        activeHandles: new Set([139, 138]),
        ...(measured
          ? {
              securityTypes: new Map([[7, measured]]),
              shareMovingHandles: new Set<number>(),
            }
          : {
              employeeOptions: employeeOptionFacts(
                events,
                details,
                "moneyPlus",
              ),
            }),
      });

      expect(result.byHandle.get(139)).toMatchObject({
        symbol: "NCTR-G19",
        securityType: "EMPLOYEE_OPTION",
        skipPriceUpdates: true,
      });
      // Its company stock keeps its quotes.
      expect(result.byHandle.get(138)?.skipPriceUpdates).toBe(false);
    },
  );

  it("keeps Money 2000's measured employee option with no share movement", () => {
    const result = mapSecurities({
      ...base,
      securities: [{ ...grant, securityType: 7 }],
      activeHandles: new Set([139]),
      securityTypes: new Map([[7, "EMPLOYEE_OPTION"]]),
      shareMovingHandles: new Set(),
    });

    expect(result.byHandle.get(139)?.securityType).toBe("EMPLOYEE_OPTION");
  });

  it("reads the securities a row moves shares of through the file's codes", () => {
    const rows = [
      mnyTransaction({ handle: 1, security: 10, action: 1 }),
      mnyTransaction({ handle: 2, security: 11, action: 17 }),
      mnyTransaction({ handle: 3, security: 12, action: 3 }),
      mnyTransaction({ handle: 4, security: null, action: 1 }),
    ];

    // Money Plus: 1 is a purchase, 17 a grant, 3 a dividend.
    expect([...shareMovingSecurityHandles(rows, "moneyPlus")]).toEqual([10]);
  });

  it("drops a link to a security the import does not write", () => {
    const result = mapSecurities({
      ...base,
      securities: [{ ...grant, link: 404 }],
      activeHandles: new Set([139]),
      employeeOptions: employeeOptionFacts(events, details, "moneyPlus"),
    });

    expect(result.byHandle.get(139)?.optionTerms?.underlyingHandle).toBeNull();
    expect(
      result.securities.find((s) => s.handle === 139)?.optionTerms
        ?.underlyingHandle,
    ).toBeNull();
  });

  it("drops a link to another option", () => {
    const other = mnySecurity({
      handle: 140,
      name: "Nectar Corp 2020 Grant",
      symbol: "",
      link: 138,
    });
    const result = mapSecurities({
      ...base,
      securities: [{ ...grant, link: 140 }, other, stock],
      activeHandles: new Set([139, 140]),
      employeeOptions: employeeOptionFacts(
        [
          ...events,
          mnyTransaction({
            handle: 9,
            security: 140,
            action: 17,
            date: "2020-01-01",
          }),
        ],
        details,
        "moneyPlus",
      ),
    });

    expect(result.byHandle.get(139)?.optionTerms?.underlyingHandle).toBeNull();
    expect(result.byHandle.get(140)?.optionTerms?.underlyingHandle).toBe(138);
  });

  it("does not pull in the stock of a grant nobody acted on", () => {
    const result = mapSecurities({
      ...base,
      securities: [grant, stock],
      activeHandles: new Set(),
      employeeOptions: new Map(),
    });

    expect(result.securities).toEqual([]);
  });
});

describe("traded options (issue #3166)", () => {
  // The options sample's shape: a call (fCall set) and a put (fCall absent),
  // each sct 6 naming its underlying, with a strike and an expiry.
  const stock = mnySecurity({ handle: 5, symbol: "TSTK", name: "Test Stock" });
  const call = mnySecurity({
    handle: 6,
    symbol: "",
    name: "TSTK Call",
    securityType: 6,
    link: 5,
    strikePrice: 60,
    call: true,
    expirationDate: "2027-12-17",
  });
  const put = mnySecurity({
    handle: 7,
    symbol: "",
    name: "TSTK Put",
    securityType: 6,
    link: 5,
    strikePrice: 50,
    call: false,
    expirationDate: "2027-12-17",
  });
  const base = {
    currencyByHandle: new Map<number, string>(),
    baseCurrency: "USD",
  };

  it("imports each as an OPTION on its underlying, with its terms", () => {
    const result = mapSecurities({
      ...base,
      securities: [stock, call, put],
      activeHandles: new Set([6, 7]),
      tradedOptions: true,
    });

    expect(result.byHandle.get(5)).toBeDefined();
    expect(
      [6, 7].map((handle) => [
        result.byHandle.get(handle)?.securityType,
        result.byHandle.get(handle)?.optionTerms,
      ]),
    ).toEqual([
      [
        "OPTION",
        {
          underlyingHandle: 5,
          optionRight: "CALL",
          strikePrice: 60,
          expirationDate: "2027-12-17",
          contractSize: 100,
          grantDate: null,
          optionTaxKind: null,
        },
      ],
      [
        "OPTION",
        {
          underlyingHandle: 5,
          optionRight: "PUT",
          strikePrice: 50,
          expirationDate: "2027-12-17",
          contractSize: 100,
          grantDate: null,
          optionTaxKind: null,
        },
      ],
    ]);
  });

  it("leaves a strike Money did not record unknown", () => {
    const result = mapSecurities({
      ...base,
      securities: [stock, { ...call, strikePrice: 0 }],
      activeHandles: new Set([6]),
      tradedOptions: true,
    });

    expect(result.byHandle.get(6)?.optionTerms?.strikePrice).toBeNull();
  });

  it("reads sct 6 as an option only in a Money Plus file, and only with a link", () => {
    const olderVersion = mapSecurities({
      ...base,
      securities: [stock, call],
      activeHandles: new Set([6]),
    });
    const unlinked = mapSecurities({
      ...base,
      securities: [{ ...call, link: null }],
      activeHandles: new Set([6]),
      tradedOptions: true,
    });

    expect(olderVersion.byHandle.get(6)?.optionTerms).toBeUndefined();
    expect(olderVersion.byHandle.has(5)).toBe(false);
    expect(unlinked.byHandle.get(6)?.securityType).not.toBe("OPTION");
  });
});
