import { todayYMD } from "../../common/date-utils";
import { SharedReviewService } from "../../shared-expenses/shared-review.service";
import { Injectable, Logger } from "@nestjs/common";
import {
  atCallerIndex,
  bulkSkipReason,
  describeSkippedRows,
} from "../../common/bulk-create.types";
import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/server";
import type {
  InputRequiredResult,
  ServerContext,
} from "@modelcontextprotocol/server";
import { TransactionsService } from "../../transactions/transactions.service";
import { TRANSACTION_SORT_FIELDS } from "../../transactions/register-order";
import { PayeesService } from "../../payees/payees.service";
import { AccountsService } from "../../accounts/accounts.service";
import { TransactionAnalyticsService } from "../../transactions/transaction-analytics.service";
import {
  TransactionToolPrepService,
  CreateRowInput,
  TransferRowInput,
  UpdateRowInput,
  isUnsplitRequest,
  unsplitLegAccount,
  unsplitReconciledLegsNote,
} from "../../transactions/transaction-tool-prep.service";
import { AiRelayService } from "../../ai/relay/ai-relay.service";
import {
  ATTACHMENT_URI_SCHEME,
  RelayAttachmentStore,
} from "../../ai/relay/relay-attachment.store";
import { AiActionBuilderService } from "../../ai/actions/ai-action-builder.service";
import {
  AiActionSplitTagChangePreview,
  ApprovalMode,
  AttachmentRefDescriptor,
  PendingAiAction,
  UpdateTransactionDescriptor,
  UpdateTransferDescriptor,
  resolveApprovalMode,
  toSplitDtoRows,
  DeleteCashLegSplitsDescriptor,
} from "../../ai/actions/ai-action.types";
import {
  updateTransactionCommitArgs,
  updateTransferCommitArgs,
} from "../../ai/actions/edit-commit-args";
import {
  AttachmentDto,
  MAX_ATTACHMENT_BASE64_LENGTH,
  MAX_ATTACHMENTS,
} from "../../ai/query/dto/ai-query.dto";
import { AttachmentToolPrepService } from "../../attachments/attachment-tool-prep.service";
import { AttachmentsService } from "../../attachments/attachments.service";
import { JointRegisterService } from "../../transactions/joint-register.service";
import { sniffAttachmentMime } from "../../attachments/attachment-mime.util";
import { withUserContext } from "../../common/db/with-context";
import { getRequestTimezone } from "../../common/request-context";
import { RELAY_PREVIEW_SHOWN, emitRelayCard } from "../mcp-relay-confirm";
import {
  resolveUserContext,
  requireScope,
  toolResult,
  toolError,
  safeErrorMessage,
  safeToolError,
} from "../mcp-context";
import {
  cardKey,
  confirmItemsForCards,
  confirmWrite,
  confirmWriteMany,
  isAsk,
} from "../mcp-confirm";
import { McpWriteLimiter } from "../mcp-write-limiter";
import {
  getDefaultDateRange,
  resolveComparePeriods,
  numberArg,
  booleanArg,
} from "../../common/tool-schemas";
import {
  didYouMean,
  formatDidYouMean,
} from "../../common/name-suggestions.util";
import {
  listTransactionsOutput,
  comparePeriodsOutput,
  manageTransactionsOutput,
} from "../tool-output-schemas";
import { READ_ONLY, WRITE } from "../mcp-annotations";
import {
  uuidString,
  nameList,
  manageOperation,
  approvalMode,
  dryRun,
  itemsArray,
} from "./schema-fragments";
import { TRANSACTION_NOTE_MAX_LENGTH } from "../../common/transaction-note";
import { TRANSACTION_PAYEE_NAME_MAX_LENGTH } from "../../transactions/dto/create-transaction.dto";
import {
  ForeignEntryRateSource,
  pickForeignEntryRequest,
} from "../../common/foreign-entry.util";
import {
  ForeignEntryFields,
  foreignEntryDisplayFields,
  foreignEntryWriteFields,
} from "../../transactions/foreign-entry-preview";
import { SEARCH_SYNTAX_SUMMARY } from "../../transactions/transaction-search-query.util";

type ManageOperation = "create" | "update" | "delete";

/**
 * Appended to an MCP confirmation prompt when the target transaction is
 * reconciled, so the approver knows the edit/delete disturbs a completed
 * reconciliation. The web chat card surfaces the same warning visually.
 */
const RECONCILED_CONFIRM_NOTE =
  "\nWarning: this transaction is reconciled. Changing it will affect a completed reconciliation.";

/** Appended to the delete prompt of one leg of a plain transfer. */
const TRANSFER_PAIR_CONFIRM_NOTE =
  "\nThis is one leg of a transfer: the transfer's other leg, in the other account, is deleted too.";

/** What deleting a split-transfer leg removes, as lines of an MCP confirmation prompt. */
function splitLineConfirmNote(splitLine: {
  payeeName: string | null;
  transactionDate: string;
}): string {
  return `\nThis removes only this transfer line from the split transaction${splitLine.payeeName ? ` with ${splitLine.payeeName}` : ""} dated ${splitLine.transactionDate}, and re-totals the split. The split and its other lines stay.`;
}

/** The category a transfer card writes to both legs, as a line of an MCP confirmation prompt. */
function categoryConfirmNote(p: { categoryName?: string | null }): string {
  return p.categoryName ? `\nCategory: ${p.categoryName}` : "";
}

/** The tag change an edit makes, as lines of an MCP confirmation prompt. */
function tagConfirmNote(change: {
  tagNames?: string[];
  removeTagNames?: string[];
  splitTagChanges?: readonly AiActionSplitTagChangePreview[];
}): string {
  const lineNote = (line: AiActionSplitTagChangePreview) =>
    [
      line.tagNames?.length ? `add ${line.tagNames.join(", ")}` : "",
      line.removeTagNames?.length
        ? `remove ${line.removeTagNames.join(", ")}`
        : "",
    ]
      .filter(Boolean)
      .join("; ");
  return (
    (change.tagNames?.length
      ? `\nAdd tags: ${change.tagNames.join(", ")}`
      : "") +
    (change.removeTagNames?.length
      ? `\nRemove tags: ${change.removeTagNames.join(", ")}`
      : "") +
    (change.splitTagChanges ?? [])
      .map(
        (line) =>
          `\nSplit line ${line.categoryName ?? "(no category)"} ${line.amount}${line.legAccountName ? ` (and its transfer in ${line.legAccountName})` : ""} tags: ${lineNote(line)}`,
      )
      .join("")
  );
}

/** How a confirmation names where a foreign entry's rate came from. */
const RATE_SOURCE_NOTE: Record<ForeignEntryRateSource, string> = {
  supplied: "rate as given",
  derived: "rate derived from the two amounts",
  market: "market rate for the date",
};

/**
 * Whose account a create lands in when it is shared with the user as joint:
 * the row, and a payee it creates, are the owner's (#2953).
 */
function jointConfirmNote(p: { jointOwnerName?: string }): string {
  return p.jointOwnerName
    ? ` (${p.jointOwnerName}'s account, shared with you; the transaction and any new payee are recorded in ${p.jointOwnerName}'s books)`
    : "";
}

/** The foreign-currency entry a create or edit sets, as a confirmation line. */
function fxConfirmNote(p: ForeignEntryFields): string {
  if (p.originalCurrencyCode === undefined) return "";
  if (p.originalCurrencyCode === null) return "\nForeign currency: removed";
  const source = p.exchangeRateSource
    ? ` (${RATE_SOURCE_NOTE[p.exchangeRateSource]})`
    : "";
  return `\nPaid: ${p.originalAmount} ${p.originalCurrencyCode} at ${p.exchangeRate}${source}`;
}

/**
 * One file to save on the transaction: either a relayed chat attachment
 * (referenced by its monize-attachment:// URI) or inline base64 bytes from a
 * direct MCP client.
 */
interface ManageAttachmentInput {
  attachmentUri?: string;
  fileData?: string;
  fileName?: string;
}

interface ManageItem {
  // create (standard)
  accountName?: string;
  // create (transfer)
  fromAccountName?: string;
  toAccountName?: string;
  // update / delete
  transactionId?: string;
  // shared
  amount?: number;
  date?: string;
  payeeName?: string;
  categoryName?: string;
  description?: string;
  createPayeeIfMissing?: boolean;
  exchangeRate?: number;
  toAmount?: number;
  // non-transfer: entered in another currency
  originalAmount?: number;
  originalCurrencyCode?: string;
  // split transactions (category splits only)
  splits?: {
    categoryName: string;
    amount: number;
    memo?: string;
    splitId?: string;
  }[];
  // update: tags added and removed (the others stay)
  addTagNames?: string[];
  removeTagNames?: string[];
  // update: tags added and removed on existing split lines
  splitTags?: {
    splitId: string;
    addTagNames?: string[];
    removeTagNames?: string[];
  }[];
  // files to save on the transaction (create/update, single item only)
  attachments?: ManageAttachmentInput[];
}

@Injectable()
export class McpTransactionsTools {
  private readonly logger = new Logger(McpTransactionsTools.name);

  constructor(
    private readonly sharedReview: SharedReviewService,
    private readonly transactionsService: TransactionsService,
    private readonly payeesService: PayeesService,
    private readonly analyticsService: TransactionAnalyticsService,
    private readonly relayService: AiRelayService,
    private readonly actionBuilder: AiActionBuilderService,
    private readonly prepService: TransactionToolPrepService,
    private readonly accountsService: AccountsService,
    private readonly writeLimiter: McpWriteLimiter,
    private readonly attachmentPrepService: AttachmentToolPrepService,
    private readonly attachmentsService: AttachmentsService,
    private readonly relayAttachmentStore: RelayAttachmentStore,
    // Every create commits through `createInAccount`, so a row previewed in
    // an account shared with the user as joint takes the joint path (#2953).
    private readonly jointRegister: JointRegisterService,
  ) {}

