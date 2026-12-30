'use client';

import type { ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { ExclamationTriangleIcon } from '@heroicons/react/24/outline';
import { useDateFormat } from '@/hooks/useDateFormat';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import type { BelowZeroAccount, BelowZeroForecast } from '@/lib/forecast-below-zero';

/** One account's day and depth below zero; `name` is how the account is drawn. */
export function BelowZeroSentence({ account: a, name }: { account: BelowZeroAccount; name: ReactNode }) {
  const t = useTranslations('bills');
  const { formatDate } = useDateFormat();
  const { formatCurrency } = useNumberFormat();
  const deeper = a.lowestBalance < a.balance;
  const key = a.alreadyBelow ? (deeper ? 'nowAndLowest' : 'now') : deeper ? 'onAndLowest' : 'on';
  return t.rich(`forecast.belowZero.${key}`, {
    account: () => name,
    date: formatDate(a.date),
    lowestDate: formatDate(a.lowestDate),
    amount: formatCurrency(deeper ? a.lowestBalance : a.balance, a.currencyCode),
  });
}

interface BelowZeroNotesProps {
  forecast: BelowZeroForecast;
  /** The accounts on the chart now; one drawn alone needs no link to itself. */
  shownAccountIds: readonly string[];
  /** Draw this account's own forecast. Absent, the names are plain text. */
  onShowAccount?: (accountId: string) => void;
  className?: string;
}

/**
 * Which accounts the forecast takes below zero, on which day and how far, as
 * sentences above the chart: the total can look calm while one account cannot
 * pay its bills. An account whose payments have no known amount is named too,
 * since saying nothing about it would read as "fine".
 */
export function BelowZeroNotes({ forecast, shownAccountIds, onShowAccount, className = '' }: BelowZeroNotesProps) {
  const t = useTranslations('bills');
  const { below, unchecked } = forecast;
  if (below.length === 0 && unchecked.length === 0) return null;

  const isShownAlone = (id: string) => shownAccountIds.length === 1 && shownAccountIds[0] === id;
  const nameOf = (accountId: string, name: string): ReactNode =>
    onShowAccount && !isShownAlone(accountId) ? (
      <button
        type="button"
        onClick={() => onShowAccount(accountId)}
        aria-label={t('forecast.belowZero.show', { account: name })}
        className="rounded-sm font-semibold underline underline-offset-2 hover:no-underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
      >
        {name}
      </button>
    ) : (
      <span className="font-semibold">{name}</span>
    );

  return (
    <ul
      aria-label={t('forecast.belowZero.label')}
      className={`space-y-1 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:border-amber-700 dark:bg-amber-900/30 dark:text-amber-200 ${className}`}
    >
      {below.map((a) => (
        <li key={a.accountId} className="flex items-start gap-2">
          <ExclamationTriangleIcon aria-hidden="true" className="mt-0.5 h-4 w-4 flex-shrink-0" />
          <span>
            <BelowZeroSentence account={a} name={nameOf(a.accountId, a.name)} />
          </span>
        </li>
      ))}
      {unchecked.map((a) => (
        <li key={a.accountId}>
          {t.rich('forecast.belowZero.unchecked', { account: () => nameOf(a.accountId, a.name) })}
        </li>
      ))}
    </ul>
  );
}
