import {
  floatRegisterPostingSql,
  resolveFloatRegisterScope,
  type FloatRegisterFilter,
} from "../budgets/budget-float-register";
import {
  Injectable,
  BadRequestException,
  ConflictException,
  NotFoundException,
  Inject,
  forwardRef,
  Logger,
} from "@nestjs/common";
import {
  Brackets,
  EntityManager,
  In,
  SelectQueryBuilder,
  DataSource,
} from "typeorm";
import { Transaction, TransactionStatus } from "./entities/transaction.entity";
import { applyPayeeFilter } from "./payee-filter";
import { TransactionSplit } from "./entities/transaction-split.entity";
import { createBondWriteGuard } from "../bonds/bond-write-guard";
import { beginClosedLedgerGuard } from "../securities/closed-ledger-guard";
import {
  RemovedPosition,
  TransactionSplitService,
} from "./transaction-split.service";
import {
  categoryFits,
  fitCategory,
  holderOfRow,
} from "../categories/category-fit";
import { Category } from "../categories/entities/category.entity";
import {
  brokerageExclusionForEntity,
  investmentLinkedSplitExclusion,
  investmentLinkedTransactionExclusion,
} from "../common/investment-filter.util";
import { Payee } from "../payees/entities/payee.entity";
import { AccountsService } from "../accounts/accounts.service";
import { NetWorthService } from "../net-worth/net-worth.service";
import { TagsService } from "../tags/tags.service";
import { ActionHistoryService } from "../action-history/action-history.service";
import {
  BulkUpdateDto,
  BulkDeleteDto,
  BulkSelectionDto,
  BulkUpdateFilterDto,
} from "./dto/bulk-update.dto";
import { getAllCategoryIdsWithChildren } from "../common/category-tree.util";
import { todayYMD } from "../common/date-utils";
import { applyTransactionSearch } from "./apply-transaction-search";
import {
  registerSearchNarrows,
  searchSelectsTransfersOnly,
} from "./transaction-search-query.util";
import { registerRangeReadsLines } from "./register-range.util";
import {
  amountRangeNarrows,
  amountRangeSql,
  applyAmountRange,
  type AmountRange,
} from "./amount-range.util";
import {
  sankeyFlowFromFields,
  sankeyFlowPostingSql,
  type SankeyFlowFilter,
} from "../built-in-reports/sankey-flow-register";
import {
  readShownTransferLines,
  transferLinePartners,
  type TransferLineFilter,
} from "./bulk-split-transfer-lines";
import { applyRegisterRowNarrowing } from "./register-row-narrowing";
import { parseTagKeyFilter } from "./tag-key-filter.util";
import { normalizeCurrencyCodes } from "../common/query-param-utils";
import { tr } from "../i18n/translate";
import { withScopedDb } from "../common/db/scoped-db";
import {
  lockCategoryOwnerShared,
  lockTransactionRows,
} from "../common/db/locks";
import {
  type CategoryPartner,
  findCategoryPartners,
  writeCategoryPartners,
} from "./transfer-category-partner";
import { deletionBalanceEffect } from "../common/deletion-balance.util";
import { MONEY_SCALE, sumMoney } from "../common/round.util";
import { investmentCashLegLockedError } from "./void-status-transition.util";
import { assertStatusChangeAccountsOpen } from "./closed-account-status.util";
import {
  assertReconciledIdsMutable,
  assertReconciledRowsMutable,
} from "./reconciled-lock.util";

import { ReportPosting, reportSelectionChanged } from "./report-bulk-preview";
import {
  TaggedSplitLine,
  readShownSplitLineTags,
} from "./bulk-split-line-tags";

export interface BulkDeleteResult {
  deleted: number;
}

export interface BulkUpdateResult {
  updated: number;
  skipped: number;
  skippedReasons: string[];
  /**
   * Split lines recategorized across the batch's split parents. A sibling
   * count, never folded into `updated` (invariant I5,
   * docs/specs/split-bulk-update.md). Omitted when zero.
   */
  splitLinesUpdated?: number;
}

/** What a bulk category write does to each selected row. */
interface BulkCategoryPlan {
  /** Category rows the category does not fit: they keep theirs. */
  readonly refusedIds: readonly string[];
  /** The other side of each selected transfer row the category reaches. */
  readonly partners: readonly CategoryPartner[];
  /** A Transfer category: no split parent's category line takes it. */
  readonly skipsCategoryLines: boolean;
  /**
   * A Transfer category: the selected split parents whose shown transfer
   * lines it reaches (issue #3053). Their lines and linked rows are among
   * `partners`.
   */
  readonly transferLineParentIds: ReadonlySet<string>;
  readonly categoryName: string | null;
}

const EMPTY_CATEGORY_PLAN: BulkCategoryPlan = {
  refusedIds: [],
  partners: [],
  skipsCategoryLines: false,
  transferLineParentIds: new Set(),
  categoryName: null,
};

/** One changed split line, as returned by bulkRecategorizeCategorySplits. */
interface ChangedSplitLine {
  splitId: string;
  transactionId: string;
  previousCategoryId: string | null;
}

/** Per-transaction snapshot rows for the Action History bulk_update record. */
interface TransferLegs {
  plainLinkedIds: string[];
  owningSplitIds: string[];
  owningSplitParentIds: string[];
}

interface BulkUpdateSnapshot {
  before: Record<string, unknown>[];
  after: Record<string, unknown>[];
}

/**
 * The columns the WP1b undo snapshot can capture, keyed by the updateFields
 * property they mirror. Keys come from extractUpdateFields' whitelist; the
 * values are literal column names, never request input.
 */
const SNAPSHOT_COLUMNS: Record<string, string> = {
  payeeId: "payee_id",
  payeeName: "payee_name",
  categoryId: "category_id",
  description: "description",
  status: "status",
};

@Injectable()
export class TransactionBulkUpdateService {
  private readonly logger = new Logger(TransactionBulkUpdateService.name);

  constructor(
    @Inject(forwardRef(() => AccountsService))
    private accountsService: AccountsService,
    @Inject(forwardRef(() => NetWorthService))
    private netWorthService: NetWorthService,
    private tagsService: TagsService,
    @Inject(forwardRef(() => TransactionSplitService))
    private splitService: TransactionSplitService,
    private actionHistoryService: ActionHistoryService,
    private dataSource: DataSource,
  ) {}