  register(server: McpServer) {
    server.registerTool(
      "list_transactions",
      {
        title: "List transactions",
        annotations: READ_ONLY,
        description:
          "Cash-flow totals exclude transfers. transfersOnly adds their per-account rollup. " +
          "Prefer totals; includeTransactions adds raw rows.",
        inputSchema: z.object({
          searchText: z
            .string()
            .max(200)
            .optional()
            .describe(SEARCH_SYNTAX_SUMMARY),
          startDate: z
            .string()
            .max(10)
            .optional()
            .describe("Defaults to 30 days ago."),
          endDate: z.string().max(10).optional().describe("Defaults to today."),
          accountNames: z
            .array(z.string().max(100))
            .max(50)
            .optional()
            .describe("Account names or IDs (open or closed)."),
          categoryNames: z
            .array(z.string().max(100))
            .max(100)
            .optional()
            .describe(
              "Category names. An ambiguous bare child name is rejected, and the error lists the qualified ones.",
            ),
          payeeNames: z
            .array(z.string().max(100))
            .max(100)
            .optional()
            .describe("Payee names."),
          minAmount: numberArg(z.number().min(-999999999999).max(999999999999))
            .optional()
            .describe("Minimum signed amount."),
          maxAmount: numberArg(z.number().min(-999999999999).max(999999999999))
            .optional()
            .describe("Maximum signed amount."),
          direction: z
            .enum(["expenses", "outgoing", "income", "both"])
            .optional()
            .describe(
              "Grouped expenses net refunds in expense categories; outgoing sums debits.",
            ),
          groupBy: z
            .enum(["category", "payee", "year", "month", "week", "none"])
            .optional()
            .describe(
              "Default 'none', which returns totals with no breakdown.",
            ),
          transfersOnly: booleanArg()
            .optional()
            .describe("Also compute the per-account transfer rollup."),
          includeTransactions: booleanArg()
            .optional()
            .default(false)
            .describe(
              "A foreign-currency row carries originalAmount, originalCurrencyCode and exchangeRate beside the account-currency amount.",
            ),
          limit: numberArg(z.number().int().min(1).max(100))
            .optional()
            .default(50)
            .describe("Max raw rows, up to 100."),
          // No `.describe` on either: the enum carries the values and
          // `.default` carries the default, so prose restating them is the
          // redundancy `tools-list-budget.spec.ts` exists to keep out of every
          // request's context. Only "which end desc is" needs saying.
          sortBy: z.enum(TRANSACTION_SORT_FIELDS).optional().default("date"),
          sortDirection: z
            .enum(["asc", "desc"])
            .optional()
            .default("desc")
            .describe("desc is newest first."),
        }),
        outputSchema: listTransactionsOutput,
      },
      async (args, ctx) => {
        const user = resolveUserContext(ctx);
        if (!user) return toolError("No user context");
        const check = requireScope(user.scopes, "read");
        if (check.error) return check.result;

        try {
          const defaults = getDefaultDateRange(todayYMD());
          const startDate = args.startDate ?? defaults.startDate;
          const endDate = args.endDate ?? defaults.endDate;

          const resolved = await this.resolveListFilters(user.userId, {
            accountNames: args.accountNames,
            categoryNames: args.categoryNames,
            payeeNames: args.payeeNames,
          });
          if (resolved.error) return toolError(resolved.error);

          const totals = await this.analyticsService.getLlmListTransactions(
            resolved.readAsUserId,
            {
              startDate,
              endDate,
              accountIds: resolved.accountIds,
              categoryIds: resolved.categoryIds,
              payeeIds: resolved.payeeIds,
              searchText: args.searchText,
              minAmount: args.minAmount,
              maxAmount: args.maxAmount,
              direction: args.direction,
              groupBy: args.groupBy,
              transfersOnly: args.transfersOnly,
            },
          );
          // A joint account read as its owner says whose figures these are
          // (issue #2953), as the assistant's summary does.
          const data = resolved.jointOwnerName
            ? { ...totals, jointAccountOwner: resolved.jointOwnerName }
            : totals;

          if (!args.includeTransactions) {
            return toolResult(
              await this.sharedReview.annotate(user.userId, data),
            );
          }

          const rows = await this.transactionsService.getLlmTransactionRows(
            resolved.readAsUserId,
            {
              accountIds: resolved.accountIds,
              categoryIds: resolved.categoryIds,
              payeeIds: resolved.payeeIds,
              startDate,
              endDate,
              query: args.searchText,
              minAmount: args.minAmount,
              maxAmount: args.maxAmount,
              limit: args.limit,
              sortBy: args.sortBy,
              sortDirection: args.sortDirection,
            },
          );

          return toolResult(
            await this.sharedReview.annotate(user.userId, {
              ...data,
              transactions: rows.transactions,
              total: rows.total,
              hasMore: rows.hasMore,
              truncatedTransactionList: rows.hasMore,
            }),
          );
        } catch (err: unknown) {
          return safeToolError(err);
        }
      },
    );

    server.registerTool(
      "compare_periods",
      {
        title: "Compare periods",
        annotations: READ_ONLY,
        description:
          "Spending/income change per group across two periods. Dates default " +
          "to last full month versus this month to date.",
        inputSchema: z.object({
          period1Start: z.string().max(10).optional(),
          period1End: z.string().max(10).optional(),
          period2Start: z.string().max(10).optional(),
          period2End: z.string().max(10).optional(),
          groupBy: z
            .enum(["category", "payee"])
            .optional()
            .describe("Default 'category'."),
          direction: z
            .enum(["expenses", "income", "both"])
            .optional()
            .describe("Default 'expenses'."),
        }),
        outputSchema: comparePeriodsOutput,
      },
      async (args, ctx) => {
        const user = resolveUserContext(ctx);
        if (!user) return toolError("No user context");
        const check = requireScope(user.scopes, "read");
        if (check.error) return check.result;

        try {
          const periods = resolveComparePeriods(
            {
              period1Start: args.period1Start,
              period1End: args.period1End,
              period2Start: args.period2Start,
              period2End: args.period2End,
            },
            todayYMD(),
          );
          const data = await this.analyticsService.getLlmPeriodComparison(
            user.userId,
            {
              period1Start: periods.period1Start,
              period1End: periods.period1End,
              period2Start: periods.period2Start,
              period2End: periods.period2End,
              groupBy: args.groupBy,
              direction: args.direction,
            },
          );
          return toolResult(
            await this.sharedReview.annotate(user.userId, data),
          );
        } catch (err: unknown) {
          return safeToolError(err);
        }
      },
    );

    server.registerTool(
      "manage_transactions",
      {
        title: "Manage transactions",
        annotations: WRITE,
        description:
          "Create, update or delete cash transactions; an item with " +
          "toAccountName is a transfer between the user's own accounts. A " +
          "split carries a `splits` array instead of categoryName, its lines " +
          "summing to the amount. On an EXISTING split transaction, parent " +
          "fields (date, payeeName, description) change without splits, but a " +
          "category or amount change needs the COMPLETE splits array. Read " +
          "tools return one row per split line (same id, distinct splitId), " +
          "always the whole set even when filtered by category: read the lines " +
          "first and resend every one with your change. Several split " +
          "transactions CAN be sent in one call, each with its own complete " +
          "array. addTagNames/removeTagNames change only those tags (both " +
          "legs of a transfer); a split line's own tags only via splitTags. " +
          "Deleting a row removes its transfer legs and " +
          "split children too.",
        inputSchema: z.object({
          operation: manageOperation(),
          items: itemsArray(
            z.object({
              accountName: z
                .string()
                .max(100)
                .optional()
                .describe("create: the account, for a non-transfer."),
              fromAccountName: z
                .string()
                .max(100)
                .optional()
                .describe("create: transfer source."),
              toAccountName: z
                .string()
                .max(100)
                .optional()
                .describe(
                  "create: transfer destination. Its presence makes the item a transfer.",
                ),
              transactionId: uuidString()
                .optional()
                .describe("update/delete: the row's id."),
              amount: numberArg(z.number().min(-999999999999).max(999999999999))
                .optional()
                .describe(
                  "Signed amount, or the positive amount moved by a transfer.",
                ),
              date: z.string().max(10).optional().describe("Transaction date."),
              payeeName: z
                .string()
                .max(TRANSACTION_PAYEE_NAME_MAX_LENGTH)
                .optional()
                .describe(
                  "Matched to an existing payee, else handled per createPayeeIfMissing. On a transfer it is a custom label; omitted, the transfer reads as 'Transfer to/from <account>'.",
                ),
              categoryName: z
                .string()
                .max(100)
                .optional()
                .describe(
                  "The category: Income or Expense on an ordinary row; on a transfer any type, stored on both legs.",
                ),
              description: z
                .string()
                .max(TRANSACTION_NOTE_MAX_LENGTH)
                .optional()
                .describe("Description or memo."),
              createPayeeIfMissing: booleanArg()
                .optional()
                .describe(
                  "An unmatched payee name creates a payee (default) or stays free text.",
                ),
              exchangeRate: numberArg(z.number().min(0).max(9_999_999_999))
                .optional()
                .describe(
                  "Rate for a cross-currency transfer (create) or originalCurrencyCode.",
                ),
              toAmount: numberArg(
                z.number().min(-999999999999).max(999999999999),
              )
                .optional()
                .describe(
                  "create: explicit destination amount, overriding exchangeRate.",
                ),
              originalAmount: numberArg(
                z.number().min(-999999999999).max(999999999999),
              )
                .optional()
                .describe(
                  "Signed, in originalCurrencyCode; not on a transfer. With amount charged, exchangeRate, both (must agree) or neither (market rate).",
                ),
              originalCurrencyCode: z
                .string()
                .length(3)
                .optional()
                .describe(
                  "Currency paid in. update: the account's own clears it.",
                ),
              splits: z
                .array(
                  z.object({
                    categoryName: z
                      .string()
                      .min(1)
                      .max(100)
                      .describe("An Income or Expense category."),
                    amount: numberArg(
                      z.number().min(-999999999999).max(999999999999),
                    ).describe("Signed amount for this line."),
                    memo: z
                      .string()
                      .max(TRANSACTION_NOTE_MAX_LENGTH)
                      .optional()
                      .describe("Memo for this line."),
                    splitId: uuidString()
                      .optional()
                      .describe("update: keeps this existing line's tags."),
                  }),
                )
                .max(50)
                .optional()
                .describe(
                  "Two or more category lines instead of a single categoryName. See the tool description for editing an existing split.",
                ),
              addTagNames: nameList(20)
                .optional()
                .describe("update: a new name creates the tag."),
              removeTagNames: nameList(20).optional().describe("update only."),
              splitTags: z
                .array(
                  z.object({
                    splitId: uuidString(),
                    addTagNames: nameList(20).optional(),
                    removeTagNames: nameList(20).optional(),
                  }),
                )
                .min(1)
                .max(50)
                .optional()
                .describe("update: tags of existing lines. Not with splits."),
              attachments: z
                .array(
                  z.object({
                    attachmentUri: z
                      .string()
                      .max(300)
                      .optional()
                      .describe(
                        "A monize-attachment:// URI (or bare id) of a web-chat file. Exclusive with fileData.",
                      ),
                    fileData: z
                      .string()
                      .max(MAX_ATTACHMENT_BASE64_LENGTH)
                      .optional()
                      .describe(
                        "Inline base64 bytes, max 5 MB decoded. Needs fileName. Exclusive with attachmentUri.",
                      ),
                    fileName: z
                      .string()
                      .max(255)
                      .optional()
                      .describe("Filename for fileData."),
                  }),
                )
                .min(1)
                .max(MAX_ATTACHMENTS)
                .optional()
                .describe(
                  "Images or PDFs to save on the transaction. Single-item calls only; not valid on a transfer, a delete or a dryRun.",
                ),
            }),
          ),
          approvalMode: approvalMode(),
          dryRun: dryRun(),
        }),
        outputSchema: manageTransactionsOutput,
      },
      async (args, ctx) => {
        const user = resolveUserContext(ctx);
        if (!user) return toolError("No user context");
        const check = requireScope(user.scopes, "write");
        if (check.error) return check.result;

        const operation = args.operation as ManageOperation;
        const items = args.items as ManageItem[];
        const approvalMode = resolveApprovalMode(
          args.approvalMode as ApprovalMode | undefined,
          items.length,
        );

        try {
          // Tags are an edit of an existing row; a create or a delete that
          // names them would silently drop them.
          if (
            operation !== "update" &&
            items.some(
              (i) =>
                i.addTagNames !== undefined ||
                i.removeTagNames !== undefined ||
                i.splitTags !== undefined,
            )
          ) {
            return toolError(
              "addTagNames, removeTagNames and splitTags are used only with operation update.",
            );
          }
          // A splitTags entry that names no tag would be dropped silently.
          const emptyLine = items
            .flatMap((i) => i.splitTags ?? [])
            .find(
              (line) =>
                (line.addTagNames?.length ?? 0) === 0 &&
                (line.removeTagNames?.length ?? 0) === 0,
            );
          if (emptyLine) {
            return toolError(
              `splitTags entry for splitId ${emptyLine.splitId} names no tag: give addTagNames or removeTagNames.`,
            );
          }
          // Attachments only ride the singular create/update card, mirroring
          // the AI Assistant executor's rules.
          let attachmentDtos: AttachmentDto[] | undefined;
          if (items.some((i) => i.attachments !== undefined)) {
            if (items.length > 1) {
              return toolError(
                "Attachments must be sent one at a time: use a single item with an attachments array.",
              );
            }
            if (operation === "delete") {
              return toolError("attachments are not used for delete.");
            }
            if (args.dryRun) {
              return toolError(
                "attachments cannot be combined with dryRun. Preview without attachments, then call again with dryRun=false.",
              );
            }
            if (this.isTransferItem(items[0])) {
              return toolError(
                "Attachments cannot be added to transfers: attach files to a standard transaction instead.",
              );
            }
            const resolved = await this.resolveMcpAttachments(
              user.userId,
              items[0].attachments as ManageAttachmentInput[],
            );
            if ("error" in resolved) return toolError(resolved.error);
            attachmentDtos = resolved.dtos;
          }

          if (args.dryRun) {
            return this.manageDryRun(
              user.userId,
              operation,
              items,
              approvalMode,
            );
          }
          if (operation === "create") {
            return await this.manageCreate(
              server,
              ctx,
              user.userId,
              items,
              approvalMode,
              attachmentDtos,
            );
          }
          if (operation === "update") {
            return await this.manageUpdate(
              server,
              ctx,
              user.userId,
              items,
              approvalMode,
              attachmentDtos,
            );
          }
          return await this.manageDelete(
            server,
            ctx,
            user.userId,
            items,
            approvalMode,
          );
        } catch (err: unknown) {
          return safeToolError(err);
        }
      },
    );
  }

