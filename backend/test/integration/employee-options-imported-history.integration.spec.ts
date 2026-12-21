import { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";
import { InvestmentTransactionsService } from "@/securities/investment-transactions.service";
import { EmployeeOptionsService } from "@/securities/employee-options.service";
import { SecuritiesModule } from "@/securities/securities.module";
import { SecuritiesService } from "@/securities/securities.service";
import { settlePendingHistoryWrites } from "@/action-history/action-history.service";
import {
  Account,
  AccountSubType,
  AccountType,
} from "@/accounts/entities/account.entity";
import { InvestmentAction } from "@/securities/entities/investment-transaction.entity";
import { TransactionStatus } from "@/transactions/entities/transaction.entity";
import { withUserContext } from "@/common/db/with-context";
import {
  cleanTables,
  createIntegrationModule,
  createTestUserDirect,
} from "../helpers/integration-setup";
import { createTestAccount } from "../helpers/test-factories";

/**
 * docs/specs/stock-options.md sections 8 and 11, INV-OPTION-005: a file
 * import records a grant's history as the file has it, over-exercise
 * included, and a later write is refused only when it makes that
 * over-exercise worse. The history is a QIF file's Grant and Exercise with
 * no Vest rows.
 */
describe("Employee option history an import left over-exercised (integration)", () => {
  let module: TestingModule;
  let dataSource: DataSource;
  let investments: InvestmentTransactionsService;
  let userId: string;
  let brokerageId: string;
  let securityId: string;
  let grantRowId: string;

  beforeAll(async () => {
    module = await createIntegrationModule([SecuritiesModule]);
    dataSource = module.get(DataSource);
    investments = module.get(InvestmentTransactionsService);
  });

  afterAll(async () => {
    await settlePendingHistoryWrites();
    await module.close();
  });

  const as = <T>(fn: () => Promise<T>) => withUserContext(userId, fn);

  beforeEach(async () => {
    await settlePendingHistoryWrites();
    await cleanTables(dataSource, [
      "action_history",
      "holdings",
      "investment_transaction_charges",
      "investment_transactions",
      "securities",
      "transactions",
      "accounts",
      "monthly_account_balances",
      "users",
    ]);
    await dataSource.query(
      `INSERT INTO currencies (code, name, symbol, decimal_places) VALUES ('USD', 'US Dollar', '$', 2) ON CONFLICT DO NOTHING`,
    );
    userId = (await createTestUserDirect(dataSource)).id;
    const cash = await createTestAccount(dataSource, userId, {
      name: "Brokerage Cash",
      openingBalance: 0,
      currentBalance: 0,
    });
    await dataSource.manager.update(Account, cash.id, {
      accountType: AccountType.INVESTMENT,
      accountSubType: AccountSubType.INVESTMENT_CASH,
    });
    const brokerage = await createTestAccount(dataSource, userId, {
      name: "Brokerage",
      openingBalance: 0,
      currentBalance: 0,
    });
    await dataSource.manager.update(Account, brokerage.id, {
      accountType: AccountType.INVESTMENT,
      accountSubType: AccountSubType.INVESTMENT_BROKERAGE,
      linkedAccountId: cash.id,
    });
    brokerageId = brokerage.id;
    const stock = await as(() =>
      module.get(SecuritiesService).create(userId, {
        symbol: "ACME",
        name: "Acme Corp",
        securityType: "STOCK" as never,
        currencyCode: "USD",
      } as never),
    );
    const grant = await as(() =>
      module.get(EmployeeOptionsService).createGrant(userId, {
        accountId: brokerageId,
        name: "Acme grant",
        underlyingSecurityId: stock.id,
        grantDate: "2019-04-16",
        quantity: 1000,
        strikePrice: 4,
        expirationDate: "2029-04-16",
        taxKind: "NSO",
        vesting: {
          firstVestMonths: 12,
          firstVestPercent: 50,
          nextVestPercent: 50,
          nextVestPeriodMonths: 12,
        },
      }),
    );
    securityId = grant.securityId;
    grantRowId = grant.grantTransactionId;
    // As the file had it: the Grant and an Exercise of 500, no Vest.
    await dataSource.query(
      `DELETE FROM investment_transactions WHERE security_id = $1 AND action = 'OPTION_VEST'`,
      [securityId],
    );
    await dataSource.query(
      `INSERT INTO investment_transactions
         (user_id, account_id, security_id, action, transaction_date, quantity, price, total_amount)
       VALUES ($1, $2, $3, 'OPTION_EXERCISE', '2019-06-01', 500, 4, 0)`,
      [userId, brokerageId, securityId],
    );
  });

  const record = (
    action: InvestmentAction,
    transactionDate: string,
    quantity: number,
  ) =>
    as(() =>
      investments.create(userId, {
        accountId: brokerageId,
        securityId,
        action,
        transactionDate,
        quantity,
      }),
    );

  it("edits the grant row's description, voids it and takes a partial vest", async () => {
    const edited = await as(() =>
      investments.update(userId, grantRowId, { description: "From QIF" }),
    );
    expect(edited.description).toBe("From QIF");

    await as(() =>
      investments.updateStatus(userId, grantRowId, TransactionStatus.VOID),
    );

    const vest = await record(InvestmentAction.OPTION_VEST, "2019-08-01", 200);
    expect(vest.action).toBe(InvestmentAction.OPTION_VEST);
  });

  it("still refuses a second exercise, generic or from Employee options, writing nothing", async () => {
    await record(InvestmentAction.OPTION_VEST, "2019-08-01", 200);
    const count = async () =>
      Number(
        (
          await dataSource.query(
            `SELECT COUNT(*) AS n FROM investment_transactions WHERE user_id = $1`,
            [userId],
          )
        )[0].n,
      );
    const before = await count();

    await expect(
      record(InvestmentAction.OPTION_EXERCISE, "2019-09-01", 10),
    ).rejects.toThrow(
      "By 2019-09-01, 510 options of ACME ESO would be exercised in this account, but only 200 had vested.",
    );
    await expect(
      as(() =>
        module.get(EmployeeOptionsService).exercise(userId, securityId, {
          accountId: brokerageId,
          transactionDate: "2019-09-01",
          quantity: 10,
          form: "HOLD",
          marketPrice: 12,
        }),
      ),
    ).rejects.toThrow(/vested options of ACME ESO are outstanding/);
    expect(await count()).toBe(before);
  });
});
