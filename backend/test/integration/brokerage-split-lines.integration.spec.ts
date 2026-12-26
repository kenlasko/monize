import { BadRequestException, ConflictException } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";
import { AccountsModule } from "@/accounts/accounts.module";
import { AccountsService } from "@/accounts/accounts.service";
import {
  Account,
  AccountSubType,
  AccountType,
} from "@/accounts/entities/account.entity";
import { settlePendingHistoryWrites } from "@/action-history/action-history.service";
import { withUserContext } from "@/common/db/with-context";
import { DelegationService } from "@/delegation/delegation.service";
import { ScheduledTransactionsModule } from "@/scheduled-transactions/scheduled-transactions.module";
import { ScheduledTransactionsService } from "@/scheduled-transactions/scheduled-transactions.service";
import { InvestmentAction } from "@/securities/entities/investment-transaction.entity";
import { InvestmentTransactionsService } from "@/securities/investment-transactions.service";
import { PortfolioCalculationService } from "@/securities/portfolio-calculation.service";
import { SecuritiesModule } from "@/securities/securities.module";
import { SecuritiesService } from "@/securities/securities.service";
import { settlePendingPriceWrites } from "@/securities/security-price.service";
import { TransactionConversionService } from "@/transactions/transaction-conversion.service";
import { TransactionsModule } from "@/transactions/transactions.module";
import { TransactionsService } from "@/transactions/transactions.service";
import {
  cleanTables,
  createIntegrationModule,
  createTestUserDirect,
} from "../helpers/integration-setup";
import { createTestAccount } from "../helpers/test-factories";

/**
 * Issue #3243: a Brokerage line names the brokerage account it trades in, so a
 * split on any account (a bank debit order) can buy in one or several of them,
 * and a scheduled split posts the same thing
 * (docs/specs/money-investment-activities.md section 6).
 */
