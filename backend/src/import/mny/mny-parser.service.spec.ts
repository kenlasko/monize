import { AccountType } from "../../accounts/entities/account.entity";
import { FrequencyType } from "../../scheduled-transactions/dto/create-scheduled-transaction.dto";
import { TransactionStatus } from "../../transactions/entities/transaction.entity";
import { InvestmentAction } from "../../securities/entities/investment-transaction.entity";
import { MNY_FIXTURES, readMnyFixture } from "./__fixtures__/mny-fixtures";
import {
  mnyAccount,
  mnyCurrency,
  mnyDefaults,
  referenceData,
} from "./__fixtures__/mny-row-builders";
import { mapAccounts } from "./map/map-reference";
import { DEFAULT_MNY_IMPORT_OPTIONS } from "./model/mny-import-options";
import { MappedBill, MappedTransactions } from "./model/mny-import-model";
import {
  MnyParserService,
  computeExpectedBalances,
  versionNeverWrote,
} from "./mny-parser.service";
import { fakeMnyDatabase } from "./__fixtures__/fake-mny-database";
import { requestContextStorage } from "../../common/request-context";
import { buildPreview } from "./mny-preview";

describe("the parse's default as-of day, seen in the expected balances", () => {
  // money99 holds a 78.81 row on 2026-04-01 in one account. 2026-03-31T20:00Z
  // is 2026-04-01 08:00 in Auckland and still 2026-03-31 in UTC.
  const parseIn = (timezone: string) => {
    jest.useFakeTimers({ now: new Date("2026-03-31T20:00:00Z") });
    try {
      return requestContextStorage.run({ timezone }, () =>
        new MnyParserService().parse({
          buffer: readMnyFixture("money99"),
          userDefaultCurrency: "CAD",
        }),
      );
    } finally {
      jest.useRealTimers();
    }
  };
  const balance = (parsed: ReturnType<typeof parseIn>) =>
    parsed.expectedBalances.get("acct-6") as number;

  it("counts a row dated the user's today when their day is ahead of the server's", () => {
    const auckland = balance(parseIn("Pacific/Auckland"));
    const utc = balance(parseIn("UTC"));
    expect(Math.round((auckland - utc) * 100) / 100).toBe(78.81);
  });
});

describe("versionNeverWrote", () => {
  it("keeps quiet only about the columns each version is measured to lack", () => {
    const money99 = versionNeverWrote(fakeMnyDatabase({}, "jet3"));
    const money2000 = versionNeverWrote(
      fakeMnyDatabase({ TRN: { columns: ["htrn"] } }),
    );
    const money2002 = versionNeverWrote(
      fakeMnyDatabase({
        TRN: { columns: ["htrn"] },
        BILL: { columns: ["hbill"] },
      }),
    );

    expect(money99.has("TRN_INV.interest")).toBe(true);
    expect(money99.has("ACCT.watch")).toBe(true);
    // Money 2000 / 2001 write both, so a file of theirs missing one says so.
    // No version before Money Plus wrote the option terms.
    expect([...money2000].sort()).toEqual([
      "CRNC.hidden",
      "CRNC_EXCHG.historical",
      "SEC.call",
      "SEC.expirationDate",
      "SEC.strikePrice",
      "TRN.billSeries",
      "TRN.rateToBase",
    ]);
    expect([...money2002].sort()).toEqual([
      "SEC.call",
      "SEC.expirationDate",
      "SEC.strikePrice",
    ]);
  });

  // Every Money Plus file measured carries the three option columns, with or
  // without a traded option, so one that lacks them is reported.
  it("reports a Money Plus file's missing option terms", () => {
    const moneyPlus = versionNeverWrote(
      fakeMnyDatabase({
        TRN: { columns: ["htrn", "lHpay"] },
        BILL: { columns: ["hbill"] },
      }),
    );
    expect(moneyPlus.size).toBe(0);
  });
});

