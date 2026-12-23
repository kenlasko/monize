import { SUPPORTED_LOCALE_CODES } from "../i18n/config";
import { DEMO_CLEAR_TABLES } from "./demo-clear";
import { Logger } from "@nestjs/common";
import { Test, TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";
import { DemoSeedService } from "./demo-seed.service";
import { SeedService } from "./seed.service";
import { FaviconService } from "../common/favicon/favicon.service";
import { demoAccounts } from "./demo-seed-data/accounts";
import { demoCategories } from "./demo-seed-data/categories";
import { demoSharedGroups } from "./demo-seed-data/shared-expenses";
import { demoWarranties } from "./demo-seed-data/warranties";
import { demoInstitutions } from "./demo-seed-data/institutions";
import { demoPayees, DemoPayee } from "./demo-seed-data/payees";
import { demoScheduledTransactions } from "./demo-seed-data/scheduled";
import { demoSecurities } from "./demo-seed-data/securities";
import { demoReports } from "./demo-seed-data/reports";
import { demoTags } from "./demo-seed-data/tags";
import { demoRules } from "./demo-seed-data/rules";
import { createScopedDbMocks } from "../test-helpers/scoped-db-testing";
import { InvestmentTransactionCharge } from "../securities/entities/investment-transaction-charge.entity";
import { ExchangeRateService } from "../currencies/exchange-rate.service";
import { BudgetsService } from "../budgets/budgets.service";
import { BudgetPeriodService } from "../budgets/budget-period.service";
import { demoBudget } from "./demo-seed-data/budgets";

jest.mock("../common/db/scoped-db", () =>
  jest.requireActual("../test-helpers/scoped-db-testing").scopedDbMockModule(),
);

/**
 * What PostgreSQL answers the demo coin's upsert (`RETURNING kind`) on a
 * database with no BTC row, or a CRYPTO one: the coin. A FIAT BTC answers no
 * row; the case that needs it says so.
 */
const coinUpsert = () => Promise.resolve([{ kind: "CRYPTO" }]);

describe("DemoSeedService", () => {
  let service: DemoSeedService;
  let dataSource: Record<string, jest.Mock>;
  let seedService: Record<string, jest.Mock>;
  let logoService: Record<string, jest.Mock>;
  let exchangeRates: { storeRateSeries: jest.Mock };
  let budgetsService: { findOne: jest.Mock };
  let budgetPeriods: {
    createPeriodForBudget: jest.Mock;
    closePeriod: jest.Mock;
  };
  let chargeRepository: Record<string, jest.Mock>;

  /**
   * A category insert's row, with an id that names the category: the name is
   * the second parameter of a parent's insert and the third of a child's.
   */
  const categoryRow = (sql: string, params: unknown[]) => [
    {
      id: `category-${String(sql.includes("parent_id") ? params[2] : params[1])}`,
    },
  ];

  beforeEach(async () => {
    chargeRepository = {
      delete: jest.fn().mockResolvedValue({ affected: 0 }),
      insert: jest.fn().mockResolvedValue({}),
    };
    const scoped = createScopedDbMocks([
      // The fee line each seeded BUY is written with (INV-CHARGE-001).
      [InvestmentTransactionCharge, chargeRepository],
    ]);
    scoped.dataSource.query = scoped.manager.query;
    dataSource = scoped.dataSource as unknown as Record<string, jest.Mock>;

    seedService = {
      seedAll: jest.fn().mockResolvedValue(undefined),
    };

    logoService = {
      fetchFavicon: jest.fn().mockResolvedValue(null),
    };

    exchangeRates = { storeRateSeries: jest.fn().mockResolvedValue(0) };
    budgetsService = {
      findOne: jest.fn((_userId: string, id: string) =>
        Promise.resolve({ id, categories: [] }),
      ),
    };
    budgetPeriods = {
      createPeriodForBudget: jest.fn().mockResolvedValue({}),
      closePeriod: jest.fn().mockResolvedValue({}),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        DemoSeedService,
        { provide: DataSource, useValue: dataSource },
        { provide: SeedService, useValue: seedService },
        { provide: FaviconService, useValue: logoService },
        { provide: ExchangeRateService, useValue: exchangeRates },
        { provide: BudgetsService, useValue: budgetsService },
        { provide: BudgetPeriodService, useValue: budgetPeriods },
      ],
    }).compile();

    service = module.get<DemoSeedService>(DemoSeedService);

    // Suppress console.log during tests
    jest.spyOn(console, "log").mockImplementation(() => {});
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe("seedAll()", () => {
    beforeEach(() => {
      dataSource.query.mockImplementation((sql: string) => {
        if (sql.includes("INSERT INTO currencies")) return coinUpsert();
        if (sql.includes("SELECT id FROM users")) {
          return Promise.resolve([{ id: "demo-user-id" }]);
        }
        if (sql.includes("RETURNING id")) {
          return Promise.resolve([{ id: "generated-uuid" }]);
        }
        if (sql.includes("COALESCE(SUM")) {
          return Promise.resolve([{ total: "0" }]);
        }
        return Promise.resolve([]);
      });
    });

    it("calls seedService.seedAll() first for currencies and base data", async () => {
      await service.seedAll();
      expect(seedService.seedAll).toHaveBeenCalledTimes(1);
    });

    it("looks up the demo user after base seeding", async () => {
      await service.seedAll();

      const userLookup = dataSource.query.mock.calls.find(
        (call: string[]) =>
          call[0].includes("SELECT id FROM users") && call[0].includes("email"),
      );
      expect(userLookup).toBeDefined();
      expect(userLookup[1]).toContain("demo@monize.com");
    });

    it("throws if demo user is not found after base seeding", async () => {
      dataSource.query.mockImplementation((sql: string) => {
        if (sql.includes("INSERT INTO currencies")) return coinUpsert();
        if (sql.includes("SELECT id FROM users")) {
          return Promise.resolve([]);
        }
        return Promise.resolve([]);
      });

      await expect(service.seedAll()).rejects.toThrow(
        "Demo user not found after base seeding",
      );
    });

    it("deletes base seed data in FK-safe order before re-seeding", async () => {
      await service.seedAll();

      const deleteCalls = dataSource.query.mock.calls
        .filter((call: string[]) => call[0].includes("DELETE FROM"))
        .map((call: string[]) => call[0]);

      // The shared clear list runs: a table that a later feature owns is
      // wiped too, and the preferences row (the seed's last write target) is
      // the last to go.
      expect(deleteCalls.length).toBeGreaterThanOrEqual(
        DEMO_CLEAR_TABLES.length,
      );
      for (const [table] of DEMO_CLEAR_TABLES) {
        expect(
          deleteCalls.some((sql: string) => sql.includes(`FROM ${table} `)),
        ).toBe(true);
      }
      expect(deleteCalls[deleteCalls.length - 1]).toContain("user_preferences");
    });
  });

  describe("seedDemoData()", () => {
    beforeEach(() => {
      dataSource.query.mockImplementation((sql: string) => {
        if (sql.includes("INSERT INTO currencies")) return coinUpsert();
        if (sql.includes("RETURNING id")) {
          return Promise.resolve([{ id: `uuid-${Math.random()}` }]);
        }
        if (sql.includes("COALESCE(SUM")) {
          return Promise.resolve([{ total: "0" }]);
        }
        return Promise.resolve([]);
      });
    });

    it("seeds categories with both income and expense types", async () => {
      await service.seedDemoData("user-123");

      const categoryCalls = dataSource.query.mock.calls.filter(
        (call: string[]) => call[0].includes("INSERT INTO categories"),
      );

      // 4 income + 14 expense + 1 transfer parents, and their subcategories
      expect(categoryCalls.length).toBeGreaterThanOrEqual(40);

      // The type is the last parameter of every category insert.
      const typeOf = (call: (string | unknown[])[]) =>
        (call[1] as unknown[])[(call[1] as unknown[]).length - 1];
      expect(categoryCalls.filter((c) => typeOf(c) === "income")).toHaveLength(
        4,
      );
      expect(
        new Set(categoryCalls.map((c: (string | unknown[])[]) => typeOf(c))),
      ).toEqual(new Set(["income", "expense", "transfer"]));
    });

    it("links each shared entry that has a ledger row to that row", async () => {
      const ledgerIds = new Map<string, string>();
      const entryIds = new Map<string, string>();
      dataSource.query.mockImplementation((sql: string, params: unknown[]) => {
        if (sql.includes("INSERT INTO currencies")) return coinUpsert();
        if (sql.includes("COALESCE(SUM"))
          return Promise.resolve([{ total: "0" }]);
        if (!sql.includes("RETURNING id")) return Promise.resolve([]);
        const id = `uuid-${Math.random()}`;
        // The description of a ledger row is its entry's title.
        if (sql.includes("INSERT INTO transactions"))
          ledgerIds.set(String(params[8]), id);
        if (sql.includes("INSERT INTO shared_entries"))
          entryIds.set(String(params[3]), id);
        return Promise.resolve([{ id }]);
      });

      await service.seedDemoData("user-123");

      const links = (
        dataSource.query.mock.calls as Array<[string, unknown[]]>
      ).filter(([sql]) => sql.includes("INSERT INTO shared_transaction_links"));
      const titles = demoSharedGroups.flatMap((g) =>
        g.entries.filter((e) => e.ledger).map((e) => e.title),
      );
      expect(titles.length).toBeGreaterThan(0);
      expect(links.map(([, [, , entry, row]]) => [entry, row])).toEqual(
        titles.map((title) => [entryIds.get(title), ledgerIds.get(title)]),
      );
    });

    it("writes an icon on every category, subcategories included", async () => {
      await service.seedDemoData("user-123");

      const categoryCalls = (
        dataSource.query.mock.calls as Array<[string, unknown[]]>
      ).filter(([sql]) => sql.includes("INSERT INTO categories"));
      for (const [sql, params] of categoryCalls) {
        const icon = sql.includes("parent_id") ? params[3] : params[2];
        expect(icon).toEqual(expect.any(String));
      }
    });

    it("seeds the demo coin, then its BTC->CAD rates through the rate writer under the crypto slug", async () => {
      await service.seedDemoData("user-123");

      const coinInsert = dataSource.query.mock.calls.find(
        (call: (string | unknown[])[]) =>
          String(call[0]).includes("INSERT INTO currencies") &&
          (call[1] as unknown[])[0] === "BTC",
      );
      expect(coinInsert).toBeDefined();
      expect(exchangeRates.storeRateSeries).toHaveBeenCalledTimes(1);
      const [points, source] = exchangeRates.storeRateSeries.mock.calls[0];
      expect(source).toBe("yahoo_crypto");
      expect(points).toHaveLength(366);
      expect(points[0]).toMatchObject({ from: "BTC", to: "CAD" });
    });

    it("leaves out the wallet, its transactions and the coin's rates when BTC exists as FIAT, and seeds the rest", async () => {
      const warn = jest
        .spyOn(Logger.prototype, "warn")
        .mockImplementation(() => undefined);
      dataSource.query.mockImplementation((sql: string, params: unknown[]) => {
        // The conflict update's WHERE kind = 'CRYPTO' skipped a FIAT BTC.
        if (sql.includes("INSERT INTO currencies")) return Promise.resolve([]);
        if (sql.includes("INSERT INTO accounts")) {
          return Promise.resolve([{ id: `account-${params[2]}` }]);
        }
        if (sql.includes("RETURNING id")) {
          return Promise.resolve([{ id: `uuid-${Math.random()}` }]);
        }
        if (sql.includes("COALESCE(SUM")) {
          return Promise.resolve([{ total: "0" }]);
        }
        return Promise.resolve([]);
      });

      await service.seedDemoData("user-123");
      const calls = dataSource.query.mock.calls as Array<[string, unknown[]]>;

      const accountInserts = calls.filter(([sql]) =>
        sql.includes("INSERT INTO accounts"),
      );
      expect(accountInserts.length).toBeGreaterThan(0);
      expect(
        accountInserts.filter(([, params]) => params.includes("BTC")),
      ).toEqual([]);
      expect(
        calls.filter(
          ([sql, params]) =>
            sql.includes("INSERT INTO transactions") &&
            (params.includes("BTC") ||
              params.includes("Bought bitcoin") ||
              params.includes("Sold bitcoin")),
        ),
      ).toEqual([]);
      expect(
        calls.some(([sql]) => sql.includes("INSERT INTO transactions")),
      ).toBe(true);
      expect(exchangeRates.storeRateSeries).not.toHaveBeenCalled();
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining("BTC exists as a FIAT currency"),
      );
    });

    it("seeds an institution for each distinct demo institution", async () => {
      await service.seedDemoData("user-123");

      const institutionCalls = dataSource.query.mock.calls.filter(
        (call: string[]) => call[0].includes("INSERT INTO institutions"),
      );
      expect(institutionCalls.length).toBe(demoInstitutions.length);
    });

    it("links accounts to their institution via institution_id", async () => {
      // Return a stable id per institution insert so we can assert linkage.
      dataSource.query.mockImplementation((sql: string, params?: unknown[]) => {
        if (sql.includes("INSERT INTO currencies")) return coinUpsert();
        if (sql.includes("INSERT INTO institutions")) {
          return Promise.resolve([{ id: `inst-${params?.[1] as string}` }]);
        }
        if (sql.includes("RETURNING id")) {
          return Promise.resolve([{ id: `uuid-${Math.random()}` }]);
        }
        if (sql.includes("COALESCE(SUM")) {
          return Promise.resolve([{ total: "0" }]);
        }
        return Promise.resolve([]);
      });

      await service.seedDemoData("user-123");

      const accountInserts = dataSource.query.mock.calls.filter(
        (call: string[]) => call[0].includes("INSERT INTO accounts"),
      );
      // Every INSERT INTO accounts statement carries an institution_id column.
      for (const call of accountInserts) {
        expect(call[0]).toContain("institution_id");
      }
      // At least one account is linked to a seeded institution id.
      const linked = accountInserts.some((call: unknown[]) =>
        (call[1] as unknown[]).some(
          (p) => typeof p === "string" && p.startsWith("inst-"),
        ),
      );
      expect(linked).toBe(true);
    });

    it("seeds all demo accounts", async () => {
      await service.seedDemoData("user-123");

      const accountCalls = dataSource.query.mock.calls.filter(
        (call: string[]) => call[0].includes("INSERT INTO accounts"),
      );

      // Regular accounts + investment pairs (cash + brokerage each)
      const investmentPairCount = demoAccounts.filter(
        (a) => a.isInvestmentPair,
      ).length;
      const regularCount = demoAccounts.length - investmentPairCount;
      // Each pair creates 2 accounts (cash + brokerage)
      expect(accountCalls.length).toBe(regularCount + investmentPairCount * 2);
    });

    it("creates investment account pairs with bidirectional linking", async () => {
      await service.seedDemoData("user-123");

      // Look for the UPDATE that links cash to brokerage
      const linkUpdates = dataSource.query.mock.calls.filter((call: string[]) =>
        call[0].includes("UPDATE accounts SET linked_account_id"),
      );

      // One link-back per investment pair + 1 for mortgage term_end_date
      const investmentPairCount = demoAccounts.filter(
        (a) => a.isInvestmentPair,
      ).length;
      expect(linkUpdates.length).toBe(investmentPairCount);
    });

    it("creates investment cash accounts with INVESTMENT_CASH sub-type", async () => {
      await service.seedDemoData("user-123");

      const cashAccounts = dataSource.query.mock.calls.filter(
        (call: string[]) =>
          call[0].includes("INSERT INTO accounts") &&
          call[0].includes("INVESTMENT_CASH"),
      );

      const investmentPairCount = demoAccounts.filter(
        (a) => a.isInvestmentPair,
      ).length;
      expect(cashAccounts.length).toBe(investmentPairCount);
    });

    it("flags both halves of the RRSP pair tax-advantaged, so its contribution stays in the Tax Summary (CT-7)", async () => {
      await service.seedDemoData("user-123");

      const pairInserts = (
        dataSource.query.mock.calls as Array<[string, unknown[]]>
      ).filter(
        ([sql]) =>
          sql.includes("INSERT INTO accounts") &&
          sql.includes("is_tax_advantaged"),
      );
      const flagOf = (name: string) => {
        const call = pairInserts.find(([, params]) => params[1] === name);
        return call ? call[1][call[1].length - 1] : undefined;
      };
      expect(flagOf("RRSP - Retirement - Cash")).toBe(true);
      expect(flagOf("RRSP - Retirement - Brokerage")).toBe(true);
      expect(flagOf("US Stock Portfolio - Cash")).toBe(false);
    });

    it("creates investment brokerage accounts with INVESTMENT_BROKERAGE sub-type", async () => {
      await service.seedDemoData("user-123");

      const brokerageAccounts = dataSource.query.mock.calls.filter(
        (call: string[]) =>
          call[0].includes("INSERT INTO accounts") &&
          call[0].includes("INVESTMENT_BROKERAGE"),
      );

      const investmentPairCount = demoAccounts.filter(
        (a) => a.isInvestmentPair,
      ).length;
      expect(brokerageAccounts.length).toBe(investmentPairCount);
    });

    it("seeds all demo payees", async () => {
      await service.seedDemoData("user-123");

      const payeeCalls = dataSource.query.mock.calls.filter((call: string[]) =>
        call[0].includes("INSERT INTO payees"),
      );

      // demoPayees + Transfer payee
      expect(payeeCalls.length).toBe(demoPayees.length + 1);
    });

    it("writes each payee's website, address and phone", async () => {
      await service.seedDemoData("user-123");

      const sample = demoPayees.find((payee) => payee.website) as DemoPayee;
      const insert = dataSource.query.mock.calls.find(
        (call: [string, unknown[]]) =>
          call[0].includes("INSERT INTO payees") && call[1][1] === sample.name,
      );

      expect(insert[0]).toContain("website");
      expect(insert[1]).toEqual(
        expect.arrayContaining([sample.website, sample.address, sample.phone]),
      );
    });

    it("leaves the contact details of a payee that has none null", async () => {
      await service.seedDemoData("user-123");

      // A person or a private client carries no website, and a made-up one
      // would render a broken icon and a link to nowhere.
      const bare = demoPayees.find((payee) => !payee.website) as DemoPayee;
      const insert = dataSource.query.mock.calls.find(
        (call: [string, unknown[]]) =>
          call[0].includes("INSERT INTO payees") && call[1][1] === bare.name,
      );

      expect(insert[1][3]).toBeNull();
    });

    it("caches a fetched brand logo on the payee", async () => {
      logoService.fetchFavicon.mockResolvedValue({
        data: Buffer.from("icon"),
        contentType: "image/png",
      });

      await service.seedDemoData("user-123");

      const withSite = demoPayees.filter((payee) => payee.website);
      for (const payee of withSite) {
        expect(logoService.fetchFavicon).toHaveBeenCalledWith(payee.website);
      }

      const sample = withSite[0];
      const insert = dataSource.query.mock.calls.find(
        (call: [string, unknown[]]) =>
          call[0].includes("INSERT INTO payees") && call[1][1] === sample.name,
      );
      expect(insert[1]).toEqual(
        expect.arrayContaining([Buffer.from("icon"), "image/png", true]),
      );
    });

    it("seeds a payee whose favicon cannot be fetched with no logo", async () => {
      // The favicon resolver is a third party; an unreachable one leaves the
      // payee on its letter badge rather than failing the seed.
      logoService.fetchFavicon.mockRejectedValue(new Error("offline"));

      await service.seedDemoData("user-123");

      const sample = demoPayees.find((payee) => payee.website) as DemoPayee;
      const insert = dataSource.query.mock.calls.find(
        (call: [string, unknown[]]) =>
          call[0].includes("INSERT INTO payees") && call[1][1] === sample.name,
      );
      expect(insert[1][6]).toBeNull();
      expect(insert[1][8]).toBe(false);
      // The attempt is still stamped: the column records when the favicon was
      // last looked for, and null there would mean it never was.
      expect(insert[1][9]).toEqual(expect.any(String));
    });

    it("seeds transactions including regular, splits, and transfers", async () => {
      await service.seedDemoData("user-123");

      const txCalls = dataSource.query.mock.calls.filter((call: string[]) =>
        call[0].includes("INSERT INTO transactions"),
      );

      // Should produce a substantial number of transactions
      expect(txCalls.length).toBeGreaterThan(100);
    });

    it("seeds split transactions with transaction_splits", async () => {
      await service.seedDemoData("user-123");

      const splitCalls = dataSource.query.mock.calls.filter((call: string[]) =>
        call[0].includes("INSERT INTO transaction_splits"),
      );

      expect(splitCalls.length).toBeGreaterThan(0);
    });

    it("updates account balances after seeding transactions", async () => {
      await service.seedDemoData("user-123");

      const balanceUpdates = dataSource.query.mock.calls.filter(
        (call: string[]) =>
          call[0].includes("UPDATE accounts SET current_balance"),
      );

      expect(balanceUpdates.length).toBeGreaterThan(0);
    });

    it("seeds scheduled transactions", async () => {
      await service.seedDemoData("user-123");

      const scheduledCalls = dataSource.query.mock.calls.filter(
        (call: string[]) =>
          call[0].includes("INSERT INTO scheduled_transactions"),
      );

      expect(scheduledCalls.length).toBe(demoScheduledTransactions.length);
    });

    it("seeds securities with price history", async () => {
      await service.seedDemoData("user-123");

      const securityCalls = dataSource.query.mock.calls.filter(
        (call: string[]) => call[0].includes("INSERT INTO securities"),
      );
      // And the two options on them: the traded call and the employee grant.
      expect(securityCalls.length).toBe(demoSecurities.length + 2);

      const priceCalls = dataSource.query.mock.calls.filter((call: string[]) =>
        call[0].includes("INSERT INTO security_prices"),
      );
      // 12 months of trading days per security (~250 days each)
      expect(priceCalls.length).toBeGreaterThan(100);
    });

    it("seeds holdings for each security", async () => {
      await service.seedDemoData("user-123");

      const holdingCalls = dataSource.query.mock.calls.filter(
        (call: string[]) => call[0].includes("INSERT INTO holdings"),
      );

      // And one for the traded call; the employee grant holds no shares.
      expect(holdingCalls.length).toBe(demoSecurities.length + 1);
    });

    it("seeds BUY investment transactions for each security", async () => {
      await service.seedDemoData("user-123");

      const buyCalls = dataSource.query.mock.calls.filter(
        (call: string[]) =>
          call[0].includes("INSERT INTO investment_transactions") &&
          call[0].includes("'BUY'"),
      );

      // 3 BUY transactions per security
      expect(buyCalls.length).toBe(demoSecurities.length * 3);
    });

    it("writes each BUY's commission as one FEE line of the same amount (INV-CHARGE-001)", async () => {
      await service.seedDemoData("user-123");

      // Every BUY's line, then the option trades' own two (the call's and
      // the employee exercise's, seeded after the securities).
      const lines = chargeRepository.insert.mock.calls
        .slice(0, demoSecurities.length * 3)
        .flatMap(([rows]: [Record<string, unknown>[]]) => rows);
      expect(lines).toHaveLength(demoSecurities.length * 3);
      expect(chargeRepository.insert).toHaveBeenCalledTimes(
        demoSecurities.length * 3 + 2,
      );
      for (const line of lines) {
        expect(line).toMatchObject({
          userId: "user-123",
          kind: "FEE",
          amount: 9.99,
          categoryId: null,
          sortOrder: 0,
          needsReview: false,
        });
      }
      const buyCalls = dataSource.query.mock.calls.filter(
        (call: [string, unknown[]]) =>
          call[0].includes("INSERT INTO investment_transactions") &&
          call[0].includes("'BUY'"),
      );
      // The commission column of each row is the line's amount.
      for (const [, params] of buyCalls) {
        expect((params as unknown[])[6]).toBe(9.99);
      }
    });

    it("seeds DIVIDEND transactions for ETFs", async () => {
      await service.seedDemoData("user-123");

      const dividendCalls = dataSource.query.mock.calls.filter(
        (call: string[]) =>
          call[0].includes("INSERT INTO investment_transactions") &&
          call[0].includes("'DIVIDEND'"),
      );

      const etfCount = demoSecurities.filter((s) => s.type === "ETF").length;
      // 4 quarterly dividends per ETF
      expect(dividendCalls.length).toBe(etfCount * 4);
    });

    it("seeds custom reports", async () => {
      await service.seedDemoData("user-123");

      const reportCalls = dataSource.query.mock.calls.filter((call: string[]) =>
        call[0].includes("INSERT INTO custom_reports"),
      );

      expect(reportCalls.length).toBe(demoReports.length);
    });

    it("seeds a traded call and an employee option grant on the demo stocks, after them", async () => {
      await service.seedDemoData("user-1");
      const statements = dataSource.query.mock.calls.map((c: unknown[]) =>
        String(c[0]),
      );
      const optionAt = statements.findIndex((sql: string) =>
        sql.includes("'OPTION'"),
      );
      const grantAt = statements.findIndex((sql: string) =>
        sql.includes("'EMPLOYEE_OPTION'"),
      );
      const lastStock = statements
        .map(
          (sql: string) =>
            sql.includes("INSERT INTO securities") &&
            !sql.includes("underlying_security_id"),
        )
        .lastIndexOf(true);
      expect(optionAt).toBeGreaterThan(lastStock);
      expect(grantAt).toBeGreaterThan(optionAt);
    });

    it("counts the exercised shares in the grant's stock holding", async () => {
      await service.seedDemoData("user-1");
      const holdings = dataSource.query.mock.calls
        .filter((c: unknown[]) => String(c[0]).includes("INSERT INTO holdings"))
        .map((c: unknown[]) => c[1] as unknown[]);
      const msft = demoSecurities.find((s) => s.symbol === "MSFT")!;
      // The demo stocks' holdings, then the call's.
      expect(holdings).toHaveLength(demoSecurities.length + 1);
      const quantities = holdings.map((h) => h[2]);
      expect(quantities).toContain(msft.quantity + 4);
      expect(quantities).toContain(100);
    });

    it("seeds the RRSP plan after the accounts, categories and tax forms it names", async () => {
      await service.seedDemoData("user-1");
      const statements = dataSource.query.mock.calls.map((c: unknown[]) =>
        String(c[0]),
      );
      const firstOf = (text: string) =>
        statements.findIndex((sql: string) => sql.includes(text));
      const lastOf = (text: string) =>
        statements.map((sql: string) => sql.includes(text)).lastIndexOf(true);
      const plan = firstOf("INSERT INTO retirement_plans");
      expect(plan).toBeGreaterThan(lastOf("INSERT INTO accounts"));
      expect(plan).toBeGreaterThan(lastOf("INSERT INTO categories"));
      expect(plan).toBeGreaterThan(lastOf("INSERT INTO tax_form_lines"));
      expect(firstOf("INSERT INTO retirement_plan_kinds")).toBeGreaterThan(
        plan,
      );
    });

    it("seeds user preferences", async () => {
      await service.seedDemoData("user-123");

      const prefCalls = dataSource.query.mock.calls.filter((call: string[]) =>
        call[0].includes("INSERT INTO user_preferences"),
      );

      expect(prefCalls.length).toBe(1);
      const [sql, params] = prefCalls[0];
      expect(sql).toMatch(/dashboard_widget_config, language\s*\)/);
      expect(params[params.length - 1]).toBe("en-CA");
      expect(SUPPORTED_LOCALE_CODES).toContain("en-CA");
    });

    it("creates each account on the ledger's first day, the 1st of the month 12 months ago", async () => {
      await service.seedDemoData("user-123");

      const accountCalls = dataSource.query.mock.calls.filter(
        (call: string[]) => call[0].includes("INSERT INTO accounts"),
      );

      // Check that created_at parameter is roughly 12 months ago. Read by
      // column, not position: the regular account insert binds every column
      // as a placeholder, in column order.
      const regular = (accountCalls as Array<[string, unknown[]]>).find(
        ([sql]) => sql.includes("interest_category_id"),
      )!;
      const columns = regular[0]
        .slice(regular[0].indexOf("(") + 1, regular[0].indexOf(")"))
        .split(",")
        .map((column) => column.trim());
      const createdAt = new Date(
        regular[1][columns.indexOf("created_at")] as string,
      );
      const now = new Date();
      // The ledger's month (the server's), as a UTC instant: noon on the 1st,
      // which read in the owner's timezone is still the 1st, where midnight
      // UTC is the previous month's last day in the Americas.
      const monthsDiff =
        (now.getFullYear() - createdAt.getUTCFullYear()) * 12 +
        (now.getMonth() - createdAt.getUTCMonth());
      expect(monthsDiff).toBe(12);
      expect(createdAt.getUTCDate()).toBe(1);
      expect(createdAt.getUTCHours()).toBe(12);
    });

    it("sets mortgage term_end_date", async () => {
      await service.seedDemoData("user-123");

      const termEndUpdates = dataSource.query.mock.calls.filter(
        (call: string[]) => call[0].includes("term_end_date"),
      );

      expect(termEndUpdates.length).toBe(1);
    });

    it("posts each mortgage installment as a split whose principal is a transfer leg into the mortgage", async () => {
      // Ids that say what they are, so a leg can be traced to its account.
      dataSource.query.mockImplementation((sql: string, params: unknown[]) => {
        if (sql.includes("INSERT INTO currencies")) return coinUpsert();
        if (sql.includes("INSERT INTO accounts")) {
          return Promise.resolve([{ id: `account-${params[2]}` }]);
        }
        if (sql.includes("INSERT INTO categories")) {
          return Promise.resolve(categoryRow(sql, params));
        }
        if (sql.includes("RETURNING id")) {
          return Promise.resolve([{ id: `uuid-${Math.random()}` }]);
        }
        if (sql.includes("COALESCE(SUM")) {
          return Promise.resolve([{ total: "0" }]);
        }
        return Promise.resolve([]);
      });

      await service.seedDemoData("user-123");

      const calls = dataSource.query.mock.calls as Array<[string, unknown[]]>;
      // The installments' principal legs; the Bitcoin Wallet's sale is the
      // demo's other split transfer line and has its own case below.
      const transferLegs = calls.filter(
        ([sql, params]) =>
          sql.includes("INSERT INTO transaction_splits") &&
          sql.includes("'transfer'") &&
          params[3] === "Principal",
      );
      expect(transferLegs.length).toBeGreaterThanOrEqual(11);
      for (const [, params] of transferLegs) {
        expect(params[1]).toBe("account-Home Mortgage");
        expect(params[2]).toBeLessThan(0);
        expect(params[3]).toBe("Principal");
      }

      // Each leg's counterpart lands on the mortgage, linked to its parent,
      // for the opposite amount.
      const counterparts = calls.filter(
        ([sql, params]) =>
          sql.includes("INSERT INTO transactions") &&
          sql.includes("linked_transaction_id") &&
          params[1] === "account-Home Mortgage",
      );
      expect(counterparts.map(([, params]) => params[5])).toEqual(
        transferLegs.map(([, params]) => -(params[2] as number)),
      );
      const splitLinks = calls.filter(([sql]) =>
        sql.includes("UPDATE transaction_splits SET linked_transaction_id"),
      );
      // Every transfer line is linked to its counterpart, the wallet's too.
      const everyTransferLine = calls.filter(
        ([sql]) =>
          sql.includes("INSERT INTO transaction_splits") &&
          sql.includes("'transfer'"),
      );
      expect(everyTransferLine).toHaveLength(transferLegs.length + 1);
      expect(splitLinks).toHaveLength(everyTransferLine.length);

      // The mortgage books its interest to the category the split's other
      // leg uses.
      const mortgageInsert = calls.find(
        ([sql, params]) =>
          sql.includes("INSERT INTO accounts") && params[1] === "MORTGAGE",
      )!;
      const columns = mortgageInsert[0]
        .slice(
          mortgageInsert[0].indexOf("(") + 1,
          mortgageInsert[0].indexOf(")"),
        )
        .split(",")
        .map((column) => column.trim());
      expect(mortgageInsert[1][columns.indexOf("interest_category_id")]).toBe(
        "category-Mortgage Interest",
      );
    });

    it("seeds the Bitcoin Wallet in BTC, bought, spent from and sold with a network-fee line (crypto-accounts spec decision 9)", async () => {
      dataSource.query.mockImplementation((sql: string, params: unknown[]) => {
        if (sql.includes("INSERT INTO currencies")) return coinUpsert();
        if (sql.includes("INSERT INTO accounts")) {
          return Promise.resolve([{ id: `account-${params[2]}` }]);
        }
        if (sql.includes("INSERT INTO categories")) {
          return Promise.resolve(categoryRow(sql, params));
        }
        if (sql.includes("RETURNING id")) {
          return Promise.resolve([{ id: `uuid-${Math.random()}` }]);
        }
        if (sql.includes("COALESCE(SUM")) {
          // The ledger's exact NUMERIC sums: the wallet's three rows, and a
          // chequing total carrying digits past fiat's four places.
          return Promise.resolve([
            {
              total:
                params[0] === "account-Bitcoin Wallet"
                  ? "0.00704283"
                  : params[0] === "account-Primary Chequing"
                    ? "-1049.50000001"
                    : "0",
            },
          ]);
        }
        return Promise.resolve([]);
      });

      await service.seedDemoData("user-123");
      const calls = dataSource.query.mock.calls as Array<[string, unknown[]]>;

      // The coin is stored before the account that references it.
      const coinAt = calls.findIndex(([sql]) =>
        sql.includes("INSERT INTO currencies"),
      );
      const walletAt = calls.findIndex(
        ([sql, params]) =>
          sql.includes("INSERT INTO accounts") && params[1] === "CRYPTO",
      );
      expect(coinAt).toBeGreaterThanOrEqual(0);
      expect(walletAt).toBeGreaterThan(coinAt);
      const wallet = calls[walletAt];
      expect(wallet[1][2]).toBe("Bitcoin Wallet");
      expect(wallet[1]).toContain("BTC");

      const WALLET = "account-Bitcoin Wallet";
      const CHEQUING = "account-Primary Chequing";
      const rowsOn = (accountId: string) =>
        calls.filter(
          ([sql, params]) =>
            sql.includes("INSERT INTO transactions") &&
            params[1] === accountId &&
            params.includes("BTC"),
        );

      // (a) Bought: chequing -1,700.00 CAD, the wallet +0.01249993 BTC at
      // the implied rate roundFxRate(0.01249993 / 1700)
      // (docs/specs/money-precision.md section 6).
      // A plain transfer leg's parameters: category_id at 5, then amount,
      // currency and (on the counterpart) the rate.
      const boughtIn = rowsOn(WALLET).find(([, p]) => p[6] === 0.01249993)!;
      expect(boughtIn).toBeDefined();
      expect(boughtIn[1][8]).toBe(0.0000073529);
      expect(boughtIn[1]).toContain("Bought bitcoin");
      const boughtOut = calls.find(
        ([sql, p]) =>
          sql.includes("INSERT INTO transactions") &&
          p[1] === CHEQUING &&
          p[6] === -1700 &&
          p.includes("Bought bitcoin"),
      )!;
      expect(boughtOut[1][7]).toBe("CAD");
      // Both legs carry the transfer's one category (INV-CATEGORY-002).
      expect(boughtOut[1][5]).toBe("category-Investment Contributions");
      expect(boughtIn[1][5]).toBe("category-Investment Contributions");

      // (b) Spent: -0.00043210 BTC to a coffee category.
      const spent = rowsOn(WALLET).find(([, p]) => p[6] === -0.0004321)!;
      expect(spent[1][5]).toBe("category-Coffee Shops");

      // (c) Sold: a split of -0.00502500 BTC whose -0.00500000 transfer line
      // delivered 650.00 CAD to chequing (implied rate 130000), and whose
      // other line is the 2,500-sat network fee.
      const sale = rowsOn(WALLET).find(([, p]) => p[5] === -0.005025)!;
      expect(sale[0]).toContain("is_split");
      const saleLine = calls.find(
        ([sql, p]) =>
          sql.includes("INSERT INTO transaction_splits") &&
          sql.includes("'transfer'") &&
          p[1] === CHEQUING &&
          p[2] === -0.005,
      )!;
      expect(saleLine[1][3]).toBe("Sold bitcoin");
      const saleCounterpart = calls.find(
        ([sql, p]) =>
          sql.includes("INSERT INTO transactions") &&
          p[1] === CHEQUING &&
          p[5] === 650,
      )!;
      expect(saleCounterpart[1][6]).toBe("CAD");
      expect(saleCounterpart[1][7]).toBe(130000);
      const feeLine = calls.find(
        ([sql, p]) =>
          sql.includes("INSERT INTO transaction_splits") &&
          p[1] === "category-Network fee",
      )!;
      expect(feeLine[1][2]).toBe(-0.000025);

      // Balances are summed at each account's precision: the wallet at the
      // coin's eight places, chequing at fiat's four.
      const balanceOf = (accountId: string) =>
        calls.find(
          ([sql, p]) =>
            sql.startsWith("UPDATE accounts SET current_balance") &&
            p[1] === accountId,
        )![1][0];
      expect(balanceOf(WALLET)).toBe(0.00704283);
      expect(balanceOf(CHEQUING)).toBe(4371);
    });

    describe("features the demo shows off", () => {
      /** Ids that say what they are; a ledger row is named by its description. */
      const namedIds = (sql: string, params: unknown[]) => {
        if (sql.includes("INSERT INTO currencies")) return coinUpsert();
        if (sql.includes("INSERT INTO accounts")) {
          // An investment pair's insert binds no type, so its name comes first.
          const name = sql.includes("'INVESTMENT'") ? params[1] : params[2];
          return Promise.resolve([{ id: `account-${String(name)}` }]);
        }
        if (sql.includes("INSERT INTO categories")) {
          return Promise.resolve(categoryRow(sql, params));
        }
        if (sql.includes("INSERT INTO tags")) {
          return Promise.resolve([{ id: `tag-${String(params[1])}` }]);
        }
        // A trade's cash leg, named by its date and payee ("Buy: XIU 50 @ ...").
        if (
          sql.includes("INSERT INTO transactions") &&
          String(params[1]).endsWith(" - Cash")
        ) {
          return Promise.resolve([
            { id: `cash-${String(params[2])} ${String(params[3])}` },
          ]);
        }
        if (
          sql.includes("INSERT INTO transactions") &&
          !sql.includes("is_transfer") &&
          !sql.includes("is_split")
        ) {
          return Promise.resolve([{ id: `tx-${String(params[8])}` }]);
        }
        if (sql.includes("RETURNING id")) {
          return Promise.resolve([{ id: `uuid-${Math.random()}` }]);
        }
        if (sql.includes("COALESCE(SUM")) {
          return Promise.resolve([{ total: "0" }]);
        }
        return Promise.resolve([]);
      };

      /**
       * The parameter an INSERT binds to `column`: its place in the column
       * list names the VALUES entry, which may be a literal rather than `$n`.
       */
      const paramFor = (sql: string, params: unknown[], column: string) => {
        const list = (from: number) =>
          sql
            .slice(sql.indexOf("(", from) + 1, sql.indexOf(")", from))
            .split(",")
            .map((c) => c.trim());
        const columns = list(0);
        const values = list(sql.indexOf("VALUES"));
        const at = columns.indexOf(column);
        const placeholder = /^\$(\d+)$/.exec(values[at] ?? "");
        if (!placeholder) throw new Error(`no bound ${column} in ${sql}`);
        return params[Number(placeholder[1]) - 1];
      };

      const seeded = async () => {
        dataSource.query.mockImplementation(namedIds);
        await service.seedDemoData("user-123");
        return dataSource.query.mock.calls as Array<[string, unknown[]]>;
      };

      it("links each warranty bought inside the ledger to its purchase row", async () => {
        const calls = await seeded();
        const inserts = calls.filter(([sql]) =>
          sql.includes("INSERT INTO warranties"),
        );
        expect(inserts).toHaveLength(demoWarranties.length);
        for (const [sql, params] of inserts) {
          const w = demoWarranties.find((x) => x.name === params[1])!;
          expect(paramFor(sql, params, "transaction_id")).toBe(
            w.purchase ? `tx-${w.name}` : null,
          );
        }
        expect(demoWarranties.some((w) => w.purchase)).toBe(true);
      });

      it("tags ledger rows with the seeded tags, a linked purchase with Warranty", async () => {
        const calls = await seeded();
        const tagInserts = calls.filter(([sql]) =>
          sql.includes("INSERT INTO tags"),
        );
        expect(tagInserts.map(([, p]) => p[1])).toEqual(
          demoTags.map((t) => t.name),
        );
        const links = calls.filter(([sql]) =>
          sql.includes("INSERT INTO transaction_tags"),
        );
        expect(links.length).toBeGreaterThan(50);
        const seededTagIds = new Set(demoTags.map((t) => `tag-${t.name}`));
        for (const [, [, tagIds]] of links) {
          for (const id of tagIds as string[]) {
            expect(seededTagIds.has(id)).toBe(true);
          }
        }
        for (const w of demoWarranties.filter((x) => x.purchase)) {
          const link = links.find(([, p]) => p[0] === `tx-${w.name}`);
          expect(link?.[1][1]).toContain("tag-Warranty");
        }
      });

      it("writes the demo's rules in position order, and a trace for the tags they added", async () => {
        const calls = await seeded();
        const rules = calls.filter(([sql]) =>
          sql.includes("INSERT INTO transaction_rules"),
        );
        expect(rules.map(([, p]) => p[1])).toEqual(
          demoRules.map((r) => r.name),
        );
        expect(rules.map(([sql, p]) => paramFor(sql, p, "position"))).toEqual(
          demoRules.map((_, i) => i),
        );
        for (const [sql, params] of rules) {
          const actions = JSON.parse(
            paramFor(sql, params, "actions") as string,
          ) as Array<{ type: string; tagIds?: string[] }>;
          for (const a of actions.filter((x) => x.type === "add_tags")) {
            for (const id of a.tagIds!) expect(id).toMatch(/^tag-/);
          }
        }
        const trace = calls.filter(([sql]) =>
          sql.includes("INSERT INTO transaction_rule_applications"),
        );
        expect(trace.length).toBeGreaterThan(20);
        const streaming = trace.filter(([, p]) =>
          String(p[2]).match(/^tx-(Netflix|Spotify|Disney\+)/),
        );
        expect(streaming.length).toBeGreaterThan(0);
        for (const [, p] of streaming) {
          expect(JSON.parse(p[3] as string)).toEqual({
            tagIds: { before: [], after: ["tag-Subscription"] },
          });
        }
      });

      it("writes the budget from the ledger's first month and closes every month before this one", async () => {
        const calls = await seeded();
        const [budget] = calls.filter(([sql]) =>
          sql.includes("INSERT INTO budgets"),
        );
        const start = new Date();
        start.setDate(1);
        start.setMonth(start.getMonth() - 12);
        const startYM = `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, "0")}`;
        expect(paramFor(budget[0], budget[1], "period_start")).toBe(
          `${startYM}-01`,
        );
        const lines = calls.filter(([sql]) =>
          sql.includes("INSERT INTO budget_categories"),
        );
        expect(lines).toHaveLength(demoBudget.lines.length);
        // A line names a category, an account or nothing (the float), never two.
        for (const [sql, params] of lines) {
          const targets = [
            paramFor(sql, params, "category_id"),
            paramFor(sql, params, "transfer_account_id"),
          ].filter((v) => v !== null);
          expect(targets.length).toBe(
            paramFor(sql, params, "is_float") ? 0 : 1,
          );
        }
        const [firstPeriod] = budgetPeriods.createPeriodForBudget.mock
          .calls[0] as [unknown, unknown, unknown, { periodStart: string }];
        expect(
          (budgetPeriods.createPeriodForBudget.mock.calls[0] as unknown[])[3],
        ).toEqual(expect.objectContaining({ periodStart: `${startYM}-01` }));
        expect(firstPeriod).toEqual(
          expect.objectContaining({ categories: [] }),
        );
        expect(budgetPeriods.closePeriod).toHaveBeenCalledTimes(12);
        // Closed from the finished ledger: after the last trade is written.
        const lastTrade = Math.max(
          ...calls.flatMap(([sql], i) =>
            sql.includes("INSERT INTO investment_transactions")
              ? [dataSource.query.mock.invocationCallOrder[i]]
              : [],
          ),
        );
        expect(
          Math.min(...budgetPeriods.closePeriod.mock.invocationCallOrder),
        ).toBeGreaterThan(lastTrade);
      });

      it("pays each BUY from, and each dividend into, the pair's cash account", async () => {
        const calls = await seeded();
        const trades = calls.filter(
          ([sql]) =>
            sql.includes("INSERT INTO investment_transactions") &&
            (sql.includes("'BUY'") || sql.includes("'DIVIDEND'")),
        );
        expect(trades.length).toBeGreaterThan(0);
        const legs = new Map(
          calls
            .filter(
              ([sql, p]) =>
                sql.includes("INSERT INTO transactions") &&
                String(p[1]).endsWith(" - Cash"),
            )
            .map(([sql, p]) => [
              `cash-${String(p[2])} ${String(p[3])}`,
              { sql, p },
            ]),
        );
        for (const [sql, params] of trades) {
          const legId = paramFor(sql, params, "transaction_id") as string;
          const leg = legs.get(legId)!;
          expect(leg).toBeDefined();
          const total = paramFor(sql, params, "total_amount") as number;
          const isBuy = sql.includes("'BUY'");
          expect(paramFor(leg.sql, leg.p, "amount")).toBe(
            isBuy ? -total : total,
          );
          expect(paramFor(leg.sql, leg.p, "transaction_date")).toBe(
            paramFor(sql, params, "transaction_date"),
          );
          expect(paramFor(leg.sql, leg.p, "status")).toBe(
            paramFor(sql, params, "status"),
          );
          // The service's cash leg carries the trade's own description.
          expect(paramFor(leg.sql, leg.p, "description")).toBe(
            paramFor(sql, params, "description"),
          );
          // A BUY on the 10th, a dividend on the 15th, whatever the server's
          // timezone: the date is read back in the zone it was built in.
          expect(paramFor(sql, params, "transaction_date")).toMatch(
            isBuy ? /-10$/ : /-15$/,
          );
          // The brokerage's own row, the cash account's leg.
          const sec = demoSecurities.find((x) =>
            String(paramFor(sql, params, "description")).endsWith(x.symbol),
          )!;
          const pair = demoAccounts.find((a) => a.key === sec.accountKey)!;
          expect(params[1]).toBe(`account-${pair.name} - Brokerage`);
          expect(leg.p[1]).toBe(`account-${pair.name} - Cash`);
        }
        // Each leg moves its cash account's balance by its own amount.
        const deltas = calls.filter(
          ([sql, p]) =>
            sql.startsWith(
              "UPDATE accounts SET current_balance = current_balance +",
            ) && String(p[1]).endsWith(" - Cash"),
        );
        // One more for each option trade that pays cash: the Buy to Open and
        // the employee exercise's BUY, both bound by parameter.
        const optionTrades = calls.filter(
          ([sql, p]) =>
            sql.includes("INSERT INTO investment_transactions") &&
            !sql.includes("'BUY'") &&
            !sql.includes("'DIVIDEND'") &&
            (p.includes("BUY_TO_OPEN") || p.includes("BUY")),
        );
        expect(optionTrades).toHaveLength(2);
        expect(deltas).toHaveLength(trades.length + optionTrades.length);
      });

      it("opens each cash account at the pair's balance and each brokerage at nothing", async () => {
        const calls = await seeded();
        const balanceOf = (name: string) =>
          calls.find(
            ([sql, p]) =>
              sql.startsWith("UPDATE accounts SET current_balance = $1") &&
              p[1] === `account-${name}`,
          )![1][0];
        expect(balanceOf("RRSP - Retirement - Cash")).toBe(42500);
        expect(balanceOf("RRSP - Retirement - Brokerage")).toBe(0);
        expect(balanceOf("US Stock Portfolio - Cash")).toBe(12300);
      });

      it("puts one Transfer category on both legs of every plain transfer", async () => {
        const calls = await seeded();
        const legs = calls.filter(
          ([sql]) =>
            sql.includes("INSERT INTO transactions") &&
            sql.includes("is_transfer") &&
            sql.includes("category_id"),
        );
        expect(legs.length).toBeGreaterThan(40);
        const transferIds = new Set(
          demoCategories
            .filter((c) => c.type === "transfer")
            .flatMap((c) => c.subs.map((x) => `category-${x.name}`)),
        );
        for (const [sql, params] of legs) {
          expect(
            transferIds.has(paramFor(sql, params, "category_id") as string),
          ).toBe(true);
        }
      });

      it("reports each dividend under Investment Income", async () => {
        const calls = await seeded();
        const dividends = calls.filter(
          ([sql]) =>
            sql.includes("INSERT INTO investment_transactions") &&
            sql.includes("'DIVIDEND'"),
        );
        expect(dividends.length).toBeGreaterThan(0);
        for (const [sql, params] of dividends) {
          expect(paramFor(sql, params, "income_category_id")).toBe(
            "category-Investment Income",
          );
        }
      });

      it("draws each account's own icon, and none on an account without one", async () => {
        const calls = await seeded();
        const accounts = calls.filter(([sql]) =>
          sql.includes("INSERT INTO accounts"),
        );
        const iconOf = (name: string) => {
          const [sql, params] = accounts.find(([, p]) => p[2] === name)!;
          return paramFor(sql, params, "icon");
        };
        expect(iconOf("Wallet Cash")).toBe("wallet");
        expect(iconOf("Vehicle")).toBe("car-front");
        expect(iconOf("Primary Chequing")).toBeNull();
      });

      it("writes a payment website on the bills that name one", async () => {
        const calls = await seeded();
        const bills = calls.filter(([sql]) =>
          sql.includes("INSERT INTO scheduled_transactions"),
        );
        for (const [sql, params] of bills) {
          const st = demoScheduledTransactions.find(
            (x) => x.name === params[2],
          )!;
          expect(paramFor(sql, params, "payment_website")).toBe(
            st.paymentWebsite ?? null,
          );
        }
      });
    });

    it("writes the mortgage type, and the default on every other account", async () => {
      await service.seedDemoData("user-123");

      const accountCalls = dataSource.query.mock.calls.filter(
        (call: string[]) =>
          call[0].includes("INSERT INTO accounts") &&
          call[0].includes("mortgage_type"),
      );
      // The parameter's position follows the INSERT's column list, so it is
      // read from there rather than pinned to a number.
      const columnsOf = (sql: string) =>
        sql
          .slice(sql.indexOf("(") + 1, sql.indexOf(")"))
          .split(",")
          .map((column) => column.trim());
      const typeOf = (call: unknown[]) =>
        (call[1] as unknown[])[
          columnsOf(call[0] as string).indexOf("mortgage_type")
        ];
      const mortgages = accountCalls.filter(
        (call: unknown[]) => (call[1] as unknown[])[1] === "MORTGAGE",
      );

      expect(mortgages.length).toBe(1);
      expect(typeOf(mortgages[0])).toBe("CANADIAN_FIXED");
      for (const call of accountCalls) {
        if (call !== mortgages[0]) {
          // The column is NOT NULL; every non-mortgage row carries ANNUITY.
          expect(typeOf(call)).toBe("ANNUITY");
        }
      }
    });
  });
});
