/**
 * What a document is. A warranty's new document is stored as `other` and the
 * reader sets its kind on its row (`warranty` is the warranty certificate
 * itself); a transaction's attachments are `other` unless a warranty linked to
 * the transaction lists them and its owner set their kind there
 * (docs/specs/warranty-tracker.md decision 7, issue 2840).
 */
export type DocumentKind = 'receipt' | 'manual' | 'photo' | 'warranty' | 'other';

export const DOCUMENT_KINDS: readonly DocumentKind[] = [
  'receipt',
  'manual',
  'photo',
  'warranty',
  'other',
];

/**
 * The row an attachment hangs off: a transaction, a warranty, an account (its
 * documents) or an account statement (its files), never two (WTY-003). A
 * caller names one; the API module builds the route from it.
 */
export type AttachmentParent =
  | { transactionId: string }
  | { warrantyId: string }
  | { accountId: string }
  | { accountStatementId: string };

/**
 * Metadata for a file attached to a transaction or a warranty. The bytes
 * themselves are never part of this payload -- they are fetched from the
 * download endpoint. Exactly one of `transactionId` and `warrantyId` is set,
 * so a row with `warrantyId` in a transaction's list is a linked warranty's
 * document, not the transaction's own.
 */
export interface Attachment {
  id: string;
  transactionId: string | null;
  warrantyId: string | null;
  documentKind: DocumentKind;
  filename: string;
  contentType: string;
  byteSize: number;
  sha256: string;
  createdAt: string;
  /**
   * The unprocessed photo a scanned document came from, when one was kept.
   *
   * A scan pair is ONE attachment: this row is what the user sees, and the
   * original is reached through this id rather than listed beside it. `null`
   * for an ordinary upload; absent from an older backend, which reads the same
   * way.
   */
  originalAttachmentId?: string | null;
  /**
   * The warranty's name on a row that is one of its documents. A
   * transaction's list carries the documents of every warranty linked to it
   * after its own rows, and this is what labels them; `null` on a
   * transaction's own row.
   */
  warrantyName?: string | null;
  /**
   * The approved email receipt this PDF was attached from (its bytes match a
   * PDF that email's manifest records), for the "From email" link; `null` for
   * an upload, absent from an older backend, which reads the same way.
   */
  sourceEmail?: AttachmentSourceEmail | null;
}

/** The email a PDF came from: the receipt to open and its subject to name it. */
export interface AttachmentSourceEmail {
  receiptId: string;
  subject: string;
}

/**
 * Where a document "Add Existing" offers is now: a transaction (labelled by
 * its purchase) or another warranty. A transaction's fields are `null` when
 * the reader cannot see the row; an unknown amount is unknown, never zero.
 */
export type DocumentCandidateSource =
  | {
      kind: 'transaction';
      transactionId: string;
      date: string | null;
      payeeName: string | null;
      description: string | null;
      amount: number | null;
      currencyCode: string | null;
    }
  | {
      kind: 'warranty';
      warrantyId: string;
      name: string | null;
      purchaseDate: string | null;
    };

/**
 * One of the reader's own documents that can be added to a warranty
 * (`GET /warranties/:id/attachments/candidates`). Never one the warranty
 * already lists, its linked purchase's attachments included.
 */
export interface WarrantyDocumentCandidate
  extends Omit<Attachment, 'sha256' | 'warrantyName' | 'originalAttachmentId'> {
  originalAttachmentId: string | null;
  source: DocumentCandidateSource;
}

export interface WarrantyDocumentCandidatePage {
  data: WarrantyDocumentCandidate[];
  hasMore: boolean;
}

/** Client-side limits mirroring the server (server remains authoritative). */
export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024; // 10 MB
export const MAX_ATTACHMENTS_PER_TRANSACTION = 10;
/** An account's documents (`MAX_ACCOUNT_ATTACHMENTS` on the server). */
export const MAX_ACCOUNT_ATTACHMENTS = 50;
/** One statement's files (`MAX_STATEMENT_ATTACHMENTS` on the server). */
export const MAX_STATEMENT_ATTACHMENTS = 10;
/**
 * A file staged against a transaction that does not exist yet.
 *
 * Two files rather than one, because a scan is a pair: the enhanced image the
 * user will see, and the photo it came from. Both are uploaded together once
 * the transaction has been created, in the request that makes them a pair.
 */
export interface StagedAttachment {
  file: File;
  original?: File;
}

export const ACCEPTED_ATTACHMENT_TYPES = [
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp',
  'application/pdf',
];
