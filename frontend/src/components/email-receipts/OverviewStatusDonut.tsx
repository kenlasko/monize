'use client';

import { useMemo } from 'react';
import { useTranslations } from 'next-intl';
import { InboxIcon } from '@heroicons/react/24/outline';
import { DonutCalloutChart, type DonutCalloutSlice } from '@/components/dashboard/DonutCalloutChart';
import type { CalloutLayoutOptions } from '@/components/dashboard/donut-callout-layout';
import { Card } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import { CHART_TOOLTIP_CLASS } from '@/lib/chart-style';
import type { EmailReceiptsOverview } from '@/types/email-receipts';
import { statusSlices } from './overview-chart-data';

type StatusDonutSlice = DonutCalloutSlice & { count: number };

/**
 * The card is half a row on a laptop, and a status name can be long ("Several
 * transactions fit"): narrower boxes with shorter leader lines leave the donut
 * room; a longer name truncates and its box's title carries it whole.
 */
const STATUS_CALLOUT_OPTIONS: Partial<CalloutLayoutOptions> = { maxBoxWidth: 140, leaderGap: 16 };

interface OverviewStatusDonutProps {
  emailsByStatus: EmailReceiptsOverview['emailsByStatus'];
  /** Stored emails of every status: the figure in the hole and the base of each share. */
  stored: number;
}

/**
 * The stored emails as a donut by status, each slice named in a box beside it
 * (the callout view; the shared chart falls back to its legend where the card
 * is too narrow for the boxes, as on a phone). The names are the Emails tab's
 * filter labels, so a slice reads the same as the filter that lists its emails.
 */
export function OverviewStatusDonut({ emailsByStatus, stored }: OverviewStatusDonutProps) {
  const t = useTranslations('emailReceipts.overview.status');
  const tCount = useTranslations('emailReceipts.overview');
  const tFilter = useTranslations('emailReceipts.receipts.filter');
  const { formatNumber, formatPercent } = useNumberFormat();

  const slices = useMemo<StatusDonutSlice[]>(
    () =>
      statusSlices(emailsByStatus).map((slice) => ({
        key: slice.status,
        name: tFilter(slice.status),
        value: slice.count,
        count: slice.count,
        color: slice.color,
      })),
    [emailsByStatus, tFilter],
  );

  const emails = (count: number) => tCount('emailCount', { count, formatted: formatNumber(count, 0) });

  return (
    <Card padding="md" className="flex min-w-0 flex-col gap-3">
      <h3 className="text-base font-semibold text-gray-900 dark:text-gray-100">{t('title')}</h3>
      {stored === 0 ? (
        <EmptyState icon={<InboxIcon />} title={t('none')} description={t('noneBody')} />
      ) : (
        <div className="flex min-h-[280px] flex-col">
          <DonutCalloutChart
            slices={slices}
            view="callouts"
            label={t('title')}
            formatValue={(count) => emails(count)}
            legendColumnsClassName="grid-cols-1 sm:grid-cols-2"
            layoutOptions={STATUS_CALLOUT_OPTIONS}
            center={{ label: t('total'), value: formatNumber(stored, 0) }}
            renderTooltip={(slice) => (
              <div className={CHART_TOOLTIP_CLASS}>
                <p className="font-medium text-gray-900 dark:text-gray-100">{slice.name}</p>
                <p className="text-gray-600 dark:text-gray-400">
                  {t('tooltip', { count: emails(slice.count), share: formatPercent((slice.count / stored) * 100, 0) })}
                </p>
              </div>
            )}
          />
        </div>
      )}
    </Card>
  );
}
