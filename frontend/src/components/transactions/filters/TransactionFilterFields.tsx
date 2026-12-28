'use client';

import { useTranslations } from 'next-intl';
import { HOVER_ROW_ON_CARD } from '@/components/ui/Card';
import { CurrencyInput } from '@/components/ui/CurrencyInput';
import { DateInput } from '@/components/ui/DateInput';
import { Input } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import { SEGMENTED_GROUP_CLASS, segmentClass } from '@/components/ui/segmented-control';
import type { TransactionFilters } from '@/hooks/useTransactionFilters';
import { TIME_PERIOD_OPTIONS } from '@/lib/time-periods';
import type { AmountDirectionFilter, TriState } from '@/lib/transaction-filters';
import type { TagKeyOp } from '@/types/transaction';

interface FieldsProps {
  filters: TransactionFilters;
}

const SEGMENTS = `${SEGMENTED_GROUP_CLASS} w-full`;
const segment = (on: boolean) =>
  `${segmentClass(on)} min-h-9 flex-1 px-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500`;

/** A named period, or a range of the reader's own. A period follows the calendar. */
export function DateFilterFields({ filters }: FieldsProps) {
  const t = useTranslations('transactions');
  const { filterState: state, patchFilters } = filters;
  // "Select period" and "Custom" say nothing here: no button pressed is a
  // range of the reader's own, and All Dates is no date filter.
  const periods = TIME_PERIOD_OPTIONS.filter((o) => o.value !== '' && o.value !== 'custom');
  const isPressed = (period: string) =>
    period === 'all_dates'
      ? !state.startDate && !state.endDate
      : state.timePeriod === period;
  const setDate = (name: 'startDate' | 'endDate', value: string) =>
    patchFilters({ [name]: value, timePeriod: 'custom' });
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-2">
        {periods.map(({ value, labelKey }) => (
          <button
            key={value}
            type="button"
            aria-pressed={isPressed(value)}
            onClick={() =>
              patchFilters({
                timePeriod: value === 'all_dates' ? '' : value,
                startDate: '',
                endDate: '',
              })
            }
            className={`min-h-11 rounded-md border px-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 sm:min-h-9 ${
              isPressed(value)
                ? 'border-blue-600 bg-blue-50 font-medium text-blue-800 dark:border-blue-400 dark:bg-blue-900/30 dark:text-blue-200'
                : `border-gray-300 text-gray-700 dark:border-gray-600 dark:text-gray-200 ${HOVER_ROW_ON_CARD}`
            }`}
          >
            {t(labelKey)}
          </button>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-3">
        <DateInput
          label={t('filter.fields.startDate')}
          value={state.startDate}
          onDateChange={(date) => setDate('startDate', date)}
          onChange={(e) => setDate('startDate', e.target.value)}
        />
        <DateInput
          label={t('filter.fields.endDate')}
          value={state.endDate}
          onDateChange={(date) => setDate('endDate', date)}
          onChange={(e) => setDate('endDate', e.target.value)}
        />
      </div>
    </div>
  );
}

const DIRECTIONS: ReadonlyArray<Exclude<AmountDirectionFilter, 'signed'>> = ['any', 'out', 'in'];

/** How much, and which way. Amounts are sizes, so nobody types a minus sign. */
export function AmountFilterFields({ filters }: FieldsProps) {
  const t = useTranslations('transactions');
  const { filterState: state, patchFilters } = filters;
  const signed = state.amountDirection === 'signed';
  const toNumber = (value: string) => (value === '' ? undefined : Number(value));
  const toText = (value: number | undefined) => (value === undefined ? '' : String(value));
  // A size has no sign, so a signed bound below zero does not carry over.
  const asSize = (value: string) => (Number(value) < 0 ? '' : value);
  return (
    <div className="space-y-3">
      <div role="group" aria-label={t('filter.amount.direction')} className={SEGMENTS}>
        {DIRECTIONS.map((direction) => (
          <button
            key={direction}
            type="button"
            aria-pressed={state.amountDirection === direction}
            onClick={() =>
              patchFilters({
                amountDirection: direction,
                ...(signed
                  ? { amountFrom: asSize(state.amountFrom), amountTo: asSize(state.amountTo) }
                  : {}),
              })
            }
            className={segment(state.amountDirection === direction)}
          >
            {t(`filter.amount.${direction}`)}
          </button>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-3">
        <CurrencyInput
          label={t('filter.amount.atLeast')}
          allowCalculator={false}
          allowNegative={signed}
          value={toNumber(state.amountFrom)}
          onChange={(value) => patchFilters({ amountFrom: toText(value) })}
          placeholder={t('filter.amount.noLimit')}
        />
        <CurrencyInput
          label={t('filter.amount.atMost')}
          allowCalculator={false}
          allowNegative={signed}
          value={toNumber(state.amountTo)}
          onChange={(value) => patchFilters({ amountTo: toText(value) })}
          placeholder={t('filter.amount.noLimit')}
        />
      </div>
      <p className="text-xs text-gray-600 dark:text-gray-300">
        {t(signed ? 'filter.amount.signedHint' : 'filter.amount.hint')}
      </p>
    </div>
  );
}

const TAG_KEY_OPS: readonly TagKeyOp[] = ['hasValue', 'noValue', 'contains', 'notContains'];

/** A KEY:VALUE tag's key, a condition on its value, and the term it looks for. */
export function TagKeyFilterFields({ filters, tagKeys }: FieldsProps & { tagKeys: string[] }) {
  const t = useTranslations('transactions');
  const { filterState: state, patchFilters } = filters;
  const needsTerm = state.tagKeyOp === 'contains' || state.tagKeyOp === 'notContains';
  return (
    <div className="space-y-3">
      <Select
        label={t('filter.fields.tagKey')}
        value={state.tagKey}
        onChange={(e) => patchFilters({ tagKey: e.target.value })}
        options={[
          { value: '', label: t('filter.tagKeyNone') },
          ...tagKeys.map((key) => ({ value: key, label: key })),
        ]}
      />
      <Select
        label={t('filter.fields.tagKeyOp')}
        value={state.tagKeyOp}
        disabled={!state.tagKey}
        onChange={(e) => patchFilters({ tagKeyOp: e.target.value as TagKeyOp })}
        options={TAG_KEY_OPS.map((op) => ({ value: op, label: t(`filter.tagKeyOps.${op}`) }))}
      />
      {needsTerm && (
        <Input
          label={t('filter.fields.tagKeyValue')}
          value={state.tagKeyValue}
          disabled={!state.tagKey}
          placeholder={t('filter.placeholders.tagKeyValue')}
          onChange={(e) => patchFilters({ tagKeyValue: e.target.value })}
        />
      )}
    </div>
  );
}

const ATTACHMENT_CHOICES: ReadonlyArray<{ value: TriState; labelKey: string }> = [
  { value: '', labelKey: 'filter.hasAttachmentsOptions.any' },
  { value: 'yes', labelKey: 'filter.hasAttachmentsOptions.yes' },
  { value: 'no', labelKey: 'filter.hasAttachmentsOptions.no' },
];

export function AttachmentFilterFields({ filters }: FieldsProps) {
  const t = useTranslations('transactions');
  const { filterState: state, patchFilters } = filters;
  return (
    <div role="group" aria-label={t('filter.names.attachments')} className={SEGMENTS}>
      {ATTACHMENT_CHOICES.map(({ value, labelKey }) => (
        <button
          key={value || 'any'}
          type="button"
          aria-pressed={state.hasAttachments === value}
          onClick={() => patchFilters({ hasAttachments: value })}
          className={segment(state.hasAttachments === value)}
        >
          {t(labelKey)}
        </button>
      ))}
    </div>
  );
}
