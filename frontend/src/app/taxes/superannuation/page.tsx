'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import toast from 'react-hot-toast';
import { ChevronLeftIcon, ChevronRightIcon } from '@heroicons/react/24/outline';
import { ProtectedRoute } from '@/components/auth/ProtectedRoute';
import { PageHeader } from '@/components/layout/PageHeader';
import { PageLayout } from '@/components/layout/PageLayout';
import { SuperannuationCapsCard } from '@/components/taxes/superannuation/SuperannuationCapsCard';
import { SuperannuationFundAccounts } from '@/components/taxes/superannuation/SuperannuationFundAccounts';
import { SuperannuationFundsTable } from '@/components/taxes/superannuation/SuperannuationFundsTable';
import { SuperannuationSettingsForm } from '@/components/taxes/superannuation/SuperannuationSettingsForm';
import { Button } from '@/components/ui/Button';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { useFinancialToday } from '@/hooks/useFinancialToday';
import { useOnUndoRedo } from '@/hooks/useOnUndoRedo';
import { accountsApi } from '@/lib/accounts';
import { categoriesApi } from '@/lib/categories';
import { getErrorMessage } from '@/lib/errors';
import { formatNameList } from '@/lib/helpers/format-name-list';
import { exchangeRatesApi, type CurrencyInfo } from '@/lib/exchange-rates';
import { createLogger } from '@/lib/logger';
import { superannuationApi, superannuationYearOf } from '@/lib/superannuation';
import type { Account } from '@/types/account';
import type { Category } from '@/types/category';
import type {
  SuperannuationFund,
  SuperannuationSettings,
  SuperannuationSummary,
} from '@/types/superannuation';

const logger = createLogger('Superannuation');

export default function SuperannuationPage() {
  return (
    <ProtectedRoute>
      <SuperannuationContent />
    </ProtectedRoute>
  );
}

/**
 * Australian superannuation (docs/specs/superannuation.md): the year's
 * contributions against the caps, each fund's contributions and deductions,
 * which investment accounts are funds, and the reader's caps and categories.
 */
function SuperannuationContent() {
  const t = useTranslations('taxes.superannuation');
  const locale = useLocale();
  const today = useFinancialToday();
  const [year, setYear] = useState(() => superannuationYearOf(today));
  const [summary, setSummary] = useState<SuperannuationSummary | null>(null);
  const [settings, setSettings] = useState<SuperannuationSettings | null>(null);
  const [funds, setFunds] = useState<SuperannuationFund[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [currencies, setCurrencies] = useState<CurrencyInfo[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [reloadKey, setReloadKey] = useState(0);
  const reload = useCallback(() => setReloadKey((k) => k + 1), []);

  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      try {
        const [summaryData, settingsData, fundRows, accountRows, categoryRows, currencyRows] =
          await Promise.all([
            superannuationApi.getSummary(year),
            superannuationApi.getSettings(),
            superannuationApi.listFunds(),
            accountsApi.getAll(),
            categoriesApi.getAll(),
            exchangeRatesApi.getCurrencies().catch(() => [] as CurrencyInfo[]),
          ]);
        if (cancelled) return;
        setSummary(summaryData);
        setSettings(settingsData);
        setFunds(fundRows);
        setAccounts(accountRows);
        setCategories(categoryRows);
        setCurrencies(currencyRows);
      } catch (error) {
        if (cancelled) return;
        toast.error(getErrorMessage(error, t('toasts.loadFailed')));
        logger.error(error);
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    };
    run();
    return () => {
      cancelled = true;
    };
  }, [year, reloadKey, t]);

  useOnUndoRedo(reload);

  const yearLabel = t('year.label', {
    start: String(year - 1),
    end: String(year).slice(-2),
  });

  return (
    <PageLayout>
      <main className="px-4 sm:px-6 lg:px-12 pt-6 pb-8 space-y-6">
        <div>
          <Link
            href="/taxes"
            className="mb-2 -ml-1 inline-flex items-center gap-1 rounded text-sm text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200"
          >
            <ChevronLeftIcon className="h-4 w-4" aria-hidden="true" />
            {t('backToTaxes')}
          </Link>
          <PageHeader title={t('title')} subtitle={t('subtitle')} help='superannuation' />
        </div>

        {isLoading || !summary || !settings ? (
          <LoadingSpinner text={t('loading')} />
        ) : (
          <>
            <div className="flex items-center gap-2">
              <Button variant="outline" onClick={() => setYear((y) => y - 1)} aria-label={t('year.previous')}>
                <ChevronLeftIcon className="h-4 w-4" aria-hidden="true" />
              </Button>
              <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">{yearLabel}</h2>
              <Button variant="outline" onClick={() => setYear((y) => y + 1)} aria-label={t('year.next')}>
                <ChevronRightIcon className="h-4 w-4" aria-hidden="true" />
              </Button>
            </div>

            {summary.unconfiguredRoles.length > 0 && (
              <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800 dark:border-amber-800 dark:bg-amber-900/30 dark:text-amber-200">
                {t('unconfigured', {
                  roles: formatNameList(
                    locale,
                    summary.unconfiguredRoles.map((r) => t(`roles.${r}`)),
                  ),
                })}
              </p>
            )}

            <SuperannuationCapsCard summary={summary} />

            {summary.funds.length > 0 && <SuperannuationFundsTable funds={summary.funds} />}

            <SuperannuationFundAccounts accounts={accounts} funds={funds} onChanged={reload} />

            <SuperannuationSettingsForm
              key={`${settings.saved}:${settings.currencyCode}:${settings.concessionalCap}`}
              settings={settings}
              categories={categories}
              currencies={currencies}
              onSaved={reload}
            />
          </>
        )}
      </main>
    </PageLayout>
  );
}
