import { BadRequestException, NotFoundException } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";
import {
  Account,
  AccountSubType,
  AccountType,
} from "@/accounts/entities/account.entity";
import { AiActionBuilderService } from "@/ai/actions/ai-action-builder.service";
import type { AiActionSigningService } from "@/ai/actions/ai-action-signing.service";
import type {
  CreateInvestmentTransactionDescriptor,
  UpdateInvestmentTransactionDescriptor,
} from "@/ai/actions/ai-action.types";
import {
  createInvestmentCommitArgs,
  updateInvestmentCommitArgs,
} from "@/ai/actions/investment-commit-args";
import { CategoriesModule } from "@/categories/categories.module";
import { withUserContext } from "@/common/db/with-context";
import { InvestmentAction } from "@/securities/entities/investment-transaction.entity";
import { InvestmentChargeKind } from "@/securities/entities/investment-transaction-charge.entity";
import { InvestmentTransactionsService } from "@/securities/investment-transactions.service";
import { SecuritiesModule } from "@/securities/securities.module";
import { SecuritiesService } from "@/securities/securities.service";
import { settlePendingPriceWrites } from "@/securities/security-price.service";
import {
  cleanTables,
  createIntegrationModule,
  createTestUserDirect,
} from "../helpers/integration-setup";
import {
  createTestAccount,
  createTestCategory,
} from "../helpers/test-factories";

const FEE = InvestmentChargeKind.FEE;
const TAX = InvestmentChargeKind.TAX;

/**
 * Phase 8 of docs/specs/investment-charges.md (issue #2662): a charge line and
 * an income category written through the assistant's and the MCP server's
 * investment tool, against PostgreSQL. Both adapters prepare a row through
 * `prepareCreateInvestmentSingle` / `prepareUpdateInvestmentSingle`, sign it
 * with the real `AiActionBuilderService`, and commit the signed descriptor
 * through `createInvestmentCommitArgs` / `updateInvestmentCommitArgs`; this
 * walks that path end to end, so what the card shows is what the commit
 * stored, and a category that is not the caller's, or of the wrong type, is
 * refused before anything is written.
 */
