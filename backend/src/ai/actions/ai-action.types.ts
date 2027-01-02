/**
 * Types for the AI Assistant human-in-the-loop write actions.
 *
 * When the assistant proposes a write (create a transaction, categorize a
 * transaction, create a payee) the executor runs a dry-run preview and produces
 * a signed action descriptor. The descriptor flows to the browser as a
 * `pending_action` SSE event, the user reviews a confirmation card, and on
 * approval the descriptor is posted back to the confirm endpoint which verifies
 * the signature, re-validates, and performs the real write.
 *
 * The descriptor is the integrity boundary: it carries the validated/resolved
 * fields, the owning `userId`, and an `expiresAt`, all covered by the HMAC
 * signature. The confirm endpoint always re-validates and re-checks ownership;
 * the signature only guarantees the client did not tamper with what the
 * assistant proposed.
 */

import { ContactLookupSource } from "../../payees/lookup/payee-contact-lookup.types";
import type { StatedOptionTerms } from "../../securities/security-option-terms";
import { InvestmentAction } from "../../securities/entities/investment-transaction.entity";
import type {
  InvestmentChargeLineWrite,
  InvestmentChargePreviewLine,
} from "../../securities/investment-tool-charges";
import type {
  RuleEffectsLabels,
  RuleEffectsPreview,
} from "../../transaction-rules/transaction-rules-applier.service";
import type {
  BankRowCard,
  BankRowDecision,
  BankRowExpectation,
} from "../../bank-sync/bank-row-decisions.types";
import type { CategoryType } from "../../categories/category-type.util";
import type {
  BudgetMark,
  TaxTreatment,
} from "../../categories/category-tax.types";
import type { CategoryTaxLineRef } from "../../categories/category-tax-line.types";
import type { RuleAction } from "../../transaction-rules/rule-action.types";
import type { RuleConditionNode } from "../../transaction-rules/rule-condition.types";
import type { RuleDefinitionLabels } from "../../transaction-rules/rule-labels";
import type {
  RuleRunMatchedRow,
  RuleRunScanOrder,
  RuleRunSkippedRow,
} from "../../transaction-rules/rule-run.types";
import type { RuleTrigger } from "../../transaction-rules/rule-trigger.types";
import type {
  ForeignEntryFields,
  ForeignEntryWrite,
} from "../../transactions/foreign-entry-preview";

export type AiActionType =
  | "create_transaction"
  | "categorize_transaction"
  | "create_payee"
  | "update_payee"
  | "delete_payee"
  | "merge_payee"
  | "create_security"
  | "update_security"
  | "delete_security"
  | "create_investment_transaction"
  | "create_transactions"
  | "create_investment_transactions"
  | "update_transaction"
  | "delete_transaction"
  | "delete_cash_leg_splits"
  | "update_investment_transaction"
  | "delete_investment_transaction"
  | "create_transfer"
  | "update_transfer"
  | "batch_actions"
  | "create_transaction_rule"
  | "update_transaction_rule"
  | "delete_transaction_rule"
  | "run_transaction_rule"
  | "create_tag"
  | "update_tag"
  | "delete_tag"
  | "create_tax_form"
  | "update_tax_form"
  | "delete_tax_form"
  | "create_tax_form_line"
  | "update_tax_form_line"
  | "delete_tax_form_line"
  | "create_category"
  | "update_category"
  | "delete_category"
  | "update_category_tax_lines"
  | "decide_bank_row";

export const AI_ACTION_TYPES: AiActionType[] = [
  "create_transaction",
  "categorize_transaction",
  "create_payee",
  "update_payee",
  "delete_payee",
  "merge_payee",
  "create_security",
  "update_security",
  "delete_security",
  "create_investment_transaction",
  "create_transactions",
  "create_investment_transactions",
  "update_transaction",
  "delete_transaction",
  "delete_cash_leg_splits",
  "update_investment_transaction",
  "delete_investment_transaction",
  "create_transfer",
  "update_transfer",
  "batch_actions",
  "create_transaction_rule",
  "update_transaction_rule",
  "delete_transaction_rule",
  "run_transaction_rule",
  "create_tag",
  "update_tag",
  "delete_tag",
  "create_tax_form",
  "update_tax_form",
  "delete_tax_form",
  "create_tax_form_line",
  "update_tax_form_line",
  "delete_tax_form_line",
  "create_category",
  "update_category",
  "delete_category",
  "update_category_tax_lines",
  "decide_bank_row",
];

/**
 * Largest batch a single bulk action may carry. Tool-call arguments count
 * against the provider output-token budget (Anthropic completes tool use with a
 * bounded `max_tokens`), so the parsed table is capped here, in the bulk tool's
 * Zod schema, and again defensively at confirm time.
 */
export const MAX_BULK_ACTION_ROWS = 25;

/** How a multi-item transaction write is confirmed. */
export type ApprovalMode = "bulk" | "individual";

/**
 * Smallest batch size that defaults to a single bulk confirmation card. Below
 * this, a multi-item transaction batch is confirmed one card per item so small
 * batches stay easy to review; at or above it the batch collapses to one bulk
 * card. The user can still force per-item review at any size by asking for
 * "individual".
 */
export const BULK_APPROVAL_THRESHOLD = 6;

/**
 * Resolve the effective approval mode for a batch of `count` transaction items.
 * An explicit "individual" request is always honoured (per-item review is
 * available at any size). Otherwise the batch only switches to bulk once it
 * reaches BULK_APPROVAL_THRESHOLD items; smaller batches stay per-item.
 */
export function resolveApprovalMode(
  requested: ApprovalMode | undefined,
  count: number,
): ApprovalMode {
  if (requested === "individual") return "individual";
  return count >= BULK_APPROVAL_THRESHOLD ? "bulk" : "individual";
}

/** Fields common to every signed descriptor. */
interface BaseDescriptor {
  type: AiActionType;
  /** Owner the descriptor was minted for; checked against the JWT on confirm. */
  userId: string;
  /** Unique id for correlation, anti-replay, and UI keying. */
  actionId: string;
  /** Epoch ms after which the descriptor is no longer accepted. */
  expiresAt: number;
}

/**
 * The descriptor fields the builder mints FRESH on every build -- a random
 * `actionId` and a clock-derived `expiresAt`. Everything else in a descriptor
 * describes the change and is the same whenever the same change is re-derived.
 *
 * The list exists because the MCP multi round-trip confirmation fingerprints
 * the action a user approved and re-checks it on the round that writes
 * (`backend/src/mcp/mcp-confirm.ts`). Those two rounds are two separate tool
 * calls, so they build two descriptors; hashing these fields would make the
 * fingerprint differ every time and refuse every confirmed write. It is
 * declared here, beside the descriptor, rather than restated as a literal in
 * the consumer -- and `AiActionEnvelope` below is what makes the compiler
 * check it: a new per-build field cannot be minted without joining the list.
 */
export const AI_ACTION_ENVELOPE_FIELDS = ["actionId", "expiresAt"] as const;

export type AiActionEnvelopeField = (typeof AI_ACTION_ENVELOPE_FIELDS)[number];

/** Exactly the fields `AI_ACTION_ENVELOPE_FIELDS` names, typed from the descriptor. */
export type AiActionEnvelope = Pick<BaseDescriptor, AiActionEnvelopeField>;

/**
 * One resolved category-split line carried on a create/update transaction
 * descriptor. Ids are resolved at preview time and covered by the signature.
 * Category splits only: the AI tool does not expose transfer/investment splits.
 */
export interface SplitRowDescriptor {
  categoryId: string;
  amount: number;
  memo: string | null;
  /**
   * The tags this line keeps from the existing line it continues when a split
   * set is replaced (`carrySplitTags`); absent when it keeps none.
   */
  tagIds?: string[];
}

/**
 * The tag change an edit makes on ONE existing split line, signed with the rest
 * of the card: the names it adds (created by the write when the user has none)
 * and the carried tags it removes. A transfer line's counterpart leg gets the
 * same change, as the line's tags are shown on both.
 */
export interface SplitTagChangeDescriptor {
  splitId: string;
  tagNames?: string[];
  removeTagIds?: string[];
}

/**
 * A category-split line resolved at preview time: carries both the id (for the
 * signed descriptor) and the display name (for the confirmation card). Produced
 * by the shared prep service and consumed by the action builder.
 */
