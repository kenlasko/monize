'use client';

import type { ComponentType, ReactNode, SVGProps } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import {
  ArrowPathIcon,
  CheckBadgeIcon,
  InboxStackIcon,
  SparklesIcon,
} from '@heroicons/react/24/outline';
import { Card } from '@/components/ui/Card';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import { CHART_SERIES, chartColors } from '@/lib/chart-colors';
import { TINT_CLASS } from '@/lib/tint-class';
import type { EmailReceiptsOverview } from '@/types/email-receipts';

export const OVERVIEW_LINK_CLASS =
  'text-sm font-medium text-blue-600 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500 dark:text-blue-400';

interface TileProps {
  label: string;
  value: number;
  Icon: ComponentType<SVGProps<SVGSVGElement>>;
  /** The puck's `--widget-tint`, a literal class so Tailwind emits it. */
  tint: string;
  /** The same token as the tint, for the tile's accent edge. */
  accent: string;
  detail?: ReactNode;
  link?: { href: string; text: string };
}

/** One count on a tinted puck, an accent edge in the same colour, and where to act on it. */
function StatTile({ label, value, Icon, tint, accent, detail, link }: TileProps) {
  const { formatNumber } = useNumberFormat();
  return (
    <Card padding="sm" className="flex flex-col gap-3 border-l-4" style={{ borderLeftColor: accent }}>
      <div className="flex items-center gap-3">
        <span
          aria-hidden
          className={`flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-lg ${tint} ${TINT_CLASS}`}
        >
          <Icon className="h-5 w-5" />
        </span>
        <div className="min-w-0">
          <h3 className="text-sm font-medium text-gray-600 dark:text-gray-400">{label}</h3>
          <p className="text-2xl font-semibold tabular-nums text-gray-900 dark:text-gray-100">
            {formatNumber(value, 0)}
          </p>
        </div>
      </div>
      {detail}
      {link && (
        <Link href={link.href} className={`${OVERVIEW_LINK_CLASS} mt-auto`}>
          {link.text}
        </Link>
      )}
    </Card>
  );
}

interface OverviewStatTilesProps {
  overview: EmailReceiptsOverview;
  /** Stored emails of every status. */
  stored: number;
}

/**
 * The four counts across the top of the Overview, each in its own colour: the
 * stored emails, those "Process all" would run, the proposals waiting for a
 * person (violet, the colour of the In review slice) and the approved profiles.
 * Every count is the server's; zero is a real zero.
 */
export function OverviewStatTiles({ overview, stored }: OverviewStatTilesProps) {
  const t = useTranslations('emailReceipts.overview');
  const { formatNumber } = useNumberFormat();
  const { processable, proposalsToApprove, parsers } = overview;

  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
      <StatTile
        label={t('emails.title')}
        value={stored}
        Icon={InboxStackIcon}
        tint="[--widget-tint:var(--chart-primary)]"
        accent={chartColors.primary}
        link={{ href: '/email-receipts?tab=emails', text: t('emails.open') }}
      />
      <StatTile
        label={t('processable.title')}
        value={processable}
        Icon={ArrowPathIcon}
        tint="[--widget-tint:var(--chart-7)]"
        accent={CHART_SERIES[6]}
        detail={<p className="text-sm text-gray-600 dark:text-gray-400">{t('processable.help')}</p>}
      />
      <StatTile
        label={t('proposals.title')}
        value={proposalsToApprove}
        Icon={SparklesIcon}
        tint="[--widget-tint:var(--chart-5)]"
        accent={CHART_SERIES[4]}
        link={{
          href: '/ai-reviews?kind=email_receipt',
          text: proposalsToApprove > 0 ? t('proposals.review') : t('proposals.open'),
        }}
      />
      <StatTile
        label={t('profiles.title')}
        value={parsers.approved}
        Icon={CheckBadgeIcon}
        tint="[--widget-tint:var(--chart-2)]"
        accent={CHART_SERIES[1]}
        detail={
          parsers.draft > 0 ? (
            <p className="text-sm text-amber-700 dark:text-amber-300">
              {t('profiles.drafts', { count: parsers.draft, formatted: formatNumber(parsers.draft, 0) })}
            </p>
          ) : undefined
        }
        link={{ href: '/email-receipts?tab=profiles', text: t('profiles.manage') }}
      />
    </div>
  );
}
