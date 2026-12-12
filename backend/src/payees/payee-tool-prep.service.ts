import { BadRequestException, Injectable } from "@nestjs/common";
import { tr } from "../i18n/translate";
import { assertAliasAddable, HeldAlias } from "./payee-alias-changes";
import {
  PayeesService,
  CreatePayeePreview,
  UpdatePayeePreview,
  DeletePayeePreview,
  MergePayeePreview,
} from "./payees.service";
import {
  AiActionPreviewRow,
  BatchCreatePayeeRow,
  BatchUpdatePayeeRow,
  BatchDeletePayeeRow,
  BatchMergePayeeRow,
} from "../ai/actions/ai-action.types";
import {
  mergePayeePreviewRow,
  payeeEditDescriptorFields,
  payeePreviewRow,
} from "../ai/actions/ai-action-builder.service";
import { BulkCreateSkip, bulkSkipReason } from "../common/bulk-create.types";

/** Create-row input for manage_payees (names; resolved internally). */
export interface ManageCreatePayeeRow {
  name: string;
  categoryName?: string;
  /** Absent leaves it unset; a bare domain is normalised to https. */
  website?: string;
  /** Absent leaves it unset; an empty string clears it. */
  address?: string;
  email?: string;
  phone?: string;
}

/** Update-row input for manage_payees (identified by current name). */
export interface ManageUpdatePayeeRow {
  name: string;
  newName?: string;
  categoryName?: string;
  /** Absent leaves the stored address alone; an empty string clears it. */
  website?: string;
  /** Absent leaves it unset; an empty string clears it. */
  address?: string;
  email?: string;
  phone?: string;
  /** Alias texts (`*` is a wildcard) to add to the payee. */
  addAliases?: string[];
  /** The payee's alias texts to remove, matched ignoring case. */
  removeAliases?: string[];
  /** Also apply the resulting default category to its uncategorized rows. */
  applyCategoryToUncategorized?: boolean;
}

/** Delete-row input for manage_payees (identified by name). */
export interface ManageDeletePayeeRow {
  name: string;
}

/** Merge-row input for manage_payees: `name` is merged into `into`. */
export interface ManageMergePayeeRow {
  name: string;
  into: string;
  /** Default true: the source's name becomes an alias of the target. */
  addAsAlias?: boolean;
}

export interface PrepareCreatePayeesResult {
  okPreviews: CreatePayeePreview[];
  okRows: BatchCreatePayeeRow[];
  previewRows: AiActionPreviewRow[];
  okIndex: number[];
  skipped: BulkCreateSkip[];
}

export interface PrepareUpdatePayeesResult {
  okPreviews: UpdatePayeePreview[];
  okRows: BatchUpdatePayeeRow[];
  previewRows: AiActionPreviewRow[];
  okIndex: number[];
  skipped: BulkCreateSkip[];
}

export interface PrepareMergePayeesResult {
  okPreviews: MergePayeePreview[];
  okRows: BatchMergePayeeRow[];
  previewRows: AiActionPreviewRow[];
  okIndex: number[];
  skipped: BulkCreateSkip[];
}

export interface PrepareDeletePayeesResult {
  okPreviews: DeletePayeePreview[];
  okRows: BatchDeletePayeeRow[];
  previewRows: AiActionPreviewRow[];
  okIndex: number[];
  skipped: BulkCreateSkip[];
}

/**
 * Shared name-resolution + preview-building for the unified `manage_payees`
 * tool. Both tool surfaces (AI Assistant tool executor and MCP server) delegate
 * here so they stay thin adapters with identical behaviour (CLAUDE.md repo rule).
 *
 * Single-item resolution failures throw (the surfaces map the 4xx to a
 * user-facing message); bulk variants are best-effort, collecting per-row skips
 * instead of aborting the batch.
 */
@Injectable()
export class PayeeToolPrepService {
  constructor(private readonly payeesService: PayeesService) {}