  async bulkUpdate(
    userId: string,
    dto: BulkUpdateDto,
    readReportPostings?: (m: EntityManager) => Promise<ReportPosting[]>,
  ): Promise<BulkUpdateResult> {
    const updateFields = this.extractUpdateFields(dto);
    const isUpdatingTags = "tagIds" in dto;
    if (Object.keys(updateFields).length === 0 && !isUpdatingTags) {
      throw new BadRequestException(
        tr(
          "errors.transactions.bulkUpdateNoFields",
          "At least one update field must be provided",
        ),
      );
    }

    // H4: Validate ownership of categoryId and payeeId before applying, so a
    // category that is not the person's refuses even an empty selection. The
    // category's fit to each row is decided inside the write's transaction
    // below, and its ownership again with it.
    if ("categoryId" in dto && dto.categoryId) {
      const categoryId = dto.categoryId;
      await withScopedDb(this.dataSource, (m) =>
        fitCategory(m, userId, categoryId, "transfer"),
      );
    }
    if ("payeeId" in dto && dto.payeeId) {
      const payeeId = dto.payeeId;
      const payee = await withScopedDb(this.dataSource, (m) =>
        m.getRepository(Payee).findOne({
          where: { id: payeeId, userId },
        }),
      );
      if (!payee) {
        throw new NotFoundException(
          tr("errors.transactions.payeeNotFound", "Payee not found"),
        );
      }
    }

    const isUpdatingCategory = "categoryId" in dto;
    const isUpdatingStatus = "status" in dto;

    // Step 1: Get eligible transaction IDs
    if (dto.reportCategoryScope && !readReportPostings)
      throw reportSelectionChanged();
    const reportPostings = readReportPostings
      ? await withScopedDb(this.dataSource, readReportPostings)
      : undefined;
    const allIds = reportPostings
      ? [...new Set(reportPostings.map((row) => row.transactionId))]
      : await this.resolveTransactionIds(userId, dto);
    if (allIds.length === 0) {
      return { updated: 0, skipped: 0, skippedReasons: [] };
    }

    // Step 2: Classify targets. Split parents stay in the batch (parent-level
    // fields apply to them); when the run sets a category their lines are
    // recategorized instead of the parent (invariant I1).
    const {
      eligibleIds,
      guardedLegIds,
      splitParentIds,
      skipped: classifySkipped,
      skippedReasons: classifySkippedReasons,
    } = await this.classifyTargets(
      userId,
      allIds,
      isUpdatingStatus ? dto.status : undefined,
    );

    if (eligibleIds.length === 0) {
      return {
        updated: 0,
        skipped: classifySkipped,
        skippedReasons: classifySkippedReasons,
      };
    }

    const splitParentIdSet = new Set(splitParentIds);
    let changedLines: ChangedSplitLine[] = [];
    let partnerWrites: BulkUpdateSnapshot = { before: [], after: [] };
    let snapshot: BulkUpdateSnapshot = { before: [], after: [] };
    // Rows whose status is being changed: the selection plus any transfer
    // counterpart pulled in with it. Declared out here so the post-commit
    // net-worth recalculation covers the counterpart's account as well.
    let statusIds: string[] = eligibleIds;
    // Accounts moved by split-parent counterpart propagation, which only the
    // propagation helper can name.
    const counterpartAccountIds = new Set<string>();
    const touchedSecurityIds = new Set<string>();

    // Rows the category does not fit (an ordinary row given a Transfer
    // category), skipped with a reason; and the other side of each transfer
    // row the category reaches (INV-CATEGORY-001, INV-CATEGORY-002).
    let categoryPlan: BulkCategoryPlan = EMPTY_CATEGORY_PLAN;

    // Balance changes and the batch update commit in a single transaction.
    await withScopedDb(this.dataSource, async (m) => {
      // First, before any row lock: the category is the person's, read under
      // the shared category-owner lock, which comes before every row lock
      // (`common/db/locks.ts`) since category rows may be written with it.
      let category: Category | null = null;
      if (isUpdatingCategory) {
        if (dto.categoryId) await lockCategoryOwnerShared(m, userId);
        category = await fitCategory(
          m,
          userId,
          dto.categoryId ?? null,
          "transfer",
        );
      }

      // Lock every row this batch could write before anything reads the
      // statuses the VOID crossing is decided on.
      //
      // Whether a row crosses the VOID boundary -- and so whether its transfer
      // counterpart and its split parent's legs move with it -- is a question
      // about its status. Deciding it on a read taken before the lock let a
      // concurrent edit flip that status in between: a VOID pair, one leg
      // bulk-voided while another request un-voided the pair, expanded on "A is
      // VOID, nothing crosses", then locked A, found it CLEARED and voided A
      // alone, leaving the 100.00 in savings with no outflow (A26-M09). So the
      // superset is discovered structurally (every mirror leg and split-parent
      // leg, whatever its status), locked, and only then is the crossing read.
      const lockReportRows = Boolean(readReportPostings);
      const lockSet =
        isUpdatingStatus || lockReportRows
          ? await this.discoverStatusLockSet(
              m,
              userId,
              eligibleIds,
              isUpdatingCategory,
            )
          : { parentIds: [], rowIds: [] };
      if (isUpdatingStatus || lockReportRows) {
        // First lock of the transaction: advisory before row locks
        // (`common/db/locks.ts`). The embedded investment rows a crossing
        // parent carries are rebuilt under the holdings advisory lock, and
        // `InvestmentTransactionsService.update()` reaches the same parent the
        // other way round -- advisory lock first, then the parent's `FOR
        // UPDATE`. Taken for every selected split parent, crossing or not,
        // because the crossing is only known under the row lock; the helper's
        // own `SELECT` is unlocked and may precede it.
        if (lockSet.parentIds.length > 0) {
          await this.splitService.lockEmbeddedInvestmentScopes(
            m,
            userId,
            lockSet.parentIds,
          );
        }
        // Split parents on their own first, then every other row ascending:
        // the by-role order of `common/db/locks.ts`.
        const lockedParents = await lockTransactionRows(
          m,
          lockSet.parentIds,
          userId,
        );
        await lockTransactionRows(
          m,
          lockSet.rowIds.filter((id) => !lockedParents.has(id)),
          userId,
        );
      }

      // A transfer's two legs are one movement of money and must share a
      // status. Selecting one leg and voiding it used to leave the counterpart
      // active: the source's balance was restored and the destination kept the
      // money, so the pair created it outright (audit P5-001, scenario B).
      //
      // The counterpart is folded into the batch BEFORE the balance pass so
      // both legs are voided and both balances adjusted in the same
      // transaction, and on the statuses read under the lock above.
      statusIds = isUpdatingStatus
        ? await this.expandTransferCounterparts(
            m,
            userId,
            eligibleIds,
            dto.status!,
          )
        : eligibleIds;

      // The rows split-parent propagation will write, discovered BEFORE any
      // write so the undo snapshot can capture their pre-values -- an undo that
      // restores only the selected leg leaves the propagated counterpart VOID,
      // recreating the divergent pair through the app's own undo.
      const { crossingParentIds, counterpartIds: propagationTargetIds } =
        isUpdatingStatus
          ? await this.findSplitParentCounterpartIds(
              m,
              userId,
              statusIds,
              dto.status!,
            )
          : { crossingParentIds: [], counterpartIds: [] };

      // A closed account's rows keep their status (issue #2681): asked of the
      // rows this batch would actually move, read under the lock above.
      if (isUpdatingStatus) {
        const moving: { accountId: string }[] = await m.query(
          `SELECT DISTINCT account_id AS "accountId" FROM transactions
            WHERE id = ANY($1::uuid[]) AND user_id = $2 AND status <> $3`,
          [[...statusIds, ...propagationTargetIds], userId, dto.status],
        );
        await assertStatusChangeAccountsOpen(
          m,
          moving.map((row) => row.accountId),
        );
      }

      // Every row this batch writes must be one the lock above froze. A row the
      // locked expansion names that the structural discovery did not -- a leg
      // linked or added after the discovery read -- would be written unlocked,
      // which is the race this lock closes; refuse rather than lock it out of
      // order.
      if (isUpdatingStatus) {
        const requested = new Set([...lockSet.parentIds, ...lockSet.rowIds]);
        const unlocked = [...statusIds, ...propagationTargetIds].filter(
          (id) => !requested.has(id),
        );
        if (unlocked.length > 0) {
          throw new ConflictException(
            tr(
              "errors.transactions.bulkUpdateConcurrentChange",
              "These transactions changed while the update was running. Reload and try again.",
            ),
          );
        }
      }

      // Strict reconciled lock over every row this batch will write -- the
      // selection, the transfer counterparts folded in with it, and the split
      // parents' propagation targets. A refusal on the single-row route that
      // the bulk route walks around is not a refusal.
      // The skip rule for split-transfer and investment cash legs was decided
      // on a read taken before the lock. Decide it again on the locked rows: a
      // guarded leg that crosses the VOID boundary now would be voided alone.
      if (isUpdatingStatus && guardedLegIds.length > 0) {
        const guarded = new Set(guardedLegIds);
        const isNewVoid = dto.status === TransactionStatus.VOID;
        const lockedLegs = await lockTransactionRows(
          m,
          eligibleIds.filter((id) => guarded.has(id)),
          userId,
        );
        for (const leg of lockedLegs.values()) {
          if ((leg.status === TransactionStatus.VOID) !== isNewVoid) {
            throw new ConflictException(
              tr(
                "errors.transactions.bulkUpdateConcurrentChange",
                "These transactions changed while the update was running. Reload and try again.",
              ),
            );
          }
        }
      }

      // The mirror legs and owning split parents that the payee/description
      // and tag syncs write belong to this command too (updateTransfer refuses
      // a reconciled mirror the same way).
      const syncsMirrors =
        isUpdatingTags ||
        "payeeId" in updateFields ||
        "payeeName" in updateFields ||
        "description" in updateFields;
      const mirrorTargets = syncsMirrors
        ? await this.classifyTransferLegs(m, userId, eligibleIds)
        : {
            plainLinkedIds: [],
            owningSplitIds: [],
            owningSplitParentIds: [],
          };
      await assertReconciledIdsMutable(m, userId, [
        ...eligibleIds,
        ...statusIds,
        ...propagationTargetIds,
        ...mirrorTargets.plainLinkedIds,
        ...mirrorTargets.owningSplitParentIds,
      ]);

      // Which selected rows the category fits, and the other side of each
      // transfer row it reaches, decided on rows locked for this write
      // (INV-CATEGORY-001, INV-CATEGORY-002), before the first write.
      if (isUpdatingCategory) {
        categoryPlan = await this.planCategoryWrite(
          m,
          userId,
          category,
          eligibleIds,
          splitParentIdSet,
          (parentIds) =>
            this.resolveTransferLineFilter(
              m,
              userId,
              dto,
              parentIds,
              reportPostings,
            ),
        );
      }

      // Re-read before the first mutation, after planCategoryWrite has locked
      // the parents. A line may have moved off the clicked side since selection.
      if (reportPostings && readReportPostings) {
        const current = await readReportPostings(m);
        const postingKey = (row: ReportPosting) =>
          row.transactionId + "/" + (row.splitId ?? "");
        const currentKeys = new Set(current.map(postingKey));
        if (
          current.length !== reportPostings.length ||
          reportPostings.some((row) => !currentKeys.has(postingKey(row)))
        ) {
          throw new ConflictException(
            tr(
              "errors.transactions.bulkUpdateConcurrentChange",
              "These transactions changed while the update was running. Reload and try again.",
            ),
          );
        }
      }

      // WP1b: read the pre-write values of exactly the fields this run changes,
      // before ANY update runs -- including the counterpart and propagated rows
      // a status change writes, or undo cannot restore them. The split-line
      // half of the snapshot comes from bulkRecategorizeCategorySplits' own
      // pre-read below.
      const snapshotIds = isUpdatingStatus
        ? [...new Set([...eligibleIds, ...statusIds, ...propagationTargetIds])]
        : eligibleIds;
      const parentSnapshot = await this.readParentSnapshot(
        m,
        userId,
        snapshotIds,
        updateFields,
        isUpdatingTags,
      );

      const recategorizesLines =
        isUpdatingCategory &&
        splitParentIds.length > 0 &&
        !categoryPlan.skipsCategoryLines;
      // A tag change reaches a split parent's lines the register drew it by,
      // as a recategorization does (issue #3031).
      const tagsSplitLines = isUpdatingTags && splitParentIds.length > 0;
      // Read the shown lines under the parent locks, before this command can
      // change a description, payee, tag or status used by the selection.
      let lineRestriction: string[] | { splitIds: string[] } | undefined;
      if (recategorizesLines || tagsSplitLines) {
        // A tags-only run has locked no parent yet: lock them before the
        // shown lines are read (I6). Re-locking a parent this transaction
        // already holds is a no-op.
        if (tagsSplitLines) {
          await lockTransactionRows(m, splitParentIds, userId);
        }
        if (reportPostings) {
          lineRestriction = {
            splitIds: reportPostings.flatMap((row) =>
              row.splitId ? [row.splitId] : [],
            ),
          };
        } else {
          lineRestriction = await this.resolveLineRestriction(
            m,
            userId,
            dto,
            splitParentIds,
          );
          const floatFilter = this.resolveFloatFilter(dto);
          if (floatFilter) {
            const floatLines = await this.floatSplitRestriction(
              m,
              userId,
              splitParentIds,
              floatFilter,
              Array.isArray(lineRestriction) ? lineRestriction : undefined,
            );
            lineRestriction = this.withinFloatLines(
              lineRestriction,
              floatLines,
            );
          }
        }
      }

      // Under a filter that draws a split by its lines (a category, tag,
      // search, range or income/expense view), the tags go on the lines it
      // showed and the parent keeps its own (issue #3031). With no such
      // filter, none of a parent's category lines shown, or a parent listed
      // under a tag filter by a tag it carries itself, the parent takes them
      // as before. Read under the parent locks above, before the first write.
      let taggedLines: TaggedSplitLine[] = [];
      if (tagsSplitLines && lineRestriction !== undefined) {
        taggedLines = await readShownSplitLineTags(
          m,
          userId,
          splitParentIds,
          lineRestriction,
          this.activeTagFilterIds(dto),
        );
      }
      const lineTaggedParentIds = new Set(
        taggedLines.map((line) => line.transactionId),
      );

      // Step 3: Handle balance adjustments for VOID status changes
      if (isUpdatingStatus) {
        await this.handleStatusBalanceChanges(
          m,
          userId,
          statusIds,
          dto.status!,
        );

        // A selected split PARENT crossing the VOID boundary has to take the
        // counterparts its transfer children created with it.
        // `expandTransferCounterparts` cannot do this: a parent is
        // `isSplit = true, isTransfer = false`, so it finds nothing, and the
        // batch then voided the parent, restored its source balance and left
        // every child-created leg active with the money (recheck RR3-001). The
        // single-update route already goes through this helper, so both now call
        // the same one rather than growing a second copy of the rule.
        for (const affected of await this.propagateSplitParentStatus(
          m,
          userId,
          crossingParentIds,
          dto.status!,
          touchedSecurityIds,
        )) {
          counterpartAccountIds.add(affected);
        }
      }

      // Step 4: Execute batch update for column fields. When the run sets a
      // category, split parents must not receive it (their category_id stays
      // NULL -- invariant I1), so their UPDATE drops categoryId.
      if (Object.keys(updateFields).length > 0) {
        // The status column applies to the expanded set; every other field
        // stays on the explicitly selected rows (payee/description mirroring is
        // handled separately by syncLinkedTransfers, and a category or payee
        // belongs to the leg the user picked).
        const { status: statusField, ...nonStatusFields } =
          updateFields as Record<string, unknown>;

        if (Object.keys(nonStatusFields).length > 0) {
          // When the run sets a category, split parents must not receive it
          // (their category_id stays NULL -- invariant I1), so their UPDATE
          // drops categoryId below.
          // Nor do the rows the category does not fit: they keep theirs and
          // take the other fields.
          const keepsCategory = new Set([
            ...splitParentIds,
            ...categoryPlan.refusedIds,
          ]);
          const fullFieldIds = isUpdatingCategory
            ? eligibleIds.filter((id) => !keepsCategory.has(id))
            : eligibleIds;
          if (fullFieldIds.length > 0) {
            await m
              .createQueryBuilder()
              .update(Transaction)
              .set(nonStatusFields as Partial<Transaction>)
              .where("id IN (:...ids)", { ids: fullFieldIds })
              .andWhere("userId = :userId", { userId })
              .execute();
          }

          if (isUpdatingCategory && keepsCategory.size > 0) {
            const keptCategoryFields = { ...nonStatusFields };
            delete keptCategoryFields.categoryId;
            if (Object.keys(keptCategoryFields).length > 0) {
              await m
                .createQueryBuilder()
                .update(Transaction)
                .set(keptCategoryFields as Partial<Transaction>)
                .where("id IN (:...ids)", { ids: [...keepsCategory] })
                .andWhere("userId = :userId", { userId })
                .execute();
            }
          }

          // One category per transfer: the other side of every selected
          // transfer row follows, when it holds another (INV-CATEGORY-002).
          if (isUpdatingCategory) {
            partnerWrites = await this.writePartnersWithSnapshot(
              m,
              userId,
              categoryPlan.partners,
              dto.categoryId ?? null,
            );
          }
        }

        if (statusField !== undefined) {
          await m
            .createQueryBuilder()
            .update(Transaction)
            .set({ status: statusField } as Partial<Transaction>)
            .where("id IN (:...ids)", { ids: eligibleIds })
            .andWhere("userId = :userId", { userId })
            .execute();

          // A mirror leg dragged in by `expandTransferCounterparts` only
          // because its pair crossed the VOID boundary shares the VOID-ness,
          // never the status the user picked for the leg they selected
          // (INV-TRANSFER-001): CLEARED/RECONCILED are per-ledger, and
          // stamping one across used to remove the counterpart's account from
          // reconciliation candidates its own statement never touched.
          const eligibleIdSet = new Set(eligibleIds);
          const draggedCounterpartIds = statusIds.filter(
            (id) => !eligibleIdSet.has(id),
          );
          if (draggedCounterpartIds.length > 0) {
            await m
              .createQueryBuilder()
              .update(Transaction)
              .set(
                statusField === TransactionStatus.VOID
                  ? ({ status: TransactionStatus.VOID } as Partial<Transaction>)
                  : ({
                      status: TransactionStatus.UNRECONCILED,
                      reconciledDate: null,
                    } as Partial<Transaction>),
              )
              .where("id IN (:...ids)", { ids: draggedCounterpartIds })
              .andWhere("userId = :userId", { userId })
              .execute();
          }
        }

        // Step 4b: Sync payee/description to linked transfer transactions
        await this.syncLinkedTransfers(m, userId, mirrorTargets, updateFields);
      }

      // Step 4c: Update tags (many-to-many relation). Validates the tag set
      // once and replaces tags with a single bulk delete + insert across all
      // eligible transactions.
      if (isUpdatingTags) {
        await this.tagsService.setTransactionTagsBulk(
          eligibleIds.filter((id) => !lineTaggedParentIds.has(id)),
          dto.tagIds ?? [],
          userId,
        );
        if (taggedLines.length > 0) {
          await this.tagsService.setSplitTagsBulk(
            taggedLines.map((line) => line.splitId),
            dto.tagIds ?? [],
            userId,
          );
        }

        // Keep transfer counterparts in step, mirroring the single-edit flow
        // (updateTransfer wrapper): plain transfer legs share tags with their
        // mirror leg; split-transfer legs mirror tags onto the owning split.
        await this.syncTransferTags(
          userId,
          mirrorTargets,
          eligibleIds,
          dto.tagIds ?? [],
        );
      }

      // Step 4d: Recategorize the split parents' category-kind lines, joined
      // to this transaction. The restriction set is computed with the same
      // expansion the selection uses, so update and selection cannot drift.
      if (recategorizesLines) {
        changedLines = await this.splitService.bulkRecategorizeCategorySplits(
          userId,
          splitParentIds,
          dto.categoryId ?? null,
          lineRestriction,
        );
      }

      const built = this.buildSnapshots(
        parentSnapshot,
        updateFields,
        isUpdatingCategory,
        new Set([...splitParentIdSet, ...categoryPlan.refusedIds]),
        isUpdatingTags,
        dto.tagIds,
        changedLines,
        dto.categoryId ?? null,
        new Set(snapshotIds.filter((id) => !eligibleIds.includes(id))),
        taggedLines,
      );
      snapshot = built;
    });

    // Step 5: Trigger net worth recalc for affected accounts (after commit).
    // Uses the expanded set: a counterpart in another account had its status
    // and balance changed too, so that account's snapshots are stale as well.
    if (isUpdatingStatus) {
      await this.triggerNetWorthRecalcForTransactions(
        userId,
        statusIds,
        // Accounts the split-parent propagation moved. They are not in
        // `statusIds` -- the helper discovered them -- so without this the child's
        // account kept a stale net-worth snapshot beside its corrected balance.
        counterpartAccountIds,
      );
      // Embedded investment rows of the split parents that crossed the VOID
      // boundary moved lots: reprice after the commit (INV-BOND-005).
      await this.splitService.recomputeBondPricesAfterWrite(
        userId,
        touchedSecurityIds,
      );
    }

    // Result (invariant I5): a parent counts as updated only when it received
    // at least one write. With a category-only run, a split parent none of
    // whose lines changed received nothing and is skipped with a reason.
    const parentLevelChangesApply =
      Object.keys(updateFields).some((k) => k !== "categoryId") ||
      isUpdatingTags;
    const changedParentIds = new Set(changedLines.map((l) => l.transactionId));
    // With a Transfer category every split parent's category lines are
    // skipped for that reason, not for a filter that matched none.
    const skippedSplitParents =
      isUpdatingCategory &&
      !parentLevelChangesApply &&
      !categoryPlan.skipsCategoryLines
        ? splitParentIds.filter((id) => !changedParentIds.has(id))
        : [];
    // A split parent with a transfer line the view showed is reached by a
    // Transfer category there (issue #3053), whether or not the line already
    // held it: decided from the plan, never from what was written, so a rerun
    // or a line already carrying the category is not reported as kept. The
    // rest kept their lines'.
    const transferReachedParentIds = categoryPlan.transferLineParentIds;
    const transferKeptParents = categoryPlan.skipsCategoryLines
      ? splitParentIds.filter((id) => !transferReachedParentIds.has(id))
      : [];
    const transferSkippedParents =
      isUpdatingCategory && !parentLevelChangesApply ? transferKeptParents : [];
    const skippedRefusedRows =
      isUpdatingCategory && !parentLevelChangesApply
        ? categoryPlan.refusedIds
        : [];
    const skippedIds = new Set([
      ...skippedSplitParents,
      ...transferSkippedParents,
      ...skippedRefusedRows,
    ]);
    const updated = eligibleIds.length - skippedIds.size;

    const skippedReasons: string[] = [...classifySkippedReasons];
    const transferName = categoryPlan.categoryName ?? "";
    if (categoryPlan.refusedIds.length === 1) {
      skippedReasons.push(
        tr(
          "errors.transactions.bulkTransferCategoryOnCategoryRowsOne",
          `1 transaction kept its category: ${transferName} is a Transfer category; it can go only on a transfer`,
          { name: transferName },
        ),
      );
    } else if (categoryPlan.refusedIds.length > 1) {
      skippedReasons.push(
        tr(
          "errors.transactions.bulkTransferCategoryOnCategoryRows",
          `${categoryPlan.refusedIds.length} transactions kept their category: ${transferName} is a Transfer category; it can go only on a transfer`,
          { count: categoryPlan.refusedIds.length, name: transferName },
        ),
      );
    }
    if (transferKeptParents.length === 1) {
      skippedReasons.push(
        tr(
          "errors.transactions.bulkTransferCategoryOnSplitLinesOne",
          `1 split transaction kept its split lines' categories: ${transferName} is a Transfer category; it can go only on a transfer`,
          { name: transferName },
        ),
      );
    } else if (transferKeptParents.length > 1) {
      skippedReasons.push(
        tr(
          "errors.transactions.bulkTransferCategoryOnSplitLines",
          `${transferKeptParents.length} split transactions kept their split lines' categories: ${transferName} is a Transfer category; it can go only on a transfer`,
          { count: transferKeptParents.length, name: transferName },
        ),
      );
    }
    if (skippedSplitParents.length === 1) {
      skippedReasons.push(
        tr(
          "errors.transactions.bulkSplitNoMatchingLinesOne",
          "1 split transaction was skipped because none of its split lines matched the category update",
        ),
      );
    } else if (skippedSplitParents.length > 1) {
      skippedReasons.push(
        tr(
          "errors.transactions.bulkSplitNoMatchingLinesMany",
          `${skippedSplitParents.length} split transactions were skipped because none of their split lines matched the category update`,
          { count: skippedSplitParents.length },
        ),
      );
    }

    // WP1b: record the undo entry AFTER the transaction committed (record
    // swallows its own failures, which is only safe outside a transaction --
    // see derived-state-writers.guard.spec.ts). Skipped parents received no
    // write, so they are excluded from the snapshot. The other sides of
    // transfers were written, and are kept even when one is a line of a
    // skipped parent: its record carries that parent's id.
    if (updated > 0) {
      const keep = (row: Record<string, unknown>) =>
        !skippedIds.has(row.id as string);
      // Awaited: Undo takes the newest entry, so a quick Undo must find this
      // one and not reach an older entry (a transfer's create). `record`
      // swallows its own failures.
      await this.actionHistoryService.record(userId, {
        entityType: "bulk_transaction",
        entityId: null,
        action: "bulk_update",
        beforeData: {
          transactions: [
            ...snapshot.before.filter(keep),
            ...partnerWrites.before,
          ],
        },
        afterData: {
          transactions: [
            ...snapshot.after.filter(keep),
            ...partnerWrites.after,
          ],
        },
        description: `Bulk updated ${updated} transaction${updated === 1 ? "" : "s"}`,
        descriptionKey: "bulkUpdatedTransactions",
        descriptionParams: { count: updated },
      });
    }

    const result: BulkUpdateResult = {
      updated,
      skipped: classifySkipped + skippedIds.size,
      skippedReasons,
    };
    // A split's transfer line a Transfer category reached is a line the batch
    // recategorized too (issue #3053).
    const transferLinesWritten = partnerWrites.after
      .filter(
        (row) =>
          Array.isArray(row.splits) &&
          transferReachedParentIds.has(row.id as string),
      )
      .reduce((count, row) => count + (row.splits as unknown[]).length, 0);
    const splitLinesUpdated = changedLines.length + transferLinesWritten;
    if (splitLinesUpdated > 0) {
      result.splitLinesUpdated = splitLinesUpdated;
    }
    return result;
  }

