'use client';

import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/Button';
import { CARD_CLASS } from '@/components/ui/Card';

interface ReportErrorProps {
  /** Optional override message; defaults to a generic load-failure note. */
  message?: string;
  /** When provided, renders a "Try Again" button that re-runs the fetch. */
  onRetry?: () => void;
  /** Drops the card chrome, for use inside a panel that is already a card. */
  inline?: boolean;
}

/**
 * Shared error panel for report components. Reports previously swallowed fetch
 * errors and rendered an empty state, leaving the user unsure whether there was
 * genuinely no data or the request had failed. Paired with `useReportData`, this
 * gives every adopting report a visible, retryable error state.
 */
export function ReportError({
  message,
  onRetry,
  inline = false,
}: ReportErrorProps) {
  const t = useTranslations('reports');
  return (
    <div
      className={inline ? 'py-4 text-center' : `${CARD_CLASS} p-6 text-center`}
    >
      <p className="text-sm text-red-600 dark:text-red-400">
        {message || t('error.defaultMessage')}
      </p>
      {onRetry && (
        <Button type="button" size="sm" onClick={onRetry} className="mt-3">
          {t('error.retry')}
        </Button>
      )}
    </div>
  );
}