describe("computeExpectedBalances", () => {
  function accountsWith(openingBalance: number) {
    return mapAccounts(
      referenceData({
        currencies: [mnyCurrency({ handle: 1, isoCode: "USD" })],
        defaults: mnyDefaults({ defaultCurrency: 1 }),
        accounts: [mnyAccount({ handle: 1, name: "Chequing", openingBalance })],
      }),
      DEFAULT_MNY_IMPORT_OPTIONS,
      "USD",
      "msisam",
    );
  }

  function transactionsWith(
    rows: Array<{ amount: number; date: string; status?: TransactionStatus }>,
  ): MappedTransactions {
    return {
      transactions: rows.map((row, index) => ({
        id: `id-${index}`,
        handle: index + 1,
        accountKey: "acct-1",
        transactionDate: row.date,
        amount: row.amount,
        currencyCode: "USD",
        exchangeRate: 1,
        status: row.status ?? TransactionStatus.CLEARED,
        payeeHandle: null,
        categoryHandle: null,
        description: null,
        referenceNumber: null,
        isTransfer: false,
        linkedTransactionId: null,
        splits: [],
        collapsedTradeHandle: null,
        tagHandles: [],
      })),
      referencedPayees: new Set(),
      referencedCategories: new Set(),
      referencedTags: new Set(),
      tradeCashLegTagHandles: new Map(),
      transfersLinked: 0,
      skipped: 0,
      deferredInvestments: 0,
      tradeCashLegs: 0,
      investmentCashSources: new Map(),
      warnings: [],
    };
  }

  it("adds the opening balance to every posting", () => {
    const balances = computeExpectedBalances(
      accountsWith(100),
      transactionsWith([
        { amount: -25.5, date: "2026-01-02" },
        { amount: 10.25, date: "2026-01-03" },
      ]),
      "2026-12-31",
    );

    expect(balances.get("acct-1")).toBe(84.75);
  });

  it("sums at an account's own places when the source names them, four otherwise (a coin keeps 8)", () => {
    const rows = transactionsWith([
      { amount: 0.33333333, date: "2026-01-02" },
      { amount: 0.12345678, date: "2026-01-03" },
    ]);
    expect(
      computeExpectedBalances(
        accountsWith(1),
        rows,
        "2026-12-31",
        undefined,
        new Map([["acct-1", 8]]),
      ).get("acct-1"),
    ).toBe(1.45679011);
    // The Money path: no places, four decimal places as before.
    expect(
      computeExpectedBalances(accountsWith(1), rows, "2026-12-31").get(
        "acct-1",
      ),
    ).toBe(1.4568);
  });

  it("cancels a large deposit and its withdrawal exactly (Discussion #2343)", () => {
    // 300000000000.03 * 10000 is 3000000000000300.5 in doubles, which the
    // float scaling rounded up for the deposit and toward zero for the
    // withdrawal, leaving the expected balance 0.0001 off.
    const balances = computeExpectedBalances(
      accountsWith(100),
      transactionsWith([
        { amount: 300_000_000_000.03, date: "2026-01-02" },
        { amount: -300_000_000_000.03, date: "2026-01-03" },
      ]),
      "2026-12-31",
    );

    expect(balances.get("acct-1")).toBe(100);
  });

  it("excludes voided transactions, as Monize's own balance query does", () => {
    const balances = computeExpectedBalances(
      accountsWith(0),
      transactionsWith([
        { amount: -50, date: "2026-01-02" },
        { amount: -999, date: "2026-01-03", status: TransactionStatus.VOID },
      ]),
      "2026-12-31",
    );

    expect(balances.get("acct-1")).toBe(-50);
  });

  it("excludes future-dated transactions so a post-dated cheque is not a discrepancy", () => {
    const balances = computeExpectedBalances(
      accountsWith(0),
      transactionsWith([
        { amount: -50, date: "2026-07-01" },
        { amount: -500, date: "2026-08-01" },
      ]),
      "2026-07-29",
    );

    expect(balances.get("acct-1")).toBe(-50);
  });

  it("includes a transaction dated exactly on the cut-off", () => {
    const balances = computeExpectedBalances(
      accountsWith(0),
      transactionsWith([{ amount: -50, date: "2026-07-29" }]),
      "2026-07-29",
    );

    expect(balances.get("acct-1")).toBe(-50);
  });

  it("does not drift over many fractional amounts", () => {
    // Float accumulation of 0.1 three thousand times is visibly wrong.
    const balances = computeExpectedBalances(
      accountsWith(0),
      transactionsWith(
        Array.from({ length: 3000 }, () => ({
          amount: 0.1,
          date: "2026-01-02",
        })),
      ),
      "2026-12-31",
    );

    expect(balances.get("acct-1")).toBe(300);
  });

  it("ignores a transaction in an account that is not being imported", () => {
    const balances = computeExpectedBalances(
      accountsWith(0),
      {
        ...transactionsWith([{ amount: -50, date: "2026-01-02" }]),
        transactions: [
          {
            ...transactionsWith([{ amount: -50, date: "2026-01-02" }])
              .transactions[0],
            accountKey: "acct-999",
          },
        ],
      },
      "2026-12-31",
    );

    expect(balances.get("acct-1")).toBe(0);
  });
});

