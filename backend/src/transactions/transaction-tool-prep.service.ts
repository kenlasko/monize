import type { CategoryHolder } from "../categories/category-fit";
import {
  Injectable,
  Inject,
  forwardRef,
  BadRequestException,
  HttpException,
  Logger,
  NotFoundException,
} from "@nestjs/common";
import { AccountsService } from "../accounts/accounts.service";
import {
  TransactionsService,
  CreateTransactionPreview,
  UpdateTransactionPreview,
  DeleteTransactionPreview,
  UnsplitCashLegPreview,
} from "./transactions.service";
import {
  TransactionTransferService,
  CreateTransferPreview,
  UpdateTransferPreview,
} from "./transaction-transfer.service";
import { TransactionAnalyticsService } from "./transaction-analytics.service";
import { TransactionSplitService } from "./transaction-split.service";
import {
  JointAccountMatch,
  JointRegisterService,
} from "./joint-register.service";
import { CreateTransactionSplitDto } from "./dto/create-transaction-split.dto";
import {
  AiActionPreviewRow,
  BatchUpdateTransactionRow,
  BatchDeleteTransactionRow,
  BatchCreateTransferRow,
  ResolvedSplitLine,
  toSplitPreview,
  toSplitRowDescriptor,
} from "../ai/actions/ai-action.types";
import {
  transactionPreviewRow,
  transferPreviewRow,
} from "../ai/actions/ai-action-builder.service";
import { BulkCreateSkip, bulkSkipReason } from "../common/bulk-create.types";
import { didYouMean } from "../common/name-suggestions.util";
import { tr } from "../i18n/translate";
import { TransactionSplit } from "./entities/transaction-split.entity";
import { ExchangeRateService } from "../currencies/exchange-rate.service";
import { resolveFxRateOrNull } from "../common/fx-entry.util";
import {
  ForeignEntryRequest,
  hasForeignEntryRequest,
} from "../common/foreign-entry.util";
import {
  ForeignEntryPreviewRequest,
  foreignEntryWriteFields,
} from "./foreign-entry-preview";
import { carrySplitTags } from "./split-tag-carry.util";
import { updatePreviewRow } from "./update-preview-row.util";
import {
  splitTagChangeWriteFields,
  tagChangeFields,
  tagChangeWriteFields,
} from "../tags/tag-change.util";

/** One category-split line on a create/update row (names; resolved internally). */
export interface SplitLineInput {
  categoryName: string;
  amount: number;
  memo?: string;
  /**
   * Update only: the existing line this one continues (a read tool's
   * `splitId`), whose tags it keeps. Without it a line keeps the tags of an
   * existing line of the same category, and amount and memo where they tell
   * lines apart; an ambiguous match is refused (`carrySplitTags`).
   */
  splitId?: string;
  /** `"ai"` marks a category the AI chose, on the confirmation card only. */
  categorySource?: "ai";
}

/**
 * Standard create-row input (names; resolved internally). A foreign-currency
 * entry gives `originalAmount` and `originalCurrencyCode`, with `amount` (what
 * the account was charged), `exchangeRate`, both or neither
 * (`resolveForeignEntry`); `amount` is then optional.
 */
export interface CreateRowInput extends ForeignEntryRequest {
  accountName: string;
  amount?: number;
  date: string;
  payeeName?: string;
  categoryName?: string;
  description?: string;
  createPayeeIfMissing?: boolean;
  /** Category splits; when present the transaction is created as a split. */
  splits?: SplitLineInput[];
  /**
   * The row asks for files to be attached. A joint account's row is the
   * owner's and takes none from the grantee (the REST attachment routes are
   * the owner's too), so it is refused before a card is built.
   */
  hasAttachments?: boolean;
}

/** Transfer create-row input (names; resolved internally). */
export interface TransferRowInput {
  /**
   * Refused on a transfer, whose legs each carry their own account's currency:
   * accepted here only so the refusal can name them instead of dropping them.
   */
  originalAmount?: number;
  originalCurrencyCode?: string;
  fromAccountName: string;
  toAccountName: string;
  amount: number;
  date: string;
  description?: string;
  payeeName?: string;
  categoryName?: string;
  createPayeeIfMissing?: boolean;
  exchangeRate?: number;
  toAmount?: number;
}

/**
 * Update-row input (names; resolved internally; >=1 mutable field). The
 * foreign-currency fields change the row's entry, its own figures filling in
 * the rest; the account's own currency as `originalCurrencyCode` clears it.
 */
export interface UpdateRowInput extends ForeignEntryRequest {
  transactionId: string;
  amount?: number;
  date?: string;
  payeeName?: string;
  categoryName?: string;
  description?: string;
  createPayeeIfMissing?: boolean;
  /** Category splits; when present the transaction's split set is replaced. */
  splits?: SplitLineInput[];
  /**
   * Tag names to ADD (created at confirm when missing); the tags the row
   * carries stay. Sent by `manage_transactions` (`addTagNames`) and by the
   * review queue from an email-receipt profile's `tag`. On a transfer both
   * legs get them.
   */
  tagNames?: string[];
  /**
   * Tag names to REMOVE; a name the row does not carry is no change, one the
   * user has no tag for is refused. On a transfer, from both legs.
   */
  removeTagNames?: string[];
  /**
   * Tag changes on existing split lines of a split transaction, by the
   * `splitId` a read tool returned: names to add (created at confirm when
   * missing) and remove on that line only; the line's amount, category and
   * other tags stay. Not with `splits` (a replaced line keeps its tags by its
   * `splitId`), and not on a transfer.
   */
  splitTags?: {
    splitId: string;
    addTagNames?: string[];
    removeTagNames?: string[];
  }[];
  /**
   * The reference number ("Ref #") to set. Set by the review queue from an
   * email receipt's order number; the chat and MCP tools do not send it.
   * Standard edits only: a transfer ignores it.
   */
  referenceNumber?: string;
  /** `"ai"` marks `categoryName` as chosen by the AI, on the confirmation card only. */
  categorySource?: "ai";
  /** The edit asks for files to be attached; refused on a joint row (see `CreateRowInput`). */
  hasAttachments?: boolean;
}

/** The user's open joint accounts, loaded at most once per tool call. */
type JointAccountsLoader = () => Promise<JointAccountMatch[]>;

/**
 * The account a create row lands in: one of the user's own open accounts, or
 * one shared with them as joint (`joint` set), whose row is the owner's.
 */
