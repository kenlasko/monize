'use client';

import { useId, useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import { ChevronDownIcon, ChevronUpIcon, PlusIcon } from '@heroicons/react/24/outline';
import { isForecastAccount } from '@/components/bills/useCashFlowForecast';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { CARD_CLASS, HOVER_ROW_ON_CARD } from '@/components/ui/Card';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { useAccountOptionLabel } from '@/hooks/useMainAccountName';
import { buildAccountDropdownOptions } from '@/lib/account-utils';
import { canPost } from '@/lib/forecast';
import type { WhatIfApplyState } from '@/lib/what-if/apply';
import type { WhatIfChange } from '@/lib/what-if/plan';
import { ymdPlusDays } from '@/lib/what-if/simulate';
import { useAuthStore } from '@/store/authStore';
import type { Account } from '@/types/account';
import type { Category } from '@/types/category';
import type { FrequencyType, ScheduledTransaction } from '@/types/scheduled-transaction';
import { useWhatIfText } from './useWhatIfText';
import type { WhatIf } from './useWhatIf';
import { WhatIfApplyDialog } from './WhatIfApplyDialog';
import { WhatIfBillForm } from './WhatIfBillForm';
import { WhatIfChangeList } from './WhatIfChangeList';
import { WhatIfLoanHint } from './WhatIfLoanHint';
import { WhatIfNewItemForm } from './WhatIfNewItemForm';
import { WhatIfProblems } from './WhatIfProblems';

/** A change to finish in the bill's own editor, opened with these filled in. */
export interface WhatIfEditorRequest {
  schedule: ScheduledTransaction;
  editor: 'bill' | 'payment';
  /** The payment, by slot. */
  slot: string;
  /** Signed, in the currency the bill settles in. */
  amount: number;
  /** The day it falls on, or the bill's next one; `null` keeps it. */
  date: string | null;
  frequency: FrequencyType | null;
  /** The editor saved: the change, or its payment, leaves the plan. */
  onSaved: () => void;
}

/** What the page does for the planner. Without it a chart has no planner. */
export interface WhatIfPageActions {
  categories: Category[];
  /** Read the schedules again: some were stored, or had changed. */
  onRefresh: () => void;
  /** Fetch what the editor needs. Resolves to what opens it, or `null` once a failure has been said. */
  onOpenEditor: (request: WhatIfEditorRequest) => Promise<(() => void) | null>;
}

interface WhatIfPlannerProps {
  whatIf: WhatIf;
  schedules: ScheduledTransaction[];
  accounts: Account[];
  currencyCode: string;
  onShowAccount: (accountId: string) => void;
  /** Opening it brings a hidden chart back. */
  onOpen: () => void;
  actions: WhatIfPageActions;
}

/**
 * The bar under the Cash Flow Forecast and the planner it opens
 * (docs/specs/bills-what-if.md section 10). Changes live here and on the chart
 * until they are applied.
 */
export function WhatIfPlanner({
  whatIf,
  schedules,
  accounts,
  currencyCode,
  onShowAccount,
  onOpen,
  actions,
}: WhatIfPlannerProps) {
  const t = useTranslations('bills.whatIf');
  const panelId = useId();
  const { isOpen, plan, form, showForm, setDraft, scenario } = whatIf;
  const { changes } = plan;
  // The route is closed to a person acting for somebody else (section 8).
  const isActingDelegate = useAuthStore((state) => state.actingAsUserId !== null);
  const [isReviewing, setIsReviewing] = useState(false);
  /** What a person asked to take off the plan, until they confirm it. */
  const [removing, setRemoving] = useState<WhatIfChange | 'all' | null>(null);
  const describe = useWhatIfText(schedules, accounts, changes);

  const accountsById = useMemo(() => new Map(accounts.map((a) => [a.id, a])), [accounts]);
  const changeable = useMemo(
    () =>
      schedules
        .filter((s) => canPost(s, accountsById))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [schedules, accountsById],
  );
  const accountLabel = useAccountOptionLabel();
  const accountOptions = useMemo(
    // A schedule is on an account of the person's own, and never on the one a
    // shared group settles through.
    () =>
      buildAccountDropdownOptions(
        accounts,
        (a) => isForecastAccount(a) && !a.isJoint && !a.managedPurpose,
        accountLabel,
      ),
    [accounts, accountLabel],
  );
  const enabled = useMemo(() => changes.filter((change) => change.enabled), [changes]);

  const submit = (change: WhatIfChange) => {
    // Editing a switched-off change leaves it off.
    const stored = changes.find((c) => c.id === change.id);
    plan.put({ ...change, enabled: stored?.enabled ?? true });
    showForm(null);
  };

  const openEditor = async (change: WhatIfChange, state: Extract<WhatIfApplyState, { state: 'editor' }>) => {
    if (change.kind === 'new') return;
    const schedule = schedules.find((s) => s.id === change.scheduleId);
    if (!schedule) return;
    const ofPayment = change.kind === 'occurrences';
    const shiftDays = ofPayment ? change.shiftDays : null;
    const show = await actions.onOpenEditor({
      schedule,
      editor: state.editor,
      slot: state.slot,
      amount: state.amount,
      date: ofPayment ? (shiftDays === null ? null : ymdPlusDays(state.slot, shiftDays)) : change.firstDate,
      frequency: ofPayment ? null : change.frequency,
      onSaved: () => (ofPayment ? plan.removeSlot(change.id, state.slot) : plan.remove([change.id])),
    });
    if (!show) return;
    setIsReviewing(false);
    show();
  };

  const confirmRemoval = () => {
    if (removing === 'all') {
      plan.clear();
    } else if (removing) {
      if (form?.editing?.id === removing.id) showForm(null);
      plan.remove([removing.id]);
    }
    setRemoving(null);
  };

  const formProps = {
    accountsById,
    plan: changes,
    onDraft: setDraft,
    onSubmit: submit,
    onCancel: () => showForm(null),
  };
  const editing = form?.editing;
  const Chevron = isOpen ? ChevronUpIcon : ChevronDownIcon;

  return (
    <section aria-label={t('title')} className={`${CARD_CLASS} mb-6 overflow-hidden`}>
      <button
        type="button"
        onClick={() => {
          if (isOpen) {
            whatIf.close();
          } else {
            onOpen();
            whatIf.open();
          }
        }}
        aria-expanded={isOpen}
        aria-controls={panelId}
        className={`${HOVER_ROW_ON_CARD} flex w-full items-center justify-between gap-3 px-3 py-3 text-left sm:px-6 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500`}
      >
        <span className="min-w-0">
          <span className="flex items-center gap-2">
            <span className="font-semibold text-gray-900 dark:text-gray-100">{t('title')}</span>
            {changes.length > 0 && <Badge variant="blue">{t('changeCount', { count: changes.length })}</Badge>}
          </span>
          <span className="block text-sm text-gray-500 dark:text-gray-400">{t('description')}</span>
        </span>
        <Chevron className="h-5 w-5 shrink-0 text-gray-400" aria-hidden="true" />
      </button>
      {/* The subheading's second line, outside the button because it holds links. */}
      <WhatIfLoanHint accounts={accounts} />

      <div id={panelId} hidden={!isOpen}>
        {isOpen && (
          <div className="space-y-4 border-t border-gray-200 px-3 py-4 sm:px-6 dark:border-gray-700">
            {scenario && (
              <WhatIfProblems scenario={scenario} currencyCode={currencyCode} onShowAccount={onShowAccount} />
            )}

            {changes.length === 0 && !form && (
              <p className="text-sm text-gray-600 dark:text-gray-300">{t('empty')}</p>
            )}
            {changes.length > 0 && (
              <WhatIfChangeList
                changes={changes}
                describe={describe}
                notices={whatIf.notices}
                editingId={editing?.id ?? null}
                onToggle={(change, on) => plan.put({ ...change, enabled: on })}
                onEdit={(change) => showForm({ kind: change.kind === 'new' ? 'new' : 'bill', editing: change })}
                onRemove={setRemoving}
              />
            )}

            {form?.kind === 'bill' && (
              <WhatIfBillForm
                key={editing?.id ?? 'new'}
                schedules={changeable}
                editing={editing && editing.kind !== 'new' ? editing : undefined}
                describe={describe}
                {...formProps}
              />
            )}
            {form?.kind === 'new' && (
              <WhatIfNewItemForm
                key={editing?.id ?? 'new'}
                accountOptions={accountOptions}
                categories={actions.categories}
                editing={editing?.kind === 'new' ? editing : undefined}
                {...formProps}
              />
            )}

            {!form && (
              <div className="flex flex-wrap items-center gap-3">
                <Button
                  type="button"
                  variant="outline"
                  className="w-full sm:w-auto"
                  disabled={changeable.length === 0}
                  onClick={() => showForm({ kind: 'bill' })}
                >
                  {t('actions.changeBill')}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  className="w-full sm:w-auto"
                  disabled={accountOptions.length === 0}
                  onClick={() => showForm({ kind: 'new' })}
                >
                  <PlusIcon className="mr-1 h-4 w-4" aria-hidden="true" />
                  {t('actions.addNew')}
                </Button>
                {changes.length > 0 && (
                  <div className="flex w-full flex-wrap items-center gap-3 sm:ml-auto sm:w-auto">
                    <Button type="button" variant="ghost" className="w-full sm:w-auto" onClick={() => setRemoving('all')}>
                      {t('actions.clear')}
                    </Button>
                    {!isActingDelegate && (
                      <Button
                        type="button"
                        className="w-full sm:w-auto"
                        disabled={enabled.length === 0}
                        onClick={() => setIsReviewing(true)}
                      >
                        {t('actions.review')}
                      </Button>
                    )}
                  </div>
                )}
              </div>
            )}
            {isActingDelegate && changes.length > 0 && (
              <p className="text-sm text-gray-600 dark:text-gray-300">{t('delegate')}</p>
            )}
          </div>
        )}
      </div>

      <ConfirmDialog
        isOpen={removing !== null}
        title={t(removing === 'all' ? 'actions.clear' : 'remove.title')}
        message={
          removing === 'all'
            ? t('remove.all', { count: changes.length })
            : removing === null
              ? ''
              : t('remove.one', { name: describe(removing).name, when: describe(removing).when })
        }
        confirmLabel={t(removing === 'all' ? 'actions.clear' : 'actions.remove')}
        onConfirm={confirmRemoval}
        onCancel={() => setRemoving(null)}
      />
      {isReviewing && (
        <WhatIfApplyDialog
          changes={enabled}
          schedules={schedules}
          accounts={accounts}
          categories={actions.categories}
          describe={describe}
          onClose={() => setIsReviewing(false)}
          onApplied={(ids) => {
            setIsReviewing(false);
            plan.remove(ids);
            actions.onRefresh();
          }}
          onStale={() => {
            setIsReviewing(false);
            actions.onRefresh();
          }}
          onRefused={actions.onRefresh}
          onOpenEditor={openEditor}
        />
      )}
    </section>
  );
}
