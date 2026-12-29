'use client';

import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/Button';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import type { StaleLine } from './utils/wizard-draft-references';

interface BudgetWizardStaleLinesProps {
  lines: readonly StaleLine[];
  currencyCode: string;
  /** Spending amounts are percentages of income (an income-linked budget). */
  incomeLinked: boolean;
  onRemove: (lines: readonly StaleLine[]) => void;
}

/**
 * The choices of a resumed draft that name a category or an account the budget
 * can no longer use, each by name and amount. The person removes them: nothing
 * is dropped for them, and the budget waits until they have.
 */
export function BudgetWizardStaleLines({
  lines,
  currencyCode,
  incomeLinked,
  onRemove,
}: BudgetWizardStaleLinesProps) {
  const t = useTranslations('budgets');
  const { formatCurrency, formatPercentTrimmed } = useNumberFormat();
  if (lines.length === 0) return null;

  // The wizard's money amounts are monthly whatever the budget type.
  const amountOf = (line: StaleLine): string | null => {
    if (line.amount === null) return null;
    return incomeLinked && !line.isIncome
      ? formatPercentTrimmed(line.amount)
      : t('wizardReview.perMonth', { amount: formatCurrency(line.amount, currencyCode) });
  };
  const nameOf = (line: StaleLine): string =>
    line.name ??
    t(line.kind === 'category' ? 'wizardDraft.stale.unnamedCategory' : 'wizardDraft.stale.unnamedAccount');

  return (
    <section
      role="alert"
      aria-label={t('wizardDraft.stale.title')}
      className="mb-6 rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-900/20 dark:text-amber-200"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">{t('wizardDraft.stale.title')}</h3>
        {lines.length > 1 && (
          <Button size="sm" variant="outline" onClick={() => onRemove(lines)}>
            {t('wizardDraft.stale.removeAll')}
          </Button>
        )}
      </div>
      <p className="mt-1">{t('wizardDraft.stale.hint')}</p>
      <ul className="mt-2 divide-y divide-amber-200 dark:divide-amber-800">
        {lines.map((line) => {
          const amount = amountOf(line);
          return (
            <li key={`${line.kind}-${line.id}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
              <span className="min-w-0 flex-1 basis-40">
                <span className="font-medium">{nameOf(line)}</span>{' '}
                {t(`wizardDraft.stale.what.${line.kind}.${line.reason}`)}
              </span>
              {amount !== null && <span className="tabular-nums">{amount}</span>}
              <Button
                size="sm"
                variant="outline"
                onClick={() => onRemove([line])}
                aria-label={t('wizardDraft.stale.removeNamed', { name: nameOf(line) })}
              >
                {t('wizardDraft.stale.remove')}
              </Button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