export interface ResolvedSplitLine extends SplitRowDescriptor {
  categoryName: string;
  /** The names of `tagIds`, for the card. */
  tagNames?: string[];
  /** `"ai"` when the AI chose the category: shown on the card, never signed (see `toSplitRowDescriptor`). */
  categorySource?: "ai";
}

/**
 * Map resolved/signed split lines to the `CreateTransactionSplitDto` shape
 * `TransactionsService.create`/`update` accept inside their DTO. Written once
 * for both confirm-time executors (AI Assistant and MCP): the splits must ride
 * in the SAME DTO as the scalar fields so the whole edit commits in one
 * transaction under one row lock -- a follow-up `updateSplits` call would
 * commit separately and a failure between the two would strand the parent
 * amount against the old lines.
 */
export function toSplitDtoRows(splits: readonly SplitRowDescriptor[]): {
  categoryId: string;
  amount: number;
  memo: string | undefined;
  tagIds?: string[];
}[] {
  return splits.map((s) => ({
    categoryId: s.categoryId,
    amount: s.amount,
    memo: s.memo ?? undefined,
    ...(s.tagIds?.length ? { tagIds: [...s.tagIds] } : {}),
  }));
}

/**
 * Strip a resolved split line down to the signed-descriptor shape (ids only).
 * Lives here beside {@link toSplitDtoRows} rather than in the action builder,
 * because the shared prep service builds batch rows too and a second copy is
 * how the two shapes drift apart.
 */
export function toSplitRowDescriptor(
  line: ResolvedSplitLine,
): SplitRowDescriptor {
  return {
    categoryId: line.categoryId,
    amount: line.amount,
    memo: line.memo,
    ...(line.tagIds?.length ? { tagIds: [...line.tagIds] } : {}),
  };
}

/** Map a resolved split line to its display-only confirmation-card shape. */
export function toSplitPreview(line: ResolvedSplitLine): AiActionSplitPreview {
  return {
    categoryName: line.categoryName,
    amount: line.amount,
    memo: line.memo,
    ...(line.categorySource === "ai" ? { categorySource: "ai" as const } : {}),
    ...(line.tagNames?.length ? { tagNames: [...line.tagNames] } : {}),
  };
}

/**
 * One chat/MCP-supplied file to persist as a transaction attachment when the
 * action is confirmed. The bytes themselves never travel in the descriptor:
 * they are parked server-side in the RelayAttachmentStore under
 * `attachmentRefId`, and `sha256` binds those parked bytes into the signature
 * so confirm can verify it is attaching exactly what was previewed.
 */
export interface AttachmentRefDescriptor {
  attachmentRefId: string;
  filename: string;
  contentType: string;
  byteSize: number;
  sha256: string;
}

/**
 * A create or edit descriptor's foreign-currency entry (`ForeignEntryWrite`):
 * present only when the row is entered in another currency, or when an edit
 * changes or clears (`originalCurrencyCode: null`) that entry. Signed with the
 * rest, so a client cannot change a rate the card did not show.
 */
export interface CreateTransactionDescriptor
  extends BaseDescriptor, ForeignEntryWrite {
  type: "create_transaction";
  accountId: string;
  amount: number;
  transactionDate: string;
  /** Existing payee the name resolved to, or null to record a free-text name. */
  payeeId: string | null;
  payeeName: string | null;
  /**
   * When true and payeeId is null, the confirm step creates a payee from
   * payeeName and links the transaction to it; when false the name is stored as
   * free text. Always false when payeeId is set or no payee name was given.
   */
  createPayee: boolean;
  categoryId: string | null;
  description: string | null;
  currencyCode: string;
  /**
   * When present, the transaction is created as a split across these category
   * lines (their amounts sum to `amount`) and `categoryId` is ignored.
   */
  splits?: SplitRowDescriptor[];
  /** Files to persist as transaction attachments after the create commits. */
  attachments?: AttachmentRefDescriptor[];
}

export interface CategorizeTransactionDescriptor extends BaseDescriptor {
  type: "categorize_transaction";
  transactionId: string;
  categoryId: string;
}

export interface CreatePayeeDescriptor extends BaseDescriptor {
  type: "create_payee";
  name: string;
  defaultCategoryId: string | null;
  /** Normalised at preview time; absent means the request set no address. */
  website?: string | null;
  /** Contact fields, same contract as {@link website} above. */
  address?: string | null;
  email?: string | null;
  phone?: string | null;
  /**
   * Present when the preview already ran a contact lookup for this payee.
   * The commit stores it as the row's provenance instead of looking up
   * again, so the card and the stored row agree. `source` is null when the
   * lookup answered but found nothing.
   */
  contactLookup?: PayeeContactLookupStamp;
}

/** Serialisable copy of the provenance a contact lookup leaves on a payee. */
export interface PayeeContactLookupStamp {
  source: ContactLookupSource | null;
  /** ISO-8601 -- the descriptor is signed JSON. */
  attemptedAt: string;
}

/**
 * Edit an existing payee. Carries the resulting state (name + default category)
 * so confirm applies an idempotent overwrite of the identified payee.
 */
export interface UpdatePayeeDescriptor extends BaseDescriptor {
  type: "update_payee";
  payeeId: string;
  name: string;
  defaultCategoryId: string | null;
  /** Absent leaves the stored address alone; null clears it. */
  website?: string | null;
  /** Contact fields, same contract as {@link website} above. */
  address?: string | null;
  email?: string | null;
  phone?: string | null;
  /** Alias edit fields; see {@link PayeeAliasEditFields}. */
  addAliases?: string[];
  removeAliasIds?: string[];
  applyCategoryToTransactions?: "uncategorized";
}

/**
 * The alias edit and backfill a payee edit card carries (`manage_payees`
 * update): alias texts to add, the payee's own alias rows to remove (ids, so
 * the commit removes exactly what the card named), and whether the resulting
 * default category is applied to the payee's uncategorized rows. Each is
 * absent when the edit says nothing about it.
 */
export type PayeeAliasEditFields = Pick<
  UpdatePayeeDescriptor,
  "addAliases" | "removeAliasIds" | "applyCategoryToTransactions"
>;

/**
 * Merge one payee into another (`POST /payees/merge`): every reference moves
 * to the target and the source is deleted. Confirm re-checks ownership of
 * both and refuses a source already gone.
 */
export interface MergePayeeDescriptor extends BaseDescriptor {
  type: "merge_payee";
  sourcePayeeId: string;
  targetPayeeId: string;
  addAsAlias: boolean;
}

/** Delete an existing payee (identified only; confirm re-checks ownership). */
export interface DeletePayeeDescriptor extends BaseDescriptor {
  type: "delete_payee";
  payeeId: string;
}

/** Create a tag (`manage_tags`); confirm refuses a name the user already has. */
export interface CreateTagDescriptor extends BaseDescriptor {
  type: "create_tag";
  name: string;
  color: string | null;
  icon: string | null;
}

/**
 * Edit a tag. Only the fields the edit changes are present: an absent field is
 * left as it is, a null colour or icon clears it.
 */
export interface UpdateTagDescriptor extends BaseDescriptor {
  type: "update_tag";
  tagId: string;
  name?: string;
  color?: string | null;
  icon?: string | null;
}

/** Delete a tag; its links to transactions and split lines go with it. */
export interface DeleteTagDescriptor extends BaseDescriptor {
  type: "delete_tag";
  tagId: string;
}

/**
 * Create a tax form (`manage_tax_forms`), with the lines it is created with, in
 * one transaction; confirm refuses a name the user already has.
 */
export interface CreateTaxFormDescriptor extends BaseDescriptor {
  type: "create_tax_form";
  name: string;
  description: string | null;
  jurisdiction: string | null;
  lines: { name: string; lineNumber: string | null }[];
}

/**
 * Edit a tax form. Only the fields the edit changes are present: an absent
 * field is left as it is, a null description or jurisdiction clears it.
 */
export interface UpdateTaxFormDescriptor extends BaseDescriptor {
  type: "update_tax_form";
  taxFormId: string;
  name?: string;
  description?: string | null;
  jurisdiction?: string | null;
}

/**
 * Delete a tax form and its lines. `expectedCategoryCount` is how many
 * categories the card showed losing the form, `expectedRetirementKindCount`
 * how many retirement plan contribution kinds: confirm clears at most that
 * many of each and refuses (409), deleting nothing, when more name it by then.
 */
export interface DeleteTaxFormDescriptor extends BaseDescriptor {
  type: "delete_tax_form";
  taxFormId: string;
  expectedCategoryCount: number;
  /** Absent on a card signed before kinds were counted: read as 0. */
  expectedRetirementKindCount?: number;
}

