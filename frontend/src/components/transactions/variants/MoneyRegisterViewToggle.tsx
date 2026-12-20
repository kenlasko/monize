'use client';

import { useTranslations } from 'next-intl';
import { SEGMENTED_GROUP_CLASS, segmentClass } from '@/components/ui/segmented-control';
import { useDensityPreference, type DensityView } from '@/store/densityStore';
import { MONEY_VIEW_DENSITY, moneyShowsAllDetails } from './money-register';

/**
 * The Money register's stand-in for the density toggle: Microsoft Money's
 * "Top Line Only" and "All Details" views. It writes the same per-view
 * density preference (Compact and Normal), so switching style keeps a
 * reader's choice meaningful in both directions.
 */
export function MoneyRegisterViewToggle({ view }: { view: DensityView }) {
  const t = useTranslations('transactions');
  const { density, setDensity } = useDensityPreference(view);
  const allDetails = moneyShowsAllDetails(density);
  return (
    <div role="group" aria-label={t('list.moneyView.label')} className={`${SEGMENTED_GROUP_CLASS} flex-shrink-0`}>
      <button
        type="button"
        aria-pressed={!allDetails}
        onClick={() => setDensity(MONEY_VIEW_DENSITY.topLine)}
        className={`${segmentClass(!allDetails)} whitespace-nowrap`}
      >
        {t('list.moneyView.topLineOnly')}
      </button>
      <button
        type="button"
        aria-pressed={allDetails}
        onClick={() => setDensity(MONEY_VIEW_DENSITY.allDetails)}
        className={`${segmentClass(allDetails)} whitespace-nowrap`}
      >
        {t('list.moneyView.allDetails')}
      </button>
    </div>
  );
}
