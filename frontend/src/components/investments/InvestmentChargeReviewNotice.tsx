'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { investmentsApi } from '@/lib/investments';
import { createLogger } from '@/lib/logger';

const logger = createLogger('ChargeReviewNotice');

interface InvestmentChargeReviewNoticeProps {
  /** The accounts the register shows, comma-separated; absent is every account. */
  accountIds?: string;
  /** Changes whenever the register reloads, so a save that clears a marker is counted. */
  refreshKey: unknown;
  /** The register is showing only the rows to review. */
  active: boolean;
  onShow: () => void;
  onShowAll: () => void;
}

/**
 * The notice above the brokerage register while the charge lines migration
 * has left rows for a person to review (`docs/specs/investment-charges.md`
 * section 11.3): how many, and a button that lists them. While the list is
 * narrowed to them it says so and offers the way back.
 *
 * The count is one request for one row of the filtered list, read off its
 * total. An answer belongs to the scope it was asked for; a failed request is
 * unknown and draws nothing, never "nothing to review".
 */
export function InvestmentChargeReviewNotice({
  accountIds,
  refreshKey,
  active,
  onShow,
  onShowAll,
}: InvestmentChargeReviewNoticeProps) {
  const t = useTranslations('investments');
  const scopeKey = accountIds ?? '';
  const [answer, setAnswer] = useState<{ scope: string; count: number } | null>(null);

  useEffect(() => {
    let cancelled = false;
    investmentsApi
      .getTransactions({ accountIds, needsChargeReview: true, page: 1, limit: 1 })
      .then((result) => {
        if (!cancelled) setAnswer({ scope: scopeKey, count: result.pagination.total });
      })
      .catch((error) => {
        if (!cancelled) logger.error('Failed to count the rows to review:', error);
      });
    return () => {
      cancelled = true;
    };
  }, [accountIds, scopeKey, refreshKey]);

  const count = answer && answer.scope === scopeKey ? answer.count : null;
  if (count === null) return null;
  if (!active && count === 0) return null;

  return (
    <div
      role="status"
      data-testid="charge-review-notice"
      className="mx-3 sm:mx-4 mt-3 flex flex-wrap items-center justify-between gap-2 rounded border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-900/20 dark:text-amber-200"
    >
      <span>
        {active
          ? t('transactionList.chargeReviewShowing', { count })
          : t('transactionList.chargeReviewNotice', { count })}
      </span>
      <button
        type="button"
        onClick={active ? onShowAll : onShow}
        className="font-medium underline hover:no-underline focus-visible:outline-2 focus-visible:outline-offset-2"
      >
        {active ? t('transactionList.chargeReviewShowAll') : t('transactionList.chargeReviewShow')}
      </button>
    </div>
  );
}
