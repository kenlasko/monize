import { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";
import { AccountsService } from "@/accounts/accounts.service";
import { Account, AccountType } from "@/accounts/entities/account.entity";
import { withUserContext } from "@/common/db/with-context";
import { NetWorthService } from "@/net-worth/net-worth.service";
import { TransactionAnalyticsService } from "@/transactions/transaction-analytics.service";
import { TransactionsModule } from "@/transactions/transactions.module";
import { TransactionsService } from "@/transactions/transactions.service";
import {
  cleanTables,
  createIntegrationModule,
  createTestUserDirect,
} from "../helpers/integration-setup";
import {
  createTestAccount,
  createTestCategory,
} from "../helpers/test-factories";

/**
 * Physical asset revaluations (`docs/specs/physical-asset-revaluation.md`,
 * Discussion #2534): the cash measures leave an appraisal out, but the ledger
 * does not. The asset's balance, the net worth and an explicitly filtered
 * register carry the signed delta; a valuation left out before conversion
 * needs no rate, while an ordinary payment short of one is still withheld.
 */
describe("asset appraisals in balances and currency completeness (integration)", () => {
  jest.setTimeout(60000);

  const date = "2026-09-10";
  let module: TestingModule;
  let db: DataSource;
  let transactions: TransactionsService;
  let accounts: AccountsService;
  let analytics: TransactionAnalyticsService;
  let netWorth: NetWorthService;
  let userId: string;
  let checkingId: string;
  let salaryId: string;
  let groceriesId: string;
  let valuationId: string;

  beforeAll(async () => {
    module = await createIntegrationModule([TransactionsModule]);
    db = module.get(DataSource);
    transactions = module.get(TransactionsService);
    accounts = module.get(AccountsService, { strict: false });
    analytics = module.get(TransactionAnalyticsService);
    netWorth = module.get(NetWorthService, { strict: false });
  });

  afterAll(async () => {
    await module?.close();
  });

  beforeEach(async () => {
    await cleanTables(db, [
      "exchange_rates",
      "transaction_splits",
      "transactions",
      "monthly_account_balances",
      "accounts",
      "categories",
      "user_preferences",
      "users",
    ]);
    await db.query(
      `INSERT INTO currencies (code, name, symbol, decimal_places) VALUES
         ('USD', 'US Dollar', '$', 2),
         ('ZZZ', 'Unrated Test Currency', 'Z', 2)
       ON CONFLICT DO NOTHING`,
    );
    userId = (await createTestUserDirect(db)).id;
    await db.query(
      `INSERT INTO user_preferences (user_id, default_currency) VALUES ($1, 'USD')`,
      [userId],
    );
    checkingId = (
      await createTestAccount(db, userId, {
        name: "Checking",
        currencyCode: "USD",
      })
    ).id;
    salaryId = (
      await createTestCategory(db, userId, { name: "Salary", isIncome: true })
    ).id;
    groceriesId = (await createTestCategory(db, userId, { name: "Groceries" }))
      .id;
    valuationId = (await createTestCategory(db, userId, { name: "Valuation" }))
      .id;
  });

  const asUser = <T>(fn: () => Promise<T>) => withUserContext(userId, fn);

  async function createAsset(currencyCode: string): Promise<string> {
    const asset = await createTestAccount(db, userId, {
      name: `House ${currencyCode}`,
      accountType: AccountType.ASSET,
      currencyCode,
      openingBalance: 1000,
      currentBalance: 1000,
    });
    await db.manager.update(Account, asset.id, {
      assetCategoryId: valuationId,
    });
    return asset.id;
  }

  const post = (
    accountId: string,
    categoryId: string,
    amount: number,
    currencyCode = "USD",
  ) =>
    asUser(() =>
      transactions.create(userId, {
        accountId,
        categoryId,
        amount,
        currencyCode,
        transactionDate: date,
        payeeName: "Appraiser",
      } as never),
    );

  it.each([75, -50])(
    "moves the asset balance and the net worth by a %i appraisal",
    async (delta) => {
      const assetId = await createAsset("USD");
      await post(checkingId, salaryId, 120);
      await post(checkingId, groceriesId, -30);
      const before = await asUser(() => accounts.getSummary(userId));
      expect(before.netWorth).toBe(1090);

      const entry = await post(assetId, valuationId, delta);
      // The harness stubs the debounced trigger, so run the recompute it
      // schedules after the commit.
      expect(netWorth.triggerDebouncedRecalc).toHaveBeenCalledWith(
        assetId,
        userId,
      );
      await asUser(() => netWorth.recalculateAccount(userId, assetId));

      const asset = await db.manager.findOneByOrFail(Account, { id: assetId });
      expect(Number(asset.currentBalance)).toBe(1000 + delta);
      const after = await asUser(() => accounts.getSummary(userId));
      expect(after).toMatchObject({
        netWorth: 1090 + delta,
        valuationComplete: true,
      });

      const register = await asUser(() =>
        transactions.findAll(userId, undefined, date, date, [valuationId]),
      );
      expect(register.data.map((row) => [row.id, Number(row.amount)])).toEqual([
        [entry.id, delta],
      ]);

      const flows = await asUser(() =>
        analytics.getLlmFlowTotals(userId, {
          startDate: date,
          endDate: date,
          excludeAssetValueChanges: true,
        }),
      );
      expect(flows).toMatchObject({
        totalIncome: 120,
        totalExpenses: 30,
        netCashFlow: 90,
        fxComplete: true,
      });
    },
  );

  it("needs no rate for an unrated appraisal and still withholds an unrated payment", async () => {
    const assetId = await createAsset("ZZZ");
    await post(checkingId, salaryId, 120);
    await post(checkingId, groceriesId, -30);
    await post(assetId, valuationId, -75, "ZZZ");

    const read = () =>
      asUser(async () => ({
        flows: await analytics.getLlmFlowTotals(userId, {
          startDate: date,
          endDate: date,
          excludeAssetValueChanges: true,
        }),
        list: await analytics.getLlmListTransactions(userId, {
          startDate: date,
          endDate: date,
        }),
      }));

    const complete = {
      totalIncome: 120,
      totalExpenses: 30,
      netCashFlow: 90,
      fxComplete: true,
      missingRatePairs: [],
    };
    expect(await read()).toMatchObject({ flows: complete, list: complete });

    // A genuine purchase on the same unrated asset is eligible, so the
    // report's missing-rate contract applies to it.
    await post(assetId, groceriesId, -10, "ZZZ");
    const incomplete = {
      totalIncome: null,
      totalExpenses: null,
      netCashFlow: null,
      fxComplete: false,
      missingRatePairs: ["ZZZ->USD"],
    };
    expect(await read()).toMatchObject({
      flows: incomplete,
      list: { ...incomplete, knownExpensesSubtotal: 30 },
    });
  });
});