/** Add a line to a tax form; confirm refuses a number and name the form has. */
export interface CreateTaxFormLineDescriptor extends BaseDescriptor {
  type: "create_tax_form_line";
  taxFormId: string;
  name: string;
  lineNumber: string | null;
}

/** Edit a line: only what changes is present; a null number clears it. */
export interface UpdateTaxFormLineDescriptor extends BaseDescriptor {
  type: "update_tax_form_line";
  taxFormId: string;
  lineId: string;
  name?: string;
  lineNumber?: string | null;
}

/**
 * Delete a line, clearing it from at most the categories and retirement plan
 * contribution kinds the card counted.
 */
export interface DeleteTaxFormLineDescriptor extends BaseDescriptor {
  type: "delete_tax_form_line";
  taxFormId: string;
  lineId: string;
  expectedCategoryCount: number;
  /** Absent on a card signed before kinds were counted: read as 0. */
  expectedRetirementKindCount?: number;
}

export interface CreateSecurityDescriptor extends BaseDescriptor {
  type: "create_security";
  /** Ticker symbol resolved by the quote-provider lookup. */
  symbol: string;
  name: string;
  /** Constrained to the known security-type list, or null when unclassified. */
  securityType: string | null;
  /** Constrained to the known exchange list, or null when not exchange-listed. */
  exchange: string | null;
  currencyCode: string;
  isFavourite: boolean;
  /** Per-security quote-source override carried from the lookup; null = user default. */
  quoteProvider: "yahoo" | "msn" | "lse" | "deutsche_boerse" | null;
  msnInstrumentId: string | null;
  /** The ISIN the lookup returned; absent when the provider gave none. */
  isin?: string;
  /** The option terms the create states, the underlying as an id; absent when none. */
  optionTerms?: StatedOptionTerms;
}

/**
 * Edit an existing security's classification/display fields. Carries the
 * resulting state so confirm applies an idempotent overwrite of the identified
 * security.
 */
export interface UpdateSecurityDescriptor extends BaseDescriptor {
  type: "update_security";
  securityId: string;
  securityType: string | null;
  exchange: string | null;
  currencyCode: string;
  isFavourite: boolean;
  /** The active state the edit sets; absent leaves it unchanged. */
  isActive?: boolean;
  /** Manual country allocation (decimal 0-1 weights) resolved at preview time. */
  countryWeightings: { name: string; weight: number }[] | null;
  /** Manual asset-class allocation (decimal 0-1 weights) resolved at preview time. */
  assetWeightings: { name: string; weight: number }[] | null;
  /** The option terms the edit states, the underlying as an id; absent when none. */
  optionTerms?: StatedOptionTerms;
}

/** Delete an existing security (identified only; confirm re-checks ownership). */
export interface DeleteSecurityDescriptor extends BaseDescriptor {
  type: "delete_security";
  securityId: string;
}

/**
 * What a bond redemption pays, split into returned principal and interest
 * (`BondHoldingsService.redemptionSplit`), in the security's currency, for a
 * confirmation card. `outcome` says where the row's price and accrued interest
 * came from: `filled` (the server set them from the split), `matches` (the
 * caller's own agree with it) or `differs` (the caller's own were kept and
 * differ from the split by more than rounding: the card warns).
 */
export interface BondRedemptionSplitPreview {
  principal: number;
  interest: number;
  deduction: number;
  payout: number;
  outcome: "filled" | "matches" | "differs";
}

export interface CreateInvestmentTransactionDescriptor extends BaseDescriptor {
  type: "create_investment_transaction";
  accountId: string;
  action: InvestmentAction;
  transactionDate: string;
  /** Resolved security (matched by symbol or name); null for cash-only actions. */
  securityId: string | null;
  /** Explicit cash account override, or null to use the brokerage's cash sleeve. */
  fundingAccountId: string | null;
  /** EXERCISE and ASSIGNMENT: the account the stock trade settles in, when the card named one. */
  settlementAccountId?: string;
  quantity: number | null;
  price: number | null;
  commission: number;
  /** ADJUST_COST_BASIS only: the signed change the card showed, in the security's currency. */
  basisAdjustment?: number;
  /** The statement's figure that change was worked out from; the commit refuses if they no longer agree. */
  targetCostBasis?: number;
  /** REDEEM only: the interest the card showed, written as the linked INTEREST row. */
  accruedInterest: number;
  /** Resolved at preview time so confirm persists the rate the user approved. */
  exchangeRate: number;
  description: string | null;
  /** The bond series resolved at preview time (INV-BOND-007); null for a non-bond. */
  bondInstrumentId: string | null;
  /**
   * The charge lines the commit writes, in order, present only when the
   * request stated them (`investmentChargeWriteFields`); absent, the commit
   * resolves `commission` against the row's lines as the preview did
   * (docs/specs/investment-charges.md section 7.2). Categories are ids of the
   * caller's own Expense categories, checked again by the commit.
   */
  charges?: InvestmentChargeLineWrite[];
  /** The Income category the commit sets (null clears it), present only when the request named one. */
  incomeCategoryId?: string | null;
  /**
   * The `email_trade` AI review request this creation answers. Not part of the
   * transaction (nothing on it reads the id) and not an envelope field: it is
   * signed with the rest, so a client cannot point an approval at another
   * request, and confirm marks that request applied in the transaction that
   * writes the row.
   */
  aiReviewRequestId?: string;
  /**
   * The executed total the card showed, for a card that answers an
   * `email_trade` request: signed with the rest and stored as given, never
   * re-derived from the price (INV-TRADE-001). Absent on every other card.
   */
  totalAmount?: number;
  /**
   * The scheduled bill or deposit this trade pays. When set (with
   * `scheduledDueDate`, the occurrence the card was built for), confirm posts
   * that occurrence with the figures above instead of creating a second row, so
   * the schedule is marked paid and advances. Signed with the rest.
   */
  scheduledTransactionId?: string;
  scheduledDueDate?: string;
}

/**
 * One resolved cash-transaction row inside a bulk `create_transactions` action.
 * Identical to the singular `CreateTransactionDescriptor` minus the per-action
 * envelope (the batch shares one `actionId`/`expiresAt`/`userId`/signature).
 */
export interface TransactionRowDescriptor extends ForeignEntryWrite {
  accountId: string;
  amount: number;
  transactionDate: string;
  payeeId: string | null;
  payeeName: string | null;
  createPayee: boolean;
  categoryId: string | null;
  description: string | null;
  currencyCode: string;
  /** Category split lines, signed with the row; a split row has `categoryId: null`. */
  splits?: SplitRowDescriptor[];
}

export interface CreateTransactionsDescriptor extends BaseDescriptor {
  type: "create_transactions";
  /** Order is load-bearing: it is covered by the signature and preserved on confirm. */
  rows: TransactionRowDescriptor[];
}

/**
 * One resolved investment-transaction row inside a bulk
 * `create_investment_transactions` action. Mirrors the singular
 * `CreateInvestmentTransactionDescriptor` minus the envelope.
 */
export interface InvestmentTransactionRowDescriptor {
  accountId: string;
  action: InvestmentAction;
  transactionDate: string;
  securityId: string | null;
  fundingAccountId: string | null;
  /** EXERCISE and ASSIGNMENT: the account the stock trade settles in, when the card named one. */
  settlementAccountId?: string;
  quantity: number | null;
  price: number | null;
  commission: number;
  /** ADJUST_COST_BASIS only: the signed change the card showed, in the security's currency. */
  basisAdjustment?: number;
  /** The statement's figure that change was worked out from; the commit refuses if they no longer agree. */
  targetCostBasis?: number;
  /** REDEEM only: the interest the card showed, written as the linked INTEREST row. */
  accruedInterest: number;
  exchangeRate: number;
  description: string | null;
  bondInstrumentId: string | null;
  /**
   * The charge lines the commit writes, in order, present only when the
   * request stated them (`investmentChargeWriteFields`); absent, the commit
   * resolves `commission` against the row's lines as the preview did
   * (docs/specs/investment-charges.md section 7.2). Categories are ids of the
   * caller's own Expense categories, checked again by the commit.
   */
  charges?: InvestmentChargeLineWrite[];
  /** The Income category the commit sets (null clears it), present only when the request named one. */
  incomeCategoryId?: string | null;
}

export interface CreateInvestmentTransactionsDescriptor extends BaseDescriptor {
  type: "create_investment_transactions";
  /** Order is load-bearing: it is covered by the signature and preserved on confirm. */
  rows: InvestmentTransactionRowDescriptor[];
}