  async bulkDelete(
    userId: string,
    dto: BulkDeleteDto,
    readReportPostings?: (m: EntityManager) => Promise<ReportPosting[]>,
  ): Promise<BulkDeleteResult> {
    if (dto.reportCategoryScope && !readReportPostings)
      throw reportSelectionChanged();
    const selectedIds = readReportPostings
      ? [
          ...new Set(
            (await withScopedDb(this.dataSource, readReportPostings)).map(
              (p) => p.transactionId,
            ),
          ),
        ]
      : await this.resolveTransactionIds(userId, dto);
    if (selectedIds.length === 0) {
      return { deleted: 0 };
    }

    // Load transaction details needed for balance adjustments and linked transfers
    const transactions = await withScopedDb(this.dataSource, (m) =>
      m
        .getRepository(Transaction)
        .createQueryBuilder("transaction")
        .select([
          "transaction.id",
          "transaction.accountId",
          "transaction.amount",
          "transaction.status",
          "transaction.transactionDate",
          "transaction.isTransfer",
          "transaction.linkedTransactionId",
          "transaction.isSplit",
        ])
        .where("transaction.id IN (:...ids)", { ids: selectedIds })
        .andWhere("transaction.userId = :userId", { userId })
        .getMany(),
    );

    if (readReportPostings && transactions.length !== selectedIds.length) {
      throw reportSelectionChanged();
    }
    if (transactions.length === 0) {
      return { deleted: 0 };
    }

    // The receiving leg of a split transfer is one line of its split, so
    // deleting it removes that line only (`removeSplit`, the single delete's
    // path, kenlasko/monize#2366). Not so when the parent is selected too:
    // deleting the parent wins and takes the whole split, so those legs stay in
    // the selection below.
    const selectedIdSet = new Set(transactions.map((t) => t.id));
    const legSplits = await withScopedDb(this.dataSource, (m) =>
      m.find(TransactionSplit, {
        where: { linkedTransactionId: In([...selectedIdSet]) },
      }),
    );
    // A parent whose every line is a selected leg loses all of them: removing
    // the lines one by one would collapse it at the second-last removal and the
    // last line would be gone, so that split is deleted whole, as when its
    // parent is selected. With fewer lines selected, a collapse can only follow
    // the last removal of that parent, so no later removal meets a missing line.
    const parentIdsToCheck = [
      ...new Set(
        legSplits
          .map((split) => split.transactionId)
          .filter((id) => !selectedIdSet.has(id)),
      ),
    ];
    const allLines =
      parentIdsToCheck.length > 0
        ? await withScopedDb(this.dataSource, (m) =>
            m.find(TransactionSplit, {
              where: { transactionId: In(parentIdsToCheck) },
            }),
          )
        : [];
    const fullyCovered = new Set(
      parentIdsToCheck.filter((parentId) =>
        allLines
          .filter((line) => line.transactionId === parentId)
          .every(
            (line) =>
              line.linkedTransactionId !== null &&
              selectedIdSet.has(line.linkedTransactionId),
          ),
      ),
    );
    const lineRemovals = legSplits
      .filter(
        (split) =>
          !selectedIdSet.has(split.transactionId) &&
          !fullyCovered.has(split.transactionId),
      )
      // Parent then line id: the same order on every run.
      .sort(
        (x, y) =>
          x.transactionId.localeCompare(y.transactionId) ||
          x.id.localeCompare(y.id),
      );
    const lineLegIds = new Set(lineRemovals.map((s) => s.linkedTransactionId));
    const allIds = selectedIds.filter((id) => !lineLegIds.has(id));

    // Every account whose balance this delete touches, including accounts
    // reached only through a linked transfer leg or a split counterpart.
    //
    // The recalculation set used to be built from `transactions` alone, after
    // the commit -- so bulk-deleting one leg of a transfer reversed both live
    // balances correctly but left the counterpart account's monthly net-worth
    // snapshot carrying the deleted amount (audit P5-012). The single-transfer
    // delete path already tracked all affected accounts, which is what showed
    // the intended coverage. Collected inside the transaction, where the linked
    // rows are loaded, and consumed after it commits.
    const affectedAccountIds = new Set<string>(
      transactions.map((t) => t.accountId),
    );

    // Balance adjustments and both delete passes commit atomically.
    let deleted = 0;
    let lineDeleted = 0;
    const touchedSecurityIds = new Set<string>();
    await withScopedDb(this.dataSource, async (m) => {
      // Each removal locks, checks the reconciled lock and re-totals inside this
      // transaction, so a refusal anywhere below rolls every line back too.
      // An Income vs Expenses posting cannot be a receiving transfer leg.
      // If one appeared since the register read, refuse before removing a line.
      if (readReportPostings && lineRemovals.length)
        throw reportSelectionChanged();
      if (lineRemovals.length > 0) {
        const parents = await m.find(Transaction, {
          where: {
            id: In([...new Set(lineRemovals.map((s) => s.transactionId))]),
            userId,
          },
        });
        const parentById = new Map(parents.map((p) => [p.id, p]));
        for (const split of lineRemovals) {
          const parent = parentById.get(split.transactionId);
          if (!parent) continue;
          affectedAccountIds.add(parent.accountId);
          await this.splitService.removeSplit(parent, split.id, userId);
          lineDeleted++;
        }
      }
      if (allIds.length === 0) return;
      const transactionIdsSet = new Set(allIds);

      // A split-transfer leg links to its split PARENT, not to a mirror leg.
      // Queuing that link as "the other leg" deleted the parent, cascaded its
      // split rows and left every sibling leg standing with its money: a
      // -100.00 split to B (60.00) and C (40.00), bulk-deleted from B's
      // register, left C at 40.00 with nothing on the other side (A26-H05). So
      // a selected leg whose parent is selected too brings the parent's
      // whole set. A leg alone never reaches here: it was routed to
      // `removeSplit` above (kenlasko/monize#2366).
      const legParents = await m.find(TransactionSplit, {
        select: { transactionId: true },
        where: { linkedTransactionId: In([...transactionIdsSet]) },
      });
      const parentIds = new Set<string>(
        legParents.map((split) => split.transactionId),
      );
      for (const tx of transactions) {
        if (tx.isSplit) parentIds.add(tx.id);
      }

      // Split parents first, on their own, then everything else ascending: the
      // by-role order of common/db/locks.ts, so this path cannot hold a leg a
      // `removeSplit` holding its parent is waiting for (RV4-005). Their split
      // rows are read under the parent lock, so the legs collected are the set
      // the deletion removes, not the set the pre-read saw.
      const lockedParents = await lockTransactionRows(
        m,
        [...parentIds],
        userId,
      );
      const parentSplits =
        lockedParents.size > 0
          ? await m.find(TransactionSplit, {
              select: {
                transactionId: true,
                linkedTransactionId: true,
                transferAccountId: true,
              },
              where: { transactionId: In([...lockedParents.keys()]) },
            })
          : [];

      // Every row this delete removes besides the selected ones: a plain
      // transfer's mirror, a split parent reached through its leg, and each
      // leg of every split parent in the set.
      const linkedIdsToDelete = new Set<string>();
      const queue = (id: string | null | undefined) => {
        if (id && !transactionIdsSet.has(id)) linkedIdsToDelete.add(id);
      };
      for (const tx of transactions) queue(tx.linkedTransactionId);
      for (const parentId of lockedParents.keys()) queue(parentId);
      for (const split of parentSplits) queue(split.linkedTransactionId);

      // Lock every row about to be deleted -- primary and linked alike --
      // ascending by id, and derive the reversals from the locked values.
      //
      // The `transactions` read above happened before this transaction opened,
      // so its amounts and statuses are a claim about the past. A row another
      // request deleted in the meantime is simply absent from `locked`, and gets
      // no reversal: reversing an amount whose row is already gone is how a
      // double delete leaves the balance 10.00 above the ledger (P4-003).
      const lockedRest = await lockTransactionRows(
        m,
        [...allIds, ...linkedIdsToDelete].filter(
          (id) => !lockedParents.has(id),
        ),
        userId,
      );
      const locked = new Map([...lockedParents, ...lockedRest]);
      if (readReportPostings) {
        const current = new Set(
          (await readReportPostings(m)).map((p) => p.transactionId),
        );
        if (
          current.size !== selectedIdSet.size ||
          selectedIds.some((id) => !current.has(id) || !locked.has(id))
        ) {
          throw reportSelectionChanged();
        }
      }

      // Every linked leg and split counterpart this delete removes was locked
      // above and lives in `locked`, so its account joins the net-worth
      // fan-out beside the primary rows. The recalculation set used to be the
      // selected rows alone, which left the counterpart account -- reached only
      // through the linked leg -- carrying the deleted amount in its monthly
      // net-worth snapshot beside a corrected live balance (audit P5-012).
      for (const tx of locked.values()) {
        affectedAccountIds.add(tx.accountId);
      }

      // An investment cash leg belongs to its trade (the single delete refuses
      // it too): refuse the whole batch, in one query over every row it would
      // remove, before anything is written.
      const ownedLegs: { transaction_id: string }[] = await m.query(
        // includes VOID rows: records read -- ownership, not effect.
        `SELECT transaction_id FROM investment_transactions WHERE transaction_id = ANY($1)`,
        [[...locked.keys()]],
      );
      if (ownedLegs.length > 0) throw investmentCashLegLockedError();

      // Strict reconciled lock over the locked delete set, primary rows and
      // linked legs alike, before the first reversal.
      await assertReconciledRowsMutable(m, userId, [...locked.values()]);

      // Each split parent's own cleanup, the one the single delete runs: it
      // reverses embedded investment rows (CASCADE alone leaves their shares in
      // the holdings) and removes and reverses the transfer legs its splits
      // created, so those legs leave the batch's own reversal pass below.
      //
      // Both checks that can refuse a removal wait for the last parent: a batch
      // holding a purchase and the sale it covers, in two splits, is not
      // refused because one went before the other.
      const removedBySplitCleanup = new Set<string>();
      const removedPositions: RemovedPosition[] = [];
      const bondGuard = createBondWriteGuard(m, userId);
      const closedLedgers = await beginClosedLedgerGuard(m, userId, {
        unlocked: true,
      });
      for (const parentId of [...lockedParents.keys()].sort()) {
        for (const acc of await this.splitService.deleteSplitSideEffects(
          parentId,
          userId,
          { touchedSecurityIds, bondGuard, removedPositions },
        )) {
          affectedAccountIds.add(acc);
        }
      }
      await bondGuard.verify();
      await closedLedgers.verify();
      await this.splitService.assertRemovedLinesCovered(
        m,
        userId,
        removedPositions,
      );
      for (const split of parentSplits) {
        if (split.linkedTransactionId && split.transferAccountId) {
          removedBySplitCleanup.add(split.linkedTransactionId);
        }
      }
      // A selected leg the cleanup already removed is a selected row deleted:
      // the primary DELETE below no longer sees it, so count it here.
      let removedSelectedBySplitCleanup = 0;
      for (const id of removedBySplitCleanup) {
        if (transactionIdsSet.has(id) && locked.has(id)) {
          removedSelectedBySplitCleanup++;
        }
        locked.delete(id);
        linkedIdsToDelete.delete(id);
      }

      // What each locked row contributed, from the one deletion rule: a VOID
      // row moved nothing, a future-dated row is recomputed after it is gone.
      const balanceAdjustments = new Map<string, number>();
      const recalcAccountIds = new Set<string>();
      for (const tx of locked.values()) {
        const { delta, needsRecalc } = deletionBalanceEffect(tx);
        if (delta !== 0) {
          const current = balanceAdjustments.get(tx.accountId) ?? 0;
          // Stored amounts of one account, summed exactly at the column
          // scale: each delta already carries its currency's places, so
          // nothing is dropped from a coin's satoshis (INV-MONEY-001).
          balanceAdjustments.set(
            tx.accountId,
            sumMoney([current, delta], MONEY_SCALE),
          );
        }
        if (needsRecalc) recalcAccountIds.add(tx.accountId);
      }

      for (const accountId of [...balanceAdjustments.keys()].sort()) {
        const adjustment = balanceAdjustments.get(accountId)!;
        if (adjustment !== 0) {
          await this.accountsService.updateBalance(accountId, adjustment);
        }
      }

      // Delete linked transactions first (foreign key order)
      if (linkedIdsToDelete.size > 0) {
        await m
          .createQueryBuilder()
          .delete()
          .from(Transaction)
          .where("id IN (:...ids)", { ids: [...linkedIdsToDelete] })
          .andWhere("userId = :userId", { userId })
          .execute();
      }

      // Delete the primary transactions
      const primaryDeleted = await m
        .createQueryBuilder()
        .delete()
        .from(Transaction)
        .where("id IN (:...ids)", { ids: allIds })
        .andWhere("userId = :userId", { userId })
        .execute();
      // What the database removed, not what the pre-read hoped to remove: a row
      // a concurrent request already deleted must not be counted twice.
      deleted = (primaryDeleted.affected ?? 0) + removedSelectedBySplitCleanup;

      for (const accountId of [...recalcAccountIds].sort()) {
        await this.accountsService.recalculateCurrentBalance(userId, accountId);
      }
    });

    // Trigger net worth recalc for every affected account, deduplicated.
    for (const accountId of affectedAccountIds) {
      this.netWorthService.triggerDebouncedRecalc(accountId, userId);
    }
    await this.splitService.recomputeBondPricesAfterWrite(
      userId,
      touchedSecurityIds,
    );

    return { deleted: deleted + lineDeleted };
  }

