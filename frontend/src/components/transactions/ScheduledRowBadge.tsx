'use client';

import { useTranslations } from 'next-intl';
import { CalendarIcon } from '@heroicons/react/24/outline';
import { Badge } from '@/components/ui/Badge';

/**
 * The mark on a register row that comes from Bills & Deposits rather than the
 * ledger (issue #3131): a projected occurrence of a schedule, not a posted
 * transaction, future-dated or otherwise. Every register layout draws it
 * beside the payee, so the two can never be read as each other.
 */
export function ScheduledRowBadge({ overdue }: { overdue: boolean }) {
  const t = useTranslations('transactions');
  return (
    <span className="inline-flex shrink-0 items-center gap-1" data-testid="scheduled-row-badge">
      <Badge variant="purple" title={t('list.scheduled.badgeTitle')}>
        <CalendarIcon className="h-3 w-3" aria-hidden="true" />
        {t('list.scheduled.badge')}
      </Badge>
      {overdue && (
        <Badge variant="amber" title={t('list.scheduled.overdueTitle')}>
          {t('list.scheduled.overdue')}
        </Badge>
      )}
    </span>
  );
}
