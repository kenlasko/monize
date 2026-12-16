import { FxAggregate } from "../common/fx-aggregate";
import { missingCurrenciesOf } from "./retirement-plan-missing-currencies";
import { fromScaledUnits } from "../common/round.util";
import type {
  RawRateBasis,
  ReportConverter,
} from "../built-in-reports/report-currency.service";
import type { FrequencyType } from "../common/recurrence";
import type {
  ScheduledPlanLeg,
  ScheduledPlanSchedule,
} from "../retirement-plan-projections/scheduled-plan-legs";

/**
 * The current plan year's projection (docs/specs/retirement-accounts.md
 * section 16): what the schedules still due in the window would add to each
 * kind and limit, and, per schedule, the amount that would use the rest of
 * its limit's room. Pure, no database: the legs come matched to a kind by
 * `firstMatchingKind`, the rule a posted row is matched by, and every figure
 * folds through `FxAggregate` as the summary's do (RA-6).
 */

/** A leg with the kind it counts in (null: an unmatched transfer in) and its rate basis. */
export interface ProjectedPlanLeg extends ScheduledPlanLeg, RawRateBasis {
  kindId: string | null;
}

export interface ProjectionInput {
  /** The first date the projection counts: the window's start. */
  from: string;
  /** The window's end. */
  through: string;
  legs: readonly ProjectedPlanLeg[];
  schedules: readonly ScheduledPlanSchedule[];
  /** Into the plan's currency, at the rate a posting today would take. */
  convert: ReportConverter;
}

/** What a limit already holds, worked out by the summary. */
export interface LimitStanding {
  limitId: string;
  /** In position order: the kinds counted against the limit. */
  kindIds: readonly string[];
  used: FxAggregate;
  /** `null` when the room is unknown (no figure, a gap). */
  room: FxAggregate | null;
}

export interface RetirementPlanKindProjection {
  kindId: string;
  /** What the remaining occurrences add; `null` when one of them is unknown. */
  projected: number | null;
  knownProjected: number;
  missingCurrencies: string[];
}

export interface RetirementPlanLimitProjection {
  limitId: string;
  projected: number | null;
  knownProjected: number;
  /** `used` plus `projected`; `null` when either is unknown. */
  projectedUsed: number | null;
  /** What of `projectedUsed` converted, used and scheduled together. */
  knownProjectedUsed: number;
  /** The currencies with no rate behind `projectedUsed`: the used rows' and the scheduled ones'. */
  projectedUsedMissingCurrencies: string[];
  /** `room` less `projectedUsed`; `null` when either is unknown. */
  projectedRemaining: number | null;
  missingCurrencies: string[];
}

/**
 * Why a schedule has no suggested amount:
 * - `NOT_COUNTED`: no kind counts what it posts;
 * - `NOT_EDITABLE`: its amount is not one figure (a split line, a
 *   foreign-currency entry, an estimate) or is in another currency than the plan;
 * - `TAKES_OUT`: it takes money out of the plan, which filling the room
 *   would turn around;
 * - `NO_LIMIT`: its kind is under no limit;
 * - `ROOM_UNKNOWN`: the limit's room or use is unknown;
 * - `PROJECTION_UNKNOWN`: another occurrence on the limit has an unknown amount;
 * - `ALL_OVERRIDDEN`: every remaining occurrence states its own amount;
 * - `NO_ROOM`: nothing is left for it.
 */
export type RetirementPlanSuggestionReason =
  | "NOT_COUNTED"
  | "NOT_EDITABLE"
  | "TAKES_OUT"
  | "NO_LIMIT"
  | "ROOM_UNKNOWN"
  | "PROJECTION_UNKNOWN"
  | "ALL_OVERRIDDEN"
  | "NO_ROOM";

