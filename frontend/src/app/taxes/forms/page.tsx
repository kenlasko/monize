'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { ChevronLeftIcon } from '@heroicons/react/24/outline';
import { ProtectedRoute } from '@/components/auth/ProtectedRoute';
import { PageHeader } from '@/components/layout/PageHeader';
import { PageLayout } from '@/components/layout/PageLayout';
import { useTaxToolSwitcher } from '@/components/taxes/TaxToolSwitcher';
import { EntitySwitcher } from '@/components/ui/EntitySwitcher';
import { TaxFormsManager } from '@/components/taxes/TaxFormsManager';

export default function TaxFormsPage() {
  return (
    <ProtectedRoute>
      <TaxFormsContent />
    </ProtectedRoute>
  );
}

function TaxFormsContent() {
  const t = useTranslations('taxes.forms');
  const switcher = useTaxToolSwitcher('taxForms');
  return (
    <PageLayout>
      <main className="px-4 sm:px-6 lg:px-12 pt-6 pb-8">
        <Link
          href="/taxes"
          className="mb-2 -ml-1 inline-flex items-center gap-1 rounded text-sm text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200"
        >
          <ChevronLeftIcon className="h-4 w-4" aria-hidden="true" />
          {t('backToTaxes')}
        </Link>
        <PageHeader
          title={t('title')}
          subtitle={t('subtitle')}
          help='taxForms'
          titleAdornment={<EntitySwitcher {...switcher} />}
          collapsedSwitcher={switcher}
        />
        <TaxFormsManager />
      </main>
    </PageLayout>
  );
}
