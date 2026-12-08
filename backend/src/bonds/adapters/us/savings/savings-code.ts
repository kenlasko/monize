import { SeriesFetchError } from "../../../bond-adapter";
import {
  addDays,
  addMonthsClamped,
  isValidYMD,
  parseYMD,
} from "../../../domain/calendar-date";

/** The two savings bond programs (`docs/specs/us-savings-bonds.md`). */
export type SavingsProgram = "I" | "EE";

export const SAVINGS_PROGRAMS: readonly SavingsProgram[] = ["I", "EE"];

/** Months of one rate window: a fixed rate is sold for six months. */
export const WINDOW_MONTHS = 6;

/**
 * The program, the year and the window's first month (May or November). Letters
 * and digits only, 7 or 8 characters, so it can never be read as a CUSIP code
 * (9 or 15 characters).
 */
const CODE_PATTERN = /^(I|EE)(\d{4})(05|11)$/;

export interface ParsedSavingsCode {
  /** Upper case: `I202611`, `EE202605`. */
  readonly code: string;
  readonly program: SavingsProgram;
  /** The first day the window's fixed rate is sold (`YYYY-MM-01`). */
  readonly windowFrom: string;
  /** The last day of the window, five months and a day later. */
  readonly windowTo: string;
}

/** A code echoed back in an error: letters and digits only, never free text. */
function safeEcho(raw: unknown): string {
  return typeof raw === "string" && /^[A-Za-z0-9]{1,16}$/.test(raw) ? raw : "";
}

/** The last day of the six-month window that starts on `windowFrom`. */
export function windowEnd(windowFrom: string): string {
  return addDays(addMonthsClamped(windowFrom, WINDOW_MONTHS), -1);
}

/** The savings series code grammar (spec section 5), or null when `raw` does not follow it. */
export function readSavingsCode(raw: unknown): ParsedSavingsCode | null {
  if (typeof raw !== "string" || raw.length > 16) return null;
  const code = raw.trim().toUpperCase();
  const match = CODE_PATTERN.exec(code);
  if (!match) return null;
  const windowFrom = `${match[2]}-${match[3]}-01`;
  if (!isValidYMD(windowFrom)) return null;
  return {
    code,
    program: match[1] as SavingsProgram,
    windowFrom,
    windowTo: windowEnd(windowFrom),
  };
}

/** `readSavingsCode`, refusing a code that does not follow the grammar. */
export function parseSavingsCode(raw: unknown): ParsedSavingsCode {
  const parsed = readSavingsCode(raw);
  if (parsed === null) {
    throw new SeriesFetchError("SERIES_CODE_INVALID", {
      seriesCode: safeEcho(raw),
    });
  }
  return parsed;
}

export function isSavingsProgram(value: string): value is SavingsProgram {
  return (SAVINGS_PROGRAMS as readonly string[]).includes(value);
}

/**
 * The code of the series of `program` a bond bought on `saleDate` belongs to:
 * the window from 1 May to 31 October, or from 1 November to 30 April.
 */
export function savingsSeriesCodeFor(
  program: SavingsProgram,
  saleDate: string,
): string {
  const { year, month } = parseYMD(saleDate);
  if (month >= 5 && month <= 10) return `${program}${year}05`;
  return month >= 11 ? `${program}${year}11` : `${program}${year - 1}11`;
}
