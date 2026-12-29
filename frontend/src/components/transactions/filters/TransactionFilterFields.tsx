'use client';

import { useTranslations } from 'next-intl';
import { CurrencyInput } from '@/components/ui/CurrencyInput';
import { Input } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import { SEGMENTED_GROUP_CLASS, segmentClass } from '@/components/ui/segmented-control';
import type { TransactionFilters } from '@/hooks/useTransactionFilters';
import { entryDecimalPlaces } from '@/lib/format';
import { formatNumberForEdit } from '@/lib/number-parse';
import { sizesFromSigned, type AmountDirectionFilter, type TriState } from '@/lib/transaction-filters';
import type { Account } from '@/types/account';
import type { TagKeyOp } from '@/types/transaction';

interface FieldsProps {
  filters: TransactionFilters;
}

const SEGMENTS = `${SEGMENTED_GROUP_CLASS} w-full`;
const segment = (on: boolean) =>
  `${segmentClass(on)} min-h-9 flex-1 px-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500`;

const PLAIN = { group: ',', decimal: '.' };

const DIRECTIONS: ReadonlyArray<Exclude<AmountDirectionFilter, 'signed'>> = ['any', 'out', 'in'];

/** How much, and which way. Amounts are sizes, so nobody types a minus sign. */
export function AmountFilterFields({ filters, accounts }: FieldsProps & { accounts: Account[] }) {
  const t = useTranslations('transactions');
  const { filterState: state, patchFilters } = filters;
  const signed = state.amountDirection === 'signed';
  const toNumber = (value: string) => (value === '' ? undefined : Number(value));
  // A coin's amount needs more places than cents.
  const decimalPlaces = Math.max(2, ...accounts.map((a) => entryDecimalPlaces(a.currencyCode)));
  // Plain digits: `String` writes a very small amount as 5e-7.
  const toText = (value: number | undefined) =>
    formatNumberForEdit(value, decimalPlaces, PLAIN).replace(/\.?0+$/, '');
  const setBound = (patch: { amountFrom?: string; amountTo?: string }) => {
    const { amountFrom, amountTo } = { ...state, ...patch };
    // With both bounds gone there is no signed range left to keep.
    const ended = signed && amountFrom === '' && amountTo === '';
    patchFilters({ ...patch, ...(ended ? { amountDirection: 'any' } : {}) });
  };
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
                ...(signed ? sizesFromSigned(state.amountFrom, state.amountTo, direction) : {}),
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
          onChange={(value) => setBound({ amountFrom: toText(value) })}
          decimalPlaces={decimalPlaces}
          placeholder={t('filter.amount.noLimit')}
        />
        <CurrencyInput
          label={t('filter.amount.atMost')}
          allowCalculator={false}
          allowNegative={signed}
          value={toNumber(state.amountTo)}
          onChange={(value) => setBound({ amountTo: toText(value) })}
          decimalPlaces={decimalPlaces}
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
