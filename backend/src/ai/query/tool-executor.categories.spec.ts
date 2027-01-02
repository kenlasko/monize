import { sharedReviewProvider } from "../../shared-expenses/__fixtures__/shared-review";
import { Test } from "@nestjs/testing";
import { ConfigService } from "@nestjs/config";
import { AiActionSigningService } from "../actions/ai-action-signing.service";
import { ToolExecutorService } from "./tool-executor.service";
import { HelpService } from "../../help/help.service";
import { TagsService } from "../../tags/tags.service";
import { TagToolPrepService } from "../../tags/tag-tool-prep.service";
import { TaxFormToolPrepService } from "../../tax-forms/tax-form-tool-prep.service";
import { BankRowProposalsService } from "../../bank-sync/bank-row-proposals.service";
import { CategoryToolPrepService } from "../../categories/category-tool-prep.service";
import { CategoryTaxLineToolPrepService } from "../../tax-forms/category-tax-line-tool-prep.service";
import { AiReviewWorkService } from "../../ai-review/ai-review-work.service";
import { EmailReceiptParserToolsService } from "../../email-receipts/parsers/email-receipt-parser-tools.service";
import { BondSeriesService } from "../../bonds/bond-series.service";
import { WarrantiesService } from "../../warranties/warranties.service";
import { AiActionBuilderService } from "../actions/ai-action-builder.service";
import { AccountsService } from "../../accounts/accounts.service";
import { CategoriesService } from "../../categories/categories.service";
import { TransactionAnalyticsService } from "../../transactions/transaction-analytics.service";
import { DataSource } from "typeorm";
import { NetWorthService } from "../../net-worth/net-worth.service";
import { BudgetReportsService } from "../../budgets/budget-reports.service";
import { PortfolioService } from "../../securities/portfolio.service";
import { SecuritiesService } from "../../securities/securities.service";
import { SecurityToolPrepService } from "../../securities/security-tool-prep.service";
import { InvestmentTransactionsService } from "../../securities/investment-transactions.service";
import { ScheduledTransactionsService } from "../../scheduled-transactions/scheduled-transactions.service";
import { TransactionsService } from "../../transactions/transactions.service";
import { PayeesService } from "../../payees/payees.service";
import { PayeeToolPrepService } from "../../payees/payee-tool-prep.service";
import { TransactionToolPrepService } from "../../transactions/transaction-tool-prep.service";
import { BuiltInReportsService } from "../../built-in-reports/built-in-reports.service";
import { AttachmentToolPrepService } from "../../attachments/attachment-tool-prep.service";
import { RelayAttachmentStore } from "../relay/relay-attachment.store";
import { ExchangeRateService } from "../../currencies/exchange-rate.service";
import { TransactionRuleToolPrepService } from "../../transaction-rules/rule-tool-prep.service";

const USER = "user-1";
const CAT = "c0000000-0000-4000-8000-000000000001";

/**
 * `manage_categories` on the assistant: a write proposes signed cards built
 * by the real builder from the prep service's previews (the MCP tool's door),
 * and nothing is written.
 */
