'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import toast from 'react-hot-toast';
import { Button } from '@/components/ui/Button';
import { CARD_CLASS } from '@/components/ui/Card';
import { DateInput } from '@/components/ui/DateInput';
import { EmptyState } from '@/components/ui/EmptyState';
import { TABLE_BODY_CLASS } from '@/components/ui/Table';
import { ToggleSwitch } from '@/components/ui/ToggleSwitch';
import { getErrorMessage } from '@/lib/errors';
import { superannuationApi } from '@/lib/superannuation';
import type { Account } from '@/types/account';
import type { SuperannuationFund } from '@/types/superannuation';

/**
 * The investment accounts a fund can be: the brokerage half of a pair or a
 * standalone investment account. A cash half is the same fund as its
 * brokerage, so it is not offered separately.
 */
export function fundCandidates(accounts: Account[]): Account[] {
  return accounts.filter(
    (a) => a.accountType === 'INVESTMENT' && a.accountSubType !== 'INVESTMENT_CASH' && !a.isClosed,
  );
}

interface FundRowProps {
  account: Account;
  fund: SuperannuationFund | undefined;
  onChanged: () => void;
}

function FundRow({ account, fund, onChanged }: FundRowProps) {
  const t = useTranslations('taxes.superannuation');
  const [date, setDate] = useState(fund?.preservationDate ?? '');
  const [busy, setBusy] = useState(false);

  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await action();
      toast.success(t('toasts.fundSaved'));
      onChanged();
    } catch (error) {
      toast.error(getErrorMessage(error, t('toasts.fundSaveFailed')));
    } finally {
      setBusy(false);
    }
  };

  return (
    <li className="flex flex-col gap-3 py-3 sm:flex-row sm:items-end sm:justify-between">
      <div className="flex items-center gap-3">
        <ToggleSwitch
          checked={fund !== undefined}
          disabled={busy}
          label={t('accounts.toggle', { name: account.name })}
          onChange={(next) =>
            run(() =>
              next
                ? superannuationApi.upsertFund(account.id, date || null)
                : superannuationApi.removeFund(account.id),
            )
          }
        />
        <span className="text-sm font-medium text-gray-900 dark:text-gray-100">{account.name}</span>
      </div>
      {fund && (
        <div className="flex items-end gap-2">
          <DateInput
            label={t('accounts.preservationDate')}
            value={date}
            onDateChange={setDate}
          />
          <Button
            variant="outline"
            disabled={busy || (date || null) === fund.preservationDate}
            onClick={() => run(() => superannuationApi.upsertFund(account.id, date || null))}
          >
            {t('accounts.saveDate')}
          </Button>
        </div>
      )}
    </li>
  );
}

interface SuperannuationFundAccountsProps {
  accounts: Account[];
  funds: SuperannuationFund[];
  onChanged: () => void;
}

/** Which investment accounts are super funds, and when each can be reached. */
export function SuperannuationFundAccounts({ accounts, funds, onChanged }: SuperannuationFundAccountsProps) {
  const t = useTranslations('taxes.superannuation');
  const candidates = fundCandidates(accounts);
  const byAccount = new Map(funds.map((f) => [f.accountId, f]));
  return (
    <section className={`${CARD_CLASS} p-4`}>
      <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">{t('accounts.title')}</h2>
      <p className="mt-1 text-sm text-gray-600 dark:text-gray-400">{t('accounts.help')}</p>
      {candidates.length === 0 ? (
        <EmptyState title={t('accounts.emptyTitle')} description={t('accounts.emptyBody')} />
      ) : (
        <ul className={`mt-2 ${TABLE_BODY_CLASS}`}>
          {candidates.map((account) => (
            <FundRow
              key={`${account.id}:${byAccount.get(account.id)?.preservationDate ?? ''}`}
              account={account}
              fund={byAccount.get(account.id)}
              onChanged={onChanged}
            />
          ))}
        </ul>
      )}
    </section>
  );
}
