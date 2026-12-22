import {
  allocateLoanPayment,
  bookLoanAllocation,
  LoanPaymentAllocation,
  LoanPaymentWaterfallInput,
} from "./loan-payment-waterfall.util";
import {
  constantLinearPrincipal,
  linearResidueBound,
  methodPrincipal,
} from "./mortgage-installment.util";
import { bookSplitsAtMinorUnit } from "../common/currency-minor-unit.util";
import { fromScaledUnits, moneyUnits } from "../common/round.util";

/**
 * The loan arithmetic (INV-LOAN-004, INV-LOAN-007) over generated inputs.
 *
 * A seeded generator builds money as whole 4dp units, biased toward the edges:
 * zero, sub-cent and one-cent debts, a sub-cent tail (833.3449), interest or
 * extra above the installment, a debt below the principal, final installments
 * and currencies of 0, 2 and 3 places. Installments are coherent in the two
 * ways callers build them: annuity (principal = payment - extra - interest,
 * possibly negative) and derived (payment = principal + interest + extra).
 *
 * The waterfall, its booking in the minor unit, the split booking and the
 * method principal are each asserted in integer units, never with a float
 * tolerance. A failure prints the seed and the input of the first bad case.
 */

const CASES = 2500;
const SCHEDULES = 300;

function prng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Rng = () => number;

const int = (rng: Rng, lo: number, hi: number): number =>
  lo + Math.floor(rng() * (hi - lo + 1));
const pick = <T>(rng: Rng, from: readonly T[]): T =>
  from[int(rng, 0, from.length - 1)];

const toNumber = (units: number): number => fromScaledUnits(BigInt(units), 4);
const toUnits = (value: number): number => moneyUnits(value, 4);

const EDGES = [0, 1, 49, 100, 101, 10_000, 8_333_449, 8_333_450];

/** A non-negative amount in 4dp units. */
const amount = (rng: Rng): number =>
  rng() < 0.3
    ? pick(rng, EDGES)
    : int(rng, 0, pick(rng, [200, 100_000, 20_000_000, 10_000_000_000]));

/** Half away from zero to a multiple of `step` units, in integers only. */
const toStep = (units: number, step: number): number => {
  const whole = Math.floor((Math.abs(units) + step / 2) / step) * step;
  return units < 0 ? -whole : whole;
};

interface Installment {
  payment: number;
  extra: number;
  interest: number;
  principal: number;
  balance: number | null;
  capitalize: boolean;
  decimals: number;
}

function installment(rng: Rng): Installment {
  const interest = rng() < 0.2 ? 0 : amount(rng);
  const extra = rng() < 0.5 ? 0 : amount(rng);
  let payment: number;
  let principal: number;
  if (rng() < 0.5) {
    payment =
      rng() < 0.3 ? int(rng, 0, interest + extra) : amount(rng) + interest;
    principal = payment - extra - interest;
  } else {
    principal = amount(rng);
    payment = principal + interest + extra;
  }
  const near = Math.max(0, principal) + pick(rng, [0, extra]);
  const balance = pick(rng, [
    null,
    amount(rng),
    Math.max(0, near + int(rng, -150, 150)),
    Math.max(0, near),
  ]);
  return {
    payment,
    extra,
    interest,
    principal,
    balance,
    capitalize: rng() < 0.5,
    decimals: pick(rng, [0, 2, 2, 3]),
  };
}

// A negative installment is not a valid input: the annuity build only reaches
// a negative principal, never a negative payment.
const waterfallInput = (c: Installment): LoanPaymentWaterfallInput => ({
  paymentAmount: toNumber(c.payment),
  extraPrincipal: toNumber(c.extra),
  interest: toNumber(c.interest),
  principal: toNumber(c.principal),
  currentBalance: c.balance === null ? null : toNumber(c.balance),
  capitalizeUnpaidInterest: c.capitalize,
});

const isCapitalized = (c: Installment): boolean =>
  c.capitalize && c.payment > 0 && c.interest > c.payment;

const inUnits = (r: LoanPaymentAllocation) => ({
  principal: toUnits(r.principal),
  interest: toUnits(r.interest),
  extra: toUnits(r.extraPrincipal),
  total: toUnits(r.total),
  unpaid: toUnits(r.unpaidInterest),
});

const allocate = (c: Installment) =>
  inUnits(allocateLoanPayment(waterfallInput(c)));

function book(c: Installment) {
  const allocated = allocateLoanPayment(waterfallInput(c));
  const a = inUnits(allocated);
  const booked = inUnits(
    bookLoanAllocation(
      allocated,
      c.decimals,
      c.balance === null ? null : toNumber(c.balance),
    ),
  );
  const step = 10 ** (4 - c.decimals);
  return {
    ...booked,
    allocation: a,
    step,
    // Principal plus extra is what the rounded total leaves after the rounded
    // interest; the debt cap cuts exactly when that exceeds the debt.
    cut:
      c.balance !== null &&
      toStep(a.total, step) - toStep(a.interest, step) > c.balance,
  };
}

