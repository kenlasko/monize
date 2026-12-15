'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import toast from 'react-hot-toast';
import { BuildingLibraryIcon, ChevronLeftIcon } from '@heroicons/react/24/outline';
import { ProtectedRoute } from '@/components/auth/ProtectedRoute';
import { PageHeader } from '@/components/layout/PageHeader';
import { PageLayout } from '@/components/layout/PageLayout';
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
import { accountsApi } from '@/lib/accounts';
import { categoriesApi } from '@/lib/categories';
import { getErrorMessage } from '@/lib/errors';
import { createLogger } from '@/lib/logger';
import { payeesApi } from '@/lib/payees';
import { retirementPlansApi } from '@/lib/retirement-plans';
import { taxFormsApi } from '@/lib/tax-forms';
import { useMobileAddAction } from '@/store/mobileAddActionStore';
import type { Account } from '@/types/account';
import type { Category } from '@/types/category';
import type { Payee } from '@/types/payee';
import type {
  CreateRetirementPlanData,
  RetirementPlan,
  RetirementPlanSummary,
} from '@/types/retirement-plan';
import type { TaxForm } from '@/types/tax-form';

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
  const tc = useTranslations('common');
  const [plans, setPlans] = useState<RetirementPlan[]>([]);
  const [summaries, setSummaries] = useState<Map<string, RetirementPlanSummary>>(new Map());
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [payees, setPayees] = useState<Payee[]>([]);
  const [taxForms, setTaxForms] = useState<TaxForm[]>([]);
  const [status, setStatus] = useState<LoadStatus>('loading');
  const [refreshVersion, setRefreshVersion] = useState(0);
  const [deletePlan, setDeletePlan] = useState<RetirementPlan | null>(null);
  const latestLoad = useRef(0);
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
      try {
        const [planRows, summaryRows, accountRows, categoryRows, payeeRows, formRows] = await Promise.all([
          retirementPlansApi.list(),
          retirementPlansApi.summaries(),
          accountsApi.getAll(true),
          categoriesApi.getAll(),
          payeesApi.getAll(),
          taxFormsApi.getAll(),
        ]);
        if (load !== latestLoad.current) return;
        const byPlan = new Map(summaryRows.map((summary) => [summary.planId, summary]));
        // A plan without its summary is a failed load, never a card of nothing.
        if (planRows.some((plan) => !byPlan.has(plan.id))) {
          throw new Error('A retirement plan came back without its summary');
        }
        setPlans(planRows);
        setSummaries(byPlan);
        setAccounts(accountRows);
        setCategories(categoryRows);
        setPayees(payeeRows);
        setTaxForms(formRows);
        setStatus('ready');
        setRefreshVersion((version) => version + 1);
      } catch (error) {
        if (load !== latestLoad.current) return;
        toast.error(getErrorMessage(error, t('toasts.loadFailed')));
        logger.error(error);
        // A reload that fails keeps what the page already shows; a first load that fails is a failure.
        setStatus((current) => (current === 'ready' ? 'ready' : 'failed'));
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

  const handleFormSubmit = async (data: CreateRetirementPlanData) => {
    try {
      if (editingItem) {
        await retirementPlansApi.update(editingItem.id, data);
        toast.success(t('toasts.updated'));
      } else {
        await retirementPlansApi.create(data);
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
    } catch (error) {
      toast.error(getErrorMessage(error, t('toasts.deleteFailed')));
      logger.error(error);
    } finally {
      setDeletePlan(null);
    }
  };

  const handlePlanChange = (saved: RetirementPlan) =>
    setPlans((prev) => prev.map((plan) => (plan.id === saved.id ? saved : plan)));

  useMobileAddAction(t('newButton'), openCreate);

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
          actions={<Button onClick={openCreate}>{t('newButton')}</Button>}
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
            {plans.map((plan) => {
              const summary = summaries.get(plan.id);
              if (!summary) return null;
              return (
                <RetirementPlanCard
                  key={plan.id}
                  plan={plan}
                  initialSummary={summary}
                  taxForms={taxForms}
                  refreshVersion={refreshVersion}
                  onEdit={openEdit}
                  onDelete={setDeletePlan}
                  onPlanChange={handlePlanChange}
                />
              );
            })}
          </div>
        )}
      </main>
    </PageLayout>
  );
}