interface CreateRowAccount {
  id: string;
  name: string;
  currencyCode: string;
  joint?: JointAccountMatch;
  /**
   * A joint account of the same name the user's own account was taken over:
   * reachable by its id, which the reply says.
   */
  shadowedJoint?: JointAccountMatch;
}

export interface PrepareCreateResult {
  okPreviews: CreateTransactionPreview[];
  okCreatePayee: boolean[];
  /** Aligned with `okPreviews`: the row's resolved split lines, absent on a single-category row. */
  okSplits: (ResolvedSplitLine[] | undefined)[];
  okIndex: number[];
  previewRows: AiActionPreviewRow[];
  skipped: { index: number; reason: string }[];
}

export interface PrepareCreateTransferResult {
  okPreviews: CreateTransferPreview[];
  okIndex: number[];
  previewRows: AiActionPreviewRow[];
  skipped: { index: number; reason: string }[];
}

/** Single update result: either a standard edit or a transfer edit. */
export type PrepareUpdateResult =
  | {
      kind: "standard";
      preview: UpdateTransactionPreview;
      createPayee: boolean;
      /** Resolved category splits when the edit replaces the split set. */
      splits?: ResolvedSplitLine[];
    }
  | { kind: "transfer"; preview: UpdateTransferPreview };

/**
 * An update item whose `splits` is an empty array asks to un-split an
 * investment's cash side (`TransactionsService.unsplitInvestmentCashLeg`): the
 * repair the refusal of its trade names. No other edit of a row empties its
 * split set through the tools, which require two lines or more.
 */
export function isUnsplitRequest(item: { splits?: unknown }): boolean {
  return Array.isArray(item.splits) && item.splits.length === 0;
}

type UnsplitLine = UnsplitCashLegPreview["lines"][number];

/**
 * The account an un-split transfer line's leg sits in, as the model reads
 * it: its name, or "another account" when the name cannot be read (the line
 * is still a transfer, and that leg is still deleted).
 */
export function unsplitLegAccount(line: UnsplitLine): string {
  return line.transferAccountName || "another account";
}

/**
 * The clause an un-split's summary adds for its transfer lines, naming the
 * accounts whose transaction goes with them; empty when no line is one, so
 * the model never warns of a deletion the commit does not make.
 */
export function unsplitTransferClause(lines: readonly UnsplitLine[]): string {
  const accounts = [
    ...new Set(lines.filter((l) => l.isTransfer).map(unsplitLegAccount)),
  ];
  return accounts.length === 0
    ? ""
    : `, and each transfer line's transaction in ${accounts.join(", ")} with it`;
}

/**
 * The warning for transfer lines whose transaction in the other account is
 * reconciled: deleting it changes a completed reconciliation there. Empty
 * when none is.
 */
export function unsplitReconciledLegsNote(
  lines: readonly UnsplitLine[],
): string {
  const accounts = [
    ...new Set(
      lines
        .filter((l) => l.isTransfer && l.transferLegReconciled === true)
        .map(unsplitLegAccount),
    ),
  ];
  return accounts.length === 0
    ? ""
    : ` The transaction in ${accounts.join(", ")} that goes with it is reconciled: deleting it changes a completed reconciliation there.`;
}

/**
 * What an un-split request may carry beside its empty `splits`: the row, and
 * a flag that only qualifies a payee name, which the request has none of.
 */
const UNSPLIT_REQUEST_FIELDS: ReadonlySet<string> = new Set([
  "transactionId",
  "splits",
  "createPayeeIfMissing",
]);

/** The refusal of an un-split request sent beside anything else, or in a batch. */
function unsplitOnItsOwnError(): BadRequestException {
  return new BadRequestException(
    tr(
      "errors.transactions.unsplitOnItsOwn",
      "An empty list of splits un-splits the cash side of an investment transaction. Send it as a single update of that transaction, with no other change.",
    ),
  );
}

export interface PrepareUpdateBulkResult {
  okRows: BatchUpdateTransactionRow[];
  previewRows: AiActionPreviewRow[];
  okIndex: number[];
  skipped: BulkCreateSkip[];
}

export interface PrepareDeleteBulkResult {
  okRows: BatchDeleteTransactionRow[];
  previewRows: AiActionPreviewRow[];
  okIndex: number[];
  skipped: BulkCreateSkip[];
}

/**
 * Shared name-resolution + preview-building for the unified `manage_transactions`
 * tool. Both tool surfaces (AI Assistant tool executor and MCP server) delegate
 * here so they stay thin adapters with identical behaviour (CLAUDE.md repo rule).
 *
 * Single-item resolution failures throw an HttpException (4xx) so the surfaces
 * map them to user-facing messages exactly as they already do; bulk variants are
 * best-effort, collecting per-row skips instead of aborting the batch.
 */
@Injectable()
export class TransactionToolPrepService {
  private readonly logger = new Logger(TransactionToolPrepService.name);

  constructor(
    @Inject(forwardRef(() => AccountsService))
    private readonly accountsService: AccountsService,
    @Inject(forwardRef(() => TransactionsService))
    private readonly transactionsService: TransactionsService,
    private readonly transferService: TransactionTransferService,
    @Inject(forwardRef(() => TransactionAnalyticsService))
    private readonly analyticsService: TransactionAnalyticsService,
    private readonly splitService: TransactionSplitService,
    private readonly exchangeRateService: ExchangeRateService,
    private readonly jointRegister: JointRegisterService,
  ) {}

  /**
   * The user's open joint accounts, read once per tool call however many of
   * its rows ask (`JointRegisterService.openJointAccounts`).
   */
  private jointAccountsLoader(userId: string): JointAccountsLoader {
    let loaded: Promise<JointAccountMatch[]> | undefined;
    return () => (loaded ??= this.jointRegister.openJointAccounts(userId));
  }

  /**
   * The account a create row names: the user's own open account of that name
   * first, as before, else an open account another user shares with them as
   * joint (issue #2953), by name or by the id `list_accounts` gave.
   */
  private async resolveCreateAccount(
    userId: string,
    name: string,
    loadJoint: JointAccountsLoader = this.jointAccountsLoader(userId),
  ): Promise<CreateRowAccount | undefined> {
    const own = await this.accountsService.resolveByName(userId, name);
    if (own) {
      const wanted = name.toLowerCase();
      const shadowedJoint = (await loadJoint()).find(
        (a) => a.name.toLowerCase() === wanted,
      );
      return shadowedJoint ? { ...own, shadowedJoint } : own;
    }
    const joint = await this.findJointAccount(name, loadJoint);
    return joint
      ? {
          id: joint.id,
          name: joint.name,
          currencyCode: joint.currencyCode,
          joint,
        }
      : undefined;
  }