/**
 * Edit an existing transaction. Carries the full resulting state (every field
 * as it will be persisted), so confirm applies an idempotent overwrite of the
 * identified transaction -- mirroring `CreateTransactionDescriptor` plus the id.
 */
export interface UpdateTransactionDescriptor
  extends BaseDescriptor, ForeignEntryWrite {
  type: "update_transaction";
  transactionId: string;
  accountId: string;
  amount: number;
  transactionDate: string;
  payeeId: string | null;
  payeeName: string | null;
  createPayee: boolean;
  categoryId: string | null;
  description: string | null;
  currencyCode: string;
  /**
   * When present, confirm replaces the transaction's split set with these
   * category lines (their amounts sum to `amount`); `categoryId` is ignored.
   */
  splits?: SplitRowDescriptor[];
  /** Files to persist as transaction attachments after the update commits. */
  attachments?: AttachmentRefDescriptor[];
  /**
   * Tag names this edit ADDS to the transaction (the tags it carries stay): the
   * user's tag of that name, created by the write's own transaction when there is
   * none. Signed with the rest, so a client cannot add a tag the card did not show.
   */
  tagNames?: string[];
  /**
   * Tag ids this edit REMOVES from the transaction (its other tags stay).
   * Signed with the rest, so a client cannot remove a tag the card did not show.
   */
  removeTagIds?: string[];
  /**
   * Tag changes on existing split lines, by `splitId` (the lines stay; only
   * their tags change). Signed with the rest, like the transaction's own.
   */
  splitTagChanges?: SplitTagChangeDescriptor[];
  /**
   * The edit changes the tags and nothing else: confirm writes only the tags,
   * never the snapshot above over an edit made since the card was built.
   */
  tagsOnly?: true;
  /**
   * The row's revision the card was built from (`UpdateTransactionPreview.revision`).
   * The commit refuses (409) when the row's revision differs, under the row
   * lock, so approving never reverts a later edit. Absent (cards signed before
   * this field, and `tagsOnly` cards, which write no field) means no check.
   */
  expectedRevision?: string | null;
  /**
   * The reference number ("Ref #") this edit sets; absent: left as it is.
   * Signed with the rest, so a client cannot set one the card did not show.
   */
  referenceNumber?: string;
  /**
   * The AI review request this edit answers. Not part of the change (nothing on
   * the transaction reads it) and not an envelope field: it is signed with the
   * rest, so a client cannot point an approval at another request, and confirm
   * marks that request applied in the transaction that writes the edit.
   */
  aiReviewRequestId?: string;
}

/** Delete an existing transaction (identified only; confirm re-checks ownership). */
export interface DeleteTransactionDescriptor extends BaseDescriptor {
  type: "delete_transaction";
  transactionId: string;
}

/**
 * Un-split an investment's cash side (TransactionsService.
 * unsplitInvestmentCashLeg): its split lines go, each transfer line's leg in
 * the other account with them. A `delete_*` type on purpose, since it removes
 * rows, so an MCP round with no human answer is refused (INV-MCP-005).
 */
export interface DeleteCashLegSplitsDescriptor extends BaseDescriptor {
  type: "delete_cash_leg_splits";
  transactionId: string;
  /** The row's revision the card was built on; the commit refuses another. */
  expectedRevision: string | null;
}

/**
 * Edit an existing investment transaction. Carries the full resolved resulting
 * state (mirroring `CreateInvestmentTransactionDescriptor`) plus the id.
 */
export interface UpdateInvestmentTransactionDescriptor extends BaseDescriptor {
  type: "update_investment_transaction";
  transactionId: string;
  accountId: string;
  action: InvestmentAction;
  transactionDate: string;
  securityId: string | null;
  fundingAccountId: string | null;
  quantity: number | null;
  price: number | null;
  commission: number;
  /** ADJUST_COST_BASIS only: the signed change the card showed, in the security's currency. */
  basisAdjustment?: number;
  /** The statement's figure that change was worked out from; the commit refuses if they no longer agree. */
  targetCostBasis?: number;
  /** REDEEM only: the interest the card showed, written as the linked INTEREST row. */
  accruedInterest: number;
  exchangeRate: number;
  description: string | null;
  bondInstrumentId: string | null;
  /**
   * The charge lines the commit writes, in order, present only when the
   * request stated them (`investmentChargeWriteFields`); absent, the commit
   * resolves `commission` against the row's lines as the preview did
   * (docs/specs/investment-charges.md section 7.2). Categories are ids of the
   * caller's own Expense categories, checked again by the commit.
   */
  charges?: InvestmentChargeLineWrite[];
  /** The Income category the commit sets (null clears it), present only when the request named one. */
  incomeCategoryId?: string | null;
}

/** Delete an existing investment transaction. */
export interface DeleteInvestmentTransactionDescriptor extends BaseDescriptor {
  type: "delete_investment_transaction";
  transactionId: string;
}

/**
 * Create a transfer between two of the user's own accounts. Carries the full
 * resolved resulting state of both legs so confirm reproduces it exactly. The
 * `from` leg is debited `amount` and the `to` leg is credited `toAmount`
 * (equal to `amount` for same-currency transfers).
 */
export interface CreateTransferDescriptor extends BaseDescriptor {
  type: "create_transfer";
  fromAccountId: string;
  toAccountId: string;
  amount: number;
  transactionDate: string;
  fromCurrencyCode: string;
  toCurrencyCode: string;
  exchangeRate: number;
  toAmount: number;
  description: string | null;
  /** Existing payee the custom label resolved to, or null for free text. */
  payeeId: string | null;
  payeeName: string | null;
  /** When true and payeeId is null, confirm creates a payee from payeeName. */
  createPayee: boolean;
  /** Optional spending category applied to both transfer legs (null = none). */
  categoryId: string | null;
}

/** Edit an existing transfer (both linked legs). */
export interface UpdateTransferDescriptor extends BaseDescriptor {
  type: "update_transfer";
  transactionId: string;
  fromAccountId: string;
  toAccountId: string;
  amount: number;
  transactionDate: string;
  /**
   * The rate the transfer holds after the edit, as the preview resolved it.
   * `null` when a cross-currency transfer holds no rate and the edit does not
   * give it one: the commit sends no rate (`updateTransferCommitArgs`), so the
   * settlement and both amounts stay as they are. Never 1 standing in for it.
   */
  exchangeRate: number | null;
  toAmount: number;
  description: string | null;
  payeeId: string | null;
  payeeName: string | null;
  createPayee: boolean;
  /**
   * Optional spending category applied to both transfer legs (null = none).
   * Carries the existing category when an edit leaves it unchanged so the
   * confirm step re-applies it idempotently.
   */
  categoryId: string | null;
  /** Tag names this edit ADDS to both legs (created when missing); the legs' other tags stay. */
  tagNames?: string[];
  /** Tag ids this edit REMOVES from both legs. */
  removeTagIds?: string[];
  /** The edit changes the tags and nothing else (as on update_transaction). */
  tagsOnly?: true;
}

/**
 * One resolved row inside a generic `batch_actions` envelope. The row carries
 * the same resolved fields the matching singular descriptor would, minus the
 * per-action envelope (the batch shares one actionId/expiresAt/userId/signature).
 */
export interface BatchUpdateTransactionRow extends ForeignEntryWrite {
  transactionId: string;
  accountId: string;
  amount: number;
  transactionDate: string;
  payeeId: string | null;
  payeeName: string | null;
  createPayee: boolean;
  categoryId: string | null;
  description: string | null;
  currencyCode: string;
  /**
   * The COMPLETE replacement split set for this row, when the edit changes a
   * split transaction's categories. Present means `categoryId` is null and the
   * categories live here -- the same relationship the singular descriptor has,
   * carried per row so several split transactions can be edited under one
   * confirmation.
   *
   * Rows without it are ordinary parent-field edits, unchanged.
   */
  splits?: SplitRowDescriptor[];
  /** Tag names this row ADDS (created when missing), as on the singular descriptor. */
  tagNames?: string[];
  /** Tag ids this row REMOVES, as on the singular descriptor. */
  removeTagIds?: string[];
  /** Tag changes on existing split lines, as on the singular descriptor. */
  splitTagChanges?: SplitTagChangeDescriptor[];
  /** The row changes the tags and nothing else, as on the singular descriptor. */
  tagsOnly?: true;
  /**
   * The row's revision the card was built from (`UpdateTransactionPreview.revision`).
   * The commit refuses (409) when the row's revision differs, under the row
   * lock, so approving never reverts a later edit. Absent (cards signed before
   * this field, and `tagsOnly` cards, which write no field) means no check.
   */
  expectedRevision?: string | null;
}

