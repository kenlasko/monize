import { Injectable } from "@nestjs/common";
import { DataSource } from "typeorm";
import { withScopedDb } from "../common/db/scoped-db";
import {
  buildPaginationMeta,
  clampPagination,
} from "../common/dto/pagination-query.dto";
import { containsLikePattern } from "../transactions/transaction-search.util";
import type { AttachmentParentKind, DocumentKind } from "./attachment-parent";
import {
  DOCUMENT_LIBRARY_DEFAULT_LIMIT,
  DOCUMENT_LIBRARY_MAX_LIMIT,
  type ListDocumentLibraryDto,
} from "./dto/list-document-library.dto";
import type {
  DocumentLibraryItemDto,
  DocumentLibraryPageDto,
  DocumentLibrarySummaryDto,
  DocumentParent,
} from "./dto/document-library.dto";
import {
  DOCUMENT_LIBRARY_SUMMARY_SQL,
  documentLibraryCountSql,
  documentLibraryFilterSql,
  documentLibraryOrderSql,
  documentLibraryPageSql,
} from "./document-library.sql";
import { AttachmentStorageRegistry } from "./storage/attachment-storage.registry";

export type DocumentLibraryItem = DocumentLibraryItemDto;

/** Who is reading, beyond the user id; see `DocumentLibraryService.list`. */
export interface DocumentLibraryListOptions {
  revealPaths: boolean;
}
export type DocumentLibraryPage = DocumentLibraryPageDto;
export type DocumentLibrarySummary = DocumentLibrarySummaryDto;

/** One row of the page query, as the driver returns it. */
export interface DocumentLibraryRow {
  id: string;
  filename: string;
  content_type: string;
  byte_size: string | number;
  document_kind: DocumentKind;
  created_at: string;
  storage_provider: string;
  storage_key: string;
  parent_kind: AttachmentParentKind;
  transaction_id: string | null;
  warranty_id: string | null;
  account_id: string | null;
  account_statement_id: string | null;
  shared_group_id: string | null;
  shared_entry_id: string | null;
  orig_id: string | null;
  orig_byte_size: string | number | null;
  tx_date: string | null;
  tx_payee: string | null;
  tx_amount: string | number | null;
  tx_currency: string | null;
  tx_account_id: string | null;
  tx_account_name: string | null;
  tx_investment_id: string | null;
  w_name: string | null;
  acc_name: string | null;
  st_account_id: string | null;
  st_account_name: string | null;
  st_date: string | null;
  sg_name: string | null;
  se_group_id: string | null;
  se_group_name: string | null;
  se_title: string | null;
  se_date: string | null;
}

type Numeric = string | number;

/** The summary statement's one row, as the driver returns it. */
export interface DocumentLibrarySummaryRow {
  total_items: Numeric;
  total_bytes: Numeric;
  scan_count: Numeric;
  scan_bytes: Numeric;
  by_content_type: Array<{
    content_type: string;
    count: Numeric;
    bytes: Numeric;
  }> | null;
  by_parent_kind: Array<{
    kind: AttachmentParentKind;
    count: Numeric;
    bytes: Numeric;
  }> | null;
  by_storage_provider: Array<{
    provider: string;
    count: Numeric;
    bytes: Numeric;
  }> | null;
  largest: { id: string; filename: string; byteSize: Numeric } | null;
}

/**
 * Settings > Documents: every document the signed-in user has uploaded,
 * whatever it hangs off, and what they occupy.
 *
 * Owner-only by construction: every statement is restricted to
 * `ta.user_id = $1`, the caller's own id, so a shared group's documents
 * another member uploaded are theirs to list, not this reader's. Primaries
 * only in the list (`primaryAttachmentSql`): a scan's hidden original is folded
 * into its visible row as `originalAttachmentId` / `originalByteSize`.
 *
 * A row's `location` is resolved through the row's own `storage_provider`
 * (`AttachmentStorageRegistry.locate`), never the active provider, which says
 * only where the next upload goes.
 */
