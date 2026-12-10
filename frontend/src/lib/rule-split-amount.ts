/**
 * A split part's amount as a fixed amount or a percentage of the transaction,
 * beside a capture and "the rest" (`docs/specs/transaction-rules-structural-actions.md`
 * section 3.4). Mirrors `backend/src/transaction-rules/rule-split-amount.ts`:
 * the server stores `"120.5"` and `"25%"`; the editor holds the choice and the
 * number apart, so the select and the number field each own one of them.
 */
import { sumMoney } from '@/lib/format';
import { SPLIT_REST } from '@/lib/rule-actions';

/** The editor's choice for a part whose amount is a fixed amount. */
export const SPLIT_FIXED = 'fixed';
/** The editor's choice for a part whose amount is a percentage of the transaction. */
export const SPLIT_PERCENT = 'percent';

/** The places a fixed amount is entered at, unless the stored one has more. */
export const SPLIT_FIXED_ENTRY_DECIMALS = 2;
/** The places a percentage carries, in the editor and on the server. */
export const SPLIT_PERCENT_DECIMALS = 2;
/** The most decimals a stored fixed amount carries (the money column's scale). */
const SPLIT_FIXED_MAX_DECIMALS = 8;
/** `RULE_MONEY_ABS_MAX` on the server: a fixed amount stays below it. */
export const SPLIT_FIXED_MAX = 10 ** 12;

/**
 * The suffix of a stored percentage (`"25%"`): part of the wire format the
 * server parses, never shown to a person; the summary writes a percentage
 * with `formatPercentTrimmed`.
 */
const STORED_PERCENT_SUFFIX = '%';

const FIXED = /^\d{1,13}(?:\.\d{1,8})?$/;
const PERCENT = /^(\d{1,3}(?:\.\d{1,2})?)%$/;

/** A part's amount as the editor holds it: the select's value and, for a fixed amount or a percentage, the number. */
export interface EditorSplitAmount {
  readonly amount: string;
  readonly amountValue: number | null;
}

/**
 * The editor's form of a stored amount. A fixed amount or a percentage becomes
 * its choice and its number; anything else is kept as it is (a capture,
 * `rest`, or a shape the server refuses and the editor reports).
 */
export function splitAmountFromApi(stored: string): EditorSplitAmount {
  if (FIXED.test(stored)) return { amount: SPLIT_FIXED, amountValue: Number(stored) };
  const percent = PERCENT.exec(stored);
  if (percent !== null) return { amount: SPLIT_PERCENT, amountValue: Number(percent[1]) };
  return { amount: stored, amountValue: null };
}

/** `value` written as a plain decimal at most `decimals` long, without an exponent or trailing zeros. */
function plainDecimal(value: number, decimals: number): string {
  const fixed = value.toFixed(decimals);
  return fixed.includes('.') ? fixed.replace(/\.?0+$/, '') : fixed;
}

/** The stored form of an editor amount; a fixed amount or a percentage without a number is sent empty. */
export function splitAmountToApi(part: EditorSplitAmount): string {
  if (part.amount === SPLIT_FIXED) {
    return part.amountValue === null ? '' : plainDecimal(part.amountValue, SPLIT_FIXED_MAX_DECIMALS);
  }
  if (part.amount === SPLIT_PERCENT) {
    return part.amountValue === null
      ? ''
      : plainDecimal(part.amountValue, SPLIT_PERCENT_DECIMALS) + STORED_PERCENT_SUFFIX;
  }
  return part.amount;
}

/** Whether the part's amount is one the person types: a fixed amount or a percentage. */
export const isTypedSplitAmount = (amount: string): boolean => amount === SPLIT_FIXED || amount === SPLIT_PERCENT;

/** The places a fixed amount is entered and shown at: two, or more when it has them, so opening a rule never rounds it. */
export function fixedEntryDecimals(value: number | null): number {
  if (value === null) return SPLIT_FIXED_ENTRY_DECIMALS;
  const fraction = plainDecimal(value, SPLIT_FIXED_MAX_DECIMALS).split('.')[1] ?? '';
  return Math.max(SPLIT_FIXED_ENTRY_DECIMALS, fraction.length);
}

/**
 * Whether the parts' percentages can be saved (the server's `SPLIT_PERCENT_TOTAL`):
 * with no percentage, always; when every part is a percentage, they add up to
 * exactly 100; otherwise they add up to less than 100 and one part takes the
 * rest. A part whose amount is still to be chosen, or a percentage still to
 * be entered, is left to its own error, as the server leaves a part it cannot
 * read.
 */
export function splitPercentagesFit(all: readonly EditorSplitAmount[]): boolean {
  const parts = all.filter((part) => part.amount !== '');
  const percents = parts.filter((part) => part.amount === SPLIT_PERCENT);
  if (percents.length === 0) return true;
  const values = percents.flatMap((part) => (part.amountValue === null ? [] : [part.amountValue]));
  if (values.length < percents.length) return true;
  const total = sumMoney(values, SPLIT_PERCENT_DECIMALS);
  if (percents.length === parts.length) return total === 100;
  return total < 100 && parts.some((part) => part.amount === SPLIT_REST);
}
