import { Injectable } from "@nestjs/common";
import {
  CreateTagPreview,
  DeleteTagPreview,
  UpdateTagPreview,
  tagPreviewRow,
} from "../../tags/tag-tool-prep.service";
import {
  splitTagChangeDisplayFields,
  splitTagChangeWriteFields,
  tagChangeDisplayFields,
  tagChangeWriteFields,
} from "../../tags/tag-change.util";
import {
  TaxFormPreview,
  taxFormCommitRow,
  taxFormPreviewRow,
} from "../../tax-forms/tax-form-tool.types";
import type { BankRowCard } from "../../bank-sync/bank-row-decisions.types";
import type { CategoryTaxLinesPreview } from "../../tax-forms/category-tax-line-tool-prep.service";
import {
  CategoryPreview,
  categoryCommitRow,
  categoryPreviewRow,
} from "../../categories/category-tool.types";
import { randomUUID } from "crypto";
import {
  foreignEntryDisplayFields,
  foreignEntryWriteFields,
} from "../../transactions/foreign-entry-preview";
import {
  AiActionSigningService,
  AI_ACTION_TTL_MS,
} from "./ai-action-signing.service";
import {
  AiActionPreviewRow,
  BatchActionRow,
  BatchActionsDescriptor,
  BatchUpdateInvestmentTransactionRow,
  BatchDeleteInvestmentTransactionRow,
  CategorizeTransactionDescriptor,
  CreateInvestmentTransactionDescriptor,
  CreateInvestmentTransactionsDescriptor,
  CreatePayeeDescriptor,
  UpdatePayeeDescriptor,
  DeletePayeeDescriptor,
  MergePayeeDescriptor,
  PayeeAliasEditFields,
  PayeeEditPreviewFields,
  CreateTagDescriptor,
  UpdateTagDescriptor,
  UpdateCategoryTaxLinesDescriptor,
  DecideBankRowDescriptor,
  DeleteTagDescriptor,
  TaxFormDescriptor,
  CategoryDescriptor,
  CreateSecurityDescriptor,
  UpdateSecurityDescriptor,
  DeleteSecurityDescriptor,
  CreateTransactionDescriptor,
  CreateTransactionsDescriptor,
  CreateTransferDescriptor,
  UpdateTransactionDescriptor,
  UpdateTransferDescriptor,
  DeleteTransactionDescriptor,
  DeleteCashLegSplitsDescriptor,
  UpdateInvestmentTransactionDescriptor,
  DeleteInvestmentTransactionDescriptor,
  PendingAiAction,
  ResolvedSplitLine,
  toSplitRowDescriptor,
  toSplitPreview,
  AiActionAttachmentPreview,
  AiActionEnvelope,
  AiActionRuleState,
  CreateTransactionRuleDescriptor,
  DeleteTransactionRuleDescriptor,
  RuleDefinitionDescriptor,
  RunTransactionRuleDescriptor,
  UpdateTransactionRuleDescriptor,
  AttachmentRefDescriptor,
} from "./ai-action.types";
import type {
  CreateRulePreview,
  DeleteRulePreview,
  RunRulePreview,
  UpdateRulePreview,
} from "../../transaction-rules/rule-tool-prep.service";
import {
  CategorizeTransactionPreview,
  CreateTransactionPreview,
  UpdateTransactionPreview,
  DeleteTransactionPreview,
  UnsplitCashLegPreview,
} from "../../transactions/transactions.service";
import {
  CreateTransferPreview,
  UpdateTransferPreview,
} from "../../transactions/transaction-transfer.service";
import {
  CreatePayeePreview,
  UpdatePayeePreview,
  DeletePayeePreview,
  MergePayeePreview,
} from "../../payees/payees.service";
import {
  CreateInvestmentTransactionPreview,
  UpdateInvestmentTransactionPreview,
  DeleteInvestmentTransactionPreview,
} from "../../securities/investment-transactions.service";
import {
  investmentChargePreviewFields,
  investmentChargeWriteFields,
} from "../../securities/investment-tool-charges";
import {
  basisAdjustmentPreviewFields,
  basisAdjustmentWriteFields,
} from "../../securities/basis-adjustment-write";
import {
  CreateSecurityPreview,
  UpdateSecurityPreview,
  DeleteSecurityPreview,
} from "../../securities/securities.service";

/** The rule a descriptor carries: a copy, so a later edit of the preview cannot reach a signed value. */
function toRuleDescriptor(rule: AiActionRuleState): RuleDefinitionDescriptor {
  return {
    name: rule.name,
    enabled: rule.enabled,
    triggers: [...rule.triggers],
    condition: rule.condition,
    actions: [...rule.actions],
    stopProcessing: rule.stopProcessing,
    activeFrom: rule.activeFrom,
    activeTo: rule.activeTo,
  };
}

/** Map an attachment ref to its display-only confirmation-card shape. */
function toAttachmentPreview(
  ref: AttachmentRefDescriptor,
): AiActionAttachmentPreview {
  return {
    filename: ref.filename,
    contentType: ref.contentType,
    byteSize: ref.byteSize,
  };
}

/**
 * Map a resolved cash-transaction preview to the display row shown on the bulk
 * confirmation card. Shared by the AI Assistant tool executor and the MCP bulk
 * tool so the two surfaces present identical rows.
 */
export function transactionPreviewRow(
  preview: CreateTransactionPreview,
): AiActionPreviewRow {
  return {
    status: "ok",
    accountName: preview.accountName,
    amount: preview.amount,
    currencyCode: preview.currencyCode,
    transactionDate: preview.transactionDate,
    payeeName: preview.payeeName,
    payeeWillBeCreated: preview.payeeWillBeCreated,
    categoryName: preview.categoryName,
    description: preview.description,
    ...foreignEntryDisplayFields(preview),
    ...(preview.ruleEffects ? { ruleEffects: preview.ruleEffects } : {}),
  };
}

/** Map a resolved payee create/edit preview to a bulk-card display row. */
export function payeePreviewRow(
  preview: CreatePayeePreview | UpdatePayeePreview,
): AiActionPreviewRow {
  return {
    status: "ok",
    name: preview.name,
    categoryName: preview.defaultCategoryName,
    website: preview.website,
    address: preview.address,
    email: preview.email,
    phone: preview.phone,
    ...("payeeId" in preview ? payeeEditDisplayFields(preview) : {}),
  };
}

