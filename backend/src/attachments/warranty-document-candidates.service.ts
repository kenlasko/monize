import { Injectable, NotFoundException } from "@nestjs/common";
import { DataSource } from "typeorm";
import { withScopedDb } from "../common/db/scoped-db";
import { tr } from "../i18n/translate";
import { escapeLikePattern } from "../transactions/transaction-search.util";
import { attachmentReachableFromWarrantySql } from "./attachment-parent";
import type { DocumentKind } from "./attachment-parent";
import {
  attachmentOriginalSql,
  primaryAttachmentSql,
} from "./primary-attachment.util";
import {
  DOCUMENT_CANDIDATES_DEFAULT_LIMIT,
  type ListWarrantyDocumentCandidatesDto,
} from "./dto/list-warranty-document-candidates.dto";

/** Where a candidate document is now, as the picker labels it. */
export type DocumentCandidateSource =
  | {
      kind: "transaction";
      transactionId: string;
      /** `null` when the reader cannot see the row (a joint account's). */
      date: string | null;
      payeeName: string | null;
      description: string | null;
      amount: number | null;
      currencyCode: string | null;
    }
  | {
      kind: "warranty";
      warrantyId: string;
      name: string | null;
      purchaseDate: string | null;
    };

/** One document "Add Existing" can put on a warranty. */
export interface WarrantyDocumentCandidate {
  id: string;
  transactionId: string | null;
  warrantyId: string | null;
  documentKind: DocumentKind;
  filename: string;
  contentType: string;
  byteSize: number;
  createdAt: string;
  originalAttachmentId: string | null;
  source: DocumentCandidateSource;
}

export interface WarrantyDocumentCandidatePage {
  data: WarrantyDocumentCandidate[];
  hasMore: boolean;
}

interface CandidateRow {
  id: string;
  transaction_id: string | null;
  warranty_id: string | null;
  document_kind: DocumentKind;
  filename: string;
  content_type: string;
  byte_size: string | number;
  created_at: Date | string;
  orig_id: string | null;
  tx_date: string | null;
  tx_payee: string | null;
  tx_description: string | null;
  tx_amount: string | null;
  tx_currency: string | null;
  w_name: string | null;
  w_purchase_date: string | null;
}

/**
 * The documents "Add Existing" offers a warranty (issue 2818).
 *
 * The picker used to walk the transaction register with its
 * `hasAttachments` filter: the register's full listing (joins, a count, a
 * running balance) evaluated per row until a page of rows with a file was
 * found, which on a long ledger with few attachments read most of it before
 * anything appeared, and then made the reader open each row to find its
 * files. This reads the other way round: the reader's own attachment rows
 * (`idx_transaction_attachments_user`), each beside the transaction or
 * warranty it hangs off, a page at a time with one extra row for `hasMore`
 * instead of a count.
 *
 * Offered: the reader's own primary documents on a transaction or another
 * warranty (never a shared group's, which the copy refuses). Left out:
 * anything this warranty already lists, by row or by content -- its own
 * documents and its linked purchase's attachments, which it reaches without
 * a copy (`attachmentReachableFromWarrantySql`).
 */
@Injectable()
export class WarrantyDocumentCandidatesService {
  constructor(private readonly dataSource: DataSource) {}

  async list(
    userId: string,
    warrantyId: string,
    query: ListWarrantyDocumentCandidatesDto,
  ): Promise<WarrantyDocumentCandidatePage> {
    const limit = query.limit ?? DOCUMENT_CANDIDATES_DEFAULT_LIMIT;
    const offset = query.offset ?? 0;
    const search = query.q?.trim() ?? "";

    return withScopedDb(this.dataSource, async (m) => {
      const owned: { id: string }[] = await m.query(
        `SELECT id FROM warranties WHERE id = $1 AND user_id = $2`,
        [warrantyId, userId],
      );
      if (owned.length === 0) {
        throw new NotFoundException(
          tr("errors.attachments.warrantyNotFound", "Warranty not found"),
        );
      }

      const params: unknown[] = [userId, warrantyId, limit + 1, offset];
      // A document search, not a transaction search: one plain substring over
      // the file name and the labels the picker shows (payee, description,
      // warranty name), on attachment rows. `applyTransactionSearch` is the
      // register's query language over transaction rows and their splits,
      // and filters transactions, not documents on warranties.
      let searchSql = "";
      if (search.length > 0) {
        params.push(`%${escapeLikePattern(search)}%`);
        searchSql = `AND (ta.filename ILIKE $5 OR t.payee_name ILIKE $5
               OR p.name ILIKE $5 OR t.description ILIKE $5 OR sw.name ILIKE $5)`;
      }

      const rows: CandidateRow[] = await m.query(
        `SELECT ta.id, ta.transaction_id, ta.warranty_id, ta.document_kind,
                ta.filename, ta.content_type, ta.byte_size, ta.created_at,
                orig.id AS orig_id,
                TO_CHAR(t.transaction_date, 'YYYY-MM-DD') AS tx_date,
                COALESCE(p.name, t.payee_name) AS tx_payee,
                t.description AS tx_description,
                t.amount AS tx_amount,
                t.currency_code AS tx_currency,
                sw.name AS w_name,
                TO_CHAR(sw.purchase_date, 'YYYY-MM-DD') AS w_purchase_date
           FROM transaction_attachments ta
           LEFT JOIN transaction_attachments orig
             ON ${attachmentOriginalSql("ta.id", "orig")}
           LEFT JOIN transactions t ON t.id = ta.transaction_id
           LEFT JOIN payees p ON p.id = t.payee_id
           LEFT JOIN warranties sw ON sw.id = ta.warranty_id
          WHERE ta.user_id = $1
            AND ${primaryAttachmentSql("ta")}
            AND (ta.transaction_id IS NOT NULL OR ta.warranty_id IS NOT NULL)
            AND NOT EXISTS (
              SELECT 1 FROM transaction_attachments held
               WHERE ${attachmentReachableFromWarrantySql("held", "$2")}
                 AND held.user_id = $1
                 AND held.sha256 = ta.sha256
                 AND ${primaryAttachmentSql("held")}
            )
            ${searchSql}
          ORDER BY COALESCE(t.transaction_date, sw.purchase_date) DESC NULLS LAST,
                   ta.created_at DESC, ta.id
          LIMIT $3 OFFSET $4`,
        params,
      );

      return {
        data: rows.slice(0, limit).map(toCandidate),
        hasMore: rows.length > limit,
      };
    });
  }
}

function toCandidate(row: CandidateRow): WarrantyDocumentCandidate {
  const source: DocumentCandidateSource =
    row.warranty_id !== null
      ? {
          kind: "warranty",
          warrantyId: row.warranty_id,
          name: row.w_name,
          purchaseDate: row.w_purchase_date,
        }
      : {
          kind: "transaction",
          transactionId: row.transaction_id as string,
          date: row.tx_date,
          payeeName: row.tx_payee,
          description: row.tx_description,
          amount: row.tx_amount === null ? null : Number(row.tx_amount),
          currencyCode: row.tx_currency,
        };
  return {
    id: row.id,
    transactionId: row.transaction_id,
    warrantyId: row.warranty_id,
    documentKind: row.document_kind,
    filename: row.filename,
    contentType: row.content_type,
    byteSize: Number(row.byte_size),
    createdAt:
      row.created_at instanceof Date
        ? row.created_at.toISOString()
        : row.created_at,
    originalAttachmentId: row.orig_id,
    source,
  };
}
