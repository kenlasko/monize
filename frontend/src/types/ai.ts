import type { BankRowCard } from './bank-row-decisions';
import type { TaxTreatment } from './category';
import type { ContactLookupSource } from './payee';
import type { InvestmentAction } from './investment';
import type { UnsplitCashLegLine } from './transaction';
import type { RuleAction, RuleConditionNode, RuleTrigger } from './transaction-rule';
import type { RuleStructurePlan } from './transaction-rule-run';
import type {
  RuleRunFilters,
  RuleRunMatchedRow,
  RuleRunResult,
  RuleRunSkippedRow,
} from './transaction-rule-run';

export type AiProviderType = 'anthropic' | 'openai' | 'ollama' | 'ollama-cloud' | 'openai-compatible' | 'mcp_relay';

/**
 * Per-query budget overrides sent when creating or updating a provider.
 * Omitted leaves a budget as it is; `null` clears it back to the default.
 */
export interface AiProviderQueryBudgets {
  queryMaxIterations?: number | null;
  queryMaxToolCalls?: number | null;
  queryTimeoutMinutes?: number | null;
  queryMaxInputTokens?: number | null;
  queryMaxToolResultChars?: number | null;
  queryMaxOutputTokens?: number | null;
}

export interface AiProviderConfig {
  id: string;
  provider: AiProviderType;
  displayName: string | null;
  isActive: boolean;
  priority: number;
  model: string | null;
  apiKeyMasked: string | null;
  baseUrl: string | null;
  config: Record<string, unknown>;
  inputCostPer1M: number | null;
  outputCostPer1M: number | null;
  costCurrency: string;
  /**
   * Per-query budgets for the AI Assistant's tool-calling loop, owned by this
   * provider. `null` means the built-in default applies -- the AI_QUERY_*
   * environment variables size the centrally managed provider only and are
   * never reflected here.
   */
  queryMaxIterations: number | null;
  queryMaxToolCalls: number | null;
  queryTimeoutMinutes: number | null;
  queryMaxInputTokens: number | null;
  queryMaxToolResultChars: number | null;
  queryMaxOutputTokens: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreateAiProviderConfig extends AiProviderQueryBudgets {
  provider: AiProviderType;
  displayName?: string;
  model?: string;
  apiKey?: string;
  baseUrl?: string;
  priority?: number;
  config?: Record<string, unknown>;
  inputCostPer1M?: number | null;
  outputCostPer1M?: number | null;
  costCurrency?: string;
}

export interface UpdateAiProviderConfig extends AiProviderQueryBudgets {
  displayName?: string;
  model?: string;
  apiKey?: string;
  baseUrl?: string;
  priority?: number;
  isActive?: boolean;
  config?: Record<string, unknown>;
  inputCostPer1M?: number | null;
  outputCostPer1M?: number | null;
  costCurrency?: string;
}

/**
 * Body for the "test this draft before saving" endpoint. When editing an
 * existing provider and the user hasn't typed a new API key, pass
 * `configId` so the server falls back to the stored (encrypted) key.
 */
export interface TestAiProviderConfigDraft {
  provider: AiProviderType;
  model?: string;
  apiKey?: string;
  baseUrl?: string;
  configId?: string;
}

/**
 * Aggregated estimated cost keyed by ISO 4217 currency code.
 * Empty when no configured rates match any logs.
 */
export type EstimatedCostByCurrency = Record<string, number>;

export interface AiUsageSummary {
  totalRequests: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalEstimatedCostByCurrency: EstimatedCostByCurrency;
  /** The reporting currency every `*InReportingCurrency` figure is in. */
  reportingCurrency?: string;
  /**
   * The costs converted by the server, each day's at that day's rate (issue
   * #2106); null while a cost has no admissible rate.
   */
  totalEstimatedCostInReportingCurrency?: number | null;
  byProvider: Array<{
    provider: string;
    requests: number;
    inputTokens: number;
    outputTokens: number;
    estimatedCostByCurrency: EstimatedCostByCurrency;
    estimatedCostInReportingCurrency?: number | null;
  }>;
  byFeature: Array<{
    feature: string;
    requests: number;
    inputTokens: number;
    outputTokens: number;
    estimatedCostByCurrency: EstimatedCostByCurrency;
    estimatedCostInReportingCurrency?: number | null;
  }>;
  recentLogs: Array<{
    id: string;
    provider: string;
    model: string;
    feature: string;
    inputTokens: number;
    outputTokens: number;
    durationMs: number;
    estimatedCost: number | null;
    costCurrency: string | null;
    estimatedCostInReportingCurrency?: number | null;
    createdAt: string;
  }>;
}

export interface AiStatus {
  configured: boolean;
  encryptionAvailable: boolean;
  activeProviders: number;
  hasSystemDefault: boolean;
  systemDefaultProvider: string | null;
  systemDefaultModel: string | null;
  /**
   * True when the highest-priority active provider is the MCP relay, so the
   * chat routes prompts to the user's own agent instead of an LLM.
   */
  relayActive: boolean;
}

export interface AiConnectionTestResult {
  available: boolean;
  error?: string;
  /**
   * True when the configured model responded to a probe. Absent when
   * the provider doesn't verify models or the server wasn't reachable.
   */
  modelAvailable?: boolean;
  /** The model id that was checked, for display. */
  model?: string;
  /** Specific model-level failure message for display to the user. */
  modelError?: string;
}

export const AI_PROVIDER_LABELS: Record<AiProviderType, string> = {
  anthropic: 'Anthropic (Claude)',
  openai: 'OpenAI (GPT)',
  ollama: 'Ollama (Local)',
  'ollama-cloud': 'Ollama Cloud',
  'openai-compatible': 'OpenAI-Compatible',
  mcp_relay: 'MCP Relay',
};

export const AI_PROVIDER_DEFAULT_MODELS: Record<AiProviderType, string[]> = {
  anthropic: ['claude-sonnet-5-6', 'claude-haiku-5-5', 'claude-opus-5-6', 'claude-fable-5-2'],
  openai: ['gpt-4o', 'gpt-4o-mini', 'o3-mini'],
  ollama: [
    'ministral-3:latest',
    'qwen3:30b',
    'gpt-oss:20b',
    'MFDoom/deepseek-r1-tool-calling:8b',
  ],
  'ollama-cloud': [
    'gpt-oss:120b-cloud',
    'gpt-oss:20b-cloud',
    'gemma4:31b-cloud',
  ],
  'openai-compatible': [],
  mcp_relay: [],
};

// Natural Language Query types

export interface QueryResult {
  answer: string;
  toolsUsed: Array<{ name: string; summary: string }>;
  sources: Array<{ type: string; description: string; dateRange?: string }>;
  usage: { inputTokens: number; outputTokens: number; toolCalls: number };
}

// Attachment types: a user can attach images/PDFs/CSVs to a query so the AI
// can OCR or read them. `image`/`pdf` are sent as base64 binary; `text` (csv/
// plain) is decoded server-side and inlined as text.
export type AttachmentKind = 'image' | 'pdf' | 'text';

/** Wire shape sent in the query JSON body (base64 payload, no `data:` prefix). */
export interface AttachmentPayload {
  kind: AttachmentKind;
  mediaType: string;
  filename: string;
  data: string;
}

/**
 * UI-side attachment in the composer: the wire payload plus transient fields
 * (client id, decoded size, image object-URL preview) that are never sent to
 * the server or persisted to localStorage.
 */
export interface ChatAttachment extends AttachmentPayload {
  id: string;
  size: number;
  previewUrl?: string;
}

/**
 * Lightweight attachment metadata kept on a sent chat message and persisted to
 * localStorage. Deliberately omits the base64 `data` so the conversation in
 * storage stays small and binaries don't leak across reloads.
 */
export interface ChatAttachmentMeta {
  kind: AttachmentKind;
  mediaType: string;
  filename: string;
}

export type ChartType = 'bar' | 'pie' | 'line' | 'area';

export interface ChartPayload {
  type: ChartType;
  title: string;
  data: Array<{ label: string; value: number }>;
}

/**
 * Every action type the backend signs (`AI_ACTION_TYPES` in
 * `backend/src/ai/actions/ai-action.types.ts`). `ai-action-types.contract.test.ts`
 * reads that list and fails when the two differ, and `AI_ACTION_CARD_KIND`
 * (`lib/ai-action-card.ts`) is a total map over it, so a new type cannot be
 * added on one side only.
 */
export const AI_ACTION_TYPES = [
  'create_transaction',
  'categorize_transaction',
  'create_payee',
  'update_payee',
  'delete_payee',
  // Merge one payee into another: the first is deleted, its rows move.
  'merge_payee',
  'create_security',
  'update_security',
  'delete_security',
  'create_investment_transaction',
  'create_transactions',
  'create_investment_transactions',
  'update_transaction',
  'delete_transaction',
  // Un-split an investment's cash side: removes its split lines, each
  // transfer line's transaction in the other account with them.
  'delete_cash_leg_splits',
  'update_investment_transaction',
  'delete_investment_transaction',
  'create_transfer',
  'update_transfer',
  // Generic bulk envelope for update/delete/transfer-create batches proposed by
  // the unified manage_transactions tool. The descriptor carries an `operation`
  // discriminator the bulk card reads to pick its title and row layout.
  'batch_actions',
  // Transaction rules: one card for the four of them (`RuleConfirmationCard`).
  'create_transaction_rule',
  'update_transaction_rule',
  'delete_transaction_rule',
  'run_transaction_rule',
  // Tags (`manage_tags`): one card each on the single card, or a batch_actions
  // envelope with a `*_tag` operation on the bulk card.
  'create_tag',
  'update_tag',
  'delete_tag',
  // Tax forms and their lines (`manage_tax_forms`): one card each on the single
  // card, or a batch_actions envelope with that operation on the bulk card.
  'create_tax_form',
  'update_tax_form',
  'delete_tax_form',
  'create_tax_form_line',
  'update_tax_form_line',
  'delete_tax_form_line',
  // Categories (`manage_categories`): one card each, or a batch_actions
  // envelope with that operation on the bulk card.
  'create_category',
  'update_category',
  'delete_category',
  // A category's tax form lines and the tags each requires
  // (`manage_category_tax_lines`, issue #3021): one card on the single card.
  'update_category_tax_lines',
  'decide_bank_row',
] as const;

export type AiActionType = (typeof AI_ACTION_TYPES)[number];

/** A tax form line a category is reported on, by name, as a card shows it. */
export interface CategoryTaxLinePreview {
  form: string;
  /** "number name", or the name; null for the form alone. */
  line: string | null;
  copy: string | null;
  /** The treatment the line carries (issue #3047); absent when it follows the category's. */
  treatment?: TaxTreatment;
  percentage?: number | null;
}

/** The four transaction-rule action types. */
export type RuleAiActionType =
  | 'create_transaction_rule'
  | 'update_transaction_rule'
  | 'delete_transaction_rule'
  | 'run_transaction_rule';

export type PendingActionStatus =
  | 'pending'
  | 'confirming'
  | 'confirmed'
  | 'cancelled'
  | 'error'
  | 'expired';

/** One category-split line shown on a split transaction confirmation card. */
export interface PendingActionSplit {
  categoryName?: string | null;
  amount: number;
  memo?: string | null;
  /** `"ai"` when the AI chose this line's category (email-receipt proposals). */
  categorySource?: 'ai';
  /** Tags the line keeps from the line it replaces. */
  tagNames?: string[];
}

/**
 * The tag change an edit makes on one existing split line: the line, named by
 * its category, amount and memo, and the tags it gains (new ones among them)
 * and loses.
 */
export interface PendingActionSplitTagChange {
  categoryName: string | null;
  amount: number;
  memo?: string | null;
  /** A transfer line: the account whose counterpart transaction changes too. */
  legAccountName?: string;
  tagNames?: string[];
  newTagNames?: string[];
  removeTagNames?: string[];
}

/** One chat file a create/update card will save on the transaction on approval. */
export interface PendingActionAttachment {
  filename: string;
  contentType: string;
  byteSize: number;
}

/** Where a foreign-currency entry's exchange rate came from (the card says which). */
export type ForeignEntryRateSource = 'supplied' | 'derived' | 'market';

/**
 * A cash create or edit card's foreign-currency entry: present only when the
 * row is entered in another currency, or when an edit changes that entry;
 * `originalCurrencyCode: null` means the edit removes it. `amount` above stays
 * what the account is charged, in its own currency.
 */
export interface PendingActionForeignEntry {
  originalAmount?: number | null;
  originalCurrencyCode?: string | null;
  exchangeRate?: number;
  exchangeRateSource?: ForeignEntryRateSource;
}

/**
 * One fee or tax of an investment card (docs/specs/investment-charges.md
 * section 13), in the security's currency.
 */
export interface PendingActionChargeLine {
  kind: 'FEE' | 'TAX';
  amount: number;
  categoryId: string | null;
  categoryName: string | null;
  memo: string | null;
}

/**
 * A payee alias edit, backfill or merge as the card shows it
 * (`PayeeEditPreviewFields` on the server). Each is absent when the action
 * makes no such change.
 */
export interface PendingActionPayeeEdit {
  /** update_payee: alias texts added, as stored. */
  addAliases?: string[];
  /** update_payee: the payee's alias texts removed. */
  removeAliases?: string[];
  /** update_payee: uncategorized transactions the default category reaches. */
  transactionsToCategorize?: number;
  /** merge_payee: the payee kept (`name` is the one merged away and deleted). */
  mergeTargetName?: string;
  /** merge_payee: whether the merged payee's name becomes an alias of the kept one. */
  mergeAddsAlias?: boolean;
  /** merge_payee: transactions, scheduled transactions, rules and custom reports moved to the kept payee. */
  mergeTransactionCount?: number;
  mergeScheduledCount?: number;
  mergeRuleCount?: number;
  mergeReportCount?: number;
}

export interface PendingActionPreview
  extends PendingActionForeignEntry, PendingActionPayeeEdit {
  /** decide_bank_row: the bank's row, the entry it looks like and the decision. */
  bankRow?: BankRowCard;
  accountName?: string;
  amount?: number;
  currencyCode?: string;
  transactionDate?: string;
  // Transfer display fields (create_transfer / update_transfer): the "from" leg
  // reuses accountName/amount/currencyCode above; these carry the "to" leg.
  fromAccountName?: string;
  toAccountName?: string;
  toAmount?: number | null;
  toCurrencyCode?: string | null;
  payeeName?: string | null;
  /** True when approving a create_transaction will also create a new payee. */
  payeeWillBeCreated?: boolean;
  /**
   * Set on a create_payee card whose contact fields were looked up rather than
   * supplied, so the card can label them as suggestions.
   */
  contactLookupSource?: ContactLookupSource | null;
  categoryName?: string | null;
  /** `"ai"` when the AI chose `categoryName`. */
  categorySource?: 'ai';
  newCategoryName?: string | null;
  currentCategoryName?: string | null;
  description?: string | null;
  /** update_transaction: tag names the approval adds (the transaction keeps its own). */
  tagNames?: string[];
  /** The subset of `tagNames` the approval creates because the user has no such tag yet. */
  newTagNames?: string[];
  /** update_transaction / update_transfer: tag names the approval removes (the others stay). */
  removeTagNames?: string[];
  /** update_transaction: the tag changes the approval makes on existing split lines. */
  splitTagChanges?: PendingActionSplitTagChange[];
  /** update_transaction: the reference number ("Ref #") the approval sets; absent when it is left as it is. */
  referenceNumber?: string;
  name?: string | null;
  // Tag display fields (create_tag / update_tag / delete_tag); `name` is the
  // tag's name after the action.
  /** update_tag: the tag's current name, when the edit renames it. */
  previousName?: string;
  /** The colour (#RRGGBB) and icon the action sets: null clears, absent leaves it. */
  tagColor?: string | null;
  tagIcon?: string | null;
  /** delete_tag: how many rows (transactions, split lines, schedules, securities) carry the tag. */
  tagCarriedCount?: number;
  /** delete_tag: the category tax form lines that require the tag (issue #3021); absent for none. */
  tagTaxLineCount?: number;
  // Tax form display fields (`manage_tax_forms`); `name` is the form's or
  // the line's name after the action, `previousName` its name now on a rename.
  /** A line action: the form the line belongs to. */
  taxFormName?: string;
  /** A line's number after the action (null: none); absent when an edit keeps it. */
  taxLineNumber?: string | null;
  /** update_tax_form_line: the number the line has now, when the edit changes it. */
  previousTaxLineNumber?: string | null;
  /** The form's description and jurisdiction the action sets (null clears). */
  taxFormDescription?: string | null;
  taxFormJurisdiction?: string | null;
  /** create_tax_form: the lines created with the form, as "number name". */
  taxFormLines?: string[];
  /** delete_tax_form: the lines deleted with the form. */
  taxFormLineCount?: number;
  /** A deletion: the categories that lose the form or line. */
  taxFormCategoryCount?: number;
  /** A deletion: the retirement plan contribution kinds that lose the form or line. */
  taxFormRetirementKindCount?: number;
  // Category display fields (`manage_categories`); `name` is the category's
  // name after the action, `previousName` its qualified name now on a rename.
  // On an edit a field the action leaves alone is absent; null is a clear.
  /** The parent's qualified name; null for a top-level category. */
  categoryParent?: string | null;
  /** update_category: the parent now, when the edit moves the category. */
  previousCategoryParent?: string | null;
  categoryType?: 'income' | 'expense' | 'transfer';
  previousCategoryType?: 'income' | 'expense' | 'transfer';
  categoryDescription?: string | null;
  categoryColor?: string | null;
  categoryIcon?: string | null;
  categoryAutoSign?: boolean | null;
  /** The category's own group; null takes its parent's. */
  categoryGroup?: string | null;
  /** A cleared group on a subcategory: it takes its parent's. */
  categoryGroupInherited?: boolean;
  /** update_category: subcategories that take the new type with it. */
  categorySubtreeRetyped?: number;
  /** "Mark as"; null takes its parent's (none on a top-level category). */
  categoryBudgetMark?: string | null;
  /** A cleared mark on a subcategory: it takes its parent's. */
  categoryBudgetMarkInherited?: boolean;
  categoryAbbreviation?: string | null;
  categoryTaxInclude?: boolean;
  categoryTaxTreatment?: string | null;
  categoryTaxPercentage?: number | null;
  /** Every tax form line the category is reported on after the action. */
  categoryTaxLines?: CategoryTaxLinePreview[];
  addedCategoryTaxLines?: CategoryTaxLinePreview[];
  removedCategoryTaxLines?: CategoryTaxLinePreview[];
  /** update_category: the tax settings are copied to the subcategories. */
  categoryTaxToDescendants?: boolean;
  /** delete_category: records moved to `categoryReassignTo`. */
  categoryUsageCount?: number;
  /** delete_category: where the records go; null is Uncategorized. */
  categoryReassignTo?: string | null;
  /** update_category_tax_lines: what the card does to the category's link. */
  categoryTaxLineOp?: 'add' | 'update' | 'remove';
  /** update_category_tax_lines: the link's line as "number name"; null for the form alone. */
  taxLineLabel?: string | null;
  /** update_category_tax_lines: the link's copy after the action. */
  taxFormCopy?: string | null;
  /** update_category_tax_lines: the copy it has now, when the edit changes it. */
  previousTaxFormCopy?: string | null;
  /** update_category_tax_lines: the tags the link requires after the action. */
  requiredTagNames?: string[];
  /** update_category_tax_lines: the tags it requires now, when the edit changes them. */
  previousRequiredTagNames?: string[];
  /** update_category_tax_lines: the line's own treatment after the action; null follows the category's (issue #3047). */
  lineTaxTreatment?: TaxTreatment | null;
  lineTaxPercentage?: number | null;
  /** update_category_tax_lines: the treatment it has now, when the edit changes it. */
  previousLineTaxTreatment?: TaxTreatment | null;
  previousLineTaxPercentage?: number | null;
  /** update_category_tax_lines: the payee rule after the action (issue #3044). */
  payeeMode?: 'any' | 'only' | 'except';
  /** update_category_tax_lines: the payees `payeeMode` names, A-Z. */
  payeeNames?: string[];
  /** update_category_tax_lines: the payee rule it has now, when the edit changes it. */
  previousPayeeMode?: 'any' | 'only' | 'except';
  previousPayeeNames?: string[];
  /** Payee website, as the commit would store it. */
  website?: string | null;
  /** Payee contact details, as the commit would store them. */
  address?: string | null;
  email?: string | null;
  phone?: string | null;
  /**
   * True when an update_transaction / delete_transaction targets a reconciled
   * transaction. The card shows a warning line so the user knows approving will
   * disturb a completed reconciliation.
   */
  isReconciled?: boolean;
  /** A delete of a split transfer's receiving leg removes only that line from this split. */
  splitLine?: { payeeName: string | null; transactionDate: string };
  /**
   * delete_cash_leg_splits: the lines the un-split removes; a transfer line
   * names the account whose transaction goes with it.
   */
  cashLegSplitLines?: Omit<UnsplitCashLegLine, 'splitId'>[];
  /**
   * Category-split lines for a split create_transaction / update_transaction.
   * When present the card shows the breakdown in place of the single category.
   */
  splits?: PendingActionSplit[];
  /**
   * Chat files a create_transaction / update_transaction will save as
   * transaction attachments on approval.
   */
  attachments?: PendingActionAttachment[];
  // create_investment_transaction display fields.
  investmentAction?: InvestmentAction;
  symbol?: string | null;
  securityName?: string | null;
  securityCurrency?: string | null;
  quantity?: number | null;
  price?: number | null;
  commission?: number;
  totalAmount?: number;
  cashAccountName?: string | null;
  cashCurrency?: string | null;
  cashAmount?: number | null;
  /** REDEEM: the accrued interest riding on the cash movement. */
  accruedInterest?: number;
  /**
   * ADJUST_COST_BASIS: the signed change, and the position's cost basis before
   * and after it, in `securityCurrency`. The two are null on an edit that moves
   * neither the row nor its amount, and absent from a deletion.
   */
  basisAdjustment?: number;
  costBasisBefore?: number | null;
  costBasisAfter?: number | null;
  /** The bond series a program-linked security's row acts on (e.g. EDO1036). */
  bondSeriesCode?: string | null;
  /** create_investment_transaction: the scheduled bill or deposit that approving this marks paid. */
  scheduledName?: string | null;
  /** create_investment_transaction: the due day (YYYY-MM-DD) of the occurrence of `scheduledName` it marks paid. */
  scheduledDueDate?: string | null;
  /** REDEEM of a bond-linked security: what the redemption pays, split. */
  bondRedemptionSplit?: PendingActionRedemptionSplit | null;
  /** The fees and taxes the row will hold once approved, each with its category's name. */
  chargeLines?: PendingActionChargeLine[];
  /** A distribution's Income category, by name; null for none. */
  incomeCategoryName?: string | null;
  /** A cash distribution's gross, before its fees and taxes; null for any other action. */
  grossAmount?: number | null;
  // create_security display fields (symbol/securityName/securityCurrency above
  // are reused for the ticker, full name, and currency).
  securityType?: string | null;
  exchange?: string | null;
  isFavourite?: boolean;
  /** update_security: the active state the edit sets; absent leaves it unchanged. */
  isActive?: boolean;
  /** update_security: the type change deletes the GIC's contract terms. */
  deletesTermDeposit?: true;
  /**
   * Per-row previews for the bulk actions (`create_transactions`,
   * `create_investment_transactions`). Every pasted row in order -- both the
   * valid rows and the flagged ones the bulk card greys out.
   */
  rows?: PendingActionPreviewRow[];
  /**
   * What the user's transaction rules will also do to a created transaction or
   * transfer on approval (display-only). Absent when no rule matches.
   */
  ruleEffects?: PendingActionRuleEffects;
  /** create/update/delete/run_transaction_rule: the rule and its test. */
  rule?: PendingActionRule;
}

/** Names for the ids a rule's effects mention; a missing id is a deleted item. */
export interface PendingActionRuleEffectsLabels {
  /** The accounts a transfer or a split part names; absent in a card built before they were sent. */
  accounts?: Record<string, string>;
  categories: Record<string, string>;
  payees: Record<string, string>;
  tags: Record<string, string>;
  rules: Record<string, string>;
}

/** The net change the rules make to a created row (`RuleEffectsPreview`, without the trace). */
export interface PendingActionRuleEffects {
  changes: {
    categoryId?: string | null;
    payeeId?: string | null;
    /** The name `set_payee_from_text` chose, when no payee id is known for it. */
    payeeName?: string;
    /** A payee that does not exist yet and is created when the row is saved. */
    createPayee?: string;
    /** The description `set_description` writes. */
    description?: string | null;
    plannedSplitTagIds?: string[];
    addTagIds: string[];
    removeTagIds: string[];
    /** A structural action's plan: the row becomes a transfer leg or a split. */
    structure?: RuleStructurePlan;
  };
  aiReviewRequests: Array<{ ruleId: string; instruction: string }>;
  labels: PendingActionRuleEffectsLabels;
}

/** Names for the ids a rule definition mentions (`RuleDefinitionLabels`). */
export interface PendingActionRuleLabels {
  accounts: Record<string, string>;
  payees: Record<string, string>;
  categories: Record<string, string>;
  tags: Record<string, string>;
}

/** A rule definition as a card shows it (`AiActionRuleState`). */
export interface PendingActionRuleState {
  name: string;
  enabled: boolean;
  triggers: RuleTrigger[];
  condition: RuleConditionNode;
  actions: RuleAction[];
  stopProcessing: boolean;
  /** The active window, `YYYY-MM-DD`; null or absent is open on that side. */
  activeFrom?: string | null;
  activeTo?: string | null;
}

/** What running a rule on existing transactions would do (`AiActionRuleTestPreview`). */
export interface PendingActionRuleTest {
  matchedCount: number;
  /** Transactions whose condition matched, changed or not; only 0 means it matches nothing. */
  conditionMatchedCount: number;
  scanned: number;
  truncated: boolean;
  /** The first rows that would change; the counts cover all of them. */
  rows: RuleRunMatchedRow[];
  /** The first rows left alone, and why. */
  skipped: RuleRunSkippedRow[];
  skippedCount: number;
  aiReviewRequests: number;
  labels: PendingActionRuleEffectsLabels;
}

/** The rule a rule card shows (`AiActionRulePreview`). */
export interface PendingActionRule extends PendingActionRuleState {
  labels: PendingActionRuleLabels;
  /** update: the rule as stored now. */
  current?: PendingActionRuleState;
  /** run: the filters, as ids (`labels.accounts` names the accounts). */
  filters?: RuleRunFilters;
  test?: PendingActionRuleTest;
}

/** One row in a bulk confirmation card; `status: 'error'` rows are flagged. */
export interface PendingActionPreviewRow
  extends PendingActionForeignEntry, PendingActionPayeeEdit {
  status: 'ok' | 'error';
  error?: string;
  // Payee display field (batch_actions with a payee operation).
  name?: string | null;
  // Tag display fields (create_tag / update_tag / delete_tag); `name` is the
  // tag's name after the action.
  /** update_tag: the tag's current name, when the edit renames it. */
  previousName?: string;
  /** The colour (#RRGGBB) and icon the action sets: null clears, absent leaves it. */
  tagColor?: string | null;
  tagIcon?: string | null;
  /** delete_tag: how many rows (transactions, split lines, schedules, securities) carry the tag. */
  tagCarriedCount?: number;
  /** delete_tag: the category tax form lines that require the tag (issue #3021); absent for none. */
  tagTaxLineCount?: number;
  // Tax form display fields (`manage_tax_forms`); `name` is the form's or
  // the line's name after the action, `previousName` its name now on a rename.
  /** A line action: the form the line belongs to. */
  taxFormName?: string;
  /** A line's number after the action (null: none); absent when an edit keeps it. */
  taxLineNumber?: string | null;
  /** update_tax_form_line: the number the line has now, when the edit changes it. */
  previousTaxLineNumber?: string | null;
  /** The form's description and jurisdiction the action sets (null clears). */
  taxFormDescription?: string | null;
  taxFormJurisdiction?: string | null;
  /** create_tax_form: the lines created with the form, as "number name". */
  taxFormLines?: string[];
  /** delete_tax_form: the lines deleted with the form. */
  taxFormLineCount?: number;
  /** A deletion: the categories that lose the form or line. */
  taxFormCategoryCount?: number;
  /** A deletion: the retirement plan contribution kinds that lose the form or line. */
  taxFormRetirementKindCount?: number;
  // Category display fields (`manage_categories`); `name` is the category's
  // name after the action, `previousName` its qualified name now on a rename.
  // On an edit a field the action leaves alone is absent; null is a clear.
  /** The parent's qualified name; null for a top-level category. */
  categoryParent?: string | null;
  /** update_category: the parent now, when the edit moves the category. */
  previousCategoryParent?: string | null;
  categoryType?: 'income' | 'expense' | 'transfer';
  previousCategoryType?: 'income' | 'expense' | 'transfer';
  categoryDescription?: string | null;
  categoryColor?: string | null;
  categoryIcon?: string | null;
  categoryAutoSign?: boolean | null;
  /** The category's own group; null takes its parent's. */
  categoryGroup?: string | null;
  /** A cleared group on a subcategory: it takes its parent's. */
  categoryGroupInherited?: boolean;
  /** update_category: subcategories that take the new type with it. */
  categorySubtreeRetyped?: number;
  /** "Mark as"; null takes its parent's (none on a top-level category). */
  categoryBudgetMark?: string | null;
  /** A cleared mark on a subcategory: it takes its parent's. */
  categoryBudgetMarkInherited?: boolean;
  categoryAbbreviation?: string | null;
  categoryTaxInclude?: boolean;
  categoryTaxTreatment?: string | null;
  categoryTaxPercentage?: number | null;
  /** Every tax form line the category is reported on after the action. */
  categoryTaxLines?: CategoryTaxLinePreview[];
  addedCategoryTaxLines?: CategoryTaxLinePreview[];
  removedCategoryTaxLines?: CategoryTaxLinePreview[];
  /** update_category: the tax settings are copied to the subcategories. */
  categoryTaxToDescendants?: boolean;
  /** delete_category: records moved to `categoryReassignTo`. */
  categoryUsageCount?: number;
  /** delete_category: where the records go; null is Uncategorized. */
  categoryReassignTo?: string | null;
  /** update_category_tax_lines: what the card does to the category's link. */
  categoryTaxLineOp?: 'add' | 'update' | 'remove';
  /** update_category_tax_lines: the link's line as "number name"; null for the form alone. */
  taxLineLabel?: string | null;
  /** update_category_tax_lines: the link's copy after the action. */
  taxFormCopy?: string | null;
  /** update_category_tax_lines: the copy it has now, when the edit changes it. */
  previousTaxFormCopy?: string | null;
  /** update_category_tax_lines: the tags the link requires after the action. */
  requiredTagNames?: string[];
  /** update_category_tax_lines: the tags it requires now, when the edit changes them. */
  previousRequiredTagNames?: string[];
  /** update_category_tax_lines: the line's own treatment after the action; null follows the category's (issue #3047). */
  lineTaxTreatment?: TaxTreatment | null;
  lineTaxPercentage?: number | null;
  /** update_category_tax_lines: the treatment it has now, when the edit changes it. */
  previousLineTaxTreatment?: TaxTreatment | null;
  previousLineTaxPercentage?: number | null;
  /** update_category_tax_lines: the payee rule after the action (issue #3044). */
  payeeMode?: 'any' | 'only' | 'except';
  /** update_category_tax_lines: the payees `payeeMode` names, A-Z. */
  payeeNames?: string[];
  /** update_category_tax_lines: the payee rule it has now, when the edit changes it. */
  previousPayeeMode?: 'any' | 'only' | 'except';
  previousPayeeNames?: string[];
  /** Payee website, as the commit would store it. */
  website?: string | null;
  /** Payee contact details, as the commit would store them. */
  address?: string | null;
  email?: string | null;
  phone?: string | null;
  accountName?: string;
  amount?: number;
  currencyCode?: string;
  transactionDate?: string;
  // Transfer row fields (batch_actions with operation === 'create_transfer').
  fromAccountName?: string;
  toAccountName?: string;
  toAmount?: number | null;
  toCurrencyCode?: string | null;
  payeeName?: string | null;
  payeeWillBeCreated?: boolean;
  categoryName?: string | null;
  description?: string | null;
  /**
   * The complete replacement split set for this row, when the edit rewrites a
   * split transaction's categories. Present means `categoryName` is null: the
   * categories are these lines, and the row shows them instead.
   */
  splits?: Array<{
    categoryName: string | null;
    amount: number;
    memo?: string | null;
    tagNames?: string[];
  }>;
  /** Bulk update: tag names the row adds, the new ones among them, and those it removes. */
  tagNames?: string[];
  newTagNames?: string[];
  removeTagNames?: string[];
  /** Bulk update: the tag changes the row makes on existing split lines. */
  splitTagChanges?: PendingActionSplitTagChange[];
  /** True when this bulk update/delete row targets a reconciled transaction. */
  isReconciled?: boolean;
  /** A delete row for a split transfer's receiving leg removes only that line from this split. */
  splitLine?: { payeeName: string | null; transactionDate: string };
  /**
   * What the user's rules will also do to this created row on approval, with a
   * transfer or split they add (display-only; the single card's shape).
   */
  ruleEffects?: PendingActionRuleEffects;
  investmentAction?: InvestmentAction;
  symbol?: string | null;
  securityName?: string | null;
  securityCurrency?: string | null;
  /** update_security: the active state the edit sets; absent leaves it unchanged. */
  isActive?: boolean;
  /** update_security: the type change deletes the GIC's contract terms. */
  deletesTermDeposit?: true;
  quantity?: number | null;
  price?: number | null;
  commission?: number;
  totalAmount?: number;
  cashAccountName?: string | null;
  cashCurrency?: string | null;
  cashAmount?: number | null;
  accruedInterest?: number;
  basisAdjustment?: number;
  costBasisBefore?: number | null;
  costBasisAfter?: number | null;
  bondSeriesCode?: string | null;
  bondRedemptionSplit?: PendingActionRedemptionSplit | null;
  chargeLines?: PendingActionChargeLine[];
  incomeCategoryName?: string | null;
  grossAmount?: number | null;
}

/**
 * A bond redemption's payout split into returned principal and interest, in the
 * security's currency. `outcome`: `filled` (the server set price and accrued
 * interest from it), `matches`, or `differs` (the figures the card shows differ
 * from it by more than rounding).
 */
export interface PendingActionRedemptionSplit {
  principal: number;
  interest: number;
  deduction: number;
  payout: number;
  outcome: 'filled' | 'matches' | 'differs';
}

/**
 * A write action the assistant proposed via a `pending_action` SSE event. The
 * `descriptor` + `signature` are echoed back verbatim to the confirm endpoint;
 * `status` is client-side UI state tracked by the chat store.
 */
export interface PendingAction {
  actionId: string;
  type: AiActionType;
  preview: PendingActionPreview;
  descriptor: Record<string, unknown>;
  signature: string;
  expiresAt: number;
  status: PendingActionStatus;
  resultId?: string;
  /** Number of entities created by a bulk action (set on success). */
  resultCount?: number;
  /** Rows the bulk confirm skipped, by input index (set on success). */
  resultSkipped?: Array<{ index: number; reason: string }>;
  /** run_transaction_rule: what the run changed and left alone (set on success). */
  resultRuleRun?: RuleRunResult;
  errorMessage?: string;
}

export interface ConfirmActionResponse {
  type: AiActionType;
  id: string;
  /** Bulk actions: ids of every created entity. */
  ids?: string[];
  /** Bulk actions: number of entities created. */
  count?: number;
  /** Bulk actions: rows skipped best-effort, by input index. */
  skipped?: Array<{ index: number; reason: string }>;
  /** run_transaction_rule: rows changed, rows left alone and why, and the undo entry. */
  ruleRun?: RuleRunResult;
}

export interface StreamEvent {
  type:
    | 'thinking'
    | 'assistant_text'
    | 'tool_start'
    | 'tool_result'
    | 'chart'
    | 'pending_action'
    | 'content'
    | 'sources'
    | 'done'
    // Relay only: sent first so the client knows its promptId and can pick up a
    // late answer if the stream dies before the agent responds.
    | 'prompt_id'
    | 'error';
  message?: string;
  // Relay only: the id of the prompt this stream is serving (on `prompt_id`).
  promptId?: string;
  name?: string;
  description?: string;
  summary?: string;
  text?: string;
  // Set on `tool_result` when the tool failed (validation error, exception, etc.)
  // The UI uses this to render a red X instead of a green checkmark.
  isError?: boolean;
  // Tool arguments the model passed to the tool. Present on tool_start so
  // the UI can show the user what the model actually queried for.
  input?: Record<string, unknown>;
  sources?: Array<{ type: string; description: string; dateRange?: string }>;
  usage?: { inputTokens: number; outputTokens: number; toolCalls: number };
  // Emitted by the backend when the model calls the render_chart tool with a
  // valid payload. The frontend attaches these to the active assistant
  // message so <ResultChart> can render them with recharts.
  chart?: ChartPayload;
  // Emitted when the model proposes a write action (create/categorize). The
  // frontend attaches it to the assistant message and renders a confirmation
  // card the user must approve before anything is persisted.
  action?: Omit<PendingAction, 'status'>;
}

export interface StreamCallbacks {
  onEvent: (event: StreamEvent) => void;
  onDone?: () => void;
  onError?: (error: Error) => void;
}

// Spending Insights types

export type InsightType = 'anomaly' | 'trend' | 'subscription' | 'budget_pace' | 'seasonal' | 'new_recurring';
export type InsightSeverity = 'info' | 'warning' | 'alert';

export interface AiInsight {
  id: string;
  type: InsightType;
  title: string;
  description: string;
  severity: InsightSeverity;
  data: Record<string, unknown>;
  isDismissed: boolean;
  generatedAt: string;
  expiresAt: string;
  createdAt: string;
}

export interface InsightsListResponse {
  insights: AiInsight[];
  total: number;
  lastGeneratedAt: string | null;
  isGenerating: boolean;
}

export const INSIGHT_TYPE_LABELS: Record<InsightType, string> = {
  anomaly: 'Anomaly',
  trend: 'Trend',
  subscription: 'Subscription',
  budget_pace: 'Budget Pace',
  seasonal: 'Seasonal',
  new_recurring: 'New Recurring',
};

export const INSIGHT_SEVERITY_LABELS: Record<InsightSeverity, string> = {
  info: 'Info',
  warning: 'Warning',
  alert: 'Alert',
};
