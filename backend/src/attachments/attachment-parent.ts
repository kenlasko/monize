import { primaryAttachmentSql } from "./primary-attachment.util";

/**
 * Which row an attachment hangs off.
 *
 * An attachment has exactly one parent (WTY-003): a transaction, whose
 * receipts and invoices the register shows; a warranty, whose receipt, manual
 * and photos prove the purchase; a shared-expense group or entry (SE-011); an
 * account, whose documents (an agreement, a tax slip) belong to no one
 * transaction; or an account statement, whose files are the bank's statement
 * for one reconciliation period. `transaction_attachments` keeps its
 * historical name and carries one column per kind, `transaction_id`,
 * `warranty_id`, `shared_group_id`, `shared_entry_id`, `account_id` and
 * `account_statement_id`, with `chk_attachment_one_parent` requiring exactly
 * one of them; this union is the application-side form of that rule. A caller names
 * the parent as a kind and an id and never passes two ids, and every query
 * that reads under a parent derives its column from the kind here rather
 * than spelling it per site.
 *
 * Ownership is `user_id` on the attachment row itself, whichever parent it
 * has, so the `attachment_blobs` policy, the tombstone trigger, the orphan
 * sweeper and the storage migrator need no knowledge of the parent.
 */
export type AttachmentParent =
  | { readonly kind: "transaction"; readonly id: string }
  | { readonly kind: "warranty"; readonly id: string }
  | { readonly kind: "shared-group"; readonly id: string }
  | { readonly kind: "shared-entry"; readonly id: string }
  | { readonly kind: "account"; readonly id: string }
  | { readonly kind: "account-statement"; readonly id: string };

export type AttachmentParentKind = AttachmentParent["kind"];

/**
 * Every parent kind, for a validator or a query that enumerates them. Built
 * from a record keyed by the kind so a kind added to the union above fails to
 * compile here until it is listed.
 */
const PARENT_KIND_SET: Record<AttachmentParentKind, true> = {
  transaction: true,
  warranty: true,
  account: true,
  "account-statement": true,
  "shared-group": true,
  "shared-entry": true,
};
export const ATTACHMENT_PARENT_KINDS = Object.keys(
  PARENT_KIND_SET,
) as readonly AttachmentParentKind[];

/**
 * What a warranty's document is. A transaction's attachment carries `other`
 * (the design's open question W4 keeps the picker off the register) unless a
 * warranty linked to the transaction lists it and its owner set its kind there
 * (issue 2840).
 */
export const DOCUMENT_KINDS = [
  "receipt",
  "manual",
  "photo",
  "warranty",
  "other",
] as const;
export type DocumentKind = (typeof DOCUMENT_KINDS)[number];
export const DEFAULT_DOCUMENT_KIND: DocumentKind = "other";

/** The SQL column that holds a parent of this kind. */
export function parentColumn(
  parent: AttachmentParent,
):
  | "transaction_id"
  | "warranty_id"
  | "shared_group_id"
  | "shared_entry_id"
  | "account_id"
  | "account_statement_id" {
  switch (parent.kind) {
    case "transaction":
      return "transaction_id";
    case "warranty":
      return "warranty_id";
    case "shared-group":
      return "shared_group_id";
    case "shared-entry":
      return "shared_entry_id";
    case "account":
      return "account_id";
    case "account-statement":
      return "account_statement_id";
    default:
      return unreachableParent(parent);
  }
}

/**
 * The entity `where` fragment that restricts a read to this parent. One key
 * only, never both: TypeORM drops a `null` value from a `where`, so writing
 * the other column as `null` would read as "any parent" rather than "no
 * parent".
 */
export function attachmentParentWhere(
  parent: AttachmentParent,
):
  | { transactionId: string }
  | { warrantyId: string }
  | { sharedGroupId: string }
  | { sharedEntryId: string }
  | { accountId: string }
  | { accountStatementId: string } {
  switch (parent.kind) {
    case "transaction":
      return { transactionId: parent.id };
    case "warranty":
      return { warrantyId: parent.id };
    case "shared-group":
      return { sharedGroupId: parent.id };
    case "shared-entry":
      return { sharedEntryId: parent.id };
    case "account":
      return { accountId: parent.id };
    case "account-statement":
      return { accountStatementId: parent.id };
    default:
      return unreachableParent(parent);
  }
}

/**
 * Every parent column as a row carries them: the named one set, the other
 * five `null`. For an INSERT, where `chk_attachment_one_parent` counts all six
 * and each one is written explicitly rather than left to the column default.
 */
export function attachmentParentColumns(parent: AttachmentParent): {
  transactionId: string | null;
  warrantyId: string | null;
  sharedGroupId: string | null;
  sharedEntryId: string | null;
  accountId: string | null;
  accountStatementId: string | null;
} {
  const none = {
    transactionId: null,
    warrantyId: null,
    sharedGroupId: null,
    sharedEntryId: null,
    accountId: null,
    accountStatementId: null,
  };
  switch (parent.kind) {
    case "transaction":
      return { ...none, transactionId: parent.id };
    case "warranty":
      return { ...none, warrantyId: parent.id };
    case "shared-group":
      return { ...none, sharedGroupId: parent.id };
    case "shared-entry":
      return { ...none, sharedEntryId: parent.id };
    case "account":
      return { ...none, accountId: parent.id };
    case "account-statement":
      return { ...none, accountStatementId: parent.id };
    default:
      return unreachableParent(parent);
  }
}

