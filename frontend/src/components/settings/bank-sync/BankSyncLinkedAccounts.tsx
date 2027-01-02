'use client';

import { useId, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { bankAccountName, connectionDisplayStatus, rowsAwaitingReview } from '@/lib/bank-sync-account-state';
import { listedBankAccounts, type BankSyncLinkListKind } from '@/lib/bank-sync-link';
import type { BankSyncConnection } from '@/types/bank-sync';
import { useBankAccountTypeLabel } from './useBankAccountTypeLabel';

interface BankSyncLinkedAccountsProps {
  connection: BankSyncConnection;
  kind: BankSyncLinkListKind;
  disabled?: boolean;
  /** Bring one account into view, opening its review when asked. */
  onShow: (bankAccountId: string, review: boolean) => void;
}

/**
 * The accounts a notification about several of one bank is about, to work
 * through. Read from the connection as it stands, so a reviewed account leaves
 * the list and an empty list is not drawn. A failed sync only brings its account
 * into view: nothing is reviewed or synced from here.
 */
export function BankSyncLinkedAccounts({
  connection,
  kind,
  disabled = false,
  onShow,
}: BankSyncLinkedAccountsProps) {
  const t = useTranslations('settings.bankSync.notificationLink');
  const tAccount = useTranslations('settings.bankSync.account');
  const typeLabel = useBankAccountTypeLabel();
  const titleId = useId();
  const [now] = useState(() => Date.now());
  const listed = listedBankAccounts(connection, kind);
  if (listed.length === 0) return null;
  const review = kind === 'review' && !disabled && connectionDisplayStatus(connection, now) === 'active';

  return (
    <Card padding="md" className="mb-6">
      <h2 id={titleId} className="text-lg font-semibold text-gray-900 dark:text-gray-100">
        {t(kind === 'review' ? 'reviewTitle' : 'failedTitle', { bank: connection.institutionName })}
      </h2>
      <ul aria-labelledby={titleId} className="mt-2">
        {listed.map((bankAccount) => {
          const name = bankAccountName(
            bankAccount,
            typeLabel(bankAccount.cashAccountType),
            tAccount('unnamed'),
          );
          const nameId = `${titleId}-${bankAccount.id}`;
          return (
            <li
              key={bankAccount.id}
              className="flex flex-wrap items-center gap-2 border-t border-gray-200 py-2 first:border-t-0 dark:border-gray-700"
            >
              <span id={nameId} className="mr-auto min-w-0 text-sm text-gray-900 dark:text-gray-100">
                {name}
                {bankAccount.identifierMasked && name !== bankAccount.identifierMasked && (
                  <span className="ml-2 font-mono text-xs text-gray-500 dark:text-gray-400">
                    {bankAccount.identifierMasked}
                  </span>
                )}
              </span>
              {kind === 'review' ? (
                <Badge variant="amber">
                  {tAccount('needsReview', { count: rowsAwaitingReview(bankAccount) })}
                </Badge>
              ) : (
                <Badge variant="red">{tAccount('lastSyncFailed')}</Badge>
              )}
              <Button
                type="button"
                variant="outline"
                size="sm"
                aria-describedby={nameId}
                onClick={() => onShow(bankAccount.id, review)}
              >
                {review ? tAccount('review') : t('show')}
              </Button>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
