import { sharedReviewProvider } from "../../shared-expenses/__fixtures__/shared-review";
import { Test } from "@nestjs/testing";
import { ConflictException } from "@nestjs/common";
import { ToolExecutorService } from "./tool-executor.service";
import { FINANCIAL_TOOLS } from "./tool-definitions";
import { AiReviewWorkService } from "../../ai-review/ai-review-work.service";
import { EmailReceiptParserToolsService } from "../../email-receipts/parsers/email-receipt-parser-tools.service";
import { BondSeriesService } from "../../bonds/bond-series.service";
import { WarrantiesService } from "../../warranties/warranties.service";
import { HelpService } from "../../help/help.service";
import { TagsService } from "../../tags/tags.service";
import { TagToolPrepService } from "../../tags/tag-tool-prep.service";
import { TaxFormToolPrepService } from "../../tax-forms/tax-form-tool-prep.service";
import {
  BANK_ROW_DECISIONS,
  MAX_BANK_ROW_PROPOSALS,
} from "../../bank-sync/bank-row-decisions.types";
import { BankRowProposalsService } from "../../bank-sync/bank-row-proposals.service";
import { CategoryToolPrepService } from "../../categories/category-tool-prep.service";
import { CategoryTaxLineToolPrepService } from "../../tax-forms/category-tax-line-tool-prep.service";
import { ASSISTANT_CLAIM_KEY } from "../../ai-review/ai-review-work.types";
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
const ROW = "e0000000-0000-4000-8000-000000000009";

describe("ToolExecutorService bank_sync_matches", () => {
  let service: ToolExecutorService;
  let bankRows: { list: jest.Mock; propose: jest.Mock };

  beforeEach(async () => {
    bankRows = {
      list: jest.fn().mockResolvedValue({
        rows: [{ rowId: ROW }],
        totalCount: 1,
        truncated: false,
        openPreviewFor: [],
      }),
      propose: jest.fn().mockResolvedValue([{ rowId: ROW, proposed: true }]),
    };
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
      AiActionBuilderService,
    ].map((provide) => ({ provide, useValue: {} }));
    const module = await Test.createTestingModule({
      providers: [
        sharedReviewProvider(),
        ToolExecutorService,
        { provide: AiReviewWorkService, useValue: {} },
        { provide: EmailReceiptParserToolsService, useValue: {} },
        { provide: BondSeriesService, useValue: {} },
        { provide: WarrantiesService, useValue: {} },
        { provide: HelpService, useValue: {} },
        { provide: TagsService, useValue: {} },
        { provide: TagToolPrepService, useValue: {} },
        { provide: TaxFormToolPrepService, useValue: {} },
        { provide: BankRowProposalsService, useValue: bankRows },
        { provide: CategoryToolPrepService, useValue: {} },
        { provide: CategoryTaxLineToolPrepService, useValue: {} },
        ...unused,
      ],
    }).compile();
    service = module.get(ToolExecutorService);
  });

  const run = (input: Record<string, unknown>) =>
    service.execute(USER, "bank_sync_matches", input);

  it("offers the decisions the MCP tool offers, and no other", () => {
    const tool = FINANCIAL_TOOLS.find((t) => t.name === "bank_sync_matches")!;
    const proposals = (tool.inputSchema.properties as any).proposals;
    expect(proposals.items.properties.decision.enum).toEqual([
      ...BANK_ROW_DECISIONS,
    ]);
    expect(proposals.maxItems).toBe(MAX_BANK_ROW_PROPOSALS);
  });

  it("lists the waiting rows", async () => {
    const result = await run({ operation: "list" });
    expect(bankRows.list).toHaveBeenCalledWith(USER);
    expect(result.data).toMatchObject({ rows: [{ rowId: ROW }] });
    expect(result.summary).toBe(
      "Found 1 bank transaction waiting for a decision.",
    );
  });

  it("proposes as the assistant inside Monize, which has no name", async () => {
    const result = await run({
      operation: "propose",
      proposals: [{ rowId: ROW, decision: "except", reason: "<i>Twice</i>" }],
    });
    expect(bankRows.propose).toHaveBeenCalledWith(
      USER,
      { key: ASSISTANT_CLAIM_KEY, source: "monize", name: null },
      [{ rowId: ROW, decision: "except", reason: "iTwice/i" }],
    );
    expect(result.summary).toBe(
      "Stored 1 of 1 bank sync proposal for the user's review.",
    );
    expect(result.pendingAction).toBeUndefined();
  });

  it.each([
    [{ operation: "propose" }],
    [{ operation: "propose", proposals: [] }],
    [
      {
        operation: "propose",
        proposals: [{ rowId: ROW, decision: "deleteAndImport" }],
      },
    ],
  ])("refuses an invalid proposal before the service (%#)", async (input) => {
    const result = await run(input);
    expect(result.isError).toBe(true);
    expect(bankRows.propose).not.toHaveBeenCalled();
  });

  it("reports a refusal as the tool's error", async () => {
    bankRows.list.mockRejectedValue(new ConflictException("No."));
    expect((await run({ operation: "list" })).isError).toBe(true);
  });
});