/**
 * The alias edit and backfill of a payee edit, as the card shows them: each
 * present only when the edit makes it, so a card never implies a change the
 * commit does not make.
 */
export function payeeEditDisplayFields(
  preview: UpdatePayeePreview,
): PayeeEditPreviewFields {
  return {
    ...(preview.addAliases?.length ? { addAliases: preview.addAliases } : {}),
    ...(preview.removeAliases?.length
      ? { removeAliases: preview.removeAliases.map((a) => a.alias) }
      : {}),
    ...(preview.applyCategoryToTransactions
      ? { transactionsToCategorize: preview.transactionsToCategorize ?? 0 }
      : {}),
  };
}

/**
 * The descriptor half of a payee edit's alias changes and backfill: the texts
 * to add, the alias ids to remove and the backfill mode, each only when set.
 */
export function payeeEditDescriptorFields(
  preview: UpdatePayeePreview,
): PayeeAliasEditFields {
  return {
    ...(preview.addAliases?.length ? { addAliases: preview.addAliases } : {}),
    ...(preview.removeAliases?.length
      ? { removeAliasIds: preview.removeAliases.map((a) => a.id) }
      : {}),
    ...(preview.applyCategoryToTransactions
      ? { applyCategoryToTransactions: preview.applyCategoryToTransactions }
      : {}),
  };
}

/** What a payee merge card shows: the source is `name`, the rest its effect. */
export function mergePayeeDisplayFields(
  preview: MergePayeePreview,
): PayeeEditPreviewFields & { name: string } {
  return {
    name: preview.sourceName,
    mergeTargetName: preview.targetName,
    mergeAddsAlias: preview.aliasWillBeAdded,
    mergeTransactionCount: preview.transactionCount,
    mergeScheduledCount: preview.scheduledCount,
    mergeRuleCount: preview.ruleCount,
    mergeReportCount: preview.reportCount,
  };
}

/** Map a resolved payee merge preview to a bulk-card display row. */
export function mergePayeePreviewRow(
  preview: MergePayeePreview,
): AiActionPreviewRow {
  return { status: "ok", ...mergePayeeDisplayFields(preview) };
}

/** Map a resolved security create/edit preview to a bulk-card display row. */
export function securityPreviewRow(
  preview: CreateSecurityPreview | UpdateSecurityPreview,
): AiActionPreviewRow {
  return {
    status: "ok",
    symbol: preview.symbol,
    securityName: preview.name,
    securityCurrency: preview.currencyCode,
    ...("isActive" in preview && preview.isActive !== undefined
      ? { isActive: preview.isActive }
      : {}),
    ...("deletesTermDeposit" in preview && preview.deletesTermDeposit
      ? { deletesTermDeposit: true as const }
      : {}),
  };
}

/** Map a resolved investment-transaction preview to a bulk-card display row. */
export function investmentPreviewRow(
  preview: CreateInvestmentTransactionPreview,
): AiActionPreviewRow {
  return {
    status: "ok",
    accountName: preview.accountName,
    investmentAction: preview.action,
    transactionDate: preview.transactionDate,
    symbol: preview.symbol,
    securityName: preview.securityName,
    securityCurrency: preview.securityCurrency,
    quantity: preview.quantity,
    price: preview.price,
    commission: preview.commission,
    totalAmount: preview.totalAmount,
    cashAccountName: preview.cashAccountName,
    cashCurrency: preview.cashCurrency,
    cashAmount: preview.cashAmount,
    description: preview.description,
    accruedInterest: preview.accruedInterest,
    bondSeriesCode: preview.bondSeriesCode,
    bondRedemptionSplit: preview.redemptionSplit,
    ...basisAdjustmentPreviewFields(preview),
    ...investmentChargePreviewFields(preview),
  };
}

/**
 * Map a resolved transfer preview to a bulk-card display row. The "from" leg
 * reuses accountName/amount/currencyCode; the destination leg is carried in the
 * transfer-specific fields. Shared by both tool surfaces.
 */
export function transferPreviewRow(
  preview: CreateTransferPreview | UpdateTransferPreview,
): AiActionPreviewRow {
  return {
    status: "ok",
    accountName: preview.fromAccountName,
    fromAccountName: preview.fromAccountName,
    amount: preview.amount,
    currencyCode: preview.fromCurrencyCode,
    toAccountName: preview.toAccountName,
    toAmount: preview.toAmount,
    toCurrencyCode: preview.toCurrencyCode,
    transactionDate: preview.transactionDate,
    description: preview.description,
    payeeName: preview.payeeName,
    payeeWillBeCreated: preview.payeeWillBeCreated,
    categoryName: preview.categoryName,
    ...("ruleEffects" in preview && preview.ruleEffects
      ? { ruleEffects: preview.ruleEffects }
      : {}),
  };
}

/**
 * Builds the signed `PendingAiAction` envelopes for human-in-the-loop write
 * actions from an already-resolved preview.
 *
 * Both surfaces that propose writes share this single source of truth: the AI
 * Assistant tool executor (`ToolExecutorService`) and the MCP write tools
 * (which, when serving a relayed browser prompt, emit the same card to the web
 * chat). Keeping the descriptor/signature/preview construction here guarantees
 * the two surfaces produce byte-identical actions that the confirm endpoint
 * (`/ai/actions/confirm`) can verify and commit the same way.
 */
@Injectable()
export class AiActionBuilderService {
  constructor(private readonly signingService: AiActionSigningService) {}

  /**
   * The per-build half of a descriptor. Typed as `AiActionEnvelope` so a new
   * field minted here must be added to `AI_ACTION_ENVELOPE_FIELDS`, which is
   * what the MCP confirmation fingerprint leaves out (see that constant).
   */
  private newEnvelope(): AiActionEnvelope {
    return {
      actionId: randomUUID(),
      expiresAt: Date.now() + AI_ACTION_TTL_MS,
    };
  }

