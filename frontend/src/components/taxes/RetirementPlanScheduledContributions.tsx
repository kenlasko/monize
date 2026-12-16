'use client';

import { useState } from 'react';
import dynamic from 'next/dynamic';
import { useTranslations } from 'next-intl';
import toast from 'react-hot-toast';
import { PencilIcon } from '@heroicons/react/24/outline';
import { RetirementPlanProjectedAmount } from '@/components/taxes/RetirementPlanProjectedAmount';
import { useFrequencyLabel } from '@/components/scheduled-transactions/useFrequencyLabel';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { TABLE_BODY_CLASS } from '@/components/ui/Table';
import { UnknownAmount } from '@/components/ui/UnknownAmount';
import { UnsavedChangesDialog } from '@/components/ui/UnsavedChangesDialog';
import { useDateFormat } from '@/hooks/useDateFormat';
import { useFinancialToday } from '@/hooks/useFinancialToday';
import { useFormModal } from '@/hooks/useFormModal';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import { getErrorMessage } from '@/lib/errors';
import { createLogger } from '@/lib/logger';
import { planAccountIdsInWindow } from '@/lib/retirement-plan-register';
import { scheduledTransactionsApi } from '@/lib/scheduled-transactions';
import type { Account } from '@/types/account';
import type {
  RetirementPlan,
  RetirementPlanProjection,
  RetirementPlanScheduleProjection,
  RetirementPlanSummary,
} from '@/types/retirement-plan';
import type { ScheduledTransaction } from '@/types/scheduled-transaction';

// The schedule form is heavy and only needed once Edit is pressed.
const ScheduledTransactionForm = dynamic(
  () => import('@/components/scheduled-transactions/ScheduledTransactionForm').then((m) => m.ScheduledTransactionForm),
  { ssr: false },
);

const logger = createLogger('RetirementPlanScheduledContributions');

interface RetirementPlanScheduledContributionsProps {
  plan: RetirementPlan;
  summary: RetirementPlanSummary;
  projection: RetirementPlanProjection;
  accounts: readonly Account[];
  /** A schedule was saved: the page re-reads the plan years. */
  onScheduleChanged: () => void;
}

interface ScheduleRowProps {
  item: RetirementPlanScheduleProjection;
  summary: RetirementPlanSummary;
  accountName: (id: string | null) => string;
  busy: boolean;
  onEdit: () => void;
  onApply: () => void;
}

/**
 * The accounts a schedule moves money between, in the direction it moves it
 * for the plan: the counterpart is whichever side of the schedule is not the
 * plan account, so a transfer booked on the plan account reads the same way as
 * one booked on the other side.
 */
function accountsCaption(
  item: RetirementPlanScheduleProjection,
  accountName: (id: string | null) => string,
  t: ReturnType<typeof useTranslations<'taxes.retirement'>>,
): string {
  const plan = accountName(item.planAccountId);
  const counterpartId =
    item.accountId.toLowerCase() === item.planAccountId.toLowerCase() ? item.transferAccountId : item.accountId;
  if (counterpartId === null) {
    if (item.direction === 'OUT') return t('scheduled.outOf', { from: plan });
    if (item.direction === 'IN') return t('scheduled.into', { to: plan });
    return plan;
  }
  const counterpart = accountName(counterpartId);
  if (item.direction === 'OUT') return t('scheduled.fromTo', { from: plan, to: counterpart });
  if (item.direction === 'IN') return t('scheduled.fromTo', { from: counterpart, to: plan });
  return t('scheduled.between', { first: counterpart, second: plan });
}