export interface RetirementPlanScheduleProjection {
  scheduledTransactionId: string;
  name: string;
  payeeName: string | null;
  accountId: string;
  transferAccountId: string | null;
  frequency: FrequencyType;
  /** The plan account the occurrences land in. */
  planAccountId: string;
  /**
   * Which way the next occurrence moves money for the plan account: `IN`
   * (a contribution or transfer in), `OUT` (a withdrawal or transfer out), or
   * `null` when its amount is unknown and it is not a transfer in.
   */
  direction: "IN" | "OUT" | null;
  /** The kind that counts them; `null` for a transfer in no kind counts. */
  kindId: string | null;
  limitId: string | null;
  /** The occurrences in the window, from `from` through `through`. */
  occurrenceCount: number;
  nextDueDate: string;
  /** What the next occurrence would put in the plan, in `nextCurrencyCode`; `null` when unknown. */
  nextAmount: number | null;
  nextCurrencyCode: string;
  /**
   * What the occurrences would put in the plan, in its currency. A schedule
   * no kind counts (`kindId` null) adds it to nothing.
   */
  total: number | null;
  knownTotal: number;
  missingCurrencies: string[];
  /**
   * The amount each occurrence following the schedule's own amount would
   * carry to use the rest of the limit's room, rounded down to the currency's
   * places; `scheduleAmount` is that figure signed as the schedule stores it.
   */
  suggestion: {
    perOccurrence: number;
    scheduleAmount: number;
    occurrences: number;
  } | null;
  /** What each occurrence following the schedule's own amount carries now. */
  currentPerOccurrence: number | null;
  suggestionReason: RetirementPlanSuggestionReason | null;
}

export interface RetirementPlanProjection {
  from: string;
  through: string;
  kinds: RetirementPlanKindProjection[];
  limits: RetirementPlanLimitProjection[];
  schedules: RetirementPlanScheduleProjection[];
}

function directionOf(leg: ProjectedPlanLeg): "IN" | "OUT" | null {
  if (leg.amount !== null) return leg.amount < 0 ? "OUT" : "IN";
  return leg.transferIn ? "IN" : null;
}

function foldLegs(
  legs: readonly ProjectedPlanLeg[],
  convert: ReportConverter,
  currencyCode: string,
): FxAggregate {
  const aggregate = new FxAggregate();
  for (const leg of legs) {
    if (leg.amount === null) {
      aggregate.addUnknown();
      continue;
    }
    aggregate.add(convert(leg.amount, leg), leg.currency_code, currencyCode);
  }
  return aggregate;
}

interface SuggestionArgs {
  schedule: ScheduledPlanSchedule;
  group: readonly ProjectedPlanLeg[];
  /** Every leg of the schedule, whatever kind took it. */
  scheduleLegs: readonly ProjectedPlanLeg[];
  standing: LimitStanding | undefined;
  /** Every counted leg on the standing's limit. */
  limitLegs: readonly ProjectedPlanLeg[];
  input: ProjectionInput;
  currencyCode: string;
  places: number;
}

function suggestionFor(args: SuggestionArgs): {
  suggestion: RetirementPlanScheduleProjection["suggestion"];
  reason: RetirementPlanSuggestionReason | null;
} {
  const { schedule, group, scheduleLegs, standing, input } = args;
  const none = (reason: RetirementPlanSuggestionReason) => ({
    suggestion: null,
    reason,
  });
  if (group[0].kindId === null) return none("NOT_COUNTED");
  const sign = group[0].scheduleSign;
  const plain =
    schedule.amountEditable &&
    sign !== null &&
    scheduleLegs.every(
      (leg) =>
        leg.kindId === group[0].kindId &&
        leg.scheduleSign === sign &&
        leg.currency_code === args.currencyCode,
    );
  if (!plain) return none("NOT_EDITABLE");
  if (!standing) return none("NO_LIMIT");
  if (standing.room === null || !standing.used.isComplete) {
    return none("ROOM_UNKNOWN");
  }
  const following = group.filter((leg) => leg.followsBase);
  if (following.length === 0) return none("ALL_OVERRIDDEN");
  // Money leaving the plan: a figure that fills the room would turn the
  // schedule around, so none is offered.
  if (following.some((leg) => leg.amount !== null && leg.amount < 0)) {
    return none("TAKES_OUT");
  }
  const moving = new Set(following);
  const others = foldLegs(
    args.limitLegs.filter((leg) => !moving.has(leg)),
    input.convert,
    args.currencyCode,
  );
  if (!others.isComplete) return none("PROJECTION_UNKNOWN");
  const left = FxAggregate.difference(
    FxAggregate.difference(standing.room, standing.used),
    others,
  );
  const units = left.unitsAt(args.places);
  const perUnits = units / BigInt(following.length);
  if (perUnits <= 0n) return none("NO_ROOM");
  const perOccurrence = fromScaledUnits(perUnits, args.places);
  return {
    suggestion: {
      perOccurrence,
      scheduleAmount: sign * perOccurrence,
      occurrences: following.length,
    },
    reason: null,
  };
}