  buildCreateTransaction(
    userId: string,
    preview: CreateTransactionPreview,
    splits?: ResolvedSplitLine[],
    attachments?: AttachmentRefDescriptor[],
  ): PendingAiAction {
    const { actionId, expiresAt } = this.newEnvelope();
    const descriptor: CreateTransactionDescriptor = {
      type: "create_transaction",
      userId,
      actionId,
      expiresAt,
      accountId: preview.accountId,
      amount: preview.amount,
      transactionDate: preview.transactionDate,
      payeeId: preview.payeeId,
      payeeName: preview.payeeName,
      createPayee: preview.payeeWillBeCreated,
      // A split transaction has no single category; categories live in `splits`.
      categoryId: splits ? null : preview.categoryId,
      description: preview.description,
      currencyCode: preview.currencyCode,
      ...foreignEntryWriteFields(preview),
      ...(splits ? { splits: splits.map(toSplitRowDescriptor) } : {}),
      ...(attachments?.length ? { attachments } : {}),
    };
    return {
      actionId,
      type: "create_transaction",
      expiresAt,
      descriptor,
      signature: this.signingService.sign(descriptor),
      preview: {
        accountName: preview.accountName,
        amount: preview.amount,
        currencyCode: preview.currencyCode,
        transactionDate: preview.transactionDate,
        payeeName: preview.payeeName,
        payeeWillBeCreated: preview.payeeWillBeCreated,
        categoryName: preview.categoryName,
        description: preview.description,
        ...foreignEntryDisplayFields(preview),
        ...(preview.ruleEffects ? { ruleEffects: preview.ruleEffects } : {}),
        ...(splits ? { splits: splits.map(toSplitPreview) } : {}),
        ...(attachments?.length
          ? { attachments: attachments.map(toAttachmentPreview) }
          : {}),
      },
    };
  }

  buildCategorizeTransaction(
    userId: string,
    preview: CategorizeTransactionPreview,
  ): PendingAiAction {
    const { actionId, expiresAt } = this.newEnvelope();
    const descriptor: CategorizeTransactionDescriptor = {
      type: "categorize_transaction",
      userId,
      actionId,
      expiresAt,
      transactionId: preview.transactionId,
      categoryId: preview.categoryId,
    };
    return {
      actionId,
      type: "categorize_transaction",
      expiresAt,
      descriptor,
      signature: this.signingService.sign(descriptor),
      preview: {
        payeeName: preview.payeeName,
        amount: preview.amount,
        transactionDate: preview.transactionDate,
        // AiActionPreview.accountName is non-nullable display text; a
        // transaction without a resolvable account name omits it.
        accountName: preview.accountName ?? undefined,
        currentCategoryName: preview.currentCategoryName,
        newCategoryName: preview.newCategoryName,
      },
    };
  }

  buildCreatePayee(
    userId: string,
    preview: CreatePayeePreview,
  ): PendingAiAction {
    const { actionId, expiresAt } = this.newEnvelope();
    const descriptor: CreatePayeeDescriptor = {
      type: "create_payee",
      userId,
      actionId,
      expiresAt,
      name: preview.name,
      defaultCategoryId: preview.defaultCategoryId,
      website: preview.website,
      address: preview.address,
      email: preview.email,
      phone: preview.phone,
      ...(preview.contactLookup
        ? {
            contactLookup: {
              source: preview.contactLookup.source,
              attemptedAt: preview.contactLookup.attemptedAt.toISOString(),
            },
          }
        : {}),
    };
    return {
      actionId,
      type: "create_payee",
      expiresAt,
      descriptor,
      signature: this.signingService.sign(descriptor),
      preview: {
        name: preview.name,
        categoryName: preview.defaultCategoryName,
        website: preview.website,
        address: preview.address,
        email: preview.email,
        ...(preview.contactLookup?.source
          ? { contactLookupSource: preview.contactLookup.source }
          : {}),
        phone: preview.phone,
      },
    };
  }

  buildUpdatePayee(
    userId: string,
    preview: UpdatePayeePreview,
  ): PendingAiAction {
    const { actionId, expiresAt } = this.newEnvelope();
    const descriptor: UpdatePayeeDescriptor = {
      type: "update_payee",
      userId,
      actionId,
      expiresAt,
      payeeId: preview.payeeId,
      name: preview.name,
      defaultCategoryId: preview.defaultCategoryId,
      website: preview.website,
      address: preview.address,
      email: preview.email,
      phone: preview.phone,
      ...payeeEditDescriptorFields(preview),
    };
    return {
      actionId,
      type: "update_payee",
      expiresAt,
      descriptor,
      signature: this.signingService.sign(descriptor),
      preview: {
        name: preview.name,
        categoryName: preview.defaultCategoryName,
        website: preview.website,
        address: preview.address,
        email: preview.email,
        phone: preview.phone,
        ...payeeEditDisplayFields(preview),
      },
    };
  }

  buildMergePayee(userId: string, preview: MergePayeePreview): PendingAiAction {
    const { actionId, expiresAt } = this.newEnvelope();
    const descriptor: MergePayeeDescriptor = {
      type: "merge_payee",
      userId,
      actionId,
      expiresAt,
      sourcePayeeId: preview.sourcePayeeId,
      targetPayeeId: preview.targetPayeeId,
      addAsAlias: preview.addAsAlias,
    };
    return {
      actionId,
      type: "merge_payee",
      expiresAt,
      descriptor,
      signature: this.signingService.sign(descriptor),
      preview: mergePayeeDisplayFields(preview),
    };
  }

  buildDeletePayee(
    userId: string,
    preview: DeletePayeePreview,
  ): PendingAiAction {
    const { actionId, expiresAt } = this.newEnvelope();
    const descriptor: DeletePayeeDescriptor = {
      type: "delete_payee",
      userId,
      actionId,
      expiresAt,
      payeeId: preview.payeeId,
    };
    return {
      actionId,
      type: "delete_payee",
      expiresAt,
      descriptor,
      signature: this.signingService.sign(descriptor),
      preview: {
        name: preview.name,
      },
    };
  }

