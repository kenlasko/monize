'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import toast from 'react-hot-toast';
import { BuildingLibraryIcon, ChevronLeftIcon } from '@heroicons/react/24/outline';
import { ProtectedRoute } from '@/components/auth/ProtectedRoute';
import { PageHeader } from '@/components/layout/PageHeader';
import { PageLayout } from '@/components/layout/PageLayout';
import { useTaxToolSwitcher } from '@/components/taxes/TaxToolSwitcher';
import { EntitySwitcher } from '@/components/ui/EntitySwitcher';
import { RetirementPlanCard } from '@/components/taxes/RetirementPlanCard';
import { Button } from '@/components/ui/Button';
import { CARD_CLASS } from '@/components/ui/Card';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { EmptyState } from '@/components/ui/EmptyState';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { Modal } from '@/components/ui/Modal';
import { UnsavedChangesDialog } from '@/components/ui/UnsavedChangesDialog';
import { useFormModal } from '@/hooks/useFormModal';
import { useOnAiAction } from '@/hooks/useOnAiAction';
import { useOnUndoRedo } from '@/hooks/useOnUndoRedo';
import { isInvestmentBrokerageAccount } from '@/lib/account-utils';
import { accountsApi } from '@/lib/accounts';
import { categoriesApi } from '@/lib/categories';
import { getErrorMessage } from '@/lib/errors';
import { createLogger } from '@/lib/logger';
import { payeesApi } from '@/lib/payees';
import { retirementPlansApi } from '@/lib/retirement-plans';
import { taxFormsApi } from '@/lib/tax-forms';
import { useMobileAddAction } from '@/store/mobileAddActionStore';
import { useRetirementPlanYearsStore } from '@/store/retirementPlanYearsStore';
import type { Account } from '@/types/account';
import type { Category } from '@/types/category';
import type { Payee } from '@/types/payee';
import type {
  CreateRetirementPlanData,
  RetirementPlan,
  RetirementPlanYears,
} from '@/types/retirement-plan';
import type { TaxForm } from '@/types/tax-form';
import { TOUR_ANCHORS, tourAnchor } from '@/lib/tours/anchors';

const RetirementPlanForm = dynamic(
  () => import('@/components/taxes/RetirementPlanForm').then((m) => m.RetirementPlanForm),
  { ssr: false },
);

const logger = createLogger('RetirementAccounts');

type LoadStatus = 'loading' | 'ready' | 'failed';

export default function RetirementAccountsPage() {
  return (
    <ProtectedRoute>
      <RetirementAccountsContent />
    </ProtectedRoute>
  );
}