export interface BatchDeleteTransactionRow {
  transactionId: string;
}

export interface BatchCreateTransferRow {
  fromAccountId: string;
  toAccountId: string;
  amount: number;
  transactionDate: string;
  fromCurrencyCode: string;
  toCurrencyCode: string;
  exchangeRate: number;
  toAmount: number;
  description: string | null;
  payeeId: string | null;
  payeeName: string | null;
  createPayee: boolean;
  /** Optional spending category applied to both transfer legs (null = none). */
  categoryId: string | null;
}

/**
 * One resolved investment-transaction edit inside a generic `batch_actions`
 * envelope (operation `update_investment`). Carries the full resolved resulting
 * state -- exactly what the singular `UpdateInvestmentTransactionDescriptor`
 * holds minus the per-action envelope -- so confirm applies an idempotent
 * overwrite of the identified transaction.
 */
export interface BatchUpdateInvestmentTransactionRow {
  transactionId: string;
  accountId: string;
  action: InvestmentAction;
  transactionDate: string;
  securityId: string | null;
  fundingAccountId: string | null;
  quantity: number | null;
  price: number | null;
  commission: number;
  /** ADJUST_COST_BASIS only: the signed change the card showed, in the security's currency. */
  basisAdjustment?: number;
  /** The statement's figure that change was worked out from; the commit refuses if they no longer agree. */
  targetCostBasis?: number;
  /** REDEEM only; applied through the linked INTEREST companion. */
  accruedInterest: number;
  exchangeRate: number;
  description: string | null;
  bondInstrumentId: string | null;
  /**
   * The charge lines the commit writes, in order, present only when the
   * request stated them (`investmentChargeWriteFields`); absent, the commit
   * resolves `commission` against the row's lines as the preview did
   * (docs/specs/investment-charges.md section 7.2). Categories are ids of the
   * caller's own Expense categories, checked again by the commit.
   */
  charges?: InvestmentChargeLineWrite[];
  /** The Income category the commit sets (null clears it), present only when the request named one. */
  incomeCategoryId?: string | null;
}

/** One investment-transaction deletion inside a `batch_actions` envelope. */
export interface BatchDeleteInvestmentTransactionRow {
  transactionId: string;
}

/** One resolved new payee inside a `batch_actions` envelope (operation `create_payee`). */
export interface BatchCreatePayeeRow {
  name: string;
  defaultCategoryId: string | null;
  website?: string | null;
  address?: string | null;
  email?: string | null;
  phone?: string | null;
}

/** One resolved payee edit inside a `batch_actions` envelope (operation `update_payee`). */
export interface BatchUpdatePayeeRow extends PayeeAliasEditFields {
  payeeId: string;
  name: string;
  defaultCategoryId: string | null;
  website?: string | null;
  address?: string | null;
  email?: string | null;
  phone?: string | null;
}

/** One payee merge inside a `batch_actions` envelope (operation `merge_payee`). */
export type BatchMergePayeeRow = Omit<
  MergePayeeDescriptor,
  keyof BaseDescriptor
>;

/** One payee deletion inside a `batch_actions` envelope (operation `delete_payee`). */
export interface BatchDeletePayeeRow {
  payeeId: string;
}

/** One new tag inside a `batch_actions` envelope (operation `create_tag`). */
export type BatchCreateTagRow = Omit<CreateTagDescriptor, keyof BaseDescriptor>;

/** One tag edit inside a `batch_actions` envelope (operation `update_tag`). */
export type BatchUpdateTagRow = Omit<UpdateTagDescriptor, keyof BaseDescriptor>;

/** One tag deletion inside a `batch_actions` envelope (operation `delete_tag`). */
export type BatchDeleteTagRow = Omit<DeleteTagDescriptor, keyof BaseDescriptor>;

/**
 * Replace a category's tax form lines (`manage_category_tax_lines`, issue
 * #3021): one link added, edited (its copy or the tags it requires) or
 * removed, signed as the whole list it leaves. `expectedTaxLines` is the list
 * the card read; confirm refuses, writing nothing, when the stored list is no
 * longer that one (`CategoriesService.update`).
 */
export interface UpdateCategoryTaxLinesDescriptor extends BaseDescriptor {
  type: "update_category_tax_lines";
  categoryId: string;
  expectedTaxLines: CategoryTaxLineRef[];
  taxLines: CategoryTaxLineRef[];
}

/**
 * What to do with a bank row that looks like a transaction already entered
 * (docs/specs/bank-sync-assistant-matches.md section 5). Only ever built from a
 * stored proposal; `expected` is what the card showed, and the write refuses
 * when any of it changed.
 */
export interface DecideBankRowDescriptor extends BaseDescriptor {
  type: "decide_bank_row";
  aiReviewRequestId: string;
  waitingRowId: string;
  /** The transaction the bank row looks like. */
  transactionId: string;
  decision: BankRowDecision;
  expected: BankRowExpectation;
}

/** The tax form descriptors (`manage_tax_forms`), one card each. */
export type TaxFormDescriptor =
  | CreateTaxFormDescriptor
  | UpdateTaxFormDescriptor
  | DeleteTaxFormDescriptor
  | CreateTaxFormLineDescriptor
  | UpdateTaxFormLineDescriptor
  | DeleteTaxFormLineDescriptor;

/** A tax form action type: a descriptor's `type` and a batch's `operation`. */
export type TaxFormActionType = TaxFormDescriptor["type"];

/** The six tax form action types (`manage_tax_forms`). */
export const TAX_FORM_ACTION_TYPES: readonly TaxFormActionType[] = [
  "create_tax_form",
  "update_tax_form",
  "delete_tax_form",
  "create_tax_form_line",
  "update_tax_form_line",
  "delete_tax_form_line",
];

export function isTaxFormActionType(
  type: string | undefined,
): type is TaxFormActionType {
  return (TAX_FORM_ACTION_TYPES as readonly string[]).includes(type ?? "");
}

/**
 * One tax form or line write inside a `batch_actions` envelope: its
 * descriptor without the envelope, per member (`TaxFormDescriptor` distributes).
 */
export type BatchTaxFormRow<D extends TaxFormDescriptor = TaxFormDescriptor> =
  D extends unknown ? Omit<D, keyof BaseDescriptor> : never;

/**
 * Create a category (`manage_categories`) with every attribute the Categories
 * page sets, ids resolved from the names the model gave. Confirm commits
 * through `CategoriesService.create`, which checks them all again.
 */
export interface CreateCategoryDescriptor extends BaseDescriptor {
  type: "create_category";
  name: string;
  parentId: string | null;
  categoryType: CategoryType;
  description: string | null;
  color: string | null;
  icon: string | null;
  autoSign: boolean | null;
  categoryGroupId: string | null;
  /** "Mark as"; null takes the parent's. */
  markAs: BudgetMark | null;
  abbreviation: string | null;
  taxInclude: boolean;
  taxTreatment: TaxTreatment | null;
  taxPercentage: number | null;
  taxLines: CategoryTaxLineRef[];
}

/**
 * Edit a category. Only the fields the edit changes are present; null clears
 * a nullable one, and a null `parentId` makes the category top-level.
 * `taxLines` is the whole list after the edit and `expectedTaxLines` the list
 * the card read: confirm refuses (409) when the stored list differs, so an
 * add or remove never overwrites a change made since.
 */
export interface UpdateCategoryDescriptor extends BaseDescriptor {
  type: "update_category";
  categoryId: string;
  name?: string;
  parentId?: string | null;
  categoryType?: CategoryType;
  description?: string | null;
  color?: string | null;
  icon?: string | null;
  autoSign?: boolean | null;
  categoryGroupId?: string | null;
  markAs?: BudgetMark | null;
  abbreviation?: string | null;
  taxInclude?: boolean;
  taxTreatment?: TaxTreatment | null;
  taxPercentage?: number | null;
  taxLines?: CategoryTaxLineRef[];
  expectedTaxLines?: CategoryTaxLineRef[];
  applyTaxToDescendants?: true;
}

/**
 * Delete a category. With `reassignTo` (a category id, or `uncategorized`)
 * its records move first, in the delete's transaction; without it a category
 * still in use is refused at confirm, nothing deleted.
 */
