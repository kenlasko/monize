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
  /** After a save: re-reads the year now showing; its old figures stay until the answer arrives. */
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
 * `refreshVersion` is the page's counter: each change is a new load, whose
 * `initial` is taken as it is when it answers the year showing, and any other
 * year is re-read. A saved year makes the `initial` held then out of date for
 * every year, so it is not shown again.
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
  const [adoptedVersion, setAdoptedVersion] = useState(refreshVersion);
  const [outdated, setOutdated] = useState<RetirementPlanSummary | null>(null);

  if (adoptedVersion !== refreshVersion) {
    setAdoptedVersion(refreshVersion);
    if (initial.taxYear === year) {
      setAnswer({ planId, year, summary: initial });
      setFailure(null);
    }
  }

  const request = useCallback(
    (target: number) => {
      const run = async () => {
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
      };
      return run();
    },
    [planId],
  );

  useEffect(() => {
    if (seenVersion.current === refreshVersion) return;
    seenVersion.current = refreshVersion;
    requestedYear.current = year;
    if (initial.taxYear === year) {
      // The page's load answered this year: a read from before it is dropped.
      latestRequest.current += 1;
      return;
    }
    void request(year);
  }, [refreshVersion, request, year, initial.taxYear]);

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

  const loaded = initial.taxYear === year && initial !== outdated ? initial : null;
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
    refresh: () => {
      setOutdated(initial);
      return request(requestedYear.current);
    },
  };
}
