'use client';

import { useTranslations } from 'next-intl';
import { RetirementPlanAmount } from '@/components/taxes/RetirementPlanAmount';
import { RetirementPlanProjectedAmount } from '@/components/taxes/RetirementPlanProjectedAmount';
import type { RetirementPlanSummary } from '@/types/retirement-plan';

/**
 * Each kind's total for a plan year, one line per kind: what a folded year
 * shows in place of the bars when its plan has no limits. A kind with nothing
 * to match on reads "Not tracked", never a zero.
 */
export function RetirementPlanKindTotals({ summary }: { summary: RetirementPlanSummary }) {
  const t = useTranslations('taxes.retirement');
  return (
    <dl className="space-y-1 text-sm text-gray-700 dark:text-gray-300">
      {summary.kinds.map((kind) => {
        const projected = summary.projection?.kinds.find((k) => k.kindId === kind.kindId);
        return (
          <div key={kind.kindId} className="flex flex-wrap items-baseline justify-between gap-x-3">
            <dt>{kind.name}</dt>
            <dd className="text-right">
              {kind.tracked ? (
                <RetirementPlanAmount
                  value={kind.total}
                  knownValue={kind.knownTotal}
                  missingCurrencies={kind.missingCurrencies}
                  currencyCode={summary.currencyCode}
                />
              ) : (
                t('kinds.notTracked')
              )}
              {projected && projected.projected !== 0 && (
                <span className="block text-xs text-gray-500 dark:text-gray-400" data-testid="kind-projection">
                  {t.rich('kinds.scheduledPlus', {
                    amount: () => (
                      <RetirementPlanProjectedAmount
                        value={projected.projected}
                        knownValue={projected.knownProjected}
                        missingCurrencies={projected.missingCurrencies}
                        currencyCode={summary.currencyCode}
                      />
                    ),
                  })}
                </span>
              )}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}