  static createToBatchRow(preview: CreatePayeePreview): BatchCreatePayeeRow {
    return {
      name: preview.name,
      defaultCategoryId: preview.defaultCategoryId,
      website: preview.website,
      address: preview.address,
      email: preview.email,
      phone: preview.phone,
    };
  }

  static updateToBatchRow(preview: UpdatePayeePreview): BatchUpdatePayeeRow {
    return {
      payeeId: preview.payeeId,
      name: preview.name,
      defaultCategoryId: preview.defaultCategoryId,
      website: preview.website,
      address: preview.address,
      email: preview.email,
      phone: preview.phone,
      ...payeeEditDescriptorFields(preview),
    };
  }

  static mergeToBatchRow(preview: MergePayeePreview): BatchMergePayeeRow {
    return {
      sourcePayeeId: preview.sourcePayeeId,
      targetPayeeId: preview.targetPayeeId,
      addAsAlias: preview.addAsAlias,
    };
  }

  /**
   * `lookupContact` asks the preview to fill contact details the row did not
   * supply through the user's contact lookup (when they have enabled it).
   * Only the single-item paths pass it: a batch of up to 25 rows would be 25
   * model calls inside one chat turn, so batch rows are enriched in the
   * background after they commit instead.
   */
  async prepareCreatePayeeSingle(
    userId: string,
    row: ManageCreatePayeeRow,
    options: { lookupContact?: boolean } = {},
  ): Promise<CreatePayeePreview> {
    return this.payeesService.previewCreatePayee(
      userId,
      {
        name: row.name,
        categoryName: row.categoryName,
        website: row.website,
        address: row.address,
        email: row.email,
        phone: row.phone,
      },
      options,
    );
  }

  async prepareUpdatePayeeSingle(
    userId: string,
    row: ManageUpdatePayeeRow,
  ): Promise<UpdatePayeePreview> {
    return this.payeesService.previewUpdatePayee(userId, {
      name: row.name,
      newName: row.newName,
      categoryName: row.categoryName,
      website: row.website,
      address: row.address,
      email: row.email,
      phone: row.phone,
      addAliases: row.addAliases,
      removeAliases: row.removeAliases,
      applyCategoryToUncategorized: row.applyCategoryToUncategorized,
    });
  }

  async prepareMergePayeeSingle(
    userId: string,
    row: ManageMergePayeeRow,
  ): Promise<MergePayeePreview> {
    return this.payeesService.previewMergePayee(userId, {
      name: row.name,
      into: row.into,
      addAsAlias: row.addAsAlias,
    });
  }

  /**
   * Best-effort like the other batches, and one more refusal: a payee may be
   * merged away, or merged into, by only one row of a batch. A row whose
   * source an earlier row already merges, or whose target an earlier row
   * deletes (and the reverse), is skipped, because its card would describe a
   * payee the earlier row has moved or removed by the time it commits.
   */
  async prepareMergePayees(
    userId: string,
    rows: ManageMergePayeeRow[],
  ): Promise<PrepareMergePayeesResult> {
    const okPreviews: MergePayeePreview[] = [];
    const okRows: BatchMergePayeeRow[] = [];
    const previewRows: AiActionPreviewRow[] = [];
    const okIndex: number[] = [];
    const skipped: BulkCreateSkip[] = [];
    const sources = new Set<string>();
    const targets = new Set<string>();

    for (const [i, row] of rows.entries()) {
      try {
        const preview = await this.prepareMergePayeeSingle(userId, row);
        if (
          sources.has(preview.sourcePayeeId) ||
          targets.has(preview.sourcePayeeId) ||
          sources.has(preview.targetPayeeId)
        ) {
          throw new BadRequestException(
            tr(
              "errors.payees.mergeChained",
              `"${preview.sourceName}" or "${preview.targetName}" is already merged by an earlier item. Merge each payee once, straight into the payee it should become.`,
              { source: preview.sourceName, target: preview.targetName },
            ),
          );
        }
        sources.add(preview.sourcePayeeId);
        targets.add(preview.targetPayeeId);
        okPreviews.push(preview);
        okRows.push(PayeeToolPrepService.mergeToBatchRow(preview));
        okIndex.push(i);
        previewRows.push(mergePayeePreviewRow(preview));
      } catch (err) {
        const reason = bulkSkipReason(err);
        skipped.push({ index: i, reason });
        previewRows.push({
          status: "error",
          name: row.name ?? null,
          error: reason,
        });
      }
    }

    return { okPreviews, okRows, previewRows, okIndex, skipped };
  }