  private extractUpdateFields(dto: BulkUpdateDto): Partial<Transaction> {
    const fields: Record<string, unknown> = {};

    if ("payeeId" in dto) {
      fields.payeeId = dto.payeeId ?? null;
    }
    if ("payeeName" in dto) {
      fields.payeeName = dto.payeeName ?? null;
    }
    if ("categoryId" in dto) {
      // category-fit-ok: bulkUpdate fits it per row (planCategoryWrite)
      fields.categoryId = dto.categoryId ?? null;
    }
    if ("description" in dto) {
      fields.description = dto.description ?? null;
    }
    if ("status" in dto) {
      fields.status = dto.status;
    }

    return fields as Partial<Transaction>;
  }

  /**
   * How many transactions a bulk update or delete of this selection will act
   * on: the count the confirmation shows. It is the length of the very id list
   * the write resolves (`resolveTransactionIds`), so the two cannot drift. The
   * register's own total can be larger: the bulk selection is scoped to the
   * caller's own rows (never another joint member's), and its "uncategorized"
   * and "transfer" category arms take whole rows only, not a split carrying
   * such a line (INV-REGISTER-002). A report-scoped selection is counted by
   * TransactionsService.countBulkSelection from the postings its write reads.
   */
  async countSelection(userId: string, dto: BulkSelectionDto): Promise<number> {
    return (await this.resolveTransactionIds(userId, dto)).length;
  }

  private async resolveTransactionIds(
    userId: string,
    dto: BulkSelectionDto,
  ): Promise<string[]> {
    if (dto.mode === "ids") {
      if (!dto.transactionIds || dto.transactionIds.length === 0) {
        return [];
      }

      const transactions = await withScopedDb(this.dataSource, (m) =>
        m
          .getRepository(Transaction)
          .createQueryBuilder("transaction")
          .select("transaction.id")
          .where("transaction.id IN (:...ids)", { ids: dto.transactionIds })
          .andWhere("transaction.userId = :userId", { userId })
          .getMany(),
      );

      return transactions.map((t) => t.id);
    }

    // Filter mode
    const transactions = await withScopedDb(this.dataSource, async (m) => {
      const queryBuilder = m
        .getRepository(Transaction)
        .createQueryBuilder("transaction")
        .select("transaction.id")
        .where("transaction.userId = :userId", { userId });

      await this.applyFilters(m, queryBuilder, userId, dto.filters || {});

      if (dto.excludedIds && dto.excludedIds.length > 0) {
        // One array parameter: an exclusion list may run to many thousand
        // ids, past PostgreSQL's 65,535 bind parameters as placeholders.
        queryBuilder.andWhere("NOT (transaction.id = ANY(:excludedIds))", {
          excludedIds: dto.excludedIds,
        });
      }

      return queryBuilder.getMany();
    });
    return transactions.map((t) => t.id);
  }

  /**
   * Classify the batch: every owned row is eligible (split parents included),
   * and the split parents are named so a category update can route their
   * change to the split lines instead of the parent row.
   */
  private async classifyTargets(
    userId: string,
    allIds: string[],
    /**
     * The status being applied, when this is a status update.
     *
     * Needed because a split-transfer leg cannot cross the VOID boundary on its
     * own: `expandTransferCounterparts` deliberately refuses to drag the split
     * PARENT along (that would void unrelated category children), so voiding the
     * leg alone left the parent's split row and total still recording money that
     * left the source and never arrived -- the same inconsistency the single-edit
     * path refuses in `updateSplitTransferLeg`, reached through the bulk path
     * instead. Skipped and reported.
     */
    newStatus?: TransactionStatus,
  ): Promise<{
    eligibleIds: string[];
    /** Split-transfer and investment cash legs, whatever their status. */
    guardedLegIds: string[];
    splitParentIds: string[];
    skipped: number;
    skippedReasons: string[];
  }> {
    const transactions = await withScopedDb(this.dataSource, (m) =>
      m
        .getRepository(Transaction)
        .createQueryBuilder("transaction")
        .select([
          "transaction.id",
          "transaction.isTransfer",
          "transaction.isSplit",
          "transaction.status",
        ])
        .where("transaction.id IN (:...ids)", { ids: allIds })
        .andWhere("transaction.userId = :userId", { userId })
        .getMany(),
    );

    // Which of the selected rows are a split's transfer counterpart. Only asked
    // when a status change could cross the VOID boundary.
    const transferLegIds = transactions
      .filter((t) => t.isTransfer)
      .map((t) => t.id);
    const splitLegIds = new Set<string>();
    if (newStatus !== undefined && transferLegIds.length > 0) {
      const owningSplits = await withScopedDb(this.dataSource, (m) =>
        m.find(TransactionSplit, {
          where: { linkedTransactionId: In(transferLegIds) },
          select: ["id", "linkedTransactionId"],
        }),
      );
      for (const split of owningSplits) {
        if (split.linkedTransactionId) {
          splitLegIds.add(split.linkedTransactionId);
        }
      }
    }

    // Which of the selected rows are the cash leg of an investment
    // transaction. Same shape as the split-leg rule: the investment row owns
    // the pair's VOID boundary, so a cash leg cannot cross it alone -- its
    // trade's shares would stay counted while its cash claims not to have
    // moved. Only asked when a status change could cross the boundary.
    const investmentLegIds = new Set<string>();
    if (newStatus !== undefined && transactions.length > 0) {
      const owningRows: { transaction_id: string }[] = await withScopedDb(
        this.dataSource,
        (m) =>
          m.query(
            // includes VOID rows: records read -- ownership, not effect.
            `SELECT transaction_id FROM investment_transactions
              WHERE transaction_id = ANY($1)`,
            [transactions.map((t) => t.id)],
          ),
      );
      for (const row of owningRows) {
        investmentLegIds.add(row.transaction_id);
      }
    }

    const skippedReasons: string[] = [];
    let splitLegVoidCount = 0;
    let investmentLegVoidCount = 0;

    const eligible = transactions.filter((t) => {
      const crossesVoid =
        newStatus !== undefined &&
        (t.status === TransactionStatus.VOID) !==
          (newStatus === TransactionStatus.VOID);
      if (crossesVoid && splitLegIds.has(t.id)) {
        splitLegVoidCount++;
        return false;
      }
      if (crossesVoid && investmentLegIds.has(t.id)) {
        investmentLegVoidCount++;
        return false;
      }
      return true;
    });

    if (splitLegVoidCount === 1) {
      skippedReasons.push(
        tr(
          "errors.transactions.bulkSplitTransferLegSkippedOne",
          "1 split transfer was skipped (void or restore it from the split transaction it belongs to, so both sides change together)",
        ),
      );
    } else if (splitLegVoidCount > 1) {
      skippedReasons.push(
        tr(
          "errors.transactions.bulkSplitTransferLegSkippedMany",
          `${splitLegVoidCount} split transfers were skipped (void or restore them from the split transaction they belong to, so both sides change together)`,
          { count: splitLegVoidCount },
        ),
      );
    }

    if (investmentLegVoidCount === 1) {
      skippedReasons.push(
        tr(
          "errors.transactions.bulkInvestmentCashLegSkippedOne",
          "1 investment cash transaction was skipped (void or restore it by changing the investment transaction's status, so both sides change together)",
        ),
      );
    } else if (investmentLegVoidCount > 1) {
      skippedReasons.push(
        tr(
          "errors.transactions.bulkInvestmentCashLegSkippedMany",
          `${investmentLegVoidCount} investment cash transactions were skipped (void or restore them by changing the investment transactions' status, so both sides change together)`,
          { count: investmentLegVoidCount },
        ),
      );
    }

    return {
      eligibleIds: eligible.map((t) => t.id),
      guardedLegIds: [...splitLegIds, ...investmentLegIds],
      splitParentIds: eligible.filter((t) => t.isSplit).map((t) => t.id),
      skipped: splitLegVoidCount + investmentLegVoidCount,
      skippedReasons,
    };
  }

