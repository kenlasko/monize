'use client';

import { useCallback, useDeferredValue, useMemo, useState } from 'react';
import type { WhatIfChange } from '@/lib/what-if/plan';
import type { WhatIfNotice } from '@/lib/what-if/compare';
import {
  buildWhatIfScenario,
  whatIfNotices,
  type WhatIfBaseline,
  type WhatIfScenario,
} from '@/lib/what-if/scenario';
import type { Account } from '@/types/account';
import type { ScheduledTransaction } from '@/types/scheduled-transaction';
import type { CashFlowForecast } from '../useCashFlowForecast';
import { useWhatIfPlan, type WhatIfPlan } from './useWhatIfPlan';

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
  /** What to know about the changes of the plan, by id. */
  notices: ReadonlyMap<string, WhatIfNotice>;
}

const NO_NOTICES: ReadonlyMap<string, WhatIfNotice> = new Map();

/**
 * The planner's state and the scenario it draws, with the entry being typed in
 * it. Closed on every visit, and a closed one has no scenario: the chart is its
 * own again (INV-WHATIF-002).
 */
export function useWhatIf(
  enabled: boolean,
  schedules: ScheduledTransaction[],
  accounts: Account[],
  baseline: WhatIfBaseline & Pick<CashFlowForecast, 'loanProjectionStatus'>,
): WhatIf {
  const plan = useWhatIfPlan(schedules);
  const { changes } = plan;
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

  const { points, chartCurrency, orderedAccountIds, summary, belowZero, project, projectBelowZero } = baseline;
  const forecast = useMemo<WhatIfBaseline>(
    () => ({ points, chartCurrency, orderedAccountIds, summary, belowZero, project, projectBelowZero }),
    [points, chartCurrency, orderedAccountIds, summary, belowZero, project, projectBelowZero],
  );
  // While the chart waits for its loans there is nothing to compare with yet.
  const shown = enabled && isOpen && baseline.loanProjectionStatus !== 'loading';
  const scenario = useMemo(() => {
    if (!shown) return null;
    // The entry in the form stands in for the change it edits, on or off as that is.
    const stored = shownDraft && changes.find((c) => c.id === shownDraft.id);
    const drawn = shownDraft
      ? [...changes.filter((c) => c !== stored), { ...shownDraft, enabled: stored?.enabled ?? true }]
      : changes;
    return buildWhatIfScenario(schedules, accounts, drawn, forecast);
  }, [shown, shownDraft, changes, schedules, accounts, forecast]);
  // The line comes first: with a long plan these take a moment more.
  const noticed = useDeferredValue(changes);
  const notices = useMemo(
    () => (shown ? whatIfNotices(schedules, accounts, noticed, forecast) : NO_NOTICES),
    [shown, schedules, accounts, noticed, forecast],
  );

  return {
    isOpen: enabled && isOpen,
    open: useCallback(() => setIsOpen(true), []),
    close,
    plan,
    form,
    showForm,
    setDraft,
    scenario,
    notices,
  };
}