  // -------------------------------------------------------------------------
  // list_transactions helpers
  // -------------------------------------------------------------------------

  /**
   * Resolve the name-based filters of `list_transactions` into IDs. Accounts
   * resolve via the shared `AccountsService` name map, categories via the
   * analytics category resolver (expands to descendants, supports
   * "Parent: Child"), and payees via the payees lookup. Any name that cannot be
   * resolved is reported as a hard error rather than silently dropped -- a
   * mistyped filter must not widen the result to "all transactions".
   */
  private async resolveListFilters(
    userId: string,
    names: {
      accountNames?: string[];
      categoryNames?: string[];
      payeeNames?: string[];
    },
  ): Promise<{
    /** Whose ledger to read: the user, or a single joint account's owner. */
    readAsUserId: string;
    /** The owner's label when the read is of a joint account. */
    jointOwnerName?: string;
    accountIds?: string[];
    categoryIds?: string[];
    payeeIds?: string[];
    error?: string;
  }> {
    // A single joint account is read as its owner, with the owner's
    // categories and payees (issue #2953).
    const {
      accountIds,
      error,
      readAsUserId: readAs,
      jointOwnerName,
    } = await this.accountsService.resolveLedgerReadScope(
      userId,
      names.accountNames,
      "historical",
    );
    if (error) return { readAsUserId: userId, error };

    let categoryIds: string[] | undefined;
    if (names.categoryNames && names.categoryNames.length > 0) {
      const resolved = await this.analyticsService.resolveLlmCategoryIds(
        readAs,
        names.categoryNames,
      );
      if (resolved.unresolved.length > 0) {
        return {
          readAsUserId: readAs,
          error: `Unknown categor${resolved.unresolved.length === 1 ? "y" : "ies"}: ${resolved.unresolved.join(", ")}.${formatDidYouMean(resolved.suggestions)} Call list_categories to look up valid names; subcategories can be referenced as "Parent: Child".`,
        };
      }
      categoryIds = resolved.categoryIds;
    }

    let payeeIds: string[] | undefined;
    if (names.payeeNames && names.payeeNames.length > 0) {
      const ids: string[] = [];
      const unresolved: string[] = [];
      for (const name of names.payeeNames) {
        const payee = await this.payeesService.findByName(readAs, name);
        if (payee) ids.push(payee.id);
        else unresolved.push(name);
      }
      if (unresolved.length > 0) {
        // Best-effort suggestion: a lookup failure must not mask the
        // "unknown payee" error, so fall back to no hint.
        let suggestion: string;
        try {
          const matches = await this.payeesService.search(
            readAs,
            unresolved[0],
            5,
          );
          suggestion = didYouMean(
            unresolved[0],
            matches.map((p) => p.name),
          );
        } catch {
          suggestion = "";
        }
        return {
          readAsUserId: readAs,
          error: `Unknown payee${unresolved.length === 1 ? "" : "s"}: ${unresolved.join(", ")}.${suggestion} Call list_payees to look up valid names.`,
        };
      }
      payeeIds = ids;
    }

    return {
      readAsUserId: readAs,
      ...(jointOwnerName ? { jointOwnerName } : {}),
      accountIds,
      categoryIds,
      payeeIds,
    };
  }

  // -------------------------------------------------------------------------
  // manage_transactions helpers
  // -------------------------------------------------------------------------

  private isTransferItem(item: ManageItem): boolean {
    return item.toAccountName !== undefined;
  }

  private toCreateRow(item: ManageItem): CreateRowInput {
    return {
      accountName: item.accountName as string,
      amount: item.amount,
      date: item.date as string,
      payeeName: item.payeeName,
      categoryName: item.categoryName,
      description: item.description,
      createPayeeIfMissing: item.createPayeeIfMissing,
      splits: item.splits,
      hasAttachments: (item.attachments?.length ?? 0) > 0,
      ...pickForeignEntryRequest(item),
    };
  }

  private toTransferRow(item: ManageItem): TransferRowInput {
    return {
      originalAmount: item.originalAmount,
      originalCurrencyCode: item.originalCurrencyCode,
      fromAccountName: item.fromAccountName as string,
      toAccountName: item.toAccountName as string,
      amount: item.amount as number,
      date: item.date as string,
      description: item.description,
      payeeName: item.payeeName,
      categoryName: item.categoryName,
      createPayeeIfMissing: item.createPayeeIfMissing,
      exchangeRate: item.exchangeRate,
      toAmount: item.toAmount,
    };
  }

