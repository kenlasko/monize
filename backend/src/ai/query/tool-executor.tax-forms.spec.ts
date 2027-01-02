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
const FORM = "f0000000-0000-4000-8000-000000000001";

/**
 * `manage_tax_forms` on the assistant: `list` reads through the prep service,
 * a write proposes signed cards built by the real builder from the prep
 * service's previews (the MCP tool's door), and nothing is written.
 */
describe("ToolExecutorService manage_tax_forms", () => {
  let service: ToolExecutorService;
  let prep: Record<string, jest.Mock>;

  beforeEach(async () => {
    prep = {
      list: jest
        .fn()
        .mockResolvedValue({ forms: [], total: 0, truncated: false }),
      prepareOne: jest.fn(),
      prepareMany: jest.fn(),
    };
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
    ].map((provide) => ({ provide, useValue: {} }));
    const module = await Test.createTestingModule({
      providers: [
        sharedReviewProvider(),
        ToolExecutorService,
        { provide: TaxFormToolPrepService, useValue: prep },
        { provide: BankRowProposalsService, useValue: {} },
        { provide: CategoryToolPrepService, useValue: {} },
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

  it("lists the forms with the search, writing nothing", async () => {
    prep.list.mockResolvedValue({
      forms: [
        {
          name: "T1",
          description: null,
          jurisdiction: null,
          categoryCount: 0,
          lines: [],
        },
      ],
      total: 1,
      truncated: false,
    });
    const result = await service.execute(USER, "manage_tax_forms", {
      operation: "list",
      search: "T1",
    });
    expect(prep.list).toHaveBeenCalledWith(USER, "T1");
    expect(result.summary).toBe('1 tax form matching "T1".');
    expect(result.pendingAction).toBeUndefined();
  });

  it("proposes one signed card for one item", async () => {
    prep.prepareOne.mockResolvedValue({
      type: "delete_tax_form",
      taxFormId: FORM,
      name: "T1",
      lineCount: 2,
      categoryCount: 3,
      retirementKindCount: 0,
    });
    const result = await service.execute(USER, "manage_tax_forms", {
      operation: "delete",
      items: [{ form: "T1" }],
    });
    expect(prep.prepareOne).toHaveBeenCalledWith(USER, "delete", {
      form: "T1",
    });
    expect(result.pendingAction?.type).toBe("delete_tax_form");
    expect(result.pendingAction?.descriptor).toMatchObject({
      taxFormId: FORM,
      expectedCategoryCount: 3,
    });
    expect(result.summary).toBe(
      'Prepared to delete the tax form "T1"; 3 categories lose it. Awaiting user confirmation.',
    );
  });

  it("names the retirement plan kinds a deletion clears, and signs their count", async () => {
    prep.prepareOne.mockResolvedValue({
      type: "delete_tax_form_line",
      taxFormId: FORM,
      formName: "T1",
      lineId: "line-1",
      name: "RRSP deduction",
      lineNumber: "20800",
      categoryCount: 1,
      retirementKindCount: 2,
    });
    const result = await service.execute(USER, "manage_tax_forms", {
      operation: "delete",
      items: [{ form: "T1", line: "20800" }],
    });
    expect(result.pendingAction?.descriptor).toMatchObject({
      expectedCategoryCount: 1,
      expectedRetirementKindCount: 2,
    });
    expect(result.pendingAction?.preview).toMatchObject({
      taxFormCategoryCount: 1,
      taxFormRetirementKindCount: 2,
    });
    expect(result.summary).toBe(
      'Prepared to delete the tax form line "RRSP deduction"; 1 category loses it and 2 retirement plan contribution kinds lose it. Awaiting user confirmation.',
    );
  });

  it("reads on its own when only the retirement plan kinds are counted", async () => {
    // A preview with no category count (absent, not zero) names the kinds
    // as the only clause, with its own separator.
    prep.prepareOne.mockResolvedValue({
      type: "delete_tax_form",
      taxFormId: FORM,
      name: "T1",
      lineCount: 0,
      retirementKindCount: 2,
    });
    const result = await service.execute(USER, "manage_tax_forms", {
      operation: "delete",
      items: [{ form: "T1" }],
    });
    expect(result.summary).toBe(
      'Prepared to delete the tax form "T1"; 2 retirement plan contribution kinds lose it. Awaiting user confirmation.',
    );
  });

  it("relays a refusal from the preview to the model", async () => {
    const { NotFoundException } = await import("@nestjs/common");
    prep.prepareOne.mockRejectedValue(
      new NotFoundException("Unknown tax form: T2."),
    );
    const result = await service.execute(USER, "manage_tax_forms", {
      operation: "update",
      items: [{ form: "T2", newName: "T3" }],
    });
    expect(result.isError).toBe(true);
    expect(result.summary).toBe("Unknown tax form: T2.");
  });

  it("refuses items mixing forms and lines before any preview", async () => {
    const result = await service.execute(USER, "manage_tax_forms", {
      operation: "delete",
      items: [{ form: "T1" }, { form: "T1", line: "10400" }],
    });
    expect(result.isError).toBe(true);
    expect(prep.prepareOne).not.toHaveBeenCalled();
    expect(prep.prepareMany).not.toHaveBeenCalled();
  });

  it("puts six or more line items on one batch card of the line operation", async () => {
    const items = Array.from({ length: 6 }, (_, i) => ({
      form: "T1",
      line: `Line ${i}`,
    }));
    prep.prepareMany.mockResolvedValue({
      okPreviews: items.map((_, i) => ({
        type: "create_tax_form_line",
        taxFormId: FORM,
        formName: "T1",
        name: `Line ${i}`,
        lineNumber: null,
      })),
      okRows: items.map((_, i) => ({
        taxFormId: FORM,
        name: `Line ${i}`,
        lineNumber: null,
      })),
      previewRows: [],
      okIndex: [0, 1, 2, 3, 4, 5],
      skipped: [],
    });
    const result = await service.execute(USER, "manage_tax_forms", {
      operation: "create",
      items,
    });
    expect(result.pendingAction?.type).toBe("batch_actions");
    expect(result.pendingAction?.descriptor).toMatchObject({
      operation: "create_tax_form_line",
    });
    expect(result.summary).toBe(
      "Prepared to create 6 tax form lines on one card. Awaiting user confirmation.",
    );
  });

  it("proposes one card per item below the batch threshold", async () => {
    prep.prepareMany.mockResolvedValue({
      okPreviews: [
        {
          type: "create_tax_form",
          name: "A",
          description: null,
          jurisdiction: null,
          lines: [],
        },
      ],
      okRows: [],
      previewRows: [],
      okIndex: [0],
      skipped: [{ index: 1, reason: "taken" }],
    });
    const result = await service.execute(USER, "manage_tax_forms", {
      operation: "create",
      items: [{ form: "A" }, { form: "B" }],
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
        { index: 0, reason: "taken" },
        { index: 1, reason: "taken" },
      ],
    });
    const result = await service.execute(USER, "manage_tax_forms", {
      operation: "create",
      items: [{ form: "A" }, { form: "B" }],
    });
    expect(result.isError).toBe(true);
    expect(result.summary).toContain(
      "None of the tax form changes could be prepared.",
    );
  });
});