  /**
   * One tag card (create_tag / update_tag / delete_tag). The descriptor carries
   * exactly what the write sets -- an edit only the fields it changes -- and the
   * card shows the same through `tagPreviewRow`.
   */
  buildTagAction(
    userId: string,
    preview: CreateTagPreview | UpdateTagPreview | DeleteTagPreview,
  ): PendingAiAction {
    const { actionId, expiresAt } = this.newEnvelope();
    const envelope = { userId, actionId, expiresAt };
    const descriptor:
      CreateTagDescriptor | UpdateTagDescriptor | DeleteTagDescriptor =
      "carriedCount" in preview
        ? { ...envelope, type: "delete_tag", tagId: preview.tagId }
        : "tagId" in preview
          ? {
              ...envelope,
              type: "update_tag",
              tagId: preview.tagId,
              ...(preview.name !== undefined ? { name: preview.name } : {}),
              ...(preview.color !== undefined ? { color: preview.color } : {}),
              ...(preview.icon !== undefined ? { icon: preview.icon } : {}),
            }
          : {
              ...envelope,
              type: "create_tag",
              name: preview.name,
              color: preview.color,
              icon: preview.icon,
            };
    const { status: _status, ...display } = tagPreviewRow(preview);
    return {
      actionId,
      type: descriptor.type,
      expiresAt,
      descriptor,
      signature: this.signingService.sign(descriptor),
      preview: display,
    };
  }

  /**
   * One tax form or line card (`manage_tax_forms`). The descriptor is the
   * preview's commit row (`taxFormCommitRow`, which a batch row is too) and
   * the card shows the same preview through `taxFormPreviewRow`.
   */
  buildTaxFormAction(userId: string, preview: TaxFormPreview): PendingAiAction {
    const { actionId, expiresAt } = this.newEnvelope();
    const descriptor = {
      ...taxFormCommitRow(preview),
      type: preview.type,
      userId,
      actionId,
      expiresAt,
    } as TaxFormDescriptor;
    const { status: _status, ...display } = taxFormPreviewRow(preview);
    return {
      actionId,
      type: descriptor.type,
      expiresAt,
      descriptor,
      signature: this.signingService.sign(descriptor),
      preview: display,
    };
  }

  /**
   * One category card (`manage_categories`). The descriptor is the preview's
   * commit row (`categoryCommitRow`, which a batch row is too) and the card
   * shows the same preview through `categoryPreviewRow`.
   */
  buildCategoryAction(
    userId: string,
    preview: CategoryPreview,
  ): PendingAiAction {
    const { actionId, expiresAt } = this.newEnvelope();
    const descriptor = {
      ...categoryCommitRow(preview),
      type: preview.type,
      userId,
      actionId,
      expiresAt,
    } as CategoryDescriptor;
    const { status: _status, ...display } = categoryPreviewRow(preview);
    return {
      actionId,
      type: descriptor.type,
      expiresAt,
      descriptor,
      signature: this.signingService.sign(descriptor),
      preview: display,
    };
  }

  /**
   * One `manage_category_tax_lines` card (issue #3021): the descriptor signs
   * the category's lines as read and as the card leaves them; the preview
   * names the link it changes.
   */
  buildCategoryTaxLinesAction(
    userId: string,
    preview: CategoryTaxLinesPreview,
  ): PendingAiAction {
    const { actionId, expiresAt } = this.newEnvelope();
    const descriptor: UpdateCategoryTaxLinesDescriptor = {
      type: "update_category_tax_lines",
      userId,
      actionId,
      expiresAt,
      categoryId: preview.categoryId,
      expectedTaxLines: preview.expectedTaxLines,
      taxLines: preview.taxLines,
    };
    return {
      actionId,
      type: descriptor.type,
      expiresAt,
      descriptor,
      signature: this.signingService.sign(descriptor),
      preview: {
        name: preview.categoryName,
        categoryTaxLineOp: preview.op,
        ...preview.display,
      },
    };
  }

  /** The card of an assistant's proposal about a waiting bank row. */
  buildDecideBankRow(
    userId: string,
    input: Pick<
      DecideBankRowDescriptor,
      | "aiReviewRequestId"
      | "waitingRowId"
      | "transactionId"
      | "decision"
      | "expected"
    > & { accountName: string; card: BankRowCard },
  ): PendingAiAction {
    const { actionId, expiresAt } = this.newEnvelope();
    const descriptor: DecideBankRowDescriptor = {
      type: "decide_bank_row",
      userId,
      actionId,
      expiresAt,
      aiReviewRequestId: input.aiReviewRequestId,
      waitingRowId: input.waitingRowId,
      transactionId: input.transactionId,
      decision: input.decision,
      expected: input.expected,
    };
    return {
      actionId,
      type: descriptor.type,
      expiresAt,
      descriptor,
      signature: this.signingService.sign(descriptor),
      preview: { accountName: input.accountName, bankRow: input.card },
    };
  }

  buildCreateSecurity(
    userId: string,
    preview: CreateSecurityPreview,
  ): PendingAiAction {
    const { actionId, expiresAt } = this.newEnvelope();
    const descriptor: CreateSecurityDescriptor = {
      type: "create_security",
      userId,
      actionId,
      expiresAt,
      symbol: preview.symbol,
      name: preview.name,
      securityType: preview.securityType,
      exchange: preview.exchange,
      currencyCode: preview.currencyCode,
      isFavourite: preview.isFavourite,
      quoteProvider: preview.quoteProvider,
      msnInstrumentId: preview.msnInstrumentId,
      ...(preview.isin ? { isin: preview.isin } : {}),
      ...(preview.optionTerms ? { optionTerms: preview.optionTerms } : {}),
    };
    return {
      actionId,
      type: "create_security",
      expiresAt,
      descriptor,
      signature: this.signingService.sign(descriptor),
      preview: {
        symbol: preview.symbol,
        securityName: preview.name,
        securityType: preview.securityType,
        exchange: preview.exchange,
        securityCurrency: preview.currencyCode,
        isFavourite: preview.isFavourite,
      },
    };
  }