/**
 * A transaction's attachments are its own rows plus the documents of every
 * warranty linked to it.
 *
 * The maintainer's ruling (2026-10-22, reversing the consumer rule of design
 * decision 7): a receipt uploaded to a warranty is a fact about the purchase,
 * so it shows in the transaction's attachments list and is counted by the
 * register's paperclip, the `has:attachment` search and the rule engine's
 * attachment fact. The row still has exactly one parent (WTY-003), the
 * warranty; the transaction reaches it through `warranties.transaction_id`.
 * Every linked warranty counts, archived or not, because the document proves
 * the purchase whether or not the warranty is put away.
 *
 * The rule is written here, once, in the two dialects the reads use: a
 * predicate for an `EXISTS` about one transaction, and a join plus the
 * "reached from" expression for a grouped read over a page of them.
 * `attachment-parent.guard.spec.ts` fails a `transaction_attachments` read in
 * the transaction-side consumers that answers for a transaction without one
 * of them, so a count of own rows alone, or a reach into a warranty's
 * documents that skips `warranties.transaction_id`, cannot come back.
 */

/**
 * `transaction_attachments` aliased `taAlias` is reached from the transaction
 * `txIdExpr` names: it is the transaction's own row, or a document of a
 * warranty linked to that transaction. Self-contained, for an `EXISTS`.
 */
export function attachmentReachableFromTransactionSql(
  taAlias: string,
  txIdExpr: string,
): string {
  return (
    `(${taAlias}.transaction_id = ${txIdExpr} OR ${taAlias}.warranty_id IN ` +
    `(SELECT reach_w.id FROM warranties reach_w WHERE reach_w.transaction_id = ${txIdExpr}))`
  );
}

/**
 * The `LEFT JOIN warranties <wAlias>` condition a grouped read adds, so each
 * attachment row sits beside the warranty it hangs off (none for a
 * transaction's own row).
 */
export function reachingWarrantyJoinSql(
  taAlias: string,
  wAlias: string,
): string {
  return `${wAlias}.id = ${taAlias}.warranty_id`;
}

/**
 * The transaction an attachment row is reached from, given the join above:
 * its own, or the one its warranty links to. NULL for a document of a
 * warranty with no purchase, which no transaction reaches. A grouped read
 * selects and groups by this and restricts it to the page's ids.
 */
export function reachedTransactionIdSql(
  taAlias: string,
  wAlias: string,
): string {
  return `COALESCE(${taAlias}.transaction_id, ${wAlias}.transaction_id)`;
}

/**
 * A warranty's documents, as its owner reads them: its own rows plus the own
 * attachments of the purchase it links to (issue 2818, the mirror of the
 * ruling above). The purchase's receipt is the proof the warranty needs, so
 * the warranty reaches it through `warranties.transaction_id` instead of
 * holding a copy; the row keeps its one parent, the transaction, and deleting
 * it, unlinking the purchase or deleting the purchase takes it out of the
 * warranty's list with nothing left behind.
 *
 * Owner only. A delegate's warranty list stays the warranty's own rows: a
 * transaction's attachment keeps its owner-only download rule
 * (`AttachmentsService.getForDownload`), so listing one to a delegate would
 * offer a preview the server then refuses.
 *
 * A purchase attachment whose file the warranty already holds as its own
 * document is not reached a second time: before issue 2818, Add Existing
 * copied the purchase's receipt onto the warranty, and those copies stay. The
 * file is one document, so it is listed and counted once, as the warranty's
 * own row (and the same holds for a copy and an upload of the same file that
 * raced each other on the two parents).
 *
 * Two dialects, as for a transaction: a predicate about one warranty
 * (`warrantyIdExpr` is a bound parameter or a column), and a join condition
 * for a grouped read over a page of warranties aliased `wAlias`.
 */
export function attachmentReachableFromWarrantySql(
  taAlias: string,
  warrantyIdExpr: string,
): string {
  return (
    `(${taAlias}.warranty_id = ${warrantyIdExpr} OR (${taAlias}.transaction_id = ` +
    `(SELECT reach_p.transaction_id FROM warranties reach_p WHERE reach_p.id = ${warrantyIdExpr})` +
    ` AND ${notHeldByWarrantySql(taAlias, warrantyIdExpr)}))`
  );
}

/** The join form of `attachmentReachableFromWarrantySql`, per warranty row. */
export function warrantyReachesAttachmentJoinSql(
  taAlias: string,
  wAlias: string,
): string {
  return (
    `(${taAlias}.warranty_id = ${wAlias}.id OR (${taAlias}.transaction_id = ${wAlias}.transaction_id` +
    ` AND ${notHeldByWarrantySql(taAlias, `${wAlias}.id`)}))`
  );
}

/** No document of the warranty is the same file as this purchase attachment. */
function notHeldByWarrantySql(taAlias: string, warrantyIdExpr: string): string {
  return (
    `NOT EXISTS (SELECT 1 FROM transaction_attachments reach_own ` +
    `WHERE reach_own.warranty_id = ${warrantyIdExpr} ` +
    `AND reach_own.sha256 = ${taAlias}.sha256 ` +
    `AND ${primaryAttachmentSql("reach_own")})`
  );
}

function unreachableParent(parent: never): never {
  throw new Error(`Unknown attachment parent kind: ${JSON.stringify(parent)}`);
}
