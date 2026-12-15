'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { RetirementPlanAmount } from '@/components/taxes/RetirementPlanAmount';
import { RetirementPlanMissingRates } from '@/components/taxes/RetirementPlanMissingRates';
import { Button } from '@/components/ui/Button';
import { unmatchedTransfersHref } from '@/lib/retirement-plan-register';
import type { RetirementPlan, RetirementPlanSummary } from '@/types/retirement-plan';

interface RetirementPlanUnmatchedTransfersProps {
  plan: RetirementPlan;
  summary: RetirementPlanSummary;
  /** The brokerage accounts, which the register has no rows for. */
  brokerageIds: ReadonlySet<string>;
  onEditPlan: () => void;
}

/** Transfers into the plan that no kind matched: reported, never counted. */
export function RetirementPlanUnmatchedTransfers({
  plan,
  summary,
  brokerageIds,
  onEditPlan,
}: RetirementPlanUnmatchedTransfersProps) {
  const t = useTranslations('taxes.retirement');
  const unmatched = summary.unmatchedTransfersIn;
  if (unmatched.count === 0) return null;
  const href = unmatchedTransfersHref(plan, summary.window, brokerageIds);
  return (
    <div
      className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-900/20 dark:text-amber-200"
      data-testid="unmatched-transfers"
    >
      <h3 className="font-semibold">{t('unmatched.heading')}</h3>
      <p className="mt-1">
        {t.rich('unmatched.summary', {
          count: unmatched.count,
          amount: () => (
            <RetirementPlanAmount
              value={unmatched.total}
              knownValue={unmatched.knownTotal}
              missingCurrencies={unmatched.missingCurrencies}
              currencyCode={summary.currencyCode}
            />
          ),
        })}
      </p>
      <p className="mt-1">{t('unmatched.help')}</p>
      <RetirementPlanMissingRates currencies={unmatched.missingCurrencies} currencyCode={summary.currencyCode} />
      <div className="mt-2 flex flex-wrap items-center gap-3">
        {href && (
          <Link href={href} className="rounded underline hover:no-underline">
            {t('unmatched.viewRegister')}
          </Link>
        )}
        <Button variant="outline" size="sm" className="w-full sm:w-auto" onClick={onEditPlan}>
          {t('kinds.editPlan')}
        </Button>
      </div>
    </div>
  );
}
