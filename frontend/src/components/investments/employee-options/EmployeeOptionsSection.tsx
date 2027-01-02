'use client';

import { useCallback, useEffect, useImperativeHandle, useMemo, useState, type Ref } from 'react';
import { useTranslations } from 'next-intl';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { UnsavedChangesDialog } from '@/components/ui/UnsavedChangesDialog';
import { useFormModal } from '@/hooks/useFormModal';
import { investmentsApi } from '@/lib/investments';
import { createLogger } from '@/lib/logger';
import { NO_ACCOUNT_ID } from '@/lib/no-account';
import type {
  EmployeeOptionGrantSummary,
  EmployeeOptionSummaryResponse,
} from '@/types/employee-options';
import { EmployeeOptionExerciseForm } from './EmployeeOptionExerciseForm';
import { EmployeeOptionGrantForm } from './EmployeeOptionGrantForm';
import { EmployeeOptionsPanel } from './EmployeeOptionsPanel';

const logger = createLogger('EmployeeOptions');

export interface EmployeeOptionsSectionHandle {
  /** Opens the grant form; for a host that offers adding when no grant exists yet. */
  openGrantForm: () => void;
}

interface EmployeeOptionsSectionProps {
  /**
   * Show only the grants held in these investment accounts. Empty or absent is
   * every account.
   */
  accountIds?: string[];
  /** Bumped by the host after a write elsewhere, so the summary is asked again. */
  refreshKey?: number;
  /** Called after a grant or an exercise is saved, so the host reloads what it shows. */
  onChanged?: () => void;
  ref?: Ref<EmployeeOptionsSectionHandle>;
}

/**
 * The employee options panel with the two forms behind it, as the investments
 * page and an investment account's page host it. It reads the summary itself
 * and renders nothing while there is no grant (the host's "add" entry reaches
 * the grant form through the handle); a failed read says so rather than
 * showing no options.
 */
export function EmployeeOptionsSection({
  accountIds,
  refreshKey = 0,
  onChanged,
  ref,
}: EmployeeOptionsSectionProps) {
  const t = useTranslations('investments.employeeOptions');
  const [summary, setSummary] = useState<EmployeeOptionSummaryResponse | null>(null);
  const [failed, setFailed] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const grantModal = useFormModal<never>();
  const exerciseModal = useFormModal<EmployeeOptionGrantSummary>();

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const data = await investmentsApi.getEmployeeOptions();
        if (cancelled) return;
        setSummary(data);
        setFailed(false);
      } catch (error) {
        if (cancelled) return;
        logger.error('Failed to load the employee options:', error);
        setFailed(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [refreshKey, reloadKey]);

  const openGrantForm = grantModal.openCreate;
  useImperativeHandle(ref, () => ({ openGrantForm }), [openGrantForm]);

  const scope = useMemo(() => new Set(accountIds ?? []), [accountIds]);
  const grants = useMemo(
    () =>
      (summary?.grants ?? []).filter((g) => scope.size === 0 || scope.has(g.accountId)),
    [summary, scope],
  );

  const afterWrite = useCallback(() => {
    grantModal.close();
    exerciseModal.close();
    setReloadKey((k) => k + 1);
    onChanged?.();
  }, [grantModal, exerciseModal, onChanged]);

  const exercising = exerciseModal.editingItem ?? null;

  return (
    <>
      {failed && (
        <Card padding="md" data-testid="employee-options-error">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-gray-700 dark:text-gray-300">{t('panel.loadFailed')}</p>
            <Button type="button" size="sm" variant="outline" onClick={() => setReloadKey((k) => k + 1)}>
              {t('panel.retry')}
            </Button>
          </div>
        </Card>
      )}
      {!failed && summary && grants.length > 0 && (
        <EmployeeOptionsPanel
          grants={grants}
          asOf={summary.asOf}
          onAddGrant={grantModal.openCreate}
          onExercise={exerciseModal.openEdit}
        />
      )}

      <Modal
        isOpen={grantModal.showForm}
        onClose={grantModal.close}
        maxWidth="2xl"
        className="p-6"
        {...grantModal.modalProps}
        title={t('grantForm.title')}
      >
        <EmployeeOptionGrantForm
          defaultAccountId={
            accountIds?.length === 1 && accountIds[0] !== NO_ACCOUNT_ID ? accountIds[0] : undefined
          }
          onSuccess={afterWrite}
          onCancel={grantModal.close}
          onDirtyChange={grantModal.setFormDirty}
          submitRef={grantModal.formSubmitRef}
        />
      </Modal>
      <UnsavedChangesDialog {...grantModal.unsavedChangesDialog} />

      <Modal
        isOpen={exerciseModal.showForm}
        onClose={exerciseModal.close}
        maxWidth="2xl"
        className="p-6"
        {...exerciseModal.modalProps}
        title={t('exerciseForm.title')}
      >
        {exercising && summary && (
          <EmployeeOptionExerciseForm
            grant={exercising}
            asOf={summary.asOf}
            onSuccess={afterWrite}
            onCancel={exerciseModal.close}
            onDirtyChange={exerciseModal.setFormDirty}
            submitRef={exerciseModal.formSubmitRef}
          />
        )}
      </Modal>
      <UnsavedChangesDialog {...exerciseModal.unsavedChangesDialog} />
    </>
  );
}
