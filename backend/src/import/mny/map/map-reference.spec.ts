import {
  AccountSubType,
  AccountType,
} from "../../../accounts/entities/account.entity";
import {
  mnyAccount,
  mnyCategory,
  mnyCurrency,
  mnyDefaults,
  mnyPayee,
  referenceData,
} from "../__fixtures__/mny-row-builders";
import { MNY_ACCOUNT_TYPE } from "../model/mny-model";
import { summarizeWarnings } from "../model/mny-warnings";
import {
  DEFAULT_MNY_IMPORT_OPTIONS,
  resolveImportOptions,
} from "../model/mny-import-options";
import {
  currencyCodesByHandle,
  isDegeneratePayeeName,
  mapAccounts,
  mapCategories,
  mapPayees,
  mnyFileCurrencies,
  resolveBaseCurrency,
} from "./map-reference";

const USD = mnyCurrency({ handle: 10, isoCode: "USD" });
const GBP = mnyCurrency({ handle: 20, isoCode: "GBP", name: "British pound" });

describe("currencyCodesByHandle", () => {
  it("indexes usable ISO codes and upper-cases them", () => {
    const map = currencyCodesByHandle(
      referenceData({
        currencies: [USD, mnyCurrency({ handle: 30, isoCode: "cad" })],
      }),
    );

    expect(map.get(10)).toBe("USD");
    expect(map.get(30)).toBe("CAD");
  });

  it("drops rows with no handle or a non-ISO code", () => {
    const map = currencyCodesByHandle(
      referenceData({
        currencies: [
          mnyCurrency({ handle: null }),
          mnyCurrency({ handle: 40, isoCode: "" }),
          mnyCurrency({ handle: 50, isoCode: "EUROS" }),
        ],
      }),
    );

    expect(map.size).toBe(0);
  });

  it("reads Money 99's BRC as BRL when the row is named as the real", () => {
    const map = currencyCodesByHandle(
      referenceData({
        currencies: [
          mnyCurrency({ handle: 1, isoCode: "BRC", name: "Real brasileiro" }),
          mnyCurrency({ handle: 2, isoCode: "brc", name: "Brazilian Real" }),
        ],
      }),
    );

    expect([...map.values()]).toEqual(["BRL", "BRL"]);
  });

  it("keeps BRC for a row not named as the real", () => {
    // BRC was the cruzado's own code until 1989.
    const map = currencyCodesByHandle(
      referenceData({
        currencies: [
          mnyCurrency({ handle: 1, isoCode: "BRC", name: "Cruzado" }),
        ],
      }),
    );

    expect(map.get(1)).toBe("BRC");
  });
});

describe("resolveBaseCurrency", () => {
  it("names the real BRL when Money 99 makes it the file's default", () => {
    expect(
      resolveBaseCurrency(
        referenceData({
          currencies: [
            mnyCurrency({ handle: 5, isoCode: "BRC", name: "Real brasileiro" }),
          ],
          defaults: mnyDefaults({ defaultCurrency: 5 }),
        }),
        "USD",
      ),
    ).toBe("BRL");
  });

  it("takes the file's own default currency", () => {
    expect(
      resolveBaseCurrency(
        referenceData({
          currencies: [USD, GBP],
          defaults: mnyDefaults({ defaultCurrency: 20 }),
        }),
        "CAD",
      ),
    ).toBe("GBP");
  });

  it("falls back to the user's preference when the file has no default", () => {
    expect(
      resolveBaseCurrency(referenceData({ currencies: [USD] }), "cad"),
    ).toBe("CAD");
  });

  it("falls back when the default points at a currency the file lacks", () => {
    expect(
      resolveBaseCurrency(
        referenceData({
          currencies: [USD],
          defaults: mnyDefaults({ defaultCurrency: 999 }),
        }),
        "CAD",
      ),
    ).toBe("CAD");
  });
});

describe("mnyFileCurrencies", () => {
  it("names only the currencies the file states, with no default", () => {
    const currencies = mnyFileCurrencies(
      referenceData({
        currencies: [USD, GBP],
        defaults: mnyDefaults({ defaultCurrency: 20 }),
        accounts: [
          mnyAccount({ handle: 1, currency: 10 }),
          mnyAccount({ handle: 2, currency: null }),
          mnyAccount({ handle: 3, currency: 999 }),
        ],
      }),
    );

    expect(currencies.base).toBe("GBP");
    expect([...currencies.byAccountHandle]).toEqual([[1, "USD"]]);
    expect(mnyFileCurrencies(referenceData()).base).toBeNull();
  });
});

