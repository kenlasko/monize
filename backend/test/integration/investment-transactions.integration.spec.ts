import { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";
import { InvestmentTransactionsService } from "@/securities/investment-transactions.service";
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
});
