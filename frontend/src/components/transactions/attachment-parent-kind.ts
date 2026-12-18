import { useTranslations } from 'next-intl';
import {
  MAX_ACCOUNT_ATTACHMENTS,
  MAX_ATTACHMENTS_PER_TRANSACTION,
  MAX_STATEMENT_ATTACHMENTS,
  type AttachmentParent,
} from '@/types/attachment';

/** The saved row `AttachmentsSection` lists the attachments of. */
export type SavedParentKind = 'transaction' | 'warranty' | 'account' | 'accountStatement';

/**
 * The row staged files will be uploaded to once it exists. A statement is
 * never staged: its files are added to a statement row that already exists.
 */
export type StagedParentKind = Exclude<SavedParentKind, 'accountStatement'>;

/** The API parent for a saved kind and its id. */
export function savedAttachmentParent(kind: SavedParentKind, id: string): AttachmentParent {
  switch (kind) {
    case 'transaction':
      return { transactionId: id };
    case 'warranty':
      return { warrantyId: id };
    case 'account':
      return { accountId: id };
    case 'accountStatement':
      return { accountStatementId: id };
    default:
      return unreachableKind(kind);
  }
}

/**
 * How many primary attachments the parent may hold, mirroring the server's
 * per-parent cap (`attachment-parent-lock.ts`); the server stays
 * authoritative.
 */
export function attachmentCapFor(kind: SavedParentKind): number {
  switch (kind) {
    case 'transaction':
    case 'warranty':
      return MAX_ATTACHMENTS_PER_TRANSACTION;
    case 'account':
      return MAX_ACCOUNT_ATTACHMENTS;
    case 'accountStatement':
      return MAX_STATEMENT_ATTACHMENTS;
    default:
      return unreachableKind(kind);
  }
}

/** The words a parent's list is shown with. */
export interface AttachmentParentCopy {
  /** The list's title; `undefined` keeps the "Attachments" field label. */
  title: string | undefined;
  empty: string;
  tooMany: string;
  /** Under staged files, until the parent is saved; `undefined` for a statement. */
  pendingHint: string | undefined;
}

/** The title, empty line, cap message and staged hint for one parent kind. */
export function useAttachmentParentCopy(kind: SavedParentKind): AttachmentParentCopy {
  const t = useTranslations('attachments');
  const tw = useTranslations('warranties');
  const max = attachmentCapFor(kind);
  switch (kind) {
    case 'transaction':
      return {
        title: undefined,
        empty: t('empty'),
        tooMany: t('tooMany', { max }),
        pendingHint: t('pendingHint'),
      };
    case 'warranty':
      return {
        title: tw('documents.title'),
        empty: tw('documents.empty'),
        tooMany: tw('documents.tooMany', { max }),
        pendingHint: tw('documents.pendingHint'),
      };
    case 'account':
      return {
        title: t('account.title'),
        empty: t('account.empty'),
        tooMany: t('account.tooMany', { max }),
        pendingHint: t('account.pendingHint'),
      };
    case 'accountStatement':
      return {
        title: t('statement.title'),
        empty: t('statement.empty'),
        tooMany: t('statement.tooMany', { max }),
        pendingHint: undefined,
      };
    default:
      return unreachableKind(kind);
  }
}

function unreachableKind(kind: never): never {
  throw new Error(`Unknown attachment parent kind: ${String(kind)}`);
}