  async prepareDeletePayeeSingle(
    userId: string,
    row: ManageDeletePayeeRow,
  ): Promise<DeletePayeePreview> {
    return this.payeesService.previewDeletePayee(userId, { name: row.name });
  }

  async prepareCreatePayees(
    userId: string,
    rows: ManageCreatePayeeRow[],
  ): Promise<PrepareCreatePayeesResult> {
    const okPreviews: CreatePayeePreview[] = [];
    const okRows: BatchCreatePayeeRow[] = [];
    const previewRows: AiActionPreviewRow[] = [];
    const okIndex: number[] = [];
    const skipped: BulkCreateSkip[] = [];

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      try {
        const preview = await this.prepareCreatePayeeSingle(userId, row);
        okPreviews.push(preview);
        okRows.push(PayeeToolPrepService.createToBatchRow(preview));
        okIndex.push(i);
        previewRows.push(payeePreviewRow(preview));
      } catch (err) {
        const reason = bulkSkipReason(err);
        skipped.push({ index: i, reason });
        previewRows.push({
          status: "error",
          name: row.name ?? null,
          error: reason,
        });
      }
    }

    return { okPreviews, okRows, previewRows, okIndex, skipped };
  }

  async prepareUpdatePayees(
    userId: string,
    rows: ManageUpdatePayeeRow[],
  ): Promise<PrepareUpdatePayeesResult> {
    const okPreviews: UpdatePayeePreview[] = [];
    const okRows: BatchUpdatePayeeRow[] = [];
    const previewRows: AiActionPreviewRow[] = [];
    const okIndex: number[] = [];
    const skipped: BulkCreateSkip[] = [];
    // Aliases the batch's earlier rows add: each row's preview checked its
    // own against the stored ones only, and the commit would refuse a later
    // row's alias that overlaps an earlier row's.
    const addedByBatch: HeldAlias[] = [];

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      try {
        const preview = await this.prepareUpdatePayeeSingle(userId, row);
        for (const alias of preview.addAliases ?? []) {
          assertAliasAddable(alias, addedByBatch);
        }
        for (const alias of preview.addAliases ?? []) {
          addedByBatch.push({ id: "", alias, payeeName: preview.name });
        }
        okPreviews.push(preview);
        okRows.push(PayeeToolPrepService.updateToBatchRow(preview));
        okIndex.push(i);
        previewRows.push(payeePreviewRow(preview));
      } catch (err) {
        const reason = bulkSkipReason(err);
        skipped.push({ index: i, reason });
        previewRows.push({
          status: "error",
          name: row.name ?? null,
          error: reason,
        });
      }
    }

    return { okPreviews, okRows, previewRows, okIndex, skipped };
  }

  async prepareDeletePayees(
    userId: string,
    rows: ManageDeletePayeeRow[],
  ): Promise<PrepareDeletePayeesResult> {
    const okPreviews: DeletePayeePreview[] = [];
    const okRows: BatchDeletePayeeRow[] = [];
    const previewRows: AiActionPreviewRow[] = [];
    const okIndex: number[] = [];
    const skipped: BulkCreateSkip[] = [];

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      try {
        const preview = await this.prepareDeletePayeeSingle(userId, row);
        okPreviews.push(preview);
        okRows.push({ payeeId: preview.payeeId });
        okIndex.push(i);
        previewRows.push({ status: "ok", name: preview.name });
      } catch (err) {
        const reason = bulkSkipReason(err);
        skipped.push({ index: i, reason });
        previewRows.push({
          status: "error",
          name: row.name ?? null,
          error: reason,
        });
      }
    }

    return { okPreviews, okRows, previewRows, okIndex, skipped };
  }
}
