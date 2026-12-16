import { DataSource } from "typeorm";
import {
  type RawRateBasis,
  type ReportConverter,
  ReportCurrencyService,
} from "../built-in-reports/report-currency.service";
import { withScopedDb } from "../common/db/scoped-db";
import {
  RETIREMENT_PLAN_MAX_TAX_YEAR,
  RETIREMENT_PLAN_MIN_TAX_YEAR,
} from "./retirement-plan-limits";
import { UserPreference } from "../users/entities/user-preference.entity";
import { RetirementPlanRow } from "./retirement-plan-row";
import type { RetirementPlanProjectionsService } from "../retirement-plan-projections/retirement-plan-projections.service";
import type {
  ProjectedPlanLeg,
  ProjectionInput,
} from "./retirement-plan-projection";
import {
  type CategoryParents,
  firstMatchingKind,
  loadCategoryParents,
  loadRetirementPlanRows,
} from "./retirement-plan-rows";
import {
  assembleRetirementPlanSummary,
  RetirementPlanSummary,
} from "./retirement-plan-summary";
import {
  loadPlanViews,
  planDeadlines,
  planKindMatchers,
  RetirementPlanView,
} from "./retirement-plan-view";
import {
  isAlignedToTaxYear,
  planYearOf,
  windowOf,
  type PlanDeadlineDefaults,
  type StoredDeadlines,
} from "./retirement-plan-window";

/**
 * The plans' summaries (docs/specs/retirement-accounts.md section 6.7):
 * `GET /retirement-plans/summary` for one year of every plan, and
 * `GET /retirement-plans/years` for every year a plan has contributions in.
 * Both read a plan's rows once through the shared loader inside one
 * `withScopedDb`, then convert them at the plan's currency (each row at its
 * own rate, `ReportCurrencyService.buildConverter`) and assemble each year
 * with `assembleRetirementPlanSummary`.
 */

/** Every year of one plan that the page lists, newest first. */
export interface RetirementPlanYears {
  planId: string;
  /** The plan year today falls in; always one of `years`. */
  currentYear: number;
  years: RetirementPlanSummary[];
}

/** One plan's read, before conversion. */
interface PlanRead {
  plan: RetirementPlanView;
  defaults: PlanDeadlineDefaults;
  stored: StoredDeadlines;
  currentYear: number;
  /** The years to assemble, in the order they are answered. */
  years: number[];
  rows: RetirementPlanRow[];
  /** Rows from this date on may have a missing rate fetched (`planConverter`). */
  fetchRatesFrom: string;
}

/** A plan and the dates its windows derive from. */
type PlanDates = Pick<PlanRead, "plan" | "defaults" | "stored" | "currentYear">;

/** What to read for a plan, and which years to answer once its rows are in. */
interface YearChoice {
  startDate: string;
  endDate: string;
  fetchRatesFrom: string;
  years: (rows: readonly RetirementPlanRow[]) => number[];
}

type TaxYearStart = readonly [
  month: number | null | undefined,
  day: number | null | undefined,
];

/**
 * The first date one year's rows must cover: the start of its window, or of
 * the earliest year a CUMULATIVE limit has a figure for when that is earlier
 * and not after the year (the span `limitSummary` reads).
 */
function rowsStart(dates: PlanDates, taxYear: number): string {
  const firstYears = dates.plan.limits
    .filter((limit) => limit.roomMode === "CUMULATIVE")
    .flatMap((limit) => limit.years.map((y) => y.taxYear))
    .filter((year) => year <= taxYear);
  const from = Math.min(taxYear, ...firstYears);
  return windowOf(dates.defaults, dates.stored, from).startDate;
}

function oneYear(dates: PlanDates, taxYear: number): YearChoice {
  const window = windowOf(dates.defaults, dates.stored, taxYear);
  return {
    startDate: rowsStart(dates, taxYear),
    endDate: window.endDate,
    fetchRatesFrom: window.startDate,
    years: () => [taxYear],
  };
}