/** The first case that breaks `holds`, with what reproduces it; else null. */
function firstFailure<I, O>(
  base: number,
  generate: (rng: Rng) => I,
  run: (input: I) => O,
  holds: (input: I, output: O) => boolean,
  count = CASES,
): { seed: number; input: I; output: O } | null {
  for (let seed = base; seed < base + count; seed++) {
    const input = generate(prng(seed));
    const output = run(input);
    if (!holds(input, output)) return { seed, input, output };
  }
  return null;
}

const overInstallments = (
  holds: (c: Installment, a: ReturnType<typeof allocate>) => boolean,
) => firstFailure(1_000, installment, allocate, holds);

const overBookings = (
  holds: (c: Installment, b: ReturnType<typeof book>) => boolean,
) => firstFailure(1_000, installment, book, holds);

function splitSet(rng: Rng) {
  const lines = Array.from({ length: int(rng, 1, 5) }, () =>
    rng() < 0.2
      ? pick(rng, [50, -50, 5_000, -5_000])
      : amount(rng) * pick(rng, [1, 1, -1]),
  );
  return {
    lines,
    parent: lines.reduce((s, x) => s + x, 0),
    absorb: int(rng, 0, lines.length - 1),
    decimals: pick(rng, [0, 2, 2, 3]),
  };
}

function methodCase(rng: Rng) {
  return {
    method: pick(rng, ["LINEAR", "INTEREST_ONLY"] as const),
    mode: pick(rng, ["SHORTEN_TERM", "LOWER_INSTALLMENT"] as const),
    debt: amount(rng),
    constantPrincipal: amount(rng),
    remaining: pick(rng, [-3, 0, 1, 2, int(rng, 1, 600)]),
    count: int(rng, 1, 600),
  };
}

const methodResult = (c: ReturnType<typeof methodCase>): number =>
  toUnits(
    methodPrincipal({
      ...c,
      debt: toNumber(c.debt),
      constantPrincipal: toNumber(c.constantPrincipal),
    }),
  );

/** A whole LINEAR SHORTEN_TERM schedule, stepped from the amount borrowed. */
function linearSchedule(rng: Rng) {
  const count = pick(rng, [1, 2, 12, 360, int(rng, 1, 600)]);
  // Tiny debts make `c` itself fall under the residue bound, or round to 0.
  const borrowed =
    rng() < 0.3 ? int(rng, 1, count * 100) : 1 + amount(rng) + int(rng, 0, 99);
  return { borrowed, count };
}

function runSchedule({ borrowed, count }: ReturnType<typeof linearSchedule>) {
  const c = constantLinearPrincipal({
    originalPrincipal: toNumber(borrowed),
    amortizationMonths: count,
    paymentFrequency: "MONTHLY",
  });
  if (c === null) throw new Error("no constant principal");
  const payments: number[] = [];
  let debt = borrowed;
  for (let remaining = count; debt > 0 && remaining > 0; remaining--) {
    const principal = toUnits(
      methodPrincipal({
        method: "LINEAR",
        mode: "SHORTEN_TERM",
        debt: toNumber(debt),
        constantPrincipal: c,
        remaining,
        count,
      }),
    );
    payments.push(principal);
    debt -= principal;
  }
  return { constant: toUnits(c), payments, debt };
}

describe("loan payment waterfall over generated installments", () => {
  it("totals the installment as principal plus interest plus extra", () => {
    expect(
      overInstallments(
        (_, a) => a.total === a.principal + a.interest + a.extra,
      ),
    ).toBeNull();
  });

  it("carries a capitalized shortfall as negative principal inside the installment", () => {
    expect(
      overInstallments(
        (c, a) =>
          !isCapitalized(c) ||
          (a.total === c.payment &&
            a.principal === c.payment - c.interest &&
            a.principal < 0 &&
            a.extra === 0 &&
            a.unpaid === c.interest - c.payment),
      ),
    ).toBeNull();
  });

  it("books no negative part and never more extra than configured", () => {
    expect(
      overInstallments(
        (c, a) =>
          a.interest >= 0 &&
          a.extra >= 0 &&
          a.extra <= c.extra &&
          (isCapitalized(c) || a.principal >= 0),
      ),
    ).toBeNull();
  });

  it("never exceeds the configured installment", () => {
    expect(overInstallments((c, a) => a.total <= c.payment)).toBeNull();
  });

  it("never retires more principal than a known debt", () => {
    expect(
      overInstallments(
        (c, a) =>
          c.balance === null ||
          isCapitalized(c) ||
          a.principal + a.extra <= c.balance,
      ),
    ).toBeNull();
  });

  it("reports the interest the installment did not cover", () => {
    expect(
      overInstallments(
        (c, a) => a.unpaid === Math.max(0, c.interest - c.payment),
      ),
    ).toBeNull();
  });

  it("generates capitalized, shed-extra, debt-capped and final installments", () => {
    const seen = { capitalized: 0, shed: 0, cut: 0, final: 0 };
    for (let seed = 1_000; seed < 1_000 + CASES; seed++) {
      const c = installment(prng(seed));
      const b = book(c);
      if (isCapitalized(c)) seen.capitalized++;
      if (b.allocation.extra < c.extra) seen.shed++;
      if (b.cut) seen.cut++;
      if (c.balance && b.allocation.principal === c.balance) seen.final++;
    }
    expect(Math.min(...Object.values(seen))).toBeGreaterThan(0);
  });
});

