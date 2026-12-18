import { BadRequestException, NotFoundException } from "@nestjs/common";
import { EntityManager } from "typeorm";
import {
  lockAccountRow,
  lockAccountStatementRow,
  lockTransactionRow,
  lockWarrantyRow,
} from "../common/db/locks";
import { tr } from "../i18n/translate";
import {
  AttachmentParent,
  DEFAULT_DOCUMENT_KIND,
  DocumentKind,
} from "./attachment-parent";
import {
  authorizeSharedAttachmentParent,
  isSharedAttachmentParent,
} from "./shared-attachment-access";

/**
 * Maximum visible attachments per parent. Named for the transaction it was
 * written for; a warranty and a shared entry take the same cap under the same
 * lock doctrine.
 */
export const MAX_ATTACHMENTS_PER_TRANSACTION = 10;
export const MAX_SHARED_GROUP_ATTACHMENTS = 50;
/** An account's own documents: agreements, tax slips, anything not a statement. */
export const MAX_ACCOUNT_ATTACHMENTS = 50;
/** One statement's files: the statement itself and the odd supporting page. */
export const MAX_STATEMENT_ATTACHMENTS = 10;

/** How many primaries (a scan pair counts once) the parent may hold. */
export function attachmentCapFor(parent: AttachmentParent): number {
  switch (parent.kind) {
    case "shared-group":
      return MAX_SHARED_GROUP_ATTACHMENTS;
    case "account":
      return MAX_ACCOUNT_ATTACHMENTS;
    case "account-statement":
      return MAX_STATEMENT_ATTACHMENTS;
    default:
      return MAX_ATTACHMENTS_PER_TRANSACTION;
  }
}

/**
 * Refuse a document kind on a parent that has none to name. A kind is what a
 * warranty's document is (and, through the warranty, a linked purchase's);
 * a transaction, an account and a statement show no picker (W4, account
 * documents D8), so anything but the default is a malformed request.
 */
export function assertDocumentKindAllowed(
  parent: AttachmentParent,
  documentKind: DocumentKind,
): void {
  const kindless =
    parent.kind === "transaction" ||
    parent.kind === "account" ||
    parent.kind === "account-statement";
  if (kindless && documentKind !== DEFAULT_DOCUMENT_KIND) {
    throw new BadRequestException(
      tr(
        "errors.attachments.documentKindNotForTransaction",
        "A document kind applies only to a warranty's documents",
      ),
    );
  }
}

/**
 * Row-lock the parent, or refuse with a not-found that names its kind.
 *
 * Every owned kind shares one doctrine (`common/db/locks.ts`): an
 * owner-scoped `FOR UPDATE` that returns null for a row that is gone or
 * somebody else's, so a joint-account grantee or a delegate reads an account
 * or a statement as absent (account documents D7). Choosing between them is
 * the only place the parent's kind is branched on for the write; every other
 * site derives its column from the kind.
 */
export async function lockAttachmentParent(
  m: EntityManager,
  parent: AttachmentParent,
  userId: string,
): Promise<void> {
  if (isSharedAttachmentParent(parent)) {
    await authorizeSharedAttachmentParent(m, userId, parent, true);
    return;
  }
  switch (parent.kind) {
    case "transaction":
      if (await lockTransactionRow(m, parent.id, userId)) return;
      throw new NotFoundException(
        tr("errors.attachments.transactionNotFound", "Transaction not found"),
      );
    case "account":
      if (await lockAccountRow(m, parent.id, userId)) return;
      throw new NotFoundException(
        tr("errors.attachments.accountNotFound", "Account not found"),
      );
    case "account-statement":
      if (await lockAccountStatementRow(m, parent.id, userId)) return;
      throw new NotFoundException(
        tr("errors.attachments.statementNotFound", "Statement not found"),
      );
    default:
      if (await lockWarrantyRow(m, parent.id, userId)) return;
      throw new NotFoundException(
        tr("errors.attachments.warrantyNotFound", "Warranty not found"),
      );
  }
}

/** The cap refusal, worded for the parent it is about. */
export function tooManyAttachmentsMessage(parent: AttachmentParent): string {
  const max = attachmentCapFor(parent);
  switch (parent.kind) {
    case "shared-group":
    case "shared-entry":
      return tr(
        "errors.attachments.tooManyShared",
        "This shared item already has the maximum of {max} documents",
        { max },
      );
    case "transaction":
      return tr(
        "errors.attachments.tooMany",
        `This transaction already has the maximum of ${max} attachments`,
        { max },
      );
    case "account":
      return tr(
        "errors.attachments.tooManyForAccount",
        `This account already has the maximum of ${max} documents`,
        { max },
      );
    case "account-statement":
      return tr(
        "errors.attachments.tooManyForStatement",
        `This statement already has the maximum of ${max} files`,
        { max },
      );
    default:
      return tr(
        "errors.attachments.tooManyForWarranty",
        `This warranty already has the maximum of ${max} attachments`,
        { max },
      );
  }
}
