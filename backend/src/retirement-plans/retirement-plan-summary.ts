import { FxAggregate } from "../common/fx-aggregate";
import type { ReportConverter } from "../built-in-reports/report-currency.service";
import type { RetirementPlanRow } from "./retirement-plan-row";
import {
  planYearOf,
  windowOf,
  type PlanDeadlineDefaults,
  type PlanWindow,
  type StoredDeadlines,
} from "./retirement-plan-window";
import type { RetirementPlanRoomMode } from "./entities/retirement-plan-limit.entity";
import {
  assembleRetirementPlanProjection,
  type LimitStanding,
  type ProjectionInput,
  type RetirementPlanProjection,
} from "./retirement-plan-projection";

/**
 * The summary of one plan for one tax year (docs/specs/retirement-accounts.md
 * section 6.8), assembled from rows already loaded: pure, no database. Every
 * figure folds through `FxAggregate` and is rounded once, at the plan
 * currency's places, as it is read; a row with no rate withholds the total it
 * is part of and names its currency (INV-FX-001, RA-6).
 */

export interface RetirementPlanKindSummary {
  kindId: string;
  name: string;
  limitId: string | null;
  tracked: boolean;
  total: number | null;
  knownTotal: number;
  transactionCount: number;
  missingCurrencies: string[];
}

export interface RetirementPlanLimitSummary {
  limitId: string;
  name: string;
  roomMode: RetirementPlanRoomMode;
  amount: number | null;
  room: number | null;
  used: number | null;
  knownUsed: number;
  remaining: number | null;
  missingYears: number[];
  /** The currencies with no rate among the rows `used` covers, the span's included. */
  missingCurrencies: string[];
}

export interface RetirementPlanSummary {
  planId: string;
  name: string;
  holderName: string | null;
  currencyCode: string;
  taxYear: number;
  window: PlanWindow & { aligned: boolean };
  kinds: RetirementPlanKindSummary[];
  limits: RetirementPlanLimitSummary[];
  unmatchedTransfersIn: {
    count: number;
    total: number | null;
    knownTotal: number;
    missingCurrencies: string[];
  };
  /**
   * The plan year today falls in: what its schedules still due in the window
   * would add (section 16). `null` for every other year.
   */
  projection: RetirementPlanProjection | null;
}

export interface SummaryKindInput {
  id: string;
  name: string;
  limitId: string | null;
  /** True when the kind has a category, a payee or `matchTransfersIn`. */
  tracked: boolean;
}

export interface SummaryLimitInput {
  id: string;
  name: string;
  roomMode: RetirementPlanRoomMode;
  /** Tax year -> the entered figure, a decimal string. */
  years: ReadonlyMap<number, string>;
}

export interface RetirementPlanSummaryInput {
  plan: {
    id: string;
    name: string;
    holderName: string | null;
    currencyCode: string;
    defaults: PlanDeadlineDefaults;
    storedDeadlines: StoredDeadlines;
  };
  taxYear: number;
  /** `isAlignedToTaxYear` of this year's window, worked out by the caller. */
  aligned: boolean;
  /** In position order. */
  kinds: readonly SummaryKindInput[];
  /** In position order. */
  limits: readonly SummaryLimitInput[];
  /** Every year's rows the summary needs; each is assigned by `planYearOf`. */
  rows: readonly RetirementPlanRow[];
  /** Into the plan's currency. */
  convert: ReportConverter;
  /** The plan currency's places, at which every figure is read. */
  places: number;
  /** The scheduled occurrences to project, given for the current plan year only. */
  projection?: ProjectionInput;
}

/**
 * One kind's rows of one plan year, folded. `transactions` holds the distinct
 * transaction ids: two split lines of one split are one transaction, as the
 * Tax Summary counts them.
 */
interface Fold {
  aggregate: FxAggregate;
  transactions: Set<string>;
}

function newFold(): Fold {
  return { aggregate: new FxAggregate(), transactions: new Set() };
}

/** The currencies of an aggregate's unresolvable pairs, sorted and unique. */
function missingCurrenciesOf(aggregate: FxAggregate): string[] {
  return [
    ...new Set(aggregate.missingPairs.map((pair) => pair.split("->")[0])),
  ].sort();
}

/** Sum of the folds' aggregates, carrying every gap. */
function sumOf(folds: readonly FxAggregate[]): FxAggregate {
  return FxAggregate.sum(folds);
}

interface Span {
  /** Years whose rows count, ascending. */
  years: number[];
  /** Years in the span with no entered figure. */
  missingYears: number[];
  /** True when the span has a start and every year has a figure. */
  known: boolean;
}

/**
 * The years a limit reads: a TOTAL limit's is this year; a CUMULATIVE one's
 * runs from its first entered year through this one. With no figure at or
 * before this year there is no span and only this year's use is shown.
 */
