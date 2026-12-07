import { SeriesFetchError } from "../../../bond-adapter";
import { formatYMD, isValidYMD } from "../../../domain/calendar-date";
import { ExactDecimal } from "../../../domain/exact-decimal";
import { echo, TEXT_ECHO } from "../../../series-echo";
import type { SavingsProgram } from "./savings-code";

/**
 * The fixed rates TreasuryDirect publishes for one savings bond program, read
 * from its rate page (`docs/specs/us-savings-bonds.md` section 5): the history
 * table, one row per rate window, and the page's own "Current Interest Rate"
 * block, which states the current window's fixed rate a second time.
 */
export interface RatePage {
  /** The fixed rate as a fraction ("0.014") per window start (`YYYY-MM-01`). */
  readonly fixedRates: ReadonlyMap<string, string>;
  /** The window the page calls current, and its fixed rate as a fraction. */
  readonly current: { readonly windowFrom: string; readonly fixedRate: string };
}

/** The page of each program, on the series host. */
export const RATE_PAGE_PATHS: Readonly<Record<SavingsProgram, string>> = {
  I: "/savings-bonds/i-bonds/i-bonds-interest-rates/",
  EE: "/savings-bonds/ee-bonds/may-2005-and-later/",
};

/** The first header cell of each program's fixed-rate table, as the page writes it. */
const TABLE_MARKERS: Readonly<Record<SavingsProgram, string>> = {
  I: "Date the fixed rate was set",
  EE: "Date we set the fixed rate for EE bonds",
};

const CURRENT_MARKER = "Current Interest Rate";
const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
const LONG_DATE = /^([A-Z][a-z]{2,8}) (\d{1,2}), (\d{4})$/;
const PERCENT = /^(\d{1,2}\.\d{2})%$/;
/** A fixed rate above this is not a savings bond rate (spec section 5). */
const MAX_PERCENT = ExactDecimal.fromInt(20);
const HUNDRED = ExactDecimal.fromInt(100);

function formatChanged(field: string, value?: string): SeriesFetchError {
  return new SeriesFetchError(
    "SOURCE_FORMAT_CHANGED",
    value === undefined ? { field } : { field, value: echo(value, TEXT_ECHO) },
  );
}

/** The text of an HTML fragment: tags dropped, `&nbsp;` a space, whitespace collapsed. Linear. */
function textOf(fragment: string): string {
  return fragment
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** The one occurrence of `marker`; absent or repeated is a page that changed. */
function uniqueIndex(html: string, marker: string, field: string): number {
  const at = html.indexOf(marker);
  if (at === -1 || html.indexOf(marker, at + marker.length) !== -1) {
    throw formatChanged(field);
  }
  return at;
}

/** "November 1, 2026" as `YYYY-MM-DD`, or null. */
export function parseLongDate(text: string): string | null {
  const match = LONG_DATE.exec(text);
  if (!match) return null;
  const month = MONTHS.indexOf(match[1]) + 1;
  if (month === 0) return null;
  const value = formatYMD(Number(match[3]), month, Number(match[2]));
  return isValidYMD(value) ? value : null;
}

/** "1.40%" as the fraction "0.014", bounded to 0 to 20 percent. */
export function parseRatePercent(text: string, field: string): string {
  const match = PERCENT.exec(text);
  if (!match) throw formatChanged(field, text);
  const percent = ExactDecimal.parse(match[1]);
  if (percent.cmp(MAX_PERCENT) > 0) {
    throw new SeriesFetchError("SOURCE_INCONSISTENT", {
      field,
      value: echo(text),
    });
  }
  return percent.div(HUNDRED).toTrimmedString(6, 0);
}

/** The text of the first `<tag ...>...</tag>` from `from`, and where it ends; null when there is none. */
function cellAfter(
  html: string,
  tag: string,
  from: number,
): { readonly text: string; readonly end: number } | null {
  const open = html.indexOf(`<${tag}`, from);
  if (open === -1) return null;
  const close = html.indexOf(`</${tag}>`, open);
  if (close === -1) return null;
  return { text: textOf(html.slice(open, close)), end: close };
}

/**
 * The history table: one row per window, a date and a percent. A row dated
 * before `validFrom` (`YYYY-MM`) is not read (the first Series I rate was set
 * on 1 September 1998); every later row is dated 1 May or 1 November, once.
 */
function readTable(
  html: string,
  program: SavingsProgram,
  validFrom: string,
): Map<string, string> {
  const at = uniqueIndex(html, TABLE_MARKERS[program], "rateTable");
  const bodyStart = html.indexOf("<tbody", at);
  const bodyEnd = bodyStart === -1 ? -1 : html.indexOf("</tbody>", bodyStart);
  if (bodyEnd === -1) throw formatChanged("rateTable");
  const rates = new Map<string, string>();
  for (const row of html.slice(bodyStart, bodyEnd).split("<tr").slice(1)) {
    const head = cellAfter(row, "th", 0);
    const cell = head === null ? null : cellAfter(row, "td", head.end);
    if (head === null || cell === null) throw formatChanged("rateRow");
    const date = parseLongDate(head.text);
    if (date === null) throw formatChanged("rateDate", head.text);
    if (date.slice(0, 7) < validFrom) continue;
    if (!date.endsWith("-05-01") && !date.endsWith("-11-01")) {
      throw formatChanged("rateDate", date);
    }
    if (rates.has(date)) throw formatChanged("rateDate", date);
    rates.set(date, parseRatePercent(cell.text, "fixedRate"));
  }
  if (rates.size === 0) throw formatChanged("rateTable");
  return rates;
}

/**
 * The "Current Interest Rate" block: the window it is for ("issued November 1,
 * 2026 to ...") and its fixed rate, which the Series I page states as "a fixed
 * rate of 1.40%" beside the composite and the Series EE page as the rate itself.
 */
function readCurrent(
  html: string,
  program: SavingsProgram,
): RatePage["current"] {
  const at = uniqueIndex(html, CURRENT_MARKER, "currentRate");
  const block = textOf(html.slice(at, at + 4000));
  const window = / issued ([A-Z][a-z]{2,8} \d{1,2}, \d{4}) to /.exec(block);
  const windowFrom = window === null ? null : parseLongDate(window[1]);
  if (windowFrom === null) throw formatChanged("currentWindow");
  const rate =
    program === "I"
      ? /fixed rate of (\d{1,2}\.\d{2}%)/.exec(block)
      : /Series EE Savings Bonds (\d{1,2}\.\d{2}%)/.exec(block);
  if (rate === null) throw formatChanged("currentRate");
  return { windowFrom, fixedRate: parseRatePercent(rate[1], "currentRate") };
}

/**
 * Reads a program's rate page, refusing a page whose table cannot be read and a
 * current block that disagrees with the table's row for the same window
 * (INV-BOND-006). Linear in the page's length.
 */
export function parseRatePage(
  body: Uint8Array,
  program: SavingsProgram,
  validFrom: string,
): RatePage {
  const html = new TextDecoder("utf-8", { fatal: false }).decode(body);
  const fixedRates = readTable(html, program, validFrom);
  const current = readCurrent(html, program);
  const listed = fixedRates.get(current.windowFrom);
  if (listed === undefined || listed !== current.fixedRate) {
    throw new SeriesFetchError("SOURCE_INCONSISTENT", {
      field: "currentRate",
      value: echo(current.fixedRate),
      expected: echo(listed ?? ""),
    });
  }
  return { fixedRates, current };
}