  buildUpdateSecurity(
    userId: string,
    preview: UpdateSecurityPreview,
  ): PendingAiAction {
    const { actionId, expiresAt } = this.newEnvelope();
    const descriptor: UpdateSecurityDescriptor = {
      type: "update_security",
      userId,
      actionId,
      expiresAt,
      securityId: preview.securityId,
      securityType: preview.securityType,
      exchange: preview.exchange,
      currencyCode: preview.currencyCode,
      isFavourite: preview.isFavourite,
      ...(preview.isActive !== undefined ? { isActive: preview.isActive } : {}),
      countryWeightings: preview.countryWeightings,
      assetWeightings: preview.assetWeightings,
      ...(preview.optionTerms ? { optionTerms: preview.optionTerms } : {}),
    };
    return {
      actionId,
      type: "update_security",
      expiresAt,
      descriptor,
      signature: this.signingService.sign(descriptor),
      preview: {
        symbol: preview.symbol,
        securityName: preview.name,
        securityType: preview.securityType,
        exchange: preview.exchange,
        securityCurrency: preview.currencyCode,
        isFavourite: preview.isFavourite,
        ...(preview.isActive !== undefined
          ? { isActive: preview.isActive }
          : {}),
        ...(preview.deletesTermDeposit
          ? { deletesTermDeposit: true as const }
          : {}),
      },
    };
  }

  buildDeleteSecurity(
    userId: string,
    preview: DeleteSecurityPreview,
  ): PendingAiAction {
    const { actionId, expiresAt } = this.newEnvelope();
    const descriptor: DeleteSecurityDescriptor = {
      type: "delete_security",
      userId,
      actionId,
      expiresAt,
      securityId: preview.securityId,
    };
    return {
      actionId,
      type: "delete_security",
      expiresAt,
      descriptor,
      signature: this.signingService.sign(descriptor),
      preview: {
        symbol: preview.symbol,
        securityName: preview.name,
      },
    };
  }

  buildCreateInvestmentTransaction(
    userId: string,
    preview: CreateInvestmentTransactionPreview,
    options: {
      aiReviewRequestId?: string;
      scheduled?: { id: string; name: string; dueDate: string };
    } = {},
  ): PendingAiAction {
    const { actionId, expiresAt } = this.newEnvelope();
    const descriptor: CreateInvestmentTransactionDescriptor = {
      type: "create_investment_transaction",
      userId,
      actionId,
      expiresAt,
      accountId: preview.accountId,
      action: preview.action,
      transactionDate: preview.transactionDate,
      securityId: preview.securityId,
      fundingAccountId: preview.fundingAccountId,
      ...settlementAccountField(preview),
      quantity: preview.quantity,
      price: preview.price,
      commission: preview.commission,
      accruedInterest: preview.accruedInterest,
      exchangeRate: preview.exchangeRate,
      description: preview.description,
      bondInstrumentId: preview.bondInstrumentId,
      ...basisAdjustmentWriteFields(preview),
      ...investmentChargeWriteFields(preview),
      ...(options.aiReviewRequestId
        ? {
            aiReviewRequestId: options.aiReviewRequestId,
            totalAmount: preview.totalAmount,
          }
        : {}),
      ...(options.scheduled
        ? {
            scheduledTransactionId: options.scheduled.id,
            scheduledDueDate: options.scheduled.dueDate,
          }
        : {}),
    };
    return {
      actionId,
      type: "create_investment_transaction",
      expiresAt,
      descriptor,
      signature: this.signingService.sign(descriptor),
      preview: {
        accountName: preview.accountName,
        transactionDate: preview.transactionDate,
        investmentAction: preview.action,
        symbol: preview.symbol,
        securityName: preview.securityName,
        securityCurrency: preview.securityCurrency,
        quantity: preview.quantity,
        price: preview.price,
        commission: preview.commission,
        totalAmount: preview.totalAmount,
        cashAccountName: preview.cashAccountName,
        cashCurrency: preview.cashCurrency,
        cashAmount: preview.cashAmount,
        ...(preview.settlementAccountName
          ? { settlementAccountName: preview.settlementAccountName }
          : {}),
        description: preview.description,
        accruedInterest: preview.accruedInterest,
        bondSeriesCode: preview.bondSeriesCode,
        bondRedemptionSplit: preview.redemptionSplit,
        ...basisAdjustmentPreviewFields(preview),
        ...investmentChargePreviewFields(preview),
        ...(options.scheduled
          ? {
              scheduledName: options.scheduled.name,
              scheduledDueDate: options.scheduled.dueDate,
            }
          : {}),
      },
    };
  }

  buildUpdateTransaction(
    userId: string,
    preview: UpdateTransactionPreview,
    splits?: ResolvedSplitLine[],
    attachments?: AttachmentRefDescriptor[],
    options: { aiReviewRequestId?: string } = {},
  ): PendingAiAction {
    const { actionId, expiresAt } = this.newEnvelope();
    const descriptor: UpdateTransactionDescriptor = {
      type: "update_transaction",
      userId,
      actionId,
      expiresAt,
      transactionId: preview.transactionId,
      accountId: preview.accountId,
      amount: preview.amount,
      transactionDate: preview.transactionDate,
      payeeId: preview.payeeId,
      payeeName: preview.payeeName,
      createPayee: preview.payeeWillBeCreated,
      // Replacing the split set clears any single category on the parent.
      categoryId: splits ? null : preview.categoryId,
      description: preview.description,
      currencyCode: preview.currencyCode,
      ...foreignEntryWriteFields(preview),
      ...(splits ? { splits: splits.map(toSplitRowDescriptor) } : {}),
      ...(attachments?.length ? { attachments } : {}),
      ...tagChangeWriteFields(preview),
      ...splitTagChangeWriteFields(preview),
      ...(preview.tagsOnly
        ? { tagsOnly: true as const }
        : { expectedRevision: preview.revision }),
      ...(preview.referenceNumber === undefined
        ? {}
        : { referenceNumber: preview.referenceNumber }),
      ...(options.aiReviewRequestId
        ? { aiReviewRequestId: options.aiReviewRequestId }
        : {}),
    };
    return {
      actionId,
      type: "update_transaction",
      expiresAt,
      descriptor,
      signature: this.signingService.sign(descriptor),
      preview: {
        accountName: preview.accountName,
        amount: preview.amount,
        currencyCode: preview.currencyCode,
        transactionDate: preview.transactionDate,
        payeeName: preview.payeeName,
        payeeWillBeCreated: preview.payeeWillBeCreated,
        categoryName: preview.categoryName,
        ...(preview.categorySource === "ai" && !splits
          ? { categorySource: "ai" as const }
          : {}),
        description: preview.description,
        isReconciled: preview.isReconciled,
        ...foreignEntryDisplayFields(preview),
        ...(splits ? { splits: splits.map(toSplitPreview) } : {}),
        ...(attachments?.length
          ? { attachments: attachments.map(toAttachmentPreview) }
          : {}),
        ...tagChangeDisplayFields(preview),
        ...splitTagChangeDisplayFields(preview),
        ...(preview.referenceNumber === undefined
          ? {}
          : { referenceNumber: preview.referenceNumber }),
      },
    };
  }