function RetirementAccountsContent() {
  const t = useTranslations('taxes.retirement');
  const switcher = useTaxToolSwitcher('retirementAccounts');
  const tc = useTranslations('common');
  const [plans, setPlans] = useState<RetirementPlan[]>([]);
  const [planYears, setPlanYears] = useState<Map<string, RetirementPlanYears>>(new Map());
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [payees, setPayees] = useState<Payee[]>([]);
  const [taxForms, setTaxForms] = useState<TaxForm[]>([]);
  const [status, setStatus] = useState<LoadStatus>('loading');
  const [deletePlan, setDeletePlan] = useState<RetirementPlan | null>(null);
  // The last reload failed: what is on screen is from before it.
  const [refreshFailed, setRefreshFailed] = useState(false);
  const latestLoad = useRef(0);
  const loadInFlight = useRef(false);
  const {
    showForm,
    editingItem,
    openCreate,
    openEdit,
    close,
    isEditing,
    modalProps,
    setFormDirty,
    unsavedChangesDialog,
    formSubmitRef,
  } = useFormModal<RetirementPlan>();

  const fetchAll = useCallback(() => {
    const run = async () => {
      const load = ++latestLoad.current;
      loadInFlight.current = true;
      try {
        const [planRows, yearRows, accountRows, categoryRows, payeeRows, formRows] = await Promise.all([
          retirementPlansApi.list(),
          retirementPlansApi.years(),
          accountsApi.getAll(true),
          categoriesApi.getAll(),
          payeesApi.getAll(),
          taxFormsApi.getAll(),
        ]);
        if (load !== latestLoad.current) return;
        const byPlan = new Map(yearRows.map((row) => [row.planId, row]));
        // A plan without its years is a failed load, never a card of nothing.
        if (planRows.some((plan) => !byPlan.has(plan.id))) {
          throw new Error('A retirement plan came back without its years');
        }
        setPlans(planRows);
        setPlanYears(byPlan);
        setAccounts(accountRows);
        setCategories(categoryRows);
        setPayees(payeeRows);
        setTaxForms(formRows);
        setStatus('ready');
        setRefreshFailed(false);
      } catch (error) {
        if (load !== latestLoad.current) return;
        toast.error(getErrorMessage(error, t('toasts.loadFailed')));
        logger.error(error);
        // A reload that fails keeps what the page already shows; a first load that fails is a failure.
        setStatus((current) => (current === 'ready' ? 'ready' : 'failed'));
        setRefreshFailed(true);
      } finally {
        if (load === latestLoad.current) loadInFlight.current = false;
      }
    };
    return run();
  }, [t]);

  const reload = useCallback(() => fetchAll(), [fetchAll]);

  useEffect(() => {
    fetchAll();
  }, [fetchAll]);

  useOnUndoRedo(reload);
  useOnAiAction(reload);

  const retryLoad = () => {
    setStatus('loading');
    fetchAll();
  };

  const adoptPlan = (saved: RetirementPlan) =>
    setPlans((prev) =>
      prev.some((plan) => plan.id === saved.id)
        ? prev.map((plan) => (plan.id === saved.id ? saved : plan))
        : [...prev, saved],
    );

  // A list read before a write must not replace what the write left, so a load
  // under way is dropped for a new one.
  const replaceLoadInFlight = () => {
    if (loadInFlight.current) reload();
  };

  const handleFormSubmit = async (data: CreateRetirementPlanData) => {
    try {
      if (editingItem) {
        adoptPlan(await retirementPlansApi.update(editingItem.id, data));
        toast.success(t('toasts.updated'));
      } else {
        adoptPlan(await retirementPlansApi.create(data));
        toast.success(t('toasts.created'));
      }
      close();
      reload();
    } catch (error) {
      toast.error(getErrorMessage(error, editingItem ? t('toasts.updateFailed') : t('toasts.createFailed')));
      throw error;
    }
  };

  const handleConfirmDelete = async () => {
    if (!deletePlan) return;
    try {
      await retirementPlansApi.delete(deletePlan.id);
      toast.success(t('toasts.deleted'));
      setPlans((prev) => prev.filter((plan) => plan.id !== deletePlan.id));
      replaceLoadInFlight();
    } catch (error) {
      toast.error(getErrorMessage(error, t('toasts.deleteFailed')));
      logger.error(error);
    } finally {
      setDeletePlan(null);
    }
  };

  const handleYearSaved = (saved: RetirementPlan) => {
    adoptPlan(saved);
    reload();
  };

  const brokerageIds = useMemo(
    () => new Set(accounts.filter(isInvestmentBrokerageAccount).map((account) => account.id)),
    [accounts],
  );

  const setAllOpen = useRetirementPlanYearsStore((state) => state.setAllOpen);
  const yearLists = plans.flatMap((plan) => {
    const years = planYears.get(plan.id)?.years;
    return years ? [{ planId: plan.id, years: years.map((summary) => summary.taxYear) }] : [];
  });

  // Until the accounts and categories have arrived the form would offer none.
  const ready = status === 'ready';
  useMobileAddAction(ready ? t('newButton') : null, openCreate);

  return (
    <PageLayout>
      <main className="px-4 sm:px-6 lg:px-12 pt-6 pb-8">
        <Link
          href="/taxes"
          className="mb-2 -ml-1 inline-flex items-center gap-1 rounded text-sm text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200"
        >
          <ChevronLeftIcon className="h-4 w-4" aria-hidden="true" />
          {t('backToTaxes')}
        </Link>
        <PageHeader
          title={t('title')}
          subtitle={t('subtitle')}
          help='retirementAccounts'
          titleAdornment={<EntitySwitcher {...switcher} />}
          collapsedSwitcher={switcher}
          actions={
            <Button onClick={openCreate} disabled={!ready} {...tourAnchor(TOUR_ANCHORS.retirementNewPlanButton)}>
              {t('newButton')}
            </Button>
          }
        />

        <Modal
          isOpen={showForm}
          onClose={close}
          {...modalProps}
          maxWidth="4xl"
          padding="md"
          title={isEditing ? t('modal.editTitle') : t('modal.newTitle')}
        >
          <RetirementPlanForm
            plan={editingItem}
            accounts={accounts}
            categories={categories}
            payees={payees}
            taxForms={taxForms}
            onSubmit={handleFormSubmit}
            onCancel={close}
            onDirtyChange={setFormDirty}
            submitRef={formSubmitRef}
          />
        </Modal>
        <UnsavedChangesDialog {...unsavedChangesDialog} />

        <ConfirmDialog
          isOpen={deletePlan !== null}
          title={t('delete.title')}
          message={t('delete.message', { plan: deletePlan?.name ?? '' })}
          confirmLabel={tc('delete')}
          variant="danger"
          onConfirm={handleConfirmDelete}
          onCancel={() => setDeletePlan(null)}
        />

        {status === 'loading' ? (
          <div className={`${CARD_CLASS} overflow-hidden`}>
            <LoadingSpinner text={t('loading')} />
          </div>
        ) : status === 'failed' ? (
          <div className={`${CARD_CLASS} p-6 text-center`} role="alert">
            <p className="text-gray-700 dark:text-gray-300">{t('loadFailed')}</p>
            <Button className="mt-3" onClick={retryLoad}>
              {t('retry')}
            </Button>
          </div>
        ) : plans.length === 0 ? (
          <div className={`${CARD_CLASS} overflow-hidden`}>
            <EmptyState
              icon={<BuildingLibraryIcon />}
              title={t('emptyState.title')}
              description={t('emptyState.body')}
              action={<Button onClick={openCreate}>{t('emptyState.createButton')}</Button>}
              help='retirementPlans'
            />
          </div>
        ) : (
          <div className="space-y-4">
            {refreshFailed && (
              <div
                role="alert"
                className="rounded-md bg-amber-50 p-3 text-sm text-amber-800 dark:bg-amber-900/20 dark:text-amber-300"
              >
                <p>{t('refreshFailed')}</p>
                <Button variant="outline" size="sm" className="mt-2 w-full sm:w-auto" onClick={reload}>
                  {t('retry')}
                </Button>
              </div>
            )}
            {yearLists.reduce((count, list) => count + list.years.length, 0) > 1 && (
              <div className="flex flex-wrap gap-2 sm:justify-end">
                <Button variant="outline" size="sm" className="flex-1 sm:flex-none" onClick={() => setAllOpen(yearLists, true)}>
                  {t('expandAll')}
                </Button>
                <Button variant="outline" size="sm" className="flex-1 sm:flex-none" onClick={() => setAllOpen(yearLists, false)}>
                  {t('collapseAll')}
                </Button>
              </div>
            )}
            {plans.map((plan) => {
              const years = planYears.get(plan.id);
              // A plan just created: the reload brings its figures, or says it failed.
              if (!years) {
                return (
                  <section key={plan.id} className={`${CARD_CLASS} p-4 sm:p-5`}>
                    <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">{plan.name}</h2>
                    {!refreshFailed && <LoadingSpinner text={t('loading')} />}
                  </section>
                );
              }
              return (
                <RetirementPlanCard
                  key={plan.id}
                  plan={plan}
                  planYears={years}
                  taxForms={taxForms}
                  brokerageIds={brokerageIds}
                  onEdit={openEdit}
                  onDelete={setDeletePlan}
                  onYearSaved={handleYearSaved}
                  accounts={accounts}
                  onScheduleChanged={reload}
                />
              );
            })}
          </div>
        )}
      </main>
    </PageLayout>
  );
}
