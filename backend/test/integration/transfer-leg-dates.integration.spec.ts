import { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";
import { TransactionsService } from "@/transactions/transactions.service";
import { TransactionTransferService } from "@/transactions/transaction-transfer.service";
import { TransactionsModule } from "@/transactions/transactions.module";
import { Account } from "@/accounts/entities/account.entity";
import {
  Transaction,
  TransactionStatus,
} from "@/transactions/entities/transaction.entity";
import { UserPreference } from "@/users/entities/user-preference.entity";
import { TransactionSplit } from "@/transactions/entities/transaction-split.entity";
import { addDaysYMD, todayYMD } from "@/common/date-utils";
import { withUserContext } from "@/common/db/with-context";
import {
  createIntegrationModule,
  cleanTables,
  createTestUserDirect,
} from "../helpers/integration-setup";
import {
  createTestAccount,
  createTestCategory,
} from "../helpers/test-factories";

/**
 * The two legs of an imported transfer can hold different dates, each its own
 * account's (issue #3336). An edit that resends an unchanged date must leave
 * both where they are; a new date moves the whole transfer.
 */
describe("Editing a transfer whose legs hold different dates (integration)", () => {
  jest.setTimeout(60000);

  const SENT = "2026-01-10";
  const RECEIVED = "2026-01-12";

  let module: TestingModule;
  let db: DataSource;
  let service: TransactionsService;
  let userId: string;
  let checking: string;
  let visa: string;

  const asUser = <T>(fn: () => Promise<T>) => withUserContext(userId, fn);

  beforeAll(async () => {
    module = await createIntegrationModule([TransactionsModule]);
    db = module.get(DataSource);
    service = module.get(TransactionsService);
  });

  afterAll(async () => {
    await module.close();
  });

  beforeEach(async () => {
    await cleanTables(db, [
      "action_history",
      "transaction_splits",
      "transactions",
      "accounts",
      "categories",
      "payees",
      "monthly_account_balances",
      "user_preferences",
      "users",
    ]);
    userId = (await createTestUserDirect(db)).id;
    checking = (
      await createTestAccount(db, userId, {
        name: "Checking",
        openingBalance: 1000,
        currentBalance: 1000,
      })
    ).id;
    visa = (
      await createTestAccount(db, userId, {
        name: "Visa",
        openingBalance: 0,
        currentBalance: 0,
      })
    ).id;
  });

  const dateOf = async (id: string) =>
    (await db.manager.findOneByOrFail(Transaction, { id })).transactionDate;

  const balances = async () =>
    (
      await db.manager.find(Account, {
        where: { userId },
        order: { name: "ASC" },
      })
    ).map((account) => Number(account.currentBalance));

  /** A pair as the import writes it: each leg on its own account's date. */
  async function importedPair(sent = SENT, received = RECEIVED) {
    const pair = await asUser(() =>
      service.createTransfer(userId, {
        fromAccountId: checking,
        toAccountId: visa,
        transactionDate: SENT,
        amount: 100,
        fromCurrencyCode: "USD",
      }),
    );
    const ids = { from: pair.fromTransaction.id, to: pair.toTransaction.id };
    await db.manager.update(Transaction, ids.from, { transactionDate: sent });
    await db.manager.update(Transaction, ids.to, { transactionDate: received });
    return ids;
  }

  const legDates = async (ids: { from: string; to: string }) => [
    await dateOf(ids.from),
    await dateOf(ids.to),
  ];

  describe.each(["from", "to"] as const)("opened from its %s leg", (opened) => {
    const openedDate = opened === "from" ? SENT : RECEIVED;
    const otherDate = opened === "from" ? RECEIVED : SENT;

    it("keeps both dates when the form resends the date unchanged", async () => {
      const ids = await importedPair();

      await asUser(() =>
        service.updateTransfer(userId, ids[opened], {
          fromAccountId: checking,
          toAccountId: visa,
          amount: 100,
          transactionDate: openedDate,
          payeeName: "Visa payment",
        }),
      );

      expect(await legDates(ids)).toEqual([SENT, RECEIVED]);
      const row = await db.manager.findOneByOrFail(Transaction, {
        id: ids[opened],
      });
      expect(row.payeeName).toBe("Visa payment");
      expect(await balances()).toEqual([900, 100]);
    });

    it("keeps both dates when the amount changes", async () => {
      const ids = await importedPair();

      await asUser(() =>
        service.updateTransfer(userId, ids[opened], {
          amount: 150,
          transactionDate: openedDate,
        }),
      );

      expect(await legDates(ids)).toEqual([SENT, RECEIVED]);
      expect(await balances()).toEqual([850, 150]);
    });

    it("moves both legs to a new date", async () => {
      const ids = await importedPair();

      await asUser(() =>
        service.updateTransfer(userId, ids[opened], {
          transactionDate: "2026-01-20",
        }),
      );

      expect(await legDates(ids)).toEqual(["2026-01-20", "2026-01-20"]);
      expect(await balances()).toEqual([900, 100]);
    });

    it("moves the opened leg to the other leg's date", async () => {
      const ids = await importedPair();

      await asUser(() =>
        service.updateTransfer(userId, ids[opened], {
          transactionDate: otherDate,
        }),
      );

      expect(await legDates(ids)).toEqual([otherDate, otherDate]);
      expect(await balances()).toEqual([900, 100]);
    });

    it("previews the opened leg's date, and committing it moves nothing", async () => {
      const ids = await importedPair();

      const preview = await asUser(() =>
        module
          .get(TransactionTransferService)
          .previewUpdateTransfer(
            userId,
            ids[opened],
            { description: "note" },
            (uid, id) => service.findOne(uid, id),
          ),
      );
      expect(preview.transactionDate).toBe(openedDate);

      await asUser(() =>
        service.updateTransfer(userId, ids[opened], {
          amount: preview.amount,
          transactionDate: preview.transactionDate,
          description: "note",
        }),
      );
      expect(await legDates(ids)).toEqual([SENT, RECEIVED]);
    });
  });

  it("leaves a leg that has not arrived out of its account's balance on an amount edit", async () => {
    const tomorrow = addDaysYMD(todayYMD(), 1);
    const ids = await importedPair(SENT, tomorrow);
    // As the import leaves it: a future row is outside the current balance.
    await db.manager.update(Account, visa, { currentBalance: 0 });

    await asUser(() =>
      service.updateTransfer(userId, ids.from, {
        amount: 150,
        transactionDate: SENT,
      }),
    );

    expect(await legDates(ids)).toEqual([SENT, tomorrow]);
    expect(await balances()).toEqual([850, 0]);
  });

  it("brings a future leg into its balance when the transfer is moved to the other leg's date", async () => {
    const ids = await importedPair(SENT, addDaysYMD(todayYMD(), 1));
    await db.manager.update(Account, visa, { currentBalance: 0 });

    await asUser(() =>
      service.updateTransfer(userId, ids.to, { transactionDate: SENT }),
    );

    expect(await legDates(ids)).toEqual([SENT, SENT]);
    expect(await balances()).toEqual([900, 100]);
  });

  describe("a split with a transfer line", () => {
    let categoryId: string;

    beforeEach(async () => {
      categoryId = (await createTestCategory(db, userId, { name: "Food" })).id;
    });

    const lines = (transferred = -100) => [
      { categoryId, amount: -160 - transferred },
      { transferAccountId: visa, amount: transferred },
    ];

    async function importedSplit(received = RECEIVED): Promise<string> {
      const { id } = await asUser(() =>
        service.create(userId, {
          accountId: checking,
          transactionDate: SENT,
          amount: -160,
          currencyCode: "USD",
          isSplit: true,
          splits: lines(),
        }),
      );
      await db.manager.update(Transaction, await legOf(id), {
        transactionDate: received,
      });
      return id;
    }

    async function legOf(parentId: string): Promise<string> {
      const rows = await db.manager.find(TransactionSplit, {
        where: { transactionId: parentId },
      });
      return rows.map((row) => row.linkedTransactionId).find(Boolean)!;
    }

    it("keeps the leg's date when the form resends the lines", async () => {
      const id = await importedSplit();

      await asUser(() =>
        service.update(userId, id, {
          transactionDate: SENT,
          payeeName: "Visa payment",
          isSplit: true,
          splits: lines(),
        }),
      );

      expect(await dateOf(id)).toBe(SENT);
      expect(await dateOf(await legOf(id))).toBe(RECEIVED);
      expect(await balances()).toEqual([840, 100]);
    });

    it("keeps it when the transfer line's amount changes", async () => {
      const id = await importedSplit();

      await asUser(() => service.updateSplits(userId, id, lines(-120)));

      expect(await dateOf(await legOf(id))).toBe(RECEIVED);
      expect(await balances()).toEqual([840, 120]);
    });

    it("keeps it when only the lines are replaced", async () => {
      const id = await importedSplit();

      await asUser(() => service.updateSplits(userId, id, lines()));

      expect(await dateOf(await legOf(id))).toBe(RECEIVED);
      expect(await balances()).toEqual([840, 100]);
    });

    it("keeps a leg that has not arrived out of its account's balance", async () => {
      const tomorrow = addDaysYMD(todayYMD(), 1);
      const id = await importedSplit(tomorrow);
      await db.manager.update(Account, visa, { currentBalance: 0 });

      await asUser(() => service.updateSplits(userId, id, lines()));

      expect(await dateOf(await legOf(id))).toBe(tomorrow);
      expect(await balances()).toEqual([840, 0]);
    });

    it("moves the leg with the split when only the date is sent", async () => {
      const id = await importedSplit();

      await asUser(() =>
        service.update(userId, id, { transactionDate: "2026-01-20" }),
      );
      expect(await dateOf(await legOf(id))).toBe("2026-01-20");
      expect(await balances()).toEqual([840, 100]);

      const tomorrow = addDaysYMD(todayYMD(), 1);
      await asUser(() =>
        service.update(userId, id, { transactionDate: tomorrow }),
      );
      expect(await dateOf(await legOf(id))).toBe(tomorrow);
      expect(await balances()).toEqual([1000, 0]);

      await asUser(() => service.update(userId, id, { transactionDate: SENT }));
      expect(await balances()).toEqual([840, 100]);
    });

    it("refuses to move the split when its leg is reconciled and locked", async () => {
      const id = await importedSplit();
      const leg = await legOf(id);
      await db.manager.update(Transaction, leg, {
        status: TransactionStatus.RECONCILED,
      });
      await db.manager.save(UserPreference, {
        userId,
        lockReconciledTransactions: true,
      });

      await expect(
        asUser(() =>
          service.update(userId, id, { transactionDate: "2026-01-20" }),
        ),
      ).rejects.toThrow(/reconciled/i);

      expect(await dateOf(id)).toBe(SENT);
      expect(await dateOf(leg)).toBe(RECEIVED);
    });

    it("leaves the leg alone when an edit sends the split's date unchanged", async () => {
      const id = await importedSplit();

      await asUser(() =>
        service.update(userId, id, {
          transactionDate: SENT,
          description: "note",
        }),
      );

      expect(await dateOf(await legOf(id))).toBe(RECEIVED);
    });

    it("moves the leg with the split when the split's date changes", async () => {
      const id = await importedSplit();

      await asUser(() =>
        service.update(userId, id, {
          transactionDate: "2026-01-20",
          isSplit: true,
          splits: lines(),
        }),
      );

      expect(await dateOf(id)).toBe("2026-01-20");
      expect(await dateOf(await legOf(id))).toBe("2026-01-20");
      expect(await balances()).toEqual([840, 100]);
    });
  });
});
