'use client';

import { useTranslations } from 'next-intl';
import { SEGMENTED_GROUP_CLASS, segmentClass } from '@/components/ui/segmented-control';
import { ACCOUNT_GROUP_BY_VALUES, type AccountGroupBy } from './account-grouping';

interface AccountGroupBySelectorProps {
  value: AccountGroupBy;
  onChange: (value: AccountGroupBy) => void;
}

/**
 * The Type / Institution switch that decides what the Accounts list's group
 * headers are. The same segmented pill as the list's status filter; it shares
 * its line with the density toggle, so it keeps its own width on a phone.
 */
export function AccountGroupBySelector({ value, onChange }: AccountGroupBySelectorProps) {
  const t = useTranslations('accounts');
  const labels: Record<AccountGroupBy, string> = {
    type: t('list.groupBy.type'),
    institution: t('list.groupBy.institution'),
  };
  return (
    <div role="group" aria-label={t('list.groupBy.label')} className={SEGMENTED_GROUP_CLASS}>
      {ACCOUNT_GROUP_BY_VALUES.map((option) => (
        <button
          key={option}
          type="button"
          onClick={() => onChange(option)}
          aria-pressed={value === option}
          className={segmentClass(value === option)}
        >
          {labels[option]}
        </button>
      ))}
    </div>
  );
}
