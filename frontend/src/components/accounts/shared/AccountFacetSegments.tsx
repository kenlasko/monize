'use client';

import { useTranslations } from 'next-intl';
import { SEGMENTED_GROUP_CLASS, segmentClass } from '@/components/ui/segmented-control';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import type { AccountStatusFilter } from '@/lib/account-scope';
import type { TriState } from '@/lib/transaction-filters';
import { cn } from '@/lib/utils';

/** The segmented control's look where it narrows accounts, filling its line. */
export const ACCOUNT_SEGMENTS_CLASS = `${SEGMENTED_GROUP_CLASS} w-full`;
export const accountSegmentClass = (on: boolean) =>
  `${segmentClass(on)} min-h-11 flex-1 px-1.5! sm:min-h-9 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500`;

const STATUS_CHOICES: ReadonlyArray<{ value: AccountStatusFilter; labelKey: string }> = [
  { value: '', labelKey: 'filter.accounts.allCount' },
  { value: 'active', labelKey: 'filter.accounts.activeCount' },
  { value: 'closed', labelKey: 'filter.accounts.closedCount' },
];

const TAX_CHOICES: ReadonlyArray<{ value: TriState; labelKey: string }> = [
  { value: '', labelKey: 'filter.accountRules.taxAny' },
  { value: 'yes', labelKey: 'filter.accountRules.taxAdvantaged' },
  { value: 'no', labelKey: 'filter.accountRules.taxable' },
];

interface FacetSegmentsProps<V extends string> {
  value: V;
  /** Called for another value only: the one that is on is no change. */
  onChange: (value: V) => void;
  /** How many accounts a choice leaves, the other criteria staying as they are. */
  countOf: (value: V) => number;
  /** The id of the text that names the group, where one is on screen. */
  labelledBy?: string;
  /** For a narrow menu: a choice that does not fit beside the others takes a line below them. */
  wrap?: boolean;
}

/** Open or closed accounts, or both. */
export function AccountStatusSegments({
  value,
  onChange,
  countOf,
  labelledBy,
  wrap,
}: FacetSegmentsProps<AccountStatusFilter>) {
  const t = useTranslations('transactions');
  const { formatNumber } = useNumberFormat();
  return (
    <div
      role="group"
      aria-labelledby={labelledBy}
      aria-label={labelledBy ? undefined : t('filter.accountRules.status')}
      className={cn(ACCOUNT_SEGMENTS_CLASS, wrap && 'flex-wrap')}
    >
      {STATUS_CHOICES.map((choice) => (
        <button
          key={choice.value || 'all'}
          type="button"
          aria-pressed={value === choice.value}
          onClick={() => {
            if (value !== choice.value) onChange(choice.value);
          }}
          className={cn(accountSegmentClass(value === choice.value), wrap && 'flex-auto!')}
        >
          {t(choice.labelKey, { count: formatNumber(countOf(choice.value), 0) })}
        </button>
      ))}
    </div>
  );
}

/** Tax-advantaged or taxable accounts, or both. */
export function AccountTaxSegments({
  value,
  onChange,
  countOf,
  labelledBy,
  wrap,
}: FacetSegmentsProps<TriState>) {
  const t = useTranslations('transactions');
  const { formatNumber } = useNumberFormat();
  return (
    <div
      role="group"
      aria-labelledby={labelledBy}
      aria-label={labelledBy ? undefined : t('filter.accountRules.tax')}
      className={cn(ACCOUNT_SEGMENTS_CLASS, wrap && 'flex-wrap')}
    >
      {TAX_CHOICES.map((choice) => (
        <button
          key={choice.value || 'any'}
          type="button"
          aria-pressed={value === choice.value}
          onClick={() => {
            if (value !== choice.value) onChange(choice.value);
          }}
          // As wide as its words ask: in equal thirds the long one breaks over three lines.
          className={cn(accountSegmentClass(value === choice.value), 'flex-auto!')}
        >
          {t('filter.accountRules.withCount', {
            label: t(choice.labelKey),
            count: formatNumber(countOf(choice.value), 0),
          })}
        </button>
      ))}
    </div>
  );
}