  /**
   * The open joint account `name` names: its id, or its name
   * (case-insensitive). Two joint accounts of one name (each shared by a
   * different owner) are refused with their ids rather than one picked: the
   * row would land on whichever ledger came first.
   */
  private async findJointAccount(
    name: string,
    loadJoint: JointAccountsLoader,
  ): Promise<JointAccountMatch | undefined> {
    const joint = await loadJoint();
    const byId = joint.find((a) => a.id === name);
    if (byId) return byId;
    const wanted = name.toLowerCase();
    const matches = joint.filter((a) => a.name.toLowerCase() === wanted);
    if (matches.length > 1) {
      throw new BadRequestException(
        `More than one account shared with the user is named "${name}": ${matches
          .map((a) => `${a.ownerLabel}'s (id ${a.id})`)
          .join(
            ", ",
          )}. Ask the user which one, and send its id as the account name.`,
      );
    }
    return matches[0];
  }

  /**
   * Why a transfer naming an account shared with the user as joint is
   * refused, or null when the name is not one: the assistant's transfer path
   * is same-owner only (as its transfer edits are), and "unknown account"
   * would tell the user the account does not exist (#2953).
   */
  private async jointTransferRefusal(
    name: string,
    loadJoint: JointAccountsLoader,
  ): Promise<string | null> {
    const wanted = name.toLowerCase();
    const joint = (await loadJoint()).find(
      (a) => a.id === name || a.name.toLowerCase() === wanted,
    );
    return joint
      ? `"${joint.name}" is ${joint.ownerLabel}'s account shared with the user as joint, and the assistant cannot record a transfer into or out of it. The user can record the transfer from the Transactions screen.`
      : null;
  }

  /**
   * Preview a create row in a joint account. The row is the owner's: its
   * category is one of the owner's, its payee one of the owner's payees or a
   * new one on the owner's ledger (when the grant allows it, never free text),
   * and it has no split lines; `JointRegisterService.previewCreate` previews
   * it as the owner, the identity its commit (`createInAccount`) writes under.
   */
  private async previewJointCreate(
    userId: string,
    joint: JointAccountMatch,
    row: CreateRowInput,
  ): Promise<CreateTransactionPreview> {
    if (row.splits) {
      throw new BadRequestException(
        tr(
          "errors.delegation.jointSplitsNotAllowed",
          "Split transactions in a shared account can only be managed by the owner.",
        ),
      );
    }
    if (row.hasAttachments) {
      throw new BadRequestException(
        `Files cannot be attached to a transaction in "${joint.name}", which is ${joint.ownerLabel}'s account shared with the user. Send the transaction again without attachments and tell the user the file was not attached.`,
      );
    }
    // The grant first: a row the user may not add is refused as such, before
    // anything is resolved against the owner's ledger.
    await this.jointRegister.assertMayCreate(userId, joint.id);
    let categoryId: string | undefined;
    if (row.categoryName) {
      // The owner's categories are readable in the grantee's own session
      // (the migration-134 read arm), as on the joint register's pickers.
      const resolved = await this.resolveCategoryId(
        joint.ownerUserId,
        row.categoryName,
        "category",
      );
      if (!resolved) {
        const names = await this.jointRegister.ownerCategoryNames(
          userId,
          joint.id,
        );
        throw new NotFoundException(
          `Unknown category: ${row.categoryName}. "${joint.name}" is ${joint.ownerLabel}'s account shared with the user, so its transactions take ${joint.ownerLabel}'s categories, not the user's.${didYouMean(row.categoryName, names)}`,
        );
      }
      categoryId = resolved;
    }
    const preview = await this.jointRegister.previewCreate(userId, {
      accountId: joint.id,
      amount: row.amount,
      transactionDate: row.date,
      payeeName: row.payeeName,
      categoryId,
      description: row.description,
      foreignEntry: this.foreignEntryOf(row),
    });
    if (preview.payeeWillBeCreated && row.createPayeeIfMissing === false) {
      throw new BadRequestException(
        `"${row.payeeName}" is not one of ${joint.ownerLabel}'s payees, and a transaction in a shared account cannot carry a payee as free text. Use one of the owner's payees, or let the payee be created on approval.`,
      );
    }
    return { ...preview, jointOwnerName: joint.ownerLabel };
  }

  /**
   * A row's foreign-currency figures for `previewCreate` / `previewUpdate`,
   * with the market-rate lookup used when the caller gave neither the amount
   * charged nor a rate; `undefined` when the row names none.
   */
  private foreignEntryOf(
    row: ForeignEntryRequest,
  ): ForeignEntryPreviewRequest | undefined {
    if (!hasForeignEntryRequest(row)) return undefined;
    return {
      originalAmount: row.originalAmount,
      originalCurrencyCode: row.originalCurrencyCode,
      exchangeRate: row.exchangeRate,
      lookupRate: (from, to, date) =>
        resolveFxRateOrNull(this.exchangeRateService, from, to, date),
    };
  }

  /**
   * A transfer moves money between two accounts, each leg in its own
   * account's currency; a cross-currency one takes `exchangeRate` or
   * `toAmount`, never a foreign entry. Refused rather than dropped.
   */
  private assertNoForeignEntryOnTransfer(row: {
    originalAmount?: number;
    originalCurrencyCode?: string;
  }): void {
    if (
      row.originalAmount !== undefined ||
      row.originalCurrencyCode !== undefined
    ) {
      throw new BadRequestException(
        tr(
          "errors.transactions.fxEntryNotOnTransfer",
          "originalAmount and originalCurrencyCode are for a transaction in one account. A transfer between accounts in different currencies takes exchangeRate or toAmount when it is created.",
        ),
      );
    }
  }

  /**
   * The category a model's name lands as, on a row of `holder`: among the
   * categories that fit it, a Transfer category first on a transfer; a name
   * that names only a Transfer category is refused on an ordinary row or a
   * split's category line, with the reason (INV-CATEGORY-001).
   */
  private async resolveCategoryId(
    userId: string,
    categoryName: string,
    holder: CategoryHolder,
  ): Promise<string | null> {
    return this.analyticsService.resolveLlmCategoryIdFor(
      userId,
      categoryName,
      holder,
    );
  }

  /**
   * `resolveCategoryId` for a row of a batch: a refusal is the row's skip
   * reason, never a throw that loses the other rows.
   */
  private async resolveRowCategory(
    userId: string,
    categoryName: string,
    holder: CategoryHolder,
  ): Promise<{ id: string } | { reason: string }> {
    try {
      const id = await this.resolveCategoryId(userId, categoryName, holder);
      return id ? { id } : { reason: `Unknown category: ${categoryName}` };
    } catch (error) {
      if (error instanceof BadRequestException) {
        return { reason: error.message };
      }
      throw error;
    }
  }

  /**
   * Resolve each split line's category name to an id and validate that the
   * lines sum to `transactionAmount` (reusing the domain rule). Category splits
   * only -- the tool does not expose transfer/investment splits. Throws on an
   * unknown category or an invalid sum so the single-card path surfaces a 4xx.
   */
  private async resolveSplits(
    userId: string,
    splits: SplitLineInput[],
    transactionAmount: number,
    /** The parent account's currency: the lines are held to its places. */
    currencyCode: string,
  ): Promise<ResolvedSplitLine[]> {
    const resolved: ResolvedSplitLine[] = [];
    for (const line of splits) {
      const categoryId = await this.resolveCategoryId(
        userId,
        line.categoryName,
        "category",
      );
      if (!categoryId) throw this.unknownCategoryError(line.categoryName);
      resolved.push({
        categoryId,
        categoryName: line.categoryName,
        amount: line.amount,
        memo: line.memo ?? null,
        ...(line.categorySource === "ai"
          ? { categorySource: "ai" as const }
          : {}),
      });
    }
    // Reuse the domain sum/sign validation so the preview rejects bad splits
    // the same way the REST endpoint and confirm step would.
    const dtos = resolved.map<CreateTransactionSplitDto>((s) => ({
      categoryId: s.categoryId,
      amount: s.amount,
      memo: s.memo ?? undefined,
    }));
    await this.splitService.validateSplitsInCurrency(
      dtos,
      transactionAmount,
      currencyCode,
    );
    return resolved;
  }

  private unknownCategoryError(categoryName: string): NotFoundException {
    return new NotFoundException(
      `Unknown category: ${categoryName}. Call list_categories to look up valid names; subcategories can be referenced as "Parent: Child".`,
    );
  }

  /**
   * Build a "did you mean" fragment for an account name that failed to resolve,
   * so the model can self-correct without a separate list_accounts round trip.
   * Loaded only on the failure path (rare), so the extra query is cheap.
   */
  private async accountSuggestion(
    userId: string,
    name: string,
    loadJoint: JointAccountsLoader = this.jointAccountsLoader(userId),
  ): Promise<string> {
    // Best-effort: a suggestion lookup must never break the underlying
    // "unknown account" error, so swallow any failure and offer no hint.
    try {
      const accounts = await this.accountsService.findAll(userId, true);
      // The open accounts shared with the user as joint take a create too.
      const joint = await loadJoint();
      return didYouMean(name, [
        ...accounts.map((a) => a.name),
        ...joint.map((a) => a.name),
      ]);
    } catch {
      return "";
    }
  }

  /**
   * Resolve + preview each standard create row best-effort. Mirrors the logic
   * that previously lived in ToolExecutorService.createTransactionsAction and the
   * MCP create_transactions handler -- this method replaces that duplication.
   */
  async prepareCreate(
    userId: string,
    rows: CreateRowInput[],
  ): Promise<PrepareCreateResult> {
    const okPreviews: CreateTransactionPreview[] = [];
    const okCreatePayee: boolean[] = [];
    const okSplits: (ResolvedSplitLine[] | undefined)[] = [];
    const okIndex: number[] = [];
    const previewRows: AiActionPreviewRow[] = [];
    const skipped: { index: number; reason: string }[] = [];
    const loadJoint = this.jointAccountsLoader(userId);

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const createPayeeIfMissing = row.createPayeeIfMissing ?? true;
      const base: AiActionPreviewRow = {
        status: "error",
        accountName: row.accountName,
        amount: row.amount,
        transactionDate: row.date,
        payeeName: row.payeeName ?? null,
        categoryName: row.categoryName ?? null,
        description: row.description ?? null,
        // No foreign-entry figures on a row that failed: its currency code is
        // unvalidated, and the card formats the code it is given.
      };

      let account: CreateRowAccount | undefined;
      try {
        account = await this.resolveCreateAccount(
          userId,
          row.accountName,
          loadJoint,
        );
      } catch (err) {
        // A name two joint accounts share: the row's skip reason.
        const reason = bulkSkipReason(err);
        skipped.push({ index: i, reason });
        previewRows.push({ ...base, error: reason });
        continue;
      }
      if (!account) {
        const reason = `Unknown account: ${row.accountName}`;
        skipped.push({ index: i, reason });
        previewRows.push({ ...base, error: reason });
        continue;
      }

      if (account.joint) {
        try {
          const preview = await this.previewJointCreate(
            userId,
            account.joint,
            row,
          );
          okPreviews.push(preview);
          // The joint commit creates an unmatched payee on the owner's ledger.
          okCreatePayee.push(true);
          okSplits.push(undefined);
          okIndex.push(i);
          previewRows.push(transactionPreviewRow(preview));
        } catch (err) {
          const reason = bulkSkipReason(err);
          skipped.push({ index: i, reason });
          previewRows.push({ ...base, error: reason });
        }
        continue;
      }

      // A split row carries its categories in `splits`; the parent has none.
      let categoryId: string | undefined;
      if (!row.splits && row.categoryName) {
        const resolved = await this.resolveRowCategory(
          userId,
          row.categoryName,
          "category",
        );
        if ("reason" in resolved) {
          const { reason } = resolved;
          skipped.push({ index: i, reason });
          previewRows.push({ ...base, error: reason });
          continue;
        }
        categoryId = resolved.id;
      }

      try {
        const preview = await this.transactionsService.previewCreate(userId, {
          accountId: account.id,
          amount: row.amount,
          transactionDate: row.date,
          payeeName: row.payeeName,
          categoryId,
          description: row.description,
          createPayeeIfMissing,
          hasSplits: !!row.splits,
          foreignEntry: this.foreignEntryOf(row),
        });
        // The lines sum to the amount the row will store (a foreign entry may
        // have worked it out); a bad sum skips the row.
        const splits = row.splits
          ? await this.resolveSplits(
              userId,
              row.splits,
              preview.amount,
              account.currencyCode,
            )
          : undefined;
        okPreviews.push(preview);
        okCreatePayee.push(createPayeeIfMissing);
        okSplits.push(splits);
        okIndex.push(i);
        previewRows.push({
          ...transactionPreviewRow(preview),
          ...(splits
            ? { categoryName: null, splits: splits.map(toSplitPreview) }
            : {}),
        });
      } catch (err) {
        const reason = bulkSkipReason(err);
        skipped.push({ index: i, reason });
        previewRows.push({ ...base, error: reason });
      }
    }

    return {
      okPreviews,
      okCreatePayee,
      okSplits,
      okIndex,
      previewRows,
      skipped,
    };
  }

