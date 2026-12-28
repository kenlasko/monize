import { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";
// Import order matters: see the note at the top of
// holding-concurrent-trades.integration.spec.ts. InvestmentTransactionsService
// first, HoldingsService last.
import { InvestmentTransactionsService } from "@/securities/investment-transactions.service";
import { SecuritiesModule } from "@/securities/securities.module";
import { SecuritiesService } from "@/securities/securities.service";
import {
  ActionHistoryService,
  settlePendingHistoryWrites,
} from "@/action-history/action-history.service";
import {
  Account,
  AccountSubType,
  AccountType,
} from "@/accounts/entities/account.entity";
import {
  InvestmentAction,
  InvestmentTransaction,
} from "@/securities/entities/investment-transaction.entity";
import { TransactionStatus } from "@/transactions/entities/transaction.entity";
import { HoldingsService } from "@/securities/holdings.service";
import { basisAdjustmentWriteFields } from "@/securities/basis-adjustment-write";
import { withScopedDb } from "@/common/db/scoped-db";
import { withUserContext } from "@/common/db/with-context";
import {
  createIntegrationModule,
  cleanTables,
  createTestUserDirect,
} from "../helpers/integration-setup";
import { createTestAccount } from "../helpers/test-factories";

/**
 * INV-HOLDING-005 (docs/specs/adjust-cost-basis.md): an ADJUST_COST_BASIS moves
 * a position's cost and nothing else, at its own place in the ledger, and every
 * refusal is decided before the first write. Against PostgreSQL, because the
 * stored holding, the advisory lock and undo are the database's.
 */
describe("Adjust Cost Basis (integration, INV-HOLDING-005)", () => {
  let module: TestingModule;
  let investments: InvestmentTransactionsService;
  let history: ActionHistoryService;
  let holdings: HoldingsService;
  let dataSource: DataSource;
  let userId: string;
  let brokerageId: string;
  let cashId: string;
  let securityId: string;

  beforeAll(async () => {
    module = await createIntegrationModule([SecuritiesModule]);
    investments = module.get(InvestmentTransactionsService);
    history = module.get(ActionHistoryService, { strict: false });
    holdings = module.get(HoldingsService, { strict: false });
    dataSource = module.get(DataSource);
  });

  afterAll(async () => {
    await settlePendingHistoryWrites();
    await module.close();
  });

  const createSecurity = async (symbol: string, currencyCode: string) => {
    const security = await withUserContext(userId, () =>
      module.get(SecuritiesService).create(userId, {
        symbol,
        name: `${symbol} fund`,
        securityType: "ETF" as any,
        currencyCode,
        // The prices are the test's own; nothing asks a provider.
        skipPriceUpdates: true,
      } as any),
    );
    return security.id;
  };

  beforeEach(async () => {
    await settlePendingHistoryWrites();
    await cleanTables(dataSource, [
      "action_history",
      "holdings",
      "security_prices",
      "securities",
      "transaction_splits",
      "transactions",
      "accounts",
      "categories",
      "payees",
      "scheduled_transaction_splits",
      "scheduled_transaction_overrides",
      "scheduled_transactions",
      "investment_transactions",
      "monthly_account_balances",
      "exchange_rates",
      "users",
    ]);
    await dataSource.query(
      `INSERT INTO currencies (code, name, symbol, decimal_places)
       VALUES ('USD', 'US Dollar', '$', 2), ('CAD', 'Canadian Dollar', '$', 2)
       ON CONFLICT DO NOTHING`,
    );

    userId = (await createTestUserDirect(dataSource)).id;
    const cash = await createTestAccount(dataSource, userId, {
      name: "Brokerage Cash",
      openingBalance: 50000,
      currentBalance: 50000,
    });
    cashId = cash.id;
    await dataSource.manager.update(Account, cashId, {
      accountType: AccountType.INVESTMENT,
      accountSubType: AccountSubType.INVESTMENT_CASH,
    });
    const brokerage = await createTestAccount(dataSource, userId, {
      name: "Brokerage",
      openingBalance: 0,
      currentBalance: 0,
    });
    brokerageId = brokerage.id;
    await dataSource.manager.update(Account, brokerageId, {
      accountType: AccountType.INVESTMENT,
      accountSubType: AccountSubType.INVESTMENT_BROKERAGE,
      linkedAccountId: cashId,
    });
    securityId = await createSecurity("XEQT", "USD");
  });

  const create = (dto: Record<string, unknown>) =>
    withUserContext(userId, () =>
      investments.create(userId, {
        accountId: brokerageId,
        securityId,
        ...dto,
      } as any),
    );
  const buy = (quantity: number, price: number, date: string) =>
    create({
      action: InvestmentAction.BUY,
      transactionDate: date,
      quantity,
      price,
      commission: 0,
    });
  const adjust = (date: string, statement: Record<string, unknown>) =>
    create({
      action: InvestmentAction.ADJUST_COST_BASIS,
      transactionDate: date,
      ...statement,
    });
  const update = (id: string, dto: Record<string, unknown>) =>
    withUserContext(userId, () => investments.update(userId, id, dto as any));
  const setStatus = (id: string, status: TransactionStatus) =>
    withUserContext(userId, () => investments.updateStatus(userId, id, status));

  const stored = (id: string) =>
    dataSource.manager.findOneOrFail(InvestmentTransaction, { where: { id } });
  const rowCount = () =>
    dataSource.manager.count(InvestmentTransaction, { where: { userId } });
  const cashRowCount = async () => {
    const [row] = await dataSource.query(
      `SELECT COUNT(*) AS n FROM transactions WHERE user_id = $1`,
      [userId],
    );
    return Number(row.n);
  };
  const cashBalance = async () =>
    Number(
      (
        await dataSource.manager.findOneOrFail(Account, {
          where: { id: cashId },
        })
      ).currentBalance,
    );
  /** The stored holding's shares and total cost, which must match the ledger. */
  const holding = async () => {
    const [row]: { quantity: string; average_cost: string | null }[] =
      await dataSource.query(
        `SELECT quantity, average_cost FROM holdings
          WHERE account_id = $1 AND security_id = $2`,
        [brokerageId, securityId],
      );
    const drift = await withUserContext(userId, () =>
      withScopedDb(dataSource, (m) =>
        holdings.findLedgerDiscrepancies(userId, m, "2026-12-31"),
      ),
    );
    expect(drift).toEqual([]);
    const quantity = Number(row.quantity);
    return {
      quantity,
      costBasis:
        Math.round(quantity * Number(row.average_cost) * 10_000) / 10_000,
    };
  };
  const basisAt = (date: string, transactionId?: string) =>
    withUserContext(userId, () =>
      holdings.getPositionBasisAt(
        userId,
        brokerageId,
        securityId,
        date,
        transactionId,
      ),
    );
  const realizedGains = async () =>
    (
      await withUserContext(userId, () =>
        investments.getRealizedGains(userId, { accountIds: [brokerageId] }),
      )
    ).map((entry) => entry.realizedGain);

  describe("section 3: the basis moves and nothing else does", () => {
    beforeEach(async () => {
      await buy(1000, 10.5, "2026-01-10");
    });

    it.each([
      ["the signed change", { basisAdjustment: -500 }],
      ["the statement's basis", { targetCostBasis: 10000 }],
    ])("records %s as a change of -500", async (_label, statement) => {
      const cashBefore = await cashBalance();
      const cashRowsBefore = await cashRowCount();

      const row = await adjust("2026-03-31", {
        ...statement,
        description: "Statement of 31 March",
      });

      expect(await stored(row.id)).toMatchObject({
        action: InvestmentAction.ADJUST_COST_BASIS,
        basisAdjustment: -500,
        quantity: 0,
        price: null,
        commission: 0,
        totalAmount: 0,
        fundingAccountId: null,
        transactionId: null,
        description: "Statement of 31 March",
      });
      expect(await holding()).toEqual({ quantity: 1000, costBasis: 10000 });
      expect(await cashBalance()).toBe(cashBefore);
      expect(await cashRowCount()).toBe(cashRowsBefore);
    });

    it("ignores a total stated beside the change: nothing was paid", async () => {
      const cashBefore = await cashBalance();
      const row = await adjust("2026-03-31", {
        basisAdjustment: -500,
        totalAmount: 500,
      });
      expect((await stored(row.id)).totalAmount).toBe(0);
      expect(await cashBalance()).toBe(cashBefore);
    });

    it("applies from its own date: an earlier sale keeps its gain, a later one changes", async () => {
      const sell = (quantity: number, date: string) =>
        create({
          action: InvestmentAction.SELL,
          transactionDate: date,
          quantity,
          price: 12,
          commission: 0,
        });
      await sell(400, "2026-02-10");
      await sell(600, "2026-06-10");
      expect(await realizedGains()).toEqual([600, 900]);

      // 600 units of cost 6,300 are left on the adjustment's date.
      await adjust("2026-03-31", { targetCostBasis: 6000 });

      expect(await realizedGains()).toEqual([600, 1200]);
    });

    it("leaves the period's flows and gain as they were in the capital gains report", async () => {
      await dataSource.query(
        `INSERT INTO security_prices (security_id, price_date, close_price, source)
         VALUES ($1, '2026-02-27', 11, 'manual'), ($1, '2026-03-31', 11, 'manual')
         ON CONFLICT DO NOTHING`,
        [securityId],
      );
      const march = () =>
        withUserContext(userId, () =>
          investments.getCapitalGainsByMonth(userId, {
            accountIds: [brokerageId],
            startDate: "2026-03-01",
            endDate: "2026-03-31",
          }),
        );
      const before = await march();
      await adjust("2026-03-31", { basisAdjustment: -500 });
      const after = await march();

      expect(before).toHaveLength(1);
      expect(after).toHaveLength(1);
      expect(after[0].totalCapitalGain).toBe(0);
      expect(after[0].totalCapitalGain).toBe(before[0].totalCapitalGain);
      expect(after[0].realizedGain).toBe(before[0].realizedGain);
    });
  });

  describe("section 4: a refusal has written nothing", () => {
    const refused = async (
      statement: Record<string, unknown>,
      message: RegExp,
      date = "2026-03-31",
    ) => {
      const rows = await rowCount();
      await expect(adjust(date, statement)).rejects.toThrow(message);
      expect(await rowCount()).toBe(rows);
    };

    it("refuses a change with nothing to adjust, or below zero", async () => {
      await buy(10, 50, "2026-01-10");
      await refused({}, /one of the two/);
      await refused(
        { basisAdjustment: -5, targetCostBasis: 480 },
        /no longer gives the cost basis you entered/,
      );
      await refused({ basisAdjustment: 0 }, /would not change it/);
      await refused({ targetCostBasis: 500 }, /would not change it/);
      await refused({ basisAdjustment: -500.01 }, /below zero/);
      await refused({ basisAdjustment: -5, quantity: 1 }, /cost basis only/);
      await refused({ basisAdjustment: -5, price: 1 }, /cost basis only/);
      await refused(
        { basisAdjustment: -5, fundingAccountId: cashId },
        /cost basis only/,
      );
      expect(await holding()).toEqual({ quantity: 10, costBasis: 500 });
    });

    it("refuses a date before the shares, and a position sold by then", async () => {
      await buy(10, 50, "2026-01-10");
      await refused({ basisAdjustment: -5 }, /holds no XEQT/, "2026-01-09");
      await create({
        action: InvestmentAction.SELL,
        transactionDate: "2026-02-01",
        quantity: 10,
        price: 60,
        commission: 0,
      });
      await refused({ basisAdjustment: -5 }, /holds no XEQT/);
    });

    it("refuses a short position and an unknown basis, naming the entry to correct", async () => {
      await create({
        action: InvestmentAction.SHORT_SELL,
        transactionDate: "2026-01-10",
        quantity: 10,
        price: 50,
        commission: 0,
      });
      await refused({ basisAdjustment: 5 }, /is short on/);

      securityId = await createSecurity("VCN", "USD");
      await buy(10, 50, "2026-01-10");
      await create({
        action: InvestmentAction.ADD_SHARES,
        transactionDate: "2026-02-15",
        quantity: 5,
      });
      await refused({ targetCostBasis: 700 }, /unknown since 2026-02-15/);
      expect(await basisAt("2026-03-31")).toEqual({
        quantity: 15,
        costBasis: null,
        basisUnknownSince: "2026-02-15",
        currencyCode: "USD",
      });
    });

    it("refuses the change on another action, which the server alone may set", async () => {
      const rows = await rowCount();
      await expect(
        create({
          action: InvestmentAction.BUY,
          transactionDate: "2026-01-10",
          quantity: 1,
          price: 1,
          basisAdjustment: 5,
        }),
      ).rejects.toThrow(/Only an Adjust Cost Basis/);
      expect(await rowCount()).toBe(rows);
    });
  });

  describe("editing", () => {
    it("moves, restates and leaves alone as asked", async () => {
      const purchase = await buy(1000, 10.5, "2026-01-10");
      const row = await adjust("2026-03-31", { targetCostBasis: 10000 });

      await update(row.id, { targetCostBasis: 10200 });
      expect((await stored(row.id)).basisAdjustment).toBe(-300);
      expect(await holding()).toEqual({ quantity: 1000, costBasis: 10200 });

      // The purchase is corrected: the stored change stays what was approved.
      await update(purchase.id, { price: 11 });
      expect(await holding()).toEqual({ quantity: 1000, costBasis: 10700 });

      // The purchase is moved after the adjustment, which now does nothing;
      // its note is still editable, its amount is judged again.
      await update(purchase.id, { transactionDate: "2026-04-15" });
      expect(await holding()).toEqual({ quantity: 1000, costBasis: 11000 });
      await update(row.id, {
        description: "Statement, page 2",
        basisAdjustment: -300,
      });
      expect((await stored(row.id)).description).toBe("Statement, page 2");
      await expect(update(row.id, { basisAdjustment: -200 })).rejects.toThrow(
        /holds no XEQT/,
      );
      expect((await stored(row.id)).basisAdjustment).toBe(-300);
    });

    it("turns a purchase into an adjustment and back, leaving no cash behind", async () => {
      await buy(1000, 10.5, "2026-01-10");
      const cashAfterFirst = await cashBalance();
      const second = await buy(10, 10, "2026-02-10");
      expect(await cashBalance()).toBe(cashAfterFirst - 100);

      await update(second.id, {
        action: InvestmentAction.ADJUST_COST_BASIS,
        basisAdjustment: 250,
        quantity: null,
        price: null,
        fundingAccountId: null,
      });
      expect(await stored(second.id)).toMatchObject({
        basisAdjustment: 250,
        quantity: 0,
        price: null,
        totalAmount: 0,
        transactionId: null,
      });
      expect(await cashBalance()).toBe(cashAfterFirst);
      expect(await holding()).toEqual({ quantity: 1000, costBasis: 10750 });

      await update(second.id, {
        action: InvestmentAction.BUY,
        quantity: 10,
        price: 10,
      });
      expect((await stored(second.id)).basisAdjustment).toBeNull();
      expect(await cashBalance()).toBe(cashAfterFirst - 100);
      expect(await holding()).toEqual({ quantity: 1010, costBasis: 10600 });
    });
  });

  describe("VOID, undo and redo", () => {
    it("gives the basis back while VOID, and judges the return", async () => {
      const purchase = await buy(10, 50, "2026-01-10");
      const row = await adjust("2026-03-31", { basisAdjustment: -400 });
      expect(await holding()).toEqual({ quantity: 10, costBasis: 100 });

      await setStatus(row.id, TransactionStatus.VOID);
      expect(await holding()).toEqual({ quantity: 10, costBasis: 500 });
      await setStatus(row.id, TransactionStatus.UNRECONCILED);
      expect(await holding()).toEqual({ quantity: 10, costBasis: 100 });

      await setStatus(row.id, TransactionStatus.VOID);
      await update(purchase.id, { price: 30 });
      await expect(
        setStatus(row.id, TransactionStatus.UNRECONCILED),
      ).rejects.toThrow(/below zero/);
      await expect(
        update(row.id, { status: TransactionStatus.UNRECONCILED }),
      ).rejects.toThrow(/below zero/);
      expect((await stored(row.id)).status).toBe(TransactionStatus.VOID);
      expect(await holding()).toEqual({ quantity: 10, costBasis: 300 });
    });

    it("undoes and redoes the entry, and undoes its deletion", async () => {
      await buy(10, 50, "2026-01-10");
      await settlePendingHistoryWrites();
      const undo = () => withUserContext(userId, () => history.undo(userId));
      const redo = () => withUserContext(userId, () => history.redo(userId));

      const row = await adjust("2026-03-31", { basisAdjustment: -100 });
      await settlePendingHistoryWrites();
      await undo();
      expect(await holding()).toEqual({ quantity: 10, costBasis: 500 });
      await redo();
      expect(await holding()).toEqual({ quantity: 10, costBasis: 400 });
      expect((await stored(row.id)).basisAdjustment).toBe(-100);

      await withUserContext(userId, () => investments.remove(userId, row.id));
      await settlePendingHistoryWrites();
      expect(await holding()).toEqual({ quantity: 10, costBasis: 500 });
      await undo();
      expect(await holding()).toEqual({ quantity: 10, costBasis: 400 });
    });
  });

  it("reads for the form what the write is judged against", async () => {
    await buy(10, 50, "2026-01-10");
    const row = await adjust("2026-03-31", { basisAdjustment: -100 });

    expect(await basisAt("2026-03-30")).toMatchObject({ costBasis: 500 });
    // A new row of the date comes after it; the row itself is edited from
    // the basis it changed.
    expect(await basisAt("2026-03-31")).toMatchObject({ costBasis: 400 });
    expect(await basisAt("2026-03-31", row.id)).toEqual({
      quantity: 10,
      costBasis: 500,
      basisUnknownSince: null,
      currencyCode: "USD",
    });
  });

  it("previews what the commit stores", async () => {
    await buy(10, 50, "2026-01-10");
    const preview = await withUserContext(userId, () =>
      investments.prepareCreateInvestmentSingle(userId, {
        accountName: "Brokerage",
        action: InvestmentAction.ADJUST_COST_BASIS,
        date: "2026-03-31",
        securityQuery: "XEQT",
        targetCostBasis: 412.34,
      }),
    );
    expect(preview).toMatchObject({
      basisAdjustment: -87.66,
      costBasisBefore: 500,
      costBasisAfter: 412.34,
      quantity: null,
      price: null,
      totalAmount: 0,
      cashAmount: null,
    });

    const row = await adjust("2026-03-31", {
      basisAdjustment: preview.basisAdjustment,
    });
    const edit = await withUserContext(userId, () =>
      investments.prepareUpdateInvestmentSingle(userId, {
        transactionId: row.id,
        targetCostBasis: 450,
      }),
    );
    expect(edit).toMatchObject({
      basisAdjustment: -50,
      costBasisBefore: 500,
      costBasisAfter: 450,
    });
  });

  it("keeps the change in the security's currency and converts it at the row's own rate", async () => {
    securityId = await createSecurity("VOO", "CAD");
    await create({
      action: InvestmentAction.BUY,
      transactionDate: "2026-01-10",
      quantity: 100,
      price: 10,
      commission: 0,
      exchangeRate: 1.3,
    });
    await adjust("2026-03-31", { basisAdjustment: 50, exchangeRate: 1.4 });
    expect(await holding()).toEqual({ quantity: 100, costBasis: 1050 });
    expect(await basisAt("2026-04-01")).toMatchObject({
      costBasis: 1050,
      currencyCode: "CAD",
    });

    await create({
      action: InvestmentAction.SELL,
      transactionDate: "2026-05-01",
      quantity: 100,
      price: 12,
      commission: 0,
      exchangeRate: 1.4,
    });
    // Proceeds 1,680 less a cost of 1,300 and 70.
    expect(await realizedGains()).toEqual([310]);
  });

  it("saves the first of two statements in one batch and refuses the second, which was worked out before it", async () => {
    await buy(100, 9, "2026-01-10");
    const statement = (date: string, targetCostBasis: number) => ({
      accountName: "Brokerage",
      action: InvestmentAction.ADJUST_COST_BASIS,
      date,
      securityQuery: "XEQT",
      targetCostBasis,
    });
    const prep = await withUserContext(userId, () =>
      investments.prepareCreateInvestmentBulk(userId, [
        statement("2026-01-31", 1000),
        statement("2026-02-28", 1200),
      ]),
    );
    expect(prep.okPreviews.map((p) => p.basisAdjustment)).toEqual([100, 300]);

    const result = await withUserContext(userId, () =>
      investments.createBulk(
        userId,
        prep.okPreviews.map((preview) => ({
          accountId: brokerageId,
          securityId,
          action: InvestmentAction.ADJUST_COST_BASIS,
          transactionDate: preview.transactionDate,
          ...basisAdjustmentWriteFields(preview),
        })) as any,
      ),
    );

    expect(result.created).toHaveLength(1);
    expect(result.skipped).toEqual([
      {
        index: 1,
        reason: expect.stringContaining("is $1,000.00, so this change"),
      },
    ]);
    // Never 1,300, which neither statement says.
    expect(await holding()).toEqual({ quantity: 100, costBasis: 1000 });
  });

  it("gives the statement's basis to shares transferred in from an account corrected since", async () => {
    const source = await createTestAccount(dataSource, userId, {
      name: "Old Broker",
      openingBalance: 0,
      currentBalance: 0,
    });
    await dataSource.manager.update(Account, source.id, {
      accountType: AccountType.INVESTMENT,
      accountSubType: AccountSubType.INVESTMENT_BROKERAGE,
    });
    const bought = await create({
      accountId: source.id,
      action: InvestmentAction.ADD_SHARES,
      transactionDate: "2026-01-10",
      quantity: 100,
      price: 100,
    });
    await withUserContext(userId, () =>
      investments.transferSecurity(userId, {
        fromAccountId: source.id,
        toAccountId: brokerageId,
        securityId,
        transactionDate: "2026-02-10",
        quantity: 100,
        costPerShare: 100,
      }),
    );
    // The leg's own price still says 100 a share.
    await update(bought.id, { price: 95 });
    expect(await basisAt("2026-03-31")).toMatchObject({ costBasis: 9500 });

    const row = await adjust("2026-03-31", { targetCostBasis: 10000 });

    expect((await stored(row.id)).basisAdjustment).toBe(500);
    expect(await holding()).toEqual({ quantity: 100, costBasis: 10000 });
  });

  it("resolves two targets one after the other, so the second finds nothing left to change", async () => {
    await buy(1000, 10.5, "2026-01-10");
    const results = await Promise.allSettled([
      adjust("2026-03-31", { targetCostBasis: 10000 }),
      adjust("2026-03-31", { targetCostBasis: 10000 }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([
      "fulfilled",
      "rejected",
    ]);
    expect(await holding()).toEqual({ quantity: 1000, costBasis: 10000 });
  });
});
