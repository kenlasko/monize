import { buildReportRegisterHref } from '@/lib/transactions-href';
import type { RetirementPlan, RetirementPlanKind } from '@/types/retirement-plan';

/** The window a plan year's rows are read in, as the summary names it. */
export interface RegisterWindow {
  startDate: string;
  endDate: string;
}

/**
 * The least amount a transfers-in link lists. A transfer arriving in an
 * account is positive there and one leaving it is negative, so this leaves
 * the plan's withdrawals off the list. It is below any amount a contribution
 * is made in, a coin's included, and not smaller: the register reads it through
 * `parseFloat`, and JavaScript writes 0.0000001 back as `1e-7`.
 */
const MONEY_IN_FROM = '0.000001';

const NO_BROKERAGES: ReadonlySet<string> = new Set();

/**
 * The plan's accounts whose own dates overlap the window, each once, less the
 * brokerage halves in `brokerageIds`: the register has no rows for those and
 * drops them from its selection, and an empty selection there is every
 * account. `validFrom`/`validTo` are inclusive and null means open-ended.
 */
export function planAccountIdsInWindow(
  plan: Pick<RetirementPlan, 'accounts'>,
  window: RegisterWindow,
  brokerageIds: ReadonlySet<string> = NO_BROKERAGES,
): string[] {
  const ids = plan.accounts
    .filter(
      (row) =>
        !brokerageIds.has(row.accountId) &&
        (row.validFrom === null || row.validFrom <= window.endDate) &&
        (row.validTo === null || row.validTo >= window.startDate),
    )
    .map((row) => row.accountId);
  return [...new Set(ids)];
}

/**
 * The register for one kind in one plan year: the plan's accounts, the
 * window's dates, and the kind's category, its payee, or both. The register's
 * category filter includes descendants, as the kind does, so the category id
 * goes through `categoryId` alone. A transfers-in kind lists money in only,
 * and with no category uses the `transfer` pseudo-category. Null when no account of the plan is in the
 * window: a link to every account would show rows that are not the plan's.
 *
 * The register can show more than the kind counts: rows a kind earlier in the
 * order already took, and both legs of a transfer between the plan's own
 * accounts, which cancel. A kind not limited to transfers in counts transfers
 * out as the register lists them.
 */
export function kindRegisterHref(
  plan: Pick<RetirementPlan, 'accounts'>,
  window: RegisterWindow,
  kind: Pick<RetirementPlanKind, 'categoryId' | 'payeeId' | 'matchTransfersIn'>,
  brokerageIds?: ReadonlySet<string>,
): string | null {
  const accountIds = planAccountIdsInWindow(plan, window, brokerageIds);
  if (accountIds.length === 0) return null;
  const hasCategory = kind.categoryId !== null;
  const hasPayee = kind.payeeId !== null;
  if (!hasCategory && !hasPayee && !kind.matchTransfersIn) return null;
  return buildReportRegisterHref(accountIds, {
    startDate: window.startDate,
    endDate: window.endDate,
    categoryId: hasCategory ? kind.categoryId : kind.matchTransfersIn ? 'transfer' : undefined,
    payeeIds: hasPayee ? [kind.payeeId as string] : undefined,
    amountFrom: kind.matchTransfersIn ? MONEY_IN_FROM : undefined,
  });
}

/** The transfers in the plan's kinds did not match: the incoming transfer rows of its accounts in the window. */
export function unmatchedTransfersHref(
  plan: Pick<RetirementPlan, 'accounts'>,
  window: RegisterWindow,
  brokerageIds?: ReadonlySet<string>,
): string | null {
  const accountIds = planAccountIdsInWindow(plan, window, brokerageIds);
  if (accountIds.length === 0) return null;
  return buildReportRegisterHref(accountIds, {
    startDate: window.startDate,
    endDate: window.endDate,
    categoryId: 'transfer',
    amountFrom: MONEY_IN_FROM,
  });
}
