import {
  MNY_FIXTURES,
  MnyFixtureName,
  readMnyFixture,
} from "../__fixtures__/mny-fixtures";
import { MnyDatabase, openMnyFile } from "../msisam/open-mny";
import { missingFields, missingTables, readMnyTables } from "./read-mny-tables";

/**
 * Reader specs run against every committed fixture: the point of this layer is
 * that a Money 2001, 2002 or Money Plus file all read without special-casing.
 */
function open(fixture: MnyFixtureName): MnyDatabase {
  return openMnyFile(readMnyFixture(fixture), MNY_FIXTURES[fixture].password);
}

const ALL_FIXTURES = Object.keys(MNY_FIXTURES) as MnyFixtureName[];

describe("readMnyTables", () => {
  it.each(ALL_FIXTURES)("reads %s without throwing", (fixture) => {
    const tables = readMnyTables(open(fixture));

    expect(tables.reference.accounts.length).toBeGreaterThan(0);
    expect(tables.reference.currencies.length).toBeGreaterThan(0);
    expect(tables.transactions.transactions.length).toBeGreaterThan(0);
  });

  /**
   * The per-version column-presence matrix, pinned. Every entry is a field the
   * mappers will see as a converter default on that vintage, so growing this
   * list must be a deliberate act rather than a silent data loss.
   */
  // A traded option's strike, right and expiry are Money Plus columns: no
  // earlier version has them.
  const OPTION_TERMS = ["SEC.strikePrice", "SEC.call", "SEC.expirationDate"];
  const EXPECTED_MISSING_FIELDS: Record<MnyFixtureName, string[]> = {
    // Money 99 predates all of these. Its classification columns are not here:
    // they resolve through the old names, `hcls1` / `hcls2`.
    money99: [
      "CRNC.hidden",
      "CRNC_EXCHG.historical",
      "ACCT.watch",
      "TRN.billSeries",
      "TRN.rateToBase",
      ...OPTION_TERMS,
      "TRN_INV.interest",
    ],
    money99Investments: [
      "CRNC.hidden",
      "CRNC_EXCHG.historical",
      "ACCT.watch",
      "TRN.billSeries",
      "TRN.rateToBase",
      ...OPTION_TERMS,
      "TRN_INV.interest",
    ],
    // German Money 2000 (v8.0): no BILL table, so no bill series either.
    money2000De: [
      "CRNC.hidden",
      "CRNC_EXCHG.historical",
      "TRN.billSeries",
      "TRN.rateToBase",
      ...OPTION_TERMS,
    ],
    money2000DeInvestments: [
      "CRNC.hidden",
      "CRNC_EXCHG.historical",
      "TRN.billSeries",
      "TRN.rateToBase",
      ...OPTION_TERMS,
    ],
    // Money 2001 predates both the hidden-currency flag and bill series.
    money2001: [
      "CRNC.hidden",
      "TRN.billSeries",
      "TRN.rateToBase",
      ...OPTION_TERMS,
    ],
    money2001Pwd: [
      "CRNC.hidden",
      "TRN.billSeries",
      "TRN.rateToBase",
      ...OPTION_TERMS,
    ],
    // Money 2002 gained TRN.hbillHead; CRNC.fHidden is Money Plus only.
    money2002: ["CRNC.hidden", ...OPTION_TERMS],
    money2008: [],
    money2008Pwd: [],
    sampleCdRedemption: [],
    sampleMoneyPlusOptions: [],
    sampleMoneyPlusRegression: [],
  };

  it.each(ALL_FIXTURES)("resolves the expected columns for %s", (fixture) => {
    expect(missingFields(readMnyTables(open(fixture)))).toEqual(
      EXPECTED_MISSING_FIELDS[fixture],
    );
  });

  it.each(["money2000De", "money2001"] as const)(
    "reports no missing table on %s, whose series live in TRN",
    (fixture) => {
      expect(missingTables(readMnyTables(open(fixture)))).toEqual([]);
    },
  );

  it.each(["money2002", "money2008"] as const)(
    "finds every table on %s",
    (fixture) => {
      expect(missingTables(readMnyTables(open(fixture)))).toEqual([]);
    },
  );
});