export interface DeleteCategoryDescriptor extends BaseDescriptor {
  type: "delete_category";
  categoryId: string;
  reassignTo?: string;
}

/** The category descriptors (`manage_categories`), one card each. */
export type CategoryDescriptor =
  | CreateCategoryDescriptor
  | UpdateCategoryDescriptor
  | DeleteCategoryDescriptor;

/** A category action type: a descriptor's `type` and a batch's `operation`. */
export type CategoryActionType = CategoryDescriptor["type"];

/** The three category action types (`manage_categories`). */
export const CATEGORY_ACTION_TYPES: readonly CategoryActionType[] = [
  "create_category",
  "update_category",
  "delete_category",
];

export function isCategoryActionType(
  type: string | undefined,
): type is CategoryActionType {
  return (CATEGORY_ACTION_TYPES as readonly string[]).includes(type ?? "");
}

/** One category write inside a `batch_actions` envelope, per member. */
export type BatchCategoryRow<
  D extends CategoryDescriptor = CategoryDescriptor,
> = D extends unknown ? Omit<D, keyof BaseDescriptor> : never;

/** One resolved new security inside a `batch_actions` envelope (operation `create_security`). */
export interface BatchCreateSecurityRow {
  symbol: string;
  name: string;
  securityType: string | null;
  exchange: string | null;
  currencyCode: string;
  isFavourite: boolean;
  quoteProvider: "yahoo" | "msn" | "lse" | "deutsche_boerse" | null;
  msnInstrumentId: string | null;
  /** The ISIN the lookup returned; absent when the provider gave none. */
  isin?: string;
  /** The option terms the create states, the underlying as an id; absent when none. */
  optionTerms?: StatedOptionTerms;
}

/** One resolved security edit inside a `batch_actions` envelope (operation `update_security`). */
export interface BatchUpdateSecurityRow {
  securityId: string;
  securityType: string | null;
  exchange: string | null;
  currencyCode: string;
  isFavourite: boolean;
  /** The active state the edit sets; absent leaves it unchanged. */
  isActive?: boolean;
  /**
   * Manual country allocation (decimal 0-1 weights), when the edit sets it.
   * Omitted/undefined leaves the security's existing allocation untouched.
   */
  countryWeightings?: { name: string; weight: number }[] | null;
  /**
   * Manual asset-class allocation (decimal 0-1 weights), when the edit sets it.
   * Omitted/undefined leaves the security's existing allocation untouched.
   */
  assetWeightings?: { name: string; weight: number }[] | null;
  /** The option terms the edit states, the underlying as an id; absent when none. */
  optionTerms?: StatedOptionTerms;
}

/** One security deletion inside a `batch_actions` envelope (operation `delete_security`). */
export interface BatchDeleteSecurityRow {
  securityId: string;
}

export type BatchActionRow =
  | TransactionRowDescriptor
  | BatchUpdateTransactionRow
  | BatchDeleteTransactionRow
  | BatchCreateTransferRow
  | BatchUpdateInvestmentTransactionRow
  | BatchDeleteInvestmentTransactionRow
  | BatchCreatePayeeRow
  | BatchUpdatePayeeRow
  | BatchDeletePayeeRow
  | BatchMergePayeeRow
  | BatchCreateSecurityRow
  | BatchUpdateSecurityRow
  | BatchDeleteSecurityRow
  | BatchCreateTagRow
  | BatchUpdateTagRow
  | BatchDeleteTagRow
  | BatchTaxFormRow
  | BatchCategoryRow;

/**
 * Generic homogeneous bulk envelope executed as one unit. `operation` selects
 * the per-row shape (standard create reuses `TransactionRowDescriptor`). Used by
 * the unified `manage_transactions` tool for bulk update/delete/transfer-create
 * and by `manage_investment_transactions` for bulk investment update/delete
 * (standard bulk create keeps its dedicated `create_transactions` /
 * `create_investment_transactions` descriptors).
 */
export interface BatchActionsDescriptor extends BaseDescriptor {
  type: "batch_actions";
  operation:
    | "create"
    | "update"
    | "delete"
    | "create_transfer"
    | "update_investment"
    | "delete_investment"
    | "create_payee"
    | "update_payee"
    | "delete_payee"
    | "merge_payee"
    | "create_security"
    | "update_security"
    | "delete_security"
    | "create_tag"
    | "update_tag"
    | "delete_tag"
    | TaxFormActionType
    | CategoryActionType;
  /** Order is load-bearing: covered by the signature and preserved on confirm. */
  rows: BatchActionRow[];
}

/**
 * A transaction rule as a descriptor carries it: ids resolved at preview time
 * (never names), the actions with their `onlyIfEmpty` defaults applied. Confirm
 * hands it to `TransactionRulesService`, which validates it again and checks
 * every id against the owner inside the write's transaction.
 */
export interface RuleDefinitionDescriptor {
  name: string;
  enabled: boolean;
  triggers: RuleTrigger[];
  condition: RuleConditionNode;
  actions: RuleAction[];
  stopProcessing: boolean;
  /**
   * The active window (INV-RULE-004). Optional so a descriptor signed before
   * the window existed still confirms; absent is "leave as stored" on an edit.
   */
  activeFrom?: string | null;
  activeTo?: string | null;
}

/** Create a rule (appended at the end of the user's list). */
export interface CreateTransactionRuleDescriptor extends BaseDescriptor {
  type: "create_transaction_rule";
  rule: RuleDefinitionDescriptor;
}

/**
 * Edit a rule. Carries the full resulting state and the revision the card was
 * built from: a rule changed since is refused with 409 and nothing is written.
 */
export interface UpdateTransactionRuleDescriptor extends BaseDescriptor {
  type: "update_transaction_rule";
  ruleId: string;
  expectedRevision: number;
  rule: RuleDefinitionDescriptor;
}

/** Delete a rule, if it is still at the revision the card showed. */
export interface DeleteTransactionRuleDescriptor extends BaseDescriptor {
  type: "delete_transaction_rule";
  ruleId: string;
  expectedRevision: number;
}

/** Which existing transactions a rule run looks at (ids, as the run service reads them). */
export interface RuleRunFiltersDescriptor {
  accountIds?: string[];
  startDate?: string;
  endDate?: string;
  limit?: number;
}

/**
 * Run a saved rule on existing transactions. `fingerprint` is the hash of the
 * plan the card showed (it covers the rule revision too): the commit re-plans
 * and refuses with 409 PREVIEW_CHANGED, writing nothing, when it differs.
 */
export interface RunTransactionRuleDescriptor extends BaseDescriptor {
  type: "run_transaction_rule";
  ruleId: string;
  filters: RuleRunFiltersDescriptor;
  fingerprint: string;
}

export type AiActionDescriptor =
  | CreateTransactionDescriptor
  | CategorizeTransactionDescriptor
  | CreatePayeeDescriptor
  | UpdatePayeeDescriptor
  | DeletePayeeDescriptor
  | MergePayeeDescriptor
  | CreateSecurityDescriptor
  | UpdateSecurityDescriptor
  | DeleteSecurityDescriptor
  | CreateInvestmentTransactionDescriptor
  | CreateTransactionsDescriptor
  | CreateInvestmentTransactionsDescriptor
  | UpdateTransactionDescriptor
  | DeleteTransactionDescriptor
  | DeleteCashLegSplitsDescriptor
  | UpdateInvestmentTransactionDescriptor
  | DeleteInvestmentTransactionDescriptor
  | CreateTransferDescriptor
  | UpdateTransferDescriptor
  | BatchActionsDescriptor
  | CreateTransactionRuleDescriptor
  | UpdateTransactionRuleDescriptor
  | DeleteTransactionRuleDescriptor
  | RunTransactionRuleDescriptor
  | CreateTagDescriptor
  | UpdateTagDescriptor
  | DeleteTagDescriptor
  | TaxFormDescriptor
  | CategoryDescriptor
  | UpdateCategoryTaxLinesDescriptor
  | DecideBankRowDescriptor;

/**
 * Display-only preview of one category-split line on a split create/update card.
 * Carries the resolved category name so the user sees the breakdown.
 */
export interface AiActionSplitPreview {
  categoryName: string | null;
  amount: number;
  memo?: string | null;
  /** `"ai"` when the AI chose this line's category (display only). */
  categorySource?: "ai";
  /** Tags the line keeps from the line it continues (display only). */
  tagNames?: string[];
}

/**
 * Display-only preview of the tag change an edit makes on one existing split
 * line: the line, as the card names it, and the tags it gains and loses.
 */
