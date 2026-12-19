'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import {
  CheckCircleIcon,
  EnvelopeIcon,
  ExclamationTriangleIcon,
  PauseCircleIcon,
  XCircleIcon,
} from '@heroicons/react/24/outline';
import { Badge } from '@/components/ui/Badge';
import { Card } from '@/components/ui/Card';
import { useDateFormat } from '@/hooks/useDateFormat';
import { TINT_CLASS } from '@/lib/tint-class';
import type { EmailReceiptsOverview } from '@/types/email-receipts';
import { mailboxState, type MailboxStateKey } from './overview-chart-data';
import { OVERVIEW_LINK_CLASS } from './OverviewStatTiles';

/** The puck's colour and glyph per state; literal classes so Tailwind emits them. */
const STATE_LOOK: Record<MailboxStateKey | 'none', { tint: string; Icon: typeof CheckCircleIcon }> = {
  polling: { tint: '[--widget-tint:var(--chart-income)]', Icon: CheckCircleIcon },
  failing: { tint: '[--widget-tint:var(--chart-expense)]', Icon: ExclamationTriangleIcon },
  notConnected: { tint: '[--widget-tint:var(--chart-expense)]', Icon: XCircleIcon },
  off: { tint: '[--widget-tint:var(--chart-neutral)]', Icon: PauseCircleIcon },
  none: { tint: '[--widget-tint:var(--chart-neutral)]', Icon: EnvelopeIcon },
};

/**
 * The mailbox as one strip across the tab: a puck in the colour of its state
 * (green polling, red failing or disconnected, grey off or absent), the state
 * as a pill, how it signs in, its last poll or error, and the way to its settings.
 */
export function OverviewMailboxCard({ mailbox }: { mailbox: EmailReceiptsOverview['mailbox'] }) {
  const t = useTranslations('emailReceipts.overview.mailbox');
  const { formatDateTime } = useDateFormat();
  const state = mailbox ? mailboxState(mailbox) : null;
  const { tint, Icon } = STATE_LOOK[state?.key ?? 'none'];

  return (
    <Card padding="md" className="flex flex-wrap items-center gap-4">
      <span
        aria-hidden
        className={`flex h-12 w-12 flex-shrink-0 items-center justify-center rounded-full ${tint} ${TINT_CLASS}`}
      >
        <Icon className="h-6 w-6" />
      </span>
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-base font-semibold text-gray-900 dark:text-gray-100">{t('title')}</h3>
          {mailbox && state && <Badge variant={state.variant}>{t(`state.${state.key}`)}</Badge>}
          {mailbox && (
            <span className="text-sm text-gray-600 dark:text-gray-400">{t(`auth.${mailbox.authMethod}`)}</span>
          )}
        </div>
        {mailbox ? (
          <>
            <p className="text-sm text-gray-600 dark:text-gray-400">
              {mailbox.lastSuccessAt
                ? t('lastSuccess', { when: formatDateTime(mailbox.lastSuccessAt) })
                : t('neverPolled')}
            </p>
            {mailbox.lastError !== null && (
              <p className="break-words text-sm text-red-700 dark:text-red-300">
                {t('lastError', { error: mailbox.lastError })}
              </p>
            )}
          </>
        ) : (
          <p className="text-sm text-gray-600 dark:text-gray-400">{t('none')}</p>
        )}
      </div>
      <Link href="/email-receipts?tab=mailbox" className={`${OVERVIEW_LINK_CLASS} w-full sm:ml-auto sm:w-auto`}>
        {mailbox ? t('manage') : t('connect')}
      </Link>
    </Card>
  );
}
