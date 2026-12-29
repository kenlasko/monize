import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useTranslations } from 'next-intl';
import toast from 'react-hot-toast';
import { onBeforeAppReload } from '@/lib/before-reload';
import type { SavedBudgetDraft } from '@/lib/budget-wizard-draft';
import { encodeWizardDraft } from './utils/wizard-draft-format';
import { WizardDraftSaver, type DraftStatus } from './utils/wizard-draft-saver';
import type { WizardState } from './BudgetWizard';

/** Saves the wizard's step and state as they change; does nothing when not `enabled`. */
export function useWizardDraft(
  step: number,
  state: WizardState,
  enabled: boolean,
  resumed?: SavedBudgetDraft,
): { saver: WizardDraftSaver; status: DraftStatus } {
  const payload = useMemo(() => encodeWizardDraft({ step, state }), [step, state]);
  const [saver] = useState(() => new WizardDraftSaver(payload, resumed));
  // Said once the wizard is gone, by a menu link for one: nothing on it can say so.
  const t = useTranslations('budgets');
  const leftUnsaved = useRef('');
  useEffect(() => {
    leftUnsaved.current = t('wizardDraft.leftUnsaved');
  }, [t]);
  const status = useSyncExternalStore(saver.subscribe, saver.getStatus, saver.getStatus);

  useEffect(() => {
    if (enabled) saver.update(payload);
  }, [enabled, payload, saver]);

  useEffect(() => {
    if (!enabled) return;
    saver.attach();
    // The last moment a page is sure to run before it is closed or reloaded.
    const saveWhenHidden = () => {
      if (document.visibilityState === 'hidden') void saver.flush();
    };
    document.addEventListener('visibilitychange', saveWhenHidden);
    const releaseReload = onBeforeAppReload(() => saver.settle());
    return () => {
      releaseReload();
      document.removeEventListener('visibilitychange', saveWhenHidden);
      void saver.detach().then((isKept) => {
        if (!isKept) toast.error(leftUnsaved.current);
      });
    };
  }, [enabled, saver]);

  return { saver, status };
}