  buildDeleteTransaction(
    userId: string,
    preview: DeleteTransactionPreview,
  ): PendingAiAction {
    const { actionId, expiresAt } = this.newEnvelope();
    const descriptor: DeleteTransactionDescriptor = {
      type: "delete_transaction",
      userId,
      actionId,
      expiresAt,
      transactionId: preview.transactionId,
    };
    return {
      actionId,
      type: "delete_transaction",
      expiresAt,
      descriptor,
      signature: this.signingService.sign(descriptor),
      preview: {
        accountName: preview.accountName,
        amount: preview.amount,
        currencyCode: preview.currencyCode,
        transactionDate: preview.transactionDate,
        payeeName: preview.payeeName,
        categoryName: preview.categoryName,
        description: preview.description,
        isReconciled: preview.isReconciled,
        ...(preview.splitLine ? { splitLine: preview.splitLine } : {}),
        ...(preview.transferPair ? { transferPair: true as const } : {}),
      },
    };
  }

  /**
   * The card for un-splitting an investment's cash side: it lists every line
   * the commit removes, and a transfer line's account, whose leg goes too.
   */
  buildDeleteCashLegSplits(
    userId: string,
    preview: UnsplitCashLegPreview,
  ): PendingAiAction {
    const { actionId, expiresAt } = this.newEnvelope();
    const descriptor: DeleteCashLegSplitsDescriptor = {
      type: "delete_cash_leg_splits",
      userId,
      actionId,
      expiresAt,
      transactionId: preview.transactionId,
      expectedRevision: preview.revision,
    };
    return {
      actionId,
      type: "delete_cash_leg_splits",
      expiresAt,
      descriptor,
      signature: this.signingService.sign(descriptor),
      preview: {
        accountName: preview.accountName,
        amount: preview.amount,
        currencyCode: preview.currencyCode,
        transactionDate: preview.transactionDate,
        payeeName: preview.payeeName,
        isReconciled: preview.isReconciled,
        cashLegSplitLines: preview.lines.map((line) => ({
          categoryName: line.categoryName,
          isTransfer: line.isTransfer,
          transferAccountName: line.transferAccountName,
          transferLegReconciled: line.transferLegReconciled,
          amount: line.amount,
          memo: line.memo,
        })),
      },
    };
  }

  buildUpdateInvestmentTransaction(
    userId: string,
    preview: UpdateInvestmentTransactionPreview,
  ): PendingAiAction {
    const { actionId, expiresAt } = this.newEnvelope();
    const descriptor: UpdateInvestmentTransactionDescriptor = {
      type: "update_investment_transaction",
      userId,
      actionId,
      expiresAt,
      transactionId: preview.transactionId,
      accountId: preview.accountId,
      action: preview.action,
      transactionDate: preview.transactionDate,
      securityId: preview.securityId,
      fundingAccountId: preview.fundingAccountId,
      quantity: preview.quantity,
      price: preview.price,
      commission: preview.commission,
      accruedInterest: preview.accruedInterest,
      exchangeRate: preview.exchangeRate,
      description: preview.description,
      bondInstrumentId: preview.bondInstrumentId,
      ...basisAdjustmentWriteFields(preview),
      ...investmentChargeWriteFields(preview),
    };
    return {
      actionId,
      type: "update_investment_transaction",
      expiresAt,
      descriptor,
      signature: this.signingService.sign(descriptor),
      preview: {
        accountName: preview.accountName,
        transactionDate: preview.transactionDate,
        investmentAction: preview.action,
        symbol: preview.symbol,
        securityName: preview.securityName,
        securityCurrency: preview.securityCurrency,
        quantity: preview.quantity,
        price: preview.price,
        commission: preview.commission,
        totalAmount: preview.totalAmount,
        cashAccountName: preview.cashAccountName,
        cashCurrency: preview.cashCurrency,
        cashAmount: preview.cashAmount,
        description: preview.description,
        accruedInterest: preview.accruedInterest,
        bondSeriesCode: preview.bondSeriesCode,
        bondRedemptionSplit: preview.redemptionSplit,
        ...basisAdjustmentPreviewFields(preview),
        ...investmentChargePreviewFields(preview),
      },
    };
  }

  buildDeleteInvestmentTransaction(
    userId: string,
    preview: DeleteInvestmentTransactionPreview,
  ): PendingAiAction {
    const { actionId, expiresAt } = this.newEnvelope();
    const descriptor: DeleteInvestmentTransactionDescriptor = {
      type: "delete_investment_transaction",
      userId,
      actionId,
      expiresAt,
      transactionId: preview.transactionId,
    };
    return {
      actionId,
      type: "delete_investment_transaction",
      expiresAt,
      descriptor,
      signature: this.signingService.sign(descriptor),
      preview: {
        accountName: preview.accountName,
        transactionDate: preview.transactionDate,
        investmentAction: preview.action,
        symbol: preview.symbol,
        securityName: preview.securityName,
        securityCurrency: preview.securityCurrency,
        quantity: preview.quantity,
        price: preview.price,
        commission: preview.commission,
        totalAmount: preview.totalAmount,
        ...basisAdjustmentPreviewFields(preview),
        description: preview.description,
      },
    };
  }

