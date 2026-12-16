import { FxAggregate } from "../common/fx-aggregate";
import { FxConversion } from "../common/fx-conversion";
import type { ReportConverter } from "../built-in-reports/report-currency.service";
import type { ScheduledPlanSchedule } from "../retirement-plan-projections/scheduled-plan-legs";
import {
  assembleRetirementPlanProjection,
  type LimitStanding,
  type ProjectedPlanLeg,
  type ProjectionInput,
} from "./retirement-plan-projection";

const RRSP = "acc-rrsp";

/** CAD as itself, USD at 1.25, EUR with no rate. */
const convert: ReportConverter = (amount, row) => {
  if (row.currency_code === "CAD") return FxConversion.identity(amount);
  if (row.currency_code === "USD") return FxConversion.ratio(amount, 125, 100);
  return null;
};

function schedule(
  id: string,
  over: Partial<ScheduledPlanSchedule> = {},
): ScheduledPlanSchedule {
  return {
    scheduledTransactionId: id,
    name: `Schedule ${id}`,
    payeeName: null,
    accountId: "acc-chequing",
    transferAccountId: RRSP,
    frequency: "MONTHLY",
    amountEditable: true,
    ...over,
  };
}

function leg(
  id: string,
  dueDate: string,
  over: Partial<ProjectedPlanLeg> = {},
): ProjectedPlanLeg {
  return {
    scheduledTransactionId: id,
    dueDate,
    planAccountId: RRSP,
    amount: 500,
    currencyCode: "CAD",
    currency_code: "CAD",
    tx_date: "2026-06-15",
    own_rate: null,
    categoryId: null,
    payeeId: null,
    transferIn: true,
    scheduleSign: -1,
    followsBase: true,
    kindId: "kind",
    ...over,
  };
}

function standing(
  used: number,
  room: number | null,
  kindIds: string[] = ["kind"],
): LimitStanding {
  return {
    limitId: "lim",
    kindIds,
    used: FxAggregate.of(used),
    room: room === null ? null : FxAggregate.of(room),
  };
}

function input(
  legs: ProjectedPlanLeg[],
  schedules: ScheduledPlanSchedule[],
): ProjectionInput {
  return {
    from: "2026-03-02",
    through: "2027-03-01",
    legs,
    schedules,
    convert,
  };
}

const assemble = (
  projection: ProjectionInput,
  standings: LimitStanding[] = [standing(6000, 18000)],
  kindIds: string[] = ["kind"],
) => assembleRetirementPlanProjection(projection, kindIds, standings, "CAD", 2);