  /**
   * Resolve the final payee id for a transfer preview/descriptor, mirroring the
   * normal cash-transaction flow: use the matched id, otherwise find-or-create
   * from the custom label when opted in. Returns undefined when no payee should
   * be linked.
   */
  private async resolveTransferPayeeId(
    userId: string,
    src: {
      payeeId: string | null;
      payeeName: string | null;
      payeeWillBeCreated?: boolean;
      createPayee?: boolean;
    },
  ): Promise<string | undefined> {
    let payeeId = src.payeeId ?? undefined;
    const shouldCreate = src.payeeWillBeCreated ?? src.createPayee ?? false;
    if (!payeeId && shouldCreate && src.payeeName) {
      const payee = await this.payeesService.findOrCreate(
        userId,
        src.payeeName,
      );
      payeeId = payee.id;
    }
    return payeeId;
  }

  private toUpdateRow(item: ManageItem): UpdateRowInput {
    return {
      transactionId: item.transactionId as string,
      amount: item.amount,
      date: item.date,
      payeeName: item.payeeName,
      categoryName: item.categoryName,
      description: item.description,
      createPayeeIfMissing: item.createPayeeIfMissing,
      splits: item.splits,
      tagNames: item.addTagNames,
      removeTagNames: item.removeTagNames,
      splitTags: item.splitTags,
      hasAttachments: (item.attachments?.length ?? 0) > 0,
      ...pickForeignEntryRequest(item),
    };
  }

  /** Dry-run preview for a single category-split create/update item. */
  private async manageDryRunSplit(
    userId: string,
    operation: "create" | "update",
    item: ManageItem,
  ) {
    const message =
      "This is a preview. Call again with dryRun=false to apply the changes.";
    if (operation === "create") {
      const { preview, splits } = await this.prepService.prepareCreateSingle(
        userId,
        this.toCreateRow(item),
      );
      return toolResult({
        dryRun: true,
        operation,
        previews: [
          {
            status: "ok",
            accountName: preview.accountName,
            amount: preview.amount,
            currencyCode: preview.currencyCode,
            ...foreignEntryDisplayFields(preview),
            transactionDate: preview.transactionDate,
            payeeName: preview.payeeName,
            splits: (splits ?? []).map((s) => ({
              categoryName: s.categoryName,
              amount: s.amount,
              memo: s.memo,
            })),
          },
        ],
        skipped: [],
        message,
      });
    }
    if (isUnsplitRequest(item)) {
      const preview = await this.prepService.prepareUnsplit(userId, item);
      return toolResult({
        dryRun: true,
        operation,
        previews: [
          {
            status: "ok",
            accountName: preview.accountName,
            amount: preview.amount,
            currencyCode: preview.currencyCode,
            transactionDate: preview.transactionDate,
            payeeName: preview.payeeName,
            isReconciled: preview.isReconciled,
            unsplit: true,
            // What the commit's confirmation says, so a dry run is never the
            // milder of the two: each transfer line's transaction in its
            // other account is deleted with it.
            removedSplits: preview.lines.map((line) => ({
              categoryName: line.categoryName,
              isTransfer: line.isTransfer,
              transferAccountName: line.transferAccountName,
              amount: line.amount,
              memo: line.memo,
              ...(line.isTransfer
                ? {
                    deletesTransactionIn: unsplitLegAccount(line),
                    transferLegReconciled: line.transferLegReconciled,
                  }
                : {}),
            })),
          },
        ],
        skipped: [],
        message,
      });
    }
    const result = await this.prepService.prepareUpdate(
      userId,
      this.toUpdateRow(item),
    );
    // A split update always resolves to the standard branch (prepareUpdate
    // rejects splits on a transfer), but narrow defensively.
    if (result.kind !== "standard") {
      return toolError(
        "A transfer cannot be converted into a split transaction.",
      );
    }
    const { preview, splits } = result;
    return toolResult({
      dryRun: true,
      operation,
      previews: [
        {
          status: "ok",
          accountName: preview.accountName,
          amount: preview.amount,
          currencyCode: preview.currencyCode,
          ...foreignEntryDisplayFields(preview),
          transactionDate: preview.transactionDate,
          splits: (splits ?? []).map((s) => ({
            categoryName: s.categoryName,
            amount: s.amount,
            memo: s.memo,
            ...(s.tagNames?.length ? { tagNames: s.tagNames } : {}),
          })),
          ...(preview.tagNames?.length ? { tagNames: preview.tagNames } : {}),
          ...(preview.removeTagNames?.length
            ? { removeTagNames: preview.removeTagNames }
            : {}),
        },
      ],
      skipped: [],
      message,
    });
  }

  /**
   * Dry-run preview for every item without writing, through the path the save
   * would take for the same request and approval mode (`manageUpdate`).
   */
  private async manageDryRun(
    userId: string,
    operation: ManageOperation,
    items: ManageItem[],
    approvalMode: ApprovalMode,
  ) {
    // A single split create/update is its own rich unit; a bulk create's rows
    // carry their lines in `previewRows`.
    if (
      items.length === 1 &&
      items[0].splits &&
      (operation === "create" || operation === "update")
    ) {
      return this.manageDryRunSplit(userId, operation, items[0]);
    }
    if (operation === "create") {
      const std = await this.prepService.prepareCreate(
        userId,
        items
          .filter((i) => !this.isTransferItem(i))
          .map((i) => this.toCreateRow(i)),
      );
      const xfer = await this.prepService.prepareCreateTransfer(
        userId,
        items
          .filter((i) => this.isTransferItem(i))
          .map((i) => this.toTransferRow(i)),
      );
      const at = (transfer: boolean) =>
        items.flatMap((item, index) =>
          this.isTransferItem(item) === transfer ? [index] : [],
        );
      return toolResult({
        dryRun: true,
        operation,
        previews: [...std.previewRows, ...xfer.previewRows],
        skipped: [
          ...atCallerIndex(std.skipped, at(false)),
          ...atCallerIndex(xfer.skipped, at(true)),
        ],
        message:
          "This is a preview. Call again with dryRun=false to apply the changes.",
      });
    }
    if (operation === "update") {
      // A single item and individual approval save one card per row, where a
      // transfer is its own card; only a bulk card skips transfers.
      const rows = items.map((i) => this.toUpdateRow(i));
      const prepared =
        items.length === 1 || approvalMode === "individual"
          ? await this.prepService.prepareUpdateEach(userId, rows)
          : await this.prepService.prepareUpdateBulk(userId, rows);
      return toolResult({
        dryRun: true,
        operation,
        previews: prepared.previewRows,
        skipped: prepared.skipped,
        message:
          "This is a preview. Call again with dryRun=false to apply the changes.",
      });
    }
    const bulk = await this.prepService.prepareDeleteBulk(
      userId,
      items.map((i) => i.transactionId as string),
    );
    return toolResult({
      dryRun: true,
      operation,
      previews: bulk.previewRows,
      skipped: bulk.skipped,
      message:
        "This is a preview. Call again with dryRun=false to delete the transactions.",
    });
  }

  /**
   * Relay-first then confirmWrite for a single signed card. Returns the relay
   * result when handled there, otherwise the elicitation outcome.
   */
  private async emitOrConfirm(
    server: McpServer,
    ctx: ServerContext,
    userId: string,
    pendingAction: PendingAiAction,
    confirmMessage: string,
  ): Promise<"relay" | "accepted" | "declined" | { ask: InputRequiredResult }> {
    // Only the round that ASKS may hand the confirmation to the web chat. On a
    // retry the human has already answered in their own client, and a relay
    // turn that began in between would swallow that answer.
    if (
      !ctx.mcpReq.requestState() &&
      (await emitRelayCard(this.relayService, userId, pendingAction))
    ) {
      return "relay";
    }
    const confirmation = await confirmWrite(
      server,
      ctx,
      confirmMessage,
      pendingAction.descriptor,
    );
    if (isAsk(confirmation)) return confirmation;
    return confirmation === "declined" ? "declined" : "accepted";
  }

  /**
   * Resolve the tool call's attachment entries into validated chat-attachment
   * DTOs: relay URIs read the parked chat file, inline base64 is sniffed for a
   * supported type. Returns an error string the model can act on.
   */
  private async resolveMcpAttachments(
    userId: string,
    entries: ManageAttachmentInput[],
  ): Promise<{ dtos: AttachmentDto[] } | { error: string }> {
    const dtos: AttachmentDto[] = [];
    for (const entry of entries) {
      const hasUri = entry.attachmentUri !== undefined;
      const hasData = entry.fileData !== undefined;
      if (hasUri === hasData) {
        return {
          error:
            "Each attachments entry needs exactly one of attachmentUri or fileData.",
        };
      }
      if (hasUri) {
        const id = this.parseAttachmentUri(entry.attachmentUri as string);
        const stored = await this.relayAttachmentStore.get(userId, id);
        if (!stored) {
          return {
            error: `Unknown or expired attachment reference "${entry.attachmentUri}". Chat attachments expire about 20 minutes after upload; ask the user to re-send the file.`,
          };
        }
        if (stored.kind === "text") {
          return {
            error: `"${stored.filename}" cannot be saved as a transaction attachment: only images and PDFs can be attached (CSV/text files cannot).`,
          };
        }
        dtos.push({
          kind: stored.kind,
          mediaType: stored.mediaType,
          filename: stored.filename,
          data: stored.data.toString("base64"),
        });
      } else {
        if (!entry.fileName) {
          return { error: "fileName is required with fileData." };
        }
        const buffer = Buffer.from(
          (entry.fileData as string).replace(/\s+/g, ""),
          "base64",
        );
        const mediaType =
          buffer.length > 0 ? sniffAttachmentMime(buffer) : null;
        if (!mediaType) {
          return {
            error: `"${entry.fileName}" is not a supported file type: only images (JPEG/PNG/GIF/WebP) and PDFs can be attached.`,
          };
        }
        dtos.push({
          kind: mediaType === "application/pdf" ? "pdf" : "image",
          mediaType,
          filename: entry.fileName,
          data: buffer.toString("base64"),
        });
      }
    }
    return { dtos };
  }