describe("reference data", () => {
  it.each([
    ["money2002", "GBP"],
    ["money2008", "USD"],
  ] as const)("reads the base currency of %s as %s", (fixture, isoCode) => {
    // DHD.hcrncDef is the file's own default currency -- never a hardcoded
    // locale guess, which is what the PR #192 proof of concept did.
    const { reference } = readMnyTables(open(fixture));
    const base = reference.currencies.find(
      (currency) => currency.handle === reference.defaults?.defaultCurrency,
    );

    expect(base?.isoCode).toBe(isoCode);
  });

  it("reads accounts with their type, currency and flags", () => {
    const { reference } = readMnyTables(open("money2002"));

    expect(reference.accounts).toEqual([
      expect.objectContaining({
        handle: 1,
        type: 5,
        name: "Investments to Watch",
        relatedAccount: null,
        closed: false,
        favourite: false,
        // Money's built-in watch account is the only fWatch row in the file.
        watch: true,
        openingBalance: 0,
      }),
      expect.objectContaining({
        handle: 2,
        type: 5,
        relatedAccount: 3,
        watch: false,
      }),
      expect.objectContaining({
        handle: 3,
        type: 0,
        name: "None Investment (Cash)",
        relatedAccount: 2,
        watch: false,
      }),
    ]);
  });

  it("nulls the year-10000 sentinel Money writes for an unset open date", () => {
    const { reference } = readMnyTables(open("money2002"));

    expect(
      reference.accounts.every((account) => account.openedOn === null),
    ).toBe(true);
  });

  it("orders categories so a parent always precedes its children", () => {
    const { reference } = readMnyTables(open("money2008"));
    const seen = new Set<number>();

    for (const category of reference.categories) {
      if (category.parent !== null) {
        expect(seen.has(category.parent)).toBe(true);
      }
      if (category.handle !== null) {
        seen.add(category.handle);
      }
    }
    expect(reference.categories.length).toBeGreaterThan(10);
  });

  it("reads the two category roots with no parent", () => {
    const { reference } = readMnyTables(open("money2008"));
    const roots = reference.categories.filter(
      (category) => category.level === 0,
    );

    expect(roots.map((root) => root.name).sort()).toEqual([
      "EXPENSE",
      "INCOME",
    ]);
    expect(roots.every((root) => root.parent === null)).toBe(true);
  });
});

describe("transaction data", () => {
  it("reads the payee handle from lHpay on Money Plus files", () => {
    const money2008 = readMnyTables(open("money2008"));

    expect(
      money2008.transactions.availability.find((entry) => entry.table === "TRN")
        ?.resolvedColumns.payee,
    ).toBe("lHpay");
  });

  it("reads the payee handle from hpay on pre-Money Plus files", () => {
    const money2002 = readMnyTables(open("money2002"));

    expect(
      money2002.transactions.availability.find((entry) => entry.table === "TRN")
        ?.resolvedColumns.payee,
    ).toBe("hpay");
  });

  it("normalises Money Plus's -1 payee handle to null", () => {
    const { transactions } = readMnyTables(open("money2008"));

    expect(transactions.transactions.every((row) => row.payee === null)).toBe(
      true,
    );
  });

  it("reads dates, amounts and flags", () => {
    const { transactions } = readMnyTables(open("money2002"));

    expect(transactions.transactions[0]).toEqual({
      handle: 1,
      account: 2,
      linkedAccount: null,
      payee: null,
      category: 131,
      security: 57,
      date: "2011-06-24",
      amount: 0.08,
      clearedStatus: 0,
      flags: 2,
      action: 15,
      frequency: -1,
      reference: null,
      memo: "Positions adjusted to match statement.",
      billSeries: null,
      classification1: null,
      classification2: null,
      rateToBase: 0,
    });
  });
});

describe("investment data", () => {
  it("reads securities with their type and currency", () => {
    const { investments } = readMnyTables(open("money2008"));

    expect(investments.securities[0]).toMatchObject({
      handle: 1,
      symbol: "$US:INDU",
      name: "Dow Jones Industrial Average",
      securityType: 7,
      currency: 45,
    });
  });

  it("resolves the security of a stock split through the price rows", () => {
    // SEC_SPLIT carries no security handle of its own.
    const { investments } = readMnyTables(open("money2002"));

    for (const [split, security] of investments.splitSecurities) {
      expect(
        investments.securitySplits.some((row) => row.handle === split),
      ).toBe(true);
      expect(
        investments.securities.some((row) => row.handle === security),
      ).toBe(true);
    }
  });
});

describe("bill data", () => {
  it("reads Money 2001's bills from TRN, where it keeps none", () => {
    const { bills } = readMnyTables(open("money2001"));

    expect(bills.supported).toBe(true);
    expect(bills.availability.table).toBe("TRN");
    expect(bills.bills).toEqual([]);
  });

  it("reads German Money 2000's six series from their TRN templates", () => {
    const { bills } = readMnyTables(open("money2000De"));

    expect(bills.supported).toBe(true);
    expect(
      bills.bills.map((bill) => [bill.templateTransaction, bill.nextDue]),
    ).toEqual([
      [8, "2027-01-01"],
      [10, "2027-01-05"],
      [12, "2027-01-15"],
      [14, "2027-03-01"],
      [16, "2027-09-01"],
      [18, "2027-01-08"],
    ]);
  });

  it.each(["money2002", "money2008"] as const)(
    "supports bills on %s",
    (fixture) => {
      expect(readMnyTables(open(fixture)).bills.supported).toBe(true);
    },
  );
});

describe("missingTables / missingFields", () => {
  const trn = (present: boolean, missing: string[]) => ({
    table: "TRN",
    present,
    rowCount: 0,
    missingFields: missing,
    resolvedColumns: {},
  });

  it("names a table two readers read once", () => {
    // A file with no BILL reads TRN for its transactions and for its series.
    const tables = {
      availability: [trn(false, []), trn(false, [])],
    } as unknown as Parameters<typeof missingTables>[0];

    expect(missingTables(tables)).toEqual(["TRN"]);
  });

  it("names a field both readers default once", () => {
    const tables = {
      availability: [trn(true, ["date"]), trn(true, ["date", "frequency"])],
    } as unknown as Parameters<typeof missingFields>[0];

    expect(missingFields(tables)).toEqual(["TRN.date", "TRN.frequency"]);
  });
});
