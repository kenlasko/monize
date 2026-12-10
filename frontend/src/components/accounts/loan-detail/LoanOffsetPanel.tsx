'use client';

import { useEffect, useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { Select } from '@/components/ui/Select';
import { TABLE_BODY_CLASS } from '@/components/ui/Table';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import { accountsApi } from '@/lib/accounts';
import { getErrorMessage } from '@/lib/errors';
import { OFFSET_ACCOUNT_TYPES } from '@/lib/loan-offset';
import { sumMoney, FIAT_MONEY_DECIMALS } from '@/lib/format';
import type { Account } from '@/types/account';

interface LoanOffsetPanelProps {
  account: Account;
  /**
   * What the offset changes over the rest of the loan, from the projection
   * with and without it; null when the loan cannot be projected.
   */
  savings: { interestSaved: number; paymentsSaved: number } | null;
  /** Reloads the loan after a link changed (the offset moves every bill). */
  onChanged?: () => void | Promise<void>;
}

type Loaded =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'ready'; accounts: Account[] };

/**
 * Loan Details' "Offset accounts" panel (docs/specs/loan-offset-accounts.md):
 * the transaction and savings accounts whose money reduces the balance this
 * loan's interest is charged on, their total, what that saves over the rest
 * of the loan, and the controls to link and unlink one.
 */
export function LoanOffsetPanel({ account, savings, onChanged }: LoanOffsetPanelProps) {
  const t = useTranslations('accounts');
  const { formatCurrency } = useNumberFormat();
  const [attempt, setAttempt] = useState(0);
  const [answer, setAnswer] = useState<{ key: string; loaded: Loaded } | null>(null);
  const [selectedId, setSelectedId] = useState('');
  const [saving, setSaving] = useState(false);
  const requestKey = `${account.id}:${attempt}`;

  useEffect(() => {
    let cancelled = false;
    accountsApi.getAll().then(
      (accounts) => {
        if (!cancelled) setAnswer({ key: requestKey, loaded: { status: 'ready', accounts } });
      },
      () => {
        if (!cancelled) setAnswer({ key: requestKey, loaded: { status: 'error' } });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [requestKey]);

  const loaded = useMemo<Loaded>(
    () => (answer && answer.key === requestKey ? answer.loaded : { status: 'loading' }),
    [answer, requestKey],
  );

  const { linked, candidates } = useMemo(() => {
    if (loaded.status !== 'ready') return { linked: [], candidates: [] };
    const eligible = loaded.accounts.filter(
      (a) =>
        OFFSET_ACCOUNT_TYPES.has(a.accountType) &&
        a.currencyCode === account.currencyCode &&
        !a.isClosed,
    );
    return {
      linked: eligible.filter((a) => a.offsetLoanAccountId === account.id),
      candidates: eligible.filter((a) => !a.offsetLoanAccountId),
    };
  }, [loaded, account.id, account.currencyCode]);

  // Each account offsets only what it holds: one in debit offsets nothing,
  // as the server reads it.
  const total = sumMoney(
    linked.map((a) => Math.max(0, Number(a.currentBalance) || 0)),
    FIAT_MONEY_DECIMALS,
  );

  const setLink = async (offsetAccountId: string, loanId: string | null) => {
    setSaving(true);
    try {
      await accountsApi.update(offsetAccountId, { offsetLoanAccountId: loanId });
      toast.success(loanId ? t('loanOffset.linked') : t('loanOffset.unlinked'));
      setSelectedId('');
      setAttempt((n) => n + 1);
      await onChanged?.();
    } catch (error) {
      toast.error(getErrorMessage(error, t('loanOffset.saveFailed')));
    } finally {
      setSaving(false);
    }
  };

  let body;
  if (loaded.status === 'loading') {
    body = <LoadingSpinner text={t('loanOffset.loading')} />;
  } else if (loaded.status === 'error') {
    body = (
      <div className="flex flex-wrap items-center gap-3">
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {t('loanOffset.loadFailed')}
        </p>
        <Button size="sm" variant="outline" onClick={() => setAttempt((n) => n + 1)}>
          {t('loanOffset.retry')}
        </Button>
      </div>
    );
  } else {
    body = (
      <div className="space-y-4">
        {linked.length === 0 ? (
          <p className="text-sm text-gray-600 dark:text-gray-300">{t('loanOffset.none')}</p>
        ) : (
          <>
            <ul className={TABLE_BODY_CLASS}>
              {linked.map((a) => (
                <li key={a.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                  <span className="font-medium text-gray-900 dark:text-gray-100">{a.name}</span>
                  <span className="flex items-center gap-4">
                    <span className="text-gray-700 dark:text-gray-300">
                      {formatCurrency(Number(a.currentBalance) || 0, a.currencyCode)}
                    </span>
                    <button
                      type="button"
                      onClick={() => void setLink(a.id, null)}
                      disabled={saving}
                      className="text-sm font-medium text-blue-600 hover:text-blue-700 dark:text-blue-400"
                    >
                      {t('loanOffset.unlink')}
                    </button>
                  </span>
                </li>
              ))}
            </ul>
            <dl className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div>
                <dt className="text-xs text-gray-500 dark:text-gray-400">{t('loanOffset.total')}</dt>
                <dd className="text-lg font-bold text-gray-900 dark:text-gray-100">
                  {formatCurrency(total, account.currencyCode)}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-gray-500 dark:text-gray-400">
                  {t('loanOffset.interestSaved')}
                </dt>
                <dd className="text-lg font-bold text-green-600 dark:text-green-400">
                  {savings
                    ? formatCurrency(savings.interestSaved, account.currencyCode)
                    : t('loanOffset.unknown')}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-gray-500 dark:text-gray-400">
                  {t('loanOffset.paymentsSaved')}
                </dt>
                <dd className="text-lg font-bold text-green-600 dark:text-green-400">
                  {savings ? savings.paymentsSaved : t('loanOffset.unknown')}
                </dd>
              </div>
            </dl>
            <p className="text-xs text-gray-500 dark:text-gray-400">{t('loanOffset.assumption')}</p>
          </>
        )}
        {candidates.length > 0 ? (
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <div className="flex-1">
              <Select
                label={t('loanOffset.selectAccount')}
                value={selectedId}
                onChange={(e) => setSelectedId(e.target.value)}
                options={[
                  { value: '', label: t('loanOffset.selectAccount') },
                  ...candidates.map((a) => ({ value: a.id, label: a.name })),
                ]}
              />
            </div>
            <Button
              onClick={() => void setLink(selectedId, account.id)}
              disabled={!selectedId || saving}
            >
              {t('loanOffset.link')}
            </Button>
          </div>
        ) : (
          <p className="text-xs text-gray-500 dark:text-gray-400">{t('loanOffset.noCandidates')}</p>
        )}
      </div>
    );
  }

  return (
    <Card padding="md">
      <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100">{t('loanOffset.title')}</h3>
      <p className="mb-4 mt-1 text-sm text-gray-500 dark:text-gray-400">{t('loanOffset.panelDescription')}</p>
      {body}
    </Card>
  );
}