  /** Accept a full monize-attachment:// URI or a bare store id. */
  private parseAttachmentUri(uri: string): string {
    const prefix = `${ATTACHMENT_URI_SCHEME}://`;
    return uri.startsWith(prefix) ? uri.slice(prefix.length) : uri;
  }

  /**
   * Validate the resolved files (size/type/per-transaction cap) and park their
   * bytes under fresh store ids for the signed card. Validation errors bubble
   * as 4xx HttpExceptions for `safeToolError`. The MCP request has no ambient
   * identity context (bearer auth, no JWT guard), so withScopedDb-based prep runs
   * under withUserContext.
   */
  private async prepareAttachmentRefs(
    userId: string,
    dtos: AttachmentDto[],
    existingTransactionId?: string,
  ): Promise<AttachmentRefDescriptor[]> {
    const previews = await withUserContext(
      userId,
      () =>
        this.attachmentPrepService.prepareAttachments(
          userId,
          dtos.map((dto) => ({
            filename: dto.filename,
            buffer: Buffer.from(dto.data, "base64"),
          })),
          existingTransactionId,
        ),
      getRequestTimezone(),
    );
    const stored = await this.relayAttachmentStore.store(userId, dtos);
    return previews.map((preview, i) => ({
      attachmentRefId: stored[i].id,
      filename: preview.filename,
      contentType: preview.contentType,
      byteSize: preview.byteSize,
      sha256: preview.sha256,
    }));
  }

  /**
   * Persist the resolved files against the written transaction (direct MCP
   * confirm path), then free the parked refs.
   */
  private async persistAttachmentsDirect(
    userId: string,
    transactionId: string,
    dtos: AttachmentDto[],
    refs: AttachmentRefDescriptor[],
  ): Promise<{ id: string; filename: string }[]> {
    const created: { id: string; filename: string }[] = [];
    for (const dto of dtos) {
      const buffer = Buffer.from(dto.data, "base64");
      const attachment = await withUserContext(
        userId,
        () =>
          this.attachmentsService.create(
            userId,
            { kind: "transaction", id: transactionId },
            {
              originalname: dto.filename,
              buffer,
              size: buffer.length,
            },
          ),
        getRequestTimezone(),
      );
      created.push({ id: attachment.id, filename: attachment.filename });
    }
    await this.releaseAttachmentRefs(userId, refs);
    return created;
  }

  /** Drop parked refs a declined/committed confirmation no longer needs. */
  private async releaseAttachmentRefs(
    userId: string,
    refs?: AttachmentRefDescriptor[],
  ): Promise<void> {
    if (refs?.length) {
      await this.relayAttachmentStore.releaseForPrompt(
        userId,
        refs.map((r) => r.attachmentRefId),
      );
    }
  }

  /** Confirmation-prompt suffix listing the files an approval would save. */
  private attachmentConfirmNote(refs?: AttachmentRefDescriptor[]): string {
    return refs?.length
      ? `\nAttachments: ${refs.map((r) => r.filename).join(", ")}`
      : "";
  }

  /** Create one category-split transaction (single rich item). */
  private async manageCreateSplit(
    server: McpServer,
    ctx: ServerContext,
    userId: string,
    item: ManageItem,
    attachmentDtos?: AttachmentDto[],
  ) {
    const budget = await this.writeLimiter.reserve(userId, 1);
    if (budget) return budget;
    const { preview, createPayee, splits } =
      await this.prepService.prepareCreateSingle(
        userId,
        this.toCreateRow(item),
      );
    const attachmentRefs = attachmentDtos
      ? await this.prepareAttachmentRefs(userId, attachmentDtos)
      : undefined;
    const action = this.actionBuilder.buildCreateTransaction(
      userId,
      preview,
      splits,
      attachmentRefs,
    );
    const outcome = await this.emitOrConfirm(
      server,
      ctx,
      userId,
      action,
      `Create this split transaction?\nAccount: ${preview.accountName}\nAmount: ${preview.amount} ${preview.currencyCode}${fxConfirmNote(preview)}\nDate: ${preview.transactionDate}\nSplits: ${(splits ?? []).map((s) => `${s.categoryName} ${s.amount}`).join(", ")}${this.attachmentConfirmNote(attachmentRefs)}`,
    );
    if (isAsk(outcome)) {
      // The refs park the file bytes for the round that commits, and this
      // round does not: it returns the question. Round two re-derives its own,
      // so holding these would leave a duplicate copy of every uploaded file
      // in the store until its TTL.
      await this.releaseAttachmentRefs(userId, attachmentRefs);
      return outcome.ask;
    }
    if (outcome === "relay") return toolResult(RELAY_PREVIEW_SHOWN);
    if (outcome === "declined") {
      await this.releaseAttachmentRefs(userId, attachmentRefs);
      return toolError(
        "Cancelled: the confirmation was declined, so no transaction was created.",
      );
    }
    const tx = await this.jointRegister.createInAccount(
      userId,
      {
        accountId: preview.accountId,
        amount: preview.amount,
        transactionDate: preview.transactionDate,
        payeeId: preview.payeeId ?? undefined,
        payeeName: preview.payeeName ?? undefined,
        description: preview.description ?? undefined,
        currencyCode: preview.currencyCode,
        ...foreignEntryWriteFields(preview),
        splits: toSplitDtoRows(splits ?? []),
      },
      { createPayeeIfMissing: createPayee },
    );
    await this.writeLimiter.record(userId, "create_transaction");
    const attachments =
      attachmentDtos && attachmentRefs
        ? await this.persistAttachmentsDirect(
            userId,
            tx.id,
            attachmentDtos,
            attachmentRefs,
          )
        : undefined;
    return toolResult({
      id: tx.id,
      date: tx.transactionDate,
      count: 1,
      ...(attachments ? { attachments } : {}),
    });
  }