export interface AiActionSplitTagChangePreview {
  categoryName: string | null;
  amount: number;
  memo?: string | null;
  /** A transfer line: the account whose counterpart transaction changes too. */
  legAccountName?: string;
  /** Tag names the line gains; `newTagNames` are those the approval creates. */
  tagNames?: string[];
  newTagNames?: string[];
  removeTagNames?: string[];
}

/** Display-only preview of one file an action will attach on approval. */
export interface AiActionAttachmentPreview {
  filename: string;
  contentType: string;
  byteSize: number;
}

/** Rows of a rule test a card lists; the counts cover all of them. */
export const RULE_CARD_PREVIEW_ROWS = 10;

/** What running a rule on existing transactions would do, as a card shows it. */
export interface AiActionRuleTestPreview {
  /** Transactions the rule would change. */
  matchedCount: number;
  /**
   * Transactions whose rule condition matched, whether or not an action would
   * change them. Only 0 means the rule matches nothing.
   */
  conditionMatchedCount: number;
  /** Transactions examined. */
  scanned: number;
  /** Which end of the register the test scanned from: the oldest rows for a rule that settles loan installments, else the latest. */
  scanOrder?: RuleRunScanOrder;
  /** More transactions matched the filters than the run examines. */
  truncated: boolean;
  /** The first {@link RULE_CARD_PREVIEW_ROWS} rows that would change. */
  rows: RuleRunMatchedRow[];
  /** Rows the rule reached and left alone, and why (first rows only). */
  skipped: RuleRunSkippedRow[];
  skippedCount: number;
  /** Rows whose run would queue an AI review request (queued on approval, never on preview). */
  aiReviewRequests: number;
  /** Names for the ids in `rows`. */
  labels: RuleEffectsLabels;
}

/** A stored rule as it was before an edit, for the card's "was" side. */
export interface AiActionRuleState {
  name: string;
  enabled: boolean;
  triggers: RuleTrigger[];
  condition: RuleConditionNode;
  actions: RuleAction[];
  stopProcessing: boolean;
  /** The active window, `YYYY-MM-DD`; null is open on that side. */
  activeFrom: string | null;
  activeTo: string | null;
}

/**
 * The rule a rule card shows. The client renders the definition in words with
 * its own translations, so this carries the structure and the names of the ids
 * in it (`labels`), not a sentence.
 */
export interface AiActionRulePreview extends AiActionRuleState {
  labels: RuleDefinitionLabels;
  /** update: the rule as stored now. */
  current?: AiActionRuleState;
  /** run: the filters, as ids (`labels.accounts` names the accounts). */
  filters?: RuleRunFiltersDescriptor;
  /** create/update/run: what running it on existing transactions would change. */
  test?: AiActionRuleTestPreview;
}

/**
 * Human-readable preview shown on the confirmation card. Display-only (not part
 * of the signed descriptor) -- it carries resolved names so the user sees what
 * the action will do.
 */
/**
 * What a payee alias edit, backfill or merge card shows (display only; the
 * descriptor carries the ids). Shared by the single card and a bulk row.
 */
/**
 * Tax form display fields (`manage_tax_forms` cards and batch rows). `name` is
 * the form's or the line's name after the action and `previousName` its name
 * now when the edit renames it. A field the action leaves alone is absent.
 */
export interface TaxFormPreviewFields {
  /** A line action: the form the line belongs to. */
  taxFormName?: string;
  /** A line's number after the action (null: none); absent on an edit that keeps it. */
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
  /** A deletion: the categories that lose the form or line (and keep everything else). */
  taxFormCategoryCount?: number;
  /** A deletion: the retirement plan contribution kinds that lose the form or line. */
  taxFormRetirementKindCount?: number;
  /** update_category_tax_lines: what the card does to the category's link. */
  categoryTaxLineOp?: "add" | "update" | "remove";
  /** update_category_tax_lines: the link's line as "number name"; null for the form alone. */
  taxLineLabel?: string | null;
  /** update_category_tax_lines: the link's copy after the action (null: none). */
  taxFormCopy?: string | null;
  /** update_category_tax_lines: the copy the link has now, when the edit changes it. */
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
  payeeMode?: "any" | "only" | "except";
  /** update_category_tax_lines: the payees `payeeMode` names, A-Z. */
  payeeNames?: string[];
  /** update_category_tax_lines: the payee rule it has now, when the edit changes it. */
  previousPayeeMode?: "any" | "only" | "except";
  previousPayeeNames?: string[];
}

/** A tax form line a category is reported on, by name, as a card shows it. */
export interface CategoryTaxLinePreview {
  form: string;
  /** "number name", or the name; null for the form alone. */
  line: string | null;
  copy: string | null;
  /**
   * The treatment the line carries (issue #3047), when the card sets one;
   * absent when the line starts with, or follows, the category's own.
   */
  treatment?: TaxTreatment;
  percentage?: number | null;
}

/**
 * Category display fields (`manage_categories` cards and batch rows). `name`
 * is the category's name after the action and `previousName` its qualified
 * name now on a rename. On an edit a field the action leaves alone is absent;
 * null is a value it clears.
 */
export interface CategoryPreviewFields {
  /** The parent's qualified name; null for a top-level category. */
  categoryParent?: string | null;
  /** update_category: the parent now, when the edit moves the category. */
  previousCategoryParent?: string | null;
  categoryType?: CategoryType;
  /** update_category: the type now, when the edit changes it. */
  previousCategoryType?: CategoryType;
  categoryDescription?: string | null;
  categoryColor?: string | null;
  categoryIcon?: string | null;
  categoryAutoSign?: boolean | null;
  /** The category's own group by name; null takes its parent's. */
  categoryGroup?: string | null;
  /** A cleared group on a subcategory: it takes its parent's. */
  categoryGroupInherited?: boolean;
  /** update_category: subcategories that take the new type with it. */
  categorySubtreeRetyped?: number;
  /** "Mark as"; null takes its parent's (none on a top-level category). */
  categoryBudgetMark?: BudgetMark | null;
  /** A cleared mark on a subcategory: it takes its parent's. */
  categoryBudgetMarkInherited?: boolean;
  categoryAbbreviation?: string | null;
  categoryTaxInclude?: boolean;
  categoryTaxTreatment?: TaxTreatment | null;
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
}

export interface PayeeEditPreviewFields {
  /** update_payee: alias texts added, as stored. */
  addAliases?: string[];
  /** update_payee: the payee's alias texts removed. */
  removeAliases?: string[];
  /** update_payee: uncategorized rows the default category is applied to. */
  transactionsToCategorize?: number;
  /** merge_payee: the payee merged into (`name` is the one deleted). */
  mergeTargetName?: string;
  /** merge_payee: whether the source's name becomes an alias of the target. */
  mergeAddsAlias?: boolean;
  /**
   * merge_payee: transactions, scheduled transactions, rules and custom
   * reports repointed.
   */
  mergeTransactionCount?: number;
  mergeScheduledCount?: number;
  mergeRuleCount?: number;
  mergeReportCount?: number;
}

