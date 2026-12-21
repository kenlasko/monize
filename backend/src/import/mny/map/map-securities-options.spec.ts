import {
  mnyInvestmentDetail,
  mnySecurity,
  mnyTransaction,
} from "../__fixtures__/mny-row-builders";
import {
  employeeOptionFacts,
  mapSecurities,
  shareMovingSecurityHandles,
} from "./map-securities";

/**
 * The option half of the securities mapper (`docs/specs/stock-options.md`
 * sections 2.1 and 8): employee stock option grants typed from their events,
 * and Money Plus's traded options read from `sct` 6 and their terms.
 */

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
