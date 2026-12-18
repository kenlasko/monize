import type { ScheduledTransaction } from "../scheduled-transactions/entities/scheduled-transaction.entity";
import type { ResolvedScheduledOccurrence } from "../scheduled-transactions/scheduled-occurrence.service";
import {
  inPlanOn,
  occurrencePlanLegs,
  planScheduleOf,
  type PlanAccountRange,
} from "./scheduled-plan-legs";

const CHEQUING = "aaaaaaaa-0000-4000-8000-000000000001";
const RRSP = "aaaaaaaa-0000-4000-8000-000000000002";
const SPOUSAL = "aaaaaaaa-0000-4000-8000-000000000003";

const PLAN: PlanAccountRange[] = [
  { accountId: RRSP, validFrom: null, validTo: null },
  { accountId: SPOUSAL, validFrom: "2026-07-01", validTo: null },
];

function schedule(
  over: Partial<ScheduledTransaction> = {},
): ScheduledTransaction {
  return {
    id: "st-1",
    name: "RRSP top-up",
    accountId: CHEQUING,
    transferAccountId: RRSP,
    payeeId: "payee-1",
    payeeName: null,
    payee: null,
    frequency: "MONTHLY",
    isSplit: false,
    isInvestment: false,
    amountIsEstimated: false,
    originalCurrencyCode: null,
    ...over,
  } as ScheduledTransaction;
}

function occurrence(
  over: Partial<ResolvedScheduledOccurrence> = {},
): ResolvedScheduledOccurrence {
  return {
    scheduledTransactionId: "st-1",
    originalDate: "2026-08-15",
    dueDate: "2026-08-15",
    amount: -500,
    directionAmount: -500,
    currencyCode: "CAD",
    complete: true,
    overrideId: null,
    moved: false,
    settlementAccountId: CHEQUING,
    settlementPair: null,
    estimated: false,
    estimateStatus: null,
    autoPosts: false,
    schedule: schedule(),
    transferLines: [],
    categoryId: "cat-rrsp",
    description: null,
    isSplit: false,
    transferLinesUnknown: false,
    loanAccountId: null,
    moneyDecimals: 4,
    ...over,
  };
}

describe("inPlanOn", () => {
  it("holds an account on the dates its row covers, case-blind", () => {
    expect(inPlanOn(PLAN, RRSP.toUpperCase(), "2020-01-01")).toBe(true);
    expect(inPlanOn(PLAN, SPOUSAL, "2026-06-30")).toBe(false);
    expect(inPlanOn(PLAN, SPOUSAL, "2026-07-01")).toBe(true);
    expect(inPlanOn(PLAN, CHEQUING, "2026-07-01")).toBe(false);
  });

  it("ends an account's membership on its validTo", () => {
    const closed = [
      { accountId: RRSP, validFrom: null, validTo: "2026-03-31" },
    ];
    expect(inPlanOn(closed, RRSP, "2026-03-31")).toBe(true);
    expect(inPlanOn(closed, RRSP, "2026-04-01")).toBe(false);
  });
});