  /**
   * Which of the selected split parents' transfer lines the register showed,
   * the lines a Transfer category reaches (issue #3053); `null` when it showed
   * none. Each filter narrows as it does for the category lines
   * (`resolveLineRestriction`): a real category filter to the lines in it,
   * unless the Transfers filter or an `is:transfer` search drew the split by
   * its transfer lines; a range, search or tag filter to the lines it matches.
   * An income/expense view names its postings; a float view shows a split by
   * its budgeted lines, never a transfer line; a Sankey transfer view shows it
   * by the node's own lines.
   */
  private async resolveTransferLineFilter(
    m: EntityManager,
    userId: string,
    dto: BulkUpdateDto,
    parentIds: string[],
    reportPostings: readonly ReportPosting[] | undefined,
  ): Promise<TransferLineFilter | null> {
    if (reportPostings) {
      return {
        splitIds: reportPostings.flatMap((row) =>
          row.splitId ? [row.splitId] : [],
        ),
      };
    }
    if (this.resolveFloatFilter(dto)) return null;
    const sankeyFlow = this.resolveSankeyFlow(dto);
    const inFilterMode = dto.mode === "filter";
    const categoryIds =
      dto.categoryFilterIds ??
      (inFilterMode ? dto.filters?.categoryIds : undefined);
    const tagIds = this.activeTagFilterIds(dto);
    const search =
      dto.searchFilter ?? (inFilterMode ? dto.filters?.search : "");
    let lineCategoryIds: string[] | undefined;
    if (
      categoryIds &&
      categoryIds.length > 0 &&
      !categoryIds.includes("transfer")
    ) {
      lineCategoryIds = await this.expandRealCategoryIds(
        m,
        userId,
        categoryIds,
      );
      // Only the uncategorized pseudo-id: the register drew no split by a
      // transfer line, unless a search listed it as a transfer.
      if (lineCategoryIds === undefined && !searchSelectsTransfersOnly(search))
        return null;
    }
    const rangeOnLines = registerRangeReadsLines({
      categoryIds,
      tagIds,
      search,
      sankeyFlow,
    });
    const searchIds = registerSearchNarrows(search)
      ? await this.linesMatchingSearch(m, userId, parentIds, search ?? "")
      : undefined;
    const splitIds = sankeyFlow
      ? await this.sankeyFlowLines(m, userId, parentIds, sankeyFlow, searchIds)
      : searchIds;
    return {
      categoryIds: lineCategoryIds,
      ...(rangeOnLines ? this.activeAmountRange(dto) : {}),
      splitIds,
      tagIds,
    };
  }

  /**
   * The budget float filter the register was showing, in either selection
   * mode: the request's own `floatFilter`, or a filter-mode selection's.
   */
  private resolveFloatFilter(
    dto: BulkUpdateDto,
  ): FloatRegisterFilter | undefined {
    const source =
      dto.floatFilter ??
      (dto.mode === "filter" && dto.filters?.floatBudgetId !== undefined
        ? {
            floatBudgetId: dto.filters.floatBudgetId,
            floatCategoryId: dto.filters.floatCategoryId,
          }
        : undefined);
    if (!source) return undefined;
    return {
      budgetId: source.floatBudgetId,
      ...(source.floatCategoryId !== undefined
        ? { categoryId: source.floatCategoryId }
        : {}),
    };
  }

  /**
   * The Cash Flow Sankey transfer filter the register was showing, in either
   * selection mode, read as `resolveFloatFilter` reads the float's.
   */
  private resolveSankeyFlow(dto: BulkUpdateDto): SankeyFlowFilter | undefined {
    return sankeyFlowFromFields(
      dto.flowFilter ?? (dto.mode === "filter" ? dto.filters : undefined),
    );
  }

  /** The selected parents' transfer lines a Sankey node counts. */
  private async sankeyFlowLines(
    m: EntityManager,
    userId: string,
    parentIds: string[],
    filter: SankeyFlowFilter,
    within: readonly string[] | undefined,
  ): Promise<string[]> {
    const flow = sankeyFlowPostingSql("t", "s", userId, filter, "bulkLine");
    const rows: Array<{ id: string }> = await m
      .getRepository(TransactionSplit)
      .createQueryBuilder("s")
      .innerJoin("s.transaction", "t")
      .select("s.id", "id")
      .where("t.id = ANY(:flowParentIds)", { flowParentIds: parentIds })
      .andWhere(flow.sql, flow.params)
      .getRawMany();
    const ids = rows.map((row) => row.id);
    if (within === undefined) return ids;
    const named = new Set(within);
    return ids.filter((id) => named.has(id));
  }

  /**
   * Under a budget float filter the register drew each split with only the
   * lines the float counts (issue #2922), so a recategorization rewrites
   * those lines and no other: the selected parents' lines that pass the
   * float's own predicate, and the category filter's restriction too when one
   * was active.
   */
  private async floatSplitRestriction(
    m: EntityManager,
    userId: string,
    parentIds: string[],
    filter: FloatRegisterFilter,
    categoryRestriction: string[] | undefined,
  ): Promise<{ splitIds: string[] }> {
    const float = floatRegisterPostingSql(
      "t",
      "s",
      await resolveFloatRegisterScope(m, userId, filter),
      "bulkLine",
    );
    const qb = m
      .getRepository(TransactionSplit)
      .createQueryBuilder("s")
      .innerJoin("s.transaction", "t")
      .select("s.id", "id")
      .where("t.id = ANY(:floatParentIds)", { floatParentIds: parentIds })
      .andWhere(float.sql, float.params);
    if (categoryRestriction !== undefined) {
      qb.andWhere("s.category_id = ANY(:floatLineCategoryIds)", {
        floatLineCategoryIds: categoryRestriction,
      });
    }
    const rows: Array<{ id: string }> = await qb.getRawMany();
    return { splitIds: rows.map((row) => row.id) };
  }

  /**
   * The line restriction narrowed to the split lines the float counts, when a
   * float filter was active. The float's lines are already read under the
   * category restriction (`floatSplitRestriction`), so only a restriction to
   * named lines (an amount range's) narrows them further.
   */
  private withinFloatLines(
    restriction: string[] | { splitIds: string[] } | undefined,
    floatLines: { splitIds: string[] },
  ): { splitIds: string[] } {
    if (restriction === undefined || Array.isArray(restriction)) {
      return floatLines;
    }
    const named = new Set(restriction.splitIds);
    return { splitIds: floatLines.splitIds.filter((id) => named.has(id)) };
  }

  /**
   * The restriction set for split-line recategorization: filter mode with real
   * category UUIDs in the filter yields the descendant-expanded set (matching
   * the selection's own expansion); everything else -- ids mode, no category
   * filter, pseudo-ids only -- is unrestricted (`undefined` = all category
   * lines), per Truth table A in docs/specs/split-bulk-update.md. The
   * "uncategorized" pseudo-id then widens or narrows this to the
   * uncategorized lines in `resolveLineRestriction`, which every write reads.
   *
   * Except where the view matched a split by its transfer line (the Transfers
   * filter without a real category, an `is:transfer` search term, or a Sankey
   * transfer node): the
   * register showed only that line, so no category line is rewritten (an
   * empty restriction), INV-REPORT-006 and I2.
   */
  private async resolveCategoryRestriction(
    m: EntityManager,
    userId: string,
    dto: BulkUpdateDto,
  ): Promise<string[] | undefined> {
    const search =
      dto.searchFilter ?? (dto.mode === "filter" ? dto.filters?.search : "");
    if (searchSelectsTransfersOnly(search)) return [];
    // The restriction keys off the category filter that was ACTIVE in the UI,
    // not off the selection mode: hand-picked rows arrive as mode "ids" and
    // must still honor the filter the user was looking through, so the client
    // sends it explicitly as categoryFilterIds in both modes. Filter-mode
    // filters.categoryIds remains a fallback for payloads without the field.
    const categoryIds =
      dto.categoryFilterIds ??
      (dto.mode === "filter" ? dto.filters?.categoryIds : undefined);
    if (!categoryIds || categoryIds.length === 0) return undefined;
    // Undefined (pseudo-ids only) leaves the lines unrestricted; an empty
    // expansion of real ids restricts to no line at all.
    const realIds = await this.expandRealCategoryIds(m, userId, categoryIds);
    // Pseudo-ids only, and one is the transfer filter: a split reached it by
    // its transfer line, or by an uncategorized line, which
    // resolveLineRestriction adds back.
    if (realIds === undefined && categoryIds.includes("transfer")) return [];
    return realIds;
  }

  /**
   * The tag filter active in the UI, in either selection mode or an
   * income/expense view; filter-mode `filters.tagIds` is the fallback, as in
   * `resolveLineRestriction`.
   */
  private activeTagFilterIds(dto: BulkUpdateDto): string[] | undefined {
    const tagIds =
      dto.tagFilterIds ??
      (dto.mode === "filter" || dto.reportCategoryScope
        ? dto.filters?.tagIds
        : undefined);
    return tagIds && tagIds.length > 0 ? tagIds : undefined;
  }

  /**
   * The amount range active in the UI, in either selection mode; filter-mode
   * `filters` is the fallback, as in `resolveCategoryRestriction`.
   */
  private activeAmountRange(dto: BulkUpdateDto): AmountRange {
    const filters = dto.mode === "filter" ? dto.filters : undefined;
    return {
      amountFrom: dto.amountFilterFrom ?? filters?.amountFrom,
      amountTo: dto.amountFilterTo ?? filters?.amountTo,
      amountDirection: dto.amountFilterDirection ?? filters?.amountDirection,
    };
  }

