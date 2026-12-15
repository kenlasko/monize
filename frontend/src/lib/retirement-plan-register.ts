import { buildReportRegisterHref } from '@/lib/transactions-href';
import type { RetirementPlan, RetirementPlanKind } from '@/types/retirement-plan';

/** The window a plan year's rows are read in, as the summary names it. */
export interface RegisterWindow {
  startDate: string;
  endDate: string;
}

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
 * goes through `categoryId` alone. A transfers-in kind with neither uses the
 * `transfer` pseudo-category. Null when no account of the plan is in the
 * window: a link to every account would show rows that are not the plan's.
 *
 * The register shows more than the kind counts: both legs of a transfer, rows
 * a kind earlier in the order already took, and transfers between the plan's
 * own accounts.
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
    categoryId: hasCategory ? kind.categoryId : hasPayee ? undefined : 'transfer',
    payeeIds: hasPayee ? [kind.payeeId as string] : undefined,
  });
}

/** The transfers the plan's kinds did not match: the transfer rows of its accounts in the window. */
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
  });
}
