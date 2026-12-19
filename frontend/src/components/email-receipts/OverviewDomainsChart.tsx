'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { CheckCircleIcon } from '@heroicons/react/24/outline';
import { Card } from '@/components/ui/Card';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import type { EmailReceiptsOverview } from '@/types/email-receipts';
import { domainBars, STATUS_CHART_COLOR } from './overview-chart-data';
import { OVERVIEW_LINK_CLASS } from './OverviewStatTiles';

/**
 * The emails of an uncovered sender are the No profile slice of the status
 * donut, so the bars wear that slice's colour.
 */
const BAR_COLOR = STATUS_CHART_COLOR.no_parser;

/**
 * The sender domains no profile covers, as a horizontal bar per domain scaled to
 * the busiest one, with its email count and a "Create a profile" link that opens
 * the profile wizard for it. The bars are CSS rather than an SVG chart so each
 * row keeps a real, keyboard-reachable link beside its bar.
 */
export function OverviewDomainsChart({ domains }: { domains: EmailReceiptsOverview['domainsWithoutProfile'] }) {
  const t = useTranslations('emailReceipts.overview');
  const { formatNumber } = useNumberFormat();
  const bars = domainBars(domains);

  return (
    <Card padding="md" className="flex min-w-0 flex-col gap-3">
      <h3 className="text-base font-semibold text-gray-900 dark:text-gray-100">{t('uncovered.title')}</h3>
      {bars.length === 0 ? (
        <p className="flex items-center gap-2 text-sm text-gray-600 dark:text-gray-400">
          <CheckCircleIcon className="h-5 w-5 flex-shrink-0 text-green-600 dark:text-green-400" aria-hidden />
          {t('uncovered.none')}
        </p>
      ) : (
        <>
          <p className="text-sm text-gray-600 dark:text-gray-400">{t('uncovered.help')}</p>
          <ul aria-label={t('uncovered.title')} className="space-y-3">
            {bars.map((bar) => (
              <li key={bar.domain} className="flex flex-wrap items-center gap-x-4 gap-y-1">
                <div className="min-w-0 flex-1 basis-48">
                  <div className="flex items-baseline justify-between gap-2 text-sm">
                    <span className="min-w-0 break-all font-medium text-gray-900 dark:text-gray-100">{bar.domain}</span>
                    <span className="flex-shrink-0 tabular-nums text-gray-600 dark:text-gray-400">
                      {t('emailCount', { count: bar.count, formatted: formatNumber(bar.count, 0) })}
                    </span>
                  </div>
                  <div aria-hidden className="mt-1 h-2.5 overflow-hidden rounded-full bg-gray-200 dark:bg-gray-700">
                    <div
                      data-testid={`domain-bar-${bar.domain}`}
                      className="h-full rounded-full"
                      style={{ width: `${bar.share * 100}%`, backgroundColor: BAR_COLOR }}
                    />
                  </div>
                </div>
                <Link
                  href={`/email-receipts?tab=profiles&wizard=${encodeURIComponent(bar.domain)}`}
                  aria-label={t('uncovered.createFor', { domain: bar.domain })}
                  className={OVERVIEW_LINK_CLASS}
                >
                  {t('uncovered.create')}
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
    </Card>
  );
}