describe("Investment charges through the assistant and MCP tools (integration)", () => {
  jest.setTimeout(90000);

  let module: TestingModule;
  let service: InvestmentTransactionsService;
  let builder: AiActionBuilderService;
  let dataSource: DataSource;
  let userId: string;
  let otherUserId: string;
  let cashId: string;
  let feeCategoryId: string;
  let taxCategoryId: string;
  let incomeCategoryId: string;
  let foreignExpenseId: string;

  const asUser = <T>(fn: () => Promise<T>): Promise<T> =>
    withUserContext(userId, fn);

  const storedLines = (id: string) =>
    dataSource.query(
      `SELECT kind, amount::text AS amount, category_id, memo
         FROM investment_transaction_charges
        WHERE investment_transaction_id = $1 ORDER BY sort_order, id`,
      [id],
    ) as Promise<
      {
        kind: string;
        amount: string;
        category_id: string | null;
        memo: string | null;
      }[]
    >;

  const storedRow = async (id: string) =>
    (
      await dataSource.query(
        `SELECT commission::text AS commission, total_amount::text AS total,
                income_category_id
           FROM investment_transactions WHERE id = $1`,
        [id],
      )
    )[0] as {
      commission: string;
      total: string;
      income_category_id: string | null;
    };

  /** Everything a refused write must leave untouched. */
  const ledgerState = async () => ({
    rows: await dataSource.query(
      `SELECT id, commission::text AS commission, total_amount::text AS total,
              income_category_id, updated_at
         FROM investment_transactions ORDER BY id`,
    ),
    lines: await dataSource.query(
      `SELECT id, kind, amount::text AS amount, category_id
         FROM investment_transaction_charges ORDER BY id`,
    ),
    cash: await dataSource.query(
      `SELECT id, amount::text AS amount FROM transactions ORDER BY id`,
    ),
    balances: await dataSource.query(
      `SELECT id, current_balance::text AS balance FROM accounts ORDER BY id`,
    ),
  });

  /** The card, then the commit of what it signed: the adapters' one path. */
  const createThroughTool = (row: Record<string, unknown>) =>
    asUser(async () => {
      const preview = await service.prepareCreateInvestmentSingle(userId, {
        accountName: "Brokerage",
        date: "2026-02-15",
        securityQuery: "GEV",
        ...row,
      } as never);
      const card = builder.buildCreateInvestmentTransaction(userId, preview);
      const created = await service.create(
        userId,
        createInvestmentCommitArgs(
          card.descriptor as CreateInvestmentTransactionDescriptor,
        ),
      );
      return { preview, card, created };
    });

  beforeAll(async () => {
    module = await createIntegrationModule([
      SecuritiesModule,
      CategoriesModule,
    ]);
    service = module.get(InvestmentTransactionsService);
    dataSource = module.get(DataSource);
    builder = new AiActionBuilderService({
      sign: () => "sig",
    } as unknown as AiActionSigningService);
  });

  afterAll(async () => {
    await settlePendingPriceWrites();
    await module.close();
  });

  beforeEach(async () => {
    await cleanTables(dataSource, [
      "action_history",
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
    await dataSource.query(
      `INSERT INTO currencies (code, name, symbol, decimal_places)
       VALUES ('USD', 'US Dollar', '$', 2) ON CONFLICT DO NOTHING`,
    );

    userId = (await createTestUserDirect(dataSource)).id;
    otherUserId = (await createTestUserDirect(dataSource)).id;

    const cash = await createTestAccount(dataSource, userId, {
      name: "Brokerage Cash",
      openingBalance: 100000,
      currentBalance: 100000,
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

    await asUser(() =>
      module.get(SecuritiesService).create(userId, {
        symbol: "GEV",
        name: "GE Vernova",
        securityType: "STOCK" as never,
        currencyCode: "USD",
      } as never),
    );

    feeCategoryId = (
      await createTestCategory(dataSource, userId, {
        name: "Brokerage fees",
        categoryType: "expense",
      })
    ).id;
    taxCategoryId = (
      await createTestCategory(dataSource, userId, {
        name: "Withholding tax",
        categoryType: "expense",
      })
    ).id;
    incomeCategoryId = (
      await createTestCategory(dataSource, userId, {
        name: "Dividends",
        categoryType: "income",
      })
    ).id;
    foreignExpenseId = (
      await createTestCategory(dataSource, otherUserId, {
        name: "Brokerage fees",
        categoryType: "expense",
      })
    ).id;
  });

  it("a BUY with two lines: the card names each line and the commit stores them, in order, with their categories", async () => {
    const { preview, card, created } = await createThroughTool({
      action: InvestmentAction.BUY,
      quantity: 10,
      price: 500,
      charges: [
        { kind: FEE, amount: 4.95, category: "Brokerage fees" },
        { kind: TAX, amount: 15, category: taxCategoryId, memo: "FTT" },
      ],
    });

    expect(card.preview.chargeLines).toEqual([
      {
        kind: FEE,
        amount: 4.95,
        categoryId: feeCategoryId,
        categoryName: "Brokerage fees",
        memo: null,
      },
      {
        kind: TAX,
        amount: 15,
        categoryId: taxCategoryId,
        categoryName: "Withholding tax",
        memo: "FTT",
      },
    ]);
    expect(preview.commission).toBe(19.95);
    expect(preview.totalAmount).toBe(5019.95);

    expect(await storedLines(created.id)).toEqual([
      {
        kind: FEE,
        amount: "4.95000000",
        category_id: feeCategoryId,
        memo: null,
      },
      {
        kind: TAX,
        amount: "15.00000000",
        category_id: taxCategoryId,
        memo: "FTT",
      },
    ]);
    // Preview equals commit (spec section 15).
    expect(Number((await storedRow(created.id)).total)).toBe(
      preview.totalAmount,
    );
    expect(Number((await storedRow(created.id)).commission)).toBe(
      preview.commission,
    );
  });

  it("a DIVIDEND with a tax and an income category: the card shows the gross and the net the commit deposits", async () => {
    const { preview, card, created } = await createThroughTool({
      action: InvestmentAction.DIVIDEND,
      price: 10,
      charges: [{ kind: TAX, amount: 1.5, category: "Withholding tax" }],
      incomeCategory: "Dividends",
    });

    expect(card.preview).toMatchObject({
      grossAmount: 10,
      totalAmount: 8.5,
      cashAmount: 8.5,
      incomeCategoryName: "Dividends",
      chargeLines: [
        { kind: TAX, amount: 1.5, categoryName: "Withholding tax" },
      ],
    });
    const row = await storedRow(created.id);
    expect(row.income_category_id).toBe(incomeCategoryId);
    expect(Number(row.total)).toBe(preview.totalAmount);
    expect(await storedLines(created.id)).toEqual([
      {
        kind: TAX,
        amount: "1.50000000",
        category_id: taxCategoryId,
        memo: null,
      },
    ]);
  });

  it("a commission alone becomes one uncategorized FEE line, and the descriptor states no lines", async () => {
    const { card, created } = await createThroughTool({
      action: InvestmentAction.BUY,
      quantity: 1,
      price: 100,
      commission: 9.99,
    });

    expect(
      (card.descriptor as CreateInvestmentTransactionDescriptor).charges,
    ).toBeUndefined();
    expect(card.preview.chargeLines).toEqual([
      expect.objectContaining({ kind: FEE, amount: 9.99, categoryId: null }),
    ]);
    expect(await storedLines(created.id)).toEqual([
      { kind: FEE, amount: "9.99000000", category_id: null, memo: null },
    ]);
  });

  it("an email dividend's withheld amount: one FEE line, the net as the total, the gross on the card", async () => {
    // The email-receipt trade card (AiReviewWorkService.buildTradeCard)
    // previews the profile's one commission and signs the executed total.
    const created = await asUser(async () => {
      const preview = await service.previewCreateInvestmentTransaction(userId, {
        accountId: (
          await dataSource.query(
            `SELECT id FROM accounts WHERE name = 'Brokerage'`,
          )
        )[0].id,
        action: InvestmentAction.DIVIDEND,
        transactionDate: "2026-02-15",
        securityQuery: "GEV",
        totalAmount: 12.34,
        commission: 2.18,
      });
      expect(preview.grossAmount).toBe(14.52);
      expect(preview.chargeLines).toEqual([
        expect.objectContaining({ kind: FEE, amount: 2.18, categoryId: null }),
      ]);
      const card = builder.buildCreateInvestmentTransaction(userId, preview, {
        aiReviewRequestId: "00000000-0000-4000-8000-000000000001",
      });
      const descriptor =
        card.descriptor as CreateInvestmentTransactionDescriptor;
      expect(descriptor.charges).toBeUndefined();
      expect(descriptor.totalAmount).toBe(12.34);
      return service.create(userId, createInvestmentCommitArgs(descriptor));
    });

    const row = await storedRow(created.id);
    expect(Number(row.total)).toBe(12.34);
    expect(Number(row.commission)).toBe(2.18);
    expect(await storedLines(created.id)).toEqual([
      { kind: FEE, amount: "2.18000000", category_id: null, memo: null },
    ]);
  });

  it("an edit replaces the lines and clears the income category through the edit card", async () => {
    const { created } = await createThroughTool({
      action: InvestmentAction.DIVIDEND,
      price: 10,
      charges: [{ kind: TAX, amount: 1.5 }],
      incomeCategory: "Dividends",
    });

    await asUser(async () => {
      const preview = await service.prepareUpdateInvestmentSingle(userId, {
        transactionId: created.id,
        charges: [
          { kind: TAX, amount: 1.5, category: "Withholding tax" },
          { kind: FEE, amount: 0.5 },
        ],
        incomeCategory: "",
      });
      expect(preview.totalAmount).toBe(8);
      const card = builder.buildUpdateInvestmentTransaction(userId, preview);
      const descriptor =
        card.descriptor as UpdateInvestmentTransactionDescriptor;
      expect(descriptor.incomeCategoryId).toBeNull();
      await service.update(
        userId,
        descriptor.transactionId,
        updateInvestmentCommitArgs(descriptor),
      );
    });

    const row = await storedRow(created.id);
    expect(row.income_category_id).toBeNull();
    expect(Number(row.commission)).toBe(2);
    expect(Number(row.total)).toBe(8);
    expect((await storedLines(created.id)).map((l) => l.kind)).toEqual([
      TAX,
      FEE,
    ]);
  });

  describe("a category that is not the caller's, or of the wrong type, is refused before any write", () => {
    it("another user's category, named by its id, is unknown to the tool", async () => {
      const before = await ledgerState();
      await expect(
        createThroughTool({
          action: InvestmentAction.BUY,
          quantity: 1,
          price: 100,
          charges: [{ kind: FEE, amount: 1, category: foreignExpenseId }],
        }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(await ledgerState()).toEqual(before);
    });

    it("an Income category on a charge line is refused by the preview, by name", async () => {
      const before = await ledgerState();
      await expect(
        createThroughTool({
          action: InvestmentAction.BUY,
          quantity: 1,
          price: 100,
          charges: [{ kind: FEE, amount: 1, category: "Dividends" }],
        }),
      ).rejects.toThrow(/Dividends is not an Expense category/);
      expect(await ledgerState()).toEqual(before);
    });

    it("an Expense category as a distribution's income category is refused by the preview", async () => {
      const before = await ledgerState();
      await expect(
        createThroughTool({
          action: InvestmentAction.DIVIDEND,
          price: 10,
          incomeCategory: "Withholding tax",
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(await ledgerState()).toEqual(before);
    });

    it("an income category on a BUY is refused by the preview", async () => {
      const before = await ledgerState();
      await expect(
        createThroughTool({
          action: InvestmentAction.BUY,
          quantity: 1,
          price: 100,
          incomeCategory: "Dividends",
        }),
      ).rejects.toThrow(/take no income category/);
      expect(await ledgerState()).toEqual(before);
    });

    it("a descriptor carrying another user's category id is refused by the commit, which checks it again", async () => {
      const preview = await asUser(() =>
        service.prepareCreateInvestmentSingle(userId, {
          accountName: "Brokerage",
          action: InvestmentAction.BUY,
          date: "2026-02-15",
          securityQuery: "GEV",
          quantity: 1,
          price: 100,
          charges: [{ kind: FEE, amount: 1, category: "Brokerage fees" }],
        }),
      );
      const descriptor = builder.buildCreateInvestmentTransaction(
        userId,
        preview,
      ).descriptor as CreateInvestmentTransactionDescriptor;
      const forged = {
        ...descriptor,
        charges: [{ ...descriptor.charges![0], categoryId: foreignExpenseId }],
      };
      const before = await ledgerState();
      await expect(
        asUser(() =>
          service.create(userId, createInvestmentCommitArgs(forged)),
        ),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(await ledgerState()).toEqual(before);
    });
  });
});
