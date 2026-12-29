import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { onBeforeAppReload } from '@/lib/before-reload';
import type { StoredBudgetDraft } from '@/lib/budget-wizard-draft';
import { encodeWizardDraft } from './utils/wizard-draft-format';
import { WizardDraftSaver, type DraftStatus } from './utils/wizard-draft-saver';
import type { WizardState } from './BudgetWizard';

/** Saves the wizard's step and state as they change; does nothing when not `enabled`. */
export function useWizardDraft(
  step: number,
  state: WizardState,
  enabled: boolean,
  resumed?: Omit<StoredBudgetDraft, 'payload' | 'formatVersion'>,
): { saver: WizardDraftSaver; status: DraftStatus } {
  const payload = useMemo(() => encodeWizardDraft({ step, state }), [step, state]);
  const [saver] = useState(() => new WizardDraftSaver(payload, resumed));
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
      saver.detach();
    };
  }, [enabled, saver]);

  return { saver, status };
}