export interface AiActionPreview
  extends
    ForeignEntryFields,
    PayeeEditPreviewFields,
    TaxFormPreviewFields,
    CategoryPreviewFields {
  /** decide_bank_row: the bank row, the transaction it looks like, and the decision. */
  bankRow?: BankRowCard;
  /**
   * delete_cash_leg_splits: the split lines the un-split removes; a transfer
   * line names the account whose leg goes with it.
   */
  cashLegSplitLines?: {
    categoryName: string | null;
    /** A transfer line even when its account's name is unknown (null). */
    isTransfer: boolean;
    transferAccountName: string | null;
    /** Its transaction in the other account is reconciled; null if unknown. */
    transferLegReconciled: boolean | null;
    amount: number;
    memo: string | null;
  }[];
  accountName?: string;
  amount?: number;
  currencyCode?: string;
  transactionDate?: string;
  payeeName?: string | null;
  /** True when approving the transaction will also create a new payee. */
  payeeWillBeCreated?: boolean;
  categoryName?: string | null;
  /** `"ai"` when the AI chose `categoryName` (display only; an email-receipt proposal). */
  categorySource?: "ai";
  /**
   * What the user's transaction rules will do to a created transaction on
   * approval (display-only, not signed). Absent when no rule matches.
   */
  ruleEffects?: RuleEffectsPreview;
  newCategoryName?: string | null;
  currentCategoryName?: string | null;
  description?: string | null;
  name?: string | null;
  // Tag display fields (create_tag / update_tag / delete_tag); `name` is the
  // tag's name after the action.
  /** update_tag: the tag's current name, when the edit renames it. */
  previousName?: string;
  /** The colour (#RRGGBB) and icon the action sets: null clears, absent leaves it. */
  tagColor?: string | null;
  tagIcon?: string | null;
  /** delete_tag: the transactions and split lines that carry the tag and lose it. */
  tagCarriedCount?: number;
  /** delete_tag: the category tax form lines that require the tag (issue #3021); absent for none. */
  tagTaxLineCount?: number;
  /** Payee website, as the commit would store it (create_payee/update_payee). */
  website?: string | null;
  /** Payee contact fields, as the commit would store them. */
  address?: string | null;
  email?: string | null;
  phone?: string | null;
  /**
   * Set when the contact fields above were looked up rather than supplied
   * (create_payee). The card labels them as suggestions.
   */
  contactLookupSource?: ContactLookupSource | null;
  /**
   * True when an update/delete targets a reconciled transaction. The
   * confirmation card surfaces a warning so the user knows approving will
   * disturb a completed reconciliation.
   */
  isReconciled?: boolean;
  /** A delete of a split-transfer leg removes only that line from this split. */
  splitLine?: { payeeName: string | null; transactionDate: string };
  /** A delete of one leg of a plain transfer removes the other leg too. */
  transferPair?: true;
  /**
   * Resolved category-split lines for a split create/update. Display-only --
   * shown on the confirmation card in place of the single category row.
   */
  splits?: AiActionSplitPreview[];
  /**
   * Files that will be saved as transaction attachments on approval.
   * Display-only mirror of the descriptor's attachment refs.
   */
  attachments?: AiActionAttachmentPreview[];
  /** update_transaction: tag names the approval adds (display mirror of the descriptor's). */
  tagNames?: string[];
  /** The subset of `tagNames` the approval creates because the user has no such tag yet. */
  newTagNames?: string[];
  /** update_transaction / update_transfer: tag names the approval removes. */
  removeTagNames?: string[];
  /** update_transaction: the tag changes the approval makes on split lines. */
  splitTagChanges?: AiActionSplitTagChangePreview[];
  /** update_transaction: the reference number ("Ref #") the approval sets (display mirror of the descriptor's). */
  referenceNumber?: string;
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
  /** EXERCISE / ASSIGNMENT: the account the stock trade at the strike settles in. */
  settlementAccountName?: string;
  /** ADJUST_COST_BASIS: the signed change, and the position's cost basis before and after it. */
  basisAdjustment?: number;
  costBasisBefore?: number | null;
  costBasisAfter?: number | null;
  /** REDEEM: the accrued interest riding on the cash movement. */
  accruedInterest?: number;
  /** The bond series a program-linked security's row acts on (e.g. EDO1036). */
  bondSeriesCode?: string | null;
  /** create_investment_transaction: the bill or deposit that approving this marks paid. */
  scheduledName?: string | null;
  /** create_investment_transaction: the due date of the occurrence it marks paid (`YYYY-MM-DD`). */
  scheduledDueDate?: string | null;
  /** REDEEM of a bond-linked security: the redemption split the card shows. */
  bondRedemptionSplit?: BondRedemptionSplitPreview | null;
  /** The fees and taxes the row will hold, each with its category's name. */
  chargeLines?: InvestmentChargePreviewLine[];
  /** A distribution's Income category, by name; null for none. */
  incomeCategoryName?: string | null;
  /** A cash distribution's gross, `totalAmount + commission`; null for any other action. */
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
  // create_transfer / update_transfer display fields. The "from" leg reuses
  // accountName/amount/currencyCode; these add the destination leg.
  fromAccountName?: string;
  toAccountName?: string;
  toAmount?: number;
  toCurrencyCode?: string;
  /**
   * Per-row previews for the bulk actions (`create_transactions`,
   * `create_investment_transactions`, `batch_actions`). Carries every pasted row
   * in order --
   * both the valid rows that will be created and the flagged rows that were
   * dropped -- so the confirmation card can show the whole table with badges.
   */
  rows?: AiActionPreviewRow[];
  /** create/update/delete/run_transaction_rule: the rule and its test. */
  rule?: AiActionRulePreview;
}

/**
 * Display-only preview of a single row in a bulk action. Reuses the singular
 * display fields and adds a `status` so the card can grey out and explain rows
 * that failed to resolve (unknown security/account, validation error). Flagged
 * rows are NOT part of the signed descriptor; only `status: "ok"` rows are.
 */
export interface AiActionPreviewRow
  extends
    ForeignEntryFields,
    PayeeEditPreviewFields,
    TaxFormPreviewFields,
    CategoryPreviewFields {
  status: "ok" | "error";
  /** Human-readable reason the row was dropped, when status is "error". */
  error?: string;
  // Payee display fields (batch_actions with a payee operation).
  name?: string | null;
  // Tag display fields (create_tag / update_tag / delete_tag); `name` is the
  // tag's name after the action.
  /** update_tag: the tag's current name, when the edit renames it. */
  previousName?: string;
  /** The colour (#RRGGBB) and icon the action sets: null clears, absent leaves it. */
  tagColor?: string | null;
  tagIcon?: string | null;
  /** delete_tag: the transactions and split lines that carry the tag and lose it. */
  tagCarriedCount?: number;
  /** delete_tag: the category tax form lines that require the tag (issue #3021); absent for none. */
  tagTaxLineCount?: number;
  website?: string | null;
  address?: string | null;
  email?: string | null;
  phone?: string | null;
  // Shared / cash-transaction display fields.
  accountName?: string;
  amount?: number;
  currencyCode?: string;
  transactionDate?: string;
  payeeName?: string | null;
  payeeWillBeCreated?: boolean;
  categoryName?: string | null;
  description?: string | null;
  /** The rule effects of a created row (display-only). */
  ruleEffects?: RuleEffectsPreview;
  /**
   * The complete replacement split set for this row, when the edit rewrites a
   * split transaction's categories. Present means `categoryName` is null: the
   * categories are these lines, and the card shows them instead -- a row that
   * says "Groceries" while writing three other lines would be a card the user
   * approved for something else.
   */
  splits?: AiActionSplitPreview[];
  /** Bulk update: tag names the row adds, those of them that are new, and those it removes. */
  tagNames?: string[];
  newTagNames?: string[];
  removeTagNames?: string[];
  /** Bulk update: the tag changes the row makes on split lines. */
  splitTagChanges?: AiActionSplitTagChangePreview[];
  /**
   * True when this bulk update/delete row targets a reconciled transaction, so
   * the card can flag the row before the user approves the batch.
   */
  isReconciled?: boolean;
  /**
   * A delete of the receiving leg of a split transfer removes only that line
   * from the split on this payee and date, so the card says so.
   */
  splitLine?: { payeeName: string | null; transactionDate: string };
  /** A delete of one leg of a plain transfer removes the other leg too. */
  transferPair?: true;
  // Investment-transaction display fields.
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
  /** ADJUST_COST_BASIS: the signed change, and the position's cost basis before and after it. */
  basisAdjustment?: number;
  costBasisBefore?: number | null;
  costBasisAfter?: number | null;
  /** REDEEM: the accrued interest riding on the cash movement. */
  accruedInterest?: number;
  /** The bond series a program-linked security's row acts on (e.g. EDO1036). */
  bondSeriesCode?: string | null;
  /** REDEEM of a bond-linked security: the redemption split the card shows. */
  bondRedemptionSplit?: BondRedemptionSplitPreview | null;
  /** The fees and taxes the row will hold, each with its category's name. */
  chargeLines?: InvestmentChargePreviewLine[];
  /** A distribution's Income category, by name; null for none. */
  incomeCategoryName?: string | null;
  /** A cash distribution's gross, `totalAmount + commission`; null for any other action. */
  grossAmount?: number | null;
  // Transfer-row display fields (batch_actions with operation: "create_transfer").
  // The "from" leg reuses accountName/amount/currencyCode.
  fromAccountName?: string;
  toAccountName?: string;
  toAmount?: number;
  toCurrencyCode?: string;
}

/**
 * The full payload emitted to the browser as a `pending_action` SSE event and
 * stored on the assistant message.
 */
export interface PendingAiAction {
  actionId: string;
  type: AiActionType;
  preview: AiActionPreview;
  descriptor: AiActionDescriptor;
  signature: string;
  expiresAt: number;
}