describe("occurrencePlanLegs", () => {
  it("takes a transfer into a plan account as its incoming leg", () => {
    expect(occurrencePlanLegs(occurrence(), PLAN, new Set())).toEqual([
      {
        scheduledTransactionId: "st-1",
        dueDate: "2026-08-15",
        planAccountId: RRSP,
        amount: 500,
        currencyCode: "CAD",
        categoryId: "cat-rrsp",
        payeeId: "payee-1",
        transferIn: true,
        scheduleSign: -1,
        followsBase: true,
      },
    ]);
  });

  it("takes a transfer out of a plan account as the plan's leg, money leaving", () => {
    const legs = occurrencePlanLegs(
      occurrence({
        schedule: schedule({ accountId: RRSP, transferAccountId: CHEQUING }),
        amount: -200,
        directionAmount: -200,
      }),
      PLAN,
      new Set(),
    );
    expect(legs).toEqual([
      expect.objectContaining({
        planAccountId: RRSP,
        amount: -200,
        transferIn: false,
        scheduleSign: 1,
      }),
    ]);
  });

  it("takes a transfer from outside into a plan account as money in, whichever side the schedule is booked on", () => {
    const [leg] = occurrencePlanLegs(
      occurrence({
        schedule: schedule({ accountId: RRSP, transferAccountId: CHEQUING }),
        amount: 300,
        directionAmount: 300,
      }),
      PLAN,
      new Set(),
    );
    expect(leg).toMatchObject({
      amount: 300,
      transferIn: true,
      scheduleSign: 1,
    });
  });

  it("leaves out a transfer between two accounts of the plan, and one before an account joined", () => {
    const between = occurrence({
      schedule: schedule({ accountId: RRSP, transferAccountId: SPOUSAL }),
      dueDate: "2026-08-15",
    });
    expect(occurrencePlanLegs(between, PLAN, new Set())).toEqual([]);

    const before = occurrence({
      schedule: schedule({ transferAccountId: SPOUSAL }),
      dueDate: "2026-06-15",
    });
    expect(occurrencePlanLegs(before, PLAN, new Set())).toEqual([]);
  });

  it("keeps an unknown amount unknown, never the stored figure", () => {
    const [leg] = occurrencePlanLegs(
      occurrence({ amount: null, directionAmount: -500, complete: false }),
      PLAN,
      new Set(),
    );
    expect(leg).toMatchObject({ amount: null, transferIn: true });
  });

  it("takes a deposit booked on a plan account at its own amount", () => {
    const [leg] = occurrencePlanLegs(
      occurrence({
        schedule: schedule({ accountId: RRSP, transferAccountId: null }),
        amount: 250,
        directionAmount: 250,
      }),
      PLAN,
      new Set(),
    );
    expect(leg).toMatchObject({
      planAccountId: RRSP,
      amount: 250,
      transferIn: false,
      scheduleSign: 1,
    });
  });

  it("leaves out a schedule that touches no plan account, and every investment schedule", () => {
    const outside = occurrence({
      schedule: schedule({ transferAccountId: null }),
    });
    expect(occurrencePlanLegs(outside, PLAN, new Set())).toEqual([]);
    const investment = occurrence({
      schedule: schedule({ isInvestment: true, accountId: RRSP }),
    });
    expect(occurrencePlanLegs(investment, PLAN, new Set())).toEqual([]);
  });

  it("takes each transfer line of a split into a plan account, at its stated received amount", () => {
    const legs = occurrencePlanLegs(
      occurrence({
        schedule: schedule({ isSplit: true, transferAccountId: null }),
        amount: 3000,
        transferLines: [
          { transferAccountId: RRSP, amount: -400, categoryId: "cat-rrsp" },
          {
            transferAccountId: RRSP.toUpperCase(),
            amount: -100,
            receivedAmount: 70,
            receivedCurrencyCode: "USD",
          },
          { transferAccountId: "elsewhere", amount: -50 },
        ],
      }),
      PLAN,
      new Set(),
    );
    expect(legs).toEqual([
      expect.objectContaining({
        planAccountId: RRSP,
        amount: 400,
        currencyCode: "CAD",
        categoryId: "cat-rrsp",
        transferIn: true,
        scheduleSign: null,
      }),
      expect.objectContaining({
        planAccountId: RRSP.toUpperCase(),
        amount: 70,
        currencyCode: "USD",
        categoryId: null,
        transferIn: true,
      }),
    ]);
  });

  it("withholds a split's lines the occurrence could not price", () => {
    const [leg] = occurrencePlanLegs(
      occurrence({
        schedule: schedule({ isSplit: true, transferAccountId: null }),
        transferLinesUnknown: true,
        transferLines: [{ transferAccountId: RRSP, amount: -400 }],
      }),
      PLAN,
      new Set(),
    );
    expect(leg).toMatchObject({ amount: null, transferIn: true });
  });

  it("does not project a split booked on a plan account", () => {
    const legs = occurrencePlanLegs(
      occurrence({
        schedule: schedule({
          isSplit: true,
          accountId: RRSP,
          transferAccountId: null,
        }),
        transferLines: [{ transferAccountId: CHEQUING, amount: -400 }],
      }),
      PLAN,
      new Set(),
    );
    expect(legs).toEqual([]);
  });

  it("marks an occurrence whose override states an amount, or an estimate, as not following the schedule's amount", () => {
    const [stated] = occurrencePlanLegs(
      occurrence({ overrideId: "ov-amount" }),
      PLAN,
      new Set(["ov-amount"]),
    );
    expect(stated.followsBase).toBe(false);
    const [moved] = occurrencePlanLegs(
      occurrence({ overrideId: "ov-date" }),
      PLAN,
      new Set(["ov-amount"]),
    );
    expect(moved.followsBase).toBe(true);
    const [estimate] = occurrencePlanLegs(
      occurrence({ estimated: true }),
      PLAN,
      new Set(),
    );
    expect(estimate.followsBase).toBe(false);
  });
});

describe("planScheduleOf", () => {
  it("names the schedule and says whether one amount sets it", () => {
    expect(
      planScheduleOf(schedule({ payee: { name: "Broker" } as never })),
    ).toEqual({
      scheduledTransactionId: "st-1",
      name: "RRSP top-up",
      payeeName: "Broker",
      accountId: CHEQUING,
      transferAccountId: RRSP,
      frequency: "MONTHLY",
      amountEditable: true,
    });
    expect(planScheduleOf(schedule({ payeeName: "Typed" })).payeeName).toBe(
      "Typed",
    );
    expect(planScheduleOf(schedule({ isSplit: true })).amountEditable).toBe(
      false,
    );
    expect(
      planScheduleOf(schedule({ originalCurrencyCode: "USD" })).amountEditable,
    ).toBe(false);
    expect(
      planScheduleOf(schedule({ amountIsEstimated: true })).amountEditable,
    ).toBe(false);
  });
});
