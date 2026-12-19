'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { ExclamationTriangleIcon } from '@heroicons/react/24/outline';
import { FirstRunWizard } from '@/components/email-receipts/FirstRunWizard';
import { Button } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/EmptyState';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { emailReceiptsApi } from '@/lib/email-receipts-api';
import { createLogger } from '@/lib/logger';
import { TOUR_ANCHORS, tourAnchor } from '@/lib/tours/anchors';
import type { EmailReceiptsOverview } from '@/types/email-receipts';
import { OverviewDomainsChart } from './OverviewDomainsChart';
import { OverviewMailboxCard } from './OverviewMailboxCard';
import { OverviewStatTiles } from './OverviewStatTiles';
import { OverviewStatusDonut } from './OverviewStatusDonut';
import { storedEmailCount } from './overview-chart-data';

const logger = createLogger('EmailReceiptsOverview');

/**
 * The hub's Overview: the mailbox's state, four counts in coloured tiles, the
 * stored emails as a donut by status and the uncovered senders as bars, from one request (`GET
 * /email-receipts/overview`). `overview === null` is loading or failed, never an
 * empty account; the first-run wizard is drawn only from a loaded answer.
 */
export function EmailReceiptsOverview() {
  const t = useTranslations('emailReceipts.overview');
  const [overview, setOverview] = useState<EmailReceiptsOverview | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  // Bumped to read the overview again (the retry button); each value is one request.
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    emailReceiptsApi.receipts
      .overview()
      .then((data) => {
        if (cancelled) return;
        setOverview(data);
        setLoadFailed(false);
      })
      .catch((error) => {
        if (cancelled) return;
        logger.error(error);
        // An overview that could not be refreshed is not shown as if it were current.
        setOverview(null);
        setLoadFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  if (overview === null && loadFailed) {
    return (
      <div role="alert">
        <EmptyState
          icon={<ExclamationTriangleIcon />}
          title={t('error.title')}
          description={t('error.body')}
          action={
            <Button
              onClick={() => {
                setLoadFailed(false);
                setAttempt((n) => n + 1);
              }}
            >
              {t('error.retry')}
            </Button>
          }
        />
      </div>
    );
  }
  if (overview === null) return <LoadingSpinner text={t('loading')} />;

  const stored = storedEmailCount(overview.emailsByStatus);

  return (
    <div className="space-y-6">
      <FirstRunWizard overview={overview} stored={stored} />
      <OverviewMailboxCard mailbox={overview.mailbox} />
      <OverviewStatTiles overview={overview} stored={stored} />
      <div {...tourAnchor(TOUR_ANCHORS.emailReceiptsOverviewCharts)} className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <OverviewStatusDonut emailsByStatus={overview.emailsByStatus} stored={stored} />
        <OverviewDomainsChart domains={overview.domainsWithoutProfile} />
      </div>
    </div>
  );
}
