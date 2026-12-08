import type { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";
import { withUserContext } from "@/common/db/with-context";
import { Currency } from "@/currencies/entities/currency.entity";
import type { BulkUpdateDto } from "@/transactions/dto/bulk-update.dto";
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

/**
 * INV-REPORT-006: under the "uncategorized" pseudo-id the register lists a
 * split by its uncategorized lines alone, so a bulk recategorization through
 * that view rewrites those lines and never a categorized sibling
 * (docs/specs/split-bulk-update.md truth table A, I2).
 *
 * Chequing holds a mixed split M of -100 EUR: Groceries -60, two
 * uncategorized lines -25 and -5, and Household -10.
 */
describe("a split's uncategorized lines under a bulk recategorization (integration)", () => {
  let app: TestingModule;
  let db: DataSource;
  let service: TransactionsService;
  let userId: string;
  let chequing: string;
  let groceries: string;
  let household: string;
  let dining: string;
  let mixedId: string;

  beforeAll(async () => {
    app = await createIntegrationModule([TransactionsModule]);
    db = app.get(DataSource);
    service = app.get(TransactionsService);
    await db
      .getRepository(Currency)
      .save([{ code: "EUR", name: "Euro", symbol: "€", decimalPlaces: 2 }]);
  });
  afterAll(async () => {
    await app?.close();
  });

  const asUser = <T>(fn: () => Promise<T>): Promise<T> =>
    withUserContext(userId, fn);

  beforeEach(async () => {
    userId = (await createTestUserDirect(db)).id;
    chequing = (
      await createTestAccount(db, userId, {
        name: "Chequing",
        currencyCode: "EUR",
      })
    ).id;
    groceries = (await createTestCategory(db, userId, { name: "Groceries" }))
      .id;
    household = (await createTestCategory(db, userId, { name: "Household" }))
      .id;
    dining = (await createTestCategory(db, userId, { name: "Dining" })).id;
    mixedId = (
      await asUser(() =>
        service.create(userId, {
          accountId: chequing,
          transactionDate: "2026-11-02",
          amount: -100,
          currencyCode: "EUR",
          isSplit: true,
          splits: [
            { categoryId: groceries, amount: -60 },
            { amount: -25 },
            { amount: -5 },
            { categoryId: household, amount: -10 },
          ],
        }),
      )
    ).id;
  });

  /** Each line of M as [amount, category], most negative first. */
  async function lines(): Promise<[number, string | null][]> {
    const rows = await db.getRepository(TransactionSplit).find({
      where: { transactionId: mixedId },
      order: { amount: "ASC" },
    });
    return rows.map((line) => [Number(line.amount), line.categoryId]);
  }

  const recategorize = (dto: Omit<BulkUpdateDto, "categoryId">) =>
    asUser(() => service.bulkUpdate(userId, { ...dto, categoryId: dining }));

  it("lists M by its uncategorized lines alone", async () => {
    const page = await asUser(() =>
      service.findAll(userId, [chequing], undefined, undefined, [
        "uncategorized",
      ]),
    );

    expect(page.data.map((row) => row.id)).toEqual([mixedId]);
    expect(
      (page.data[0].splits ?? []).map((line) => Number(line.amount)).sort(),
    ).toEqual([-25, -5]);
  });

  describe("hand-picked (ids mode)", () => {
    it("rewrites only the uncategorized lines", async () => {
      const result = await recategorize({
        mode: "ids",
        transactionIds: [mixedId],
        categoryFilterIds: ["uncategorized"],
      });

      expect(result.splitLinesUpdated).toBe(2);
      expect(await lines()).toEqual([
        [-60, groceries],
        [-25, dining],
        [-10, household],
        [-5, dining],
      ]);
    });

    it("rewrites only the in-range uncategorized line under an amount range", async () => {
      await recategorize({
        mode: "ids",
        transactionIds: [mixedId],
        categoryFilterIds: ["uncategorized"],
        amountFilterTo: -20,
      });

      expect(await lines()).toEqual([
        [-60, groceries],
        [-25, dining],
        [-10, household],
        [-5, null],
      ]);
    });

    it("adds the uncategorized lines to a real category's under both", async () => {
      await recategorize({
        mode: "ids",
        transactionIds: [mixedId],
        categoryFilterIds: ["uncategorized", household],
      });

      expect(await lines()).toEqual([
        [-60, groceries],
        [-25, dining],
        [-10, dining],
        [-5, dining],
      ]);
    });

    it("rewrites the uncategorized lines beside the Transfers filter", async () => {
      await recategorize({
        mode: "ids",
        transactionIds: [mixedId],
        categoryFilterIds: ["uncategorized", "transfer"],
      });

      expect(await lines()).toEqual([
        [-60, groceries],
        [-25, dining],
        [-10, household],
        [-5, dining],
      ]);
    });
  });

  describe("select-all (filter mode)", () => {
    // The bulk selection's uncategorized arm takes whole rows only
    // (INV-REGISTER-002), so the pseudo-id alone reaches no split.
    it("reaches no split under the pseudo-id alone", async () => {
      await recategorize({
        mode: "filter",
        filters: { accountIds: [chequing], categoryIds: ["uncategorized"] },
      });

      expect(await lines()).toEqual([
        [-60, groceries],
        [-25, null],
        [-10, household],
        [-5, null],
      ]);
    });

    it("rewrites the uncategorized lines of a split a real category selected", async () => {
      await recategorize({
        mode: "filter",
        filters: {
          accountIds: [chequing],
          categoryIds: ["uncategorized", household],
        },
      });

      expect(await lines()).toEqual([
        [-60, groceries],
        [-25, dining],
        [-10, dining],
        [-5, dining],
      ]);
    });

    it("rewrites only the in-range lines under an amount range", async () => {
      await recategorize({
        mode: "filter",
        filters: {
          accountIds: [chequing],
          categoryIds: ["uncategorized", household],
          amountTo: -8,
        },
      });

      expect(await lines()).toEqual([
        [-60, groceries],
        [-25, dining],
        [-10, dining],
        [-5, null],
      ]);
    });
  });
});