function ScheduleRow({ item, summary, accountName, busy, onEdit, onApply }: ScheduleRowProps) {
  const t = useTranslations('taxes.retirement');
  const { formatDate } = useDateFormat();
  const { formatCurrency } = useNumberFormat();
  const frequencyLabel = useFrequencyLabel();
  const kind = item.kindId ? summary.kinds.find((k) => k.kindId === item.kindId) : undefined;
  const limit = item.limitId ? summary.limits.find((l) => l.limitId === item.limitId) : undefined;
  const caption = accountsCaption(item, accountName, t);
  const suggestion = item.suggestion;
  const alreadyFills = suggestion !== null && item.currentPerOccurrence === suggestion.perOccurrence;

  return (
    <li className="py-3 first:pt-0 last:pb-0" data-testid="scheduled-contribution">
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
        <div className="min-w-0">
          <p className="font-medium text-gray-900 dark:text-gray-100">{item.name}</p>
          <p className="text-sm text-gray-600 dark:text-gray-400">
            {caption}
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          className="gap-1"
          onClick={onEdit}
          disabled={busy}
          aria-label={t('scheduled.editAria', { name: item.name })}
        >
          <PencilIcon className="h-4 w-4" aria-hidden="true" />
          {t('scheduled.edit')}
        </Button>
      </div>
      <dl className="mt-1 grid grid-cols-[max-content_1fr] gap-x-4 gap-y-0.5 text-sm text-gray-600 dark:text-gray-400">
        <dt>{t('scheduled.frequencyLabel')}</dt>
        <dd>{frequencyLabel({ frequency: item.frequency })}</dd>
        <dt>{t('scheduled.nextLabel')}</dt>
        <dd>
          {item.nextAmount === null ? (
            t.rich('scheduled.nextUnknown', {
              date: formatDate(item.nextDueDate),
              amount: () => <UnknownAmount reasonText={t('projection.unknownAmount')} />,
            })
          ) : (
            t('scheduled.next', {
              date: formatDate(item.nextDueDate),
              amount: formatCurrency(item.nextAmount, item.nextCurrencyCode),
            })
          )}
        </dd>
        <dt>{t('scheduled.remainingLabel')}</dt>
        <dd>
          {t.rich('scheduled.remaining', {
            count: item.occurrenceCount,
            total: () => (
              <RetirementPlanProjectedAmount
                value={item.total}
                knownValue={item.knownTotal}
                missingCurrencies={item.missingCurrencies}
                currencyCode={summary.currencyCode}
              />
            ),
          })}
        </dd>
        <dt>{t('scheduled.kindLabel')}</dt>
        <dd>
          {kind ? (
            limit ? t('scheduled.kindOnLimit', { kind: kind.name, limit: limit.name }) : kind.name
          ) : (
            <Badge variant="amber" size="sm">
              {t('scheduled.notCounted')}
            </Badge>
          )}
        </dd>
      </dl>
      <div className="mt-2">
        {suggestion === null ? (
          item.suggestionReason && (
            <p className="text-sm text-gray-600 dark:text-gray-400" data-testid="suggestion-reason">
              {t(`scheduled.reason.${item.suggestionReason}`)}
            </p>
          )
        ) : alreadyFills ? (
          <p className="text-sm text-gray-600 dark:text-gray-400">
            {t('scheduled.alreadyFills', { limit: limit?.name ?? '' })}
          </p>
        ) : (
          <div className="space-y-1">
            <Button size="sm" className="w-full sm:w-auto" onClick={onApply} disabled={busy}>
              {t('scheduled.useSuggestion', {
                amount: formatCurrency(suggestion.perOccurrence, summary.currencyCode),
              })}
            </Button>
            <p className="text-xs text-gray-500 dark:text-gray-400">
              {t('scheduled.suggestionHelp', {
                count: suggestion.occurrences,
                limit: limit?.name ?? '',
                date: formatDate(summary.window.endDate),
              })}
            </p>
          </div>
        )}
      </div>
    </li>
  );
}

/**
 * The current plan year's scheduled contributions (docs/specs/retirement-accounts.md
 * section 16.6): each schedule with occurrences left in the window, what they
 * add, Edit to change the schedule over the page, and the amount that would use
 * the rest of its limit's room, applied with one press.
 */
