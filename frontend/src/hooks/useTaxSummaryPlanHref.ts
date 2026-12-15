import { useCallback, useEffect, useMemo, useState } from 'react';
import { accountsApi } from '@/lib/accounts';
import { isInvestmentBrokerageAccount } from '@/lib/account-utils';
import { createLogger } from '@/lib/logger';
import { kindRegisterHref } from '@/lib/retirement-plan-register';
import { retirementPlansApi } from '@/lib/retirement-plans';
import type { TaxSummaryPlan } from '@/types/built-in-reports';
import type { RetirementPlan } from '@/types/retirement-plan';

const logger = createLogger('useTaxSummaryPlanHref');

interface Loaded {
  plans: RetirementPlan[];
  brokerageIds: ReadonlySet<string>;
}

/**
 * The register a plan node of the Tax Summary opens. The plans and accounts it
 * needs are fetched only once `enabled` (the report has a plan node), and a
 * failure only leaves the rows as plain rows: the report never waits on this.
 * The returned function gives `null` until the data is in, or when the plan or
 * its kind has since gone.
 */
export function useTaxSummaryPlanHref(enabled: boolean): (node: TaxSummaryPlan) => string | null {
  const [loaded, setLoaded] = useState<Loaded | null>(null);

  useEffect(() => {
    if (!enabled) return;
    let current = true;
    Promise.all([retirementPlansApi.list(), accountsApi.getAll(true)])
      .then(([plans, accounts]) => {
        if (!current) return;
        setLoaded({
          plans,
          brokerageIds: new Set(accounts.filter(isInvestmentBrokerageAccount).map((account) => account.id)),
        });
      })
      .catch((error: unknown) => {
        if (current) logger.error('Could not load the plans behind the Tax Summary', error);
      });
    return () => {
      current = false;
    };
  }, [enabled]);

  const plansById = useMemo(() => new Map((loaded?.plans ?? []).map((plan) => [plan.id, plan])), [loaded]);

  return useCallback(
    (node: TaxSummaryPlan) => {
      const plan = plansById.get(node.planId);
      const kind = plan?.kinds.find((candidate) => candidate.id === node.kindId);
      if (!plan || !kind || !loaded) return null;
      return kindRegisterHref(plan, node, kind, loaded.brokerageIds);
    },
    [plansById, loaded],
  );
}