describe("ToolExecutorService manage_categories", () => {
  let service: ToolExecutorService;
  let prep: Record<string, jest.Mock>;

  beforeEach(async () => {
    prep = { prepareOne: jest.fn(), prepareMany: jest.fn() };
    const signing = new AiActionSigningService({
      get: jest
        .fn()
        .mockReturnValue("test-secret-key-at-least-32-chars-long!!"),
    } as unknown as ConfigService);
    const unused = [
      AccountsService,
      CategoriesService,
      TransactionAnalyticsService,
      NetWorthService,
      DataSource,
      BudgetReportsService,
      PortfolioService,
      SecuritiesService,
      SecurityToolPrepService,
      InvestmentTransactionsService,
      ScheduledTransactionsService,
      TransactionsService,
      PayeesService,
      PayeeToolPrepService,
      TransactionToolPrepService,
      BuiltInReportsService,
      AttachmentToolPrepService,
      RelayAttachmentStore,
      ExchangeRateService,
      TransactionRuleToolPrepService,
      AiReviewWorkService,
      EmailReceiptParserToolsService,
      BondSeriesService,
      WarrantiesService,
      TagsService,
      TagToolPrepService,
      HelpService,
      TaxFormToolPrepService,
    ].map((provide) => ({ provide, useValue: {} }));
    const module = await Test.createTestingModule({
      providers: [
        sharedReviewProvider(),
        ToolExecutorService,
        { provide: BankRowProposalsService, useValue: {} },
        { provide: CategoryToolPrepService, useValue: prep },
        { provide: CategoryTaxLineToolPrepService, useValue: {} },
        {
          provide: AiActionBuilderService,
          useValue: new AiActionBuilderService(signing),
        },
        ...unused,
      ],
    }).compile();
    service = module.get(ToolExecutorService);
  });

  it("proposes one signed card for one item", async () => {
    prep.prepareOne.mockResolvedValue({
      type: "delete_category",
      categoryId: CAT,
      name: "Medical",
      usageCount: 3,
      reassignTo: "uncategorized",
      reassignToName: null,
    });
    const result = await service.execute(USER, "manage_categories", {
      operation: "delete",
      items: [{ category: "Medical", reassignTo: "Uncategorized" }],
    });
    expect(prep.prepareOne).toHaveBeenCalledWith(USER, "delete", {
      category: "Medical",
      reassignTo: "Uncategorized",
    });
    expect(result.pendingAction?.type).toBe("delete_category");
    expect(result.pendingAction?.descriptor).toMatchObject({
      categoryId: CAT,
      reassignTo: "uncategorized",
    });
    expect(result.summary).toBe(
      'Prepared to delete the category "Medical"; 3 record(s) move to Uncategorized. Awaiting user confirmation.',
    );
  });

  it("names a rename in the summary", async () => {
    prep.prepareOne.mockResolvedValue({
      type: "update_category",
      categoryId: CAT,
      currentName: "Bills: Phone",
      currentParentName: "Bills",
      currentType: "expense",
      name: "Cell Phone",
    });
    const result = await service.execute(USER, "manage_categories", {
      operation: "update",
      items: [{ category: "Bills: Phone", newName: "Cell Phone" }],
    });
    expect(result.summary).toBe(
      'Prepared to edit the category "Bills: Phone" (renaming it to "Cell Phone"). Awaiting user confirmation.',
    );
  });

  it("relays a refusal from the preview to the model", async () => {
    const { NotFoundException } = await import("@nestjs/common");
    prep.prepareOne.mockRejectedValue(
      new NotFoundException('You have no category named "Nope".'),
    );
    const result = await service.execute(USER, "manage_categories", {
      operation: "update",
      items: [{ category: "Nope", color: "#000000" }],
    });
    expect(result.isError).toBe(true);
    expect(result.summary).toBe('You have no category named "Nope".');
  });

  it("refuses a field the operation does not take before any preview", async () => {
    const result = await service.execute(USER, "manage_categories", {
      operation: "delete",
      items: [{ category: "Medical", color: "#000000" }],
    });
    expect(result.isError).toBe(true);
    expect(prep.prepareOne).not.toHaveBeenCalled();
  });

  it("refuses an update with no change before any preview", async () => {
    const result = await service.execute(USER, "manage_categories", {
      operation: "update",
      items: [{ category: "Medical" }],
    });
    expect(result.isError).toBe(true);
    expect(prep.prepareOne).not.toHaveBeenCalled();
  });

  it("puts six or more items on one batch card", async () => {
    const items = Array.from({ length: 6 }, (_, i) => ({
      category: `C${i}`,
    }));
    prep.prepareMany.mockResolvedValue({
      okPreviews: items.map(() => ({
        type: "delete_category",
        categoryId: CAT,
        name: "C",
        usageCount: 0,
      })),
      okRows: items.map(() => ({ categoryId: CAT })),
      previewRows: [],
      okIndex: [0, 1, 2, 3, 4, 5],
      skipped: [],
    });
    const result = await service.execute(USER, "manage_categories", {
      operation: "delete",
      items,
    });
    expect(result.pendingAction?.type).toBe("batch_actions");
    expect(result.pendingAction?.descriptor).toMatchObject({
      operation: "delete_category",
    });
    expect(result.summary).toBe(
      "Prepared to delete 6 categories on one card. Awaiting user confirmation.",
    );
  });

  it("proposes one card per item below the batch threshold, noting skips", async () => {
    prep.prepareMany.mockResolvedValue({
      okPreviews: [
        {
          type: "delete_category",
          categoryId: CAT,
          name: "A",
          usageCount: 0,
        },
      ],
      okRows: [{ categoryId: CAT }],
      previewRows: [],
      okIndex: [0],
      skipped: [{ index: 1, reason: "unknown" }],
    });
    const result = await service.execute(USER, "manage_categories", {
      operation: "delete",
      items: [{ category: "A" }, { category: "B" }],
    });
    expect(result.pendingActions).toHaveLength(1);
    expect(result.summary).toContain("(1 skipped)");
  });

  it("says when no item could be prepared", async () => {
    prep.prepareMany.mockResolvedValue({
      okPreviews: [],
      okRows: [],
      previewRows: [],
      okIndex: [],
      skipped: [
        { index: 0, reason: "unknown" },
        { index: 1, reason: "unknown" },
      ],
    });
    const result = await service.execute(USER, "manage_categories", {
      operation: "delete",
      items: [{ category: "A" }, { category: "B" }],
    });
    expect(result.isError).toBe(true);
    expect(result.summary).toContain(
      "None of the category changes could be prepared.",
    );
  });
});
