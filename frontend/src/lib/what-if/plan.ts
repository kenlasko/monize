import type { FrequencyType } from '@/types/scheduled-transaction';

/**
 * A What If plan (docs/specs/bills-what-if.md section 2): changes to the bills
 * and deposits that exist, and ones that do not, held in the browser and drawn
 * as a second forecast. Nothing here is a schedule until it is applied.
 */

/**
 * Where this browser keeps the plan (section 7). It names one account's bills
 * and amounts, so it is in `IDENTITY_SCOPED_LOCAL_KEYS` and carries whose it is.
 */
export const WHAT_IF_PLAN_KEY = 'monize-bills-what-if';

/** The most changes one plan holds; the server's `WHAT_IF_MAX_CHANGES`. */
export const WHAT_IF_MAX_CHANGES = 50;
/** The most payments one change names; the server's `WHAT_IF_MAX_SLOTS`. */
export const WHAT_IF_MAX_SLOTS = 120;
/** The furthest one payment is moved, in days; the server's DTO bound. */
export const WHAT_IF_MAX_SHIFT_DAYS = 366;

interface WhatIfChangeBase {
  /** A UUID: a made-up item becomes the schedule with this id. */
  id: string;
  enabled: boolean;
}

/** For the named payments of one bill: another amount, another day, or a skip. */
export interface WhatIfOccurrenceChange extends WhatIfChangeBase {
  kind: 'occurrences';
  scheduleId: string;
  /** Kept to name the bill once it is gone. */
  scheduleName: string;
  /** The recurrence slots, `YYYY-MM-DD`, in order. */
  slots: string[];
  skip: boolean;
  /** Signed, in the currency the bill settles in; `null` keeps the amount. */
  amount: number | null;
  /** Days from the slot; `null` keeps the day. */
  shiftDays: number | null;
}

/** From one payment on, for good: another amount, day or frequency, or a stop. */
export interface WhatIfScheduleChange extends WhatIfChangeBase {
  kind: 'schedule';
  scheduleId: string;
  scheduleName: string;
  /** The first slot changed, `YYYY-MM-DD`. */
  from: string;
  stop: boolean;
  amount: number | null;
  /** The day the first changed payment falls on instead; `null` keeps it. */
  firstDate: string | null;
  frequency: FrequencyType | null;
}

/** A bill, deposit or transfer that does not exist. */
export interface WhatIfNewItem extends WhatIfChangeBase {
  kind: 'new';
  name: string;
  accountId: string;
  /** Set for a transfer, which leaves `accountId`. */
  transferAccountId: string | null;
  categoryId: string | null;
  /** Signed, in the account's currency. */
  amount: number;
  date: string;
  frequency: FrequencyType;
  /** How many payments; `null` repeats without an end. */
  payments: number | null;
}

export type WhatIfChange = WhatIfOccurrenceChange | WhatIfScheduleChange | WhatIfNewItem;

/** The frequencies the planner offers: every one but a Custom rule. */
export const isWhatIfFrequency = (frequency: FrequencyType): boolean => frequency !== 'CUSTOM';

/** What a new change of the same bill runs into, or `null` when it is free. */
export function clashingChange(
  plan: readonly WhatIfChange[],
  change: WhatIfChange,
): { change: WhatIfChange; slot: string | null } | null {
  if (change.kind === 'new') return null;
  for (const other of plan) {
    if (other.id === change.id || other.kind !== change.kind || other.scheduleId !== change.scheduleId) continue;
    if (other.kind === 'schedule') return { change: other, slot: null };
    if (change.kind !== 'occurrences') continue;
    const slot = change.slots.find((s) => other.slots.includes(s));
    if (slot) return { change: other, slot };
  }
  return null;
}