  /**
   * The split lines a recategorization may rewrite: the category restriction
   * (`resolveCategoryRestriction`), widened by the uncategorized lines where
   * the "uncategorized" pseudo-id is in the filter, and narrowed to the lines
   * inside the active amount range wherever the register draws a split by its
   * lines (`registerRangeReadsLines`), and to the lines a search or a tag
   * filter shows. Under each the register shows only
   * the matching lines, and a line it hid is never rewritten: a categorized
   * sibling of an uncategorized line keeps its category
   * (docs/specs/split-bulk-update.md I2, INV-REPORT-006). An income/expense
   * view never comes here: its scope rewrites the postings the register
   * listed (`reportPostings`).
   */
  private async resolveLineRestriction(
    m: EntityManager,
    userId: string,
    dto: BulkUpdateDto,
    parentIds: string[],
  ): Promise<string[] | { splitIds: string[] } | undefined> {
    // A Sankey node shows a split by its transfer lines alone, so no category
    // line was on screen to rewrite.
    if (this.resolveSankeyFlow(dto)) return [];
    const byCategory = await this.resolveCategoryRestriction(m, userId, dto);
    const inFilterMode = dto.mode === "filter";
    const range = this.activeAmountRange(dto);
    const categoryIds =
      dto.categoryFilterIds ??
      (inFilterMode ? dto.filters?.categoryIds : undefined);
    const tagIds =
      dto.tagFilterIds ?? (inFilterMode ? dto.filters?.tagIds : undefined);
    const search =
      dto.searchFilter ?? (inFilterMode ? dto.filters?.search : "");
    // The register's uncategorized arm lists a split by its lines with no
    // category (transactions.service.ts applyCategoryFilters); a positive
    // is:transfer term still lists it by its transfer line alone.
    const uncategorizedLines =
      !!categoryIds?.includes("uncategorized") &&
      !searchSelectsTransfersOnly(search);
    const rangeOnLines =
      amountRangeNarrows(range) &&
      registerRangeReadsLines({ categoryIds, tagIds, search });
    // A search draws a split by the lines it matches at split grain, as the
    // listing applies it; a line it hid is not rewritten.
    const searchLines = registerSearchNarrows(search);
    // A tag filter draws a split by the lines that carry a selected tag, or
    // by every line when its parent does (tagFilterExistsSql's two arms).
    const tagLines = tagIds && tagIds.length > 0 ? tagIds : null;
    const noCategoryLine = Array.isArray(byCategory) && byCategory.length === 0;
    if (
      !uncategorizedLines &&
      (noCategoryLine || (!rangeOnLines && !searchLines && !tagLines))
    ) {
      return byCategory;
    }
    // Under the pseudo-id the real arm is the restriction's own ids, or none
    // (an empty array, which matches no line) when the filter names no real
    // category; otherwise NULL leaves the category unrestricted.
    const realIds = Array.isArray(byCategory)
      ? byCategory
      : uncategorizedLines
        ? []
        : null;
    const matchedLineIds = searchLines
      ? await this.linesMatchingSearch(m, userId, parentIds, search ?? "")
      : null;
    const rows: { id: string }[] = await m.query(
      `SELECT s.id
         FROM transaction_splits s
         JOIN transactions t ON t.id = s.transaction_id
        WHERE t.user_id = $1
          AND s.transaction_id = ANY($2)
          AND s.kind = 'category'
          AND ($3::uuid[] IS NULL
               OR s.category_id = ANY($3::uuid[])
               OR ($6::boolean
                   AND s.category_id IS NULL
                   AND s.transfer_account_id IS NULL
                   AND ${investmentLinkedSplitExclusion("s")}))
          AND ${amountRangeSql(
            "s.amount",
            rangeOnLines ? range.amountDirection : undefined,
            { from: "$4", to: "$5" },
          )}
          AND ($7::uuid[] IS NULL OR s.id = ANY($7::uuid[]))
          AND ($8::uuid[] IS NULL
               OR EXISTS (SELECT 1 FROM transaction_tags lr_tt
                           WHERE lr_tt.transaction_id = s.transaction_id
                             AND lr_tt.tag_id = ANY($8::uuid[]))
               OR EXISTS (SELECT 1 FROM transaction_split_tags lr_stt
                           WHERE lr_stt.transaction_split_id = s.id
                             AND lr_stt.tag_id = ANY($8::uuid[])))`,
      [
        userId,
        parentIds,
        realIds,
        rangeOnLines ? (range.amountFrom ?? null) : null,
        rangeOnLines ? (range.amountTo ?? null) : null,
        uncategorizedLines,
        matchedLineIds,
        tagLines,
      ],
    );
    return { splitIds: rows.map((row) => row.id) };
  }

  /**
   * The lines of these parents a register search matches at split grain, the
   * lines the listing hydrates under it (`buildRegisterListingQuery`).
   */
  private async linesMatchingSearch(
    m: EntityManager,
    userId: string,
    parentIds: string[],
    search: string,
  ): Promise<string[]> {
    const qb = m
      .getRepository(Transaction)
      .createQueryBuilder("transaction")
      .innerJoin("transaction.splits", "lineSplits")
      .select("lineSplits.id", "id")
      .where("transaction.userId = :lineUserId", { lineUserId: userId })
      .andWhere("transaction.id = ANY(:lineParentIds)", {
        lineParentIds: parentIds,
      });
    await applyTransactionSearch(m, qb, search, {
      userId,
      transaction: "transaction",
      splits: "lineSplits",
      grain: "split",
      paramPrefix: "lineSrch",
    });
    const rows: { id: string }[] = (await qb.getRawMany()) ?? [];
    return rows.map((row) => row.id);
  }

  /**
   * Pre-write values of exactly the fields this run changes, camel-cased to the
   * shape ActionHistoryService.undoBulkUpdate restores. Raw SQL on purpose: no
   * DATE/decimal columns are captured, and the column list comes from the
   * SNAPSHOT_COLUMNS whitelist, never from request input.
   */
  private async readParentSnapshot(
    m: EntityManager,
    userId: string,
    eligibleIds: string[],
    updateFields: Partial<Transaction>,
    isUpdatingTags: boolean,
  ): Promise<{
    rows: Record<string, unknown>[];
    tagsByTransaction: Map<string, string[]>;
  }> {
    const fieldKeys = Object.keys(updateFields).filter(
      (k) => k in SNAPSHOT_COLUMNS,
    );
    const columns = [
      "id",
      "account_id",
      ...fieldKeys.map((k) => SNAPSHOT_COLUMNS[k]),
    ];
    const rawRows: Record<string, unknown>[] =
      (await m.query(
        `SELECT ${columns.join(", ")} FROM transactions WHERE user_id = $1 AND id = ANY($2)`,
        [userId, eligibleIds],
      )) ?? [];

    const rows = rawRows.map((raw) => {
      const row: Record<string, unknown> = {
        id: raw.id,
        accountId: raw.account_id,
      };
      for (const key of fieldKeys) {
        row[key] = raw[SNAPSHOT_COLUMNS[key]] ?? null;
      }
      return row;
    });

    const tagsByTransaction = new Map<string, string[]>();
    if (isUpdatingTags) {
      const tagRows: { transaction_id: string; tag_id: string }[] =
        (await m.query(
          `SELECT tt.transaction_id, tt.tag_id
             FROM transaction_tags tt
             JOIN transactions t ON t.id = tt.transaction_id
            WHERE t.user_id = $1 AND tt.transaction_id = ANY($2)`,
          [userId, eligibleIds],
        )) ?? [];
      for (const tagRow of tagRows) {
        const list = tagsByTransaction.get(tagRow.transaction_id) ?? [];
        tagsByTransaction.set(tagRow.transaction_id, [...list, tagRow.tag_id]);
      }
    }

    return { rows, tagsByTransaction };
  }

  /**
   * Which selected rows the category fits, and the other side of each
   * transfer row it reaches (`docs/specs/transfer-categories.md` section
   * 4.1, "Bulk update"). A Transfer category is written to each selected
   * transfer row; each selected category row (an ordinary row) keeps its
   * category and is reported, as is each split parent's set of category
   * lines. A selected split parent's transfer lines the register showed take
   * it, with the row each created in the other account (issue #3053). The
   * category is checked for ownership in the same read.
   */
  private async planCategoryWrite(
    m: EntityManager,
    userId: string,
    category: Category | null,
    eligibleIds: readonly string[],
    splitParentIds: ReadonlySet<string>,
    transferLineFilterOf: (
      parentIds: string[],
    ) => Promise<TransferLineFilter | null>,
  ): Promise<BulkCategoryPlan> {
    const transferCategory =
      category !== null && !categoryFits(category, "category");
    const readRows = async () =>
      (await m.query(
        `SELECT id, is_transfer AS "isTransfer",
                linked_transaction_id AS "linkedTransactionId"
           FROM transactions WHERE id = ANY($1) AND user_id = $2`,
        [eligibleIds, userId],
      )) as { id: string; isTransfer: boolean; linkedTransactionId: string }[];
    // One batch, never a round trip per row (issue #3067).
    const partnersOf = (
      rows: Awaited<ReturnType<typeof readRows>>,
    ): Promise<CategoryPartner[]> =>
      findCategoryPartners(
        m,
        userId,
        rows.filter((row) => !splitParentIds.has(row.id)),
      );
    // The rows a category write reaches are locked before their kind is read
    // for it, in the protocol's order: split parents (the selected ones and
    // those whose transfer line a selected row links) first, then every other
    // row ascending. The unlocked read only says which rows those are.
    const discovered = await partnersOf(await readRows());
    const parents = new Set([
      ...splitParentIds,
      ...discovered.flatMap((p) => (p.kind === "line" ? [p.parentId] : [])),
    ]);
    await lockTransactionRows(m, [...parents], userId);
    // The selected parents' shown transfer lines, read under the parent locks;
    // the rows they created are locked with the other rows below.
    const lineFilter =
      transferCategory && splitParentIds.size > 0
        ? await transferLineFilterOf([...splitParentIds])
        : null;
    const transferLines = lineFilter
      ? await readShownTransferLines(m, userId, [...splitParentIds], lineFilter)
      : [];
    await lockTransactionRows(
      m,
      [
        ...eligibleIds,
        ...discovered.flatMap((p) => (p.kind === "leg" ? [p.id] : [])),
        ...transferLines.flatMap((line) =>
          line.linkedTransactionId ? [line.linkedTransactionId] : [],
        ),
      ].filter((id) => !parents.has(id)),
      userId,
    );
    const rows = await readRows();
    const refusedIds: string[] = [];
    for (const row of rows) {
      if (splitParentIds.has(row.id)) continue;
      if (category && !categoryFits(category, holderOfRow(row))) {
        refusedIds.push(row.id);
      }
    }
    const refused = new Set(refusedIds);
    const partners = await partnersOf(
      rows.filter((row) => !refused.has(row.id)),
    );
    const seen = new Set(partners.map((p) => `${p.kind}:${p.id}`));
    const linePartners = transferLinePartners(transferLines).filter(
      (p) => !seen.has(`${p.kind}:${p.id}`),
    );
    return {
      refusedIds,
      partners: [...partners, ...linePartners],
      skipsCategoryLines: transferCategory,
      transferLineParentIds: new Set(
        transferLines.map((line) => line.parentId),
      ),
      categoryName: category?.name ?? null,
    };
  }

  /**
   * Set the other side of each transfer row to the category, and return the
   * undo snapshot of what changed: the other leg as a row, a split's transfer
   * line as its parent's changed line.
   */
  private async writePartnersWithSnapshot(
    m: EntityManager,
    userId: string,
    partners: readonly CategoryPartner[],
    categoryId: string | null,
  ): Promise<BulkUpdateSnapshot> {
    const before: Record<string, unknown>[] = [];
    const after: Record<string, unknown>[] = [];
    // One batch, never a round trip per partner (issue #3067).
    for (const written of await writeCategoryPartners(
      m,
      userId,
      partners,
      categoryId,
    )) {
      const { partner, accountId } = written;
      if (partner.kind === "leg") {
        before.push({ id: partner.id, accountId, categoryId: written.before });
        after.push({ id: partner.id, accountId, categoryId });
      } else {
        before.push({
          id: partner.parentId,
          accountId,
          splits: [{ id: partner.id, categoryId: written.before }],
        });
        after.push({
          id: partner.parentId,
          accountId,
          splits: [{ id: partner.id, categoryId }],
        });
      }
    }
    return { before, after };
  }

  /**
   * Assemble the before/after snapshots for the Action History record. Split
   * parents never carry `categoryId` in either side (undo/redo must not write a
   * parent category onto a split -- invariant I1); their changed lines ride
   * along as `splits: [{ id, categoryId?, tagIds? }]`, each key present only
   * when the batch wrote it. A parent whose lines took the tags carries no
   * `tagIds` of its own: its tags were not written (issue #3031).
   */
  private buildSnapshots(
    parentSnapshot: {
      rows: Record<string, unknown>[];
      tagsByTransaction: Map<string, string[]>;
    },
    updateFields: Partial<Transaction>,
    isUpdatingCategory: boolean,
    splitParentIdSet: Set<string>,
    isUpdatingTags: boolean,
    newTagIds: string[] | undefined,
    changedLines: ChangedSplitLine[],
    newCategoryId: string | null,
    /**
     * Rows the batch wrote only a status to -- transfer counterparts and
     * propagated split-child legs. Their after-state must not claim the other
     * updateFields or the tag set, which apply only to the selected rows.
     */
    statusOnlyIdSet: Set<string> = new Set(),
    taggedLines: readonly TaggedSplitLine[] = [],
  ): BulkUpdateSnapshot {
    type LineEntry = {
      before: Record<string, unknown>;
      after: Record<string, unknown>;
    };
    // Per parent, per line: the category and the tags the batch wrote.
    const linesByParent = new Map<string, Map<string, LineEntry>>();
    const entryFor = (transactionId: string, splitId: string): LineEntry => {
      const lines =
        linesByParent.get(transactionId) ?? new Map<string, LineEntry>();
      linesByParent.set(transactionId, lines);
      const entry = lines.get(splitId) ?? {
        before: { id: splitId },
        after: { id: splitId },
      };
      lines.set(splitId, entry);
      return entry;
    };
    for (const line of changedLines) {
      const entry = entryFor(line.transactionId, line.splitId);
      entry.before.categoryId = line.previousCategoryId;
      entry.after.categoryId = newCategoryId;
    }
    for (const line of taggedLines) {
      const entry = entryFor(line.transactionId, line.splitId);
      entry.before.tagIds = line.previousTagIds;
      entry.after.tagIds = newTagIds ?? [];
    }

    const before: Record<string, unknown>[] = [];
    const after: Record<string, unknown>[] = [];

    for (const row of parentSnapshot.rows) {
      const id = row.id as string;
      const isSplitParent = splitParentIdSet.has(id);
      const statusOnly = statusOnlyIdSet.has(id);

      const beforeRow: Record<string, unknown> = { ...row };
      const afterRow: Record<string, unknown> = statusOnly
        ? {
            id,
            accountId: row.accountId,
            // What the batch wrote the row: its pair's VOID-ness, never the
            // status the user picked for the selected leg (INV-TRANSFER-001).
            status:
              updateFields.status === undefined
                ? undefined
                : updateFields.status === TransactionStatus.VOID
                  ? TransactionStatus.VOID
                  : TransactionStatus.UNRECONCILED,
          }
        : {
            id,
            accountId: row.accountId,
            ...updateFields,
          };
      if (isUpdatingCategory && isSplitParent) {
        delete beforeRow.categoryId;
        delete afterRow.categoryId;
      }

      const lines = [...(linesByParent.get(id)?.values() ?? [])];
      const linesTookTags = lines.some((line) => "tagIds" in line.after);
      if (isUpdatingTags && !statusOnly && !linesTookTags) {
        beforeRow.tagIds = parentSnapshot.tagsByTransaction.get(id) ?? [];
        afterRow.tagIds = newTagIds ?? [];
      }

      if (lines.length > 0) {
        beforeRow.splits = lines.map((line) => line.before);
        afterRow.splits = lines.map((line) => line.after);
      }

      before.push(beforeRow);
      after.push(afterRow);
    }

    return { before, after };
  }

