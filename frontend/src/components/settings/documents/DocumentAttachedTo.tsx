'use client';

import { useTranslations } from 'next-intl';
import { useDateFormat } from '@/hooks/useDateFormat';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import type { DocumentParent } from '@/types/document-library';

/** The translated lines a parent shows: a title and an optional detail. */
export function useParentLabel() {
  const t = useTranslations('settings.documents');
  const { formatDate } = useDateFormat();
  const { formatCurrency } = useNumberFormat();

  // A label the server could not read is unknown, never a blank.
  const orUnknown = (value: string | null) => value ?? t('attached.unknown');

  return (parent: DocumentParent): { title: string; detail: string | null } => {
    switch (parent.kind) {
      case 'transaction':
        return {
          title: t('attached.transaction', { payee: orUnknown(parent.payeeName) }),
          detail: t('attached.transactionDetail', {
            date: orUnknown(parent.date ? formatDate(parent.date) : null),
            amount: orUnknown(
              parent.amount === null
                ? null
                : formatCurrency(parent.amount, parent.currencyCode ?? undefined),
            ),
            account: orUnknown(parent.accountName),
          }),
        };
      case 'warranty':
      case 'account':
      case 'shared-group':
        return { title: orUnknown(parent.name), detail: null };
      case 'account-statement':
        return {
          title: t('attached.statement', { account: orUnknown(parent.accountName) }),
          detail: t('attached.statementDetail', {
            date: orUnknown(parent.statementDate ? formatDate(parent.statementDate) : null),
          }),
        };
      case 'shared-entry':
        return {
          title: t('attached.sharedEntry', { title: orUnknown(parent.title) }),
          detail: t('attached.sharedEntryDetail', { group: orUnknown(parent.groupName) }),
        };
    }
  };
}

/** True when the server could read none of the parent's labels. */
function isUnreadable(parent: DocumentParent): boolean {
  switch (parent.kind) {
    case 'transaction':
      return (
        parent.date === null &&
        parent.payeeName === null &&
        parent.amount === null &&
        parent.accountName === null
      );
    case 'warranty':
    case 'account':
    case 'shared-group':
      return parent.name === null;
    case 'account-statement':
      return parent.accountName === null && parent.statementDate === null;
    case 'shared-entry':
      return parent.title === null && parent.groupName === null;
  }
}

/** What a document is attached to: the kind, then the parent's own labels. */
export function DocumentAttachedTo({ parent }: { parent: DocumentParent }) {
  const t = useTranslations('settings.documents');
  const parentLabel = useParentLabel();
  const { title, detail } = parentLabel(parent);

  return (
    <div className="min-w-0">
      <div className="text-xs font-medium uppercase tracking-wide text-gray-500 dark:text-gray-400">
        {t(`kinds.${parent.kind}`)}
      </div>
      {isUnreadable(parent) ? (
        <div className="text-gray-500 dark:text-gray-400">{t('attached.unavailable')}</div>
      ) : (
        <>
          <div className="break-words">{title}</div>
          {detail && (
            <div className="break-words text-xs text-gray-500 dark:text-gray-400">{detail}</div>
          )}
        </>
      )}
    </div>
  );
}