describe("mapAccounts", () => {
  const options = DEFAULT_MNY_IMPORT_OPTIONS;

  function withAccounts(accounts: Parameters<typeof mnyAccount>[0][]) {
    return referenceData({
      currencies: [USD, GBP],
      defaults: mnyDefaults({ defaultCurrency: 10 }),
      accounts: accounts.map((overrides) => mnyAccount(overrides)),
    });
  }

  describe("account types", () => {
    // Every `at` value in the Money format reference, and what Monize calls it.
    const cases: Array<[number, AccountType]> = [
      [MNY_ACCOUNT_TYPE.BANK, AccountType.CHEQUING],
      [MNY_ACCOUNT_TYPE.CREDIT_CARD, AccountType.CREDIT_CARD],
      [MNY_ACCOUNT_TYPE.CASH, AccountType.CASH],
      [MNY_ACCOUNT_TYPE.ASSET, AccountType.ASSET],
      [MNY_ACCOUNT_TYPE.LOAN, AccountType.LOAN],
      [MNY_ACCOUNT_TYPE.MORTGAGE, AccountType.MORTGAGE],
    ];

    it.each(cases)("maps at=%i to %s", (at, expected) => {
      const result = mapAccounts(
        withAccounts([{ handle: 1, type: at, name: "Account" }]),
        options,
        "USD",
        "msisam",
      );

      expect(result.accounts).toHaveLength(1);
      expect(result.accounts[0].accountType).toBe(expected);
      expect(result.accounts[0].accountSubType).toBeNull();
    });

    it("maps at=5 to a linked investment pair", () => {
      const result = mapAccounts(
        withAccounts([
          { handle: 1, type: MNY_ACCOUNT_TYPE.INVESTMENT, name: "TFSA" },
        ]),
        options,
        "USD",
        "msisam",
      );

      expect(result.accounts.map((a) => a.accountSubType)).toEqual([
        AccountSubType.INVESTMENT_CASH,
        AccountSubType.INVESTMENT_BROKERAGE,
      ]);
      expect(result.accounts.map((a) => a.name)).toEqual([
        "TFSA - Cash",
        "TFSA - Brokerage",
      ]);
      const [cash, brokerage] = result.accounts;
      expect(cash.linkedKey).toBe(brokerage.key);
      expect(brokerage.linkedKey).toBe(cash.key);
    });

    it("skips an unknown at code with a warning rather than guessing", () => {
      const result = mapAccounts(
        withAccounts([{ handle: 1, type: 99, name: "Mystery" }]),
        options,
        "USD",
        "msisam",
      );

      expect(result.accounts).toEqual([]);
      expect(result.skipped).toBe(1);
      expect(result.warnings).toEqual([
        { code: "unknownAccountType", subject: "Mystery", detail: "at=99" },
      ]);
    });

    it("skips a row with no handle", () => {
      const result = mapAccounts(
        withAccounts([{ handle: null, name: "Handleless" }]),
        options,
        "USD",
        "msisam",
      );

      expect(result.accounts).toEqual([]);
      expect(result.skipped).toBe(1);
    });
  });

  describe("investment pairing through hacctRel", () => {
    // The layout confirmed in money2002.mny: hacct 2 is at=5 pointing at
    // hacct 3, the at=0 cash companion, which points back.
    const paired = [
      {
        handle: 2,
        type: MNY_ACCOUNT_TYPE.INVESTMENT,
        name: "None Investment",
        relatedAccount: 3,
      },
      {
        handle: 3,
        type: MNY_ACCOUNT_TYPE.BANK,
        name: "None Investment (Cash)",
        relatedAccount: 2,
        openingBalance: 250,
      },
    ];

    it("does not also create the companion as a chequing account", () => {
      const result = mapAccounts(
        withAccounts(paired),
        options,
        "USD",
        "msisam",
      );

      expect(result.accounts).toHaveLength(2);
      expect(
        result.accounts.every((a) => a.accountType === AccountType.INVESTMENT),
      ).toBe(true);
    });

    it("routes each Money account's transactions to the right side", () => {
      const result = mapAccounts(
        withAccounts(paired),
        options,
        "USD",
        "msisam",
      );
      const [cash, brokerage] = result.accounts;

      expect(result.keyByHandle.get(3)).toBe(cash.key);
      expect(result.keyByHandle.get(2)).toBe(brokerage.key);
    });

    it("keeps the cash opening balance on the cash side", () => {
      const result = mapAccounts(
        withAccounts(paired),
        options,
        "USD",
        "msisam",
      );

      expect(result.accounts[0].openingBalance).toBe(250);
      expect(result.accounts[1].openingBalance).toBe(0);
    });

    it("synthesizes a cash side when the investment account has no companion", () => {
      const result = mapAccounts(
        withAccounts([
          {
            handle: 7,
            type: MNY_ACCOUNT_TYPE.INVESTMENT,
            name: "Watchlist",
            openingBalance: 40,
          },
        ]),
        options,
        "USD",
        "msisam",
      );

      expect(result.accounts[0].handle).toBeNull();
      expect(result.accounts[0].openingBalance).toBe(40);
      expect(result.keyByHandle.get(7)).toBe(result.accounts[1].key);
    });

    describe("a Money 97-99 account's opening value", () => {
      const money99 = (accounts: Parameters<typeof withAccounts>[0]) =>
        mapAccounts(withAccounts(accounts), options, "USD", "jet3");

      it("is not cash when the account has no companion, and is named", () => {
        const result = money99([
          {
            handle: 7,
            type: MNY_ACCOUNT_TYPE.INVESTMENT,
            name: "Shares",
            openingBalance: 1500,
          },
        ]);

        expect(result.accounts.map((a) => a.openingBalance)).toEqual([0, 0]);
        expect(result.warnings).toEqual([
          {
            code: "investmentOpeningValueNotImported",
            subject: "Shares: 1500 USD",
            detail: "amtOpen=1500",
          },
        ]);
        expect(summarizeWarnings(result.warnings)).toEqual([
          {
            code: "investmentOpeningValueNotImported",
            count: 1,
            samples: ["Shares: 1500 USD"],
            rows: [],
            rowsTruncated: false,
          },
        ]);
      });

      it("says nothing when there is none", () => {
        const result = money99([
          { handle: 7, type: MNY_ACCOUNT_TYPE.INVESTMENT, name: "Shares" },
        ]);

        expect(result.warnings).toEqual([]);
      });

      it("keeps the companion's own opening cash", () => {
        const result = money99(paired);

        expect(result.accounts[0].openingBalance).toBe(250);
        expect(result.warnings).toEqual([]);
      });
    });

    it("closes both sides when either Money row is closed", () => {
      const result = mapAccounts(
        withAccounts([
          { ...paired[0], closed: false },
          { ...paired[1], closed: true, closedOn: "2024-03-01" },
        ]),
        options,
        "USD",
        "msisam",
      );

      expect(result.accounts.map((a) => a.closed)).toEqual([true, true]);
      expect(result.accounts[0].closedDate).toBe("2024-03-01");
    });

    it("treats hacctRel pointing at another investment account as no companion", () => {
      const result = mapAccounts(
        withAccounts([
          {
            handle: 1,
            type: MNY_ACCOUNT_TYPE.INVESTMENT,
            name: "A",
            relatedAccount: 2,
          },
          {
            handle: 2,
            type: MNY_ACCOUNT_TYPE.INVESTMENT,
            name: "B",
            relatedAccount: 1,
          },
        ]),
        options,
        "USD",
        "msisam",
      );

      // Two investment accounts, so two pairs -- four Monize accounts.
      expect(result.accounts).toHaveLength(4);
    });
  });

  describe("currencies", () => {
    it("uses the account's own currency", () => {
      const result = mapAccounts(
        withAccounts([{ handle: 1, name: "UK", currency: 20 }]),
        options,
        "USD",
        "msisam",
      );

      expect(result.accounts[0].currencyCode).toBe("GBP");
      expect(result.currencyCodes).toEqual(
        expect.arrayContaining(["USD", "GBP"]),
      );
    });

    it("falls back to the base currency and warns on an unknown handle", () => {
      const result = mapAccounts(
        withAccounts([{ handle: 1, name: "Odd", currency: 555 }]),
        options,
        "USD",
        "msisam",
      );

      expect(result.accounts[0].currencyCode).toBe("USD");
      expect(result.warnings).toEqual([
        { code: "unknownCurrency", subject: "Odd", detail: "hcrnc=555" },
      ]);
    });

    it("applies a per-account override from the wizard", () => {
      const result = mapAccounts(
        withAccounts([{ handle: 1, name: "Reclassified", currency: 20 }]),
        resolveImportOptions({
          accounts: [{ handle: 1, include: true, currencyOverride: "cad" }],
        }),
        "USD",
        "msisam",
      );

      expect(result.accounts[0].currencyCode).toBe("CAD");
    });
  });

  describe("selection", () => {
    it("leaves out an unticked account", () => {
      const result = mapAccounts(
        withAccounts([
          { handle: 1, name: "Keep" },
          { handle: 2, name: "Drop" },
        ]),
        resolveImportOptions({
          accounts: [{ handle: 2, include: false, currencyOverride: null }],
        }),
        "USD",
        "msisam",
      );

      expect(result.accounts.map((a) => a.name)).toEqual(["Keep"]);
      expect(result.keyByHandle.has(2)).toBe(false);
      expect(result.skipped).toBe(1);
    });

    it("leaves out closed accounts when the option is off", () => {
      const result = mapAccounts(
        withAccounts([
          { handle: 1, name: "Open" },
          { handle: 2, name: "Shut", closed: true },
        ]),
        resolveImportOptions({ importClosedAccounts: false }),
        "USD",
        "msisam",
      );

      expect(result.accounts.map((a) => a.name)).toEqual(["Open"]);
    });
  });

  describe("flags and details", () => {
    it("carries closed, favourite, comment and closed date through", () => {
      const result = mapAccounts(
        withAccounts([
          {
            handle: 1,
            name: "Old Savings",
            closed: true,
            closedOn: "2020-12-31",
            favourite: true,
            comment: "Closed when we moved",
          },
        ]),
        options,
        "USD",
        "msisam",
      );

      expect(result.accounts[0]).toMatchObject({
        closed: true,
        closedDate: "2020-12-31",
        favourite: true,
        description: "Closed when we moved",
      });
    });

    it("excludes a watch account from net worth, on both sides of its pair", () => {
      // Money's "Investments to Watch" (`fWatch`) tracks quotes, never money,
      // so importing it into net worth would count phantom value.
      const result = mapAccounts(
        withAccounts([
          {
            handle: 1,
            type: MNY_ACCOUNT_TYPE.INVESTMENT,
            name: "Investments to Watch",
            watch: true,
          },
          { handle: 2, name: "Chequing" },
        ]),
        options,
        "USD",
        "msisam",
      );

      expect(
        result.accounts.map((a) => [a.name, a.excludeFromNetWorth]),
      ).toEqual([
        ["Investments to Watch - Cash", true],
        ["Investments to Watch - Brokerage", true],
        ["Chequing", false],
      ]);
    });

    it("excludes the pair when only the cash companion carries the watch flag", () => {
      const result = mapAccounts(
        withAccounts([
          {
            handle: 2,
            type: MNY_ACCOUNT_TYPE.INVESTMENT,
            name: "Watchlist",
            relatedAccount: 3,
          },
          {
            handle: 3,
            type: MNY_ACCOUNT_TYPE.BANK,
            name: "Watchlist (Cash)",
            relatedAccount: 2,
            watch: true,
          },
        ]),
        options,
        "USD",
        "msisam",
      );

      expect(result.accounts.map((a) => a.excludeFromNetWorth)).toEqual([
        true,
        true,
      ]);
    });

    it("does not treat a name prefix as a closure signal", () => {
      // PR #192 read a 'z ' prefix as "closed"; that was one user's filing
      // convention, not a Money semantic.
      const result = mapAccounts(
        withAccounts([{ handle: 1, name: "z Old Account", closed: false }]),
        options,
        "USD",
        "msisam",
      );

      expect(result.accounts[0].closed).toBe(false);
      expect(result.accounts[0].name).toBe("z Old Account");
    });

    it("keeps a credit limit only where the account type has one", () => {
      const result = mapAccounts(
        withAccounts([
          {
            handle: 1,
            type: MNY_ACCOUNT_TYPE.CREDIT_CARD,
            name: "Visa",
            creditLimit: 5000,
          },
          {
            handle: 2,
            type: MNY_ACCOUNT_TYPE.BANK,
            name: "Chequing",
            creditLimit: 5000,
          },
        ]),
        options,
        "USD",
        "msisam",
      );

      expect(result.accounts[0].creditLimit).toBe(5000);
      expect(result.accounts[1].creditLimit).toBeNull();
    });

    it("de-duplicates names case-insensitively and warns", () => {
      const result = mapAccounts(
        withAccounts([
          { handle: 1, name: "Savings" },
          { handle: 2, name: "savings" },
          { handle: 3, name: "SAVINGS" },
        ]),
        options,
        "USD",
        "msisam",
      );

      expect(result.accounts.map((a) => a.name)).toEqual([
        "Savings",
        "savings (2)",
        "SAVINGS (3)",
      ]);
      expect(result.warnings.map((w) => w.code)).toEqual([
        "duplicateAccountName",
        "duplicateAccountName",
      ]);
    });

    it("gives a nameless account a placeholder rather than an empty name", () => {
      const result = mapAccounts(
        withAccounts([{ handle: 1, name: "   " }]),
        options,
        "USD",
        "msisam",
      );

      expect(result.accounts[0].name).toBe("Account");
    });
  });
});