describe("assembleRetirementPlanProjection", () => {
  it("adds the remaining occurrences to the kind and the limit, and what would be left", () => {
    // Numerical example (spec section 16): 6,000 used of 18,000; seven monthly
    // 500 transfers still due.
    const legs = [6, 7, 8, 9, 10, 11, 12].map((month) =>
      leg("st-1", `2026-${String(month).padStart(2, "0")}-15`),
    );
    const result = assemble(input(legs, [schedule("st-1")]));

    expect(result.kinds).toEqual([
      {
        kindId: "kind",
        projected: 3500,
        knownProjected: 3500,
        missingCurrencies: [],
      },
    ]);
    expect(result.limits).toEqual([
      {
        limitId: "lim",
        projected: 3500,
        knownProjected: 3500,
        projectedUsed: 9500,
        knownProjectedUsed: 9500,
        projectedUsedMissingCurrencies: [],
        projectedRemaining: 8500,
        missingCurrencies: [],
      },
    ]);
    expect(result.schedules).toEqual([
      expect.objectContaining({
        scheduledTransactionId: "st-1",
        direction: "IN",
        kindId: "kind",
        limitId: "lim",
        occurrenceCount: 7,
        nextDueDate: "2026-06-15",
        nextAmount: 500,
        total: 3500,
        currentPerOccurrence: 500,
        // 12,000 left over 7 occurrences: 1,714.285..., rounded down.
        suggestion: {
          perOccurrence: 1714.28,
          scheduleAmount: -1714.28,
          occurrences: 7,
        },
        suggestionReason: null,
      }),
    ]);
  });

  it("is a known zero with no schedules", () => {
    const result = assemble(input([], []));
    expect(result.kinds[0]).toMatchObject({ projected: 0 });
    expect(result.limits[0]).toMatchObject({
      projected: 0,
      projectedUsed: 6000,
      projectedRemaining: 12000,
    });
    expect(result.schedules).toEqual([]);
  });

  it("converts a foreign leg into the plan's currency and withholds a total with no rate, naming the currency", () => {
    const legs = [
      leg("st-1", "2026-07-15", {
        currency_code: "USD",
        currencyCode: "USD",
        amount: 100,
      }),
      leg("st-2", "2026-07-20", {
        currency_code: "EUR",
        currencyCode: "EUR",
        amount: 100,
      }),
    ];
    const result = assemble(input(legs, [schedule("st-1"), schedule("st-2")]));
    expect(result.kinds[0]).toEqual({
      kindId: "kind",
      projected: null,
      knownProjected: 125,
      missingCurrencies: ["EUR"],
    });
    expect(result.limits[0]).toMatchObject({
      projected: null,
      projectedUsed: null,
      // The projected use's known part is what is used and what converted.
      knownProjectedUsed: 6125,
      projectedUsedMissingCurrencies: ["EUR"],
      projectedRemaining: null,
      missingCurrencies: ["EUR"],
    });
    const [usd, eur] = result.schedules;
    expect(usd).toMatchObject({ total: 125, suggestionReason: "NOT_EDITABLE" });
    expect(eur).toMatchObject({ total: null, missingCurrencies: ["EUR"] });
  });

  it("names the currency of a used row with no rate behind the projected use, not a scheduled amount", () => {
    const used = standing(6000, 18000);
    used.used.add(null, "GBP", "CAD");
    const result = assemble(
      input([leg("st-1", "2026-07-15")], [schedule("st-1")]),
      [used],
    );
    expect(result.limits[0]).toMatchObject({
      projected: 500,
      missingCurrencies: [],
      projectedUsed: null,
      knownProjectedUsed: 6500,
      projectedUsedMissingCurrencies: ["GBP"],
      projectedRemaining: null,
    });
  });

  it("withholds a total over an occurrence whose amount is unknown, without blaming a currency", () => {
    const result = assemble(
      input(
        [
          leg("st-1", "2026-07-15"),
          leg("st-2", "2026-07-20", { amount: null, followsBase: false }),
        ],
        [schedule("st-1"), schedule("st-2")],
      ),
    );
    expect(result.kinds[0]).toMatchObject({
      projected: null,
      missingCurrencies: [],
    });
    const [first, unknown] = result.schedules;
    // The unknown occurrence is on the same limit, so what is left is unknown.
    expect(first).toMatchObject({
      suggestion: null,
      suggestionReason: "PROJECTION_UNKNOWN",
    });
    expect(unknown).toMatchObject({ total: null, nextAmount: null });
  });

  it("leaves the room unknown when the limit has no figure, and offers no suggestion", () => {
    const result = assemble(
      input([leg("st-1", "2026-07-15")], [schedule("st-1")]),
      [standing(6000, null)],
    );
    expect(result.limits[0]).toMatchObject({
      projected: 500,
      projectedUsed: 6500,
      projectedRemaining: null,
    });
    expect(result.schedules[0]).toMatchObject({
      suggestion: null,
      suggestionReason: "ROOM_UNKNOWN",
    });
  });

  it("counts another schedule's occurrences, and this one's stated overrides, before dividing what is left", () => {
    const legs = [
      leg("st-1", "2026-07-15"),
      leg("st-1", "2026-08-15", { followsBase: false, amount: 2000 }),
      leg("st-1", "2026-09-15"),
      leg("st-2", "2026-07-20", { amount: 1000 }),
    ];
    const result = assemble(input(legs, [schedule("st-1"), schedule("st-2")]));
    const first = result.schedules.find(
      (s) => s.scheduledTransactionId === "st-1",
    )!;
    // 12,000 left, less st-2's 1,000 and st-1's own 2,000 override: 9,000 over
    // the two occurrences that follow the schedule's amount.
    expect(first.suggestion).toEqual({
      perOccurrence: 4500,
      scheduleAmount: -4500,
      occurrences: 2,
    });
  });

  it("signs the suggestion as the schedule stores it", () => {
    const result = assemble(
      input(
        [leg("st-1", "2026-07-15", { scheduleSign: 1 })],
        [schedule("st-1", { accountId: RRSP, transferAccountId: null })],
      ),
    );
    expect(result.schedules[0].suggestion).toMatchObject({
      perOccurrence: 12000,
      scheduleAmount: 12000,
    });
  });

  it("says why there is no suggestion", () => {
    const reasonOf = (
      legs: ProjectedPlanLeg[],
      schedules: ScheduledPlanSchedule[],
      standings?: LimitStanding[],
    ) =>
      assemble(input(legs, schedules), standings).schedules[0].suggestionReason;

    expect(
      reasonOf(
        [leg("st-1", "2026-07-15", { kindId: null })],
        [schedule("st-1")],
      ),
    ).toBe("NOT_COUNTED");
    expect(
      reasonOf(
        [leg("st-1", "2026-07-15")],
        [schedule("st-1", { amountEditable: false })],
      ),
    ).toBe("NOT_EDITABLE");
    expect(
      reasonOf(
        [leg("st-1", "2026-07-15", { scheduleSign: null })],
        [schedule("st-1")],
      ),
    ).toBe("NOT_EDITABLE");
    // A withdrawal the kind counts: filling the room would reverse it.
    expect(
      reasonOf(
        [leg("st-1", "2026-07-15", { amount: -200, scheduleSign: 1 })],
        [schedule("st-1")],
      ),
    ).toBe("TAKES_OUT");
    expect(reasonOf([leg("st-1", "2026-07-15")], [schedule("st-1")], [])).toBe(
      "NO_LIMIT",
    );
    expect(
      reasonOf(
        [leg("st-1", "2026-07-15", { followsBase: false })],
        [schedule("st-1")],
      ),
    ).toBe("ALL_OVERRIDDEN");
    expect(
      reasonOf(
        [leg("st-1", "2026-07-15")],
        [schedule("st-1")],
        [standing(18000, 18000)],
      ),
    ).toBe("NO_ROOM");
    const unknownUse = standing(0, 18000);
    unknownUse.used.add(null, "EUR", "CAD");
    expect(
      reasonOf([leg("st-1", "2026-07-15")], [schedule("st-1")], [unknownUse]),
    ).toBe("ROOM_UNKNOWN");
  });

  it("lists a transfer in no kind counts, adding it to nothing, and drops an unmatched non-transfer", () => {
    const result = assemble(
      input(
        [
          leg("st-1", "2026-07-15", { kindId: null }),
          leg("st-2", "2026-07-16", { kindId: null, transferIn: false }),
        ],
        [schedule("st-1"), schedule("st-2")],
      ),
    );
    expect(result.kinds[0].projected).toBe(0);
    expect(result.schedules).toEqual([
      expect.objectContaining({
        scheduledTransactionId: "st-1",
        kindId: null,
        limitId: null,
        total: 500,
      }),
    ]);
  });

  it("says which way each schedule moves money for the plan, from the leg", () => {
    const result = assemble(
      input(
        [
          leg("st-in", "2026-07-01"),
          leg("st-out", "2026-07-02", { amount: -500, transferIn: false }),
          // A foreign leg with no rate: the transfer still says it comes in.
          leg("st-unknown-in", "2026-07-03", { amount: null }),
          // Neither an amount nor a transfer: nothing says which way.
          leg("st-unknown", "2026-07-04", { amount: null, transferIn: false }),
        ],
        [
          schedule("st-in"),
          schedule("st-out"),
          schedule("st-unknown-in"),
          schedule("st-unknown"),
        ],
      ),
    );
    expect(
      result.schedules.map((s) => [s.scheduledTransactionId, s.direction]),
    ).toEqual([
      ["st-in", "IN"],
      ["st-out", "OUT"],
      ["st-unknown-in", "IN"],
      ["st-unknown", null],
    ]);
  });

  it("orders the schedules by their next occurrence", () => {
    const result = assemble(
      input(
        [leg("st-b", "2026-09-01"), leg("st-a", "2026-07-01")],
        [schedule("st-b"), schedule("st-a")],
      ),
    );
    expect(result.schedules.map((s) => s.scheduledTransactionId)).toEqual([
      "st-a",
      "st-b",
    ]);
  });
});