describe("Brokerage lines of a split (integration)", () => {
  jest.setTimeout(90000);

  const DAY = "2026-03-16";

  let module: TestingModule;
  let db: DataSource;
  let accounts: AccountsService;
  let transactions: TransactionsService;
  let scheduled: ScheduledTransactionsService;
  let investments: InvestmentTransactionsService;
  let userId: string;
  let chequingId: string;
  let brokerA: string;
  let brokerB: string;
  let cashA: string;
  let etf: string;
  let fund: string;

  const asUser = <T>(fn: () => Promise<T>) => withUserContext(userId, fn);

  const brokeragePair = async (name: string) => {
    const cash = await createTestAccount(db, userId, {
      name: `${name} Cash`,
      openingBalance: 0,
      currentBalance: 0,
    });
    await db.manager.update(Account, cash.id, {
      accountType: AccountType.INVESTMENT,
      accountSubType: AccountSubType.INVESTMENT_CASH,
    });
    const brokerage = await createTestAccount(db, userId, {
      name,
      openingBalance: 0,
      currentBalance: 0,
    });
    await db.manager.update(Account, brokerage.id, {
      accountType: AccountType.INVESTMENT,
      accountSubType: AccountSubType.INVESTMENT_BROKERAGE,
      linkedAccountId: cash.id,
    });
    await db.manager.update(Account, cash.id, {
      linkedAccountId: brokerage.id,
    });
    return { cash: cash.id, brokerage: brokerage.id };
  };

  const security = async (symbol: string) =>
    (
      await asUser(() =>
        module.get(SecuritiesService).create(userId, {
          symbol,
          name: symbol,
          securityType: "ETF" as never,
          currencyCode: "USD",
        } as never),
      )
    ).id;

  const balance = async (id: string): Promise<number> =>
    Number(
      (await db.manager.findOneOrFail(Account, { where: { id } }))
        .currentBalance,
    );

  /** Every embedded trade, as the ledger holds it. */
  const trades = () =>
    db.query(
      `SELECT it.account_id AS account, it.security_id AS security,
              it.action::text AS action, it.quantity::float AS quantity,
              it.total_amount::float AS total, ts.amount::float AS line,
              it.transaction_id AS "cashRow"
         FROM investment_transactions it
         JOIN transaction_splits ts ON ts.id = it.transaction_split_id
        WHERE it.user_id = $1 ORDER BY ts.amount`,
      [userId],
    ) as Promise<Record<string, unknown>[]>;

  const shares = async (accountId: string, securityId: string) => {
    const [row] = await db.query(
      `SELECT quantity::float AS quantity FROM holdings
        WHERE account_id = $1 AND security_id = $2`,
      [accountId, securityId],
    );
    return row?.quantity ?? 0;
  };

  const buy = (
    brokerageAccountId: string | undefined,
    securityId: string,
    quantity: number,
    price: number,
  ) => ({
    amount: -quantity * price,
    investment: {
      action: InvestmentAction.BUY,
      securityId,
      quantity,
      price,
      brokerageAccountId,
    },
  });

  const debitOrder = () => [
    buy(brokerA, etf, 6, 100),
    buy(brokerB, fund, 8, 50),
  ];

  const createSplit = (
    accountId: string,
    amount: number,
    splits: unknown[],
    extra: Record<string, unknown> = {},
  ) =>
    asUser(() =>
      transactions.create(userId, {
        accountId,
        transactionDate: DAY,
        amount,
        currencyCode: "USD",
        payeeName: "Debit order",
        splits,
        ...extra,
      } as never),
    );

  const schedule = (splits: unknown[], amount: number) =>
    asUser(() =>
      scheduled.create(userId, {
        accountId: chequingId,
        name: "Monthly debit order",
        amount,
        currencyCode: "USD",
        frequency: "MONTHLY" as never,
        nextDueDate: DAY,
        splits,
      } as never),
    );

  beforeAll(async () => {
    module = await createIntegrationModule([
      AccountsModule,
      TransactionsModule,
      SecuritiesModule,
      ScheduledTransactionsModule,
    ]);
    db = module.get(DataSource);
    accounts = module.get(AccountsService);
    transactions = module.get(TransactionsService);
    scheduled = module.get(ScheduledTransactionsService);
    investments = module.get(InvestmentTransactionsService);
  });

  afterAll(async () => {
    await settlePendingPriceWrites();
    await settlePendingHistoryWrites();
    await module.close();
  });

  beforeEach(async () => {
    await cleanTables(db, [
      "action_history",
      "scheduled_investment_charges",
      "scheduled_transaction_postings",
      "scheduled_transaction_overrides",
      "scheduled_transaction_split_tags",
      "scheduled_transaction_splits",
      "scheduled_transactions",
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
      "users",
    ]);
    await db.query(
      `INSERT INTO currencies (code, name, symbol, decimal_places)
       VALUES ('USD', 'US Dollar', '$', 2) ON CONFLICT DO NOTHING`,
    );
    userId = (await createTestUserDirect(db)).id;
    chequingId = (
      await createTestAccount(db, userId, {
        name: "Chequing",
        openingBalance: 5000,
        currentBalance: 5000,
      })
    ).id;
    const a = await brokeragePair("Broker A");
    const b = await brokeragePair("Broker B");
    brokerA = a.brokerage;
    cashA = a.cash;
    brokerB = b.brokerage;
    etf = await security("ETF1");
    fund = await security("FUND");
  });

  it("buys in two brokerages from one bank debit, moving only the bank's balance", async () => {
    await createSplit(chequingId, -1000, debitOrder());

    expect(await trades()).toEqual([
      {
        account: brokerA,
        security: etf,
        action: "BUY",
        quantity: 6,
        total: 600,
        line: -600,
        cashRow: null,
      },
      {
        account: brokerB,
        security: fund,
        action: "BUY",
        quantity: 8,
        total: 400,
        line: -400,
        cashRow: null,
      },
    ]);
    expect(await balance(chequingId)).toBe(4000);
    expect(await balance(cashA)).toBe(0);
    expect(await shares(brokerA, etf)).toBe(6);
    expect(await shares(brokerB, fund)).toBe(8);
  });

  it("moves a line to another brokerage on an edit, taking the shares with it", async () => {
    const created = await createSplit(chequingId, -1000, debitOrder());

    await asUser(() =>
      transactions.update(userId, created.id, {
        splits: [buy(brokerB, etf, 6, 100), buy(brokerB, fund, 8, 50)],
      } as never),
    );

    expect(await shares(brokerA, etf)).toBe(0);
    expect(await shares(brokerB, etf)).toBe(6);
    expect(await shares(brokerB, fund)).toBe(8);
    expect(await balance(chequingId)).toBe(4000);
  });

  // Issue #3299: a closed account's shares stay as they were, whichever account
  // the split that bought them sits in. The bank account here is open.
  it("holds a closed brokerage's shares still, while the split stays editable", async () => {
    const created = await createSplit(chequingId, -1000, debitOrder());
    await asUser(() => accounts.close(userId, brokerA));

    const refused = /investments held in a closed account/;
    const update = (over: Record<string, unknown>) =>
      asUser(() => transactions.update(userId, created.id, over as never));
    await expect(
      update({
        splits: [buy(brokerB, etf, 6, 100), buy(brokerB, fund, 8, 50)],
      }),
    ).rejects.toThrow(refused);
    await expect(
      update({
        splits: [buy(brokerA, etf, 3, 200), buy(brokerB, fund, 8, 50)],
      }),
    ).rejects.toThrow(refused);
    await expect(update({ status: "VOID" })).rejects.toThrow(refused);
    await expect(
      asUser(() => transactions.remove(userId, created.id)),
    ).rejects.toThrow(refused);
    await expect(
      asUser(() =>
        transactions.bulkDelete(userId, {
          mode: "ids",
          transactionIds: [created.id],
        } as never),
      ),
    ).rejects.toThrow(refused);
    expect(await shares(brokerA, etf)).toBe(6);
    expect(await balance(chequingId)).toBe(4000);

    await update({ payeeName: "Broker plan", splits: debitOrder() });
    expect(await shares(brokerA, etf)).toBe(6);
    expect(await shares(brokerB, fund)).toBe(8);
  });

  it("takes a resent line whose new place in the day changes no share count", async () => {
    const created = await createSplit(chequingId, -600, [
      buy(brokerA, etf, 6, 100),
    ]);
    await asUser(() =>
      investments.create(userId, {
        accountId: brokerA,
        securityId: etf,
        action: InvestmentAction.ADD_SHARES,
        transactionDate: DAY,
        quantity: 2,
        price: 100,
      } as never),
    );
    await asUser(() => accounts.close(userId, brokerA));

    await asUser(() =>
      transactions.update(userId, created.id, {
        payeeName: "Broker plan",
        splits: [buy(brokerA, etf, 6, 100)],
      } as never),
    );
    expect(await shares(brokerA, etf)).toBe(8);
  });

  // The replacement writes the purchase again, after the stock split that used
  // to follow it, and the replay would then hold 6 shares instead of 12.
  it("refuses a resent line that would replay in another order in a closed brokerage", async () => {
    const created = await createSplit(chequingId, -600, [
      buy(brokerA, etf, 6, 100),
    ]);
    await asUser(() =>
      investments.create(userId, {
        accountId: brokerA,
        securityId: etf,
        action: InvestmentAction.SPLIT,
        transactionDate: DAY,
        quantity: 2,
      } as never),
    );
    expect(await shares(brokerA, etf)).toBe(12);
    await asUser(() => accounts.close(userId, brokerA));

    await expect(
      asUser(() =>
        transactions.update(userId, created.id, {
          payeeName: "Broker plan",
          splits: [buy(brokerA, etf, 6, 100)],
        } as never),
      ),
    ).rejects.toThrow(/investments held in a closed account/);
    expect(await shares(brokerA, etf)).toBe(12);
  });

  it("follows an edit of the trade itself into the bank account that paid", async () => {
    await createSplit(chequingId, -1000, debitOrder());
    const [{ id }] = await db.query(
      `SELECT id FROM investment_transactions WHERE account_id = $1`,
      [brokerA],
    );

    await asUser(() => investments.update(userId, id, { price: 110 } as never));

    expect(await balance(chequingId)).toBe(3940);
    expect(await balance(cashA)).toBe(0);
  });

  it("keeps the linked brokerage for a line that names none on an investment cash account", async () => {
    await createSplit(cashA, -600, [buy(undefined, etf, 6, 100)]);
    expect((await trades()).map((row) => row.account)).toEqual([brokerA]);
  });

  it("writes nothing when a line names no brokerage, or one that is another person's", async () => {
    const strangerId = (await createTestUserDirect(db)).id;
    const foreign = await createTestAccount(db, strangerId, { name: "Theirs" });
    await db.manager.update(Account, foreign.id, {
      accountType: AccountType.INVESTMENT,
      accountSubType: AccountSubType.INVESTMENT_BROKERAGE,
    });

    for (const named of [undefined, foreign.id]) {
      await expect(
        createSplit(chequingId, -600, [buy(named, etf, 6, 100)]),
      ).rejects.toThrow();
      await expect(schedule([buy(named, etf, 6, 100)], -600)).rejects.toThrow();
    }
    const [{ n }] = await db.query(
      `SELECT (SELECT count(*) FROM transactions)::int
            + (SELECT count(*) FROM scheduled_transactions)::int AS n`,
    );
    expect(n).toBe(0);
    expect(await balance(chequingId)).toBe(5000);
  });

  it("records an other expense of a brokerage as a line for its charges", async () => {
    await createSplit(chequingId, -12.5, [
      {
        amount: -12.5,
        investment: {
          action: InvestmentAction.MISC_EXPENSE,
          brokerageAccountId: brokerA,
          charges: [{ kind: "FEE", amount: 12.5 }],
        },
      },
    ]);
    expect(await trades()).toEqual([
      expect.objectContaining({
        account: brokerA,
        action: "MISC_EXPENSE",
        total: 12.5,
        line: -12.5,
      }),
    ]);
    expect(await balance(chequingId)).toBe(4987.5);
  });

  it("does not deadlock two splits naming the same brokerages in opposite orders", async () => {
    const forward = debitOrder();
    const backward = [buy(brokerB, etf, 1, 100), buy(brokerA, fund, 2, 50)];
    await Promise.all([
      ...[1, 2, 3].map(() => createSplit(chequingId, -1000, forward)),
      ...[1, 2, 3].map(() => createSplit(chequingId, -200, backward)),
    ]);
    expect(await balance(chequingId)).toBe(5000 - 3 * 1000 - 3 * 200);
    expect(await shares(brokerA, etf)).toBe(18);
    expect(await shares(brokerB, etf)).toBe(3);
  });

  it("posts a scheduled debit order into each line's brokerage", async () => {
    const bill = await schedule(debitOrder(), -1000);
    expect(
      bill.splits!.map((line) => line.investmentBrokerageAccountId).sort(),
    ).toEqual([brokerA, brokerB].sort());

    await asUser(() => scheduled.post(userId, bill.id));

    expect((await trades()).map((row) => [row.account, row.quantity])).toEqual([
      [brokerA, 6],
      [brokerB, 8],
    ]);
    expect(await balance(chequingId)).toBe(4000);
  });

  it("posts an occurrence's own lines in the brokerages the override names", async () => {
    const bill = await schedule(debitOrder(), -1000);
    await asUser(() =>
      scheduled.createOverride(userId, bill.id, {
        originalDate: DAY,
        overrideDate: DAY,
        isSplit: true,
        amount: -1000,
        splits: [buy(brokerB, etf, 5, 120), buy(brokerB, fund, 8, 50)],
      } as never),
    );

    await asUser(() => scheduled.post(userId, bill.id));

    expect((await trades()).map((row) => [row.account, row.quantity])).toEqual([
      [brokerB, 5],
      [brokerB, 8],
    ]);
    expect(await balance(chequingId)).toBe(4000);
  });

  it("refuses to delete a brokerage a scheduled line or a pending override trades in", async () => {
    const refused = (id: string) =>
      expect(asUser(() => accounts.delete(userId, id))).rejects.toBeInstanceOf(
        ConflictException,
      );

    const bill = await schedule([buy(brokerA, etf, 6, 100)], -600);
    await refused(brokerA);

    await asUser(() =>
      scheduled.createOverride(userId, bill.id, {
        originalDate: DAY,
        overrideDate: DAY,
        isSplit: true,
        amount: -600,
        splits: [buy(brokerB, etf, 3, 100), buy(brokerB, fund, 6, 50)],
      } as never),
    );
    await refused(brokerB);
  });

  it("asks a delegate for access to every brokerage a schedule trades in", async () => {
    const bill = await schedule(debitOrder(), -1000);
    const ids = await asUser(() =>
      module
        .get(DelegationService, { strict: false })
        .accountIdsForScheduled(bill.id),
    );
    expect([...ids].sort()).toEqual([chequingId, brokerA, brokerB].sort());
  });

  it("asks a delegate for the brokerages an existing split trades in", async () => {
    const created = await createSplit(chequingId, -1000, debitOrder());
    const ids = await asUser(() =>
      module
        .get(DelegationService, { strict: false })
        .embeddedBrokerageAccountIds(created.id),
    );
    expect([...ids].sort()).toEqual([brokerA, brokerB].sort());
  });

  it("refuses to move a purchase out of a brokerage that has sold its shares", async () => {
    const created = await createSplit(chequingId, -1000, debitOrder());
    await asUser(() =>
      investments.create(userId, {
        accountId: brokerA,
        action: InvestmentAction.SELL,
        transactionDate: DAY,
        securityId: etf,
        quantity: 6,
        price: 110,
      } as never),
    );
    const move = [buy(brokerB, etf, 6, 100), buy(brokerB, fund, 8, 50)];

    await expect(
      asUser(() =>
        transactions.update(userId, created.id, { splits: move } as never),
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      asUser(() =>
        transactions.updateSplits(userId, created.id, move as never),
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(await shares(brokerA, etf)).toBe(0);
    expect(await shares(brokerB, etf)).toBe(0);
    expect((await trades()).map((row) => row.account)).toEqual([
      brokerA,
      brokerB,
    ]);
  });

  describe("removing a purchase whose shares were sold", () => {
    /** The ledger as the debit order and the later sale left it. */
    const expectNothingWritten = async () => {
      expect(
        (await trades()).map((row) => [row.account, row.quantity]),
      ).toEqual([
        [brokerA, 6],
        [brokerB, 8],
      ]);
      expect(await shares(brokerA, etf)).toBe(0);
      expect(await shares(brokerB, fund)).toBe(8);
      expect(await balance(chequingId)).toBe(4000);
    };

    const soldDebitOrder = async () => {
      const created = await createSplit(chequingId, -1000, debitOrder());
      await asUser(() =>
        investments.create(userId, {
          accountId: brokerA,
          action: InvestmentAction.SELL,
          transactionDate: DAY,
          securityId: etf,
          quantity: 6,
          price: 110,
        } as never),
      );
      return created.id;
    };

    const lineIn = async (accountId: string): Promise<string> =>
      (
        await db.query(
          `SELECT transaction_split_id AS id FROM investment_transactions
            WHERE account_id = $1 AND transaction_split_id IS NOT NULL`,
          [accountId],
        )
      )[0].id;

    const removals: [string, (id: string) => Promise<unknown>][] = [
      [
        "turning the split back into a regular transaction",
        (id) => transactions.update(userId, id, { splits: [] } as never),
      ],
      ["deleting the split", (id) => transactions.remove(userId, id)],
      [
        "deleting it from the generic route",
        (id) => transactions.removeAny(userId, id),
      ],
      [
        "a bulk delete",
        (id) =>
          transactions.bulkDelete(userId, {
            mode: "ids",
            transactionIds: [id],
          } as never),
      ],
      [
        "removing the line",
        async (id) =>
          transactions.removeSplit(userId, id, await lineIn(brokerA)),
      ],
      [
        "converting the split to a transfer",
        (id) =>
          module
            .get(TransactionConversionService, { strict: false })
            .convertToTransfer(userId, id, {
              fromAccountId: chequingId,
              toAccountId: cashA,
              transactionDate: DAY,
              amount: 1000,
              fromCurrencyCode: "USD",
            } as never),
      ],
    ];

    it.each(removals)("is refused by %s", async (_name, remove) => {
      const id = await soldDebitOrder();
      await expect(asUser(() => remove(id))).rejects.toThrow(/to go negative/);
      await expectNothingWritten();
    });

    it.each(removals)(
      "is not what stops %s while the shares are still held",
      async (_name, remove) => {
        const { id } = await createSplit(chequingId, -1000, debitOrder());
        await asUser(() => remove(id));
        expect(await shares(brokerA, etf)).toBe(0);
      },
    );

    it("removes a line whose own brokerage sold nothing", async () => {
      const id = await soldDebitOrder();
      const line = await lineIn(brokerB);
      await asUser(() => transactions.removeSplit(userId, id, line));
      expect(await shares(brokerB, fund)).toBe(0);
      expect(await balance(chequingId)).toBe(4400);
    });

    it("lets a bulk delete take a purchase together with its sale", async () => {
      // Several pairs, so that whatever order the ids sort in, some purchase
      // goes before the sale it covers.
      const ids: string[] = [];
      for (const securityId of [etf, fund, await security("ETF2")]) {
        const bought = await createSplit(chequingId, -600, [
          buy(brokerA, securityId, 6, 100),
        ]);
        const sold = await createSplit(chequingId, 660, [
          {
            amount: 660,
            investment: {
              action: InvestmentAction.SELL,
              securityId,
              quantity: 6,
              price: 110,
              brokerageAccountId: brokerA,
            },
          },
        ]);
        ids.push(bought.id, sold.id);
        // Alone, the purchase is refused.
        await expect(
          asUser(() =>
            transactions.bulkDelete(userId, {
              mode: "ids",
              transactionIds: [bought.id],
            } as never),
          ),
        ).rejects.toBeInstanceOf(BadRequestException);
      }

      const result = await asUser(() =>
        transactions.bulkDelete(userId, {
          mode: "ids",
          transactionIds: ids,
        } as never),
      );

      expect(result.deleted).toBe(6);
      expect(await trades()).toEqual([]);
      expect(await balance(chequingId)).toBe(5000);
    });
  });

  describe("a schedule whose brokerage has closed", () => {
    const close = (id: string) =>
      db.manager.update(Account, id, { isClosed: true });

    it("is still renamed and deactivated with its lines sent again", async () => {
      const bill = await schedule(debitOrder(), -1000);
      await close(brokerA);

      const saved = await asUser(() =>
        scheduled.update(userId, bill.id, {
          name: "Old debit order",
          isActive: false,
          amount: -1000,
          splits: debitOrder(),
        } as never),
      );

      expect(saved.name).toBe("Old debit order");
      expect(saved.isActive).toBe(false);
      expect(
        saved.splits!.map((line) => line.investmentBrokerageAccountId).sort(),
      ).toEqual([brokerA, brokerB].sort());
      await expect(
        asUser(() => scheduled.post(userId, bill.id)),
      ).rejects.toThrow(/is closed/);
    });

    it("is still deactivated when its line meant the linked brokerage", async () => {
      const bill = await asUser(() =>
        scheduled.create(userId, {
          accountId: cashA,
          name: "Linked",
          amount: -600,
          currencyCode: "USD",
          frequency: "MONTHLY" as never,
          nextDueDate: DAY,
          splits: [buy(undefined, etf, 6, 100)],
        } as never),
      );
      await close(brokerA);
      const saved = await asUser(() =>
        scheduled.update(userId, bill.id, {
          isActive: false,
          amount: -600,
          splits: [buy(undefined, etf, 6, 100)],
        } as never),
      );
      expect(saved.isActive).toBe(false);
    });

    it("moves to another account with its lines left as they are", async () => {
      const bill = await schedule(debitOrder(), -1000);
      await close(brokerB);
      const saved = await asUser(() =>
        scheduled.update(userId, bill.id, { accountId: cashA } as never),
      );
      expect(saved.accountId).toBe(cashA);
    });

    it("takes no new line in it", async () => {
      const bill = await schedule([buy(brokerA, etf, 6, 100)], -600);
      await close(brokerB);
      await expect(
        asUser(() =>
          scheduled.update(userId, bill.id, {
            amount: -1000,
            splits: debitOrder(),
          } as never),
        ),
      ).rejects.toThrow(/Broker B is closed/);
      const [line, ...rest] = (
        await asUser(() => scheduled.findOne(userId, bill.id))
      ).splits!;
      expect(rest).toEqual([]);
      expect(line.investmentBrokerageAccountId).toBe(brokerA);
    });
  });

  it("voids a split without judging a position none of its lines hold", async () => {
    const created = await createSplit(chequingId, -1000, debitOrder());
    // Broker B holds an imported sale of ETF1 it never bought; the split's
    // ETF1 line is in Broker A.
    await db.query(
      `INSERT INTO investment_transactions
         (user_id, account_id, security_id, action, transaction_date,
          quantity, price, total_amount)
       VALUES ($1, $2, $3, 'SELL', $4, 5, 10, 50)`,
      [userId, brokerB, etf, DAY],
    );
    await asUser(() =>
      transactions.update(userId, created.id, { status: "VOID" } as never),
    );
    expect(await shares(brokerA, etf)).toBe(0);
    expect(await shares(brokerB, fund)).toBe(0);
    expect(await balance(chequingId)).toBe(5000);
  });

  it("lets a line that added no shares go from a position already oversold", async () => {
    const dividend = {
      amount: 10,
      investment: {
        action: InvestmentAction.DIVIDEND,
        securityId: etf,
        price: 10,
        brokerageAccountId: brokerA,
      },
    };
    const created = await createSplit(chequingId, 6, [
      dividend,
      { amount: -4 },
    ]);
    // An imported history can hold a sale of shares it never bought.
    await db.query(
      `INSERT INTO investment_transactions
         (user_id, account_id, security_id, action, transaction_date,
          quantity, price, total_amount)
       VALUES ($1, $2, $3, 'SELL', $4, 5, 10, 50)`,
      [userId, brokerA, etf, DAY],
    );
    await asUser(() =>
      transactions.update(userId, created.id, {
        splits: [{ amount: 10 }, { amount: -4 }],
      } as never),
    );
    expect(await trades()).toEqual([]);
  });

  it("refuses to move a split's trades to an account that cannot pay for them", async () => {
    const created = await createSplit(chequingId, -1000, debitOrder());
    const move = (accountId: string) =>
      asUser(() =>
        transactions.update(userId, created.id, { accountId } as never),
      );
    await expect(move(brokerB)).rejects.toThrow(/brokerage account cannot/);

    await db.query(
      `INSERT INTO currencies (code, name, symbol, decimal_places)
       VALUES ('CAD', 'Canadian Dollar', '$', 2) ON CONFLICT DO NOTHING`,
    );
    const cad = await createTestAccount(db, userId, {
      name: "CAD Chequing",
      openingBalance: 5000,
      currentBalance: 5000,
      currencyCode: "CAD",
    });
    await expect(move(cad.id)).rejects.toThrow(/converted into USD/);
    expect(await balance(chequingId)).toBe(4000);

    // One in the same currency takes them along.
    await move(cashA);
    expect(await balance(cashA)).toBe(-1000);
    expect((await trades()).map((row) => row.account)).toEqual([
      brokerA,
      brokerB,
    ]);
  });

  describe("moving a schedule to another account", () => {
    const overrideLines = async (scheduleId: string) => {
      const [row] = await db.query(
        `SELECT splits FROM scheduled_transaction_overrides
          WHERE scheduled_transaction_id = $1`,
        [scheduleId],
      );
      return (
        row.splits as { investment?: { brokerageAccountId?: string } }[]
      ).map((line) => line.investment?.brokerageAccountId ?? null);
    };
    const override = (scheduleId: string, splits: unknown[]) =>
      asUser(() =>
        scheduled.createOverride(userId, scheduleId, {
          originalDate: DAY,
          overrideDate: DAY,
          isSplit: true,
          amount: -600,
          splits,
        } as never),
      );
    const move = (scheduleId: string, accountId: string) =>
      asUser(() =>
        scheduled.update(userId, scheduleId, { accountId } as never),
      );

    it("keeps an occurrence's line in the linked brokerage it meant", async () => {
      const bill = await asUser(() =>
        scheduled.create(userId, {
          accountId: cashA,
          name: "Monthly debit order",
          amount: -600,
          currencyCode: "USD",
          frequency: "MONTHLY" as never,
          nextDueDate: DAY,
          splits: [buy(brokerB, etf, 6, 100)],
        } as never),
      );
      await override(bill.id, [
        buy(undefined, etf, 4, 100),
        buy(brokerB, fund, 4, 50),
      ]);
      expect(await overrideLines(bill.id)).toEqual([null, brokerB]);

      await move(bill.id, chequingId);
      expect(await overrideLines(bill.id)).toEqual([brokerA, brokerB]);

      await asUser(() => scheduled.post(userId, bill.id));
      expect((await trades()).map((row) => row.account)).toEqual([
        brokerA,
        brokerB,
      ]);
      expect(await balance(chequingId)).toBe(4400);
    });

    it("is not held back by an occurrence that will never post", async () => {
      const bill = await schedule(debitOrder(), -1000);
      await override(bill.id, [
        buy(brokerA, etf, 4, 100),
        buy(brokerA, fund, 4, 50),
      ]);
      // Spent: its slot is before the next due date.
      await db.query(
        `UPDATE scheduled_transaction_overrides
            SET original_date = '2026-02-16',
                splits = jsonb_set(splits, '{0,investment,brokerageAccountId}',
                  '"00000000-0000-4000-8000-000000000001"')
          WHERE scheduled_transaction_id = $1`,
        [bill.id],
      );
      await move(bill.id, cashA);
      expect((await overrideLines(bill.id))[1]).toBe(brokerA);
    });

    it("lets a split schedule become an investment with an edited occurrence", async () => {
      const bill = await schedule(debitOrder(), -1000);
      await override(bill.id, [
        buy(brokerA, etf, 4, 100),
        buy(brokerA, fund, 4, 50),
      ]);
      const saved = await asUser(() =>
        scheduled.update(userId, bill.id, {
          accountId: brokerB,
          isInvestment: true,
          investmentAction: InvestmentAction.BUY,
          investmentSecurityId: etf,
          investmentQuantity: 1,
          investmentPrice: 100,
        } as never),
      );
      expect(saved).toMatchObject({ isInvestment: true, isSplit: false });
    });

    it("refuses an account that cannot pay for an occurrence's lines", async () => {
      const bill = await asUser(() =>
        scheduled.create(userId, {
          accountId: chequingId,
          name: "Monthly debit order",
          amount: -600,
          currencyCode: "USD",
          frequency: "MONTHLY" as never,
          nextDueDate: DAY,
        } as never),
      );
      await override(bill.id, [
        buy(brokerA, etf, 4, 100),
        buy(brokerA, fund, 4, 50),
      ]);
      await expect(move(bill.id, brokerB)).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(await overrideLines(bill.id)).toEqual([brokerA, brokerA]);
    });
  });

  describe("paid from an account in another currency", () => {
    let cadId: string;

    beforeEach(async () => {
      await db.query(
        `INSERT INTO currencies (code, name, symbol, decimal_places)
         VALUES ('CAD', 'Canadian Dollar', '$', 2) ON CONFLICT DO NOTHING`,
      );
      cadId = (
        await createTestAccount(db, userId, {
          name: "CAD Chequing",
          openingBalance: 5000,
          currentBalance: 5000,
          currencyCode: "CAD",
        })
      ).id;
    });

    const cadLine = (rate: number, investment: Record<string, unknown>) => ({
      investment: {
        brokerageAccountId: brokerA,
        exchangeRate: rate,
        ...investment,
      },
    });
    const purchase = () =>
      createSplit(
        cadId,
        -1350,
        [
          {
            amount: -1350,
            ...cadLine(1.35, {
              action: InvestmentAction.BUY,
              securityId: etf,
              quantity: 10,
              price: 100,
            }),
          },
        ],
        { currencyCode: "CAD" },
      );

    it("holds the cost in the currency that was paid", async () => {
      await purchase();
      const lots = await asUser(() =>
        module
          .get(PortfolioCalculationService, { strict: false })
          .calculateCostBasisLotsInAccountCurrency(userId, [brokerA]),
      );
      expect(lots.get(`${brokerA}:${etf}`)).toMatchObject({
        quantity: 10,
        costBasis: 1350,
        currencyCode: "CAD",
      });
    });

    it("keeps the rate and the payment when the trade is edited with the 1 of another pair", async () => {
      await purchase();
      const [{ id }] = await db.query(`SELECT id FROM investment_transactions`);
      const row = await asUser(() => investments.findOne(userId, id));
      expect(row.splitParentAccount).toEqual({
        id: cadId,
        currencyCode: "CAD",
      });

      await asUser(() =>
        investments.update(userId, id, {
          description: "Monthly",
          exchangeRate: 1,
        } as never),
      );

      const [stored] = await db.query(
        `SELECT exchange_rate::float AS rate, description
           FROM investment_transactions`,
      );
      expect(stored).toEqual({ rate: 1.35, description: "Monthly" });
      expect(await balance(cadId)).toBe(3650);
    });

    it("posts interest, which names no security, at the rate the schedule states", async () => {
      // No market rate is stored: one looked up instead would refuse the post.
      const line = (rate: number) => ({
        amount: 100 * rate,
        ...cadLine(rate, { action: InvestmentAction.INTEREST, price: 100 }),
      });
      const bill = await asUser(() =>
        scheduled.create(userId, {
          accountId: cadId,
          name: "Interest",
          amount: 140,
          currencyCode: "CAD",
          frequency: "MONTHLY" as never,
          nextDueDate: DAY,
          splits: [line(1.4)],
        } as never),
      );
      // Saved again with only a memo changed: the rate is still the person's.
      const saved = await asUser(() =>
        scheduled.update(userId, bill.id, {
          splits: [
            {
              ...line(1.4),
              memo: "Monthly",
              sourceSplitId: bill.splits![0].id,
            },
          ],
        } as never),
      );
      await asUser(() => scheduled.post(userId, bill.id));
      expect(await balance(cadId)).toBe(5140);

      // And at one entered while posting.
      await asUser(() =>
        scheduled.post(userId, bill.id, {
          isSplit: true,
          amount: 150,
          splits: [
            {
              ...line(1.5),
              splitKind: "investment",
              sourceSplitId: saved.splits![0].id,
              rateExplicit: true,
            },
          ],
        } as never),
      );
      expect(await balance(cadId)).toBe(5290);
    });
  });
});