describe("mapCategories", () => {
  // Money's real shape, from the fixtures: two level-0 roots, user categories
  // hanging off them.
  const EXPENSE_ROOT = mnyCategory({
    handle: 131,
    name: "EXPENSE",
    level: 0,
    parent: null,
    categoryType: -1,
  });
  const INCOME_ROOT = mnyCategory({
    handle: 130,
    name: "INCOME",
    level: 0,
    parent: null,
    categoryType: -1,
  });

  function tree(categories: ReturnType<typeof mnyCategory>[]) {
    return referenceData({
      categories: [INCOME_ROOT, EXPENSE_ROOT, ...categories].sort(
        (a, b) => a.level - b.level,
      ),
    });
  }

  it("drops Money's own INCOME and EXPENSE roots", () => {
    const result = mapCategories(tree([]), null);

    expect(result.categories).toEqual([]);
  });

  it("maps a level-1 category to a Monize top-level category", () => {
    const result = mapCategories(
      tree([
        mnyCategory({ handle: 200, name: "Utilities", level: 1, parent: 131 }),
      ]),
      null,
    );

    expect(result.categories).toEqual([
      {
        handle: 200,
        parentName: null,
        name: "Utilities",
        fullName: "Utilities",
        isIncome: false,
      },
    ]);
  });

  it("maps a level-2 category to a child of its level-1 ancestor", () => {
    const result = mapCategories(
      tree([
        mnyCategory({ handle: 200, name: "Utilities", level: 1, parent: 131 }),
        mnyCategory({ handle: 201, name: "Gas", level: 2, parent: 200 }),
      ]),
      null,
    );

    expect(result.byHandle.get(201)).toEqual({
      handle: 201,
      parentName: "Utilities",
      name: "Gas",
      fullName: "Utilities:Gas",
      isIncome: false,
    });
  });

  it("flattens a tree deeper than two levels into a colon-joined child", () => {
    const result = mapCategories(
      tree([
        mnyCategory({ handle: 200, name: "Utilities", level: 1, parent: 131 }),
        mnyCategory({ handle: 201, name: "Gas", level: 2, parent: 200 }),
        mnyCategory({ handle: 202, name: "Winter", level: 3, parent: 201 }),
        mnyCategory({ handle: 203, name: "Peak", level: 4, parent: 202 }),
      ]),
      null,
    );

    expect(result.byHandle.get(202)).toMatchObject({
      parentName: "Utilities",
      name: "Gas:Winter",
    });
    expect(result.byHandle.get(203)).toMatchObject({
      parentName: "Utilities",
      name: "Gas:Winter:Peak",
    });
    expect(
      result.warnings.filter((w) => w.code === "categoryFlattened"),
    ).toHaveLength(2);
  });

  it("keeps two flattened subcategories distinct instead of merging them", () => {
    const result = mapCategories(
      tree([
        mnyCategory({ handle: 200, name: "Auto", level: 1, parent: 131 }),
        mnyCategory({ handle: 201, name: "Car A", level: 2, parent: 200 }),
        mnyCategory({ handle: 202, name: "Car B", level: 2, parent: 200 }),
        mnyCategory({ handle: 203, name: "Fuel", level: 3, parent: 201 }),
        mnyCategory({ handle: 204, name: "Fuel", level: 3, parent: 202 }),
      ]),
      null,
    );

    expect(result.byHandle.get(203)!.fullName).toBe("Auto:Car A:Fuel");
    expect(result.byHandle.get(204)!.fullName).toBe("Auto:Car B:Fuel");
  });

  describe("income classification", () => {
    it("files each category by its root, which its typed categories decide", () => {
      const result = mapCategories(
        tree([
          mnyCategory({
            handle: 300,
            name: "Salary",
            level: 1,
            parent: 130,
            categoryType: 2,
          }),
          mnyCategory({
            handle: 301,
            name: "Bonus",
            level: 1,
            parent: 130,
            categoryType: 3,
          }),
          mnyCategory({
            handle: 302,
            name: "Rent",
            level: 1,
            parent: 131,
            categoryType: 1,
          }),
        ]),
        null,
      );

      expect(result.byHandle.get(300)!.isIncome).toBe(true);
      expect(result.byHandle.get(301)!.isIncome).toBe(true);
      expect(result.byHandle.get(302)!.isIncome).toBe(false);
      expect(result.warnings).toEqual([]);
    });

    it("settles untyped roots by the income root's name and says so", () => {
      const result = mapCategories(
        tree([
          mnyCategory({
            handle: 300,
            name: "Odd Income",
            level: 1,
            parent: 130,
            categoryType: 77,
          }),
          mnyCategory({
            handle: 301,
            name: "Odd Expense",
            level: 1,
            parent: 131,
            categoryType: 77,
          }),
        ]),
        null,
      );

      expect(result.byHandle.get(300)!.isIncome).toBe(true);
      expect(result.byHandle.get(301)!.isIncome).toBe(false);
      expect(
        result.warnings.filter((w) => w.code === "categoryTypeInferred"),
      ).toHaveLength(2);
    });
  });

  describe("a German file's roots (issue #2975)", () => {
    // The tree German Money 2000 seeds: roots named EINNAHMEN / AUSGABEN, an
    // interest category with no type of its own, and insurance filed under
    // Ausgaben with an income type.
    const germanTree = () =>
      referenceData({
        categories: [
          mnyCategory({
            handle: 131,
            name: "AUSGABEN",
            level: 0,
            parent: null,
            categoryType: -1,
          }),
          mnyCategory({
            handle: 130,
            name: "EINNAHMEN",
            level: 0,
            parent: null,
            categoryType: -1,
          }),
          mnyCategory({
            handle: 132,
            name: "Eink. aus Kap.-Anlagen",
            level: 1,
            parent: 130,
            categoryType: 3,
          }),
          mnyCategory({
            handle: 204,
            name: "Versicherung",
            level: 1,
            parent: 131,
            categoryType: 3,
          }),
          mnyCategory({
            handle: 259,
            name: "Wohnung",
            level: 1,
            parent: 131,
            categoryType: 0,
          }),
          mnyCategory({
            handle: 264,
            name: "Versicherungen",
            level: 1,
            parent: 131,
            categoryType: 0,
          }),
          mnyCategory({
            handle: 256,
            name: "Zins",
            level: 2,
            parent: 132,
            categoryType: -1,
          }),
        ],
      });

    it("files an untyped category under Einnahmen as income", () => {
      const result = mapCategories(germanTree(), null);

      expect(result.byHandle.get(256)).toMatchObject({
        fullName: "Eink. aus Kap.-Anlagen:Zins",
        isIncome: true,
      });
      expect(
        result.warnings.filter((w) => w.code === "categoryTypeInferred"),
      ).toEqual([
        { code: "categoryTypeInferred", subject: "Zins", detail: "lType=-1" },
      ]);
    });

    it("files a category by the root it hangs from, not a stray lType, and says so", () => {
      const result = mapCategories(germanTree(), null);

      expect(result.byHandle.get(204)!.isIncome).toBe(false);
      expect(result.byHandle.get(132)!.isIncome).toBe(true);
      expect(
        result.warnings.filter((w) => w.code === "categoryTypeOverridden"),
      ).toEqual([
        {
          code: "categoryTypeOverridden",
          subject: "Versicherung",
          detail: "lType=3",
        },
      ]);
    });

    it("says so when an implied parent's own type is overruled too", () => {
      // Only a subcategory of Versicherung is referenced, so Versicherung is
      // brought in as its parent: it is still overruled by Ausgaben.
      const base = germanTree();
      const result = mapCategories(
        {
          ...base,
          categories: [
            ...base.categories,
            mnyCategory({
              handle: 205,
              name: "Haftpflicht",
              level: 2,
              parent: 204,
              categoryType: 0,
            }),
          ],
        },
        new Set([205]),
      );

      expect(
        result.categories.find((c) => c.fullName === "Versicherung"),
      ).toMatchObject({ isIncome: false });
      expect(
        result.warnings.filter((w) => w.code === "categoryTypeOverridden"),
      ).toEqual([
        {
          code: "categoryTypeOverridden",
          subject: "Versicherung",
          detail: "lType=3",
        },
      ]);
    });

    it("gives an implied parent under Einnahmen the income flag", () => {
      const result = mapCategories(germanTree(), new Set([256]));

      expect(
        result.categories.find((c) => c.fullName === "Eink. aus Kap.-Anlagen"),
      ).toMatchObject({ isIncome: true });
    });
  });

  describe("a root its typed categories leave open", () => {
    const root = (handle: number, name: string) =>
      mnyCategory({ handle, name, level: 0, parent: null, categoryType: -1 });
    const child = (handle: number, parent: number, categoryType: number) =>
      mnyCategory({
        handle,
        name: `C${handle}`,
        level: 1,
        parent,
        categoryType,
      });
    const incomeOf = (
      categories: ReturnType<typeof mnyCategory>[],
      handles: number[],
    ) => {
      const result = mapCategories(referenceData({ categories }), null);
      return handles.map((handle) => result.byHandle.get(handle)!.isIncome);
    };

    it("is settled by a localised income root's name", () => {
      // German and Spanish files whose income categories carry no type.
      expect(
        incomeOf(
          [
            root(1, "EINNAHMEN"),
            root(2, "AUSGABEN"),
            child(10, 1, -1),
            child(20, 2, -1),
          ],
          [10, 20],
        ),
      ).toEqual([true, false]);
      expect(
        incomeOf(
          [root(1, "INGRESOS"), root(2, "GASTOS"), child(10, 1, -1)],
          [10],
        ),
      ).toEqual([true]);
    });

    it("is the opposite of the other root when that one is decided", () => {
      // A French file: no name to go on, but DÉPENSES is plainly expense.
      expect(
        incomeOf(
          [
            root(1, "REVENUS"),
            root(2, "DÉPENSES"),
            child(10, 1, -1),
            child(20, 2, 0),
            child(21, 2, 1),
          ],
          [10, 20],
        ),
      ).toEqual([true, false]);
    });

    it("is not turned by a lone crossover among untyped categories", () => {
      // One income-typed category in an expense root of untyped ones: a
      // single vote decides nothing, so the root is the opposite of INCOME.
      const categories = [
        root(1, "INCOME"),
        root(2, "EXPENSE"),
        child(10, 1, 2),
        child(11, 1, 3),
        child(20, 2, 3),
        child(21, 2, -1),
        child(22, 2, -1),
      ];

      expect(incomeOf(categories, [20, 21, 22])).toEqual([false, false, false]);
    });

    it("is settled by Money's root handle when its name is not known", () => {
      // A French file whose categories carry no type: neither name is
      // listed, but Money's income root is hcat 130 in every file measured.
      expect(
        incomeOf(
          [
            root(130, "REVENUS"),
            root(131, "DÉPENSES"),
            child(10, 130, -1),
            child(20, 131, -1),
          ],
          [10, 20],
        ),
      ).toEqual([true, false]);
    });

    it("lets the handles decide when the votes put both roots on one side", () => {
      // An expense root pruned to two income-typed crossovers votes income,
      // as the income root does; Money has one root of each.
      const categories = [
        root(130, "EINNAHMEN"),
        root(131, "AUSGABEN"),
        child(10, 130, 2),
        child(11, 130, 3),
        child(20, 131, 3),
        child(21, 131, 3),
        child(22, 131, -1),
      ];

      expect(incomeOf(categories, [10, 20, 22])).toEqual([true, false, false]);
    });

    it("decides neither root when both land on one side and the handles cannot say", () => {
      const categories = [
        root(1, "REVENUS"),
        root(2, "DÉPENSES"),
        child(10, 1, 2),
        child(11, 1, 3),
        child(20, 2, 3),
        child(21, 2, 3),
        child(22, 2, 0),
      ];

      // Each category's own type answers.
      expect(incomeOf(categories, [10, 20, 22])).toEqual([true, true, false]);
    });

    it("leaves each category its own type when no root can be decided", () => {
      expect(
        incomeOf(
          [
            root(1, "REVENUS"),
            root(2, "DÉPENSES"),
            child(10, 1, 3),
            child(20, 2, 0),
          ],
          [10, 20],
        ),
      ).toEqual([true, false]);
    });
  });

  describe("referenced-only filtering", () => {
    const withThree = () =>
      tree([
        mnyCategory({ handle: 200, name: "Utilities", level: 1, parent: 131 }),
        mnyCategory({ handle: 201, name: "Gas", level: 2, parent: 200 }),
        mnyCategory({ handle: 202, name: "Never Used", level: 1, parent: 131 }),
      ]);

    it("imports the whole tree when no filter is given", () => {
      expect(mapCategories(withThree(), null).categories).toHaveLength(3);
    });

    it("leaves out categories no transaction references", () => {
      const result = mapCategories(withThree(), new Set([201]));

      expect(result.categories.map((c) => c.fullName)).toEqual([
        "Utilities",
        "Utilities:Gas",
      ]);
      expect(result.skipped).toBe(2);
    });

    it("brings in an unreferenced parent so the child is not orphaned", () => {
      const result = mapCategories(withThree(), new Set([201]));
      const parent = result.categories.find((c) => c.fullName === "Utilities");

      expect(parent).toMatchObject({ handle: 200, isIncome: false });
    });

    it("gives an implied income parent the right income flag", () => {
      const result = mapCategories(
        tree([
          mnyCategory({
            handle: 300,
            name: "Investments",
            level: 1,
            parent: 130,
            categoryType: 2,
          }),
          mnyCategory({
            handle: 301,
            name: "Dividends",
            level: 2,
            parent: 300,
            categoryType: 2,
          }),
        ]),
        new Set([301]),
      );

      expect(
        result.categories.find((c) => c.fullName === "Investments")!.isIncome,
      ).toBe(true);
    });
  });

  it("leaves a classification's items to the tag mapper, whatever the filter says", () => {
    // Items share the CAT table (`hct` != 0). The maintainer's file has one at
    // level 0 with no parent; a nested item at level 1 would otherwise map to
    // a top-level category named after it.
    const result = mapCategories(
      tree([
        mnyCategory({ handle: 200, name: "Utilities", level: 1, parent: 131 }),
        mnyCategory({
          handle: 552,
          name: "20 Spring Apartment",
          level: 0,
          parent: null,
          classification: 1,
          categoryType: -1,
        }),
        mnyCategory({
          handle: 553,
          name: "Kitchen",
          level: 1,
          parent: 552,
          classification: 1,
          categoryType: -1,
        }),
      ]),
      null,
    );

    expect(result.categories.map((c) => c.fullName)).toEqual(["Utilities"]);
    expect(result.warnings).toEqual([]);
  });

  it("orders parents before children so the writer can create in order", () => {
    const result = mapCategories(
      tree([
        mnyCategory({ handle: 201, name: "Gas", level: 2, parent: 200 }),
        mnyCategory({ handle: 200, name: "Utilities", level: 1, parent: 131 }),
      ]),
      null,
    );

    const parentIndex = result.categories.findIndex(
      (c) => c.parentName === null,
    );
    const childIndex = result.categories.findIndex(
      (c) => c.parentName !== null,
    );
    expect(parentIndex).toBeLessThan(childIndex);
  });

  it("skips a blank name and a handleless row", () => {
    const result = mapCategories(
      tree([
        mnyCategory({ handle: 200, name: "   ", level: 1, parent: 131 }),
        mnyCategory({ handle: null, name: "Nameless", level: 1, parent: 131 }),
      ]),
      null,
    );

    expect(result.categories).toEqual([]);
    expect(result.skipped).toBe(1);
  });

  it("does not spin on a cyclic parent chain", () => {
    const result = mapCategories(
      referenceData({
        categories: [
          mnyCategory({ handle: 1, name: "A", level: 1, parent: 2 }),
          mnyCategory({ handle: 2, name: "B", level: 1, parent: 1 }),
        ],
      }),
      null,
    );

    expect(result.categories.length).toBeGreaterThan(0);
  });
});

