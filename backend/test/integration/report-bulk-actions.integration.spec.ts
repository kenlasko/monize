import type { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";
import { TransactionAttachment } from "@/attachments/entities/transaction-attachment.entity";
import { Tag } from "@/tags/entities/tag.entity";
import { Account } from "@/accounts/entities/account.entity";
import { IncomeExpenseSide } from "@/common/income-expense-posting";
import { withUserContext } from "@/common/db/with-context";
import { Currency } from "@/currencies/entities/currency.entity";
import type { BulkUpdateDto } from "@/transactions/dto/bulk-update.dto";
import {
  Transaction,
  TransactionStatus,
} from "@/transactions/entities/transaction.entity";
import { TransactionSplit } from "@/transactions/entities/transaction-split.entity";
import { TransactionsModule } from "@/transactions/transactions.module";
import { TransactionsService } from "@/transactions/transactions.service";
import {
  createIntegrationModule,
  createTestUserDirect,
} from "../helpers/integration-setup";
import {
  createTestAccount,
  createTestCategory,
} from "../helpers/test-factories";

describe("Bulk actions from Income vs Expenses", () => {
  let app: TestingModule;
  let db: DataSource;
  let service: TransactionsService;
  let userId: string;
  let accountId: string;
  let income: BulkUpdateDto;

  beforeAll(async () => {
    app = await createIntegrationModule([TransactionsModule]);
    db = app.get(DataSource);
    service = app.get(TransactionsService);
    await db
      .getRepository(Currency)
      .save({ code: "EUR", name: "Euro", symbol: "€", decimalPlaces: 2 });
  });
  afterAll(async () => {
    await app?.close();
  });
  beforeEach(async () => {
    userId = (await createTestUserDirect(db)).id;
    accountId = (await createTestAccount(db, userId, { currencyCode: "EUR" }))
      .id;
    income = {
      mode: "filter",
      filters: { accountIds: [accountId] },
      reportCategoryScope: { reportSide: IncomeExpenseSide.Income },
    };
  });

  function create(
    amount: number,
    options: {
      splits?: { amount: number; memo: string }[];
      description?: string;
      status?: TransactionStatus;
    } = {},
  ) {
    return service.create(userId, {
      accountId,
      amount,
      currencyCode: "EUR",
      transactionDate: "2026-11-02",
      ...options,
    });
  }
  async function balance() {
    return Number(
      (await db.getRepository(Account).findOneByOrFail({ id: accountId }))
        .currentBalance,
    );
  }
  function mixed() {
    return create(-3, {
      splits: [
        { amount: 5, memo: "receipt" },
        { amount: -8, memo: "purchase" },
      ],
    });
  }
  it("deletes a separate income posting while preserving the expense balance", async () => {
    await withUserContext(userId, async () => {
      await create(5);
      const expense = await create(-8);
      const preview = await service.previewReportBulk(userId, "delete", income);
      expect(preview.count).toBe(1);
      await service.bulkDelete(userId, {
        ...income,
        previewDigest: preview.digest,
      });
      expect(
        (await db.getRepository(Transaction).findBy({ userId })).map(
          (t) => t.id,
        ),
      ).toEqual([expense.id]);
      expect(await balance()).toBe(-8);
    });
  });

  it("counts a split once and intersects tag and attachment filters", async () => {
    await withUserContext(userId, async () => {
      const parent = await create(-3, {
        splits: [
          { amount: 2, memo: "first" },
          { amount: 3, memo: "second" },
          { amount: -8, memo: "expense" },
        ],
      });
      const tag = await db
        .getRepository(Tag)
        .save({ userId, name: "November" });
      const tagged = await create(6);
      const attached = await create(7);
      for (const id of [tagged.id, parent.id]) {
        await db.query(
          "INSERT INTO transaction_tags (transaction_id, tag_id) VALUES ($1,$2)",
          [id, tag.id],
        );
      }
      for (const id of [attached.id, parent.id]) {
        await db.getRepository(TransactionAttachment).save({
          userId,
          transactionId: id,
          filename: "receipt.txt",
          contentType: "text/plain",
          byteSize: 1,
          sha256: "0".repeat(64),
          storageKey: id,
        });
      }
      const data = {
        ...income,
        filters: { ...income.filters, tagIds: [tag.id] },
        reportCategoryScope: {
          reportSide: IncomeExpenseSide.Income,
          hasAttachments: true,
        },
      };
      const preview = await service.previewReportBulk(userId, "delete", data);
      expect(preview.count).toBe(1);
      expect(preview.partial[0].id).toBe(parent.id);
      expect(
        preview.partial[0].lines
          .filter((l) => l.matches)
          .map((l) => Number(l.amount))
          .sort(),
      ).toEqual([2, 3]);
      expect(
        preview.partial[0].lines
          .filter((l) => !l.matches)
          .map((l) => Number(l.amount)),
      ).toEqual([-8]);
      expect(Number(preview.partial[0].amount)).toBe(-3);
      expect(await balance()).toBe(10);
    });
  });

  it("identifies a hidden transfer destination before reversing balances in both accounts", async () => {
    await withUserContext(userId, async () => {
      const savings = await createTestAccount(db, userId, {
        currencyCode: "EUR",
        name: "Savings",
      });
      const split = await service.create(userId, {
        accountId,
        amount: -3,
        currencyCode: "EUR",
        transactionDate: "2026-11-02",
        splits: [
          { amount: 5, memo: "receipt" },
          { amount: -8, transferAccountId: savings.id },
        ],
      });
      const preview = await service.previewReportBulk(userId, "delete", income);
      expect(preview.partial[0].id).toBe(split.id);
      expect(preview.partial[0].lines.find((l) => !l.matches)).toMatchObject({
        label: "Savings",
      });
      expect(await balance()).toBe(-3);
      const savingsBalance = async () =>
        Number(
          (await db.getRepository(Account).findOneByOrFail({ id: savings.id }))
            .currentBalance,
        );
      expect(await savingsBalance()).toBe(8);
      await service.bulkDelete(userId, {
        ...income,
        previewDigest: preview.digest,
      });
      expect(await balance()).toBe(0);
      expect(await savingsBalance()).toBe(0);
    });
  });

  it.each(["ids", "filter"] as const)(
    "preserves the clicked side and deselection (%s)",
    async (mode) => {
      await withUserContext(userId, async () => {
        const first = await create(5);
        const retained = await create(6);
        const third = await create(7);
        const expense = await create(-8);
        const data =
          mode === "ids"
            ? {
                ...income,
                mode,
                transactionIds: [first.id, third.id, expense.id],
              }
            : { ...income, mode, excludedIds: [retained.id] };
        const preview = await service.previewReportBulk(userId, "delete", data);
        expect(preview).toMatchObject({ count: 2, partial: [] });
        expect(
          await service.bulkDelete(userId, {
            ...data,
            previewDigest: preview.digest,
          }),
        ).toEqual({ deleted: 2 });
        expect(
          (await db.getRepository(Transaction).findBy({ userId }))
            .map((t) => t.id)
            .sort(),
        ).toEqual([retained.id, expense.id].sort());
        expect(await balance()).toBe(-2);
      });
    },
  );
  it("shows all siblings, refuses stale or missing confirmation and deletes the confirmed split", async () => {
    await withUserContext(userId, async () => {
      const split = await mixed();
      const before = await service.previewReportBulk(userId, "delete", income);
      expect(before.count).toBe(1);
      expect(before.partial[0]).toMatchObject({
        id: split.id,
        currency: "EUR",
      });
      expect(Number(before.partial[0].amount)).toBe(-3);
      expect(
        before.partial[0].lines.map((l) => [Number(l.amount), l.matches]),
      ).toEqual(
        expect.arrayContaining([
          [5, true],
          [-8, false],
        ]),
      );
      await expect(service.bulkDelete(userId, income)).rejects.toThrow();
      expect(
        await service.previewReportBulk(userId, "delete", {
          ...income,
          excludedIds: [split.id],
        }),
      ).toMatchObject({ count: 0 });
      expect(await balance()).toBe(-3);
      await service.update(userId, split.id, {
        amount: -4,
        splits: [
          { amount: 5, memo: "receipt" },
          { amount: -9, memo: "purchase" },
        ],
      });
      await expect(
        service.bulkDelete(userId, { ...income, previewDigest: before.digest }),
      ).rejects.toThrow();
      const after = await service.previewReportBulk(userId, "delete", income);
      expect(Number(after.partial[0].amount)).toBe(-4);
      expect(await balance()).toBe(-4);
      await service.bulkDelete(userId, {
        ...income,
        previewDigest: after.digest,
      });
      expect(
        await db
          .getRepository(TransactionSplit)
          .countBy({ transactionId: split.id }),
      ).toBe(0);
      expect(await balance()).toBe(0);
    });
  });
  it("updates parent status and just the matching category line in one request", async () => {
    await withUserContext(userId, async () => {
      const split = await mixed();
      const category = await createTestCategory(db, userId, {
        name: "Salary",
        categoryType: "income",
      });
      const data = {
        ...income,
        categoryId: category.id,
        status: TransactionStatus.CLEARED,
      };
      const preview = await service.previewReportBulk(userId, "update", data);
      await expect(
        service.bulkUpdate(userId, {
          ...data,
          status: TransactionStatus.VOID,
          previewDigest: preview.digest,
        }),
      ).rejects.toThrow();
      expect(
        await service.bulkUpdate(userId, {
          ...data,
          previewDigest: preview.digest,
        }),
      ).toMatchObject({ updated: 1, splitLinesUpdated: 1 });
      const lines = await db
        .getRepository(TransactionSplit)
        .findBy({ transactionId: split.id });
      expect(lines.map((l) => [Number(l.amount), l.categoryId])).toEqual(
        expect.arrayContaining([
          [5, category.id],
          [-8, null],
        ]),
      );
      expect(
        (await db.getRepository(Transaction).findOneByOrFail({ id: split.id }))
          .status,
      ).toBe(TransactionStatus.CLEARED);
      expect(await balance()).toBe(-3);
    });
  });
  it("intersects search and status filters with the expense side", async () => {
    await withUserContext(userId, async () => {
      const props = {
        description: "selected",
        status: TransactionStatus.CLEARED,
      };
      const expense = await create(-8, props);
      const credit = await create(5, props);
      const pending = await create(-6, { description: "selected" });
      const other = await create(-7, { ...props, description: "another" });
      const data: BulkUpdateDto = {
        ...income,
        filters: { ...income.filters, search: "selected" },
        reportCategoryScope: {
          reportSide: IncomeExpenseSide.Expense,
          statuses: [TransactionStatus.CLEARED],
        },
        status: TransactionStatus.VOID,
      };
      const preview = await service.previewReportBulk(userId, "update", data);
      expect(preview.count).toBe(1);
      await service.bulkUpdate(userId, {
        ...data,
        previewDigest: preview.digest,
      });
      const rows = await db.getRepository(Transaction).findBy({ userId });
      expect(rows.find((t) => t.id === expense.id)?.status).toBe(
        TransactionStatus.VOID,
      );
      expect(
        rows
          .filter((t) => [credit.id, pending.id, other.id].includes(t.id))
          .every((t) => t.status !== TransactionStatus.VOID),
      ).toBe(true);
      expect(await balance()).toBe(-8);
    });
  });
});
