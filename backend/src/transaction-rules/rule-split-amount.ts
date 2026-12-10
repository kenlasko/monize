import { SPLIT_REST_AMOUNT } from "./rule-action.types";
import {
  MONEY_SCALE,
  fromScaledUnits,
  sumMoney,
  toScaledUnits,
} from "../common/round.util";
import { RULE_MONEY_ABS_MAX } from "./transaction-rules.limits";

/**
 * What the stored `amount` of a `split` part names (spec
 * `docs/specs/transaction-rules-structural-actions.md` section 3.4):
 *
 * - `"rest"`: whatever the other parts leave;
 * - `"{name}"`: a capture of the rule's `matches` patterns;
 * - `"120.50"`: a fixed magnitude, dot-separated, 1..8 decimals;
 * - `"25%"` / `"33.3333%"`: a share of the row's amount, more than 0 and at
 *   most 100, 0..4 decimals.
 *
 * A fixed amount and a percentage are magnitudes: the part takes the parent
 * row's sign, like a captured amount.
 */
export type SplitPartAmount =
  | { readonly kind: "rest" }
  | { readonly kind: "capture"; readonly name: string }
  | { readonly kind: "fixed"; readonly magnitude: number }
  | { readonly kind: "percent"; readonly percent: number };

/** The decimals a stored percentage may carry. */
export const SPLIT_PERCENT_DECIMALS = 4;

const CAPTURE = /^\{([a-z][a-z0-9]{0,19})\}$/;
const FIXED = /^\d{1,13}(?:\.\d{1,8})?$/;
const PERCENT = /^(\d{1,3}(?:\.\d{1,4})?)%$/;

/** The part amount `value` names, or null when it is none of the four shapes. */
export function parseSplitPartAmount(value: unknown): SplitPartAmount | null {
  if (typeof value !== "string") return null;
  if (value === SPLIT_REST_AMOUNT) return { kind: "rest" };
  const capture = CAPTURE.exec(value);
  if (capture !== null) return { kind: "capture", name: capture[1] };
  if (FIXED.test(value)) {
    const magnitude = Number(value);
    return magnitude > 0 && magnitude < RULE_MONEY_ABS_MAX
      ? { kind: "fixed", magnitude }
      : null;
  }
  const percent = PERCENT.exec(value);
  if (percent !== null) {
    const share = Number(percent[1]);
    return share > 0 && share <= 100
      ? { kind: "percent", percent: share }
      : null;
  }
  return null;
}

/** The sum of the percentages among `amounts`, exact at `SPLIT_PERCENT_DECIMALS`. */
export function splitPercentTotal(
  amounts: readonly (SplitPartAmount | null)[],
): number {
  return sumMoney(
    amounts.flatMap((a) => (a?.kind === "percent" ? [a.percent] : [])),
    SPLIT_PERCENT_DECIMALS,
  );
}

/**
 * Whether the percentages of a split's parts are acceptable: with no
 * percentage, always; when every part is a percentage, they add up to exactly
 * 100; otherwise they add up to less than 100 and one part takes the rest, so
 * the parts can always cover the row's amount. A part whose amount is not
 * readable is left to its own error.
 */
export function splitPercentagesFit(
  amounts: readonly (SplitPartAmount | null)[],
): boolean {
  const known = amounts.filter((a): a is SplitPartAmount => a !== null);
  if (!known.some((a) => a.kind === "percent")) return true;
  const total = splitPercentTotal(known);
  if (known.every((a) => a.kind === "percent")) return total === 100;
  return total < 100 && known.some((a) => a.kind === "rest");
}

/**
 * `percent` of the magnitude `total`, rounded half up at `decimals` places.
 * Computed in integer units (`total` at `MONEY_SCALE`, the percentage at
 * `SPLIT_PERCENT_DECIMALS`), never as a float product.
 */
export function percentOfMagnitude(
  total: number,
  percent: number,
  decimals: number,
): number {
  const places = Math.max(0, Math.min(MONEY_SCALE, Math.trunc(decimals)));
  const totalUnits = toScaledUnits(Math.abs(total), MONEY_SCALE);
  const percentUnits = toScaledUnits(percent, SPLIT_PERCENT_DECIMALS);
  // total * percent / 100, from MONEY_SCALE + SPLIT_PERCENT_DECIMALS + 2
  // places down to `places`.
  const divisor =
    10n ** BigInt(MONEY_SCALE - places + SPLIT_PERCENT_DECIMALS + 2);
  const product = totalUnits * percentUnits;
  const units = (product * 2n + divisor) / (divisor * 2n);
  return fromScaledUnits(units, places);
}