  /**
   * For transfer transactions in the batch, apply payee and description
   * updates to their linked counterparts so both sides stay in sync. The
   * category follows by its own rule, one category per transfer, in
   * `writeCategoryPartners` (INV-CATEGORY-002).
   */
  private async syncLinkedTransfers(
    m: EntityManager,
    userId: string,
    legs: TransferLegs,
    updateFields: Partial<Transaction>,
  ): Promise<void> {
    // Build the subset of fields that should sync to the linked side
    const syncFields: Record<string, unknown> = {};
    if ("payeeId" in updateFields) syncFields.payeeId = updateFields.payeeId;
    if ("payeeName" in updateFields)
      syncFields.payeeName = updateFields.payeeName;
    if ("description" in updateFields)
      syncFields.description = updateFields.description;

    if (Object.keys(syncFields).length === 0) return;

    const { plainLinkedIds, owningSplitIds } = legs;

    if (plainLinkedIds.length > 0) {
      await m
        .createQueryBuilder()
        .update(Transaction)
        .set(syncFields as Partial<Transaction>)
        .where("id IN (:...ids)", { ids: plainLinkedIds })
        .andWhere("userId = :userId", { userId })
        .execute();
    }

    // Split-transfer legs mirror the description onto the owning split's memo
    // instead (matching updateSplitTransferLeg); payee changes stay on the leg.
    if ("description" in syncFields && owningSplitIds.length > 0) {
      await m
        .createQueryBuilder()
        .update(TransactionSplit)
        .set({ memo: (syncFields.description as string | null) ?? null })
        .where("id IN (:...ids)", { ids: owningSplitIds })
        .execute();
    }
  }

  /**
   * Mirror a bulk tag change onto transfer counterparts, matching the
   * single-edit flow (the updateTransfer wrapper): plain transfer legs share
   * one tag set with their mirror leg; split-transfer legs mirror the tags
   * onto the owning split's split-level tags (never the split parent).
   */
  private async syncTransferTags(
    userId: string,
    legs: TransferLegs,
    eligibleIds: string[],
    tagIds: string[],
  ): Promise<void> {
    const { plainLinkedIds, owningSplitIds } = legs;

    // Mirror legs not already covered by the batch itself.
    const eligibleSet = new Set(eligibleIds);
    const linkedToUpdate = plainLinkedIds.filter((id) => !eligibleSet.has(id));
    if (linkedToUpdate.length > 0) {
      await this.tagsService.setTransactionTagsBulk(
        linkedToUpdate,
        tagIds,
        userId,
      );
    }

    if (owningSplitIds.length > 0) {
      await this.tagsService.setSplitTagsBulk(owningSplitIds, tagIds, userId);
    }
  }

  /**
   * Classify the transfer legs among a batch. A split-transfer leg is owned by
   * a transaction_splits row and its linkedTransactionId points at the split
   * PARENT (whose fields aggregate the whole split) -- syncing there would
   * clobber the parent. A plain transfer leg's linkedTransactionId is its
   * mirror leg, which is safe to sync.
   */
  private async classifyTransferLegs(
    m: EntityManager,
    userId: string,
    eligibleIds: string[],
  ): Promise<TransferLegs> {
    const repo = m.getRepository(Transaction);
    const transfers = await repo
      .createQueryBuilder("t")
      .select(["t.id", "t.linkedTransactionId"])
      .where("t.id IN (:...ids)", { ids: eligibleIds })
      .andWhere("t.userId = :userId", { userId })
      .andWhere("t.isTransfer = true")
      .andWhere("t.linkedTransactionId IS NOT NULL")
      .getMany();

    if (transfers.length === 0) {
      return {
        plainLinkedIds: [],
        owningSplitIds: [],
        owningSplitParentIds: [],
      };
    }

    const owningSplits = await m.find(TransactionSplit, {
      where: { linkedTransactionId: In(transfers.map((t) => t.id)) },
      select: ["id", "linkedTransactionId", "transactionId"],
    });
    const splitLegIds = new Set(owningSplits.map((s) => s.linkedTransactionId));

    const candidateLinkedIds = transfers
      .filter((t) => !splitLegIds.has(t.id))
      .map((t) => t.linkedTransactionId)
      .filter((id): id is string => id !== null);

    // A cross-owner counterpart belongs to another user; tag ids are per-user
    // reference data, so only same-user linked legs may be synced. (The
    // field sync in syncLinkedTransfers is additionally user-filtered in its
    // UPDATE, but the tag path hands these ids straight to the bulk tag
    // writer.)
    const plainLinkedIds =
      candidateLinkedIds.length === 0
        ? candidateLinkedIds
        : (
            await repo
              .createQueryBuilder("t")
              .select(["t.id"])
              .where("t.id IN (:...ids)", { ids: candidateLinkedIds })
              .andWhere("t.userId = :userId", { userId })
              .getMany()
          ).map((t) => t.id);

    return {
      plainLinkedIds,
      owningSplitIds: owningSplits.map((s) => s.id),
      owningSplitParentIds: owningSplits.map((s) => s.transactionId),
    };
  }

  /**
   * The selected ids plus the transfer counterpart of every transfer leg among
   * them, so a status change applies to both halves of one movement of money.
   *
   * A transfer is two rows that must agree: `recalculateCurrentBalance` and
   * every report exclude a VOID row, so a void source with an active
   * destination is money in one account that came from nowhere. Selecting only
   * one leg is the normal case (a filter or a single click in the list), which
   * is why the expansion belongs here rather than in the caller.
   *
   * Split-transfer legs are included too: the leg is a real transaction row in
   * the target account whose balance contribution has to stop with its
   * counterpart's. Only same-user rows are returned -- a cross-owner
   * counterpart is another user's ledger and is not ours to void, and the
   * UPDATE is user-filtered besides.
   */
  private async expandTransferCounterparts(
    m: EntityManager,
    userId: string,
    eligibleIds: string[],
    newStatus: TransactionStatus,
  ): Promise<string[]> {
    const repo = m.getRepository(Transaction);
    const allLegs = await repo
      .createQueryBuilder("t")
      .select(["t.id", "t.linkedTransactionId", "t.status"])
      .where("t.id IN (:...ids)", { ids: eligibleIds })
      .andWhere("t.userId = :userId", { userId })
      .andWhere("t.isTransfer = true")
      .andWhere("t.linkedTransactionId IS NOT NULL")
      .getMany();

    // Only a leg CROSSING the VOID boundary takes its counterpart with it: the
    // two rows are one movement of money, so VOID-membership is shared. The
    // reconciliation states are genuinely per-ledger (the PR's own spec), so a
    // bulk CLEARED/RECONCILED/UNRECONCILED must not stamp the counterpart in
    // an account whose statement was never touched -- ungated, working a
    // checking statement re-wrote the savings ledger's reconciliation state.
    const isNewVoid = newStatus === TransactionStatus.VOID;
    const legs = allLegs.filter(
      (t) => (t.status === TransactionStatus.VOID) !== isNewVoid,
    );

    if (legs.length === 0) return eligibleIds;

    const selected = new Set(eligibleIds);
    const candidates = legs
      .map((t) => t.linkedTransactionId)
      .filter((id): id is string => id !== null && !selected.has(id));

    if (candidates.length === 0) return eligibleIds;

    // A split-transfer leg's linkedTransactionId points at the split PARENT,
    // whose fields aggregate the whole split -- voiding that would void
    // unrelated category children. Keep the counterpart only when it is a
    // mirror leg, matching how classifyTransferLegs draws the same distinction
    // for field and tag syncing.
    const owningSplits = await m.find(TransactionSplit, {
      where: { linkedTransactionId: In(legs.map((t) => t.id)) },
      select: ["id", "linkedTransactionId"],
    });
    const splitLegIds = new Set(owningSplits.map((s) => s.linkedTransactionId));
    const mirrorIds = legs
      .filter((t) => !splitLegIds.has(t.id))
      .map((t) => t.linkedTransactionId)
      .filter((id): id is string => id !== null && !selected.has(id));

    if (mirrorIds.length === 0) return eligibleIds;

    const sameUser = await repo
      .createQueryBuilder("t")
      .select(["t.id"])
      .where("t.id IN (:...ids)", { ids: mirrorIds })
      .andWhere("t.userId = :userId", { userId })
      .getMany();

    return [...eligibleIds, ...sameUser.map((t) => t.id)];
  }

  /**
   * Every row a status change of `eligibleIds` could write, found without
   * reading a status: the selection, each plain transfer leg's mirror, and every
   * leg of each selected split parent. The crossing is decided later, on the
   * locked rows; this set only has to contain whatever that decision can pick.
   * Split parents come back apart from the rest so they can be locked first.
   *
   * `withOwningParents`, when the same batch sets a category: the split parent
   * whose transfer line a selected row links is among the parents too, since
   * the category write reaches that line (INV-CATEGORY-002) and a parent is
   * locked before any of its legs.
   */
  private async discoverStatusLockSet(
    m: EntityManager,
    userId: string,
    eligibleIds: string[],
    withOwningParents = false,
  ): Promise<{ parentIds: string[]; rowIds: string[] }> {
    const rows = await m
      .getRepository(Transaction)
      .createQueryBuilder("t")
      .select(["t.id", "t.isSplit", "t.isTransfer", "t.linkedTransactionId"])
      .where("t.id IN (:...ids)", { ids: eligibleIds })
      .andWhere("t.userId = :userId", { userId })
      .getMany();
    const selectedParentIds = rows.filter((t) => t.isSplit).map((t) => t.id);

    // A split-transfer leg's link names its split PARENT, which the expansion
    // never writes (see expandTransferCounterparts), so only a plain leg's
    // link is a mirror to lock.
    const transferLegIds = rows
      .filter((t) => t.isTransfer && t.linkedTransactionId)
      .map((t) => t.id);
    const owningSplits =
      transferLegIds.length > 0
        ? await m.find(TransactionSplit, {
            where: { linkedTransactionId: In(transferLegIds) },
            select: ["id", "linkedTransactionId", "transactionId"],
          })
        : [];
    const splitLegIds = new Set(owningSplits.map((s) => s.linkedTransactionId));
    const parentIds = [
      ...new Set([
        ...selectedParentIds,
        ...(withOwningParents
          ? owningSplits.map((split) => split.transactionId)
          : []),
      ]),
    ];
    const mirrorIds = rows
      .filter(
        (t) => t.isTransfer && t.linkedTransactionId && !splitLegIds.has(t.id),
      )
      .map((t) => t.linkedTransactionId as string);

    const parentLegIds =
      selectedParentIds.length > 0
        ? (
            await m.find(TransactionSplit, {
              where: { transactionId: In(selectedParentIds) },
              select: ["id", "linkedTransactionId"],
            })
          )
            .map((split) => split.linkedTransactionId)
            .filter((id): id is string => id !== null)
        : [];

    const parentIdSet = new Set(parentIds);
    const rowIds = [
      ...new Set([...eligibleIds, ...mirrorIds, ...parentLegIds]),
    ].filter((id) => !parentIdSet.has(id));
    return { parentIds, rowIds };
  }

  /**
   * The counterpart rows split-parent propagation WILL write for this batch,
   * discovered without writing anything: the ids feed the pre-write undo
   * snapshot and the row locks, so an undo can restore them and no delta is
   * derived from an unlocked row.
   */
  private async findSplitParentCounterpartIds(
    m: EntityManager,
    userId: string,
    statusIds: string[],
    newStatus: TransactionStatus,
  ): Promise<{ crossingParentIds: string[]; counterpartIds: string[] }> {
    if (statusIds.length === 0) {
      return { crossingParentIds: [], counterpartIds: [] };
    }
    const isNewVoid = newStatus === TransactionStatus.VOID;
    const parents = await m
      .getRepository(Transaction)
      .createQueryBuilder("t")
      .select(["t.id", "t.status"])
      .where("t.id IN (:...ids)", { ids: statusIds })
      .andWhere("t.userId = :userId", { userId })
      .andWhere("t.isSplit = true")
      .getMany();
    const crossingParentIds = parents
      .filter((t) => (t.status === TransactionStatus.VOID) !== isNewVoid)
      .map((t) => t.id);
    if (crossingParentIds.length === 0) {
      return { crossingParentIds, counterpartIds: [] };
    }
    const splits = await m.find(TransactionSplit, {
      where: { transactionId: In(crossingParentIds) },
      select: ["id", "linkedTransactionId"],
    });
    return {
      crossingParentIds,
      counterpartIds: splits
        .map((split) => split.linkedTransactionId)
        .filter((id): id is string => id !== null),
    };
  }

