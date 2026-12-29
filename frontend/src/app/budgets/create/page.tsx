'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { CARD_CLASS } from '@/components/ui/Card';
import { PageLayout } from '@/components/layout/PageLayout';
import { PageHeader } from '@/components/layout/PageHeader';
import { BudgetWizardEntry } from '@/components/budgets/BudgetWizardEntry';
import { ProtectedRoute } from '@/components/auth/ProtectedRoute';
import { accountsApi } from '@/lib/accounts';
import { useExchangeRates } from '@/hooks/useExchangeRates';
import type { Account } from '@/types/account';

export default function BudgetCreatePage() {
  return (
    <ProtectedRoute>
      <BudgetCreateContent />
    </ProtectedRoute>
  );
}

function BudgetCreateContent() {
  const t = useTranslations('budgets');
  const [accounts, setAccounts] = useState<Account[]>([]);
  const { defaultCurrency } = useExchangeRates();
  const router = useRouter();

  useEffect(() => {
    accountsApi.getAll().then(setAccounts).catch(() => {});
  }, []);

  return (
    <PageLayout>
      <main className="px-0 sm:px-(--page-gutter) pt-2 sm:pt-6 pb-8">
        <div className="max-sm:px-(--page-gutter)">
          <PageHeader
            title={t('pages.create.title')}
            subtitle={t('pages.create.subtitle')}
            help="budgets"
          />
        </div>
        <div className={`${CARD_CLASS} p-0 sm:p-6 max-sm:rounded-none max-sm:border-0 max-sm:shadow-none`}>
          <BudgetWizardEntry
            onComplete={() => router.push('/budgets')}
            onCancel={() => router.push('/budgets')}
            defaultCurrency={defaultCurrency}
            accounts={accounts}
          />
        </div>
      </main>
    </PageLayout>
  );
}