  /**
   * Build the signed envelope for a bulk cash-transaction action. `okPreviews`
   * are the resolved rows that will be created (mapped into the signed
   * descriptor in order); `previewRows` is the full display table -- every
   * pasted row, valid and flagged -- shown on the confirmation card.
   */
  buildCreateTransactions(
    userId: string,
    okPreviews: CreateTransactionPreview[],
    previewRows: AiActionPreviewRow[],
    /** Aligned with `okPreviews`: a split row's resolved lines. */
    okSplits: (ResolvedSplitLine[] | undefined)[] = [],
  ): PendingAiAction {
    const { actionId, expiresAt } = this.newEnvelope();
    const descriptor: CreateTransactionsDescriptor = {
      type: "create_transactions",
      userId,
      actionId,
      expiresAt,
      rows: okPreviews.map((preview, i) => {
        const splits = okSplits[i];
        return {
          accountId: preview.accountId,
          amount: preview.amount,
          transactionDate: preview.transactionDate,
          payeeId: preview.payeeId,
          payeeName: preview.payeeName,
          createPayee: preview.payeeWillBeCreated,
          // A split row has no single category; categories live in `splits`.
          categoryId: splits ? null : preview.categoryId,
          description: preview.description,
          currencyCode: preview.currencyCode,
          ...foreignEntryWriteFields(preview),
          ...(splits ? { splits: splits.map(toSplitRowDescriptor) } : {}),
        };
      }),
    };
    return {
      actionId,
      type: "create_transactions",
      expiresAt,
      descriptor,
      signature: this.signingService.sign(descriptor),
      preview: { rows: previewRows },
    };
  }

  /**
   * Build the signed envelope for a bulk investment-transaction action. See
   * `buildCreateTransactions` for the split between the signed `okPreviews` and
   * the display-only `previewRows`.
   */
  buildCreateInvestmentTransactions(
    userId: string,
    okPreviews: CreateInvestmentTransactionPreview[],
    previewRows: AiActionPreviewRow[],
  ): PendingAiAction {
    const { actionId, expiresAt } = this.newEnvelope();
    const descriptor: CreateInvestmentTransactionsDescriptor = {
      type: "create_investment_transactions",
      userId,
      actionId,
      expiresAt,
      rows: okPreviews.map((preview) => ({
        accountId: preview.accountId,
        action: preview.action,
        transactionDate: preview.transactionDate,
        securityId: preview.securityId,
        fundingAccountId: preview.fundingAccountId,
        ...settlementAccountField(preview),
        quantity: preview.quantity,
        price: preview.price,
        commission: preview.commission,
        accruedInterest: preview.accruedInterest,
        exchangeRate: preview.exchangeRate,
        description: preview.description,
        bondInstrumentId: preview.bondInstrumentId,
        ...basisAdjustmentWriteFields(preview),
        ...investmentChargeWriteFields(preview),
      })),
    };
    return {
      actionId,
      type: "create_investment_transactions",
      expiresAt,
      descriptor,
      signature: this.signingService.sign(descriptor),
      preview: { rows: previewRows },
    };
  }

  buildCreateTransfer(
    userId: string,
    preview: CreateTransferPreview,
  ): PendingAiAction {
    const { actionId, expiresAt } = this.newEnvelope();
    const descriptor: CreateTransferDescriptor = {
      type: "create_transfer",
      userId,
      actionId,
      expiresAt,
      fromAccountId: preview.fromAccountId,
      toAccountId: preview.toAccountId,
      amount: preview.amount,
      transactionDate: preview.transactionDate,
      fromCurrencyCode: preview.fromCurrencyCode,
      toCurrencyCode: preview.toCurrencyCode,
      exchangeRate: preview.exchangeRate,
      toAmount: preview.toAmount,
      description: preview.description,
      payeeId: preview.payeeId,
      payeeName: preview.payeeName,
      createPayee: preview.payeeWillBeCreated,
      categoryId: preview.categoryId,
    };
    return {
      actionId,
      type: "create_transfer",
      expiresAt,
      descriptor,
      signature: this.signingService.sign(descriptor),
      preview: {
        fromAccountName: preview.fromAccountName,
        accountName: preview.fromAccountName,
        amount: preview.amount,
        currencyCode: preview.fromCurrencyCode,
        toAccountName: preview.toAccountName,
        toAmount: preview.toAmount,
        toCurrencyCode: preview.toCurrencyCode,
        transactionDate: preview.transactionDate,
        description: preview.description,
        payeeName: preview.payeeName,
        payeeWillBeCreated: preview.payeeWillBeCreated,
        categoryName: preview.categoryName,
        ...(preview.ruleEffects ? { ruleEffects: preview.ruleEffects } : {}),
      },
    };
  }

  buildUpdateTransfer(
    userId: string,
    preview: UpdateTransferPreview,
  ): PendingAiAction {
    const { actionId, expiresAt } = this.newEnvelope();
    const descriptor: UpdateTransferDescriptor = {
      type: "update_transfer",
      userId,
      actionId,
      expiresAt,
      transactionId: preview.transactionId,
      fromAccountId: preview.fromAccountId,
      toAccountId: preview.toAccountId,
      amount: preview.amount,
      transactionDate: preview.transactionDate,
      exchangeRate: preview.exchangeRate,
      toAmount: preview.toAmount,
      description: preview.description,
      payeeId: preview.payeeId,
      payeeName: preview.payeeName,
      createPayee: preview.payeeWillBeCreated,
      categoryId: preview.categoryId,
      ...tagChangeWriteFields(preview),
      ...(preview.tagsOnly ? { tagsOnly: true as const } : {}),
    };
    return {
      actionId,
      type: "update_transfer",
      expiresAt,
      descriptor,
      signature: this.signingService.sign(descriptor),
      preview: {
        fromAccountName: preview.fromAccountName,
        accountName: preview.fromAccountName,
        amount: preview.amount,
        currencyCode: preview.fromCurrencyCode,
        toAccountName: preview.toAccountName,
        toAmount: preview.toAmount,
        toCurrencyCode: preview.toCurrencyCode,
        transactionDate: preview.transactionDate,
        description: preview.description,
        payeeName: preview.payeeName,
        payeeWillBeCreated: preview.payeeWillBeCreated,
        categoryName: preview.categoryName,
        ...tagChangeDisplayFields(preview),
      },
    };
  }