  private async manageCreate(
    server: McpServer,
    ctx: ServerContext,
    userId: string,
    items: ManageItem[],
    approvalMode: ApprovalMode,
    attachmentDtos?: AttachmentDto[],
  ) {
    const single = items.length === 1;

    // A single split transaction is its own rich unit, handled on a dedicated
    // path; bulk rows carry their lines through prepareCreate's okSplits.
    if (single && items[0].splits) {
      return this.manageCreateSplit(
        server,
        ctx,
        userId,
        items[0],
        attachmentDtos,
      );
    }

    const standardItems = items.filter((i) => !this.isTransferItem(i));
    const transferItems = items.filter((i) => this.isTransferItem(i));
    // Each sub-list's position back to the caller's item index, so a skip
    // names the item the caller sent, not its place among one kind.
    const standardAt = items.flatMap((item, at) =>
      this.isTransferItem(item) ? [] : [at],
    );
    const transferAt = items.flatMap((item, at) =>
      this.isTransferItem(item) ? [at] : [],
    );

    const std = await this.prepService.prepareCreate(
      userId,
      standardItems.map((i) => this.toCreateRow(i)),
    );
    const xfer = await this.prepService.prepareCreateTransfer(
      userId,
      transferItems.map((i) => this.toTransferRow(i)),
    );
    const prepSkipped = [
      ...atCallerIndex(std.skipped, standardAt),
      ...atCallerIndex(xfer.skipped, transferAt),
    ];

    const okCount = std.okPreviews.length + xfer.okPreviews.length;
    if (okCount === 0) {
      return toolError(
        `None of the transactions could be prepared.${describeSkippedRows(
          prepSkipped,
          items.length,
        )}`,
      );
    }

    const budget = await this.writeLimiter.reserve(userId, okCount);
    if (budget) return budget;

    if (single) {
      if (std.okPreviews.length === 1) {
        const preview = std.okPreviews[0];
        const attachmentRefs = attachmentDtos
          ? await this.prepareAttachmentRefs(userId, attachmentDtos)
          : undefined;
        const action = this.actionBuilder.buildCreateTransaction(
          userId,
          preview,
          undefined,
          attachmentRefs,
        );
        const outcome = await this.emitOrConfirm(
          server,
          ctx,
          userId,
          action,
          `Create this transaction?\nAccount: ${preview.accountName}${jointConfirmNote(preview)}\nAmount: ${preview.amount} ${preview.currencyCode}${fxConfirmNote(preview)}\nDate: ${preview.transactionDate}${this.attachmentConfirmNote(attachmentRefs)}`,
        );
        if (isAsk(outcome)) {
          // See manageCreateSplit: the asking round parks nothing it keeps.
          await this.releaseAttachmentRefs(userId, attachmentRefs);
          return outcome.ask;
        }
        if (outcome === "relay") return toolResult(RELAY_PREVIEW_SHOWN);
        if (outcome === "declined") {
          await this.releaseAttachmentRefs(userId, attachmentRefs);
          return toolError(
            "Cancelled: the confirmation was declined, so no transaction was created.",
          );
        }
        const tx = await this.jointRegister.createInAccount(
          userId,
          {
            accountId: preview.accountId,
            amount: preview.amount,
            transactionDate: preview.transactionDate,
            payeeId: preview.payeeId ?? undefined,
            payeeName: preview.payeeName ?? undefined,
            categoryId: preview.categoryId ?? undefined,
            description: preview.description ?? undefined,
            currencyCode: preview.currencyCode,
            ...foreignEntryWriteFields(preview),
          },
          { createPayeeIfMissing: std.okCreatePayee[0] },
        );
        await this.writeLimiter.record(userId, "create_transaction");
        const attachments =
          attachmentDtos && attachmentRefs
            ? await this.persistAttachmentsDirect(
                userId,
                tx.id,
                attachmentDtos,
                attachmentRefs,
              )
            : undefined;
        return toolResult({
          id: tx.id,
          date: tx.transactionDate,
          count: 1,
          ...(attachments ? { attachments } : {}),
        });
      }
      // single transfer
      const preview = xfer.okPreviews[0];
      const action = this.actionBuilder.buildCreateTransfer(userId, preview);
      const outcome = await this.emitOrConfirm(
        server,
        ctx,
        userId,
        action,
        `Create this transfer?\nFrom: ${preview.fromAccountName}\nTo: ${preview.toAccountName}\nAmount: ${preview.amount} ${preview.fromCurrencyCode}\nDate: ${preview.transactionDate}${categoryConfirmNote(preview)}`,
      );
      if (isAsk(outcome)) return outcome.ask;
      if (outcome === "relay") return toolResult(RELAY_PREVIEW_SHOWN);
      if (outcome === "declined")
        return toolError(
          "Cancelled: the confirmation was declined, so no transfer was created.",
        );
      const payeeId = await this.resolveTransferPayeeId(userId, preview);
      const result = await this.transactionsService.createTransfer(userId, {
        fromAccountId: preview.fromAccountId,
        toAccountId: preview.toAccountId,
        transactionDate: preview.transactionDate,
        amount: preview.amount,
        fromCurrencyCode: preview.fromCurrencyCode,
        toCurrencyCode: preview.toCurrencyCode,
        exchangeRate: preview.exchangeRate,
        toAmount: preview.toAmount,
        description: preview.description ?? undefined,
        payeeId,
        payeeName: preview.payeeName ?? undefined,
        categoryId: preview.categoryId ?? undefined,
      });
      await this.writeLimiter.record(userId, "create_transfer");
      return toolResult({ id: result.fromTransaction.id, count: 1 });
    }

    if (approvalMode === "individual") {
      const cards: PendingAiAction[] = [
        ...std.okPreviews.map((p, i) =>
          this.actionBuilder.buildCreateTransaction(userId, p, std.okSplits[i]),
        ),
        ...xfer.okPreviews.map((p) =>
          this.actionBuilder.buildCreateTransfer(userId, p),
        ),
      ];
      return this.runIndividual(server, ctx, userId, cards, prepSkipped, [
        ...std.okIndex.map((i) => standardAt[i]),
        ...xfer.okIndex.map((i) => transferAt[i]),
      ]);
    }

    // bulk mode: one card per kind that has ok rows.
    const cards: PendingAiAction[] = [];
    if (std.okPreviews.length > 0) {
      cards.push(
        this.actionBuilder.buildCreateTransactions(
          userId,
          std.okPreviews,
          std.previewRows,
          std.okSplits,
        ),
      );
    }
    if (xfer.okPreviews.length > 0) {
      cards.push(
        this.actionBuilder.buildBatchActions(
          userId,
          "create_transfer",
          xfer.okPreviews.map((p) => this.prepService.transferToBatchRow(p)),
          xfer.previewRows,
        ),
      );
    }
    // Relay: emit each card to the web chat.
    if (
      !ctx.mcpReq.requestState() &&
      (await emitRelayCard(this.relayService, userId, cards[0]))
    ) {
      for (let i = 1; i < cards.length; i++) {
        await emitRelayCard(this.relayService, userId, cards[i]);
      }
      return toolResult(RELAY_PREVIEW_SHOWN);
    }
    const skipped = [...prepSkipped];
    const confirmation = await confirmWrite(
      server,
      ctx,
      `Create ${okCount} transaction(s)?${skipped.length ? ` (${skipped.length} skipped)` : ""}`,
      cards.map((card) => card.descriptor),
    );
    if (isAsk(confirmation)) return confirmation.ask;
    if (confirmation === "declined") {
      return toolError(
        "Cancelled: the confirmation was declined, so nothing was created.",
      );
    }
    // Best-effort per row, as the assistant's confirm is: a row that throws is
    // skipped by its item index and the other rows stay committed.
    const ids: string[] = [];
    for (let i = 0; i < std.okPreviews.length; i++) {
      const preview = std.okPreviews[i];
      const splits = std.okSplits[i];
      let txId: string;
      try {
        const tx = await this.jointRegister.createInAccount(
          userId,
          {
            accountId: preview.accountId,
            amount: preview.amount,
            transactionDate: preview.transactionDate,
            payeeId: preview.payeeId ?? undefined,
            payeeName: preview.payeeName ?? undefined,
            // A split row's categories live in `splits`; the parent has none.
            categoryId: splits ? undefined : (preview.categoryId ?? undefined),
            description: preview.description ?? undefined,
            currencyCode: preview.currencyCode,
            ...foreignEntryWriteFields(preview),
            ...(splits ? { splits: toSplitDtoRows(splits) } : {}),
          },
          { createPayeeIfMissing: std.okCreatePayee[i] },
        );
        txId = tx.id;
      } catch (err) {
        this.logSkippedCommit(standardAt[std.okIndex[i]], err);
        skipped.push({
          index: standardAt[std.okIndex[i]],
          reason: bulkSkipReason(err),
        });
        continue;
      }
      ids.push(txId);
      await this.writeLimiter.record(userId, "create_transaction");
    }
    for (let i = 0; i < xfer.okPreviews.length; i++) {
      const preview = xfer.okPreviews[i];
      let txId: string;
      try {
        const payeeId = await this.resolveTransferPayeeId(userId, preview);
        const result = await this.transactionsService.createTransfer(userId, {
          fromAccountId: preview.fromAccountId,
          toAccountId: preview.toAccountId,
          transactionDate: preview.transactionDate,
          amount: preview.amount,
          fromCurrencyCode: preview.fromCurrencyCode,
          toCurrencyCode: preview.toCurrencyCode,
          exchangeRate: preview.exchangeRate,
          toAmount: preview.toAmount,
          description: preview.description ?? undefined,
          payeeId,
          payeeName: preview.payeeName ?? undefined,
          categoryId: preview.categoryId ?? undefined,
        });
        txId = result.fromTransaction.id;
      } catch (err) {
        this.logSkippedCommit(transferAt[xfer.okIndex[i]], err);
        skipped.push({
          index: transferAt[xfer.okIndex[i]],
          reason: bulkSkipReason(err),
        });
        continue;
      }
      ids.push(txId);
      await this.writeLimiter.record(userId, "create_transfer");
    }
    if (ids.length === 0) {
      return toolError(
        `None of the transactions could be saved.${describeSkippedRows(skipped, items.length)}`,
      );
    }
    return toolResult({ ids, count: ids.length, skipped });
  }

  /**
   * Un-split an investment's cash side: the card lists every line the commit
   * removes and the account each transfer line's leg sits in; the commit is
   * the one service method every surface calls. A `delete_*` card, so a round
   * with no human answer is refused (INV-MCP-005).
   */
  private async manageUnsplit(
    server: McpServer,
    ctx: ServerContext,
    userId: string,
    item: ManageItem,
  ) {
    const preview = await this.prepService.prepareUnsplit(userId, item);
    const budget = await this.writeLimiter.reserve(userId, 1);
    if (budget) return budget;
    const action = this.actionBuilder.buildDeleteCashLegSplits(userId, preview);
    const lines = preview.lines
      .map((line) =>
        line.isTransfer
          ? `transfer with ${unsplitLegAccount(line)} ${line.amount} (its ${line.transferLegReconciled === true ? "reconciled " : ""}transaction in ${unsplitLegAccount(line)} is deleted too)`
          : `${line.categoryName ?? "Uncategorized"} ${line.amount}`,
      )
      .join(", ");
    const outcome = await this.emitOrConfirm(
      server,
      ctx,
      userId,
      action,
      `Un-split the cash side of this investment transaction?\nAccount: ${preview.accountName}\nAmount: ${preview.amount} ${preview.currencyCode} (unchanged)\nDate: ${preview.transactionDate}\nLines removed: ${lines}${preview.isReconciled ? RECONCILED_CONFIRM_NOTE : ""}${unsplitReconciledLegsNote(preview.lines)}`,
    );
    if (isAsk(outcome)) return outcome.ask;
    if (outcome === "relay") return toolResult(RELAY_PREVIEW_SHOWN);
    if (outcome === "declined")
      return toolError(
        "Cancelled: the confirmation was declined, so the transaction was not changed.",
      );
    const descriptor = action.descriptor as DeleteCashLegSplitsDescriptor;
    const tx = await this.transactionsService.unsplitInvestmentCashLeg(
      userId,
      descriptor.transactionId,
      { expectedRevision: descriptor.expectedRevision },
    );
    await this.writeLimiter.record(userId, "delete_cash_leg_splits");
    return toolResult({ id: tx.id, count: 1 });
  }

