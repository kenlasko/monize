'use client';

import { AttachmentsSection } from '@/components/transactions/AttachmentsSection';
import { useAuthStore } from '@/store/authStore';
import type { Account } from '@/types/account';
import type { StagedAttachment } from '@/types/attachment';

interface AccountFormDocumentsProps {
  /** The account being edited; absent on a create. */
  account?: Account;
  /** A new account's files, uploaded by `AccountFormModal` once it exists. */
  stagedFiles?: StagedAttachment[];
  onStagedFilesChange?: (files: StagedAttachment[]) => void;
}

/**
 * The account form's Documents area. An edit manages the saved account's
 * documents directly; a create stages files that the modal uploads after
 * `accountsApi.create` resolves, as the transaction form does.
 *
 * Owner-only (docs/future-plans/account-documents.md D7): an acting delegate
 * and a joint account's grantee get no area, since the server answers 404.
 */
export function AccountFormDocuments({
  account,
  stagedFiles,
  onStagedFilesChange,
}: AccountFormDocumentsProps) {
  const isDelegateView = useAuthStore((s) => !!s.actingAsUserId);
  if (isDelegateView) return null;
  if (account) {
    return account.isJoint ? null : <AttachmentsSection accountId={account.id} asField />;
  }
  if (!stagedFiles || !onStagedFilesChange) return null;
  return (
    <AttachmentsSection
      stagedFiles={stagedFiles}
      onStagedFilesChange={onStagedFilesChange}
      stagedFor="account"
    />
  );
}
