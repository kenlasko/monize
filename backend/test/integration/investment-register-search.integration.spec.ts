import { readFileSync } from "fs";
import { join } from "path";
import { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";
import {
  Account,
  AccountSubType,
  AccountType,
} from "@/accounts/entities/account.entity";
import { settlePendingHistoryWrites } from "@/action-history/action-history.service";
import { withUserContext } from "@/common/db/with-context";
import { InvestmentAction } from "@/securities/entities/investment-transaction.entity";
import { InvestmentChargeKind } from "@/securities/entities/investment-transaction-charge.entity";
import {
  InvestmentTransactionsService,
  RegisterNarrowing,
} from "@/securities/investment-transactions.service";
import { SecuritiesModule } from "@/securities/securities.module";
import { SecuritiesService } from "@/securities/securities.service";
import { settlePendingPriceWrites } from "@/securities/security-price.service";
import { CategoriesModule } from "@/categories/categories.module";
import {
  cleanTables,
  createIntegrationModule,
  createTestUserDirect,
} from "../helpers/integration-setup";
import { createTestAccount } from "../helpers/test-factories";

/**
 * The `investment_action` enum as `database/schema.sql` declares it. The
 * harness builds its schema from the entities, which declare `action` as a
 * varchar; production's column is this enum, which has no `ILIKE` or `btrim`.
 */
function schemaInvestmentActions(): string[] {
  const schema = readFileSync(
    join(__dirname, "../../../database/schema.sql"),
    "utf8",
  );
  const body = /CREATE TYPE investment_action AS ENUM \(([\s\S]*?)\);/.exec(
    schema,
  );
  if (!body) throw new Error("investment_action not found in schema.sql");
  return body[1]
    .split("\n")
    .map((line) => line.replace(/--.*$/, "").trim())
    .join("")
    .split(",")
    .map((value) => value.trim().replace(/^'|'$/g, ""))
    .filter(Boolean);
}

const FEE = InvestmentChargeKind.FEE;
const TAX = InvestmentChargeKind.TAX;

// The investment register's search box and multi-security filter (issue
// #2724, docs/specs/advanced-search.md section 15), against PostgreSQL: the
// clause's columns and EXISTS arms run on the real schema, the count agrees
// with the page, and a search never multiplies a row.
describe("Investment register search (integration)", () => {
  let module: TestingModule;
  let service: InvestmentTransactionsService;
  let dataSource: DataSource;
  let userId: string;
  let brokerageId: string;
  const ids: Record<string, string> = {};
  const securities: Record<string, string> = {};

  const asUser = <T>(fn: () => Promise<T>): Promise<T> =>
    withUserContext(userId, fn);

  const create = (name: string, dto: Record<string, unknown>) =>
    asUser(() =>
      service.create(userId, {
        accountId: brokerageId,
        ...dto,
      } as never),
    ).then((row) => {
      ids[name] = row.id;
      return row;
    });

  /** The rows the register lists for a narrowing, by name, and its total. */
  const listed = async (narrowing: RegisterNarrowing) => {
    const result = await asUser(() =>
      service.findAll(
        userId,
        [brokerageId],
        undefined,
        undefined,
        1,
        50,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        narrowing,
      ),
    );
    const names = Object.entries(ids);
    return {
      rows: result.data
        .map((row) => names.find(([, id]) => id === row.id)?.[0] ?? row.id)
        .sort(),
      total: result.pagination.total,
      interpretation: result.searchInterpretation,
    };
  };

  beforeAll(async () => {
    module = await createIntegrationModule([
      SecuritiesModule,
      CategoriesModule,
    ]);
    service = module.get(InvestmentTransactionsService);
    dataSource = module.get(DataSource);
    // Production's column type, so a clause that treats the action as text
    // without a cast fails here as it would there.
    const labels = schemaInvestmentActions()
      .map((value) => `'${value}'`)
      .join(", ");
    await dataSource.query(`CREATE TYPE investment_action AS ENUM (${labels})`);
    await dataSource.query(
      `ALTER TABLE investment_transactions
         ALTER COLUMN action TYPE investment_action
         USING action::investment_action`,
    );
  });

  afterAll(async () => {
    await settlePendingHistoryWrites();
    await settlePendingPriceWrites();
    await module.close();
  });

  beforeEach(async () => {
    await cleanTables(dataSource, [
      "action_history",
      "holdings",
      "investment_transaction_charges",
      "investment_transactions",
      "securities",
      "transaction_splits",
      "transactions",
      "accounts",
      "categories",
      "payees",
      "monthly_account_balances",
      "user_preferences",
      "users",
    ]);
    await dataSource.query(
      `INSERT INTO currencies (code, name, symbol, decimal_places)
       VALUES ('USD', 'US Dollar', '$', 2) ON CONFLICT DO NOTHING`,
    );
    userId = (await createTestUserDirect(dataSource)).id;

    const cash = await createTestAccount(dataSource, userId, {
      name: "Brokerage Cash",
      openingBalance: 100000,
      currentBalance: 100000,
    });
    await dataSource.manager.update(Account, cash.id, {
      accountType: AccountType.INVESTMENT,
      accountSubType: AccountSubType.INVESTMENT_CASH,
    });
    const brokerage = await createTestAccount(dataSource, userId, {
      name: "Margin Brokerage",
      openingBalance: 0,
      currentBalance: 0,
    });
    await dataSource.manager.update(Account, brokerage.id, {
      accountType: AccountType.INVESTMENT,
      accountSubType: AccountSubType.INVESTMENT_BROKERAGE,
      linkedAccountId: cash.id,
    });
    brokerageId = brokerage.id;

    for (const [symbol, name] of [
      ["GEV", "GE Vernova"],
      ["IDXF", "Index Fund Test"],
      ["AAPL", "Apple Inc"],
    ]) {
      securities[symbol] = (
        await asUser(() =>
          module.get(SecuritiesService).create(userId, {
            symbol,
            name,
            securityType: "STOCK" as never,
            currencyCode: "USD",
          } as never),
        )
      ).id;
    }
    for (const key of Object.keys(ids)) delete ids[key];

    await create("gevBuyWithFees", {
      action: InvestmentAction.BUY,
      transactionDate: "2026-01-15",
      securityId: securities.GEV,
      quantity: 10,
      price: 500,
      // Two fee lines: a search must still list the row once.
      charges: [
        { kind: FEE, amount: 4.95 },
        { kind: FEE, amount: 0.35 },
      ],
      description: "Opening position",
    });
    await create("idxfBuy", {
      action: InvestmentAction.BUY,
      transactionDate: "2026-02-03",
      securityId: securities.IDXF,
      quantity: 100,
      price: 12.5,
      charges: [],
    });
    await create("gevDividendWithTax", {
      action: InvestmentAction.DIVIDEND,
      transactionDate: "2026-03-10",
      securityId: securities.GEV,
      price: 20,
      charges: [{ kind: TAX, amount: 3 }],
    });
    await create("aaplBuyZeroFee", {
      action: InvestmentAction.BUY,
      transactionDate: "2026-03-20",
      securityId: securities.AAPL,
      quantity: 5,
      price: 200,
      charges: [{ kind: FEE, amount: 0 }],
    });
  });

  it("has:fees lists the rows with a non-zero fee, once each", async () => {
    expect(await listed({ search: "has:fees" })).toMatchObject({
      rows: ["gevBuyWithFees"],
      total: 1,
    });
  });

  it("has:taxes, has:charges and their negation", async () => {
    expect((await listed({ search: "has:taxes" })).rows).toEqual([
      "gevDividendWithTax",
    ]);
    expect(await listed({ search: "has:charges" })).toMatchObject({
      rows: ["gevBuyWithFees", "gevDividendWithTax"],
      total: 2,
    });
    expect((await listed({ search: "-has:charges" })).rows).toEqual([
      "aaplBuyZeroFee",
      "idxfBuy",
    ]);
  });

  it("a bare word reads the symbol, the security's name, the action and the memo", async () => {
    expect((await listed({ search: "vernova" })).rows).toEqual([
      "gevBuyWithFees",
      "gevDividendWithTax",
    ]);
    expect((await listed({ search: "dividend" })).rows).toEqual([
      "gevDividendWithTax",
    ]);
    expect((await listed({ search: "opening" })).rows).toEqual([
      "gevBuyWithFees",
    ]);
    // The account name is not a bare-word arm: it would list every row.
    expect((await listed({ search: "margin" })).rows).toEqual([]);
    expect((await listed({ search: "account:margin" })).total).toBe(4);
  });

  it("a bare number matches the quantity or the price, and a date the trade date", async () => {
    expect((await listed({ search: "100" })).rows).toEqual(["idxfBuy"]);
    expect((await listed({ search: "12.5" })).rows).toEqual(["idxfBuy"]);
    expect((await listed({ search: "2026-03-10" })).rows).toEqual([
      "gevDividendWithTax",
    ]);
  });

  it("reads the enum action column as text, bare and qualified", async () => {
    expect((await listed({ search: "action:=dividend" })).rows).toEqual([
      "gevDividendWithTax",
    ]);
    expect((await listed({ search: "-action:buy" })).rows).toEqual([
      "gevDividendWithTax",
    ]);
    expect((await listed({ search: '"opening position"' })).rows).toEqual([
      "gevBuyWithFees",
    ]);
  });

  it("fields, comparisons and ranges AND together", async () => {
    expect((await listed({ search: "symbol:gev action:=buy" })).rows).toEqual([
      "gevBuyWithFees",
    ]);
    expect((await listed({ search: "qty:>=10 price:<300" })).rows).toEqual([
      "idxfBuy",
    ]);
    expect((await listed({ search: "date:2026-03" })).rows).toEqual([
      "aaplBuyZeroFee",
      "gevDividendWithTax",
    ]);
    expect((await listed({ search: "-symbol:gev" })).rows).toEqual([
      "aaplBuyZeroFee",
      "idxfBuy",
    ]);
  });

  it("echoes how the search was read, and nothing without one", async () => {
    expect((await listed({ search: "has:fees #10" })).interpretation).toEqual({
      terms: [
        {
          field: "has",
          op: "eq",
          value: "fees",
          negated: false,
          raw: "has:fees",
        },
        {
          field: "any",
          op: "contains",
          value: "#10",
          negated: false,
          raw: "#10",
          ignored: "malformed",
        },
      ],
    });
    expect((await listed({})).interpretation).toBeUndefined();
  });

  it("narrows to several securities at once, alongside a search", async () => {
    expect(
      (await listed({ securityIds: [securities.GEV, securities.AAPL] })).rows,
    ).toEqual(["aaplBuyZeroFee", "gevBuyWithFees", "gevDividendWithTax"]);
    expect(
      await listed({
        securityIds: [securities.GEV, securities.AAPL],
        search: "action:buy",
      }),
    ).toMatchObject({ rows: ["aaplBuyZeroFee", "gevBuyWithFees"], total: 2 });
  });

  it("offers each traded security with its name, by symbol", async () => {
    const options = await asUser(() =>
      service.getRegisterFilterOptions(userId, [brokerageId]),
    );
    expect(options.securities).toEqual([
      { id: securities.AAPL, symbol: "AAPL", name: "Apple Inc" },
      { id: securities.GEV, symbol: "GEV", name: "GE Vernova" },
      {
        id: securities.IDXF,
        symbol: "IDXF",
        name: "Index Fund Test",
      },
    ]);
    expect(options.symbols).toEqual(["AAPL", "GEV", "IDXF"]);
  });
});