/**
 * The projection for one plan year. Each schedule is reported once per kind
 * that counts one of its legs, and once more for its transfers in that no kind
 * counts, which add nothing.
 */
export function assembleRetirementPlanProjection(
  input: ProjectionInput,
  kindIds: readonly string[],
  standings: readonly LimitStanding[],
  currencyCode: string,
  places: number,
): RetirementPlanProjection {
  const counted = input.legs.filter((leg) => leg.kindId !== null);
  const legsOfKind = (kindId: string) =>
    counted.filter((leg) => leg.kindId === kindId);
  const kindAggregates = new Map(
    kindIds.map((kindId) => [
      kindId,
      foldLegs(legsOfKind(kindId), input.convert, currencyCode),
    ]),
  );

  const kinds = kindIds.map((kindId): RetirementPlanKindProjection => {
    const aggregate = kindAggregates.get(kindId)!;
    return {
      kindId,
      projected: aggregate.totalAt(places),
      knownProjected: aggregate.knownSubtotalAt(places),
      missingCurrencies: missingCurrenciesOf(aggregate),
    };
  });

  const limits = standings.map((standing): RetirementPlanLimitProjection => {
    const projected = FxAggregate.sum(
      standing.kindIds.map((kindId) => kindAggregates.get(kindId)!),
    );
    const projectedUsed = FxAggregate.sum([standing.used, projected]);
    return {
      limitId: standing.limitId,
      projected: projected.totalAt(places),
      knownProjected: projected.knownSubtotalAt(places),
      projectedUsed: projectedUsed.totalAt(places),
      knownProjectedUsed: projectedUsed.knownSubtotalAt(places),
      projectedUsedMissingCurrencies: missingCurrenciesOf(projectedUsed),
      projectedRemaining:
        standing.room === null
          ? null
          : FxAggregate.difference(standing.room, projectedUsed).totalAt(
              places,
            ),
      missingCurrencies: missingCurrenciesOf(projected),
    };
  });

  const limitOfKind = new Map<string, LimitStanding>();
  for (const standing of standings) {
    for (const kindId of standing.kindIds) limitOfKind.set(kindId, standing);
  }

  const schedules: RetirementPlanScheduleProjection[] = [];
  for (const schedule of input.schedules) {
    const scheduleLegs = input.legs.filter(
      (leg) => leg.scheduledTransactionId === schedule.scheduledTransactionId,
    );
    // Unmatched legs are listed only when they are transfers in, as the
    // summary lists the transfers in no kind counted.
    const groups = new Map<string | null, ProjectedPlanLeg[]>();
    for (const leg of scheduleLegs) {
      if (leg.kindId === null && !leg.transferIn) continue;
      groups.set(leg.kindId, [...(groups.get(leg.kindId) ?? []), leg]);
    }
    for (const [kindId, group] of groups) {
      const standing = kindId === null ? undefined : limitOfKind.get(kindId);
      const total = foldLegs(group, input.convert, currencyCode);
      const { suggestion, reason } = suggestionFor({
        schedule,
        group,
        scheduleLegs,
        standing,
        limitLegs: standing
          ? counted.filter((leg) => standing.kindIds.includes(leg.kindId!))
          : [],
        input,
        currencyCode,
        places,
      });
      const firstFollowing = group.find((leg) => leg.followsBase);
      schedules.push({
        scheduledTransactionId: schedule.scheduledTransactionId,
        name: schedule.name,
        payeeName: schedule.payeeName,
        accountId: schedule.accountId,
        transferAccountId: schedule.transferAccountId,
        frequency: schedule.frequency,
        planAccountId: group[0].planAccountId,
        direction: directionOf(group[0]),
        kindId,
        limitId: standing?.limitId ?? null,
        occurrenceCount: group.length,
        nextDueDate: group[0].dueDate,
        nextAmount: group[0].amount,
        nextCurrencyCode: group[0].currency_code,
        total: total.totalAt(places),
        knownTotal: total.knownSubtotalAt(places),
        missingCurrencies: missingCurrenciesOf(total),
        suggestion,
        currentPerOccurrence: firstFollowing?.amount ?? null,
        suggestionReason: reason,
      });
    }
  }
  schedules.sort(
    (a, b) =>
      a.nextDueDate.localeCompare(b.nextDueDate) ||
      a.name.localeCompare(b.name) ||
      a.scheduledTransactionId.localeCompare(b.scheduledTransactionId),
  );

  return {
    from: input.from,
    through: input.through,
    kinds,
    limits,
    schedules,
  };
}
