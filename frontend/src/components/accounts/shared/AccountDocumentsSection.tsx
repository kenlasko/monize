'use client';

import { useTranslations } from 'next-intl';
import { Card } from '@/components/ui/Card';
import { AttachmentsSection } from '@/components/transactions/AttachmentsSection';
import { useAuthStore } from '@/store/authStore';
import type { Account } from '@/types/account';

interface AccountDocumentsSectionProps {
  account: Account;
}

/**
 * The Documents section of an account's detail page: files that belong to
 * the account as a whole (terms of service, a credit-limit letter). It is
 * `AttachmentsSection` with an account parent, never a second uploader, so
 * the limits, scanning and the preview are the transaction's own.
 *
 * Owner-only (docs/future-plans/account-documents.md D7): a joint account's
 * grantee and an acting delegate see nothing, since the server answers 404.
 */
export function AccountDocumentsSection({ account }: AccountDocumentsSectionProps) {
  const t = useTranslations('attachments');
  const isDelegateView = useAuthStore((s) => !!s.actingAsUserId);
  if (isDelegateView || account.isJoint) return null;
  return (
    <Card as="section" padding="md" aria-label={t('account.title')}>
      <AttachmentsSection accountId={account.id} />
    </Card>
  );
}
