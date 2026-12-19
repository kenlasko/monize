'use client';

import { useTranslations } from 'next-intl';
import { Skeleton } from '@/components/ui/LoadingSkeleton';
import { useDateFormat } from '@/hooks/useDateFormat';
import type { PreviousStatementState } from './usePreviousStatement';

interface PreviousStatementBalanceProps {
  state: PreviousStatementState;
  /** Formats an amount in the reconciled account's currency, as the page's other figures. */
  formatAmount: (amount: number) => string;
  /**
   * `setup` sits under the statement balance field and spells everything out;
   * `summary` is the short caption under the summary bar's Statement balance.
   */
  variant: 'setup' | 'summary';
}

/**
 * The previous statement's ending balance, for checking the new statement's
 * opening balance against it. A statement recorded without a balance says so
 * (null is not zero), and a failed read says it failed, never "no earlier
 * statement".
 */
export function PreviousStatementBalance({ state, formatAmount, variant }: PreviousStatementBalanceProps) {
  const t = useTranslations('reconcile.previousStatement');
  const { formatDate } = useDateFormat();

  if (state.kind === 'hidden') return null;

  const textClass =
    variant === 'setup' ? 'text-sm text-gray-600 dark:text-gray-400' : 'text-xs text-gray-500 dark:text-gray-400';

  if (state.kind === 'loading') {
    return <Skeleton className={variant === 'setup' ? 'h-5 w-64' : 'mt-1 h-4 w-32'} />;
  }

  if (state.kind === 'failed') {
    return (
      <p className={`${textClass} ${variant === 'summary' ? 'mt-1' : ''}`} data-testid="previous-statement">
        <span className="text-red-600 dark:text-red-400">{t('loadFailed')}</span>{' '}
        <button
          type="button"
          onClick={state.retry}
          className="font-medium text-blue-600 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded dark:text-blue-400"
        >
          {t('retry')}
        </button>
      </p>
    );
  }

  if (state.kind === 'none') {
    // The summary bar stays quiet when there is nothing to compare with.
    if (variant === 'summary') return null;
    return (
      <p className={textClass} data-testid="previous-statement">
        {t('none')}
      </p>
    );
  }

  const { statement } = state;
  const date = formatDate(statement.statementDate);
  const message =
    statement.statementBalance === null
      ? t(variant === 'setup' ? 'noBalance' : 'noBalanceShort', { date })
      : t(variant === 'setup' ? 'balance' : 'balanceShort', {
          date,
          amount: formatAmount(statement.statementBalance),
        });

  return (
    <p className={`${textClass} ${variant === 'summary' ? 'mt-1' : ''}`} data-testid="previous-statement">
      {message}
    </p>
  );
}
