import { DataSource } from "typeorm";
import { ReportCurrencyService } from "../built-in-reports/report-currency.service";
import { withScopedDb } from "../common/db/scoped-db";
import { UserPreference } from "../users/entities/user-preference.entity";
import { PlanKindMatcher, RetirementPlanRow } from "./retirement-plan-row";
import {
  type CategoryParents,
  loadCategoryParents,
  loadRetirementPlanRows,
} from "./retirement-plan-rows";
import {
  assembleRetirementPlanSummary,
  RetirementPlanSummary,
} from "./retirement-plan-summary";
import { loadPlanViews, RetirementPlanView } from "./retirement-plan-view";
import {
  isAlignedToTaxYear,
  planYearOf,
  windowOf,
  type PlanDeadlineDefaults,
  type StoredDeadlines,
} from "./retirement-plan-window";

/**
 * `GET /retirement-plans/summary` (docs/specs/retirement-accounts.md section
 * 6.7): every plan's summary for one year, or for the plan year today falls in
 * when none is given, per plan. Reads each plan's rows once through the shared
 * loader inside one `withScopedDb`, then converts them at the plan's currency
 * (each row at its own rate, `ReportCurrencyService.buildConverter`) and
 * assembles the figures with `assembleRetirementPlanSummary`.
 */

/** One plan's read, before conversion. */
interface PlanRead {
  plan: RetirementPlanView;
  defaults: PlanDeadlineDefaults;
  stored: StoredDeadlines;
  taxYear: number;
  rows: RetirementPlanRow[];
  /** True when the rows start before this year's window. */
  reachesBack: boolean;
}

function defaultsOf(plan: RetirementPlanView): PlanDeadlineDefaults {
  return {
    deadlineMonth: plan.deadlineMonth,
    deadlineDay: plan.deadlineDay,
    deadlineYearOffset: plan.deadlineYearOffset,
  };
}

/**
 * The first date the rows must cover: the start of the year's window, or of
 * the earliest year a CUMULATIVE limit has a figure for when that is earlier
 * and not after the year (the span `limitSummary` reads).
 */
function rowsStart(
  plan: RetirementPlanView,
  defaults: PlanDeadlineDefaults,
  stored: StoredDeadlines,
  taxYear: number,
): string {
  const firstYears = plan.limits
    .filter((limit) => limit.roomMode === "CUMULATIVE")
    .flatMap((limit) => limit.years.map((y) => y.taxYear))
    .filter((year) => year <= taxYear);
  const from = Math.min(taxYear, ...firstYears);
  return windowOf(defaults, stored, from).startDate;
}

export async function loadRetirementPlanSummaries(
  dataSource: DataSource,
  currency: ReportCurrencyService,
  userId: string,
  taxYear: number | undefined,
  today: string,
): Promise<RetirementPlanSummary[]> {
  const { reads, start } = await withScopedDb(dataSource, async (m) => {
    const plans = await loadPlanViews(m, userId);
    const preference = await m.findOne(UserPreference, { where: { userId } });
    const reads: PlanRead[] = [];
    // The owner's category tree, read once for every plan rather than per plan.
    const parents: CategoryParents = await loadCategoryParents(
      m,
      userId,
      plans.flatMap((plan) => plan.kinds),
    );
    for (const plan of plans) {
      const defaults = defaultsOf(plan);
      const stored: StoredDeadlines = new Map(
        plan.years.flatMap((y) =>
          y.deadline === null ? [] : [[y.taxYear, y.deadline] as const],
        ),
      );
      const year = taxYear ?? planYearOf(defaults, stored, today);
      const kinds: PlanKindMatcher[] = plan.kinds.map((k) => ({
        id: k.id,
        categoryId: k.categoryId,
        payeeId: k.payeeId,
        matchTransfersIn: k.matchTransfersIn,
      }));
      const start = rowsStart(plan, defaults, stored, year);
      const reachesBack = start < windowOf(defaults, stored, year).startDate;
      const rows =
        plan.accounts.length === 0
          ? []
          : await loadRetirementPlanRows(
              m,
              userId,
              plan.id,
              kinds,
              {
                startDate: start,
                endDate: windowOf(defaults, stored, year).endDate,
              },
              plan.currencyCode,
              parents,
            );
      reads.push({ plan, defaults, stored, taxYear: year, rows, reachesBack });
    }
    return {
      reads,
      start: [
        preference?.taxYearStartMonth,
        preference?.taxYearStartDay,
      ] as const,
    };
  });

  const summaries: RetirementPlanSummary[] = [];
  for (const read of reads) {
    const { plan, defaults, stored } = read;
    // Awaited in turn: either may read through a scoped transaction, and
    // concurrent queries on one would share its single connection.
    // A read reaching back past this year's window (a CUMULATIVE span) does
    // not backfill that history from the provider while a person waits
    // (`fetchMissing: false`); a row with no stored rate withholds its figure
    // and names its currency. A one-year read fetches a missing rate as the
    // Tax Summary does, so the two surfaces agree on the same rows.
    const convert = await currency.buildConverter(
      read.rows,
      plan.currencyCode,
      read.reachesBack ? { fetchMissing: false } : undefined,
    );
    const places = await currency.getReportPlaces(plan.currencyCode);
    summaries.push(
      assembleRetirementPlanSummary({
        plan: {
          id: plan.id,
          name: plan.name,
          holderName: plan.holderName,
          currencyCode: plan.currencyCode,
          defaults,
          storedDeadlines: stored,
        },
        taxYear: read.taxYear,
        aligned: isAlignedToTaxYear(
          windowOf(defaults, stored, read.taxYear),
          read.taxYear,
          ...start,
        ),
        kinds: plan.kinds.map((k) => ({
          id: k.id,
          name: k.name,
          limitId: k.limitId,
          tracked:
            k.categoryId !== null || k.payeeId !== null || k.matchTransfersIn,
        })),
        limits: plan.limits.map((l) => ({
          id: l.id,
          name: l.name,
          roomMode: l.roomMode,
          years: new Map(l.years.map((y) => [y.taxYear, String(y.amount)])),
        })),
        rows: read.rows,
        convert,
        places,
      }),
    );
  }
  return summaries;
}
