'use client';

import { useTranslations } from 'next-intl';
import { SEGMENTED_GROUP_CLASS, segmentClass } from '@/components/ui/segmented-control';
import type { RealizedGainGrouping, RealizedGainPeriod } from '@/lib/realized-gain-groups';

const GROUPINGS: readonly RealizedGainGrouping[] = ['security', 'date'];
const PERIODS: readonly RealizedGainPeriod[] = ['month', 'year'];

const GROUPING_LABEL_KEY: Record<RealizedGainGrouping, string> = {
  security: 'realizedGains.groupBySecurity',
  date: 'realizedGains.groupByDate',
};
const PERIOD_LABEL_KEY: Record<RealizedGainPeriod, string> = {
  month: 'realizedGains.periodMonth',
  year: 'realizedGains.periodYear',
};

interface RealizedGainsGroupingControlProps {
  grouping: RealizedGainGrouping;
  onGroupingChange: (grouping: RealizedGainGrouping) => void;
  /** The period in effect: the reader's pick, or `autoPeriod`. */
  period: RealizedGainPeriod;
  /** The period the sales' span picks, named in the default's tooltip. */
  autoPeriod: RealizedGainPeriod;
  onPeriodChange: (period: RealizedGainPeriod) => void;
}

/**
 * The Realized Gains report's grouping: by security, or by date, and then by
 * month or by year (issue #3097).
 */
export function RealizedGainsGroupingControl({
  grouping,
  onGroupingChange,
  period,
  autoPeriod,
  onPeriodChange,
}: RealizedGainsGroupingControlProps) {
  const t = useTranslations('reports');
  return (
    <div className="flex flex-wrap gap-3 items-center">
      <div
        className={SEGMENTED_GROUP_CLASS}
        role="group"
        aria-label={t('realizedGains.groupByLabel')}
      >
        {GROUPINGS.map((option) => (
          <button
            key={option}
            type="button"
            onClick={() => onGroupingChange(option)}
            aria-pressed={grouping === option}
            className={segmentClass(grouping === option)}
          >
            {t(GROUPING_LABEL_KEY[option])}
          </button>
        ))}
      </div>
      {/* Always drawn so switching the grouping never reflows the row; under
          Security it keeps its space, hidden (`invisible` also takes its
          buttons out of the tab order). */}
      <div
        className={`${SEGMENTED_GROUP_CLASS}${grouping === 'date' ? '' : ' invisible'}`}
        role="group"
        aria-label={t('realizedGains.periodLabel')}
        aria-hidden={grouping === 'date' ? undefined : true}
      >
        {PERIODS.map((option) => (
          <button
            key={option}
            type="button"
            onClick={() => onPeriodChange(option)}
            disabled={grouping !== 'date'}
            aria-pressed={period === option}
            title={
              option === autoPeriod
                ? t('realizedGains.periodAutoTitle')
                : undefined
            }
            className={segmentClass(period === option)}
          >
            {t(PERIOD_LABEL_KEY[option])}
          </button>
        ))}
      </div>
    </div>
  );
}
