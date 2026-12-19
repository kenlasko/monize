'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { Button, buttonClassName } from '@/components/ui/Button';
import { cn } from '@/lib/utils';
import { buildTransactionsHref } from '@/lib/transactions-href';
import type { DocumentLibraryItem, DocumentParent } from '@/types/document-library';

/** The page that shows a non-transaction parent, or null when its id could not be read. */
export function parentHref(parent: DocumentParent): string | null {
  switch (parent.kind) {
    case 'transaction':
      // 'all' so a transaction in a closed account is not hidden by the Active filter.
      return buildTransactionsHref({ targetTransactionId: parent.id, accountStatus: 'all' });
    case 'warranty':
      return `/warranties/${parent.id}`;
    case 'account':
      return `/accounts/${parent.id}`;
    case 'account-statement':
      return parent.accountId ? `/accounts/${parent.accountId}` : null;
    case 'shared-group':
      return `/shared-expenses/${parent.id}`;
    case 'shared-entry':
      return parent.groupId ? `/shared-expenses/${parent.groupId}` : null;
  }
}

interface DocumentRowActionsProps {
  item: DocumentLibraryItem;
  isLoadingTransaction: boolean;
  /** The row is the previous answer while the next one loads: nothing on it may act. */
  disabled?: boolean;
  onPreview: (item: DocumentLibraryItem) => void;
  onEditTransaction: (parent: Extract<DocumentParent, { kind: 'transaction' }>) => void;
  onDelete: (item: DocumentLibraryItem) => void;
}

const OPEN_LABEL_KEY = {
  warranty: 'openWarranty',
  account: 'openAccount',
  'account-statement': 'openAccount',
  'shared-group': 'openSharedGroup',
  'shared-entry': 'openSharedGroup',
} as const;

/** Preview, the per-kind way to the source, and delete. */
export function DocumentRowActions({
  item,
  isLoadingTransaction,
  disabled = false,
  onPreview,
  onEditTransaction,
  onDelete,
}: DocumentRowActionsProps) {
  const t = useTranslations('settings.documents.actions');
  const { parent } = item;
  const href = parentHref(parent);
  const linkClass = cn(buttonClassName('outline', 'sm'), disabled && 'pointer-events-none opacity-50');
  const linkProps = disabled ? ({ 'aria-disabled': true, tabIndex: -1 } as const) : {};

  return (
    <div className="flex flex-wrap justify-end gap-2">
      <Button
        variant="outline"
        size="sm"
        disabled={disabled}
        onClick={() => onPreview(item)}
        aria-label={t('previewLabel', { name: item.filename })}
      >
        {t('preview')}
      </Button>
      {parent.kind === 'transaction' ? (
        <>
          <Button
            variant="outline"
            size="sm"
            disabled={disabled}
            isLoading={isLoadingTransaction}
            onClick={() => onEditTransaction(parent)}
            aria-label={t('editTransactionLabel', { name: item.filename })}
          >
            {t('editTransaction')}
          </Button>
          {href && (
            <Link
              href={href}
              className={linkClass}
            {...linkProps}
              {...linkProps}
              aria-label={t('viewInTransactionsLabel', { name: item.filename })}
            >
              {t('viewInTransactions')}
            </Link>
          )}
        </>
      ) : (
        href && (
          <Link
            href={href}
            className={linkClass}
            {...linkProps}
            aria-label={t('openLabel', { name: item.filename })}
          >
            {t(OPEN_LABEL_KEY[parent.kind])}
          </Link>
        )
      )}
      <Button
        variant="danger"
        size="sm"
        disabled={disabled}
        onClick={() => onDelete(item)}
        aria-label={t('deleteLabel', { name: item.filename })}
      >
        {t('delete')}
      </Button>
    </div>
  );
}