/**
 * Every year from the first with a counted contribution through the current
 * one, gaps included, and any other year that has a contribution or an entered
 * figure, so a figure the user entered is shown even in a year with no
 * contributions.
 */
function everyYear(dates: PlanDates): YearChoice {
  const { plan, defaults, stored, currentYear } = dates;
  const window = (year: number) => windowOf(defaults, stored, year);
  return {
    startDate: window(RETIREMENT_PLAN_MIN_TAX_YEAR).startDate,
    endDate: window(RETIREMENT_PLAN_MAX_TAX_YEAR).endDate,
    fetchRatesFrom: window(currentYear).startDate,
    years: (rows) => {
      const counted = rows
        .filter((row) => row.kindId !== null)
        .map((row) => planYearOf(defaults, stored, row.date));
      const entered = plan.limits.flatMap((l) => l.years.map((y) => y.taxYear));
      const years = new Set([...counted, ...entered]);
      const first = counted.reduce((a, b) => Math.min(a, b), currentYear);
      for (let year = first; year <= currentYear; year += 1) years.add(year);
      return [...years].sort((a, b) => b - a);
    },
  };
}

/** Every plan of the owner with the rows its chosen years need. */
async function readPlans(
  dataSource: DataSource,
  userId: string,
  today: string,
  choose: (dates: PlanDates) => YearChoice,
): Promise<{
  reads: PlanRead[];
  start: TaxYearStart;
  parents: CategoryParents;
}> {
  return withScopedDb(dataSource, async (m) => {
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
      const { defaults, stored } = planDeadlines(plan);
      const currentYear = planYearOf(defaults, stored, today);
      const dates = { plan, defaults, stored, currentYear };
      const choice = choose(dates);
      const rows =
        plan.accounts.length === 0
          ? []
          : await loadRetirementPlanRows(
              m,
              userId,
              plan.id,
              planKindMatchers(plan),
              { startDate: choice.startDate, endDate: choice.endDate },
              plan.currencyCode,
              parents,
            );
      reads.push({
        ...dates,
        years: choice.years(rows),
        rows,
        fetchRatesFrom: choice.fetchRatesFrom,
      });
    }
    return {
      reads,
      start: [preference?.taxYearStartMonth, preference?.taxYearStartDay],
      parents,
    };
  });
}

/**
 * Converts a plan's rows into its currency. The year asked for fetches a
 * missing rate as the Tax Summary does, so the two surfaces agree on the same
 * rows. Rows before it are history: backfilling that from the provider would
 * hold a person waiting (`fetchMissing: false`), so one with no stored rate
 * withholds its figure and names its currency.
 */
async function planConverter(
  currency: ReportCurrencyService,
  { rows, fetchRatesFrom, plan }: PlanRead,
): Promise<ReportConverter> {
  const history = rows.filter((row) => row.date < fetchRatesFrom);
  const recent = rows.filter((row) => row.date >= fetchRatesFrom);
  const convert = await currency.buildConverter(recent, plan.currencyCode);
  if (history.length === 0) return convert;
  const convertHistory = await currency.buildConverter(
    history,
    plan.currencyCode,
    { fetchMissing: false },
  );
  const historyRows = new Set<RawRateBasis>(history);
  return (amount, row) =>
    (historyRows.has(row) ? convertHistory : convert)(amount, row);
}

/** Where the summaries read what they need beyond the plan's own rows. */
export interface SummarySources {
  currency: ReportCurrencyService;
  projections: RetirementPlanProjectionsService;
}

/** What a read of the owner's plans shares across them. */
interface SharedRead {
  userId: string;
  today: string;
  start: TaxYearStart;
  parents: CategoryParents;
}

/**
 * The current plan year's scheduled occurrences (section 16), each leg
 * matched to a kind by the rule a posted row is matched by (RA-2) and priced
 * into the plan's currency at the rate a posting today would take.
 */
