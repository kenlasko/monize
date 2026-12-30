import '@/lib/zodConfig';
import { z } from 'zod';
import { createLogger } from '@/lib/logger';
import { FREQUENCY_VALUES } from '@/types/scheduled-transaction';
import {
  isWhatIfFrequency,
  WHAT_IF_MAX_CHANGES,
  WHAT_IF_MAX_SHIFT_DAYS,
  WHAT_IF_MAX_SLOTS,
  WHAT_IF_PLAN_KEY,
  type WhatIfChange,
} from './plan';

const logger = createLogger('WhatIfStorage');

/** The stored shape's version; another one is ignored, never migrated. */
const PLAN_VERSION = 1;

/** Whose plan it is: the signed-in person, and the owner they act for. */
export interface WhatIfOwner {
  userId: string;
  actingAsUserId: string | null;
}

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => !Number.isNaN(Date.parse(value)));
const money = z.number().finite().min(-999999999999).max(999999999999);
const frequency = z.enum(FREQUENCY_VALUES).refine(isWhatIfFrequency);
const base = { id: z.guid(), enabled: z.boolean() };
const ofBill = { scheduleId: z.guid(), scheduleName: z.string().max(255) };

const changeSchema = z.discriminatedUnion('kind', [
  z.object({
    ...base,
    ...ofBill,
    kind: z.literal('occurrences'),
    slots: z.array(day).min(1).max(WHAT_IF_MAX_SLOTS),
    skip: z.boolean(),
    amount: money.nullable(),
    shiftDays: z.number().int().min(-WHAT_IF_MAX_SHIFT_DAYS).max(WHAT_IF_MAX_SHIFT_DAYS).nullable(),
  }),
  z.object({
    ...base,
    ...ofBill,
    kind: z.literal('schedule'),
    from: day,
    stop: z.boolean(),
    amount: money.nullable(),
    firstDate: day.nullable(),
    frequency: frequency.nullable(),
  }),
  z.object({
    ...base,
    kind: z.literal('new'),
    name: z.string().min(1).max(255),
    accountId: z.guid(),
    transferAccountId: z.guid().nullable(),
    categoryId: z.guid().nullable(),
    amount: money,
    date: day,
    frequency,
    payments: z.number().int().min(1).max(999).nullable(),
  }),
]);

const planSchema = z.object({
  version: z.literal(PLAN_VERSION),
  userId: z.string(),
  actingAsUserId: z.string().nullable(),
  changes: z.array(z.unknown()),
});

/** This owner's stored plan; a change that does not parse is left out. */
export function readWhatIfPlan(owner: WhatIfOwner): WhatIfChange[] {
  if (typeof window === 'undefined') return [];
  try {
    const stored = window.localStorage.getItem(WHAT_IF_PLAN_KEY);
    if (stored === null) return [];
    const plan = planSchema.safeParse(JSON.parse(stored));
    if (!plan.success) return [];
    if (plan.data.userId !== owner.userId || plan.data.actingAsUserId !== owner.actingAsUserId) return [];
    return plan.data.changes
      .flatMap((change) => {
        const parsed = changeSchema.safeParse(change);
        return parsed.success ? [parsed.data] : [];
      })
      .slice(0, WHAT_IF_MAX_CHANGES);
  } catch (error) {
    logger.warn('Failed to read the What If plan:', error);
    return [];
  }
}

export function writeWhatIfPlan(owner: WhatIfOwner, changes: readonly WhatIfChange[]): void {
  if (typeof window === 'undefined') return;
  try {
    if (changes.length === 0) {
      window.localStorage.removeItem(WHAT_IF_PLAN_KEY);
      return;
    }
    window.localStorage.setItem(
      WHAT_IF_PLAN_KEY,
      JSON.stringify({ version: PLAN_VERSION, ...owner, changes }),
    );
  } catch (error) {
    logger.warn('Failed to keep the What If plan:', error);
  }
}
