'use client';

import { useState, type FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import { useFrequencyLabel } from '@/components/scheduled-transactions/useFrequencyLabel';
import { CurrencyInput } from '@/components/ui/CurrencyInput';
import { DateInput } from '@/components/ui/DateInput';
import { FormActions } from '@/components/ui/FormActions';
import { NumericInput } from '@/components/ui/NumericInput';
import { segmentClass, SEGMENTED_GROUP_CLASS } from '@/components/ui/segmented-control';
import { Select } from '@/components/ui/Select';
import { useDateFormat } from '@/hooks/useDateFormat';
import { useFinancialToday } from '@/hooks/useFinancialToday';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import { newClientId } from '@/lib/client-id';
import { entryDecimalPlaces, getCurrencySymbol } from '@/lib/format';
import {
  amountNow,
  billChangeFrom,
  billEntryFrom,
  comesIn,
  coveredPayments,
  directionUnknown,
  emptyBillEntry,
  paymentsOf,
  settlementCurrency,
  startingPayments,
  withEntry,
  type BillEntry,
  type WhatIfScope,
} from '@/lib/what-if/entry';
import {
  isWhatIfFrequency,
  WHAT_IF_MAX_SHIFT_DAYS,
  WHAT_IF_MAX_SLOTS,
  type WhatIfChange,
  type WhatIfOccurrenceChange,
  type WhatIfScheduleChange,
} from '@/lib/what-if/plan';
import type { Account } from '@/types/account';
import { FREQUENCY_VALUES, type FrequencyType, type ScheduledTransaction } from '@/types/scheduled-transaction';
import type { WhatIfChangeText } from './useWhatIfText';
import { WHAT_IF_FORM_GRID, WhatIfFormProblem } from './WhatIfFormParts';

const SCOPES: readonly WhatIfScope[] = ['one', 'several', 'onwards'];

interface WhatIfBillFormProps {
  /** The bills that can be changed: active, and paid from an open account. */
  schedules: readonly ScheduledTransaction[];
  accountsById: ReadonlyMap<string, Account>;
  plan: readonly WhatIfChange[];
  /** The change being edited, or absent for a new one. */
  editing?: WhatIfOccurrenceChange | WhatIfScheduleChange;
  describe: (change: WhatIfChange) => WhatIfChangeText;
  /** The change as typed so far, for the chart; `null` while it says nothing. */
  onDraft: (change: WhatIfChange | null) => void;
  onSubmit: (change: WhatIfChange) => void;
  onCancel: () => void;
}

/** "Change a bill": which payments of which bill, and what becomes of them. */
export function WhatIfBillForm({
  schedules,
  accountsById,
  plan,
  editing,
  describe,
  onDraft,
  onSubmit,
  onCancel,
}: WhatIfBillFormProps) {
  const t = useTranslations('bills.whatIf');
  const today = useFinancialToday();
  const { formatDate } = useDateFormat();
  const { formatCurrency } = useNumberFormat();
  const frequencyLabel = useFrequencyLabel();
  const [id] = useState(() => editing?.id ?? newClientId());
  const paymentsFor = (scheduleId: string, edited = true) => {
    const schedule = schedules.find((s) => s.id === scheduleId);
    const others = plan.filter((change) => change.id !== id);
    return { schedule, payments: schedule ? paymentsOf(schedule, accountsById, others, { edited }) : [] };
  };
  const [entry, setEntry] = useState<BillEntry>(() =>
    editing ? billEntryFrom(editing, paymentsFor(editing.scheduleId).payments) : emptyBillEntry(undefined),
  );
  const [showProblem, setShowProblem] = useState(false);

  const resultOf = (of: BillEntry) => {
    const { schedule, payments } = paymentsFor(of.scheduleId, of.scope !== 'onwards');
    return billChangeFrom(of, schedule, payments, plan, { id, enabled: true, today });
  };
  const update = (patch: Partial<BillEntry>) => {
    const next = withEntry(entry, patch);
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

  const { schedule, payments } = paymentsFor(entry.scheduleId);
  // What the change replaces: for good, the bill's own amount and days.
  const covered = coveredPayments(
    entry,
    entry.scope === 'onwards' ? paymentsFor(entry.scheduleId, false).payments : payments,
  );
  const replaced = covered.length > 0 ? covered : payments.filter((p) => p.slotDate === entry.slot);
  const [first] = replaced;
  const now = amountNow(replaced);
  const varies = replaced.some((p) => p.amount !== first.amount);
  const currency = schedule ? settlementCurrency(schedule, accountsById) : undefined;
  const oneTime = schedule?.frequency === 'ONCE';
  // Shares moved with no cash: there is no amount to try.
  const asksDirection = schedule !== undefined && directionUnknown(schedule, first);
  const cashless = schedule?.isInvestment === true && first?.amount === 0;
  const frequencies = FREQUENCY_VALUES.filter(
    (f) => f === schedule?.frequency || (isWhatIfFrequency(f) && f !== 'ONCE'),
  );
  const { problem, clash } = resultOf(entry);

  return (
    <form onSubmit={submit} noValidate className="space-y-4" aria-label={t('actions.changeBill')}>
      <div className={WHAT_IF_FORM_GRID}>
        <Select
          label={t('fields.bill')}
          value={entry.scheduleId}
          onChange={(e) => {
            const chosen = paymentsFor(e.target.value);
            const once = chosen.schedule?.frequency === 'ONCE';
            update({
              ...emptyBillEntry(chosen.schedule, chosen.payments[0]?.slotDate),
              scope: once ? 'one' : entry.scope,
            });
          }}
          options={[
            { value: '', label: t('fields.billPlaceholder') },
            ...schedules.map((s) => ({ value: s.id, label: s.name })),
          ]}
        />
        {schedule && (
          <Select
            label={t(entry.scope === 'one' ? 'fields.payment' : 'fields.firstPayment')}
            value={entry.slot}
            onChange={(e) => update({ slot: e.target.value, amount: null, date: null })}
            options={startingPayments(payments, entry.slot).map((p) => ({
              value: p.slotDate,
              label:
                p.amount === null
                  ? formatDate(p.date)
                  : t('fields.paymentOption', {
                      date: formatDate(p.date),
                      amount: formatCurrency(Math.abs(p.amount), currency),
                    }),
            }))}
          />
        )}
      </div>

      {schedule && (
        <>
          <div className="flex flex-wrap items-center gap-3">
            {!oneTime && (
              <div className={SEGMENTED_GROUP_CLASS} role="group" aria-label={t('fields.scope')}>
                {SCOPES.map((scope) => (
                  <button
                    key={scope}
                    type="button"
                    aria-pressed={entry.scope === scope}
                    onClick={() => update({ scope, date: null, days: undefined, frequency: null })}
                    className={segmentClass(entry.scope === scope)}
                  >
                    {t(`scope.${scope}`)}
                  </button>
                ))}
              </div>
            )}
            {asksDirection && !cashless && !entry.drop && (
              <div className={SEGMENTED_GROUP_CLASS} role="group" aria-label={t('fields.direction')}>
                {[false, true].map((incoming) => (
                  <button
                    key={String(incoming)}
                    type="button"
                    aria-pressed={comesIn(schedule, first, entry.incoming) === incoming}
                    onClick={() => update({ incoming })}
                    className={segmentClass(comesIn(schedule, first, entry.incoming) === incoming)}
                  >
                    {t(incoming ? 'type.deposit' : 'type.bill')}
                  </button>
                ))}
              </div>
            )}
            <label className="inline-flex items-center gap-2 text-sm text-gray-700 dark:text-gray-300">
              <input
                type="checkbox"
                checked={entry.drop}
                onChange={(e) => update({ drop: e.target.checked })}
                className="h-4 w-4 rounded border-gray-300 text-blue-600 focus-visible:ring-blue-500 dark:border-gray-600"
              />
              {t(`drop.${entry.scope}`)}
            </label>
          </div>

          {(entry.scope === 'several' || !entry.drop) && (
            <div className={WHAT_IF_FORM_GRID}>
              {entry.scope === 'several' && (
                <>
                  <NumericInput
                    label={t('fields.howMany')}
                    value={entry.count}
                    onChange={(count) => update({ count })}
                    decimalPlaces={0}
                    min={1}
                    max={WHAT_IF_MAX_SLOTS}
                  />
                  <Select
                    label={t('fields.unit')}
                    value={entry.unit}
                    onChange={(e) => update({ unit: e.target.value as BillEntry['unit'] })}
                    options={[
                      { value: 'payments', label: t('fields.unitPayments') },
                      { value: 'months', label: t('fields.unitMonths') },
                    ]}
                  />
                </>
              )}
              {!entry.drop && !cashless && (
                <CurrencyInput
                  label={t('fields.newAmount')}
                  prefix={getCurrencySymbol(currency ?? schedule.currencyCode)}
                  decimalPlaces={entryDecimalPlaces(currency ?? schedule.currencyCode)}
                  allowNegative={false}
                  value={entry.amount !== null ? entry.amount.value : now === null ? undefined : Math.abs(now)}
                  placeholder={varies ? t('fields.amountVaries') : undefined}
                  onChange={(value) => update({ amount: { value } })}
                />
              )}
              {!entry.drop && entry.scope === 'several' && (
                <NumericInput
                  label={t('fields.days')}
                  value={entry.days}
                  onChange={(days) => update({ days })}
                  decimalPlaces={0}
                  allowNegative
                  max={WHAT_IF_MAX_SHIFT_DAYS}
                />
              )}
              {!entry.drop && entry.scope !== 'several' && (
                <DateInput
                  label={t(entry.scope === 'one' ? 'fields.newDate' : 'fields.newFirstDate')}
                  value={entry.date ?? first?.date ?? ''}
                  onDateChange={(date) => update({ date })}
                  onChange={(e) => update({ date: e.target.value })}
                />
              )}
              {!entry.drop && entry.scope === 'onwards' && (
                <Select
                  label={t('fields.frequency')}
                  value={entry.frequency ?? schedule.frequency}
                  onChange={(e) => update({ frequency: e.target.value as FrequencyType })}
                  options={frequencies.map((frequency) => ({
                    value: frequency,
                    label: frequencyLabel(frequency === schedule.frequency ? schedule : { frequency }),
                  }))}
                />
              )}
            </div>
          )}
        </>
      )}

      {showProblem && problem && <WhatIfFormProblem problem={problem} clash={clash && describe(clash).when} />}
      <FormActions
        onCancel={onCancel}
        submitLabel={t(editing ? 'actions.save' : 'actions.add')}
        fillOnPhone
      />
    </form>
  );
}
