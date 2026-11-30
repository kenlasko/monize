import { ConflictException } from "@nestjs/common";
import { createHash } from "node:crypto";
import type { EntityManager } from "typeorm";
import { tr } from "../i18n/translate";
import type { BulkDeleteDto, BulkUpdateDto } from "./dto/bulk-update.dto";

export interface ReportPosting {
  transactionId: string;
  splitId: string | null;
}

interface PreviewRow {
  id: string;
  account: string;
  date: string;
  payee: string | null;
  amount: string;
  currency: string;
  status: string;
  splitId: string | null;
  splitAmount: string | null;
  memo: string | null;
  label: string | null;
  kind: string | null;
}

export interface PreviewTransaction {
  id: string;
  account: string;
  date: string;
  payee: string | null;
  amount: string;
  currency: string;
  lines: {
    id: string;
    amount: string;
    memo: string | null;
    label: string | null;
    matches: boolean;
  }[];
}

export function reportSelectionChanged(): ConflictException {
  return new ConflictException(
    tr(
      "errors.transactions.bulkUpdateConcurrentChange",
      "These transactions changed while the update was running. Reload and try again.",
    ),
  );
}

export function updatesParent(dto: BulkUpdateDto): boolean {
  return ["payeeId", "payeeName", "description", "status", "tagIds"].some(
    (key) => key in dto,
  );
}

export async function readReportBulkPreview(
  m: EntityManager,
  userId: string,
  postings: ReportPosting[],
  action: "delete" | "update",
  dto: BulkUpdateDto | BulkDeleteDto,
) {
  const ids = [...new Set(postings.map((p) => p.transactionId))].sort();
  const visibleLines = new Set(postings.map((p) => p.splitId));
  // Read every sibling of a matched parent, including lines the register masks.
  // Exact decimal text also distinguishes revisions below display precision.
  const rows: PreviewRow[] = ids.length
    ? await m.query(
        `SELECT t.id, a.name AS account, TO_CHAR(t.transaction_date, 'YYYY-MM-DD') AS date,
            t.payee_name AS payee, t.amount::text AS amount, t.currency_code AS currency,
            t.status, s.id AS "splitId", s.amount::text AS "splitAmount",
            s.memo, COALESCE(dest.name, security.symbol, c.name) AS label, s.kind,
            t.account_id, s.transfer_account_id, s.linked_transaction_id, s.category_id,
            leg.amount::text AS received, leg.currency_code AS "receivedCurrency",
            investment.id AS "investmentId", investment.security_id, investment.quantity::text,
            investment.action, investment.price::text
       FROM transactions t
       JOIN accounts a ON a.id = t.account_id
       LEFT JOIN transaction_splits s ON s.transaction_id = t.id
       LEFT JOIN categories c ON c.id = s.category_id
       LEFT JOIN accounts dest ON dest.id = s.transfer_account_id AND dest.user_id = t.user_id
       LEFT JOIN transactions leg ON leg.id = s.linked_transaction_id AND leg.user_id = t.user_id
       LEFT JOIN investment_transactions investment ON investment.transaction_split_id = s.id
            AND investment.user_id = t.user_id
       LEFT JOIN securities security ON security.id = investment.security_id
      WHERE t.user_id = $1 AND t.id = ANY($2::uuid[])
      ORDER BY t.id, s.id`,
        [userId, ids],
      )
    : [];
  const parents = new Map<string, PreviewTransaction>();
  for (const row of rows) {
    let parent = parents.get(row.id);
    if (!parent) {
      parent = {
        id: row.id,
        account: row.account,
        date: row.date,
        payee: row.payee,
        amount: row.amount,
        currency: row.currency,
        lines: [],
      };
      parents.set(row.id, parent);
    }
    if (row.splitId !== null && row.splitAmount !== null) {
      parent.lines.push({
        id: row.splitId,
        amount: row.splitAmount,
        label: row.label,
        memo: row.memo,
        matches: visibleLines.has(row.splitId),
      });
    }
  }
  if (parents.size !== ids.length) throw reportSelectionChanged();
  const update = dto as BulkUpdateDto;
  const fields =
    action === "delete"
      ? []
      : (
          [
            "status",
            "payeeId",
            "payeeName",
            "description",
            "tagIds",
            "categoryId",
          ] as const
        )
          .filter((key) => update[key] !== undefined)
          .map((key) => [key, update[key]]);
  const partial = [...parents.values()].filter((p) =>
    p.lines.some((line) => !line.matches),
  );
  const digest = createHash("sha256")
    .update(
      JSON.stringify([userId, action, fields, rows, [...visibleLines].sort()]),
    )
    .digest("hex");
  return { count: ids.length, partial, digest };
}