  private async manageUpdate(
    server: McpServer,
    ctx: ServerContext,
    userId: string,
    items: ManageItem[],
    approvalMode: ApprovalMode,
    attachmentDtos?: AttachmentDto[],
  ) {
    const single = items.length === 1;

    // An empty list of splits is its own card; anything sent beside it,
    // an attachment included, is refused by prepareUnsplit.
    if (single && isUnsplitRequest(items[0])) {
      return this.manageUnsplit(server, ctx, userId, items[0]);
    }

    if (single) {
      const result = await this.prepService.prepareUpdate(
        userId,
        this.toUpdateRow(items[0]),
      );
      const budget = await this.writeLimiter.reserve(userId, 1);
      if (budget) return budget;
      if (result.kind === "transfer" && attachmentDtos) {
        return toolError(
          "Attachments cannot be added to transfers: this transaction is a transfer between accounts.",
        );
      }
      if (result.kind === "transfer") {
        const preview = result.preview;
        const action = this.actionBuilder.buildUpdateTransfer(userId, preview);
        const outcome = await this.emitOrConfirm(
          server,
          ctx,
          userId,
          action,
          `Apply this transfer edit?\nFrom: ${preview.fromAccountName}\nTo: ${preview.toAccountName}\nAmount: ${preview.amount} ${preview.fromCurrencyCode}\nDate: ${preview.transactionDate}${categoryConfirmNote(preview)}${tagConfirmNote(preview)}`,
        );
        if (isAsk(outcome)) return outcome.ask;
        if (outcome === "relay") return toolResult(RELAY_PREVIEW_SHOWN);
        if (outcome === "declined")
          return toolError(
            "Cancelled: the confirmation was declined, so the transfer was not changed.",
          );
        const payeeId = await this.resolveTransferPayeeId(userId, preview);
        const args = updateTransferCommitArgs(
          action.descriptor as UpdateTransferDescriptor,
          payeeId,
        );
        const r = await this.transactionsService.updateTransfer(
          userId,
          preview.transactionId,
          args.dto,
          undefined,
          args.tagChange,
        );
        await this.writeLimiter.record(userId, "update_transfer");
        return toolResult({ id: r.fromTransaction.id, count: 1 });
      }
      const preview = result.preview;
      const splits = result.splits;
      const attachmentRefs = attachmentDtos
        ? await this.prepareAttachmentRefs(
            userId,
            attachmentDtos,
            preview.transactionId,
          )
        : undefined;
      const action = this.actionBuilder.buildUpdateTransaction(
        userId,
        preview,
        splits,
        attachmentRefs,
      );
      const reconciledNote = preview.isReconciled
        ? RECONCILED_CONFIRM_NOTE
        : "";
      const attachmentNote =
        this.attachmentConfirmNote(attachmentRefs) + tagConfirmNote(preview);
      const confirmMessage = splits
        ? `Apply this transaction edit?\nAccount: ${preview.accountName}\nAmount: ${preview.amount} ${preview.currencyCode}${fxConfirmNote(preview)}\nDate: ${preview.transactionDate}\nSplits: ${splits.map((s) => `${s.categoryName} ${s.amount}`).join(", ")}${attachmentNote}${reconciledNote}`
        : `Apply this transaction edit?\nAccount: ${preview.accountName}\nAmount: ${preview.amount} ${preview.currencyCode}${fxConfirmNote(preview)}\nDate: ${preview.transactionDate}${attachmentNote}${reconciledNote}`;
      const outcome = await this.emitOrConfirm(
        server,
        ctx,
        userId,
        action,
        confirmMessage,
      );
      if (isAsk(outcome)) {
        // See manageCreateSplit: the asking round parks nothing it keeps.
        await this.releaseAttachmentRefs(userId, attachmentRefs);
        return outcome.ask;
      }
      if (outcome === "relay") return toolResult(RELAY_PREVIEW_SHOWN);
      if (outcome === "declined") {
        await this.releaseAttachmentRefs(userId, attachmentRefs);
        return toolError(
          "Cancelled: the confirmation was declined, so the transaction was not changed.",
        );
      }
      // What is written is the signed descriptor the user approved, through
      // the mapping every commit path shares.
      const args = updateTransactionCommitArgs(
        action.descriptor as UpdateTransactionDescriptor,
      );
      const tx = await this.jointRegister.updateInAccount(
        userId,
        preview.transactionId,
        args.dto,
        { ...args.options, createPayeeIfMissing: result.createPayee },
      );
      await this.writeLimiter.record(userId, "update_transaction");
      const attachments =
        attachmentDtos && attachmentRefs
          ? await this.persistAttachmentsDirect(
              userId,
              tx.id,
              attachmentDtos,
              attachmentRefs,
            )
          : undefined;
      return toolResult({
        id: tx.id,
        count: 1,
        ...(attachments ? { attachments } : {}),
      });
    }

    if (approvalMode === "individual") {
      const cards: PendingAiAction[] = [];
      const cardItemIndex: number[] = [];
      const skipped: { index: number; reason: string }[] = [];
      for (let i = 0; i < items.length; i++) {
        try {
          const result = await this.prepService.prepareUpdate(
            userId,
            this.toUpdateRow(items[i]),
          );
          cardItemIndex.push(i);
          cards.push(
            result.kind === "transfer"
              ? this.actionBuilder.buildUpdateTransfer(userId, result.preview)
              : this.actionBuilder.buildUpdateTransaction(
                  userId,
                  result.preview,
                  // Without this the resolved lines are dropped and the card
                  // proposes a parent-only edit -- a silent no-op against what
                  // the caller asked for.
                  result.splits,
                ),
          );
        } catch (err) {
          skipped.push({ index: i, reason: this.reason(err) });
        }
      }
      if (cards.length === 0)
        return toolError(
          `None of the transaction edits could be prepared.${describeSkippedRows(skipped, items.length)}`,
        );
      const budget = await this.writeLimiter.reserve(userId, cards.length);
      if (budget) return budget;
      return this.runIndividual(
        server,
        ctx,
        userId,
        cards,
        skipped,
        cardItemIndex,
      );
    }

    // bulk mode
    const bulk = await this.prepService.prepareUpdateBulk(
      userId,
      items.map((i) => this.toUpdateRow(i)),
    );
    if (bulk.okRows.length === 0)
      return toolError(
        `None of the transaction edits could be prepared.${describeSkippedRows(bulk.skipped, items.length)}`,
      );
    const budget = await this.writeLimiter.reserve(userId, bulk.okRows.length);
    if (budget) return budget;
    const action = this.actionBuilder.buildBatchActions(
      userId,
      "update",
      bulk.okRows,
      bulk.previewRows,
    );
    if (
      !ctx.mcpReq.requestState() &&
      (await emitRelayCard(this.relayService, userId, action))
    ) {
      return toolResult(RELAY_PREVIEW_SHOWN);
    }
    const confirmation = await confirmWrite(
      server,
      ctx,
      `Apply ${bulk.okRows.length} transaction edit(s)?${bulk.skipped.length ? ` (${bulk.skipped.length} skipped)` : ""}`,
      action.descriptor,
    );
    if (isAsk(confirmation)) return confirmation.ask;
    if (confirmation === "declined")
      return toolError(
        "Cancelled: the confirmation was declined, so nothing was changed.",
      );
    // Best-effort per row, as the assistant's confirm is: a row that throws is
    // skipped by its original item index and the other rows stay committed.
    const ids: string[] = [];
    const skipped = [...bulk.skipped];
    for (let i = 0; i < bulk.okRows.length; i++) {
      const row = bulk.okRows[i];
      let txId: string;
      try {
        const args = updateTransactionCommitArgs(row);
        const tx = await this.jointRegister.updateInAccount(
          userId,
          row.transactionId,
          args.dto,
          args.options,
        );
        txId = tx.id;
      } catch (err) {
        this.logSkippedCommit(bulk.okIndex[i], err);
        skipped.push({ index: bulk.okIndex[i], reason: bulkSkipReason(err) });
        continue;
      }
      ids.push(txId);
      await this.writeLimiter.record(userId, "update_transaction");
    }
    if (ids.length === 0) {
      return toolError(
        `None of the transaction edits could be saved.${describeSkippedRows(skipped, items.length)}`,
      );
    }
    return toolResult({ ids, count: ids.length, skipped });
  }

