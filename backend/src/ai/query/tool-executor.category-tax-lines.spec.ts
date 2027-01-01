import { sharedReviewProvider } from "../../shared-expenses/__fixtures__/shared-review";
import { Test } from "@nestjs/testing";
import { ConfigService } from "@nestjs/config";
import { AiActionSigningService } from "../actions/ai-action-signing.service";
import { ToolExecutorService } from "./tool-executor.service";
import { HelpService } from "../../help/help.service";
import { TagsService } from "../../tags/tags.service";
import { TagToolPrepService } from "../../tags/tag-tool-prep.service";
import { TaxFormToolPrepService } from "../../tax-forms/tax-form-tool-prep.service";
import { CategoryTaxLineToolPrepService } from "../../tax-forms/category-tax-line-tool-prep.service";
import { BankRowProposalsService } from "../../bank-sync/bank-row-proposals.service";
import { CategoryToolPrepService } from "../../categories/category-tool-prep.service";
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
const CATEGORY = "c0000000-0000-4000-8000-000000000001";

/**
 * `manage_category_tax_lines` on the assistant (issue #3021): `list` reads
 * through the prep service, a write proposes one signed card built by the
 * real builder from the prep service's preview (the MCP tool's door), and
 * nothing is written.
 */
describe("ToolExecutorService manage_category_tax_lines", () => {
  let service: ToolExecutorService;
  let prep: Record<string, jest.Mock>;

  beforeEach(async () => {
    prep = {
      list: jest.fn().mockResolvedValue({
        category: "Health: Dental",
        taxInclude: false,
        treatment: "CREDIT",
        lines: [
          { form: "T1 General", line: null, copy: null, requiredTags: [] },
        ],
      }),
      prepare: jest.fn(),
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
        { provide: TaxFormToolPrepService, useValue: {} },
        { provide: CategoryTaxLineToolPrepService, useValue: prep },
        { provide: BankRowProposalsService, useValue: {} },
        { provide: CategoryToolPrepService, useValue: {} },
        {
          provide: AiActionBuilderService,
          useValue: new AiActionBuilderService(signing),
        },
        ...unused,
      ],
    }).compile();
    service = module.get(ToolExecutorService);
  });

  it("lists a category's lines, writing nothing", async () => {
    const result = await service.execute(USER, "manage_category_tax_lines", {
      operation: "list",
      category: "Health: Dental",
    });
    expect(prep.list).toHaveBeenCalledWith(USER, "Health: Dental");
    expect(result.summary).toBe(
      "Health: Dental is on 1 tax form line (Include on Tax Reports is off).",
    );
    expect(result.pendingAction).toBeUndefined();
  });

  it("proposes one signed card naming the line and its tags", async () => {
    prep.prepare.mockResolvedValue({
      categoryId: CATEGORY,
      categoryName: "Health: Dental",
      op: "add",
      expectedTaxLines: [],
      taxLines: [
        {
          taxFormId: "f1",
          taxFormLineId: null,
          taxFormCopy: null,
          requiredTagIds: ["t1"],
        },
      ],
      display: {
        taxFormName: "T1 General",
        taxLineLabel: "33099 Medical expenses",
        taxFormCopy: null,
        requiredTagNames: ["Family", "Kids"],
      },
    });
    const result = await service.execute(USER, "manage_category_tax_lines", {
      operation: "add",
      category: "Health: Dental",
      form: "T1 General",
      line: "33099",
      requiredTags: ["Family", "Kids"],
    });
    expect(prep.prepare).toHaveBeenCalledWith(
      USER,
      "add",
      expect.objectContaining({ form: "T1 General", line: "33099" }),
    );
    expect(result.pendingAction?.type).toBe("update_category_tax_lines");
    expect(result.pendingAction?.descriptor).toMatchObject({
      categoryId: CATEGORY,
      expectedTaxLines: [],
    });
    expect(result.summary).toBe(
      "Prepared to add Health: Dental on T1 General 33099 Medical expenses, counted only for transactions tagged Family or Kids. Awaiting user confirmation.",
    );
  });

  it("refuses a write the shared schema refuses, before preparing it", async () => {
    const result = await service.execute(USER, "manage_category_tax_lines", {
      operation: "remove",
      category: "Health: Dental",
    });
    expect(prep.prepare).not.toHaveBeenCalled();
    expect(result.pendingAction).toBeUndefined();
  });
});