@Injectable()
export class DocumentLibraryService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly registry: AttachmentStorageRegistry,
  ) {}

  /**
   * One page of the caller's documents. `revealPaths` is the caller's
   * administrator role, decided by the controller from the JWT, never from the
   * request: a storage path describes the server's filesystem or bucket, so
   * only an administrator is shown one. Everyone else gets the provider alone,
   * with `pathWithheld: true`, and `registry.locate` is never asked.
   */
  async list(
    userId: string,
    query: ListDocumentLibraryDto,
    options: DocumentLibraryListOptions,
  ): Promise<DocumentLibraryPage> {
    const { page, limit, skip } = clampPagination(query.page, query.limit, {
      defaultLimit: DOCUMENT_LIBRARY_DEFAULT_LIMIT,
      maxLimit: DOCUMENT_LIBRARY_MAX_LIMIT,
    });
    const search = query.search?.trim() ?? "";
    const filterParams: unknown[] = [userId];
    let patternIndex: number | null = null;
    if (search.length > 0) {
      filterParams.push(containsLikePattern(search));
      patternIndex = filterParams.length;
    }
    const where = documentLibraryFilterSql(query.parentKind, patternIndex);
    const orderBy = documentLibraryOrderSql(
      query.sort ?? "createdAt",
      query.order ?? "desc",
    );

    const { total, rows } = await withScopedDb(this.dataSource, async (m) => {
      const counted: Array<{ total: Numeric }> = await m.query(
        documentLibraryCountSql(where),
        filterParams,
      );
      const pageParams = [...filterParams, limit, skip];
      const pageRows: DocumentLibraryRow[] = await m.query(
        documentLibraryPageSql(
          where,
          orderBy,
          pageParams.length - 1,
          pageParams.length,
        ),
        pageParams,
      );
      return { total: Number(counted[0]?.total ?? 0), rows: pageRows };
    });

    return {
      data: rows.map((row) => this.toItem(row, options.revealPaths === true)),
      pagination: buildPaginationMeta(page, limit, total),
    };
  }

  async summary(userId: string): Promise<DocumentLibrarySummary> {
    const rows: DocumentLibrarySummaryRow[] = await withScopedDb(
      this.dataSource,
      (m) => m.query(DOCUMENT_LIBRARY_SUMMARY_SQL, [userId]),
    );
    return toSummary(rows[0], this.registry.active.name);
  }

  private toItem(
    row: DocumentLibraryRow,
    revealPaths: boolean,
  ): DocumentLibraryItem {
    const located = revealPaths
      ? this.registry.locate(row.storage_provider, row.storage_key)
      : null;
    return {
      id: row.id,
      filename: row.filename,
      contentType: row.content_type,
      byteSize: Number(row.byte_size),
      originalAttachmentId: row.orig_id,
      originalByteSize:
        row.orig_id === null || row.orig_byte_size === null
          ? null
          : Number(row.orig_byte_size),
      documentKind: row.document_kind,
      createdAt: row.created_at,
      location: {
        provider: row.storage_provider,
        path: located?.path ?? null,
        pathKind: located?.pathKind ?? null,
        pathWithheld: !revealPaths,
      },
      parent: toParent(row),
    };
  }
}

/** The parent union for one row, its labels `null` where the join found none. */
export function toParent(row: DocumentLibraryRow): DocumentParent {
  switch (row.parent_kind) {
    case "transaction":
      return {
        kind: "transaction",
        id: row.transaction_id as string,
        date: row.tx_date,
        payeeName: row.tx_payee,
        amount: row.tx_amount === null ? null : Number(row.tx_amount),
        currencyCode: row.tx_currency,
        accountId: row.tx_account_id,
        accountName: row.tx_account_name,
        linkedInvestmentTransactionId: row.tx_investment_id,
      };
    case "warranty":
      return {
        kind: "warranty",
        id: row.warranty_id as string,
        name: row.w_name,
      };
    case "account":
      return {
        kind: "account",
        id: row.account_id as string,
        name: row.acc_name,
      };
    case "account-statement":
      return {
        kind: "account-statement",
        id: row.account_statement_id as string,
        accountId: row.st_account_id,
        accountName: row.st_account_name,
        statementDate: row.st_date,
      };
    case "shared-group":
      return {
        kind: "shared-group",
        id: row.shared_group_id as string,
        name: row.sg_name,
      };
    case "shared-entry":
      return {
        kind: "shared-entry",
        id: row.shared_entry_id as string,
        groupId: row.se_group_id,
        groupName: row.se_group_name,
        title: row.se_title,
        entryDate: row.se_date,
      };
    default:
      throw new Error(
        `Attachment ${row.id} has no parent kind: ${String(row.parent_kind)}`,
      );
  }
}

/**
 * The summary as the client reads it. An empty library is a row of zeros and
 * empty arrays (`COUNT` and `COALESCE(SUM, 0)` over no rows), never missing
 * figures: a user who stores nothing truthfully occupies nothing.
 */
export function toSummary(
  row: DocumentLibrarySummaryRow | undefined,
  activeStorageProvider: string,
): DocumentLibrarySummary {
  return {
    totalItems: Number(row?.total_items ?? 0),
    totalBytes: Number(row?.total_bytes ?? 0),
    scanOriginals: {
      count: Number(row?.scan_count ?? 0),
      bytes: Number(row?.scan_bytes ?? 0),
    },
    byContentType: (row?.by_content_type ?? []).map((entry) => ({
      contentType: entry.content_type,
      count: Number(entry.count),
      bytes: Number(entry.bytes),
    })),
    byParentKind: (row?.by_parent_kind ?? []).map((entry) => ({
      kind: entry.kind,
      count: Number(entry.count),
      bytes: Number(entry.bytes),
    })),
    byStorageProvider: (row?.by_storage_provider ?? []).map((entry) => ({
      provider: entry.provider,
      count: Number(entry.count),
      bytes: Number(entry.bytes),
    })),
    activeStorageProvider,
    largest: row?.largest
      ? {
          id: row.largest.id,
          filename: row.largest.filename,
          byteSize: Number(row.largest.byteSize),
        }
      : null,
  };
}