describe("loan booking in the currency's minor unit over generated installments", () => {
  it("books lines that sum to the total", () => {
    expect(
      overBookings((_, b) => b.principal + b.interest + b.extra === b.total),
    ).toBeNull();
  });

  it("books every line and the total in whole minor units", () => {
    expect(
      overBookings((_, b) =>
        [b.principal, b.interest, b.extra, b.total].every(
          (x) => x % b.step === 0,
        ),
      ),
    ).toBeNull();
  });

  it("never books more principal than a known debt", () => {
    expect(
      overBookings(
        (c, b) => c.balance === null || b.principal + b.extra <= c.balance,
      ),
    ).toBeNull();
  });

  it("turns no line negative that the allocation did not", () => {
    expect(
      overBookings(
        (_, b) =>
          b.allocation.principal < 0 || (b.principal >= 0 && b.extra >= 0),
      ),
    ).toBeNull();
  });

  it("moves the total by at most half a unit, and only down past that when the debt cuts it", () => {
    expect(
      overBookings((_, b) =>
        b.cut
          ? b.total <= toStep(b.allocation.total, b.step)
          : Math.abs(b.total - b.allocation.total) * 2 <= b.step,
      ),
    ).toBeNull();
  });
});

describe("split booking in the minor unit over generated balanced sets", () => {
  it("keeps the lines summing to the parent and moves only the absorbing line by more than half a unit", () => {
    expect(
      firstFailure(
        2_000_000,
        splitSet,
        (c) => {
          const r = bookSplitsAtMinorUnit(
            c.lines.map(toNumber),
            toNumber(c.parent),
            c.decimals,
            c.absorb,
          );
          return {
            parent: toUnits(r.parentAmount),
            lines: r.amounts.map(toUnits),
          };
        },
        (c, r) =>
          r.lines.reduce((s, x) => s + x, 0) === r.parent &&
          r.lines.every(
            (x, i) =>
              i === c.absorb ||
              Math.abs(x - c.lines[i]) * 2 <= 10 ** (4 - c.decimals),
          ),
      ),
    ).toBeNull();
  });
});

describe("mortgage method principal over generated terms", () => {
  it("prices nothing on no debt and never outside the debt", () => {
    expect(
      firstFailure(3_000_000, methodCase, methodResult, (c, p) =>
        c.debt === 0 ? p === 0 : p >= 0 && p <= c.debt,
      ),
    ).toBeNull();
  });

  it("retires the whole debt on the last payment of an interest-only or lower-installment schedule", () => {
    expect(
      firstFailure(
        3_000_000,
        methodCase,
        methodResult,
        (c, p) =>
          c.remaining > 1 ||
          (c.method === "LINEAR" && c.mode === "SHORTEN_TERM") ||
          p === c.debt,
      ),
    ).toBeNull();
  });

  it("retires a linear shorten-term debt exactly within its term, with no residue payment trailing", () => {
    expect(
      firstFailure(
        4_000_000,
        linearSchedule,
        runSchedule,
        ({ borrowed, count }, s) => {
          const bound = toUnits(linearResidueBound(count));
          const last = s.payments.length - 1;
          return (
            s.debt === 0 &&
            s.payments.reduce((sum, p) => sum + p, 0) === borrowed &&
            s.payments.slice(0, last).every((p) => p === s.constant) &&
            // Whatever follows a regular payment is more than a residue.
            (last === 0 || s.payments[last] > bound)
          );
        },
        SCHEDULES,
      ),
    ).toBeNull();
  });

  it("generates absorbed residues and constants under the residue bound", () => {
    const seen = { absorbed: 0, underBound: 0, fullTerm: 0 };
    for (let seed = 4_000_000; seed < 4_000_000 + SCHEDULES; seed++) {
      const input = linearSchedule(prng(seed));
      const s = runSchedule(input);
      if (s.payments[s.payments.length - 1] > s.constant) seen.absorbed++;
      if (s.constant <= toUnits(linearResidueBound(input.count))) {
        seen.underBound++;
      }
      if (input.count > 1 && s.payments.length === input.count) seen.fullTerm++;
    }
    expect(Math.min(...Object.values(seen))).toBeGreaterThan(0);
  });
});