export function RetirementPlanScheduledContributions({
  plan,
  summary,
  projection,
  accounts,
  onScheduleChanged,
}: RetirementPlanScheduledContributionsProps) {
  const t = useTranslations('taxes.retirement');
  const { formatDate } = useDateFormat();
  const { formatCurrency } = useNumberFormat();
  const scheduleForm = useFormModal<ScheduledTransaction>();
  // The schedule whose read or write is under way.
  const [busyId, setBusyId] = useState<string | null>(null);
  const accountName = (id: string | null) =>
    accounts.find((account) => account.id === id)?.name ?? t('scheduled.unknownAccount');
  const today = useFinancialToday();
  // A new schedule goes into an account in the plan today; an account whose
  // dates have passed (or not begun) would book it outside the plan.
  const firstAccount = planAccountIdsInWindow(plan, { startDate: today, endDate: today })[0];

  const openSchedule = async (item: RetirementPlanScheduleProjection) => {
    setBusyId(item.scheduledTransactionId);
    try {
      scheduleForm.openEdit(await scheduledTransactionsApi.getById(item.scheduledTransactionId));
    } catch (error) {
      toast.error(getErrorMessage(error, t('scheduled.loadFailed')));
      logger.error(error);
    } finally {
      setBusyId(null);
    }
  };

  const applySuggestion = async (item: RetirementPlanScheduleProjection) => {
    if (!item.suggestion) return;
    setBusyId(item.scheduledTransactionId);
    try {
      await scheduledTransactionsApi.update(item.scheduledTransactionId, { amount: item.suggestion.scheduleAmount });
      toast.success(
        t('scheduled.applied', {
          name: item.name,
          amount: formatCurrency(item.suggestion.perOccurrence, summary.currencyCode),
        }),
      );
      onScheduleChanged();
    } catch (error) {
      toast.error(getErrorMessage(error, t('scheduled.applyFailed')));
      logger.error(error);
    } finally {
      setBusyId(null);
    }
  };

  const handleSaved = () => {
    scheduleForm.close();
    onScheduleChanged();
  };

  return (
    <div data-testid="scheduled-contributions">
      <h3 className="mb-2 text-sm font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
        {t('scheduled.heading')}
      </h3>
      {projection.schedules.length === 0 ? (
        <p className="text-sm text-gray-600 dark:text-gray-400">
          {t('scheduled.none', { date: formatDate(projection.through) })}
        </p>
      ) : (
        <ul className={TABLE_BODY_CLASS}>
          {projection.schedules.map((item) => (
            <ScheduleRow
              key={`${item.scheduledTransactionId}:${item.kindId ?? ''}`}
              item={item}
              summary={summary}
              accountName={accountName}
              busy={busyId === item.scheduledTransactionId}
              onEdit={() => openSchedule(item)}
              onApply={() => applySuggestion(item)}
            />
          ))}
        </ul>
      )}
      {firstAccount && (
        <Button variant="outline" size="sm" className="mt-3 w-full sm:w-auto" onClick={scheduleForm.openCreate}>
          {t('scheduled.add')}
        </Button>
      )}

      <Modal
        isOpen={scheduleForm.showForm}
        onClose={scheduleForm.close}
        {...scheduleForm.modalProps}
        maxWidth="6xl"
        className="p-6 !max-w-[69rem]"
        title={scheduleForm.isEditing ? t('scheduled.editTitle') : t('scheduled.newTitle')}
      >
        <ScheduledTransactionForm
          key={scheduleForm.editingItem?.id ?? 'new'}
          scheduledTransaction={scheduleForm.editingItem}
          initialMode={scheduleForm.editingItem ? undefined : 'transfer'}
          initialTransferAccountId={scheduleForm.editingItem ? undefined : firstAccount}
          onSuccess={handleSaved}
          onCancel={scheduleForm.close}
          onDirtyChange={scheduleForm.setFormDirty}
          submitRef={scheduleForm.formSubmitRef}
        />
      </Modal>
      <UnsavedChangesDialog {...scheduleForm.unsavedChangesDialog} />
    </div>
  );
}
