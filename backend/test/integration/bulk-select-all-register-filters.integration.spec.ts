import type { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";
import { TransactionAttachment } from "@/attachments/entities/transaction-attachment.entity";
import { Tag } from "@/tags/entities/tag.entity";
import { withUserContext } from "@/common/db/with-context";
import { IncomeExpenseSide } from "@/common/income-expense-posting";
import { Currency } from "@/currencies/entities/currency.entity";
import type {
  BulkDeleteDto,
  BulkUpdateDto,
  BulkUpdateFilterDto,
} from "@/transactions/dto/bulk-update.dto";
import {
  Transaction,
  TransactionStatus,
} from "@/transactions/entities/transaction.entity";
import { TransactionsModule } from "@/transactions/transactions.module";
import { TransactionsService } from "@/transactions/transactions.service";
import { parseTagKeyFilter } from "@/transactions/tag-key-filter.util";
import {
  createIntegrationModule,
  createTestUserDirect,
} from "../helpers/integration-setup";
import {
  createTestAccount,
  createTestCategory,
} from "../helpers/test-factories";

/**
 * A select-all ("filter" mode) bulk command acts on exactly the rows the
 * register lists under the same filters. The register's status, entry
 * currency, attachment and KEY:VALUE tag filters were missing from the bulk
 * filter, so a person who filtered the register, chose "select all matching"
 * and confirmed the count it showed changed or deleted every row the other
 * filters matched, including the rows those four filters had hidden.
 */
describe("Select-all bulk commands honour every register filter", () => {
  let app: TestingModule;
  let db: DataSource;
  let service: TransactionsService;
  let userId: string;
  let accountId: string;

  beforeAll(async () => {
    app = await createIntegrationModule([TransactionsModule]);
    db = app.get(DataSource);
    service = app.get(TransactionsService);
    await db.getRepository(Currency).save([
      { code: "EUR", name: "Euro", symbol: "€", decimalPlaces: 2 },
      { code: "USD", name: "US Dollar", symbol: "$", decimalPlaces: 2 },
    ]);
  });
  afterAll(async () => {
    await app?.close();
  });
  beforeEach(async () => {
    userId = (await createTestUserDirect(db)).id;
    accountId = (await createTestAccount(db, userId, { currencyCode: "EUR" }))
      .id;
  });

  async function create(
    amount: number,
    status: TransactionStatus = TransactionStatus.UNRECONCILED,
  ): Promise<string> {
    const row = await service.create(userId, {
      accountId,
      amount,
      currencyCode: "EUR",
      transactionDate: "2026-11-02",
      status,
    });
    return row.id;
  }

  async function tag(transactionId: string, name: string): Promise<void> {
    const repo = db.getRepository(Tag);
    const existing = await repo.findOneBy({ userId, name });
    const tagRow = existing ?? (await repo.save({ userId, name }));
    await db.query(
      "INSERT INTO transaction_tags (transaction_id, tag_id) VALUES ($1,$2)",
      [transactionId, tagRow.id],
    );
  }

  /** The ids the register lists under the same filters, through its own query. */
  async function registerIds(filters: BulkUpdateFilterDto): Promise<string[]> {
    const rows = await service.findRegisterExportRows(userId, {
      accountIds: filters.accountIds,
      statuses: filters.statuses,
      originalCurrencyCodes: filters.originalCurrencyCodes,
      hasAttachments: filters.hasAttachments,
      tagKeyFilter: parseTagKeyFilter(
        filters.tagKey,
        filters.tagKeyOp,
        filters.tagKeyValue,
      ),
      includeInvestmentBrokerage: false,
      jointAccountIds: [],
      sortBy: "date",
      sortDirection: "ASC",
    });
    return rows.map((row) => row.id).sort();
  }

  async function idsWithDescription(description: string): Promise<string[]> {
    const rows = await db
      .getRepository(Transaction)
      .findBy({ userId, description });
    return rows.map((row) => row.id).sort();
  }

  async function remainingIds(): Promise<string[]> {
    const rows = await db.getRepository(Transaction).findBy({ userId });
    return rows.map((row) => row.id).sort();
  }

  it("updates only the rows a tag-key filter leaves in the register", async () => {
    await withUserContext(userId, async () => {
      const canada = await create(-10);
      await tag(canada, "country:Canada");
      const france = await create(-20);
      await tag(france, "country:France");
      await create(-30); // no country tag at all

      const filters: BulkUpdateFilterDto = {
        accountIds: [accountId],
        tagKey: "country",
        tagKeyOp: "contains",
        tagKeyValue: "can",
      };
      expect(await registerIds(filters)).toEqual([canada]);

      const dto: BulkUpdateDto = {
        mode: "filter",
        filters,
        description: "bulk-edited",
      };
      const result = await service.bulkUpdate(userId, dto);

      expect(result.updated).toBe(1);
      expect(await idsWithDescription("bulk-edited")).toEqual([canada]);
    });
  });

  it("deletes only the rows a negated tag-key filter leaves in the register", async () => {
    await withUserContext(userId, async () => {
      const canada = await create(-10);
      await tag(canada, "country:Canada");
      const untagged = await create(-30);

      const filters: BulkUpdateFilterDto = {
        accountIds: [accountId],
        tagKey: "country",
        tagKeyOp: "noValue",
      };
      expect(await registerIds(filters)).toEqual([untagged]);

      const dto: BulkDeleteDto = { mode: "filter", filters };
      const result = await service.bulkDelete(userId, dto);

      expect(result.deleted).toBe(1);
      expect(await remainingIds()).toEqual([canada]);
    });
  });

  it("deletes only the rows a status filter leaves in the register", async () => {
    await withUserContext(userId, async () => {
      const cleared = await create(-10, TransactionStatus.CLEARED);
      const pending = await create(-20, TransactionStatus.UNRECONCILED);

      const filters: BulkUpdateFilterDto = {
        accountIds: [accountId],
        statuses: [TransactionStatus.UNRECONCILED],
      };
      expect(await registerIds(filters)).toEqual([pending]);

      const result = await service.bulkDelete(userId, {
        mode: "filter",
        filters,
      });

      expect(result.deleted).toBe(1);
      expect(await remainingIds()).toEqual([cleared]);
    });
  });

  // The register uppercases a currency code it is given; the bulk filter read
  // "usd" verbatim and matched none of the USD rows the register counted.
  it("reads a lower-case currency code as the register does, in both scopes", async () => {
    await withUserContext(userId, async () => {
      const foreign = await create(-10);
      await create(-20);
      await db.query(
        "UPDATE transactions SET original_currency_code = 'USD', original_amount = 1 WHERE id = $1",
        [foreign],
      );

      const plain = await service.bulkUpdate(userId, {
        mode: "filter",
        filters: { accountIds: [accountId], originalCurrencyCodes: ["usd"] },
        description: "bulk-edited",
      });
      expect(plain.updated).toBe(1);
      expect(await idsWithDescription("bulk-edited")).toEqual([foreign]);

      const report = await service.bulkUpdate(userId, {
        mode: "filter",
        filters: { accountIds: [accountId] },
        reportCategoryScope: {
          reportSide: IncomeExpenseSide.Expense,
          originalCurrencyCodes: ["usd"],
        },
        description: "report-edited",
      });
      expect(report.updated).toBe(1);
      expect(await idsWithDescription("report-edited")).toEqual([foreign]);
    });
  });

  // The report scope read the tag key from reportCategoryScope alone, so one
  // sent in `filters` (where the DTO accepts it) was dropped and the command
  // deleted every expense posting in range.
  it("honours a tag key sent in filters on a report-scoped delete", async () => {
    await withUserContext(userId, async () => {
      const trip = await create(-10);
      await tag(trip, "trip:Rome");
      const other = await create(-20);

      const result = await service.bulkDelete(userId, {
        mode: "filter",
        filters: {
          accountIds: [accountId],
          tagKey: "trip",
          tagKeyOp: "hasValue",
        },
        reportCategoryScope: { reportSide: IncomeExpenseSide.Expense },
      });

      expect(result.deleted).toBe(1);
      expect(await remainingIds()).toEqual([other]);
    });
  });

  // The category expansion now returns only the person's own categories and
  // binds them as one array. A filter naming a category that is not theirs
  // must select nothing on the register and in the bulk command, never fall
  // back to "no category filter"; a real parent still reaches its child.
  it("selects a category's subtree, and nothing for a category that is not the person's", async () => {
    await withUserContext(userId, async () => {
      const parent = await createTestCategory(db, userId, { name: "Food" });
      const child = await createTestCategory(db, userId, {
        name: "Groceries",
        parentId: parent.id,
      });
      const filed = await service.create(userId, {
        accountId,
        amount: -10,
        currencyCode: "EUR",
        transactionDate: "2026-11-02",
        categoryId: child.id,
      });
      await create(-20);

      const byParent: BulkUpdateFilterDto = {
        accountIds: [accountId],
        categoryIds: [parent.id],
      };
      const listed = await service.findRegisterExportRows(userId, {
        accountIds: [accountId],
        categoryIds: [parent.id],
        includeInvestmentBrokerage: false,
        jointAccountIds: [],
        sortBy: "date",
        sortDirection: "ASC",
      });
      expect(listed.map((row) => row.id)).toEqual([filed.id]);
      const updated = await service.bulkUpdate(userId, {
        mode: "filter",
        filters: byParent,
        description: "bulk-edited",
      });
      expect(updated.updated).toBe(1);

      const foreign = "d290f1ee-6c54-4b01-90e6-d701748f0851";
      const none = await service.findRegisterExportRows(userId, {
        accountIds: [accountId],
        categoryIds: [foreign],
        includeInvestmentBrokerage: false,
        jointAccountIds: [],
        sortBy: "date",
        sortDirection: "ASC",
      });
      expect(none).toEqual([]);
      const deleted = await service.bulkDelete(userId, {
        mode: "filter",
        filters: { accountIds: [accountId], categoryIds: [foreign] },
      });
      expect(deleted.deleted).toBe(0);
      expect((await remainingIds()).length).toBe(2);
    });
  });

  // The register requires ONE split line to carry both the filtered category
  // and the filtered tag; the bulk path joined the line's tags off a second
  // splits alias, so line 1's category and line 2's tag together selected a
  // split the register hid.
  it("requires one split line to match both the category and the tag filter", async () => {
    await withUserContext(userId, async () => {
      const groceries = await createTestCategory(db, userId, {
        name: "Groceries",
      });
      const fuel = await createTestCategory(db, userId, { name: "Fuel" });
      const split = await service.create(userId, {
        accountId,
        amount: -30,
        currencyCode: "EUR",
        transactionDate: "2026-11-02",
        splits: [
          { amount: -10, categoryId: groceries.id },
          { amount: -20, categoryId: fuel.id },
        ],
      });
      const tagRow = await db
        .getRepository(Tag)
        .save({ userId, name: "Roadtrip" });
      const [fuelLine] = await db.query(
        "SELECT id FROM transaction_splits WHERE transaction_id = $1 AND category_id = $2",
        [split.id, fuel.id],
      );
      await db.query(
        "INSERT INTO transaction_split_tags (transaction_split_id, tag_id) VALUES ($1,$2)",
        [fuelLine.id, tagRow.id],
      );

      const listed = await service.findRegisterExportRows(userId, {
        accountIds: [accountId],
        categoryIds: [groceries.id],
        tagIds: [tagRow.id],
        includeInvestmentBrokerage: false,
        jointAccountIds: [],
        sortBy: "date",
        sortDirection: "ASC",
      });
      expect(listed).toEqual([]);

      const result = await service.bulkDelete(userId, {
        mode: "filter",
        filters: {
          accountIds: [accountId],
          categoryIds: [groceries.id],
          tagIds: [tagRow.id],
        },
      });
      expect(result.deleted).toBe(0);
      expect(await remainingIds()).toEqual([split.id]);
    });
  });

  // The DTO allows an exclusion list far longer than PostgreSQL's 65,535 bind
  // parameters; bound one placeholder per id, such a select-all failed.
  it("binds a long exclusion list as one parameter", async () => {
    await withUserContext(userId, async () => {
      const kept = await create(-10);
      const changed = await create(-20);
      const excludedIds = Array.from(
        { length: 70_000 },
        (_, i) => `00000000-0000-4000-8000-${i.toString(16).padStart(12, "0")}`,
      );
      excludedIds.push(kept);

      const result = await service.bulkUpdate(userId, {
        mode: "filter",
        filters: { accountIds: [accountId] },
        excludedIds,
        description: "bulk-edited",
      });

      expect(result.updated).toBe(1);
      expect(await idsWithDescription("bulk-edited")).toEqual([changed]);
    });
  });

  it("updates only the rows the entry-currency and attachment filters leave in the register", async () => {
    await withUserContext(userId, async () => {
      const foreignAttached = await create(-10);
      const foreignBare = await create(-20);
      const homeAttached = await create(-30);
      for (const id of [foreignAttached, foreignBare]) {
        await db.query(
          "UPDATE transactions SET original_currency_code = 'USD', original_amount = 1 WHERE id = $1",
          [id],
        );
      }
      for (const id of [foreignAttached, homeAttached]) {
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

      const filters: BulkUpdateFilterDto = {
        accountIds: [accountId],
        originalCurrencyCodes: ["USD"],
        hasAttachments: true,
      };
      expect(await registerIds(filters)).toEqual([foreignAttached]);

      const result = await service.bulkUpdate(userId, {
        mode: "filter",
        filters,
        description: "bulk-edited",
      });

      expect(result.updated).toBe(1);
      expect(await idsWithDescription("bulk-edited")).toEqual([
        foreignAttached,
      ]);
    });
  });
});
