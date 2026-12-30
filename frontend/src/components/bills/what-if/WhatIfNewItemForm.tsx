'use client';

import { useMemo, useState, type FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import { AccountSelect } from '@/components/accounts/shared/AccountSelect';
import { useFrequencyLabel } from '@/components/scheduled-transactions/useFrequencyLabel';
import { Combobox } from '@/components/ui/Combobox';
import { CurrencyInput } from '@/components/ui/CurrencyInput';
import { DateInput } from '@/components/ui/DateInput';
import { FormActions } from '@/components/ui/FormActions';
import { Input } from '@/components/ui/Input';
import { NumericInput } from '@/components/ui/NumericInput';
import { segmentClass, SEGMENTED_GROUP_CLASS } from '@/components/ui/segmented-control';
import { Select } from '@/components/ui/Select';
import { useFinancialToday } from '@/hooks/useFinancialToday';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import type { AccountSelectOption } from '@/lib/account-utils';
import { buildCategoryPickerOptions } from '@/lib/categoryUtils';
import { newClientId } from '@/lib/client-id';
import { entryDecimalPlaces, getCurrencySymbol, roundToEntryPlaces } from '@/lib/format';
import {
  emptyNewItem,
  newItemEntryFrom,
  newItemFrom,
  WHAT_IF_MAX_NAME,
  WHAT_IF_MAX_PAYMENTS,
  type NewItemEntry,
} from '@/lib/what-if/entry';
import { isWhatIfFrequency, type WhatIfChange, type WhatIfNewItem } from '@/lib/what-if/plan';
import type { Account } from '@/types/account';
import type { Category } from '@/types/category';
import { FREQUENCY_VALUES, type FrequencyType } from '@/types/scheduled-transaction';
import { WHAT_IF_FORM_GRID, WhatIfFormProblem } from './WhatIfFormParts';

const TYPES: readonly NewItemEntry['type'][] = ['bill', 'deposit', 'transfer'];

interface WhatIfNewItemFormProps {
  accountOptions: AccountSelectOption[];
  accountsById: ReadonlyMap<string, Account>;
  categories: Category[];
  plan: readonly WhatIfChange[];
  editing?: WhatIfNewItem;
  onDraft: (change: WhatIfChange | null) => void;
  onSubmit: (change: WhatIfChange) => void;
  onCancel: () => void;
}

/** "Add something new": a bill, deposit or transfer that does not exist. */
export function WhatIfNewItemForm({
  accountOptions,
  accountsById,
  categories,
  plan,
  editing,
  onDraft,
  onSubmit,
  onCancel,
}: WhatIfNewItemFormProps) {
  const t = useTranslations('bills.whatIf');
  const today = useFinancialToday();
  const { defaultCurrency } = useNumberFormat();
  const frequencyLabel = useFrequencyLabel();
  const [id] = useState(() => editing?.id ?? newClientId());
  const [entry, setEntry] = useState<NewItemEntry>(() =>
    editing ? newItemEntryFrom(editing, categories) : emptyNewItem(today),
  );
  const [showProblem, setShowProblem] = useState(false);

  const resultOf = (of: NewItemEntry) => newItemFrom(of, plan, { id, enabled: true, today });
  const update = (patch: Partial<NewItemEntry>) => {
    const next = { ...entry, ...patch };
    setEntry(next);
    setShowProblem(false);
    onDraft(resultOf(next).change);
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const { change } = resultOf(entry);
    if (change) onSubmit(change);
    else setShowProblem(true);
  };

  const transfer = entry.type === 'transfer';
  const categoryOptions = useMemo(
    () =>
      buildCategoryPickerOptions(categories, transfer ? 'transfer' : 'category', (category, label) => ({
        value: category.id,
        label,
      })),
    [categories, transfer],
  );
  const currencyOf = (accountId: string) => accountsById.get(accountId)?.currencyCode ?? defaultCurrency;
  const currency = currencyOf(entry.accountId);
  const pickAccount: AccountSelectOption[] = [
    { value: '', label: t('fields.accountPlaceholder') },
    ...accountOptions,
  ];
  const { problem } = resultOf(entry);

  return (
    <form onSubmit={submit} noValidate className="space-y-4" aria-label={t('actions.addNew')}>
      <div className={SEGMENTED_GROUP_CLASS} role="group" aria-label={t('fields.type')}>
        {TYPES.map((type) => (
          <button
            key={type}
            type="button"
            aria-pressed={entry.type === type}
            // A transfer takes Transfer categories and the others do not.
            onClick={() =>
              update({ type, ...((type === 'transfer') !== transfer && { categoryId: '', transferAccountId: '' }) })
            }
            className={segmentClass(entry.type === type)}
          >
            {t(`type.${type}`)}
          </button>
        ))}
      </div>
      <div className={WHAT_IF_FORM_GRID}>
        <Input
          label={t('fields.name')}
          value={entry.name}
          maxLength={WHAT_IF_MAX_NAME}
          onChange={(e) => update({ name: e.target.value })}
        />
        <CurrencyInput
          label={t('fields.amount')}
          prefix={getCurrencySymbol(currency)}
          decimalPlaces={entryDecimalPlaces(currency)}
          allowNegative={false}
          value={entry.amount}
          onChange={(amount) => update({ amount })}
        />
        <AccountSelect
          label={t(transfer ? 'fields.fromAccount' : 'fields.account')}
          value={entry.accountId}
          onChange={(e) =>
            update({
              accountId: e.target.value,
              // 0.0051 of a coin is no amount of dollars.
              amount: entry.amount && roundToEntryPlaces(entry.amount, currencyOf(e.target.value)),
            })
          }
          options={pickAccount}
        />
        {transfer && (
          <AccountSelect
            label={t('fields.toAccount')}
            value={entry.transferAccountId}
            onChange={(e) => update({ transferAccountId: e.target.value })}
            options={pickAccount.filter((o) => o.value === '' || o.value !== entry.accountId)}
          />
        )}
        <Select
          label={t('fields.frequency')}
          value={entry.frequency}
          onChange={(e) => update({ frequency: e.target.value as FrequencyType })}
          options={FREQUENCY_VALUES.filter(isWhatIfFrequency).map((frequency) => ({
            value: frequency,
            label: frequencyLabel({ frequency }),
          }))}
        />
        <DateInput
          label={t(entry.frequency === 'ONCE' ? 'fields.date' : 'fields.startDate')}
          value={entry.date}
          onDateChange={(date) => update({ date })}
          onChange={(e) => update({ date: e.target.value })}
        />
        {entry.frequency !== 'ONCE' && (
          <NumericInput
            label={t('fields.payments')}
            placeholder={t('fields.paymentsPlaceholder')}
            value={entry.payments}
            onChange={(payments) => update({ payments })}
            decimalPlaces={0}
            max={WHAT_IF_MAX_PAYMENTS}
          />
        )}
        <Combobox
          label={t('fields.category')}
          placeholder={t('fields.categoryPlaceholder')}
          options={categoryOptions}
          value={entry.categoryId}
          onChange={(categoryId) => update({ categoryId })}
        />
      </div>
      {showProblem && problem && <WhatIfFormProblem problem={problem} />}
      <FormActions
        onCancel={onCancel}
        submitLabel={t(editing ? 'actions.save' : 'actions.add')}
        fillOnPhone
      />
    </form>
  );
}