  /** Resolve + preview each transfer create row best-effort. */
  async prepareCreateTransfer(
    userId: string,
    rows: TransferRowInput[],
  ): Promise<PrepareCreateTransferResult> {
    const okPreviews: CreateTransferPreview[] = [];
    const okIndex: number[] = [];
    const previewRows: AiActionPreviewRow[] = [];
    const skipped: { index: number; reason: string }[] = [];

    const loadJoint = this.jointAccountsLoader(userId);
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const base: AiActionPreviewRow = {
        status: "error",
        accountName: row.fromAccountName,
        fromAccountName: row.fromAccountName,
        toAccountName: row.toAccountName,
        amount: row.amount,
        transactionDate: row.date,
        description: row.description ?? null,
        payeeName: row.payeeName ?? null,
        categoryName: row.categoryName ?? null,
      };

      const fromAccount = await this.accountsService.resolveByName(
        userId,
        row.fromAccountName,
      );
      if (!fromAccount) {
        const reason =
          (await this.jointTransferRefusal(row.fromAccountName, loadJoint)) ??
          `Unknown account: ${row.fromAccountName}`;
        skipped.push({ index: i, reason });
        previewRows.push({ ...base, error: reason });
        continue;
      }
      const toAccount = await this.accountsService.resolveByName(
        userId,
        row.toAccountName,
      );
      if (!toAccount) {
        const reason =
          (await this.jointTransferRefusal(row.toAccountName, loadJoint)) ??
          `Unknown account: ${row.toAccountName}`;
        skipped.push({ index: i, reason });
        previewRows.push({ ...base, error: reason });
        continue;
      }

      let categoryId: string | undefined;
      if (row.categoryName) {
        const resolved = await this.resolveRowCategory(
          userId,
          row.categoryName,
          "transfer",
        );
        if ("reason" in resolved) {
          const { reason } = resolved;
          skipped.push({ index: i, reason });
          previewRows.push({ ...base, error: reason });
          continue;
        }
        categoryId = resolved.id;
      }

      try {
        this.assertNoForeignEntryOnTransfer(row);
        const preview = await this.transferService.previewCreateTransfer(
          userId,
          {
            fromAccountId: fromAccount.id,
            toAccountId: toAccount.id,
            amount: row.amount,
            transactionDate: row.date,
            exchangeRate: row.exchangeRate,
            toAmount: row.toAmount,
            description: row.description,
            payeeName: row.payeeName,
            createPayeeIfMissing: row.createPayeeIfMissing ?? true,
            categoryId,
          },
        );
        okPreviews.push(preview);
        okIndex.push(i);
        previewRows.push(transferPreviewRow(preview));
      } catch (err) {
        const reason = bulkSkipReason(err);
        skipped.push({ index: i, reason });
        previewRows.push({ ...base, error: reason });
      }
    }

