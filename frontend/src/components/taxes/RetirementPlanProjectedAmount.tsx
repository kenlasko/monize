'use client';

import { useTranslations } from 'next-intl';
import { RetirementPlanAmount } from '@/components/taxes/RetirementPlanAmount';
import { UnknownAmount } from '@/components/ui/UnknownAmount';

interface RetirementPlanProjectedAmountProps {
  /** The server's figure; null when an occurrence's amount or rate is unknown. */
  value: number | null;
  knownValue: number;
  missingCurrencies: string[];
  currencyCode: string;
}

/**
 * A projected plan figure: the figure, the converted part marked partial when
 * a rate is missing, or unknown with its reason when a scheduled amount
 * itself cannot be worked out (no currency to name).
 */
export function RetirementPlanProjectedAmount(props: RetirementPlanProjectedAmountProps) {
  const t = useTranslations('taxes.retirement');
  if (props.value === null && props.missingCurrencies.length === 0) {
    return <UnknownAmount reasonText={t('projection.unknownAmount')} />;
  }
  return <RetirementPlanAmount {...props} />;
}
