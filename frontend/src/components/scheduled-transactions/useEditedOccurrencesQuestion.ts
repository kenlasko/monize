import { useState } from 'react';
import { createLogger } from '@/lib/logger';
import { scheduledTransactionsApi } from '@/lib/scheduled-transactions';
import {
  scheduleEditImpact,
  storedOccurrenceTemplate,
  type OccurrenceTemplate,
  type ScheduleEditImpact,
} from '@/lib/schedule-edit-impact';
import type { EditedSchedule } from '@/lib/custom-recurrence-edit';
import type { CreateSplitData } from '@/types/transaction';
import type { ScheduledTransaction, ScheduledTransactionOverride } from '@/types/scheduled-transaction';

const logger = createLogger('EditedOccurrences');

/** What the reader chose: go back to the form, or save with these fields added. */
export type EditedOccurrencesAnswer = 'back' | { removeOverrideIds?: string[] };

/**
 * The schedule's edited occurrences: the list read carries the upcoming ones,
 * the single-bill read does not, so they are fetched there. A failed fetch
 * saves without the question, which keeps every edit.
 */
async function readOverrides(schedule: ScheduledTransaction): Promise<ScheduledTransactionOverride[]> {
  if (schedule.futureOverrides) return schedule.futureOverrides;
  try {
    return await scheduledTransactionsApi.getOverrides(schedule.id);
  } catch (error) {
    logger.error('Failed to load the edited occurrences:', error);
    return [];
  }
}

/**
 * Asks, when a schedule is saved, about the occurrences edited on their own
 * that the save would leave different from it (`scheduleEditImpact`). Nothing
 * is written before the answer: the ids to replace travel with the save.
 */
export function useEditedOccurrencesQuestion(
  schedule: ScheduledTransaction | undefined,
  /** The amount and lines as the form opened them, which is what an unedited save sends. */
  opened: () => { amount: number; splits: readonly CreateSplitData[] },
) {
  const [open, setOpen] = useState<{
    impact: ScheduleEditImpact;
    resolve: (answer: EditedOccurrencesAnswer) => void;
  } | null>(null);

  const ask = async (payload: OccurrenceTemplate & EditedSchedule): Promise<EditedOccurrencesAnswer> => {
    if (!schedule) return {};
    const impact = scheduleEditImpact({
      before: storedOccurrenceTemplate(schedule, opened()),
      after: payload,
      stored: schedule,
      edited: payload,
      overrides: await readOverrides(schedule),
    });
    if (impact.differing.length === 0 && impact.offSchedule.length === 0) return {};
    return new Promise((resolve) => setOpen({ impact, resolve }));
  };

  const answer = (value: EditedOccurrencesAnswer) => {
    setOpen(null);
    open?.resolve(value);
  };

  return { ask, impact: open?.impact ?? null, answer };
}
