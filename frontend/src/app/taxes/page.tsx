'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { ChevronRightIcon } from '@heroicons/react/24/outline';
import { ProtectedRoute } from '@/components/auth/ProtectedRoute';
import { PageHeader } from '@/components/layout/PageHeader';
import { PageLayout } from '@/components/layout/PageLayout';
import { TAX_TOOLS, type TaxToolKey } from '@/components/taxes/tax-tools';
import { CARD_CLASS } from '@/components/ui/Card';
import { TOUR_ANCHORS, tourAnchor } from '@/lib/tours/anchors';

/**
 * Each tool card's guided-tour anchor, attached here and nowhere else; empty
 * for a tool no tour visits. The tools themselves are `TAX_TOOLS`.
 */
const TOOL_ANCHORS: Record<TaxToolKey, Partial<ReturnType<typeof tourAnchor>>> = {
  payrollDeductions: tourAnchor(TOUR_ANCHORS.taxesPayrollDeductions),
  taxForms: tourAnchor(TOUR_ANCHORS.taxesTaxForms),
  retirementAccounts: tourAnchor(TOUR_ANCHORS.taxesRetirementAccounts),
};

export default function TaxesPage() {
  return (
    <ProtectedRoute>
      <TaxesContent />
    </ProtectedRoute>
  );
}

function TaxesContent() {
  const t = useTranslations('taxes.landing');
  return (
    <PageLayout>
      <main className="px-4 sm:px-6 lg:px-12 pt-6 pb-8">
        <PageHeader title={t('title')} subtitle={t('subtitle')} help='taxes' />
        <ul className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {TAX_TOOLS.map(({ key, href, Icon }) => (
            <li key={key}>
              <Link
                href={href}
                {...TOOL_ANCHORS[key]}
                className={`${CARD_CLASS} block p-6 hover:shadow-md transition-shadow motion-reduce:transition-none focus-visible:ring-2 focus-visible:ring-blue-500`}
              >
                <div className="flex items-start gap-4">
                  <Icon className="h-8 w-8 flex-shrink-0 text-blue-600 dark:text-blue-400" aria-hidden="true" />
                  <div className="min-w-0 flex-1">
                    <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">
                      {t(`tools.${key}.title`)}
                    </h2>
                    <p className="mt-1 text-sm text-gray-600 dark:text-gray-400">{t(`tools.${key}.description`)}</p>
                  </div>
                  <ChevronRightIcon className="h-5 w-5 flex-shrink-0 text-gray-400" aria-hidden="true" />
                </div>
              </Link>
            </li>
          ))}
        </ul>
      </main>
    </PageLayout>
  );
}