async function projectionInput(
  sources: SummarySources,
  read: PlanRead,
  shared: SharedRead,
): Promise<ProjectionInput> {
  const { plan, defaults, stored, currentYear } = read;
  const window = windowOf(defaults, stored, currentYear);
  const { legs, schedules } = await sources.projections.scheduledContributions(
    shared.userId,
    plan.accounts,
    { from: window.startDate, through: window.endDate },
  );
  const kinds = planKindMatchers(plan);
  const matched = legs.map((leg): ProjectedPlanLeg => ({
    ...leg,
    kindId: firstMatchingKind(
      kinds,
      {
        categoryId: leg.categoryId,
        payeeId: leg.payeeId,
        transferIn: leg.transferIn,
      },
      shared.parents,
    ),
    currency_code: leg.currencyCode,
    tx_date: shared.today,
    own_rate: null,
  }));
  // No leg, no rate to load: the converter is never asked.
  const convert: ReportConverter =
    matched.length === 0
      ? () => null
      : await sources.currency.buildConverter(matched, plan.currencyCode);
  return {
    from: window.startDate,
    through: window.endDate,
    legs: matched,
    schedules,
    convert,
  };
}

/** One plan's years, assembled from its one read. */
async function summariesOf(
  sources: SummarySources,
  read: PlanRead,
  shared: SharedRead,
): Promise<RetirementPlanSummary[]> {
  const { currency } = sources;
  const { start } = shared;
  const { plan, defaults, stored, rows } = read;
  // Awaited in turn: either may read through a scoped transaction, and
  // concurrent queries on one would share its single connection.
  const convert = await planConverter(currency, read);
  const places = await currency.getReportPlaces(plan.currencyCode);
  const projection = read.years.includes(read.currentYear)
    ? await projectionInput(sources, read, shared)
    : undefined;
  const input = {
    plan: {
      id: plan.id,
      name: plan.name,
      holderName: plan.holderName,
      currencyCode: plan.currencyCode,
      defaults,
      storedDeadlines: stored,
    },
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
    rows,
    convert,
    places,
  };
  return read.years.map((taxYear) =>
    assembleRetirementPlanSummary({
      ...input,
      taxYear,
      projection: taxYear === read.currentYear ? projection : undefined,
      aligned: isAlignedToTaxYear(
        windowOf(defaults, stored, taxYear),
        taxYear,
        ...start,
      ),
    }),
  );
}

/**
 * Every plan's summary for `taxYear`, or for the plan year `today` falls in
 * when none is given, per plan.
 */
export async function loadRetirementPlanSummaries(
  dataSource: DataSource,
  sources: SummarySources,
  userId: string,
  taxYear: number | undefined,
  today: string,
): Promise<RetirementPlanSummary[]> {
  const { reads, start, parents } = await readPlans(
    dataSource,
    userId,
    today,
    (dates) => oneYear(dates, taxYear ?? dates.currentYear),
  );
  const shared = { userId, today, start, parents };
  const summaries: RetirementPlanSummary[] = [];
  for (const read of reads) {
    summaries.push(...(await summariesOf(sources, read, shared)));
  }
  return summaries;
}

/** Every plan with each of its years (`everyYear`), newest first. */
export async function loadRetirementPlanYears(
  dataSource: DataSource,
  sources: SummarySources,
  userId: string,
  today: string,
): Promise<RetirementPlanYears[]> {
  const { reads, start, parents } = await readPlans(
    dataSource,
    userId,
    today,
    everyYear,
  );
  const shared = { userId, today, start, parents };
  const plans: RetirementPlanYears[] = [];
  for (const read of reads) {
    plans.push({
      planId: read.plan.id,
      currentYear: read.currentYear,
      years: await summariesOf(sources, read, shared),
    });
  }
  return plans;
}
