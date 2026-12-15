import type { RetirementPlanLimitSummary, RetirementPlanSummary } from '@/types/retirement-plan';

/**
 * Whether a limit is exceeded: by the whole figure, or already by the part
 * that could be converted. A limit with no known room is not.
 */
export function isOverLimit(limit: RetirementPlanLimitSummary): boolean {
  if (limit.room === null) return false;
  return limit.remaining !== null ? limit.remaining < 0 : limit.knownUsed > limit.room;
}

/** A figure is partial: a row had no exchange rate into the plan's currency. */
function isPartial(value: number | null, missingCurrencies: string[]): boolean {
  return value === null || missingCurrencies.length > 0;
}

/**
 * Whether an opened plan year shows anything to look into: a limit with no
 * figure, a partial figure, a kind with nothing to match on, or
 * transfers in that no kind counted. The end of the window coming near is not
 * one: the heading already says it. Nor is a limit exceeded: the bar's color
 * and its note already say so.
 */
export function planYearHasWarning({ limits, kinds, unmatchedTransfersIn }: RetirementPlanSummary): boolean {
  return (
    unmatchedTransfersIn.count > 0 ||
    limits.some(
      (limit) => limit.room === null || isPartial(limit.used, limit.missingCurrencies),
    ) ||
    kinds.some((kind) => !kind.tracked || isPartial(kind.total, kind.missingCurrencies))
  );
}
