'use client';

import { useMemo } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useAccountOptionLabel } from '@/hooks/useMainAccountName';
import { resolveAccountDetailView } from '@/lib/account-detail-views';
import { isDebtSettled } from '@/lib/loan-figures';
import { useAuthStore } from '@/store/authStore';
import type { Account } from '@/types/account';

const LINK_CLASS =
  'rounded text-blue-600 hover:underline dark:text-blue-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500';

/**
 * The part of the What If? subheading that sends a person with a loan or
 * mortgage to its Overpayment Simulator: one link per open loan that still owes
 * something. A paid-off loan has no simulator to use, and the page of a loan
 * shared by somebody else cannot read the rate history the simulator needs. For
 * the same reason a person acting for the owner sees it only with the Reports
 * grant: the loan page's projection is read behind that section.
 */
export function WhatIfLoanHint({ accounts }: { accounts: Account[] }) {
  const t = useTranslations('bills.whatIf');
  const canOpenLoanPage = useAuthStore(
    (state) => state.actingAsUserId === null || state.delegateSections?.reports === true,
  );
  const accountLabel = useAccountOptionLabel();
  const loans = useMemo(
    () =>
      accounts
        .filter(
          (a) =>
            !a.isClosed &&
            !a.isJoint &&
            resolveAccountDetailView(a.accountType) === 'loan' &&
            !isDebtSettled(a.currentBalance),
        )
        .map((a) => ({ id: a.id, label: accountLabel(a) }))
        .sort((a, b) => a.label.localeCompare(b.label)),
    [accounts, accountLabel],
  );
  if (!canOpenLoanPage || loans.length === 0) return null;

  return (
    <div className="flex flex-wrap gap-x-3 gap-y-1 px-3 pb-3 text-sm text-gray-500 sm:px-6 dark:text-gray-400">
      <p>{t('loanHint')}</p>
      <ul aria-label={t('loanLinks')} className="flex min-w-0 flex-wrap gap-x-3 gap-y-1">
        {loans.map((loan) => (
          <li key={loan.id} className="min-w-0 break-words">
            <Link href={`/accounts/${loan.id}`} className={LINK_CLASS}>
              {loan.label}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