  /**
   * Build the signed envelope for a generic bulk action. Maps already-resolved
   * previews into per-row descriptors (no per-row signature -- the whole
   * envelope is signed once) and carries the display-only `previewRows`.
   *
   * Standard bulk *create* keeps using `buildCreateTransactions` (its dedicated
   * `create_transactions` descriptor/executor are unchanged for backward
   * compatibility); this path serves bulk update, delete, and transfer-create.
   */
  buildBatchActions(
    userId: string,
    operation: BatchActionsDescriptor["operation"],
    rows: BatchActionRow[],
    previewRows: AiActionPreviewRow[],
  ): PendingAiAction {
    const { actionId, expiresAt } = this.newEnvelope();
    const descriptor: BatchActionsDescriptor = {
      type: "batch_actions",
      userId,
      actionId,
      expiresAt,
      operation,
      rows,
    };
    return {
      actionId,
      type: "batch_actions",
      expiresAt,
      descriptor,
      signature: this.signingService.sign(descriptor),
      preview: { rows: previewRows },
    };
  }

  /**
   * Build the one-card bulk envelope for investment edits. Thin wrapper over
   * `buildBatchActions` with the `update_investment` operation -- the
   * confirm-side `executeBatchRow` maps each row through the same
   * `InvestmentTransactionsService.update` the single editor uses.
   */
  buildBatchUpdateInvestmentTransactions(
    userId: string,
    rows: BatchUpdateInvestmentTransactionRow[],
    previewRows: AiActionPreviewRow[],
  ): PendingAiAction {
    return this.buildBatchActions(
      userId,
      "update_investment",
      rows,
      previewRows,
    );
  }

  /** Build the one-card bulk envelope for investment deletions. */
  buildBatchDeleteInvestmentTransactions(
    userId: string,
    rows: BatchDeleteInvestmentTransactionRow[],
    previewRows: AiActionPreviewRow[],
  ): PendingAiAction {
    return this.buildBatchActions(
      userId,
      "delete_investment",
      rows,
      previewRows,
    );
  }
  /**
   * The four rule builders take a preview produced by
   * `TransactionRuleToolPrepService`, which has already resolved every name to
   * an id, validated the definition and run the test. The descriptor carries
   * the ids and, where the commit needs one, the expectation it must still find
   * (an update's revision, a run's plan fingerprint); the card carries the same
   * rule with the names of its ids, which the client renders in words.
   */
  buildCreateTransactionRule(
    userId: string,
    preview: CreateRulePreview,
  ): PendingAiAction {
    const { actionId, expiresAt } = this.newEnvelope();
    const descriptor: CreateTransactionRuleDescriptor = {
      type: "create_transaction_rule",
      userId,
      actionId,
      expiresAt,
      rule: toRuleDescriptor(preview.rule),
    };
    return {
      actionId,
      type: "create_transaction_rule",
      expiresAt,
      descriptor,
      signature: this.signingService.sign(descriptor),
      preview: {
        rule: {
          ...preview.rule,
          labels: preview.labels,
          test: preview.test,
        },
      },
    };
  }

  buildUpdateTransactionRule(
    userId: string,
    preview: UpdateRulePreview,
  ): PendingAiAction {
    const { actionId, expiresAt } = this.newEnvelope();
    const descriptor: UpdateTransactionRuleDescriptor = {
      type: "update_transaction_rule",
      userId,
      actionId,
      expiresAt,
      ruleId: preview.ruleId,
      expectedRevision: preview.expectedRevision,
      rule: toRuleDescriptor(preview.rule),
    };
    return {
      actionId,
      type: "update_transaction_rule",
      expiresAt,
      descriptor,
      signature: this.signingService.sign(descriptor),
      preview: {
        rule: {
          ...preview.rule,
          labels: preview.labels,
          current: preview.current,
          ...(preview.test ? { test: preview.test } : {}),
        },
      },
    };
  }

  buildDeleteTransactionRule(
    userId: string,
    preview: DeleteRulePreview,
  ): PendingAiAction {
    const { actionId, expiresAt } = this.newEnvelope();
    const descriptor: DeleteTransactionRuleDescriptor = {
      type: "delete_transaction_rule",
      userId,
      actionId,
      expiresAt,
      ruleId: preview.ruleId,
      expectedRevision: preview.expectedRevision,
    };
    return {
      actionId,
      type: "delete_transaction_rule",
      expiresAt,
      descriptor,
      signature: this.signingService.sign(descriptor),
      preview: { rule: { ...preview.rule, labels: preview.labels } },
    };
  }

  buildRunTransactionRule(
    userId: string,
    preview: RunRulePreview,
  ): PendingAiAction {
    const { actionId, expiresAt } = this.newEnvelope();
    const descriptor: RunTransactionRuleDescriptor = {
      type: "run_transaction_rule",
      userId,
      actionId,
      expiresAt,
      ruleId: preview.ruleId,
      filters: {
        ...(preview.filters.accountIds
          ? { accountIds: [...preview.filters.accountIds] }
          : {}),
        ...(preview.filters.startDate
          ? { startDate: preview.filters.startDate }
          : {}),
        ...(preview.filters.endDate
          ? { endDate: preview.filters.endDate }
          : {}),
        ...(preview.filters.limit !== undefined
          ? { limit: preview.filters.limit }
          : {}),
      },
      fingerprint: preview.fingerprint,
    };
    return {
      actionId,
      type: "run_transaction_rule",
      expiresAt,
      descriptor,
      signature: this.signingService.sign(descriptor),
      preview: {
        rule: {
          ...preview.rule,
          labels: preview.labels,
          filters: preview.filters,
          test: preview.test,
        },
      },
    };
  }
}

/**
 * An exercise's settlement account on a signed create, present only when the
 * card named one, so every other descriptor keeps its shape.
 */
function settlementAccountField(preview: { settlementAccountId?: string }): {
  settlementAccountId?: string;
} {
  return preview.settlementAccountId
    ? { settlementAccountId: preview.settlementAccountId }
    : {};
}
