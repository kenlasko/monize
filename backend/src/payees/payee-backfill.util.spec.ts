import { IsNull, Not } from "typeorm";
import {
  applyPayeeCategoryToAll,
  backfillPayeeCategory,
  countUncategorizedTransactionsByPayee,
  countUncategorizedTransactionsForPayee,
} from "./payee-backfill.util";
import { Transaction } from "../transactions/entities/transaction.entity";
import { TransactionStatus } from "../transactions/entities/transaction-status.enum";

const userId = "user-1";

/** The user's reconciled-lock preference, as `isReconciledLockEnabled` reads it. */
function withLock(locked: boolean) {
  return {
    getRepository: jest.fn().mockReturnValue({
      findOne: jest
        .fn()
        .mockResolvedValue({ userId, lockReconciledTransactions: locked }),
    }),
  };
}

describe("payee-backfill.util", () => {
  describe("countUncategorizedTransactionsByPayee", () => {
    function makeManager(rows: Array<{ payeeId: string; cnt: string }>): {
      manager: any;
      qb: Record<string, jest.Mock>;
    } {
      const qb: Record<string, jest.Mock> = {
        select: jest.fn().mockReturnThis(),
        addSelect: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        groupBy: jest.fn().mockReturnThis(),
        getRawMany: jest.fn().mockResolvedValue(rows),
      };
      const manager = {
        ...withLock(false),
        createQueryBuilder: jest.fn().mockReturnValue(qb),
      };
      return { manager, qb };
    }

    it("maps each payee id to its parsed count", async () => {
      const { manager } = makeManager([
        { payeeId: "p1", cnt: "4" },
        { payeeId: "p2", cnt: "1" },
      ]);

      const result = await countUncategorizedTransactionsByPayee(
        manager,
        userId,
      );

      expect(result.get("p1")).toBe(4);
      expect(result.get("p2")).toBe(1);
      expect(result.size).toBe(2);
    });

    it("returns an empty map when there are no uncategorized transactions", async () => {
      const { manager } = makeManager([]);

      const result = await countUncategorizedTransactionsByPayee(
        manager,
        userId,
      );

      expect(result.size).toBe(0);
    });

    it("filters by user, presence of payee, missing category, and excludes transfers/splits", async () => {
      const { manager, qb } = makeManager([]);

      await countUncategorizedTransactionsByPayee(manager, userId);

      expect(qb.where).toHaveBeenCalledWith("t.user_id = :userId", { userId });
      const andWhereClauses = qb.andWhere.mock.calls.map((c) => c[0]);
      expect(andWhereClauses).toEqual(
        expect.arrayContaining([
          "t.payee_id IS NOT NULL",
          "t.category_id IS NULL",
          "t.is_transfer = false",
          "t.is_split = false",
        ]),
      );
    });
  });

  describe("backfillPayeeCategory", () => {
    it("updates only the payee's uncategorized, non-transfer, non-split rows", async () => {
      const manager = {
        ...withLock(false),
        update: jest.fn().mockResolvedValue({ affected: 5 }),
      };

      const affected = await backfillPayeeCategory(
        manager as any,
        userId,
        "p1",
        "cat-1",
      );

      expect(affected).toBe(5);
      expect(manager.update).toHaveBeenCalledWith(
        Transaction,
        {
          userId,
          payeeId: "p1",
          categoryId: IsNull(),
          isTransfer: false,
          isSplit: false,
        },
        { categoryId: "cat-1" },
      );
    });

    it("returns 0 when the driver reports no affected count", async () => {
      const manager = {
        ...withLock(false),
        update: jest.fn().mockResolvedValue({}),
      };

      const affected = await backfillPayeeCategory(
        manager as any,
        userId,
        "p1",
        "cat-1",
      );

      expect(affected).toBe(0);
    });
  });

  describe("applyPayeeCategoryToAll", () => {
    it("updates all of the payee's non-transfer, non-split rows regardless of existing category", async () => {
      const manager = {
        ...withLock(false),
        update: jest.fn().mockResolvedValue({ affected: 8 }),
      };

      const affected = await applyPayeeCategoryToAll(
        manager as any,
        userId,
        "p1",
        "cat-1",
      );

      expect(affected).toBe(8);
      // No categoryId condition: rows that already have a category are
      // overwritten, unlike the uncategorized-only backfill.
      expect(manager.update).toHaveBeenCalledWith(
        Transaction,
        {
          userId,
          payeeId: "p1",
          isTransfer: false,
          isSplit: false,
        },
        { categoryId: "cat-1" },
      );
    });

    it("returns 0 when the driver reports no affected count", async () => {
      const manager = {
        ...withLock(false),
        update: jest.fn().mockResolvedValue({}),
      };

      const affected = await applyPayeeCategoryToAll(
        manager as any,
        userId,
        "p1",
        "cat-1",
      );

      expect(affected).toBe(0);
    });
  });

  // A payee's default category reaches no RECONCILED row while the lock is
  // on, as a rule run skips them (#3008 review): the AI and MCP tools steer a
  // bank's name variants to this path instead of a rule.
  describe("under the reconciled lock", () => {
    it("backfills no reconciled row", async () => {
      const manager = {
        ...withLock(true),
        update: jest.fn().mockResolvedValue({ affected: 2 }),
      };

      await backfillPayeeCategory(manager as any, userId, "p1", "cat-1");

      expect(manager.update).toHaveBeenCalledWith(
        Transaction,
        expect.objectContaining({
          categoryId: IsNull(),
          status: Not(TransactionStatus.RECONCILED),
        }),
        { categoryId: "cat-1" },
      );
    });

    it("recategorizes no reconciled row when applying to all", async () => {
      const manager = {
        ...withLock(true),
        update: jest.fn().mockResolvedValue({ affected: 2 }),
      };

      await applyPayeeCategoryToAll(manager as any, userId, "p1", "cat-1");

      expect(manager.update).toHaveBeenCalledWith(
        Transaction,
        expect.objectContaining({ status: Not(TransactionStatus.RECONCILED) }),
        { categoryId: "cat-1" },
      );
    });

    it("counts the rows the backfill reaches, so a card says what it writes", async () => {
      const manager = {
        ...withLock(true),
        count: jest.fn().mockResolvedValue(3),
      };

      await countUncategorizedTransactionsForPayee(
        manager as any,
        userId,
        "p1",
      );

      expect(manager.count).toHaveBeenCalledWith(Transaction, {
        where: expect.objectContaining({
          status: Not(TransactionStatus.RECONCILED),
        }),
      });
    });

    it("leaves reconciled rows out of the per-payee counts", async () => {
      const qb: Record<string, jest.Mock> = {
        select: jest.fn().mockReturnThis(),
        addSelect: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        groupBy: jest.fn().mockReturnThis(),
        getRawMany: jest.fn().mockResolvedValue([]),
      };
      const manager = {
        ...withLock(true),
        createQueryBuilder: jest.fn().mockReturnValue(qb),
      };

      await countUncategorizedTransactionsByPayee(manager as any, userId);

      expect(qb.andWhere).toHaveBeenCalledWith("t.status <> :reconciled", {
        reconciled: TransactionStatus.RECONCILED,
      });
    });

    it("reaches reconciled rows as before when the lock is off", async () => {
      const manager = {
        ...withLock(false),
        update: jest.fn().mockResolvedValue({ affected: 2 }),
      };

      await backfillPayeeCategory(manager as any, userId, "p1", "cat-1");

      expect(manager.update.mock.calls[0][1]).not.toHaveProperty("status");
    });
  });
});