    return { okPreviews, okIndex, previewRows, skipped };
  }

  /**
   * Resolve + preview a single create transfer row, throwing on failure (single
   * card path).
   */
  async prepareCreateTransferSingle(
    userId: string,
    row: TransferRowInput,
  ): Promise<CreateTransferPreview> {
    this.assertNoForeignEntryOnTransfer(row);
    const loadJoint = this.jointAccountsLoader(userId);
    const fromAccount = await this.accountsService.resolveByName(
      userId,
      row.fromAccountName,
    );
    if (!fromAccount) {
      const refusal = await this.jointTransferRefusal(
        row.fromAccountName,
        loadJoint,
      );
      if (refusal) throw new BadRequestException(refusal);
      throw new NotFoundException(
        `Unknown account: ${row.fromAccountName}.${await this.accountSuggestion(userId, row.fromAccountName, loadJoint)} Use an exact name from the user's account list.`,
      );
    }
    const toAccount = await this.accountsService.resolveByName(
      userId,
      row.toAccountName,
    );
    if (!toAccount) {
      const refusal = await this.jointTransferRefusal(
        row.toAccountName,
        loadJoint,
      );
      if (refusal) throw new BadRequestException(refusal);
      throw new NotFoundException(
        `Unknown account: ${row.toAccountName}.${await this.accountSuggestion(userId, row.toAccountName, loadJoint)} Use an exact name from the user's account list.`,
      );
    }
    let categoryId: string | undefined;
    if (row.categoryName) {
      const resolved = await this.resolveCategoryId(
        userId,
        row.categoryName,
        "transfer",
      );
      if (!resolved) throw this.unknownCategoryError(row.categoryName);
      categoryId = resolved;
    }
    return this.transferService.previewCreateTransfer(userId, {
      fromAccountId: fromAccount.id,
      toAccountId: toAccount.id,
      amount: row.amount,
      transactionDate: row.date,
      exchangeRate: row.exchangeRate,
      toAmount: row.toAmount,
      description: row.description,
      payeeName: row.payeeName,
      createPayeeIfMissing: row.createPayeeIfMissing ?? true,
      categoryId,
    });
  }

  /**
   * Resolve + preview a single create row, throwing on failure (single card).
   */
  async prepareCreateSingle(
    userId: string,
    row: CreateRowInput,
  ): Promise<{
    preview: CreateTransactionPreview;
    createPayee: boolean;
    splits?: ResolvedSplitLine[];
    /** Set when the row lands in an account shared with the user as joint. */
    joint?: JointAccountMatch;
    /** A joint account of the same name the user's own one was taken over. */
    shadowedJoint?: JointAccountMatch;
  }> {
    const createPayee = row.createPayeeIfMissing ?? true;
    const loadJoint = this.jointAccountsLoader(userId);
    const account = await this.resolveCreateAccount(
      userId,
      row.accountName,
      loadJoint,
    );
    if (!account) {
      throw new NotFoundException(
        `Unknown account: ${row.accountName}.${await this.accountSuggestion(userId, row.accountName, loadJoint)} Use an exact name from the user's account list.`,
      );
    }
    if (account.joint) {
      const preview = await this.previewJointCreate(userId, account.joint, row);
      // The joint commit creates an unmatched payee on the owner's ledger.
      return { preview, createPayee: true, joint: account.joint };
    }
    // A split row carries its categories in the splits array; the parent has no
    // single category.
    let categoryId: string | undefined;
    if (!row.splits && row.categoryName) {
      const resolved = await this.resolveCategoryId(
        userId,
        row.categoryName,
        "category",
      );
      if (!resolved) throw this.unknownCategoryError(row.categoryName);
      categoryId = resolved;
    }
    const preview = await this.transactionsService.previewCreate(userId, {
      accountId: account.id,
      amount: row.amount,
      transactionDate: row.date,
      payeeName: row.payeeName,
      categoryId,
      description: row.description,
      createPayeeIfMissing: createPayee,
      hasSplits: !!row.splits,
      foreignEntry: this.foreignEntryOf(row),
    });
    // The lines sum to the amount the row will store, which a foreign entry
    // may have worked out.
    const splits = row.splits
      ? await this.resolveSplits(
          userId,
          row.splits,
          preview.amount,
          account.currencyCode,
        )
      : undefined;
    return {
      preview,
      createPayee,
      splits,
      ...(account.shadowedJoint
        ? { shadowedJoint: account.shadowedJoint }
        : {}),
    };
  }

  /**
   * The card for an un-split request (`isUnsplitRequest`), from the preview
   * the app's dialog reads (`previewUnsplitInvestmentCashLeg`): the lines it
   * removes and the accounts their legs sit in. Takes the tool's item as the
   * model sent it, so a field the update mapping does not carry (an
   * attachment, an account) is refused with the rest rather than dropped.
   */
  async prepareUnsplit(
    userId: string,
    item: object,
  ): Promise<UnsplitCashLegPreview> {
    const { transactionId } = item as { transactionId?: unknown };
    const others = Object.entries(item).filter(
      ([key, value]) =>
        !UNSPLIT_REQUEST_FIELDS.has(key) &&
        value !== undefined &&
        !(Array.isArray(value) && value.length === 0),
    );
    if (others.length > 0 || typeof transactionId !== "string") {
      throw unsplitOnItsOwnError();
    }
    return this.transactionsService.previewUnsplitInvestmentCashLeg(
      userId,
      transactionId,
    );
  }

  /**
   * Resolve + preview a single update, auto-detecting a transfer. Throws on
   * failure (single card path / single-item resolution failure).
   */
  async prepareUpdate(
    userId: string,
    item: UpdateRowInput,
  ): Promise<PrepareUpdateResult> {
    // An un-split is its own single card (prepareUnsplit); a batch row
    // reaching here is refused, never read as a split edit with no lines.
    if (isUnsplitRequest(item)) throw unsplitOnItsOwnError();
    // A row in an account shared with the user as joint is the owner's.
    if (await this.jointRegister.takesJointPath(userId, item.transactionId)) {
      return this.prepareJointUpdate(userId, item);
    }
    const existing = await this.transactionsService.findOne(
      userId,
      item.transactionId,
    );

    if (item.splitTags?.length && item.splits) {
      throw new BadRequestException(
        tr(
          "errors.tags.splitTagsWithSplits",
          "splitTags cannot be sent with splits. A replaced line keeps its tags when it names its splitId; change the lines' tags in a separate edit.",
        ),
      );
    }
    if (this.transferService.isTransfer(existing)) {
      this.assertNoForeignEntryOnTransfer(item);
      // The transfer edit takes no rate, so one sent would be dropped while the
      // model reports it changed.
      if (item.exchangeRate !== undefined) {
        throw new BadRequestException(
          tr(
            "errors.transactions.transferRateNotEditable",
            "A transfer's exchange rate cannot be changed here. Edit the transfer from the Transactions screen to change its rate.",
          ),
        );
      }
      if (item.splits) {
        throw new BadRequestException(
          "A transfer cannot be converted into a split transaction.",
        );
      }
      if (item.splitTags?.length) {
        throw new BadRequestException(
          tr(
            "errors.tags.splitTagsNotSplit",
            "splitTags changes the tags on a split transaction's lines, and this transaction is not split. Use addTagNames and removeTagNames for its own tags.",
          ),
        );
      }
      await this.assertNotCrossOwnerTransfer(userId, existing);
      // A transfer carries an optional spending category on both legs (the web
      // UI supports this). Resolve a provided category name to an id so the
      // edit persists it, matching the standard-transaction path.
      let categoryId: string | null | undefined;
      if (item.categoryName !== undefined) {
        if (item.categoryName) {
          const resolved = await this.resolveCategoryId(
            userId,
            item.categoryName,
            "transfer",
          );
          if (!resolved) throw this.unknownCategoryError(item.categoryName);
          categoryId = resolved;
        } else {
          categoryId = null;
        }
      }
      const preview = await this.transferService.previewUpdateTransfer(
        userId,
        item.transactionId,
        {
          amount: item.amount,
          transactionDate: item.date,
          description: item.description,
          payeeName: item.payeeName,
          createPayeeIfMissing: item.createPayeeIfMissing ?? true,
          categoryId,
        },
        this.transactionsService.findOne.bind(this.transactionsService),
      );
      const tagChange = await this.transactionsService.previewTransferTagChange(
        userId,
        item.transactionId,
        item.tagNames ?? [],
        item.removeTagNames ?? [],
      );
      // An edit that asked only for tags the transfer already has (or does not
      // have) changes nothing: refused like the standard path, never offered as
      // a card that rewrites the transfer from this snapshot.
      const fieldChange = preview.changesFields !== false;
      const tagChanges =
        tagChange.tagNames.length > 0 || tagChange.removeTagIds.length > 0;
      const askedForTags =
        (item.tagNames?.length ?? 0) > 0 ||
        (item.removeTagNames?.length ?? 0) > 0;
      if (!fieldChange && askedForTags && !tagChanges) {
        throw new BadRequestException(
          tr(
            "errors.tags.nothingToChange",
            "Nothing to change: the transaction already carries every tag to add and none of the tags to remove. Tags on split lines change only through splitTags.",
          ),
        );
      }
      return {
        kind: "transfer",
        preview: {
          ...preview,
          ...tagChangeFields(tagChange),
          ...(tagChanges && !fieldChange ? { tagsOnly: true as const } : {}),
        },
      };
    }

    const createPayee = item.createPayeeIfMissing ?? true;
    let categoryId: string | undefined;
    if (item.splits === undefined && item.categoryName !== undefined) {
      const resolved = await this.resolveCategoryId(
        userId,
        item.categoryName,
        "category",
      );
      if (!resolved) throw this.unknownCategoryError(item.categoryName);
      categoryId = resolved;
    }
    const preview = await this.transactionsService.previewUpdate(
      userId,
      item.transactionId,
      {
        amount: item.amount,
        transactionDate: item.date,
        payeeName: item.payeeName,
        categoryId,
        description: item.description,
        createPayeeIfMissing: createPayee,
        // A complete replacement splits array accompanies this edit; on an
        // existing split transaction this is what permits a category or
        // amount change (Truth table B).
        splitsAccompany: item.splits !== undefined,
        splitLines: item.splits,
        tagNames: item.tagNames,
        removeTagNames: item.removeTagNames,
        splitTags: item.splitTags?.map((line) => ({
          splitId: line.splitId,
          addNames: line.addTagNames,
          removeNames: line.removeTagNames,
        })),
        referenceNumber: item.referenceNumber,
        foreignEntry: this.foreignEntryOf(item),
      },
    );
    // Validate splits against the effective amount the edit will leave on the
    // transaction (preview.amount reflects item.amount or the existing value).
    const resolved = item.splits
      ? await this.resolveSplits(
          userId,
          item.splits,
          preview.amount,
          preview.currencyCode,
        )
      : undefined;
    // Replacing the set deletes the old lines: each new line keeps the tags of
    // the line it continues, or they would be lost with it.
    const splits =
      resolved && item.splits
        ? this.withCarriedSplitTags(existing, resolved, item.splits)
        : undefined;
    return {
      kind: "standard",
      preview:
        item.categorySource === "ai" && categoryId !== undefined
          ? { ...preview, categorySource: "ai" }
          : preview,
      createPayee,
      splits,
    };
  }

  /**
   * Preview an edit of a row in an account shared with the user as joint
   * (issue #2953). The row is the owner's: the grant and the row's shape are
   * checked first (`JointRegisterService.jointRowAccess`), its category
   * resolves among the owner's categories, and
   * `JointRegisterService.previewUpdate` refuses tags and split lines and
   * previews as the owner, the identity its commit (`updateInAccount`)
   * writes under. An unmatched payee is one the commit creates on the
   * owner's ledger, never free text.
   */
  private async prepareJointUpdate(
    userId: string,
    item: UpdateRowInput,
  ): Promise<PrepareUpdateResult> {
    const { accountId, ownerUserId } = await this.jointRegister.jointRowAccess(
      userId,
      item.transactionId,
      "edit",
    );
    if (item.hasAttachments) {
      throw new BadRequestException(
        "Files cannot be attached to a transaction in an account another user shares with the user. Send the edit again without attachments and tell the user the file was not attached.",
      );
    }
    let categoryId: string | undefined;
    // `!== undefined`, as the owned path tests it: an empty name is refused
    // as unknown there and here, never dropped as "no change".
    if (item.splits === undefined && item.categoryName !== undefined) {
      // The owner's categories are readable in the grantee's own session
      // (the migration-134 read arm), as on the joint register's pickers.
      const resolved = await this.resolveCategoryId(
        ownerUserId,
        item.categoryName,
        "category",
      );
      if (!resolved) {
        const names = await this.jointRegister.ownerCategoryNames(
          userId,
          accountId,
        );
        throw new NotFoundException(
          `Unknown category: ${item.categoryName}. This transaction is in an account another user shares with the user, so it takes the owner's categories, not the user's.${didYouMean(item.categoryName, names)}`,
        );
      }
      categoryId = resolved;
    }
    const preview = await this.jointRegister.previewUpdate(
      userId,
      item.transactionId,
      {
        amount: item.amount,
        transactionDate: item.date,
        payeeName: item.payeeName,
        categoryId,
        description: item.description,
        splitsAccompany: item.splits !== undefined,
        tagNames: item.tagNames,
        removeTagNames: item.removeTagNames,
        splitTags: item.splitTags?.map((line) => ({
          splitId: line.splitId,
          addNames: line.addTagNames,
          removeNames: line.removeTagNames,
        })),
        referenceNumber: item.referenceNumber,
        foreignEntry: this.foreignEntryOf(item),
      },
    );
    if (preview.payeeWillBeCreated && item.createPayeeIfMissing === false) {
      throw new BadRequestException(
        `"${item.payeeName}" is not one of the owner's payees, and a transaction in a shared account cannot carry a payee as free text. Use one of the owner's payees, or let the payee be created on approval.`,
      );
    }
    return {
      kind: "standard",
      preview:
        item.categorySource === "ai" && categoryId !== undefined
          ? { ...preview, categorySource: "ai" }
          : preview,
      // The joint commit creates an unmatched payee on the owner's ledger.
      createPayee: true,
    };
  }

  private withCarriedSplitTags(
    existing: { splits?: TransactionSplit[] | null },
    resolved: ResolvedSplitLine[],
    inputs: SplitLineInput[],
  ): ResolvedSplitLine[] {
    const carried = carrySplitTags(
      (existing.splits ?? []).map((line) => ({
        id: line.id,
        categoryId: line.categoryId,
        amount: line.amount,
        memo: line.memo,
        tags: line.tags,
      })),
      resolved.map((line, i) => ({
        categoryId: line.categoryId,
        amount: line.amount,
        memo: line.memo,
        ...(inputs[i]?.splitId ? { splitId: inputs[i].splitId } : {}),
      })),
    );
    return resolved.map((line, i) => {
      const tags = carried[i];
      return tags
        ? { ...line, tagIds: tags.tagIds, tagNames: tags.tagNames }
        : line;
    });
  }

  /** Preview a single delete (works for standard, split, and transfer). */
  async prepareDelete(
    userId: string,
    transactionId: string,
  ): Promise<DeleteTransactionPreview> {
    // A row in an account shared with the user as joint is the owner's: the
    // joint register checks the grant and the row's shape, read as the owner.
    if (await this.jointRegister.takesJointPath(userId, transactionId)) {
      return this.jointRegister.previewDelete(userId, transactionId);
    }
    const existing = await this.transactionsService.findOne(
      userId,
      transactionId,
    );
    if (this.transferService.isTransfer(existing)) {
      await this.assertNotCrossOwnerTransfer(userId, existing);
    }
    return this.transactionsService.previewDelete(userId, transactionId);
  }

  /**
   * The assistant's transfer edit/delete flows are same-owner only for now: a
   * transfer whose counterpart leg is not the effective user's row is refused
   * with a clear error at preview time, before any confirm descriptor is
   * signed. One check here covers both the AI executor and the MCP server
   * (shared prep service, per the CLAUDE.md shared-AI-tools rule).
   */
  private async assertNotCrossOwnerTransfer(
    userId: string,
    transaction: { linkedTransactionId?: string | null },
  ): Promise<void> {
    if (!transaction.linkedTransactionId) return;
    try {
      await this.transactionsService.findOne(
        userId,
        transaction.linkedTransactionId,
      );
    } catch (err) {
      if (err instanceof NotFoundException) {
        throw new BadRequestException(
          tr(
            "errors.ai.crossOwnerTransferUnsupported",
            "This transfer involves another user's account, which the assistant can't edit or delete yet. Use the Transactions screen instead.",
          ),
        );
      }
      throw err;
    }
  }

  /**
   * Map an update preview to a batch row descriptor. Transfers are not supported
   * inside a batch_actions(update) envelope -- a bulk update that targets a
   * transfer is skipped with a clear reason.
   */
  async prepareUpdateBulk(
    userId: string,
    items: UpdateRowInput[],
  ): Promise<PrepareUpdateBulkResult> {
    const okRows: BatchUpdateTransactionRow[] = [];
    const previewRows: AiActionPreviewRow[] = [];
    const okIndex: number[] = [];
    const skipped: BulkCreateSkip[] = [];

    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      try {
        const result = await this.prepareUpdate(userId, item);
        if (result.kind === "transfer") {
          // Editing a transfer needs the dedicated single-card flow; a bulk
          // update envelope only carries standard edits.
          const reason = tr(
            "errors.ai.transferInBulkUpdate",
            "Transfers can't be edited in a bulk update. Edit the transfer on its own.",
          );
          skipped.push({ index: i, reason });
          previewRows.push({
            status: "error",
            transactionDate: item.date ?? undefined,
            error: reason,
          });
          continue;
        }
        const preview = result.preview;
        // A row that replaces a split set carries its resolved lines, so a
        // batch can recategorize several split transactions under one
        // confirmation. Splits and a parent `categoryId` are mutually
        // exclusive, exactly as on the singular descriptor.
        const splits = result.splits;
        okRows.push({
          transactionId: preview.transactionId,
          accountId: preview.accountId,
          amount: preview.amount,
          transactionDate: preview.transactionDate,
          payeeId: preview.payeeId,
          payeeName: preview.payeeName,
          createPayee: preview.payeeWillBeCreated,
          categoryId: splits ? null : preview.categoryId,
          description: preview.description,
          currencyCode: preview.currencyCode,
          ...foreignEntryWriteFields(preview),
          ...(splits ? { splits: splits.map(toSplitRowDescriptor) } : {}),
          ...tagChangeWriteFields(preview),
          ...splitTagChangeWriteFields(preview),
          ...(preview.tagsOnly
            ? { tagsOnly: true as const }
            : { expectedRevision: preview.revision }),
        });
        okIndex.push(i);
        previewRows.push(updatePreviewRow(result));
      } catch (err) {
        const reason = this.skipReason(err);
        skipped.push({ index: i, reason });
        previewRows.push({
          status: "error",
          transactionDate: item.date ?? undefined,
          error: reason,
        });
      }
    }

    return { okRows, previewRows, okIndex, skipped };
  }

  /**
   * Preview each edit as its own card would: what a single item and
   * `approvalMode: "individual"` apply, one card per row, where a transfer
   * edit is a card of its own rather than a skipped row (`prepareUpdateBulk`).
   * A dryRun of those modes previews through this, so it accepts what their
   * save accepts.
   */
  async prepareUpdateEach(
    userId: string,
    items: UpdateRowInput[],
  ): Promise<{ previewRows: AiActionPreviewRow[]; skipped: BulkCreateSkip[] }> {
    const previewRows: AiActionPreviewRow[] = [];
    const skipped: BulkCreateSkip[] = [];
    for (const [i, item] of items.entries()) {
      try {
        previewRows.push(
          updatePreviewRow(await this.prepareUpdate(userId, item)),
        );
      } catch (err) {
        const reason = this.skipReason(err);
        skipped.push({ index: i, reason });
        previewRows.push({
          status: "error",
          transactionDate: item.date ?? undefined,
          error: reason,
        });
      }
    }
    return { previewRows, skipped };
  }

  /** Map each delete to a batch row descriptor best-effort. */
  async prepareDeleteBulk(
    userId: string,
    transactionIds: string[],
  ): Promise<PrepareDeleteBulkResult> {
    const okRows: BatchDeleteTransactionRow[] = [];
    const previewRows: AiActionPreviewRow[] = [];
    const okIndex: number[] = [];
    const skipped: BulkCreateSkip[] = [];

    for (let i = 0; i < transactionIds.length; i++) {
      const transactionId = transactionIds[i];
      try {
        const preview = await this.prepareDelete(userId, transactionId);
        okRows.push({ transactionId });
        okIndex.push(i);
        previewRows.push({
          status: "ok",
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
        });
      } catch (err) {
        const reason = this.skipReason(err);
        skipped.push({ index: i, reason });
        previewRows.push({ status: "error", error: reason });
      }
    }

    return { okRows, previewRows, okIndex, skipped };
  }

  /** Map a create-transfer preview to a batch row descriptor. */
  transferToBatchRow(preview: CreateTransferPreview): BatchCreateTransferRow {
    return {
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
  }

  private skipReason(err: unknown): string {
    if (err instanceof HttpException) {
      const status = err.getStatus();
      if (status >= 400 && status < 500) {
        return err.message;
      }
    }
    this.logger.warn(
      `prep failed: ${err instanceof Error ? err.message : err}`,
    );
    return "Could not be prepared.";
  }
}
