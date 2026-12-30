'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { WHAT_IF_PLAN_KEY, type WhatIfChange } from '@/lib/what-if/plan';
import { readWhatIfPlan, writeWhatIfPlan, type WhatIfOwner } from '@/lib/what-if/plan-storage';
import { useAuthStore } from '@/store/authStore';
import type { ScheduledTransaction } from '@/types/scheduled-transaction';

export interface WhatIfPlan {
  changes: WhatIfChange[];
  /** Add the change, or replace the one with its id. */
  put: (change: WhatIfChange) => void;
  remove: (ids: readonly string[]) => void;
  /** Take one payment off a change, and the change once it has none left. */
  removeSlot: (id: string, slot: string) => void;
  clear: () => void;
}

const NO_CHANGES: WhatIfChange[] = [];

const read = (owner: WhatIfOwner | null) => ({ owner, changes: owner ? readWhatIfPlan(owner) : NO_CHANGES });

/**
 * The changes that are not a real schedule yet: a made-up item that is among
 * `schedules` has been applied.
 */
export function unapplied(
  changes: WhatIfChange[],
  schedules: readonly ScheduledTransaction[],
): WhatIfChange[] {
  const stored = new Set(schedules.map((s) => s.id));
  return changes.filter((change) => change.kind !== 'new' || !stored.has(change.id));
}

/**
 * This browser's What If plan, for the person signed in and the account they
 * act for (docs/specs/bills-what-if.md section 7).
 */
export function useWhatIfPlan(): WhatIfPlan {
  const userId = useAuthStore((state) => state.user?.id ?? null);
  const actingAsUserId = useAuthStore((state) => state.actingAsUserId);
  const owner = useMemo<WhatIfOwner | null>(
    () => (userId === null ? null : { userId, actingAsUserId }),
    [userId, actingAsUserId],
  );
  const [held, setHeld] = useState(() => read(owner));
  // Another person's plan is never shown, not even for the frame an effect takes.
  if (held.owner !== owner) setHeld(read(owner));

  // Another tab changed the plan: taken over here, or this tab's next change
  // would write its own older one back. `key` is null when all is cleared.
  useEffect(() => {
    const follow = ({ key }: StorageEvent) => {
      if (key === WHAT_IF_PLAN_KEY || key === null) setHeld(read(owner));
    };
    window.addEventListener('storage', follow);
    return () => window.removeEventListener('storage', follow);
  }, [owner]);

  // What the next change builds on, so that two made in one go both count.
  const latest = useRef(held);
  useEffect(() => {
    latest.current = held;
  }, [held]);
  const update = useCallback((next: (changes: WhatIfChange[]) => WhatIfChange[]) => {
    const { owner: of, changes } = latest.current;
    latest.current = { owner: of, changes: next(changes) };
    if (of) writeWhatIfPlan(of, latest.current.changes);
    setHeld(latest.current);
  }, []);

  return {
    changes: held.changes,
    put: useCallback(
      (change) =>
        update((prev) =>
          prev.some((c) => c.id === change.id)
            ? prev.map((c) => (c.id === change.id ? change : c))
            : [...prev, change],
        ),
      [update],
    ),
    remove: useCallback((ids) => update((prev) => prev.filter((c) => !ids.includes(c.id))), [update]),
    removeSlot: useCallback(
      (id, slot) =>
        update((prev) =>
          prev.flatMap((c) => {
            if (c.id !== id || c.kind !== 'occurrences') return [c];
            const slots = c.slots.filter((s) => s !== slot);
            return slots.length > 0 ? [{ ...c, slots }] : [];
          }),
        ),
      [update],
    ),
    clear: useCallback(() => update(() => []), [update]),
  };
}