  private async manageDelete(
    server: McpServer,
    ctx: ServerContext,
    userId: string,
    items: ManageItem[],
    approvalMode: ApprovalMode,
  ) {
    const single = items.length === 1;

    if (single) {
      const preview = await this.prepService.prepareDelete(
        userId,
        items[0].transactionId as string,
      );
      const budget = await this.writeLimiter.reserve(userId, 1);
      if (budget) return budget;
      const action = this.actionBuilder.buildDeleteTransaction(userId, preview);
      const outcome = await this.emitOrConfirm(
        server,
        ctx,
        userId,
        action,
        `Delete this transaction?\nAccount: ${preview.accountName}\nAmount: ${preview.amount} ${preview.currencyCode}\nDate: ${preview.transactionDate}${preview.splitLine ? splitLineConfirmNote(preview.splitLine) : ""}${preview.transferPair ? TRANSFER_PAIR_CONFIRM_NOTE : ""}${preview.isReconciled ? RECONCILED_CONFIRM_NOTE : ""}`,
      );
      if (isAsk(outcome)) return outcome.ask;
      if (outcome === "relay") return toolResult(RELAY_PREVIEW_SHOWN);
      if (outcome === "declined")
        return toolError(
          "Cancelled: the confirmation was declined, so the transaction was not deleted.",
        );
      await this.jointRegister.removeInAccount(userId, preview.transactionId);
      await this.writeLimiter.record(userId, "delete_transaction");
      return toolResult({ id: preview.transactionId, deleted: true, count: 1 });
    }

    if (approvalMode === "individual") {
      const cards: PendingAiAction[] = [];
      const skipped: { index: number; reason: string }[] = [];
      for (let i = 0; i < items.length; i++) {
        try {
          const preview = await this.prepService.prepareDelete(
            userId,
            items[i].transactionId as string,
          );
          cards.push(
            this.actionBuilder.buildDeleteTransaction(userId, preview),
          );
        } catch (err) {
          skipped.push({ index: i, reason: this.reason(err) });
        }
      }
      if (cards.length === 0)
        return toolError(
          `None of the transactions could be prepared.${describeSkippedRows(skipped, items.length)}`,
        );
      const budget = await this.writeLimiter.reserve(userId, cards.length);
      if (budget) return budget;
      return this.runIndividual(server, ctx, userId, cards, skipped);
    }

    const bulk = await this.prepService.prepareDeleteBulk(
      userId,
      items.map((i) => i.transactionId as string),
    );
    if (bulk.okRows.length === 0)
      return toolError(
        `None of the transactions could be prepared.${describeSkippedRows(bulk.skipped, items.length)}`,
      );
    const budget = await this.writeLimiter.reserve(userId, bulk.okRows.length);
    if (budget) return budget;
    const action = this.actionBuilder.buildBatchActions(
      userId,
      "delete",
      bulk.okRows,
      bulk.previewRows,
    );
    if (
      !ctx.mcpReq.requestState() &&
      (await emitRelayCard(this.relayService, userId, action))
    ) {
      return toolResult(RELAY_PREVIEW_SHOWN);
    }
    const transferLegCount = bulk.previewRows.filter(
      (row) => row.transferPair,
    ).length;
    const splitLegCount = bulk.previewRows.filter(
      (row) => row.splitLine,
    ).length;
    const confirmation = await confirmWrite(
      server,
      ctx,
      `Delete ${bulk.okRows.length} transaction(s)?${bulk.skipped.length ? ` (${bulk.skipped.length} skipped)` : ""}${splitLegCount ? `\n${splitLegCount} of them ${splitLegCount === 1 ? "is a transfer line" : "are transfer lines"} of split transactions: only that line is removed from each split, and the split is re-totalled.` : ""}${transferLegCount ? `\n${transferLegCount} of them ${transferLegCount === 1 ? "is a transfer leg" : "are transfer legs"}: the other leg of each transfer is deleted too.` : ""}`,
      action.descriptor,
    );
    if (isAsk(confirmation)) return confirmation.ask;
    if (confirmation === "declined")
      return toolError(
        "Cancelled: the confirmation was declined, so nothing was deleted.",
      );
    const ids: string[] = [];
    // A row already removed with its partner (the other leg of a transfer, a
    // split parent's leg) counts as deleted; it is not deleted twice.
    const removedIds = new Set<string>();
    // Best-effort per row, like the AI batch: a refused row is reported by its
    // item index and the ids already deleted stay in the result.
    const skipped = [...bulk.skipped];
    for (const [i, row] of bulk.okRows.entries()) {
      if (!removedIds.has(row.transactionId)) {
        try {
          for (const gone of await this.jointRegister.removeInAccount(
            userId,
            row.transactionId,
            { reportRemoved: true },
          )) {
            removedIds.add(gone);
          }
        } catch (err) {
          skipped.push({
            index: bulk.okIndex[i],
            reason: safeErrorMessage(err),
          });
          continue;
        }
        await this.writeLimiter.record(userId, "delete_transaction");
      }
      // A row id listed twice counts once.
      if (!ids.includes(row.transactionId)) ids.push(row.transactionId);
    }
    return toolResult({ ids, count: ids.length, skipped });
  }

  /**
   * Individual mode: emit/confirm one card per item. Relay path emits every
   * card to the web chat; non-relay confirms+writes each one in turn.
   */
  private async runIndividual(
    server: McpServer,
    ctx: ServerContext,
    userId: string,
    cards: PendingAiAction[],
    skipped: { index: number; reason: string }[],
    /** Each card's item index in the call; absent, a card is named by its place in this run. */
    cardItemIndex?: readonly number[],
  ) {
    // Relay path: emit each card; the browser confirms+commits each. Only the
    // round that asks may do this -- see emitOrConfirm.
    if (
      !ctx.mcpReq.requestState() &&
      (await emitRelayCard(this.relayService, userId, cards[0]))
    ) {
      for (let i = 1; i < cards.length; i++) {
        await emitRelayCard(this.relayService, userId, cards[i]);
      }
      return toolResult(RELAY_PREVIEW_SHOWN);
    }
    // Every card is asked in ONE round. A round per card would be 25 rounds on
    // a full batch, and a multi-round-trip flow is two.
    const answers = await confirmWriteMany(
      server,
      ctx,
      confirmItemsForCards(cards, (card) => this.confirmLineFor(card)),
    );
    if (!(answers instanceof Map)) return answers.ask;
    const ids: string[] = [];
    // Shared across the cards: a delete card whose row went with an earlier
    // card's delete (the other leg of a transfer) is reported, not repeated.
    const removedIds = new Set<string>();
    const declinedDeletes: string[] = [];
    for (const [index, card] of cards.entries()) {
      if (answers.get(cardKey(index)) === "declined") {
        if (card.descriptor.type === "delete_transaction") {
          declinedDeletes.push(card.descriptor.transactionId);
        }
        continue;
      }
      let id: string | null;
      try {
        id = await this.commitCard(userId, card, removedIds);
      } catch (err) {
        // Best-effort per card, like the bulk loop: the ids already committed
        // stay in the result. The index is the card's item in the call when
        // the caller mapped it, else the card's place in this run.
        skipped.push({
          index: cardItemIndex?.[index] ?? index,
          reason: safeErrorMessage(err),
        });
        continue;
      }
      // A delete card for a row id listed twice counts once.
      if (id && !(card.type === "delete_transaction" && ids.includes(id))) {
        ids.push(id);
      }
    }
    // A declined delete whose row went with an accepted card's delete (the
    // other leg of its transfer) is gone: say so, not that it survived.
    for (const id of declinedDeletes) {
      if (removedIds.has(id) && !ids.includes(id)) ids.push(id);
    }
    return toolResult({ ids, count: ids.length, skipped });
  }

  private confirmLineFor(card: PendingAiAction): string {
    const p = card.preview;
    switch (card.type) {
      case "create_transfer":
      case "update_transfer":
        return `${card.type === "create_transfer" ? "Create" : "Edit"} transfer?\nFrom: ${p.fromAccountName}\nTo: ${p.toAccountName}\nAmount: ${p.amount} ${p.currencyCode}${categoryConfirmNote(p)}${tagConfirmNote(p)}`;
      case "delete_transaction":
        return `Delete this transaction?\nAccount: ${p.accountName}${p.splitLine ? splitLineConfirmNote(p.splitLine) : ""}${p.transferPair ? TRANSFER_PAIR_CONFIRM_NOTE : ""}${p.isReconciled ? RECONCILED_CONFIRM_NOTE : ""}`;
      case "update_transaction":
        return `Apply this transaction edit?\nAccount: ${p.accountName}\nAmount: ${p.amount} ${p.currencyCode}${fxConfirmNote(p)}${tagConfirmNote(p)}${p.isReconciled ? RECONCILED_CONFIRM_NOTE : ""}`;
      default:
        return `Create this transaction?\nAccount: ${p.accountName}\nAmount: ${p.amount} ${p.currencyCode}${fxConfirmNote(p)}`;
    }
  }

  /** Commit one signed card directly (non-relay individual mode). */
  private async commitCard(
    userId: string,
    card: PendingAiAction,
    removedIds: Set<string>,
  ): Promise<string | null> {
    const d = card.descriptor;
    switch (d.type) {
      case "create_transaction": {
        const tx = await this.jointRegister.createInAccount(
          userId,
          {
            accountId: d.accountId,
            amount: d.amount,
            transactionDate: d.transactionDate,
            payeeId: d.payeeId ?? undefined,
            payeeName: d.payeeName ?? undefined,
            categoryId: d.categoryId ?? undefined,
            description: d.description ?? undefined,
            currencyCode: d.currencyCode,
            ...foreignEntryWriteFields(d),
          },
          { createPayeeIfMissing: d.createPayee === true },
        );
        await this.writeLimiter.record(userId, "create_transaction");
        return tx.id;
      }
      case "create_transfer": {
        const payeeId = await this.resolveTransferPayeeId(userId, d);
        const r = await this.transactionsService.createTransfer(userId, {
          fromAccountId: d.fromAccountId,
          toAccountId: d.toAccountId,
          transactionDate: d.transactionDate,
          amount: d.amount,
          fromCurrencyCode: d.fromCurrencyCode,
          toCurrencyCode: d.toCurrencyCode,
          exchangeRate: d.exchangeRate,
          toAmount: d.toAmount,
          description: d.description ?? undefined,
          payeeId,
          payeeName: d.payeeName ?? undefined,
          categoryId: d.categoryId ?? undefined,
        });
        await this.writeLimiter.record(userId, "create_transfer");
        return r.fromTransaction.id;
      }
      case "update_transaction": {
        const args = updateTransactionCommitArgs(d);
        const tx = await this.jointRegister.updateInAccount(
          userId,
          d.transactionId,
          args.dto,
          args.options,
        );
        await this.writeLimiter.record(userId, "update_transaction");
        return tx.id;
      }
      case "update_transfer": {
        const payeeId = await this.resolveTransferPayeeId(userId, d);
        const args = updateTransferCommitArgs(d, payeeId);
        const r = await this.transactionsService.updateTransfer(
          userId,
          d.transactionId,
          args.dto,
          undefined,
          args.tagChange,
        );
        await this.writeLimiter.record(userId, "update_transfer");
        return r.fromTransaction.id;
      }
      case "delete_transaction": {
        if (!removedIds.has(d.transactionId)) {
          for (const gone of await this.jointRegister.removeInAccount(
            userId,
            d.transactionId,
            { reportRemoved: true },
          )) {
            removedIds.add(gone);
          }
          await this.writeLimiter.record(userId, "delete_transaction");
        }
        return d.transactionId;
      }
      default:
        return null;
    }
  }

  /** A confirmed bulk row the commit refused: the reader gets a safe reason, the log the cause. */
  private logSkippedCommit(index: number, err: unknown): void {
    this.logger.warn(
      `Bulk row ${index} skipped at commit: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  private reason(err: unknown): string {
    if (
      err &&
      typeof err === "object" &&
      "message" in err &&
      typeof (err as { message?: unknown }).message === "string"
    ) {
      return (err as { message: string }).message;
    }
    return "Could not be prepared.";
  }
}
