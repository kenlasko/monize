import { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";
import { InvestmentTransactionsService } from "@/securities/investment-transactions.service";
import { HoldingsService } from "@/securities/holdings.service";
import { notExerciseStockLegSql } from "@/securities/option-exercise.util";
import { SecuritiesModule } from "@/securities/securities.module";
import { SecuritiesService } from "@/securities/securities.service";
import {
  Account,
  AccountSubType,
  AccountType,
} from "@/accounts/entities/account.entity";
import { Transaction } from "@/transactions/entities/transaction.entity";
import {
  InvestmentTransaction,
  InvestmentAction,
} from "@/securities/entities/investment-transaction.entity";
import {
  createIntegrationModule,
  cleanTables,
  createTestUserDirect,
} from "../helpers/integration-setup";
import { withUserContext } from "@/common/db/with-context";
import { createTestAccount } from "../helpers/test-factories";

describe("InvestmentTransactionsService funding account changes (integration)", () => {
  let module: TestingModule;
  let service: InvestmentTransactionsService;
  let dataSource: DataSource;
  let userId: string;
  let brokerageAccountId: string;
  let linkedCashAccountId: string;
  let fundingAccountA: string;
  let fundingAccountB: string;
  let securityId: string;

  beforeAll(async () => {
    module = await createIntegrationModule([SecuritiesModule]);
    service = module.get(InvestmentTransactionsService);
    dataSource = module.get(DataSource);
  });

  afterAll(async () => {
    await module.close();
  });

  beforeEach(async () => {
    await cleanTables(dataSource, [
      "action_history",
      "holdings",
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
      "users",
    ]);
    await dataSource.query(
      `INSERT INTO currencies (code, name, symbol, decimal_places) VALUES ('USD', 'US Dollar', '$', 2) ON CONFLICT DO NOTHING`,
    );

    const user = await createTestUserDirect(dataSource);
    userId = user.id;

    const cash = await createTestAccount(dataSource, userId, {
      name: "Brokerage Cash",
      openingBalance: 0,
      currentBalance: 0,
    });
    await dataSource.manager.update(Account, cash.id, {
      accountType: AccountType.INVESTMENT,
      accountSubType: AccountSubType.INVESTMENT_CASH,
    });
    linkedCashAccountId = cash.id;

    const brokerage = await createTestAccount(dataSource, userId, {
      name: "Brokerage",
      openingBalance: 0,
      currentBalance: 0,
    });
    await dataSource.manager.update(Account, brokerage.id, {
      accountType: AccountType.INVESTMENT,
      accountSubType: AccountSubType.INVESTMENT_BROKERAGE,
      linkedAccountId: linkedCashAccountId,
    });
    brokerageAccountId = brokerage.id;

    const accountA = await createTestAccount(dataSource, userId, {
      name: "Funding A",
      openingBalance: 10000,
      currentBalance: 10000,
    });
    fundingAccountA = accountA.id;

    const accountB = await createTestAccount(dataSource, userId, {
      name: "Funding B",
      openingBalance: 10000,
      currentBalance: 10000,
    });
    fundingAccountB = accountB.id;

    const securitiesService = module.get(SecuritiesService);
    const security = await withUserContext(userId, () =>
      securitiesService.create(userId, {
        symbol: "AAPL",
        name: "Apple Inc.",
        securityType: "STOCK" as any,
        currencyCode: "USD",
      } as any),
    );
    securityId = security.id;
  });

  it("moves the debit from old funding account to new funding account when fundingAccountId is changed", async () => {
    const buy = await withUserContext(userId, () =>
      service.create(userId, {
        accountId: brokerageAccountId,
        action: InvestmentAction.BUY,
        transactionDate: "2026-01-15",
        securityId,
        fundingAccountId: fundingAccountA,
        quantity: 10,
        price: 100,
        commission: 0,
      }),
    );

    // After buy: A should be debited by 1000, B unchanged, linked cash unchanged
    let a = await dataSource.manager.findOneOrFail(Account, {
      where: { id: fundingAccountA },
    });
    let b = await dataSource.manager.findOneOrFail(Account, {
      where: { id: fundingAccountB },
    });
    let cash = await dataSource.manager.findOneOrFail(Account, {
      where: { id: linkedCashAccountId },
    });
    expect(Number(a.currentBalance)).toBe(9000);
    expect(Number(b.currentBalance)).toBe(10000);
    expect(Number(cash.currentBalance)).toBe(0);

    const txInA = await dataSource.manager.find(Transaction, {
      where: { accountId: fundingAccountA, userId },
    });
    expect(txInA).toHaveLength(1);
    expect(Number(txInA[0].amount)).toBe(-1000);

    // Now switch funding account to B
    await withUserContext(userId, () =>
      service.update(userId, buy.id, {
        fundingAccountId: fundingAccountB,
      }),
    );

    a = await dataSource.manager.findOneOrFail(Account, {
      where: { id: fundingAccountA },
    });
    b = await dataSource.manager.findOneOrFail(Account, {
      where: { id: fundingAccountB },
    });
    cash = await dataSource.manager.findOneOrFail(Account, {
      where: { id: linkedCashAccountId },
    });

    expect(Number(a.currentBalance)).toBe(10000); // refunded
    expect(Number(b.currentBalance)).toBe(9000); // debited
    expect(Number(cash.currentBalance)).toBe(0); // untouched

    // And the cash transactions follow: none in A, one in B
    const txInAAfter = await dataSource.manager.find(Transaction, {
      where: { accountId: fundingAccountA, userId },
    });
    const txInBAfter = await dataSource.manager.find(Transaction, {
      where: { accountId: fundingAccountB, userId },
    });
    expect(txInAAfter).toHaveLength(0);
    expect(txInBAfter).toHaveLength(1);
    expect(Number(txInBAfter[0].amount)).toBe(-1000);

    // The investment transaction itself should now point to fundingAccountB
    const reloaded = await dataSource.manager.findOneOrFail(
      InvestmentTransaction,
      { where: { id: buy.id } },
    );
    expect(reloaded.fundingAccountId).toBe(fundingAccountB);
  });

  // INV-OPTION-002, docs/specs/stock-options.md section 7.1 and table A.
  describe("an option's expiry", () => {
    let optionId: string;

    beforeEach(async () => {
      const securitiesService = module.get(SecuritiesService);
      const option = await withUserContext(userId, () =>
        securitiesService.create(userId, {
          symbol: "AAPL260116C00200000",
          name: "AAPL Jan 2026 200 call",
          securityType: "OPTION" as any,
          currencyCode: "USD",
          expirationDate: "2026-01-16",
        } as any),
      );
      optionId = option.id;

      for (const dto of [
        {
          action: InvestmentAction.BUY_TO_OPEN,
          transactionDate: "2025-11-03",
          quantity: 200,
          price: 3.5,
          commission: 1.3,
        },
        {
          action: InvestmentAction.SELL_TO_CLOSE,
          transactionDate: "2025-12-01",
          quantity: 100,
          price: 5,
          commission: 0.65,
        },
      ]) {
        await withUserContext(userId, () =>
          service.create(userId, {
            accountId: brokerageAccountId,
            securityId: optionId,
            ...dto,
          }),
        );
      }
    });

    const cashBalance = async () =>
      Number(
        (
          await dataSource.manager.findOneOrFail(Account, {
            where: { id: linkedCashAccountId },
          })
        ).currentBalance,
      );
    const optionRows = () =>
      dataSource.manager.find(InvestmentTransaction, {
        where: { userId, securityId: optionId },
      });

    it("stores the derived quantity, moves no cash and leaves no holding", async () => {
      const before = await cashBalance();
      // -701.30 + 499.35: the premium and the close, nothing more.
      expect(before).toBeCloseTo(-201.95, 2);

      const expiry = await withUserContext(userId, () =>
        service.create(userId, {
          accountId: brokerageAccountId,
          securityId: optionId,
          action: InvestmentAction.EXPIRATION,
          transactionDate: "2026-01-16",
        }),
      );

      const stored = await dataSource.manager.findOneOrFail(
        InvestmentTransaction,
        { where: { id: expiry.id } },
      );
      expect(Number(stored.quantity)).toBe(100);
      expect(stored.price).toBeNull();
      expect(Number(stored.totalAmount)).toBe(0);
      expect(stored.transactionId).toBeNull();
      expect(await cashBalance()).toBeCloseTo(before, 2);

      const holdings: Array<{ quantity: string }> = await dataSource.query(
        `SELECT quantity FROM holdings WHERE account_id = $1 AND security_id = $2`,
        [brokerageAccountId, optionId],
      );
      expect(holdings.every((h) => Number(h.quantity) === 0)).toBe(true);
    });

    it("refuses a second expiry, a stated quantity that differs and an expiry on a stock, writing nothing", async () => {
      await withUserContext(userId, () =>
        service.create(userId, {
          accountId: brokerageAccountId,
          securityId: optionId,
          action: InvestmentAction.EXPIRATION,
          transactionDate: "2026-01-16",
        }),
      );
      const rowsBefore = (await optionRows()).length;
      const cashBefore = await cashBalance();

      await expect(
        withUserContext(userId, () =>
          service.create(userId, {
            accountId: brokerageAccountId,
            securityId: optionId,
            action: InvestmentAction.EXPIRATION,
            transactionDate: "2026-01-17",
          }),
        ),
      ).rejects.toThrow(/No position/);
      await expect(
        withUserContext(userId, () =>
          service.create(userId, {
            accountId: brokerageAccountId,
            securityId: optionId,
            action: InvestmentAction.EXPIRATION,
            transactionDate: "2025-12-15",
            quantity: 200,
          }),
        ),
      ).rejects.toThrow(/closes the whole position/);
      await expect(
        withUserContext(userId, () =>
          service.create(userId, {
            accountId: brokerageAccountId,
            securityId,
            action: InvestmentAction.EXPIRATION,
            transactionDate: "2026-01-16",
          }),
        ),
      ).rejects.toThrow(/type Option/);

      expect((await optionRows()).length).toBe(rowsBefore);
      expect(await cashBalance()).toBeCloseTo(cashBefore, 2);
    });

    it("refuses deleting the closing sale while the expiry still closes the old position", async () => {
      await withUserContext(userId, () =>
        service.create(userId, {
          accountId: brokerageAccountId,
          securityId: optionId,
          action: InvestmentAction.EXPIRATION,
          transactionDate: "2026-01-16",
        }),
      );
      const sale = (await optionRows()).find(
        (r) => r.action === InvestmentAction.SELL_TO_CLOSE,
      )!;

      await expect(
        withUserContext(userId, () => service.remove(userId, sale.id)),
      ).rejects.toThrow(/expiry of AAPL260116C00200000 on 2026-01-16/);
      expect((await optionRows()).some((r) => r.id === sale.id)).toBe(true);
    });
  });

  // INV-OPTION-003 (SO-3) and INV-OPTION-004 (SO-6),
  // docs/specs/stock-options.md section 6.3 and table C.
  describe("an option's exercise and assignment", () => {
    let callId: string;
    let openId: string;

    const createOption = async (
      symbol: string,
      optionRight: "CALL" | "PUT",
      strikePrice: number,
    ) => {
      const securitiesService = module.get(SecuritiesService);
      const option = await withUserContext(userId, () =>
        securitiesService.create(userId, {
          symbol,
          name: `${symbol} option`,
          securityType: "OPTION" as any,
          currencyCode: "USD",
          expirationDate: "2026-06-19",
          underlyingSecurityId: securityId,
          optionRight,
          strikePrice,
          contractSize: 100,
        } as any),
      );
      return option.id;
    };

    beforeEach(async () => {
      callId = await createOption("AAPL260619C00060000", "CALL", 60);
      const open = await withUserContext(userId, () =>
        service.create(userId, {
          accountId: brokerageAccountId,
          securityId: callId,
          action: InvestmentAction.BUY_TO_OPEN,
          transactionDate: "2026-02-02",
          quantity: 100,
          price: 3.5,
          commission: 0.65,
        }),
      );
      openId = open.id;
    });

    const cashBalance = async () =>
      Number(
        (
          await dataSource.manager.findOneOrFail(Account, {
            where: { id: linkedCashAccountId },
          })
        ).currentBalance,
      );
    const row = (id: string) =>
      dataSource.manager.findOneOrFail(InvestmentTransaction, {
        where: { id },
      });
    const holding = async (sid: string) => {
      const rows: Array<{ quantity: string; average_cost: string }> =
        await dataSource.query(
          `SELECT quantity, average_cost FROM holdings WHERE account_id = $1 AND security_id = $2`,
          [brokerageAccountId, sid],
        );
      return rows[0]
        ? {
            quantity: Number(rows[0].quantity),
            averageCost: Number(rows[0].average_cost),
          }
        : null;
    };
    const exercise = (quantity = 100) =>
      withUserContext(userId, () =>
        service.create(userId, {
          accountId: brokerageAccountId,
          securityId: callId,
          action: InvestmentAction.EXERCISE,
          transactionDate: "2026-03-20",
          quantity,
        }),
      );

    it("writes a linked BUY of the underlying at the strike carrying the call's basis (table C)", async () => {
      const before = await cashBalance();
      expect(before).toBeCloseTo(-350.65, 2);

      const optionLeg = await exercise();

      const option = await row(optionLeg.id);
      expect(option.action).toBe(InvestmentAction.EXERCISE);
      expect(Number(option.quantity)).toBe(100);
      expect(Number(option.price)).toBe(60);
      expect(Number(option.totalAmount)).toBe(0);
      expect(option.transactionId).toBeNull();
      expect(option.linkedTransactionId).not.toBeNull();
      // The option leg is no stock leg.
      expect(option.exerciseLeg).toBe(false);

      const stock = await row(option.linkedTransactionId!);
      expect(stock.action).toBe(InvestmentAction.BUY);
      expect(stock.securityId).toBe(securityId);
      expect(Number(stock.quantity)).toBe(100);
      expect(Number(stock.price)).toBe(60);
      expect(Number(stock.totalAmount)).toBe(6000);
      expect(stock.linkedTransactionId).toBe(option.id);
      // The column, not the link, marks the stock leg (spec 6.3).
      expect(stock.exerciseLeg).toBe(true);
      expect(Number(stock.basisAdjustment)).toBeCloseTo(350.65, 8);

      // The strike's cash, and nothing for the option leg.
      expect(await cashBalance()).toBeCloseTo(before - 6000, 2);
      expect((await holding(callId))?.quantity ?? 0).toBe(0);
      const shares = await holding(securityId);
      expect(shares?.quantity).toBe(100);
      expect(shares?.averageCost).toBeCloseTo(63.5065, 4);
    });

    it("re-derives the stock leg's adjustment and the stock's basis when the opening trade's price changes (SO-6)", async () => {
      const optionLeg = await exercise();
      const stockId = (await row(optionLeg.id)).linkedTransactionId!;

      await withUserContext(userId, () =>
        service.update(userId, openId, { price: 4 }),
      );

      expect(Number((await row(stockId)).basisAdjustment)).toBeCloseTo(
        400.65,
        8,
      );
      expect((await holding(securityId))?.averageCost).toBeCloseTo(64.0065, 4);
    });

    it("re-derives the stock leg of an exercise in another account when the moved call's opening trade changes (SO-6)", async () => {
      // The call is bought here, moved to a second brokerage and exercised
      // there, its stock settling back here. The opening trade's edit
      // rebuilds (this account, the call); the exercise in the other account
      // relieved what that trade cost, carried across by the move.
      const other = await createTestAccount(dataSource, userId, {
        name: "Brokerage B",
        openingBalance: 0,
        currentBalance: 0,
      });
      await dataSource.manager.update(Account, other.id, {
        accountType: AccountType.INVESTMENT,
        accountSubType: AccountSubType.INVESTMENT_BROKERAGE,
      });
      await withUserContext(userId, () =>
        service.transferSecurity(userId, {
          fromAccountId: brokerageAccountId,
          toAccountId: other.id,
          securityId: callId,
          transactionDate: "2026-03-01",
          quantity: 100,
          costPerShare: 3.5065,
        }),
      );
      const optionLeg = await withUserContext(userId, () =>
        service.create(userId, {
          accountId: other.id,
          settlementAccountId: brokerageAccountId,
          securityId: callId,
          action: InvestmentAction.EXERCISE,
          transactionDate: "2026-03-20",
          quantity: 100,
        }),
      );
      const stockId = (await row(optionLeg.id)).linkedTransactionId!;
      expect(Number((await row(stockId)).basisAdjustment)).toBeCloseTo(
        350.65,
        8,
      );

      await withUserContext(userId, () =>
        service.update(userId, openId, { price: 4 }),
      );

      expect(Number((await row(stockId)).basisAdjustment)).toBeCloseTo(
        400.65,
        8,
      );
      expect((await holding(securityId))?.averageCost).toBeCloseTo(64.0065, 4);
    });

    it("rewrites both legs when either leg's units change", async () => {
      const optionLeg = await exercise();
      const stockId = (await row(optionLeg.id)).linkedTransactionId!;

      await withUserContext(userId, () =>
        service.update(userId, stockId, { quantity: 50 }),
      );

      expect(Number((await row(optionLeg.id)).quantity)).toBe(50);
      const stock = await row(stockId);
      expect(Number(stock.quantity)).toBe(50);
      expect(Number(stock.totalAmount)).toBe(3000);
      expect(Number(stock.basisAdjustment)).toBeCloseTo(175.325, 8);
      expect(stock.exerciseLeg).toBe(true);
      expect(await cashBalance()).toBeCloseTo(-350.65 - 3000, 2);
      expect((await holding(callId))?.quantity).toBe(50);

      await expect(
        withUserContext(userId, () =>
          service.update(userId, stockId, { price: 61 }),
        ),
      ).rejects.toThrow(/at its strike/);
    });

    it("deletes both legs and the stock leg's cash when either is deleted", async () => {
      const optionLeg = await exercise();
      const stockId = (await row(optionLeg.id)).linkedTransactionId!;

      await withUserContext(userId, () => service.remove(userId, stockId));

      const left = await dataSource.manager.find(InvestmentTransaction, {
        where: { userId },
      });
      expect(left.map((r) => r.id)).toEqual([openId]);
      expect(await cashBalance()).toBeCloseTo(-350.65, 2);
      expect((await holding(callId))?.quantity).toBe(100);
      expect((await holding(securityId))?.quantity ?? 0).toBe(0);
    });

    // The KMyMoney import links a BUY to its accrued-interest INTEREST
    // companion (kmy-map-investments.ts). Such a row is no stock leg: its
    // NULL basis_adjustment is no adjustment, its cost stays known, and its
    // price is a quote; the exercise's leg, marked by the column, is none.
    it("keeps the basis of a BUY linked to its accrued interest, and reads only the marked leg as a stock leg", async () => {
      const optionLeg = await exercise();
      const stockId = (await row(optionLeg.id)).linkedTransactionId!;
      const bondId = (
        await withUserContext(userId, () =>
          module.get(SecuritiesService).create(userId, {
            symbol: "BOND1",
            name: "A bond",
            securityType: "BOND" as any,
            currencyCode: "USD",
          } as any),
        )
      ).id;
      const buy = await withUserContext(userId, () =>
        service.create(userId, {
          accountId: brokerageAccountId,
          securityId: bondId,
          action: InvestmentAction.BUY,
          transactionDate: "2026-03-02",
          quantity: 10,
          price: 98,
          commission: 5,
        }),
      );
      const [interest]: Array<{ id: string }> = await dataSource.query(
        `INSERT INTO investment_transactions
           (user_id, account_id, security_id, action, transaction_date,
            quantity, price, commission, total_amount, linked_transaction_id)
         VALUES ($1, $2, $3, 'INTEREST', '2026-03-02', NULL, 12.5, 0, 12.5, $4)
         RETURNING id`,
        [userId, brokerageAccountId, bondId, buy.id],
      );
      await dataSource.query(
        `UPDATE investment_transactions SET linked_transaction_id = $1 WHERE id = $2`,
        [interest.id, buy.id],
      );

      await withUserContext(userId, () =>
        module.get(HoldingsService).rebuildFromTransactions(userId),
      );

      const linkedBuy = await row(buy.id);
      expect(linkedBuy.linkedTransactionId).toBe(interest.id);
      expect(linkedBuy.exerciseLeg).toBe(false);
      expect(linkedBuy.basisAdjustment).toBeNull();
      // 10 x 98 + 5: the purchase's own cost, not an unknown option basis.
      expect((await holding(bondId))?.averageCost).toBeCloseTo(98.5, 4);
      expect((await holding(securityId))?.averageCost).toBeCloseTo(63.5065, 4);

      const notLegs: Array<{ id: string }> = await dataSource.query(
        `SELECT it.id FROM investment_transactions it
          WHERE it.user_id = $1 AND it.action IN ('BUY', 'SELL')
            AND ${notExerciseStockLegSql("it")}`,
        [userId],
      );
      const ids = notLegs.map((r) => r.id);
      expect(ids).toContain(buy.id);
      expect(ids).not.toContain(stockId);
    });

    it("refuses more units than the long holds, writing nothing", async () => {
      await expect(exercise(150)).rejects.toThrow(/at most the 100 units/);
      const rows = await dataSource.manager.find(InvestmentTransaction, {
        where: { userId },
      });
      expect(rows.map((r) => r.id)).toEqual([openId]);
      expect(await cashBalance()).toBeCloseTo(-350.65, 2);
    });

    it("buys the stock less the credit when a written put is assigned (table B)", async () => {
      const putId = await createOption("AAPL260619P00050000", "PUT", 50);
      await withUserContext(userId, () =>
        service.create(userId, {
          accountId: brokerageAccountId,
          securityId: putId,
          action: InvestmentAction.SELL_TO_OPEN,
          transactionDate: "2026-02-02",
          quantity: 100,
          price: 2,
          commission: 0.65,
        }),
      );

      const optionLeg = await withUserContext(userId, () =>
        service.create(userId, {
          accountId: brokerageAccountId,
          securityId: putId,
          action: InvestmentAction.ASSIGNMENT,
          transactionDate: "2026-03-20",
          quantity: 100,
        }),
      );

      const stock = await row((await row(optionLeg.id)).linkedTransactionId!);
      expect(stock.action).toBe(InvestmentAction.BUY);
      expect(Number(stock.totalAmount)).toBe(5000);
      expect(Number(stock.basisAdjustment)).toBeCloseTo(-199.35, 8);
      expect((await holding(putId))?.quantity ?? 0).toBe(0);
      expect((await holding(securityId))?.averageCost).toBeCloseTo(48.0065, 4);
    });
  });
});
