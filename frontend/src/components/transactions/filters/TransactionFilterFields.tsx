'use client';

import { useTranslations } from 'next-intl';
import { ReversedRange } from '@/components/filters/ReversedRange';
import { CurrencyInput } from '@/components/ui/CurrencyInput';
import { Input } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import { ACCOUNT_SEGMENTS_CLASS, accountSegmentClass } from '@/components/accounts/shared/AccountFacetSegments';
import type { TransactionFilters } from '@/hooks/useTransactionFilters';
import { MONEY_SCALE } from '@/lib/format';
import {
  amountFilterText,
  isReversedAmountRange,
  sizesFromSigned,
  type AmountDirectionFilter,
  type TriState,
} from '@/lib/transaction-filters';
import type { TagKeyOp } from '@/types/transaction';

interface FieldsProps {
  filters: TransactionFilters;
}

const DIRECTIONS: ReadonlyArray<Exclude<AmountDirectionFilter, 'signed'>> = ['any', 'out', 'in'];

/** How much, and which way. Amounts are sizes, so nobody types a minus sign. */
export function AmountFilterFields({ filters }: FieldsProps) {
  const t = useTranslations('transactions');
  const tc = useTranslations('common');
  const { filterState: state, patchFilters } = filters;
  const signed = state.amountDirection === 'signed';
  const toNumber = (value: string) => (value === '' ? undefined : Number(value));
  const setBound = (patch: { amountFrom?: string; amountTo?: string }) => {
    const { amountFrom, amountTo } = { ...state, ...patch };
    // With both bounds gone there is no signed range left to keep.
    const ended = signed && amountFrom === '' && amountTo === '';
    patchFilters({ ...patch, ...(ended ? { amountDirection: 'any' } : {}) });
  };
  return (
    <div className="space-y-3">
      <div role="group" aria-label={t('filter.amount.direction')} className={ACCOUNT_SEGMENTS_CLASS}>
        {DIRECTIONS.map((direction) => (
          <button
            key={direction}
            type="button"
            aria-pressed={state.amountDirection === direction}
            onClick={() =>
              patchFilters({
                amountDirection: direction,
                ...(signed ? sizesFromSigned(state.amountFrom, state.amountTo, direction) : {}),
              })
            }
            className={accountSegmentClass(state.amountDirection === direction)}
          >
            {direction === 'any' ? tc('filters.any') : t(`filter.amount.${direction}`)}
          </button>
        ))}
      </div>
      <div
        className="grid grid-cols-2 gap-3"
        // A size has no sign, so the one typed is the direction it stands for.
        onKeyDown={(event) => {
          if (event.key !== '-' || signed) return;
          event.preventDefault();
          patchFilters({ amountDirection: 'out' });
        }}
      >
        <CurrencyInput
          label={t('filter.amount.atLeast')}
          allowCalculator={false}
          allowNegative={signed}
          value={toNumber(state.amountFrom)}
          onChange={(value) => setBound({ amountFrom: amountFilterText(value) })}
          decimalPlaces={MONEY_SCALE}
          minDecimalPlaces={2}
          placeholder={t('filter.amount.noLimit')}
        />
        <CurrencyInput
          label={t('filter.amount.atMost')}
          allowCalculator={false}
          allowNegative={signed}
          value={toNumber(state.amountTo)}
          onChange={(value) => setBound({ amountTo: amountFilterText(value) })}
          decimalPlaces={MONEY_SCALE}
          minDecimalPlaces={2}
          placeholder={t('filter.amount.noLimit')}
        />
      </div>
      {isReversedAmountRange(state) && (
        <ReversedRange
          message={t('filter.amount.reversed')}
          onSwap={() => patchFilters({ amountFrom: state.amountTo, amountTo: state.amountFrom })}
        />
      )}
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
  const tc = useTranslations('common');
  const { filterState: state, patchFilters } = filters;
  const needsTerm = state.tagKeyOp === 'contains' || state.tagKeyOp === 'notContains';
  return (
    <div className="space-y-3">
      <p className="text-xs text-gray-600 dark:text-gray-300">{t('filter.tagKeyHint')}</p>
      <Select
        label={t('filter.fields.tagKey')}
        value={state.tagKey}
        onChange={(e) => patchFilters({ tagKey: e.target.value })}
        options={[
          { value: '', label: tc('filters.any') },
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
    <div role="group" aria-label={t('filter.names.attachments')} className={ACCOUNT_SEGMENTS_CLASS}>
      {ATTACHMENT_CHOICES.map(({ value, labelKey }) => (
        <button
          key={value || 'any'}
          type="button"
          aria-pressed={state.hasAttachments === value}
          onClick={() => patchFilters({ hasAttachments: value })}
          className={accountSegmentClass(state.hasAttachments === value)}
        >
          {t(labelKey)}
        </button>
      ))}
    </div>
  );
}
