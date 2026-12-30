'use client';

import { useCallback, useDeferredValue, useEffect, useMemo, useState } from 'react';
import type { WhatIfChange } from '@/lib/what-if/plan';
import { buildWhatIfScenario, type WhatIfBaseline, type WhatIfScenario } from '@/lib/what-if/scenario';
import type { Account } from '@/types/account';
import type { ScheduledTransaction } from '@/types/scheduled-transaction';
import { unapplied, useWhatIfPlan, type WhatIfPlan } from './useWhatIfPlan';

/** The form in view: a bill's change or a new item, and the change it edits. */
export interface WhatIfForm {
  kind: 'bill' | 'new';
  editing?: WhatIfChange;
}

export interface WhatIf {
  isOpen: boolean;
  open: () => void;
  close: () => void;
  plan: WhatIfPlan;
  form: WhatIfForm | null;
  showForm: (form: WhatIfForm | null) => void;
  setDraft: (change: WhatIfChange | null) => void;
  /** `null` while the planner is closed or nothing in it is switched on. */
  scenario: WhatIfScenario | null;
}

const NONE: WhatIfChange[] = [];

/**
 * The planner's state and the scenario it draws, with the entry being typed in
 * it. Closed on every visit, and a closed one has no scenario: the chart is its
 * own again (INV-WHATIF-002).
 */
export function useWhatIf(
  enabled: boolean,
  schedules: ScheduledTransaction[],
  accounts: Account[],
  baseline: WhatIfBaseline,
): WhatIf {
  const plan = useWhatIfPlan();
  const [isOpen, setIsOpen] = useState(false);
  const [form, setForm] = useState<WhatIfForm | null>(null);
  const [draft, setDraft] = useState<WhatIfChange | null>(null);
  // Typing stays quick while a long plan is projected behind it.
  const shownDraft = useDeferredValue(draft);

  const showForm = useCallback((next: WhatIfForm | null) => {
    setForm(next);
    setDraft(null);
  }, []);
  const close = useCallback(() => {
    setIsOpen(false);
    showForm(null);
  }, [showForm]);

  const changes = useMemo(() => unapplied(plan.changes, schedules), [plan.changes, schedules]);
  // An item that is a schedule now is done. Off the plan while its schedule is
  // here to say so: posting a one-time one deletes the schedule, and the item
  // would be back to be stored again.
  const { remove } = plan;
  const applied = plan.changes.length === changes.length ? NONE : plan.changes.filter((c) => !changes.includes(c));
  const appliedIds = applied.map((change) => change.id).join();
  useEffect(() => {
    if (appliedIds) remove(appliedIds.split(','));
  }, [appliedIds, remove]);
  const { points, chartCurrency, orderedAccountIds, summary, belowZero, project, projectBelowZero } = baseline;
  const scenario = useMemo(() => {
    if (!enabled || !isOpen) return null;
    // The entry in the form stands in for the change it edits, on or off as that is.
    const stored = shownDraft && changes.find((c) => c.id === shownDraft.id);
    const drawn = shownDraft
      ? [...changes.filter((c) => c !== stored), { ...shownDraft, enabled: stored?.enabled ?? true }]
      : changes;
    return buildWhatIfScenario(schedules, accounts, drawn, {
      points, chartCurrency, orderedAccountIds, summary, belowZero, project, projectBelowZero,
    });
  }, [
    enabled, isOpen, shownDraft, changes, schedules, accounts,
    points, chartCurrency, orderedAccountIds, summary, belowZero, project, projectBelowZero,
  ]);

  return {
    isOpen: enabled && isOpen,
    open: useCallback(() => setIsOpen(true), []),
    close,
    plan: { ...plan, changes },
    form,
    showForm,
    setDraft,
    scenario,
  };
}
