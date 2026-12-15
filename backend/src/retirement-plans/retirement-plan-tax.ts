import { EntityManager } from "typeorm";
import type { TaxYearRange } from "../built-in-reports/dto/tax-summary.dto";
import type { RetirementPlanTaxTreatment } from "./entities/retirement-plan-kind.entity";
import type { RetirementPlanRow } from "./retirement-plan-row";
import {
  loadCategoryParents,
  loadRetirementPlanRows,
} from "./retirement-plan-rows";
import {
  loadPlanViews,
  planDeadlines,
  planKindMatchers,
} from "./retirement-plan-view";
import { isAligned, windowOf } from "./retirement-plan-window";

/**
 * The plan rows the Tax Summary reads (docs/specs/retirement-accounts.md
 * section 8): each treated kind's contributions of the plan year named by the
 * tax year, and every ledger row a treated kind counts, which the category
 * read then leaves out (RA-5). Read through the page's own loader (RA-4).
 */

/** One kind with a tax treatment, and the rows its window of the year holds. */
export interface RetirementPlanTaxKind {
  planId: string;
  planName: string;
  kindId: string;
  kindName: string;
  treatment: RetirementPlanTaxTreatment;
  taxFormId: string | null;
  taxFormLineId: string | null;
  taxFormCopy: string | null;
  /** The plan's window of the tax year, both ends inclusive. */
  startDate: string;
  endDate: string;
  /** The window is the tax year itself. */
  aligned: boolean;
  /** At least one. */
  rows: RetirementPlanRow[];
}

export interface RetirementPlanTaxRows {
  kinds: RetirementPlanTaxKind[];
  /** {@link ledgerRowKey} of both legs of every row a treated kind counted, whatever its plan year. */
  countedKeys: ReadonlySet<string>;
}

export interface RetirementPlanTaxInput {
  taxYear: TaxYearRange;
  /** The report's currency, which the rows' rate basis targets. */
  convertTo: string;
  /**
   * The incoming-leg dates of the transfers the category read returned: a
   * plan judges a transfer by that leg's date, which nothing keeps equal to
   * the outgoing leg's, so it may lie outside the tax year.
   */
  incomingDates: readonly string[];
}

/** A register row, or one split line of it, as one key. */
export function ledgerRowKey(
  transactionId: string,
  splitId: string | null | undefined,
): string {
  return `${transactionId}|${splitId ?? ""}`;
}

/** The keys of a plan row's own leg and of the leg its money left from. */
function ledgerKeysOf(row: RetirementPlanRow): string[] {
  const { outgoing } = row;
  if (!outgoing) return [ledgerRowKey(row.transactionId, row.splitId)];
  // When the money left through a split line, `splitId` is that line, on the
  // outgoing transaction; the plan's own row is whole.
  const ownSplitId = outgoing.splitId === null ? row.splitId : null;
  return [
    ledgerRowKey(row.transactionId, ownSplitId),
    ledgerRowKey(outgoing.transactionId, outgoing.splitId),
  ];
}

/**
 * Every plan that has a kind with a treatment and an account is read once,
 * over one range reaching its window, the tax year and `incomingDates`, with
 * all its kinds: an untreated kind that comes first takes the row, which then
 * stays with its category. Runs on the caller's transaction; the reads are
 * awaited in turn. No such plan means no row query.
 */
export async function loadRetirementPlanTaxRows(
  m: EntityManager,
  userId: string,
  { taxYear, convertTo, incomingDates }: RetirementPlanTaxInput,
): Promise<RetirementPlanTaxRows> {
  const plans = (await loadPlanViews(m, userId)).filter(
    (plan) =>
      plan.accounts.length > 0 &&
      plan.kinds.some((kind) => kind.taxTreatment !== null),
  );
  const kinds: RetirementPlanTaxKind[] = [];
  const countedKeys = new Set<string>();
  if (plans.length === 0) return { kinds, countedKeys };

  const parents = await loadCategoryParents(
    m,
    userId,
    plans.flatMap((plan) => plan.kinds),
  );
  for (const plan of plans) {
    const { defaults, stored } = planDeadlines(plan);
    const { startDate, endDate } = windowOf(defaults, stored, taxYear.year);
    const dates = [
      startDate,
      endDate,
      taxYear.startDate,
      taxYear.endDate,
      ...incomingDates,
    ].sort();
    const rows = await loadRetirementPlanRows(
      m,
      userId,
      plan.id,
      planKindMatchers(plan),
      { startDate: dates[0], endDate: dates[dates.length - 1] },
      convertTo,
      parents,
    );
    for (const kind of plan.kinds) {
      if (kind.taxTreatment === null) continue;
      const counted = rows.filter((row) => row.kindId === kind.id);
      for (const row of counted) {
        for (const key of ledgerKeysOf(row)) countedKeys.add(key);
      }
      const inWindow = counted.filter(
        (row) => row.date >= startDate && row.date <= endDate,
      );
      if (inWindow.length === 0) continue;
      kinds.push({
        planId: plan.id,
        planName: plan.name,
        kindId: kind.id,
        kindName: kind.name,
        treatment: kind.taxTreatment,
        taxFormId: kind.taxFormId,
        taxFormLineId: kind.taxFormLineId,
        taxFormCopy: kind.taxFormCopy,
        startDate,
        endDate,
        aligned: isAligned({ startDate, endDate }, taxYear),
        rows: inWindow,
      });
    }
  }
  return { kinds, countedKeys };
}
