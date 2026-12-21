import { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";
import { InvestmentTransactionsService } from "@/securities/investment-transactions.service";
import { EmployeeOptionsService } from "@/securities/employee-options.service";
import { SecuritiesModule } from "@/securities/securities.module";
import { SecuritiesService } from "@/securities/securities.service";
import { HoldingsService } from "@/securities/holdings.service";
import { syncExerciseBasisAdjustments } from "@/securities/option-exercise-basis";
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
import { withScopedDb } from "@/common/db/scoped-db";
import { withUserContext } from "@/common/db/with-context";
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
 * Employee stock options (docs/specs/stock-options.md sections 6.4, 8, 9
 * table E and 10; SO-4, INV-OPTION-005): the grant, the summary, the three
 * exercises to the cent, every refusal before any write, and the exercise's
 * rows as one entry on delete, edit, undo and the SO-6 sync.
 */
describe("Employee stock options (integration)", () => {
  let module: TestingModule;
  let dataSource: DataSource;
  let employeeOptions: EmployeeOptionsService;
  let investments: InvestmentTransactionsService;
  let userId: string;
  let brokerageId: string;
  let cashId: string;
  let stockId: string;

  const FK_LOOKUP = `
    SELECT conname, pg_get_constraintdef(oid) AS def FROM pg_constraint
     WHERE conrelid = 'investment_transactions'::regclass
       AND contype = 'f'
       AND confrelid = 'transactions'::regclass
       AND conkey = ARRAY[(SELECT attnum FROM pg_attribute
            WHERE attrelid = 'investment_transactions'::regclass
              AND attname = 'transaction_id')]`;
  let originalFk: { conname: string; def: string };

  beforeAll(async () => {
    module = await createIntegrationModule([SecuritiesModule]);
    dataSource = module.get(DataSource);
    employeeOptions = module.get(EmployeeOptionsService);
    investments = module.get(InvestmentTransactionsService);
    // The synchronize-built schema has NO ACTION here; database/schema.sql has
    // ON DELETE SET NULL, which the undo's delete of a cash row relies on (as
    // investment-undo-reconciled-lock.integration.spec.ts does).
    originalFk = (await dataSource.query(FK_LOOKUP))[0];
    await dataSource.query(
      `ALTER TABLE investment_transactions DROP CONSTRAINT "${originalFk.conname}"`,
    );
    await dataSource.query(
      `ALTER TABLE investment_transactions ADD CONSTRAINT "${originalFk.conname}"
         FOREIGN KEY (transaction_id) REFERENCES transactions(id) ON DELETE SET NULL`,
    );
  });

  afterAll(async () => {
    await settlePendingHistoryWrites();
    await dataSource.query(
      `ALTER TABLE investment_transactions DROP CONSTRAINT "${originalFk.conname}"`,
    );
    await dataSource.query(
      `ALTER TABLE investment_transactions ADD CONSTRAINT "${originalFk.conname}" ${originalFk.def}`,
    );
    await module.close();
  });

  beforeEach(async () => {
    await settlePendingHistoryWrites();
    await cleanTables(dataSource, [
      "action_history",
      "holdings",
      "security_prices",
      "investment_transaction_charges",
      "investment_transactions",
      "securities",
      "transaction_splits",
      "transactions",
      "accounts",
      "categories",
      "payees",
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
    cashId = cash.id;
    const brokerage = await createTestAccount(dataSource, userId, {
      name: "Brokerage",
      openingBalance: 0,
      currentBalance: 0,
    });
    await dataSource.manager.update(Account, brokerage.id, {
      accountType: AccountType.INVESTMENT,
      accountSubType: AccountSubType.INVESTMENT_BROKERAGE,
      linkedAccountId: cashId,
    });
    brokerageId = brokerage.id;

    const stock = await withUserContext(userId, () =>
      module.get(SecuritiesService).create(userId, {
        symbol: "ACME",
        name: "Acme Corp",
        securityType: "STOCK" as never,
        currencyCode: "USD",
      } as never),
    );
    stockId = stock.id;
  });

  const as = <T>(fn: () => Promise<T>) => withUserContext(userId, fn);

  /** 50 options at 350: 25 vest on 2020-04-16, 25 on 2021-04-16; expiry 2029-04-16. */
  const grant = (taxKind: "NSO" | "ISO" = "NSO") =>
    as(() =>
      employeeOptions.createGrant(userId, {
        accountId: brokerageId,
        name: "Acme 2019 grant",
        underlyingSecurityId: stockId,
        grantDate: "2019-04-16",
        quantity: 50,
        strikePrice: 350,
        expirationDate: "2029-04-16",
        taxKind,
        vesting: {
          firstVestMonths: 12,
          firstVestPercent: 50,
          nextVestPercent: 50,
          nextVestPeriodMonths: 12,
        },
      }),
    );

  const cashBalance = async () =>
    Number(
      (
        await dataSource.manager.findOneOrFail(Account, {
          where: { id: cashId },
        })
      ).currentBalance,
    );
  const rowCount = async () =>
    Number(
      (
        await dataSource.query(
          `SELECT COUNT(*) AS n FROM investment_transactions WHERE user_id = $1`,
          [userId],
        )
      )[0].n,
    );
  const row = (id: string) =>
    dataSource.manager.findOneOrFail(InvestmentTransaction, { where: { id } });
  const holding = async (securityId: string) => {
    const rows: Array<{ quantity: string; average_cost: string }> =
      await dataSource.query(
        `SELECT quantity, average_cost FROM holdings WHERE account_id = $1 AND security_id = $2`,
        [brokerageId, securityId],
      );
    return rows[0]
      ? {
          quantity: Number(rows[0].quantity),
          averageCost: Number(rows[0].average_cost),
        }
      : null;
  };
  const expenseCategory = async () =>
    (
      await createTestCategory(dataSource, userId, {
        name: "Withholding tax",
        isIncome: false,
      })
    ).id;

  describe("the grant", () => {
    it("writes the EMPLOYEE_OPTION security, its grant row and every vest row, future-dated included", async () => {
      const result = await grant();
      expect(result.vestTransactionIds).toHaveLength(2);
      const security: Array<Record<string, unknown>> = await dataSource.query(
        `SELECT security_type, symbol, currency_code, contract_size, option_tax_kind,
                TO_CHAR(grant_date, 'YYYY-MM-DD') AS grant_date, strike_price,
                TO_CHAR(expiration_date, 'YYYY-MM-DD') AS expiration_date,
                underlying_security_id
           FROM securities WHERE id = $1`,
        [result.securityId],
      );
      expect(security[0]).toMatchObject({
        security_type: "EMPLOYEE_OPTION",
        symbol: "ACME ESO",
        currency_code: "USD",
        contract_size: 1,
        option_tax_kind: "NSO",
        grant_date: "2019-04-16",
        expiration_date: "2029-04-16",
        underlying_security_id: stockId,
      });
      expect(Number(security[0].strike_price)).toBe(350);
      const grantRow = await row(result.grantTransactionId);
      expect(grantRow).toMatchObject({
        action: InvestmentAction.OPTION_GRANT,
        transactionDate: "2019-04-16",
      });
      expect(Number(grantRow.quantity)).toBe(50);
      expect(grantRow.transactionId).toBeNull();
      expect(await holding(result.securityId)).toBeNull();
      expect(await cashBalance()).toBe(0);
    });

    it("refuses a tranche after the expiry, writing nothing", async () => {
      await expect(
        as(() =>
          employeeOptions.createGrant(userId, {
            accountId: brokerageId,
            name: "Too long",
            underlyingSecurityId: stockId,
            grantDate: "2019-04-16",
            quantity: 50,
            strikePrice: 350,
            expirationDate: "2020-12-31",
            taxKind: "NSO",
            vesting: {
              firstVestMonths: 12,
              firstVestPercent: 50,
              nextVestPercent: 50,
              nextVestPeriodMonths: 12,
            },
          }),
        ),
      ).rejects.toThrow("after the grant expires on 2020-12-31");
      expect(await rowCount()).toBe(0);
    });
  });

  describe("the summary", () => {
    it("reads spec table E's shape: vests as of the day, intrinsic value at the close on or before it", async () => {
      const { securityId } = await grant();
      await dataSource.query(
        `INSERT INTO security_prices (security_id, price_date, close_price, source)
         VALUES ($1, '2020-05-29', 420, 'manual'), ($1, '2020-06-02', 999, 'manual')`,
        [stockId],
      );
      const summary = await as(() =>
        employeeOptions.getSummary(userId, "2020-06-01"),
      );
      expect(summary.asOf).toBe("2020-06-01");
      expect(summary.grants).toHaveLength(1);
      expect(summary.grants[0]).toMatchObject({
        securityId,
        accountId: brokerageId,
        accountName: "Brokerage",
        taxKind: "NSO",
        strikePrice: 350,
        underlying: { id: stockId, symbol: "ACME", name: "Acme Corp" },
        granted: 50,
        vested: 25,
        vestedOutstanding: 25,
        unvested: 25,
        outstanding: 50,
        nextVest: { date: "2021-04-16", quantity: 25 },
        underlyingPrice: 420,
        underlyingPriceDate: "2020-05-29",
        vestedIntrinsicValue: 1750,
        unvestedIntrinsicValue: 1750,
        valuationComplete: true,
        missingReason: null,
      });
    });

    it("reads every outstanding option as expired after the expiry, with no Expire row", async () => {
      await grant();
      const summary = await as(() =>
        employeeOptions.getSummary(userId, "2029-04-17"),
      );
      expect(summary.grants[0]).toMatchObject({
        expired: 50,
        outstanding: 0,
        vestedIntrinsicValue: 0,
        missingReason: "NO_PRICE",
      });
    });

    it("names a grant with no underlying and still shows its counts", async () => {
      const { securityId } = await grant();
      await dataSource.query(
        `UPDATE securities SET underlying_security_id = NULL WHERE id = $1`,
        [securityId],
      );
      const summary = await as(() =>
        employeeOptions.getSummary(userId, "2021-05-01"),
      );
      expect(summary.grants[0]).toMatchObject({
        underlying: null,
        vestedOutstanding: 50,
        valuationComplete: false,
        missingReason: "NO_UNDERLYING",
        vestedIntrinsicValue: null,
      });
    });
  });

  describe("the three exercises (spec section 10)", () => {
    it("exercise and hold: cash -5,610.00, stock basis 6,410.00, the spread on the BUY", async () => {
      const { securityId } = await grant();
      const result = await as(() =>
        employeeOptions.exercise(userId, securityId, {
          accountId: brokerageId,
          transactionDate: "2022-01-10",
          quantity: 16,
          form: "HOLD",
          marketPrice: 400,
          commission: 10,
        }),
      );
      expect(await cashBalance()).toBe(-5610);
      const stock = await holding(stockId);
      expect(stock?.quantity).toBe(16);
      expect((stock?.averageCost ?? 0) * 16).toBeCloseTo(6410, 6);

      const exercise = await row(result.exerciseTransactionId);
      expect(exercise).toMatchObject({
        action: InvestmentAction.OPTION_EXERCISE,
        securityId,
        linkedTransactionId: result.legTransactionIds[0],
        transactionId: null,
      });
      expect(Number(exercise.price)).toBe(350);
      expect(Number(exercise.totalAmount)).toBe(0);
      const buy = await row(result.legTransactionIds[0]);
      expect(buy).toMatchObject({
        action: InvestmentAction.BUY,
        securityId: stockId,
        linkedTransactionId: exercise.id,
      });
      expect(Number(buy.basisAdjustment)).toBe(800);
      expect(Number(buy.price)).toBe(350);

      const summary = await as(() =>
        employeeOptions.getSummary(userId, "2022-01-10"),
      );
      expect(summary.grants[0]).toMatchObject({
        exercised: 16,
        vestedOutstanding: 34,
        outstanding: 34,
      });
    });

    it("an ISO grant's shares take the strike: the BUY stores 0", async () => {
      const { securityId } = await grant("ISO");
      const result = await as(() =>
        employeeOptions.exercise(userId, securityId, {
          accountId: brokerageId,
          transactionDate: "2022-01-10",
          quantity: 16,
          form: "HOLD",
          marketPrice: 400,
        }),
      );
      expect(
        Number((await row(result.legTransactionIds[0])).basisAdjustment),
      ).toBe(0);
      expect((await holding(stockId))?.averageCost).toBeCloseTo(350, 8);
      expect(await cashBalance()).toBe(-5600);
    });

    it("sell to cover: cash +150.00, SELL 15 realizes -10.00, one share kept at 400.00", async () => {
      const { securityId } = await grant();
      const categoryId = await expenseCategory();
      const result = await as(() =>
        employeeOptions.exercise(userId, securityId, {
          accountId: brokerageId,
          transactionDate: "2022-01-10",
          quantity: 16,
          form: "SELL_TO_COVER",
          marketPrice: 400,
          commission: 10,
          withholdingAmount: 240,
          withholdingCategoryId: categoryId,
        }),
      );
      expect(result.legTransactionIds).toHaveLength(3);
      expect(await cashBalance()).toBe(150);
      const stock = await holding(stockId);
      expect(stock?.quantity).toBe(1);
      expect(stock?.averageCost).toBeCloseTo(400, 6);

      const [buyId, sellId, expenseId] = result.legTransactionIds;
      const buy = await row(buyId);
      expect(Number(buy.commission)).toBe(0);
      const sell = await row(sellId);
      expect(sell).toMatchObject({
        action: InvestmentAction.SELL,
        linkedTransactionId: result.exerciseTransactionId,
      });
      expect(Number(sell.quantity)).toBe(15);
      expect(Number(sell.basisAdjustment)).toBe(0);
      const expense = await row(expenseId);
      expect(expense.action).toBe(InvestmentAction.MISC_EXPENSE);
      expect(Number(expense.totalAmount)).toBe(240);

      const gains = await as(() =>
        investments.getRealizedGains(userId, { accountIds: [brokerageId] }),
      );
      const sale = gains.find((g) => g.transactionId === sellId);
      expect(sale?.proceeds).toBeCloseTo(5990, 6);
      expect(sale?.realizedGain).toBeCloseTo(-10, 6);
    });

    it("same-day sale: the BUY at the strike, then a SELL of every share", async () => {
      const { securityId } = await grant();
      const result = await as(() =>
        employeeOptions.exercise(userId, securityId, {
          accountId: brokerageId,
          transactionDate: "2022-01-10",
          quantity: 16,
          form: "SAME_DAY_SALE",
          marketPrice: 400,
          salePrice: 410,
          commission: 10,
        }),
      );
      // -16 x 350 + (16 x 410 - 10)
      expect(await cashBalance()).toBe(950);
      expect(await holding(stockId)).toBeNull();
      const gains = await as(() =>
        investments.getRealizedGains(userId, { accountIds: [brokerageId] }),
      );
      const sale = gains.find(
        (g) => g.transactionId === result.legTransactionIds[1],
      );
      // 6,550.00 proceeds less the market-price basis 6,400.00.
      expect(sale?.realizedGain).toBeCloseTo(150, 6);
    });
  });

  describe("every refusal comes before any write", () => {
    const refused = async (
      fn: () => Promise<unknown>,
      message: string | RegExp,
    ) => {
      const before = await rowCount();
      await expect(as(fn)).rejects.toThrow(message);
      expect(await rowCount()).toBe(before);
      expect(await cashBalance()).toBe(0);
    };
    const hold = (securityId: string, over: Record<string, unknown> = {}) =>
      employeeOptions.exercise(userId, securityId, {
        accountId: brokerageId,
        transactionDate: "2020-06-01",
        quantity: 10,
        form: "HOLD",
        marketPrice: 400,
        ...over,
      } as never);

    it("refuses more than the vested outstanding on the date", async () => {
      const { securityId } = await grant();
      await refused(
        () => hold(securityId, { quantity: 26 }),
        /Only 25 vested options of ACME ESO/,
      );
    });

    it("refuses an exercise after the expiry", async () => {
      const { securityId } = await grant();
      await refused(
        () => hold(securityId, { transactionDate: "2029-04-17" }),
        "expired on 2029-04-16",
      );
    });

    it("refuses a security that is not an employee option", async () => {
      await refused(() => hold(stockId), "Employee Stock Option");
    });

    it("refuses a grant with no strike", async () => {
      const { securityId } = await grant();
      await dataSource.query(
        `UPDATE securities SET strike_price = NULL WHERE id = $1`,
        [securityId],
      );
      await refused(() => hold(securityId), "set the strike");
    });

    it("refuses more shares sold than the exercise buys", async () => {
      const { securityId } = await grant();
      await refused(
        () => hold(securityId, { form: "SELL_TO_COVER", sharesSold: 11 }),
        "sells at most",
      );
    });

    it("refuses a withholding without a category, and one under an Income category", async () => {
      const { securityId } = await grant();
      await refused(
        () =>
          hold(securityId, { form: "SELL_TO_COVER", withholdingAmount: 100 }),
        "Expense category",
      );
      const income = await createTestCategory(dataSource, userId, {
        name: "Salary",
        isIncome: true,
      });
      await refused(
        () =>
          hold(securityId, {
            form: "SELL_TO_COVER",
            withholdingAmount: 100,
            withholdingCategoryId: income.id,
          }),
        "not an Expense category",
      );
    });

    it("refuses an employee option event on a security that is not an EMPLOYEE_OPTION", async () => {
      await refused(
        () =>
          investments.create(userId, {
            accountId: brokerageId,
            securityId: stockId,
            action: InvestmentAction.OPTION_VEST,
            transactionDate: "2020-06-01",
            quantity: 5,
          }),
        "Employee Stock Option",
      );
    });
  });

  describe("the exercise's rows are one entry", () => {
    const sellToCover = async () => {
      const { securityId } = await grant();
      const categoryId = await expenseCategory();
      const result = await as(() =>
        employeeOptions.exercise(userId, securityId, {
          accountId: brokerageId,
          transactionDate: "2022-01-10",
          quantity: 16,
          form: "SELL_TO_COVER",
          marketPrice: 400,
          commission: 10,
          withholdingAmount: 240,
          withholdingCategoryId: categoryId,
        }),
      );
      return { securityId, ...result };
    };

    it("deleting any row deletes the whole exercise and its cash, and undo restores it", async () => {
      const { exerciseTransactionId, legTransactionIds } = await sellToCover();
      const grantRows = 3; // the grant and two vests
      expect(await rowCount()).toBe(grantRows + 4);

      await as(() => investments.remove(userId, legTransactionIds[1]));
      expect(await rowCount()).toBe(grantRows);
      expect(await cashBalance()).toBe(0);
      expect(await holding(stockId)).toBeNull();

      await settlePendingHistoryWrites();
      await as(() => module.get(ActionHistoryService).undo(userId));
      expect(await rowCount()).toBe(grantRows + 4);
      expect(await cashBalance()).toBe(150);
      expect((await row(legTransactionIds[0])).linkedTransactionId).toBe(
        exerciseTransactionId,
      );
      expect((await row(exerciseTransactionId)).linkedTransactionId).toBe(
        legTransactionIds[0],
      );
      expect(Number((await row(legTransactionIds[0])).basisAdjustment)).toBe(
        800,
      );
    });

    it.each([
      ["the SELL", 1],
      ["the BUY", 0],
    ])(
      "redoing the delete of %s deletes the whole exercise again",
      async (_leg, index) => {
        const { legTransactionIds } = await sellToCover();
        const grantRows = 3;

        await as(() => investments.remove(userId, legTransactionIds[index]));
        await settlePendingHistoryWrites();
        await as(() => module.get(ActionHistoryService).undo(userId));
        expect(await rowCount()).toBe(grantRows + 4);

        await settlePendingHistoryWrites();
        await as(() => module.get(ActionHistoryService).redo(userId));
        expect(await rowCount()).toBe(grantRows);
        expect(await cashBalance()).toBe(0);
        expect(await holding(stockId)).toBeNull();
      },
    );

    it("undoing the exercise removes every row it wrote", async () => {
      await sellToCover();
      await settlePendingHistoryWrites();
      await as(() => module.get(ActionHistoryService).undo(userId));
      expect(await rowCount()).toBe(3);
      expect(await cashBalance()).toBe(0);
    });

    it("refuses a generic edit of any row of the exercise", async () => {
      const { exerciseTransactionId, legTransactionIds } = await sellToCover();
      for (const id of [exerciseTransactionId, ...legTransactionIds]) {
        await expect(
          as(() => investments.update(userId, id, { description: "x" })),
        ).rejects.toThrow(
          "Delete this exercise and record it again from Employee options",
        );
      }
      expect(await cashBalance()).toBe(150);
    });

    it("leaves the employee BUY's adjustment alone in the SO-6 sync and a rebuild", async () => {
      const { legTransactionIds } = await sellToCover();
      await as(() =>
        withScopedDb(dataSource, (m) =>
          syncExerciseBasisAdjustments(m, userId, {
            accountIds: [brokerageId],
          }),
        ),
      );
      await as(() =>
        module.get(HoldingsService).rebuildFromTransactions(userId),
      );
      expect(Number((await row(legTransactionIds[0])).basisAdjustment)).toBe(
        800,
      );
      expect((await holding(stockId))?.averageCost).toBeCloseTo(400, 6);
    });

    // A status change is a write of the grant's rows like any other: it
    // cannot leave more exercised by some day than had vested by then
    // (beginGrantExerciseGuard, judged after the crossing, rolled back with
    // it).
    it("refuses voiding a vest an exercise stands on, writing nothing", async () => {
      const { securityId, vestTransactionIds } = await grant();
      await as(() =>
        employeeOptions.exercise(userId, securityId, {
          accountId: brokerageId,
          transactionDate: "2022-01-10",
          quantity: 40,
          form: "HOLD",
          marketPrice: 400,
        }),
      );
      const cashBefore = await cashBalance();

      await expect(
        as(() =>
          investments.updateStatus(
            userId,
            vestTransactionIds[1],
            TransactionStatus.VOID,
          ),
        ),
      ).rejects.toThrow(
        "By 2022-01-10, 40 options of ACME ESO would be exercised in this account, but only 25 had vested.",
      );
      expect((await row(vestTransactionIds[1])).status).toBe(
        TransactionStatus.UNRECONCILED,
      );
      expect(await cashBalance()).toBe(cashBefore);
    });

    it("refuses restoring a record-only exercise that would spend options already spent, writing nothing", async () => {
      const { securityId } = await grant();
      const record = (transactionDate: string) =>
        as(() =>
          investments.create(userId, {
            accountId: brokerageId,
            securityId,
            action: InvestmentAction.OPTION_EXERCISE,
            transactionDate,
            quantity: 30,
          }),
        );
      const first = await record("2022-01-10");
      await as(() =>
        investments.updateStatus(userId, first.id, TransactionStatus.VOID),
      );
      await record("2022-02-10");

      await expect(
        as(() =>
          investments.updateStatus(
            userId,
            first.id,
            TransactionStatus.UNRECONCILED,
          ),
        ),
      ).rejects.toThrow(/60 options of ACME ESO would be exercised/);
      expect((await row(first.id)).status).toBe(TransactionStatus.VOID);
    });

    // An undo is a write of the grant's rows too: a status change records no
    // history entry, so the history can change between a delete and its undo.
    it("refuses undoing an exercise's delete once its vest was voided, writing nothing", async () => {
      const { securityId, vestTransactionIds } = await grant();
      const recorded = await as(() =>
        investments.create(userId, {
          accountId: brokerageId,
          securityId,
          action: InvestmentAction.OPTION_EXERCISE,
          transactionDate: "2020-05-01",
          quantity: 25,
        }),
      );
      await as(() => investments.remove(userId, recorded.id));
      await as(() =>
        investments.updateStatus(
          userId,
          vestTransactionIds[0],
          TransactionStatus.VOID,
        ),
      );
      await settlePendingHistoryWrites();

      await expect(
        as(() => module.get(ActionHistoryService).undo(userId)),
      ).rejects.toThrow(
        "By 2020-05-01, 25 options of ACME ESO would be exercised in this account, but only 0 had vested.",
      );
      expect(await rowCount()).toBe(3);
      const undone: Array<{ n: string }> = await dataSource.query(
        `SELECT COUNT(*) AS n FROM action_history WHERE user_id = $1 AND is_undone`,
        [userId],
      );
      expect(Number(undone[0].n)).toBe(0);
    });

    it("keeps a record-only OPTION_EXERCISE editable", async () => {
      const { securityId } = await grant();
      const recorded = await as(() =>
        investments.create(userId, {
          accountId: brokerageId,
          securityId,
          action: InvestmentAction.OPTION_EXERCISE,
          transactionDate: "2022-01-10",
          quantity: 5,
        }),
      );
      const edited = await as(() =>
        investments.update(userId, recorded.id, { description: "imported" }),
      );
      expect(edited.description).toBe("imported");
      expect(await cashBalance()).toBe(0);
    });
  });
});
