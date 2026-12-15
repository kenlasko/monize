import { useCallback, useEffect, useRef, useState } from 'react';
import { clamp } from '@/lib/clamp';
import { createLogger } from '@/lib/logger';
import { retirementPlansApi } from '@/lib/retirement-plans';
import {
  RETIREMENT_PLAN_MAX_TAX_YEAR,
  RETIREMENT_PLAN_MIN_TAX_YEAR,
  type RetirementPlanSummary,
} from '@/types/retirement-plan';

const logger = createLogger('RetirementPlanYear');

/** A summary kept with the plan and year it answers. */
interface YearAnswer {
  planId: string;
  year: number;
  summary: RetirementPlanSummary;
}

/** The (plan, year) a failed fetch was for. */
interface YearFailure {
  planId: string;
  year: number;
}

export interface RetirementPlanYearState {
  year: number;
  /** The summary of `year` for this plan; null while it loads or after it failed. */
  summary: RetirementPlanSummary | null;
  /** The year's summary could not be read and none is held for it. */
  failed: boolean;
  /** A re-read failed; `summary` is the earlier answer for the same year. */
  refreshFailed: boolean;
  canStepBack: boolean;
  canStepForward: boolean;
  step: (delta: -1 | 1) => void;
  retry: () => void;
  /** Re-reads the year now showing; the old figures stay until the answer arrives. */
  refresh: () => Promise<void>;
}

/**
 * One plan card's year: the plan year today falls in, as the page's latest
 * load answers it (an edited deadline can move it), until the stepper is used,
 * then whatever year it has moved to. Each answer is kept
 * with the (plan, year) it was fetched for and shown only while both still
 * match, and only the newest request's answer or failure counts: two quick
 * steps end on the second, and a read from before a save never replaces the
 * one after it.
 *
 * `refreshVersion` is the page's counter: a change re-reads the year showing,
 * since the plan or its figures changed under the card.
 */
export function useRetirementPlanYear(
  planId: string,
  initial: RetirementPlanSummary,
  refreshVersion: number,
): RetirementPlanYearState {
  const [steppedYear, setSteppedYear] = useState<number | null>(null);
  const year = steppedYear ?? initial.taxYear;
  const [answer, setAnswer] = useState<YearAnswer>({ planId, year: initial.taxYear, summary: initial });
  const [failure, setFailure] = useState<YearFailure | null>(null);
  const requestedYear = useRef(initial.taxYear);
  const latestRequest = useRef(0);
  const seenVersion = useRef(refreshVersion);

  const request = useCallback(
    async (target: number) => {
      const ticket = ++latestRequest.current;
      try {
        const summaries = await retirementPlansApi.summaries(target);
        const mine = summaries.find((s) => s.planId === planId);
        if (!mine || mine.taxYear !== target) throw new Error('The summary of the plan year did not come back');
        if (ticket !== latestRequest.current) return;
        setAnswer({ planId, year: target, summary: mine });
        setFailure(null);
      } catch (error) {
        logger.error(error);
        if (ticket !== latestRequest.current) return;
        setFailure({ planId, year: target });
      }
    },
    [planId],
  );

  useEffect(() => {
    if (seenVersion.current === refreshVersion) return;
    seenVersion.current = refreshVersion;
    requestedYear.current = year;
    void request(year);
  }, [refreshVersion, request, year]);

  const step = (delta: -1 | 1) => {
    const next = clamp(year + delta, RETIREMENT_PLAN_MIN_TAX_YEAR, RETIREMENT_PLAN_MAX_TAX_YEAR);
    if (next === year) return;
    requestedYear.current = next;
    setSteppedYear(next);
    setFailure(null);
    void request(next);
  };

  const retry = () => {
    setFailure(null);
    void request(year);
  };

  const loaded = initial.taxYear === year ? initial : null;
  const summary = answer.planId === planId && answer.year === year ? answer.summary : loaded;
  const failedHere = failure?.planId === planId && failure.year === year;

  return {
    year,
    summary,
    failed: summary === null && failedHere,
    refreshFailed: summary !== null && failedHere,
    canStepBack: year > RETIREMENT_PLAN_MIN_TAX_YEAR,
    canStepForward: year < RETIREMENT_PLAN_MAX_TAX_YEAR,
    step,
    retry,
    refresh: () => request(requestedYear.current),
  };
}
