import { Injectable } from "@nestjs/common";
import { InjectDataSource } from "@nestjs/typeorm";
import { DataSource } from "typeorm";
import {
  buildPaginationMeta,
  clampPagination,
  PaginatedResult,
} from "../common/dto/pagination-query.dto";
import { withScopedDb } from "../common/db/scoped-db";
import { getRequestTimezone } from "../common/request-context";
import { isValidIanaTimezone } from "../common/date-utils";
import { DeletedTransactionsQueryDto } from "./dto/deleted-transactions-query.dto";

/** One row of the deleted-transactions list. `snapshot` is never returned. */
export interface DeletedTransactionRow {
  id: string;
  transactionId: string;
  accountId: string | null;
  accountName: string | null;
  /** YYYY-MM-DD */
  transactionDate: string;
  /** The row's own amount, in `currencyCode`. */
  amount: number;
  currencyCode: string;
  payeeName: string | null;
  categoryName: string | null;
  description: string | null;
  isTransfer: boolean;
  /** A split parent (its category is null); false when the snapshot does not say. */
  isSplit: boolean;
  /**
   * Who deleted it, as decided when it was deleted: the owner, one of the owner's delegates,
   * somebody else (a cross-owner transfer partner), or null when unknown. Never
   * another user's id.
   */
  deletedBy: "self" | "delegate" | "other" | null;
  /** app | api | mcp | assistant | import | bank_sync | system; null when unknown. */
  deletedVia: string | null;
  deletedAt: string;
  restoredAt: string | null;
  /** True when a later row replaced it in the same operation (a split edit). */
  superseded: boolean;
}

interface RawDeletedRow {
  id: string;
  transaction_id: string;
  account_id: string | null;
  account_name: string | null;
  transaction_date: string;
  amount: string;
  currency_code: string;
  payee_name: string | null;
  category_name: string | null;
  description: string | null;
  is_transfer: boolean;
  is_split: boolean;
  deleted_by: "self" | "delegate" | "other" | null;
  deleted_via: string | null;
  deleted_at: Date;
  restored_at: Date | null;
  superseded: boolean;
  total: string;
}

/**
 * Read side of the deleted-transactions audit (issue #777). The rows are written
 * by the capture trigger on `transactions`, never here: this service only
 * lists the owner's own records, newest first.
 */
@Injectable()
export class DeletedTransactionsService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  async list(
    userId: string,
    query: DeletedTransactionsQueryDto,
  ): Promise<PaginatedResult<DeletedTransactionRow>> {
    const { page, limit, skip } = clampPagination(query.page, query.limit);
    const zone = getRequestTimezone();
    const timezone = isValidIanaTimezone(zone) ? zone : "UTC";

    const params: unknown[] = [userId];
    const where = ["user_id = $1"];
    // A replace is not a deletion: its old rows are marked and hidden by default.
    if (!query.includeSuperseded) where.push("superseded_by IS NULL");
    const bind = (value: unknown): string => {
      params.push(value);
      return `$${params.length}`;
    };
    if (query.accountId) where.push(`account_id = ${bind(query.accountId)}`);
    if (query.from) {
      where.push(
        `deleted_at >= (${bind(query.from)}::date)::timestamp AT TIME ZONE ${bind(timezone)}`,
      );
    }
    if (query.to) {
      where.push(
        `deleted_at < ((${bind(query.to)}::date + 1)::timestamp AT TIME ZONE ${bind(timezone)})`,
      );
    }
    const search = query.search?.trim();
    if (search) {
      // A case-insensitive substring test, not a LIKE pattern: the text is data,
      // so `%` and `_` in it need no escaping. A NULL column never matches.
      const term = bind(search);
      where.push(
        `(strpos(lower(payee_name), lower(${term})) > 0 OR strpos(lower(category_name), lower(${term})) > 0 OR strpos(lower(description), lower(${term})) > 0)`,
      );
    }
    const limitParam = bind(limit);
    const offsetParam = bind(skip);

    const rows: RawDeletedRow[] = await withScopedDb(
      this.dataSource,
      (manager) =>
        manager.query(
          `SELECT id, transaction_id, account_id, account_name,
                  TO_CHAR(transaction_date, 'YYYY-MM-DD') AS transaction_date,
                  amount, currency_code, payee_name, category_name, description,
                  is_transfer,
                  COALESCE((snapshot->>'is_split')::boolean, false) AS is_split,
                  deleted_by_kind AS deleted_by,
                  deleted_via, deleted_at, restored_at,
                  (superseded_by IS NOT NULL) AS superseded,
                  COUNT(*) OVER () AS total
             FROM deleted_transactions
            WHERE ${where.join(" AND ")}
            ORDER BY deleted_at DESC, id DESC
            LIMIT ${limitParam} OFFSET ${offsetParam}`,
          params,
        ),
    );

    // A page past the end has no row to carry the window count; the list is
    // empty there and `total` 0 would be a lie about the filter, so count it.
    let total = rows.length > 0 ? Number(rows[0].total) : 0;
    if (rows.length === 0 && skip > 0) {
      const counted: { total: string }[] = await withScopedDb(
        this.dataSource,
        (manager) =>
          manager.query(
            `SELECT COUNT(*) AS total FROM deleted_transactions WHERE ${where.join(" AND ")}`,
            params.slice(0, params.length - 2),
          ),
      );
      total = Number(counted[0]?.total ?? 0);
    }

    return {
      data: rows.map((r) => ({
        id: r.id,
        transactionId: r.transaction_id,
        accountId: r.account_id,
        accountName: r.account_name,
        transactionDate: r.transaction_date,
        amount: Number(r.amount),
        currencyCode: r.currency_code,
        payeeName: r.payee_name,
        categoryName: r.category_name,
        description: r.description,
        isTransfer: r.is_transfer,
        isSplit: r.is_split,
        deletedBy: r.deleted_by,
        deletedVia: r.deleted_via,
        deletedAt: new Date(r.deleted_at).toISOString(),
        restoredAt: r.restored_at
          ? new Date(r.restored_at).toISOString()
          : null,
        superseded: r.superseded,
      })),
      pagination: buildPaginationMeta(page, limit, total),
    };
  }
}