function spanOf(limit: SummaryLimitInput, taxYear: number): Span {
  if (limit.roomMode === "TOTAL") {
    return {
      years: [taxYear],
      missingYears: [],
      known: limit.years.has(taxYear),
    };
  }
  const first = Math.min(...limit.years.keys());
  if (!Number.isFinite(first) || first > taxYear) {
    return { years: [taxYear], missingYears: [], known: false };
  }
  const years: number[] = [];
  for (let year = first; year <= taxYear; year += 1) years.push(year);
  const missingYears = years.filter((year) => !limit.years.has(year));
  return { years, missingYears, known: missingYears.length === 0 };
}

function limitSummary(
  limit: SummaryLimitInput,
  taxYear: number,
  places: number,
  kindFolds: (kindId: string, year: number) => Fold | undefined,
  kindsOfLimit: readonly SummaryKindInput[],
): { summary: RetirementPlanLimitSummary; standing: LimitStanding } {
  const span = spanOf(limit, taxYear);
  const used = sumOf(
    span.years.flatMap((year) =>
      kindsOfLimit.flatMap((kind) => {
        const fold = kindFolds(kind.id, year);
        return fold ? [fold.aggregate] : [];
      }),
    ),
  );
  const roomAggregate = new FxAggregate();
  if (span.known) {
    for (const year of span.years) {
      roomAggregate.addConverted(Number(limit.years.get(year)));
    }
  }
  const room = span.known ? roomAggregate.totalAt(places) : null;
  const thisYear = limit.years.get(taxYear);
  const summary: RetirementPlanLimitSummary = {
    limitId: limit.id,
    name: limit.name,
    roomMode: limit.roomMode,
    amount:
      thisYear === undefined
        ? null
        : FxAggregate.of(Number(thisYear)).knownSubtotalAt(places),
    room,
    used: used.totalAt(places),
    knownUsed: used.knownSubtotalAt(places),
    remaining: span.known
      ? FxAggregate.difference(roomAggregate, used).totalAt(places)
      : null,
    missingYears: span.missingYears,
    missingCurrencies: missingCurrenciesOf(used),
  };
  return {
    summary,
    standing: {
      limitId: limit.id,
      kindIds: kindsOfLimit.filter((kind) => kind.tracked).map((k) => k.id),
      used,
      room: span.known ? roomAggregate : null,
    },
  };
}

export function assembleRetirementPlanSummary(
  input: RetirementPlanSummaryInput,
): RetirementPlanSummary {
  const { plan, taxYear, places } = input;
  const folds = new Map<string, Fold>();
  const unmatched = newFold();
  const key = (kindId: string, year: number) => `${kindId}:${year}`;
  const knownKinds = new Set(input.kinds.map((kind) => kind.id));

  for (const row of input.rows) {
    const year = planYearOf(plan.defaults, plan.storedDeadlines, row.date);
    let fold: Fold | undefined;
    if (row.kindId === null) {
      if (year !== taxYear) continue;
      fold = unmatched;
    } else {
      if (!knownKinds.has(row.kindId)) continue;
      const id = key(row.kindId, year);
      fold = folds.get(id);
      if (!fold) {
        fold = newFold();
        folds.set(id, fold);
      }
    }
    fold.aggregate.add(
      input.convert(Number(row.amount), row),
      row.currency_code,
      plan.currencyCode,
    );
    fold.transactions.add(row.transactionId);
  }

  const foldOf = (kindId: string, year: number) => folds.get(key(kindId, year));
  const empty = newFold();

  const kinds = input.kinds.map((kind): RetirementPlanKindSummary => {
    // An untracked kind matches nothing: a known zero, flagged so the zero is
    // not read as "no contributions".
    const fold = (kind.tracked && foldOf(kind.id, taxYear)) || empty;
    return {
      kindId: kind.id,
      name: kind.name,
      limitId: kind.limitId,
      tracked: kind.tracked,
      total: fold.aggregate.totalAt(places),
      knownTotal: fold.aggregate.knownSubtotalAt(places),
      transactionCount: fold.transactions.size,
      missingCurrencies: missingCurrenciesOf(fold.aggregate),
    };
  });

  const limitReads = input.limits.map((limit) =>
    limitSummary(
      limit,
      taxYear,
      places,
      (kindId, year) => {
        const kind = input.kinds.find((k) => k.id === kindId);
        return kind?.tracked ? foldOf(kindId, year) : undefined;
      },
      input.kinds.filter((kind) => kind.limitId === limit.id),
    ),
  );
  const limits = limitReads.map((read) => read.summary);

  return {
    planId: plan.id,
    name: plan.name,
    holderName: plan.holderName,
    currencyCode: plan.currencyCode,
    taxYear,
    window: {
      ...windowOf(plan.defaults, plan.storedDeadlines, taxYear),
      aligned: input.aligned,
    },
    kinds,
    limits,
    unmatchedTransfersIn: {
      count: unmatched.transactions.size,
      total: unmatched.aggregate.totalAt(places),
      knownTotal: unmatched.aggregate.knownSubtotalAt(places),
      missingCurrencies: missingCurrenciesOf(unmatched.aggregate),
    },
    projection: input.projection
      ? assembleRetirementPlanProjection(
          input.projection,
          input.kinds.filter((kind) => kind.tracked).map((kind) => kind.id),
          limitReads.map((read) => read.standing),
          plan.currencyCode,
          places,
        )
      : null,
  };
}