describe("MnyParserService", () => {
  const service = new MnyParserService();

  describe("every committed fixture", () => {
    it.each(Object.keys(MNY_FIXTURES) as Array<keyof typeof MNY_FIXTURES>)(
      "parses %s end to end",
      (name) => {
        const parsed = service.parse({
          buffer: readMnyFixture(name),
          password: MNY_FIXTURES[name].password,
          userDefaultCurrency: "CAD",
        });

        expect(parsed.accounts.accounts.length).toBeGreaterThan(0);
        expect(parsed.baseCurrency).toMatch(/^[A-Z]{3}$/);
        expect(parsed.expectedBalances.size).toBe(
          parsed.accounts.accounts.length,
        );
      },
    );
  });

  describe("era detection", () => {
    it.each([
      ["money99", "money99"],
      ["money2001", "money2001"],
      ["money2002", "money2002"],
      ["money2008", "moneyPlus"],
    ] as const)("reports %s as %s", (fixture, era) => {
      const parsed = service.parse({
        buffer: readMnyFixture(fixture),
        userDefaultCurrency: "CAD",
      });

      expect(parsed.era).toBe(era);
    });
  });

  describe("money2008.mny", () => {
    const parse = () =>
      service.parse({
        buffer: readMnyFixture("money2008"),
        userDefaultCurrency: "CAD",
        asOf: "2026-07-29",
      });

    it("takes USD from the file, not the user's preference", () => {
      expect(parse().baseCurrency).toBe("USD");
    });

    it("turns its single investment account into a linked pair", () => {
      const parsed = parse();

      expect(parsed.accounts.accounts).toHaveLength(2);
      expect(
        parsed.accounts.accounts.every(
          (account) => account.accountType === AccountType.INVESTMENT,
        ),
      ).toBe(true);
      expect(parsed.accounts.accounts.map((a) => a.name)).toEqual([
        "Investments to Watch - Cash",
        "Investments to Watch - Brokerage",
      ]);
    });

    it("excludes the watch account from net worth, from the file's own fWatch", () => {
      const parsed = parse();

      expect(
        parsed.accounts.accounts.every(
          (account) => account.excludeFromNetWorth,
        ),
      ).toBe(true);
    });

    it("defers all three of its investment transactions", () => {
      const parsed = parse();

      // Every transaction in this file carries a security (act 1, SELL).
      expect(parsed.transactions.transactions).toEqual([]);
      expect(parsed.transactions.deferredInvestments).toBe(3);
      expect(parsed.transactions.skipped).toBe(0);
    });

    it("computes both sides' balances as their opening balances", () => {
      const parsed = parse();

      // Hand-computed: amtOpen is 0 on the account and there are no banking
      // postings to move it.
      for (const account of parsed.accounts.accounts) {
        expect(parsed.expectedBalances.get(account.key)).toBe(0);
      }
    });

    it("reports no missing tables and no defaulted fields", () => {
      const parsed = parse();

      expect(parsed.missingTables).toEqual([]);
      expect(parsed.missingFields).toEqual([]);
    });

    it("counts only real securities, not currency pseudo-securities", () => {
      const parsed = parse();

      expect(parsed.fileCounts.securities).toBe(3);
      // 128 CAT rows, less Money's two structural roots.
      expect(parsed.fileCounts.categories).toBe(126);
    });
  });

  describe("category groups, marks and tax lines", () => {
    it("maps them for the categories it imports, every category when asked (money2008.mny)", () => {
      const parsed = service.parse({
        buffer: readMnyFixture("money2008"),
        userDefaultCurrency: "USD",
        options: { referencedOnlyCategories: false },
      });
      const attributes = parsed.categoryAttributes!;
      const treatments = [...attributes.byHandle.values()]
        .map((category) => category.taxTreatment)
        .filter((treatment) => treatment !== null);

      expect(attributes.editions).toEqual(["US"]);
      expect(attributes.taxSources.linked).toBe(39);
      expect(attributes.forms).toHaveLength(7);
      expect(attributes.lines).toHaveLength(26);
      expect(treatments).toHaveLength(43);
      expect(treatments.filter((t) => t === "TAXABLE_INCOME")).toHaveLength(19);
      expect(treatments.filter((t) => t === "DEDUCTIBLE")).toHaveLength(18);
      expect(treatments.filter((t) => t === "TAX_PAID")).toHaveLength(6);
      expect(attributes.groups.length).toBeGreaterThan(0);
    });

    it("maps none for a category the import leaves out", () => {
      // money2008.mny has no banking rows, so by default no category is
      // referenced and none is imported.
      const parsed = service.parse({
        buffer: readMnyFixture("money2008"),
        userDefaultCurrency: "USD",
      });

      expect(parsed.categories.categories).toHaveLength(0);
      expect(parsed.categoryAttributes!.byHandle.size).toBe(0);
      expect(parsed.categoryAttributes!.forms).toEqual([]);
    });

    it("names groups and neutral lines in the language it is given, and reports the neutral lines (sample-money2000-de.mny)", () => {
      const parsed = service.parse({
        buffer: readMnyFixture("money2000De"),
        userDefaultCurrency: "EUR",
        options: { referencedOnlyCategories: false },
        translate: (key, fallback) => `de:${key}:${fallback}`,
      });
      const attributes = parsed.categoryAttributes!;

      expect(attributes.forms).toHaveLength(1);
      expect(attributes.forms[0].name).toBe(
        "de:categories.moneyTaxLines.neutralForm:Microsoft Money tax lines",
      );
      expect(attributes.lines).toHaveLength(21);
      expect(attributes.taxSources.linked).toBe(41);
      expect(
        attributes.groups.every((group) =>
          group.name.startsWith("de:categories.moneyGroups.g"),
        ),
      ).toBe(true);
      expect(
        [...attributes.byHandle.values()].some(
          (category) => category.taxInclude,
        ),
      ).toBe(false);
      expect(
        parsed.warnings.filter((warning) => warning.code === "neutralTaxLine"),
      ).toHaveLength(21);
    });
  });

  describe("money2001.mny", () => {
    it("degrades gracefully over the tables it does not have", () => {
      const parsed = service.parse({
        buffer: readMnyFixture("money2001"),
        userDefaultCurrency: "CAD",
      });

      // The missing BILL table is what crash-looped the PR #192 proof of
      // concept. The file keeps its series in TRN instead, so the absence is
      // not news, and neither are the columns that version never had.
      expect(parsed.missingTables).toEqual([]);
      expect(parsed.warnings).not.toEqual(
        expect.arrayContaining([
          expect.objectContaining({ code: "missingTable" }),
        ]),
      );
      expect(parsed.warnings).not.toEqual(
        expect.arrayContaining([
          expect.objectContaining({ code: "missingField" }),
        ]),
      );
      expect(parsed.missingFields).toEqual([
        "CRNC.hidden",
        "TRN.billSeries",
        "TRN.rateToBase",
        "SEC.strikePrice",
        "SEC.call",
        "SEC.expirationDate",
      ]);
      expect(parsed.accounts.accounts.length).toBeGreaterThan(0);
    });
  });

  describe("sample-money2000-de.mny", () => {
    // A German Money 2000 (v8.0) file the reporter of issue #2975 built with
    // synthetic data. Ground truth is Money 2000's own account list (Test
    // Girokonto 10,980, Sparkonto 5,500, Bargeld 155, Kreditkarte -120) and
    // its six scheduled series. `asOf` is far in the future so a pending
    // instance imported as a posting would move the balance.
    const parse = () =>
      service.parse({
        buffer: readMnyFixture("money2000De"),
        userDefaultCurrency: "EUR",
        asOf: "2099-12-31",
      });
    const balanceOf = (
      parsed: ReturnType<typeof parse>,
      accountName: string,
    ) => {
      const account = parsed.accounts.accounts.find(
        (candidate) => candidate.name === accountName,
      );
      return account === undefined
        ? undefined
        : parsed.expectedBalances.get(account.key);
    };

    it("imports the postings and none of the pending scheduled instances", () => {
      const parsed = parse();

      expect(
        parsed.transactions.transactions
          .map((row) => row.handle)
          .sort((a, b) => (a as number) - (b as number)),
      ).toEqual([1, 2, 3, 4, 5, 6, 7, 20]);
      expect(balanceOf(parsed, "Test Girokonto")).toBe(10980);
      expect(balanceOf(parsed, "Test Sparkonto")).toBe(5500);
      expect(balanceOf(parsed, "Test Bargeld")).toBe(155);
      expect(balanceOf(parsed, "Test Kreditkarte")).toBe(-120);
    });

    it("offers the six recurring series as bills", () => {
      // As of the day the reporter imported it, so no series rolls forward.
      const parsed = service.parse({
        buffer: readMnyFixture("money2000De"),
        userDefaultCurrency: "EUR",
        asOf: "2026-12-10",
      });

      expect(
        parsed.bills.bills.map((bill) => [
          bill.name,
          bill.amount,
          bill.frequency,
          bill.nextDueDate,
        ]),
      ).toEqual([
        ["DB Monatlich Pension", 2500, "MONTHLY", "2027-01-01"],
        ["DB Monatlich Miete", -850, "MONTHLY", "2027-01-05"],
        ["DB Heizung", -75, "MONTHLY", "2027-01-08"],
        ["DB Monatlich Strom", -95, "MONTHLY", "2027-01-15"],
        ["DB Jährlich Haushalt", -240, "YEARLY", "2027-03-01"],
        ["DB Jährlich Rechtsschutz", -180, "YEARLY", "2027-09-01"],
      ]);
    });

    it("does not warn about the table and columns Money 2000 never had", () => {
      const codes = parse().warnings.map((warning) => warning.code);

      expect(codes).not.toContain("missingTable");
      expect(codes).not.toContain("missingField");
    });
  });

  describe("sample-money2000-de-investments.mny", () => {
    // The issue #2975 reporter's German Money 2000 investment file: one row of
    // each activity Money 2000 records, every trade settled through the
    // checking account. Ground truth is the reporter's reference sheet and
    // Money's own account list (Test-Girokonto 9,754.70, Test-Depot-A 318.00
    // in 7 fund units and a 206.00 certificate, Test-Depot-B 0.00).
    const parse = () =>
      service.parse({
        buffer: readMnyFixture("money2000DeInvestments"),
        userDefaultCurrency: "EUR",
        asOf: "2099-12-31",
      });
    const codes = (parsed: ReturnType<typeof parse>) =>
      parsed.warnings.map((warning) => warning.code);
    const count = (parsed: ReturnType<typeof parse>, code: string) =>
      codes(parsed).filter((candidate) => candidate === code).length;

    it("reads each activity in Money 2000's own numbering, sales as sales", () => {
      const rows = parse()
        .investments.transactions.filter((trade) => trade.handle !== null)
        .sort((a, b) => (a.handle as number) - (b.handle as number))
        .map((trade) => [
          trade.handle,
          trade.action,
          trade.quantity,
          trade.price,
          trade.totalAmount,
          trade.cashAmount,
        ]);

      expect(rows).toEqual([
        [1, InvestmentAction.BUY, 2.5, 40, 101.25, -101.25],
        [3, InvestmentAction.SELL, 2.5, 44, 108.5, 108.5],
        // The 2:1 split rewrote this purchase: entered as 3.125 at 32.00.
        [5, InvestmentAction.BUY, 6.25, 16, 100.75, -100.75],
        [7, InvestmentAction.BUY, 1000, 1, 1000, -1000],
        [9, InvestmentAction.INTEREST, null, null, 20, 20],
        [11, InvestmentAction.DIVIDEND, null, null, 2.5, 2.5],
        [13, InvestmentAction.REINVEST, 0.25, 16, 4, 0],
        [14, InvestmentAction.CAPITAL_GAIN_SHORT, null, null, 1.25, 1.25],
        [16, InvestmentAction.CAPITAL_GAIN_MEDIUM, null, null, 1.5, 1.5],
        [18, InvestmentAction.CAPITAL_GAIN_LONG, null, null, 1.75, 1.75],
        [20, InvestmentAction.REINVEST_CAPITAL_GAIN_SHORT, 0.125, 16, 2, 0],
        [21, InvestmentAction.REINVEST_CAPITAL_GAIN_LONG, 0.375, 16, 6, 0],
        // Other income and expense: the expense's amount is its one fee line.
        [22, InvestmentAction.MISC_INCOME, null, null, 0.8, 0.8],
        [24, InvestmentAction.MISC_EXPENSE, null, null, 0.6, -0.6],
        [26, InvestmentAction.RETURN_OF_CAPITAL, null, null, 1, 1],
        [28, InvestmentAction.REINVEST_INTEREST, 10, 1, 10, 0],
        // Redeemed at par with no price in the file: priced from the total.
        [29, InvestmentAction.REDEEM, 1010, 1, 1010, 1010],
        [31, InvestmentAction.ADD_SHARES, 2, 16, 0, 0],
        [32, InvestmentAction.REMOVE_SHARES, 2, null, 0, 0],
        [33, InvestmentAction.TRANSFER_OUT, 1, null, 0, 0],
        [34, InvestmentAction.TRANSFER_IN, 1, null, 0, 0],
        // The short sale, the short position's move from B to A (B's count
        // rises, A's falls) and the cover.
        [35, InvestmentAction.SHORT_SELL, 4, 25, 99, 99],
        [37, InvestmentAction.TRANSFER_IN, 4, null, 0, 0],
        [38, InvestmentAction.TRANSFER_OUT, 4, null, 0, 0],
        [39, InvestmentAction.BUY_TO_COVER, 4, 22, 89, -89],
        // The option events: recorded, no cash, the strike as the price.
        [41, InvestmentAction.OPTION_GRANT, 12, 15, 0, 0],
        [42, InvestmentAction.OPTION_VEST, 12, null, 0, 0],
        [43, InvestmentAction.OPTION_EXPIRE, 7, null, 0, 0],
        [44, InvestmentAction.OPTION_EXERCISE, 5, 29.33745, 0, 0],
        [46, InvestmentAction.BUY, 200, 1, 200, -200],
        // The certificate renewal: redeemed with 6.00 interest, the 206.00
        // reinvested in the new certificate.
        [48, InvestmentAction.REDEEM, 200, 1, 200, 206],
        [52, InvestmentAction.BUY, 206, 1, 206, -206],
        [54, InvestmentAction.TRANSFER_OUT, 1, null, 0, 0],
        [55, InvestmentAction.TRANSFER_IN, 1, null, 0, 0],
      ]);
    });

    it("ends every account at Money's own balance and holdings", () => {
      const parsed = parse();
      const balance = (name: string) =>
        parsed.expectedBalances.get(
          parsed.accounts.accounts.find((account) => account.name === name)
            ?.key as string,
        );

      expect(balance("Test-Girokonto")).toBe(9754.7);
      expect(balance("Test-Depot-A - Cash")).toBe(0);
      expect(balance("Test-Depot-B - Cash")).toBe(0);
      expect(
        parsed.holdingChecks.map((check) => [
          check.lotQuantity,
          check.replayQuantity,
        ]),
      ).toEqual([
        [7, 7],
        [206, 206],
      ]);
      expect(codes(parsed)).not.toContain("holdingsMismatch");
    });

    it("imports other income and expense as the fund's own rows, cash through the checking account", () => {
      const parsed = parse();
      const trade = (handle: number) =>
        parsed.investments.transactions.find((row) => row.handle === handle);

      // Each adopts Money's checking-account row as its cash leg.
      expect(
        [22, 24].map((handle) => [
          trade(handle)?.cashTransactionId !== null,
          trade(handle)?.incomeCategoryHandle ?? null,
          trade(handle)?.charges?.map((line) => [line.kind, line.amount]) ??
            null,
        ]),
      ).toEqual([
        [true, 130, null],
        [true, null, [["FEE", 0.6]]],
      ]);
    });

    it("writes no zero-amount transfer beside the option exercise", () => {
      const parsed = parse();

      expect(
        parsed.transactions.transactions
          .filter((row) => row.amount === 0)
          .map((row) => row.handle),
      ).toEqual([]);
    });

    // The reporter's real fund imported with no type (issue #2975).
    it("gives each security Money 2000's own type", () => {
      expect(
        parse()
          .securities.securities.map((security) => [
            security.name,
            security.securityType,
          ])
          .sort(),
      ).toEqual([
        ["Fictional Coupon Bond", "BOND"],
        ["Fictional Employee Option", "EMPLOYEE_OPTION"],
        ["Fictional Fractional Fund", "MUTUAL_FUND"],
        ["Fictional Round Trip Equity", "STOCK"],
        ["Fictional Savings Certificate #2", "GIC"],
        ["Fictional Savings Certificate", "GIC"],
        ["Fictional Short Equity", "STOCK"],
      ]);
    });

    it("reports what it could not hold, and nothing it could", () => {
      const parsed = parse();

      expect(count(parsed, "unconfirmedInvestmentAction")).toBe(1);
      expect(codes(parsed)).not.toContain("unknownInvestmentAction");
      expect(codes(parsed)).not.toContain("missingInvestmentDetail");
      // The split already rewrote the trades before it.
      expect(codes(parsed)).not.toContain("securitySplitNotApplied");
    });
  });

  describe("sample-money99.mny", () => {
    // Ground truth is Money 99's own account list for this file, which counts
    // every posted row, future-dated ones included, so `asOf` is set past the
    // file's last date. See docs/specs/mny-money99-import.md.
    const parse = () => {
      // The staged path: `POST /parse` reads the upload, the job re-reads the
      // same bytes. Asserting on the re-read is asserting on what imports.
      const buffer = readMnyFixture("money99");
      const options = { userDefaultCurrency: "CAD", asOf: "2099-12-31" };
      service.parse({ buffer, ...options });
      return service.parse({ buffer, alreadyDecrypted: true, ...options });
    };
    const balanceOf = (
      parsed: ReturnType<typeof parse>,
      accountName: string,
    ) => {
      const account = parsed.accounts.accounts.find(
        (candidate) => candidate.name === accountName,
      );
      return account === undefined
        ? undefined
        : parsed.expectedBalances.get(account.key);
    };
    const handles = (parsed: ReturnType<typeof parse>) =>
      new Set(parsed.transactions.transactions.map((row) => row.handle));

    it("reproduces every balance Money 99 shows", () => {
      const parsed = parse();

      expect(parsed.baseCurrency).toBe("USD");
      expect(balanceOf(parsed, "Chase Bank")).toBe(2105);
      expect(balanceOf(parsed, "Chase Credit card")).toBe(-185);
      expect(balanceOf(parsed, "Chase Investmen - Cash")).toBe(22658);
      expect(balanceOf(parsed, "Chase Savings")).toBe(11010);
      expect(balanceOf(parsed, "Loan")).toBe(-4209.39);
    });

    it("replays the holdings the tax lots record", () => {
      const parsed = parse();

      expect(
        parsed.holdingChecks.map((check) => [
          check.symbol,
          check.lotQuantity,
          check.replayQuantity,
        ]),
      ).toEqual(expect.arrayContaining([["AMzn", 11, 11]]));
      expect(parsed.holdingChecks.every((check) => check.delta === 0)).toBe(
        true,
      );
      expect(parsed.warnings.map((warning) => warning.code)).not.toContain(
        "holdingsMismatch",
      );
    });

    it("imports the voided row as VOID", () => {
      const voided = parse().transactions.transactions.find(
        (row) => row.handle === 91,
      );

      expect(voided?.status).toBe(TransactionStatus.VOID);
    });

    it("imports no pending scheduled instance and no loan-template row", () => {
      const imported = handles(parse());

      for (const handle of [3, 4, 43, 44, 45, 46, 64, 67, 68, 72, 5, 6, 7, 8]) {
        expect(imported.has(handle)).toBe(false);
      }
    });

    // Issue #2975: one Monize action per Money activity.
    it("imports other income and expenses as the security's own rows", () => {
      const parsed = parse();
      const trade = (handle: number) =>
        parsed.investments.transactions.find((row) => row.handle === handle);

      expect([trade(87)?.action, trade(87)?.cashAmount]).toEqual([
        InvestmentAction.MISC_INCOME,
        10,
      ]);
      expect(trade(87)?.incomeCategoryHandle).not.toBeNull();
      expect([trade(89)?.action, trade(89)?.cashAmount]).toEqual([
        InvestmentAction.MISC_EXPENSE,
        -10,
      ]);
      expect(trade(89)?.charges?.map((line) => line.kind)).toEqual(["FEE"]);
      // Their sleeve-side cash rows are the trades' own legs, written once.
      expect(handles(parsed).has(88)).toBe(false);
      expect(handles(parsed).has(90)).toBe(false);
    });

    it("offers each scheduled series once, from its paying leg", () => {
      const parsed = parse();

      expect(parsed.missingTables).toEqual([]);
      expect(
        parsed.bills.bills.map((bill) => [
          bill.handle,
          bill.amount,
          bill.frequency,
          bill.isTransfer,
        ]),
      ).toEqual([
        [1, -100, "MONTHLY", true],
        [61, -15, "MONTHLY", false],
        [65, -2, "MONTHLY", true],
        [69, 1500, "MONTHLY", false],
      ]);
    });

    it("reports the scheduled loan payment, which Money 99 gave no paying account", () => {
      expect(parse().bills.warnings).toEqual([
        { code: "unusableBill", subject: "hbill=39", detail: "no account" },
      ]);
    });

    it("imports the stock option events as rows of their own", () => {
      const parsed = parse();
      const codes = parsed.warnings.map((warning) => warning.code);

      expect(
        parsed.investments.transactions
          .filter((trade) => trade.action.startsWith("OPTION_"))
          .map((trade) => [trade.action, trade.cashAmount]),
      ).toEqual([
        [InvestmentAction.OPTION_GRANT, 0],
        ...Array.from({ length: 7 }, () => [InvestmentAction.OPTION_VEST, 0]),
        [InvestmentAction.OPTION_EXPIRE, 0],
      ]);
      expect(codes).not.toContain("unknownInvestmentAction");
      expect(codes).not.toContain("unconfirmedInvestmentAction");
    });
  });

  describe("sample-money99-investments.mny", () => {
    // The same author's later copy of sample-money99.mny, rebuilt to reproduce
    // what their real file raised. Expected balances are the sums of Money's own
    // register rows per account (the loan's carries the file's EUR->USD typo).
    const parse = () => {
      const buffer = readMnyFixture("money99Investments");
      const options = { userDefaultCurrency: "CAD", asOf: "2099-12-31" };
      service.parse({ buffer, ...options });
      return service.parse({ buffer, alreadyDecrypted: true, ...options });
    };
    const keyOf = (parsed: ReturnType<typeof parse>, accountName: string) =>
      parsed.accounts.accounts.find((account) => account.name === accountName)
        ?.key;
    const codes = (parsed: ReturnType<typeof parse>) =>
      parsed.warnings.map((warning) => warning.code);

    it("keeps every cash row Money shows, interest included", () => {
      const parsed = parse();
      const balance = (name: string) =>
        parsed.expectedBalances.get(keyOf(parsed, name) as string);

      expect(balance("Chase Bank")).toBe(2014.03);
      expect(balance("Chase Investmen - Cash")).toBe(22468);
      expect(balance("Chase Credit card")).toBe(-185);
      expect(balance("Chase Savings")).toBe(11010);
      expect(balance("Loan")).toBe(5026);
    });

    it("imports act 2 as interest on the bond and the CD", () => {
      const interest = parse().investments.transactions.filter(
        (trade) => trade.action === InvestmentAction.INTEREST,
      );

      expect(interest.map((trade) => [trade.handle, trade.cashAmount])).toEqual(
        [
          [107, 10],
          [111, 1],
        ],
      );
    });

    it("holds the CD by amount and the split shares as Money recorded them", () => {
      const parsed = parse();

      expect(
        parsed.holdingChecks.map((check) => [
          check.symbol,
          check.lotQuantity,
          check.replayQuantity,
        ]),
      ).toEqual(
        expect.arrayContaining([
          ["AMzn", 22, 22],
          [expect.stringMatching(/^CT/), 99, 99],
          [expect.stringMatching(/^GB/), 10, 10],
        ]),
      );
      expect(codes(parsed)).not.toContain("holdingsMismatch");
      expect(codes(parsed)).not.toContain("securitySplitNotApplied");
      // Both 1:2 splits reach AMzn's split history; the 22 shares above
      // already include them.
      const amzn = parsed.securities.securities.find(
        (security) => security.symbol === "AMzn",
      );
      expect(parsed.investments.securitySplits).toEqual(
        ["2026-10-27", "2026-10-28"].map((splitDate) => ({
          securityHandle: amzn?.handle,
          splitDate,
          newShares: 2,
          oldShares: 1,
        })),
      );
      expect(codes(parsed)).not.toContain("missingInvestmentDetail");
      expect(codes(parsed)).not.toContain("unknownInvestmentAction");
    });

    it("names no column Money 99 never had", () => {
      const parsed = parse();

      expect(parsed.missingFields).toEqual(
        expect.arrayContaining(["ACCT.watch", "TRN_INV.interest"]),
      );
      expect(codes(parsed)).not.toContain("missingField");
    });
  });

  describe("sample-moneyplus-options.mny", () => {
    // The maintainer's Money Plus sample (issue #3166): traded calls and puts
    // bought, sold, written, closed, expired, exercised and assigned, a short
    // sale covered in two accounts with the short position moved between
    // them, and an employee grant vested, exercised and sold the same day.
    // Ground truth is Money's own account list: Test Brokerage A (Cash)
    // 19,798.05, B (Cash) 5,273.00, C (Cash) 4,799.00, Test Employee Options
    // (Cash) 750.00; A holds 200 TSTK and no option, B and C nothing.
    const parse = () =>
      service.parse({
        buffer: readMnyFixture("sampleMoneyPlusOptions"),
        userDefaultCurrency: "CAD",
        asOf: "2099-12-31",
      });
    const codes = (parsed: ReturnType<typeof parse>) =>
      parsed.warnings.map((warning) => warning.code);
    const symbolOf = (parsed: ReturnType<typeof parse>) => {
      const symbols = new Map(
        parsed.securities.securities.map((security) => [
          security.handle,
          security.symbol,
        ]),
      );
      return (handle: number) => symbols.get(handle);
    };

    it("imports every row Money wrote, each as its own action", () => {
      const parsed = parse();
      const symbol = symbolOf(parsed);
      const rows = parsed.investments.transactions
        .filter((trade) => trade.handle !== null)
        .sort((a, b) => (a.handle as number) - (b.handle as number))
        .map((trade) => [
          trade.handle,
          symbol(trade.securityHandle),
          trade.action,
          trade.quantity,
          trade.price,
          trade.totalAmount,
          trade.cashAmount,
        ]);

      expect(rows).toEqual([
        // The watch account's row: no units, no amount.
        [1, "TSTK", InvestmentAction.BUY, null, null, 0, 0],
        [2, "T1C*", InvestmentAction.BUY_TO_OPEN, 200, 3.5, 701.3, -701.3],
        [4, "T1C*", InvestmentAction.SELL_TO_CLOSE, 100, 5, 499.35, 499.35],
        // The exercise: Money's close at 3.50 and buy at 63.50 become one
        // exercise and a purchase at the strike, no cash on either.
        [10, "T1C*", InvestmentAction.EXERCISE, 100, 60, 0, 0],
        [11, "TSTK", InvestmentAction.BUY, 100, 60, 6000, 0],
        // Rows Money moved no cash for: no transfer row links them.
        [12, "T1P*", InvestmentAction.SELL_TO_OPEN, 100, 2, 199.35, 0],
        [13, "T1P*", InvestmentAction.BUY_TO_CLOSE, 100, 1, 100.65, 0],
        [14, "T1P*", InvestmentAction.SELL_TO_OPEN, 100, 2, 199.35, 0],
        // The assignment, the same shape for a written put.
        [15, "T1P*", InvestmentAction.ASSIGNMENT, 100, 50, 0, 0],
        [16, "TSTK", InvestmentAction.BUY, 100, 50, 5000, 0],
        [17, "T6P*", InvestmentAction.BUY_TO_OPEN, 100, 1, 100.65, 0],
        [18, "T6P*", InvestmentAction.EXPIRATION, 100, null, 0, 0],
        [19, "T6C*", InvestmentAction.SELL_TO_OPEN, 100, 1.2, 119.35, 0],
        [20, "T6C*", InvestmentAction.EXPIRATION, 100, null, 0, 0],
        [21, "TSTK", InvestmentAction.SHORT_SELL, 10, 50, 499, 499],
        // The short position's move from B to C.
        [23, "TSTK", InvestmentAction.TRANSFER_IN, 5, null, 0, 0],
        [24, "TSTK", InvestmentAction.TRANSFER_OUT, 5, null, 0, 0],
        [25, "TSC2G*", InvestmentAction.OPTION_GRANT, 100, 20, 0, 0],
        [26, "TSC2G*", InvestmentAction.OPTION_VEST, 25, null, 0, 0],
        [27, "TSC2G*", InvestmentAction.OPTION_VEST, 25, null, 0, 0],
        [28, "TSC2G*", InvestmentAction.OPTION_VEST, 25, null, 0, 0],
        [29, "TSC2G*", InvestmentAction.OPTION_VEST, 25, null, 0, 0],
        [30, "TSC2G*", InvestmentAction.OPTION_EXPIRE, 75, null, 0, 0],
        [31, "TSC2G*", InvestmentAction.OPTION_EXERCISE, 25, 20, 0, 0],
        [33, "TSTK", InvestmentAction.BUY_TO_COVER, 5, 45, 226, -226],
        [35, "TSTK", InvestmentAction.BUY_TO_COVER, 5, 40, 201, -201],
      ]);
      expect(parsed.investments.skipped).toBe(0);
      expect(codes(parsed)).not.toContain("unknownInvestmentAction");
      expect(codes(parsed)).not.toContain("unconfirmedInvestmentAction");
      // Every cash row Money wrote is a trade's own cash leg.
      expect(parsed.transactions.transactions).toEqual([]);
    });

    it("rebuilds the employee exercise and sale as one linked group", () => {
      const parsed = parse();
      const symbol = symbolOf(parsed);
      const exercise = parsed.investments.transactions.find(
        (trade) => trade.handle === 31,
      );
      const legs = parsed.investments.transactions.filter(
        (trade) => trade.handle === null,
      );

      expect(
        legs.map((leg) => [
          symbol(leg.securityHandle),
          leg.action,
          leg.quantity,
          leg.price,
          leg.totalAmount,
          leg.cashAmount,
          leg.basisAdjustment,
          leg.linkedInvestmentId === exercise?.id,
        ]),
      ).toEqual([
        // The NSO spread (50.00 - 20.00) x 25 is the purchase's basis.
        ["TSTK", InvestmentAction.BUY, 25, 20, 500, -500, 750, true],
        ["TSTK", InvestmentAction.SELL, 25, 50, 1250, 1250, 0, true],
      ]);
      expect(exercise?.linkedInvestmentId).toBe(legs[0].id);
    });

    it("types the traded options from their underlying and terms", () => {
      const option = parse().securities.securities.find(
        (security) => security.symbol === "T1P*",
      );

      expect([option?.securityType, option?.optionTerms]).toEqual([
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
      ]);
    });

    it("ends every account at Money's own balance and holdings", () => {
      const parsed = parse();
      const balance = (name: string) =>
        parsed.expectedBalances.get(
          parsed.accounts.accounts.find((account) => account.name === name)
            ?.key as string,
        );

      expect(balance("Test Brokerage A - Cash")).toBe(19798.05);
      expect(balance("Test Brokerage B - Cash")).toBe(5273);
      expect(balance("Test Brokerage C - Cash")).toBe(4799);
      expect(balance("Test Employee Options - Cash")).toBe(750);
      expect(
        parsed.holdingChecks.map((check) => [
          check.symbol,
          check.lotQuantity,
          check.replayQuantity,
        ]),
      ).toEqual([["TSTK", 200, 200]]);
      expect(codes(parsed)).not.toContain("holdingsMismatch");
    });

    it("names each exercise whose cost Money recorded differently", () => {
      const rebuilt = parse().warnings.filter(
        (warning) => warning.code === "optionExerciseRebuilt",
      );

      expect(
        rebuilt.map((warning) => [warning.subject, warning.detail]),
      ).toEqual([
        ["TSTK 12/17/2027 Call $60.00 2025-03-10", "6350.70 / 6350.65"],
        ["TSTK 12/17/2027 Put $50.00 2025-07-10", "5199.40 / 4800.65"],
      ]);
    });
  });

  describe("password handling", () => {
    it("opens a protected file with the right password", () => {
      const parsed = service.parse({
        buffer: readMnyFixture("money2008Pwd"),
        password: MNY_FIXTURES.money2008Pwd.password,
        userDefaultCurrency: "CAD",
      });

      expect(parsed.passwordProtected).toBe(true);
    });

    it("reports a protected file as needing a password", () => {
      expect(() =>
        service.parse({
          buffer: readMnyFixture("money2008Pwd"),
          userDefaultCurrency: "CAD",
        }),
      ).toThrow(expect.objectContaining({ code: "mnyPasswordRequired" }));
    });

    it("re-parses staged bytes without asking for the password again", () => {
      // Staging stores the decrypted file so the password is spent once
      // (ADR-2, ADR-7). The import job re-parses those bytes, and must neither
      // demand a password nor decrypt a second time -- the second pass would
      // re-encrypt the file, which is how every real import failed until the
      // wizard's own e2e ran it.
      const buffer = readMnyFixture("money2008Pwd");
      const first = service.parse({
        buffer,
        password: MNY_FIXTURES.money2008Pwd.password,
        userDefaultCurrency: "CAD",
      });

      const reparsed = service.parse({
        buffer,
        alreadyDecrypted: true,
        userDefaultCurrency: "CAD",
      });

      expect(reparsed.passwordProtected).toBe(true);
      expect(reparsed.accounts.accounts).toHaveLength(
        first.accounts.accounts.length,
      );
      expect(reparsed.expectedBalances).toEqual(first.expectedBalances);
    });

    it("tells a wrong password apart from a missing one", () => {
      expect(() =>
        service.parse({
          buffer: readMnyFixture("money2008Pwd"),
          password: "not-the-password",
          userDefaultCurrency: "CAD",
        }),
      ).toThrow(expect.objectContaining({ code: "mnyPasswordIncorrect" }));
    });

    it("opens an unprotected file that still carries crypt-check bytes", () => {
      const parsed = service.parse({
        buffer: readMnyFixture("money2008"),
        userDefaultCurrency: "CAD",
      });

      expect(parsed.passwordProtected).toBe(false);
    });
  });

  describe("options", () => {
    it("echoes the resolved options, filling server-side defaults", () => {
      const parsed = service.parse({
        buffer: readMnyFixture("money2008"),
        options: { wipeExistingData: true },
        userDefaultCurrency: "CAD",
      });

      expect(parsed.options.wipeExistingData).toBe(true);
      expect(parsed.options.referencedOnlyPayees).toBe(true);
    });

    it("honours an account exclusion, dropping the pair it belongs to", () => {
      const parsed = service.parse({
        buffer: readMnyFixture("money2008"),
        options: {
          accounts: [{ handle: 1, include: false, currencyOverride: null }],
        },
        userDefaultCurrency: "CAD",
      });

      expect(parsed.accounts.accounts).toEqual([]);
    });
  });
});