describe("isDegeneratePayeeName", () => {
  it.each(["#", "*", "", "   ", "--", "..", "_", " # "])(
    "treats %p as junk",
    (name) => {
      expect(isDegeneratePayeeName(name)).toBe(true);
    },
  );

  it.each(["Costco", "7-Eleven", "A.B. Store", "#1 Diner"])(
    "treats %p as a real payee",
    (name) => {
      expect(isDegeneratePayeeName(name)).toBe(false);
    },
  );
});

describe("mapPayees", () => {
  it("skips Money's degenerate rows whatever the filter says", () => {
    const result = mapPayees(
      [
        mnyPayee({ handle: 1, name: "#" }),
        mnyPayee({ handle: 2, name: "*" }),
        mnyPayee({ handle: 3, name: "  " }),
        mnyPayee({ handle: 4, name: "Costco" }),
      ],
      null,
    );

    expect(result.payees.map((p) => p.name)).toEqual(["Costco"]);
    expect(result.skipped).toBe(3);
    expect(
      result.warnings.filter((w) => w.code === "degeneratePayeeSkipped"),
    ).toHaveLength(3);
  });

  it("reports a blank name legibly in the warning", () => {
    const result = mapPayees([mnyPayee({ handle: 1, name: "   " })], null);

    expect(result.warnings[0].subject).toBe("(blank)");
  });

  it("imports only referenced payees when asked", () => {
    const result = mapPayees(
      [
        mnyPayee({ handle: 1, name: "Used" }),
        mnyPayee({ handle: 2, name: "Unused" }),
      ],
      new Set([1]),
    );

    expect(result.payees.map((p) => p.name)).toEqual(["Used"]);
    expect(result.skipped).toBe(1);
  });

  it("collapses names that differ only in case, mapping both handles", () => {
    const result = mapPayees(
      [
        mnyPayee({ handle: 1, name: "Costco" }),
        mnyPayee({ handle: 2, name: "COSTCO" }),
      ],
      null,
    );

    expect(result.payees).toHaveLength(1);
    expect(result.nameByHandle.get(1)).toBe("Costco");
    expect(result.nameByHandle.get(2)).toBe("COSTCO");
  });

  it("trims surrounding whitespace", () => {
    const result = mapPayees(
      [mnyPayee({ handle: 1, name: "  Costco " })],
      null,
    );

    expect(result.payees[0].name).toBe("Costco");
  });

  describe("abbreviations (PAY.szAls)", () => {
    it("strips angle brackets as a form would, so the writer checks the stored spelling", () => {
      const result = mapPayees(
        [
          mnyPayee({ handle: 1, name: "Home Depot", abbreviation: "<h>d" }),
          mnyPayee({ handle: 2, name: "Costco", abbreviation: "<>" }),
        ],
        null,
      );

      expect(result.payees).toEqual([
        { handle: 1, name: "Home Depot", abbreviations: ["hd"] },
        { handle: 2, name: "Costco" },
      ]);
    });

    it("splits a szAls holding a comma into codes, as the payee form would", () => {
      const result = mapPayees(
        [mnyPayee({ handle: 1, name: "Home Depot", abbreviation: "H,D" })],
        null,
      );

      expect(result.payees[0].abbreviations).toEqual(["H", "D"]);
    });

    it("warns for each code past ten when same-name payees pool theirs", () => {
      const result = mapPayees(
        Array.from({ length: 11 }, (_, i) =>
          mnyPayee({ handle: i + 1, name: "Shop", abbreviation: `s${i + 1}` }),
        ),
        null,
      );

      expect(result.payees[0].abbreviations).toHaveLength(10);
      expect(result.warnings).toEqual([
        {
          code: "payeeAbbreviationLimit",
          subject: "Shop",
          detail: "szAls=s11",
        },
      ]);
    });

    it("carries a payee's abbreviation, and leaves a payee without one alone", () => {
      const result = mapPayees(
        [
          mnyPayee({ handle: 1, name: "Home Depot", abbreviation: "HD" }),
          mnyPayee({ handle: 2, name: "Costco" }),
        ],
        null,
      );

      expect(result.payees).toEqual([
        { handle: 1, name: "Home Depot", abbreviations: ["HD"] },
        { handle: 2, name: "Costco" },
      ]);
      expect(result.warnings).toEqual([]);
    });

    it("keeps a code two payees share on the lowest hpay, warning for the other", () => {
      const result = mapPayees(
        [
          mnyPayee({ handle: 9, name: "Hardware Hut", abbreviation: "hd" }),
          mnyPayee({ handle: 3, name: "Home Depot", abbreviation: "HD" }),
        ],
        null,
      );

      const byName = new Map(result.payees.map((p) => [p.name, p]));
      expect(byName.get("Home Depot")?.abbreviations).toEqual(["HD"]);
      expect(byName.get("Hardware Hut")?.abbreviations).toBeUndefined();
      expect(result.warnings).toEqual([
        {
          code: "duplicatePayeeAbbreviation",
          subject: "Hardware Hut",
          detail: "szAls=hd, kept on Home Depot",
        },
      ]);
    });

    it("pools the codes of payees that become one, without a warning for a repeat", () => {
      const result = mapPayees(
        [
          mnyPayee({ handle: 1, name: "Costco", abbreviation: "co" }),
          mnyPayee({ handle: 2, name: "COSTCO", abbreviation: "cw" }),
          mnyPayee({ handle: 3, name: "costco", abbreviation: "CO" }),
        ],
        null,
      );

      expect(result.payees).toEqual([
        { handle: 1, name: "Costco", abbreviations: ["co", "cw"] },
      ]);
      expect(result.warnings).toEqual([]);
    });

    it("drops a code longer than 20 characters with a warning", () => {
      const result = mapPayees(
        [mnyPayee({ handle: 1, name: "Costco", abbreviation: "x".repeat(21) })],
        null,
      );

      expect(result.payees[0].abbreviations).toBeUndefined();
      expect(result.warnings[0]).toMatchObject({
        code: "payeeAbbreviationTooLong",
        subject: "Costco",
      });
    });

    it("drops the codes of payees that are not imported", () => {
      const result = mapPayees(
        [
          mnyPayee({ handle: 1, name: "#", abbreviation: "x" }),
          mnyPayee({ handle: 2, name: "Unused", abbreviation: "un" }),
          mnyPayee({ handle: 3, name: "Used", abbreviation: "un" }),
        ],
        new Set([3]),
      );

      expect(result.payees).toEqual([
        { handle: 3, name: "Used", abbreviations: ["un"] },
      ]);
      expect(
        result.warnings.some((w) => w.code === "duplicatePayeeAbbreviation"),
      ).toBe(false);
    });
  });

  it("skips a handleless row", () => {
    const result = mapPayees([mnyPayee({ handle: null, name: "Ghost" })], null);

    expect(result.payees).toEqual([]);
    expect(result.skipped).toBe(1);
  });
});