  /**
   * For every selected split parent whose status crosses the VOID boundary, apply
   * that status to the transfer counterparts its children created, moving each
   * counterpart's balance exactly once.
   *
   * Delegates to `TransactionSplitService.applyParentStatusToTransferCounterparts`
   * -- the same helper the single-transaction update path uses -- inside this
   * batch's transaction, so a bulk void and a single void cannot diverge.
   */
  private async propagateSplitParentStatus(
    m: EntityManager,
    userId: string,
    /** The crossing parents `findSplitParentCounterpartIds` discovered. */
    crossingParentIds: string[],
    newStatus: TransactionStatus,
    touchedSecurityIds?: Set<string>,
  ): Promise<Set<string>> {
    const affectedAccountIds = new Set<string>();

    for (const parentId of crossingParentIds) {
      // The counterpart accounts are not in `statusIds` -- they are discovered in
      // here -- so they have to be reported back or the batch's net-worth
      // invalidation misses them entirely (recheck RR4-003).
      for (const affected of await this.splitService.applyParentStatusToTransferCounterparts(
        m,
        parentId,
        userId,
        newStatus,
        touchedSecurityIds,
      )) {
        affectedAccountIds.add(affected);
      }
    }

    return affectedAccountIds;
  }

  private async handleStatusBalanceChanges(
    m: EntityManager,
    userId: string,
    eligibleIds: string[],
    newStatus: TransactionStatus,
  ): Promise<void> {
    const isNewVoid = newStatus === TransactionStatus.VOID;

    // Query transactions that will actually change to/from VOID
    const statusCondition = isNewVoid
      ? "transaction.status != :voidStatus"
      : "transaction.status = :voidStatus";

    // Only include non-future transactions in balance changes
    const today = todayYMD();

    const balanceDeltas = await m
      .getRepository(Transaction)
      .createQueryBuilder("transaction")
      .select("transaction.accountId", "accountId")
      .addSelect("SUM(transaction.amount)", "totalAmount")
      .where("transaction.id IN (:...ids)", { ids: eligibleIds })
      .andWhere("transaction.userId = :userId", { userId })
      .andWhere(statusCondition, { voidStatus: TransactionStatus.VOID })
      .andWhere("transaction.transactionDate <= :today", { today })
      .groupBy("transaction.accountId")
      .getRawMany();

    for (const row of balanceDeltas) {
      const amount = Number(row.totalAmount) || 0;
      if (amount === 0) continue;

      if (isNewVoid) {
        // Becoming VOID: subtract amounts from balances
        await this.accountsService.updateBalance(row.accountId, -amount);
      } else {
        // Leaving VOID: add amounts to balances
        await this.accountsService.updateBalance(row.accountId, amount);
      }
    }
  }

  private async triggerNetWorthRecalcForTransactions(
    userId: string,
    transactionIds: string[],
    extraAccountIds: Set<string> = new Set(),
  ): Promise<void> {
    const accountIds = await withScopedDb(this.dataSource, (m) =>
      m
        .getRepository(Transaction)
        .createQueryBuilder("transaction")
        .select("DISTINCT transaction.accountId", "accountId")
        .where("transaction.id IN (:...ids)", { ids: transactionIds })
        .getRawMany(),
    );

    const targets = new Set<string>(extraAccountIds);
    for (const row of accountIds) targets.add(row.accountId);

    for (const accountId of targets) {
      this.netWorthService.triggerDebouncedRecalc(accountId, userId);
    }
  }

  private async applyFilters(
    m: EntityManager,
    queryBuilder: SelectQueryBuilder<Transaction>,
    userId: string,
    filters: BulkUpdateFilterDto,
  ): Promise<void> {
    // The register's list request never asks for investment brokerage rows,
    // so the register never shows one and a select-all must never reach one.
    queryBuilder.leftJoin("transaction.account", "bulkAccount");
    queryBuilder.andWhere(brokerageExclusionForEntity("bulkAccount"));

    // Status, entry currency, attachments and the KEY:VALUE tag filter, parsed
    // and applied as the register's listing does, so the rows a select-all
    // reaches are the rows the person saw and the count they confirmed.
    applyRegisterRowNarrowing(
      queryBuilder,
      "transaction",
      {
        statuses: filters.statuses,
        originalCurrencyCodes: normalizeCurrencyCodes(
          filters.originalCurrencyCodes,
        ),
        hasAttachments: filters.hasAttachments,
        tagKeyFilter: parseTagKeyFilter(
          filters.tagKey,
          filters.tagKeyOp,
          filters.tagKeyValue,
        ),
      },
      "bulk",
    );

    // Each request-supplied id list binds as ONE array parameter
    // (`= ANY(:ids)`), never a placeholder per id.
    if (filters.accountIds && filters.accountIds.length > 0) {
      queryBuilder.andWhere("transaction.accountId = ANY(:accountIds)", {
        accountIds: filters.accountIds,
      });
    }

    if (filters.startDate) {
      queryBuilder.andWhere("transaction.transactionDate >= :startDate", {
        startDate: filters.startDate,
      });
    }

    if (filters.endDate) {
      queryBuilder.andWhere("transaction.transactionDate <= :endDate", {
        endDate: filters.endDate,
      });
    }

    let categorySplitsJoined = false;
    if (filters.categoryIds && filters.categoryIds.length > 0) {
      categorySplitsJoined = await this.applyCategoryFilters(
        m,
        queryBuilder,
        userId,
        filters.categoryIds,
      );
    }
    // The split alias the line-level arms (category, search, tag) share.
    let lineAlias: string | undefined = categorySplitsJoined
      ? "filterSplits"
      : undefined;

    applyPayeeFilter(queryBuilder, "transaction.payeeId", filters);

    if (filters.floatBudgetId !== undefined) {
      // The float's postings (issue #2922), on the line alias the category,
      // search and tag arms share, so one line has to satisfy all of them.
      if (lineAlias === undefined) {
        queryBuilder.leftJoin("transaction.splits", "floatSplits");
        lineAlias = "floatSplits";
      }
      const float = floatRegisterPostingSql(
        "transaction",
        lineAlias,
        await resolveFloatRegisterScope(m, userId, {
          budgetId: filters.floatBudgetId,
          ...(filters.floatCategoryId !== undefined
            ? { categoryId: filters.floatCategoryId }
            : {}),
        }),
        "bulk",
      );
      queryBuilder.andWhere(float.sql, float.params);
    }

    const sankeyFlow = sankeyFlowFromFields(filters);
    if (sankeyFlow) {
      if (lineAlias === undefined) {
        queryBuilder.leftJoin("transaction.splits", "flowSplits");
        lineAlias = "flowSplits";
      }
      const flow = sankeyFlowPostingSql(
        "transaction",
        lineAlias,
        userId,
        sankeyFlow,
        "bulk",
      );
      queryBuilder.andWhere(flow.sql, flow.params);
    }

    if (filters.search && filters.search.trim()) {
      // Split grain, so the selection is the transactions the register lists.
      // Which lines of a selected split a category change rewrites is still
      // `resolveCategoryRestriction`'s decision, read from the category filter
      // and the search (resolveCategoryRestriction). The category filter
      // joins `filterSplits` for real category ids and for the transfer
      // pseudo-id; otherwise the search joins its own alias, unless the float
      // filter already joined one.
      if (lineAlias === undefined) {
        queryBuilder.leftJoin("transaction.splits", "searchSplits");
        lineAlias = "searchSplits";
      }
      await applyTransactionSearch(m, queryBuilder, filters.search, {
        userId,
        transaction: "transaction",
        splits: lineAlias,
        grain: "split",
        paramPrefix: "srch",
      });
    }

    if (filters.tagIds && filters.tagIds.length > 0) {
      // Split-aware, as the listing: a tag on the parent, or on a split line.
      // The line's tags are joined off the SAME split alias the category and
      // search arms filter, so with those filters one line has to satisfy
      // all of them, as on the register. A separate alias let line 1 match
      // the category and line 2 the tag, selecting a row the register hid.
      if (lineAlias === undefined) {
        queryBuilder.leftJoin("transaction.splits", "tagSplits");
        lineAlias = "tagSplits";
      }
      queryBuilder.leftJoin("transaction.tags", "filterTags");
      queryBuilder.leftJoin(`${lineAlias}.tags`, "filterSplitTags");
      queryBuilder.andWhere(
        new Brackets((qb) => {
          qb.where("filterTags.id = ANY(:filterTagIds)", {
            filterTagIds: filters.tagIds,
          }).orWhere("filterSplitTags.id = ANY(:filterTagIds)");
        }),
      );
    }

    // The register's range: on a split's matching line where its category or
    // tag filter draws the split by its lines (registerRangeReadsLines), so
    // a select-all reaches the split the register lists for its shown line.
    // The uncategorized arm takes whole rows only, so with no split alias
    // joined the parent's amount is the row's.
    const rangeAmount =
      lineAlias !== undefined &&
      registerRangeReadsLines({ ...filters, sankeyFlow })
        ? `COALESCE(${lineAlias}.amount, transaction.amount)`
        : "transaction.amount";
    applyAmountRange(queryBuilder, rangeAmount, filters);
  }

  /**
   * The real (non-pseudo) category ids of a filter, descendant-expanded.
   * Written once so the selection predicate (applyCategoryFilters) and the
   * split-line recategorization restriction (resolveCategoryRestriction)
   * cannot drift apart. Returns undefined when the filter holds only
   * pseudo-ids (no real-category arm), and an EMPTY array when it names real
   * ids none of which is the person's category: that arm then matches nothing,
   * never everything.
   */
  private async expandRealCategoryIds(
    m: EntityManager,
    userId: string,
    categoryIds: string[],
  ): Promise<string[] | undefined> {
    const regularCategoryIds = categoryIds.filter(
      (id) => id !== "uncategorized" && id !== "transfer",
    );
    if (regularCategoryIds.length === 0) return undefined;
    return getAllCategoryIdsWithChildren(
      m.getRepository(Category),
      userId,
      regularCategoryIds,
    );
  }

  /**
   * Applies the category filter. Returns whether it joined `filterSplits`,
   * which it does for real category ids and for the transfer pseudo-id; the
   * search reuses that alias so both filters read the same split line.
   */
  private async applyCategoryFilters(
    m: EntityManager,
    queryBuilder: SelectQueryBuilder<Transaction>,
    userId: string,
    categoryIds: string[],
  ): Promise<boolean> {
    const hasUncategorized = categoryIds.includes("uncategorized");
    const hasTransfer = categoryIds.includes("transfer");

    let hasCondition = false;

    // Undefined when the filter names no real category. An empty array still
    // adds its arm: real ids none of which is the person's match no row, and
    // dropping the arm would widen the selection to every row.
    const realCategoryIds = await this.expandRealCategoryIds(
      m,
      userId,
      categoryIds,
    );

    if (hasUncategorized || hasTransfer || realCategoryIds !== undefined) {
      if (hasUncategorized) {
        queryBuilder.leftJoin("transaction.account", "filterAccount");
      }

      // The transfer arm reads a split's transfer line as the register does
      // (INV-REPORT-006), so it joins the split alias the real-category arm
      // and the search share.
      const joinsSplits = realCategoryIds !== undefined || hasTransfer;
      if (joinsSplits) {
        queryBuilder.leftJoin("transaction.splits", "filterSplits");
      }

      queryBuilder.andWhere(
        new Brackets((qb) => {
          if (hasUncategorized) {
            const method = hasCondition ? "orWhere" : "where";
            hasCondition = true;
            qb[method](
              `transaction.categoryId IS NULL AND transaction.isSplit = false AND transaction.isTransfer = false AND ${brokerageExclusionForEntity(
                "filterAccount",
              )} AND ${investmentLinkedTransactionExclusion("transaction")}`,
            );
          }
          if (hasTransfer) {
            const method = hasCondition ? "orWhere" : "where";
            hasCondition = true;
            // A whole transfer row or a split by its transfer line, the rows
            // the register lists (INV-REPORT-006). A split selected this way
            // keeps its category lines: resolveCategoryRestriction rewrites
            // none of them (docs/specs/split-bulk-update.md I2).
            qb[method](
              "(transaction.isTransfer = true OR filterSplits.transferAccountId IS NOT NULL)",
            );
          }
          if (realCategoryIds !== undefined) {
            const method = hasCondition ? "orWhere" : "where";
            hasCondition = true;
            // One array parameter for both arms, never a placeholder per id.
            qb[method](
              new Brackets((inner) => {
                inner
                  .where("transaction.categoryId = ANY(:filterCategoryIds)", {
                    filterCategoryIds: realCategoryIds,
                  })
                  .orWhere("filterSplits.categoryId = ANY(:filterCategoryIds)");
              }),
            );
          }
        }),
      );
    }
    return realCategoryIds !== undefined || hasTransfer;
  }
}