describe("buildPreview", () => {
  const service = new MnyParserService();

  function preview() {
    return buildPreview({
      parsed: service.parse({
        buffer: readMnyFixture("money2002"),
        userDefaultCurrency: "CAD",
        asOf: "2026-07-29",
      }),
      stagedFileId: "staged-1",
      filename: "money2002.mny",
      sizeBytes: 123456,
    });
  }

  it("carries the staged file identity the import call needs", () => {
    expect(preview()).toMatchObject({
      stagedFileId: "staged-1",
      filename: "money2002.mny",
      sizeBytes: 123456,
    });
  });

  it("reports the file's own base currency and era", () => {
    expect(preview()).toMatchObject({ baseCurrency: "GBP", era: "money2002" });
  });

  it("carries each account's net-worth exclusion so the wizard can badge it", () => {
    // money2002 holds the watch account ("Investments to Watch", fWatch true)
    // and a real investment pair; only the watch pair is excluded.
    const byName = new Map(
      preview().accounts.map((row) => [row.name, row.excludeFromNetWorth]),
    );

    expect(byName.get("Investments to Watch - Cash")).toBe(true);
    expect(byName.get("Investments to Watch - Brokerage")).toBe(true);
    expect(byName.get("None Investment - Cash")).toBe(false);
    expect(byName.get("None Investment - Brokerage")).toBe(false);
  });

  it("gives every account a review row with both balances", () => {
    const rows = preview().accounts;

    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(typeof row.openingBalance).toBe("number");
      expect(typeof row.finalBalance).toBe("number");
      expect(row.currencyCode).toMatch(/^[A-Z]{3}$/);
    }
  });

  it("shows referenced-versus-total counts for payees and categories", () => {
    const counts = preview().counts;

    expect(counts.categoriesInFile).toBeGreaterThan(counts.categoriesToCreate);
    expect(counts.accountsIncluded).toBeGreaterThan(0);
  });

  it("reports no tags for a file without classifications", () => {
    // No committed fixture defines a classification; the shape is pinned by
    // map-classifications.spec.ts over plain rows.
    const counts = preview().counts;

    expect(counts.tagsInFile).toBe(0);
    expect(counts.tagsToCreate).toBe(0);
  });

  it("surfaces the file's defaulted fields as a notice", () => {
    // money2002 has no CRNC.fHidden column.
    expect(preview().missingFields).toContain("CRNC.hidden");
  });

  it("carries no row data, only summaries", () => {
    const payload = JSON.stringify(preview());

    // 60 transactions and 86 securities must not appear in the payload.
    expect(payload).not.toContain("htrn");
    expect(payload.length).toBeLessThan(20000);
  });

  it("groups warnings by code rather than listing every occurrence", () => {
    for (const warning of preview().warnings) {
      expect(typeof warning.count).toBe("number");
      expect(warning.samples.length).toBeLessThanOrEqual(5);
    }
  });

  describe("bills", () => {
    /**
     * No committed fixture has a single `BILL` row (open question 12.3), so
     * the review step's bill list is driven from a mapped bill grafted onto a
     * real parse -- the same split the design's test strategy uses everywhere
     * the corpus falls short.
     */
    function bill(overrides: Partial<MappedBill> = {}): MappedBill {
      return {
        handle: 7,
        seriesKey: 7,
        status: 3,
        name: "Hydro One",
        // The first account of the money2002 parse, resolved below.
        accountKey: "",
        payeeHandle: null,
        categoryHandle: null,
        amount: -95.5,
        currencyCode: "GBP",
        frequency: FrequencyType.MONTHLY,
        approximate: false,
        nextDueDate: "2026-08-02",
        endDate: null,
        description: null,
        isTransfer: false,
        transferAccountKey: null,
        investment: null,
        splits: [],
        tagHandles: [],
        ...overrides,
      };
    }

    function previewWithBills(bills: MappedBill[]) {
      const parsed = service.parse({
        buffer: readMnyFixture("money2002"),
        userDefaultCurrency: "CAD",
        asOf: "2026-07-29",
      });
      const accountKey = parsed.accounts.accounts[0].key;

      return buildPreview({
        parsed: {
          ...parsed,
          bills: {
            bills: bills.map((entry) => ({ ...entry, accountKey })),
            seriesInFile: 4,
            skipped: 2,
            supported: true,
            warnings: [],
          },
        },
        stagedFileId: "staged-1",
        filename: "money2002.mny",
        sizeBytes: 123456,
      });
    }

    it("lists each candidate with the account name the user will recognize", () => {
      const preview = previewWithBills([bill()]);

      expect(preview.bills).toHaveLength(1);
      expect(preview.bills[0]).toMatchObject({
        handle: 7,
        name: "Hydro One",
        amount: -95.5,
        frequency: FrequencyType.MONTHLY,
        nextDueDate: "2026-08-02",
        isTransfer: false,
        isInvestment: false,
        splitCount: 0,
        // Carried untouched so a real file can pin what `st` means.
        status: 3,
      });
      expect(preview.bills[0].accountName).toBe(preview.accounts[0].name);
    });

    it("counts candidates against the file's raw bill rows", () => {
      const preview = previewWithBills([bill(), bill({ handle: 8 })]);

      expect(preview.counts.billsDetected).toBe(2);
      expect(preview.counts.billsSkipped).toBe(2);
    });

    it("flags a transfer, investment or split bill for the checkbox list", () => {
      const preview = previewWithBills([
        bill({
          handle: 9,
          isTransfer: true,
          transferAccountKey: "acct-2",
          approximate: true,
          investment: {
            action: "BUY" as never,
            securityHandle: 1,
            quantity: 1,
            price: 1,
            commission: 0,
          },
          splits: [
            {
              kind: "CATEGORY" as never,
              categoryHandle: 61,
              transferAccountKey: null,
              amount: -50,
              memo: null,
            },
          ],
        }),
      ]);

      expect(preview.bills[0]).toMatchObject({
        isTransfer: true,
        isInvestment: true,
        approximate: true,
        splitCount: 1,
      });
    });

    it("has an empty bill list for a file with no BILL table", () => {
      // money2002 itself: the table exists but holds no rows.
      expect(preview().bills).toEqual([]);
      expect(preview().counts.billsDetected).toBe(0);
    });
  });
});
