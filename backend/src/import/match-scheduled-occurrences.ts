import { MONEY_SCALE, roundMoney } from "../common/round.util";
import { dayNumber } from "../import-preview/possible-duplicates";
import { matchesAliasPattern } from "../payees/alias-match.util";
import {
  normalizePayeeName,
  significantTokens,
  similarity,
} from "../payees/payee-normalize.util";
import type { ImportOccurrence } from "../scheduled-transactions/scheduled-import-occurrences.service";

/**
 * Matching the rows of a file import with the scheduled occurrences still due
 * in its account (docs/specs/import-scheduled-match.md sections 3 and 4).
 * Pure: the review and the import both match through `matchScheduledOccurrences`.
 */

/** How far a possible match's amount may be from the scheduled one. */
export const SCHEDULED_AMOUNT_TOLERANCE = 0.1;

/** How alike two normalized names must be to count as similar. */
const NAME_SIMILARITY = 0.75;

const MIN_TOKEN_LENGTH = 3;

/** A file row, as the matcher needs it. */
export interface ScheduledMatchRow {
  /** Its position in the parsed file. */
  row: number;
  /** `YYYY-MM-DD`. */
  date: string;
  amount: number;
  payee: string | null;
  /** The account the file says the money went to; null when it says none. */
  paysInto: string | null;
  /** Pairs only with an occurrence dated fewer than this many days from it. */
  closerThanDays?: number;
}

export type MatchOccurrence = Pick<
  ImportOccurrence,
  | "scheduledTransactionId"
  | "occurrenceDate"
  | "dueDate"
  | "amount"
  | "windowDays"
  | "name"
  | "payeeId"
  | "payeeName"
  | "transferAccountId"
  | "lines"
>;

/** Every account the occurrence pays into. */
export function paidAccountIds(
  occurrence: Pick<MatchOccurrence, "transferAccountId" | "lines">,
): string[] {
  const ids = [
    occurrence.transferAccountId,
    ...(occurrence.lines ?? []).map((line) => line.transferAccountId),
  ];
  return [...new Set(ids.filter((id): id is string => id !== null))];
}

export interface ScheduledMatch<O extends MatchOccurrence = ImportOccurrence> {
  row: number;
  occurrence: O;
  /** Payee, date and amount all agree. */
  exact: boolean;
}

/** A row whose occurrence cannot post before an earlier one does. */
export interface ScheduledBlocked<
  O extends MatchOccurrence = ImportOccurrence,
> {
  row: number;
  occurrence: O;
  /** The occurrence to post or skip first. */
  blockedBy: O;
}

export interface ScheduledMatches<
  O extends MatchOccurrence = ImportOccurrence,
> {
  matches: ScheduledMatch<O>[];
  blocked: ScheduledBlocked<O>[];
}

type PayeeFit = "match" | "similar" | "none";

/** Whether the bank's text names the occurrence's payee. */
export function payeeFit(
  text: string | null,
  occurrence: Pick<MatchOccurrence, "name" | "payeeName">,
  aliases: readonly string[],
): PayeeFit {
  const raw = text?.trim() ?? "";
  if (raw === "") return "none";
  const wanted = (occurrence.payeeName ?? "").trim() || occurrence.name.trim();
  if (
    raw.toLowerCase() === wanted.toLowerCase() ||
    aliases.some((alias) => matchesAliasPattern(raw, alias))
  ) {
    return "match";
  }
  const a = normalizePayeeName(raw);
  const b = normalizePayeeName(wanted);
  if (a === "" || b === "") return "none";
  // Equal only once numbers and suffixes are dropped is similar, never the
  // payee: "Car Loan 1" and "Car Loan 2" normalize to one name.
  return a === b ||
    containsWords(a, b) ||
    containsWords(b, a) ||
    similarity(a, b) >= NAME_SIMILARITY
    ? "similar"
    : "none";
}

/** Whether every significant word of `words` is one of `name`. */
function containsWords(name: string, words: string): boolean {
  const wanted = significantTokens(words, MIN_TOKEN_LENGTH);
  const held = new Set(name.split(" "));
  return wanted.length > 0 && wanted.every((word) => held.has(word));
}

interface Candidate<O> {
  row: ScheduledMatchRow;
  position: number;
  occurrence: O;
  exact: boolean;
  fit: PayeeFit;
  days: number;
  difference: number;
}

/**
 * The pair, `days` apart and inside the occurrence's window, as a candidate;
 * null when the rest of section 3's rule refuses it.
 */
function candidateOf<O extends MatchOccurrence>(
  row: ScheduledMatchRow,
  position: number,
  occurrence: O,
  days: number,
  aliases: readonly string[],
): Candidate<O> | null {
  const { amount } = occurrence;
  if (amount === null || amount === 0 || amount > 0 !== row.amount > 0) {
    return null;
  }
  if (
    row.paysInto !== null &&
    !paidAccountIds(occurrence).includes(row.paysInto)
  ) {
    return null;
  }
  const difference = roundMoney(Math.abs(row.amount - amount), MONEY_SCALE);
  if (
    difference >
    roundMoney(Math.abs(amount) * SCHEDULED_AMOUNT_TOLERANCE, MONEY_SCALE)
  ) {
    return null;
  }
  const same = days === 0 && difference === 0;
  const fit = payeeFit(row.payee, occurrence, aliases);
  if (fit === "none" && !same) return null;
  return {
    row,
    position,
    occurrence,
    exact: same && fit === "match",
    fit,
    days,
    difference,
  };
}

/**
 * Every pair section 3 allows. Each date is parsed once and an occurrence is
 * compared only with the rows inside its window: a file can hold thousands of
 * rows and an account hundreds of occurrences, and this runs in the request.
 */
function allCandidates<O extends MatchOccurrence>(
  rows: readonly ScheduledMatchRow[],
  occurrences: readonly O[],
  aliasesByPayee: ReadonlyMap<string, readonly string[]>,
): Candidate<O>[] {
  const positionsByDay = new Map<number, number[]>();
  for (const [position, row] of rows.entries()) {
    const day = dayNumber(row.date);
    const positions = positionsByDay.get(day);
    if (positions === undefined) positionsByDay.set(day, [position]);
    else positions.push(position);
  }
  const candidates: Candidate<O>[] = [];
  for (const occurrence of occurrences) {
    const { payeeId, windowDays } = occurrence;
    const aliases = (payeeId && aliasesByPayee.get(payeeId)) || [];
    const due = dayNumber(occurrence.dueDate);
    for (let day = due - windowDays; day <= due + windowDays; day++) {
      const days = Math.abs(day - due);
      for (const position of positionsByDay.get(day) ?? []) {
        const row = rows[position];
        if (row.closerThanDays !== undefined && days >= row.closerThanDays) {
          continue;
        }
        const candidate = candidateOf(row, position, occurrence, days, aliases);
        if (candidate) candidates.push(candidate);
      }
    }
  }
  return candidates;
}

/** The closer payee first, between pairs as close in date and amount. */
const FIT_ORDER: Record<PayeeFit, number> = { match: 0, similar: 1, none: 2 };

const slotKey = (o: MatchOccurrence) =>
  `${o.scheduledTransactionId}|${o.occurrenceDate}`;

/** Section 3's ranking, one to one: rows and occurrences are each taken once. */
function takeInOrder<O extends MatchOccurrence>(
  candidates: readonly Candidate<O>[],
): Candidate<O>[] {
  const ranked = [...candidates].sort(
    (a, b) =>
      Number(b.exact) - Number(a.exact) ||
      a.days - b.days ||
      a.difference - b.difference ||
      FIT_ORDER[a.fit] - FIT_ORDER[b.fit] ||
      a.position - b.position ||
      slotKey(a.occurrence).localeCompare(slotKey(b.occurrence)),
  );
  const rows = new Set<number>();
  const slots = new Set<string>();
  return ranked.filter((candidate) => {
    const slot = slotKey(candidate.occurrence);
    if (rows.has(candidate.position) || slots.has(slot)) return false;
    rows.add(candidate.position);
    slots.add(slot);
    return true;
  });
}

/** Whether `a` is written before `b`: the import writes by date, then position. */
function writtenBefore(a: Candidate<unknown>, b: Candidate<unknown>): boolean {
  return a.row.date === b.row.date
    ? a.row.row < b.row.row
    : a.row.date < b.row.date;
}

/**
 * Match `rows` with `occurrences`, which hold each schedule's occurrences from
 * its next due one without a gap, in posting order. `aliasesByPayee` holds the
 * alias patterns of each payee.
 *
 * A match behind an occurrence no row pays cannot post, so it is withdrawn
 * and the rows are matched again without it: its row may still pay another
 * schedule. When that leaves a row for the occurrence it waited for, it comes
 * back, once. What stays withdrawn with its row unmatched is reported as
 * blocked.
 */
export function matchScheduledOccurrences<O extends MatchOccurrence>(
  rows: readonly ScheduledMatchRow[],
  occurrences: readonly O[],
  aliasesByPayee: ReadonlyMap<string, readonly string[]>,
): ScheduledMatches<O> {
  const bySchedule = new Map<string, O[]>();
  for (const occurrence of occurrences) {
    const list = bySchedule.get(occurrence.scheduledTransactionId) ?? [];
    list.push(occurrence);
    bySchedule.set(occurrence.scheduledTransactionId, list);
  }
  const all = allCandidates(rows, occurrences, aliasesByPayee);

  const withdrawn = new Map<number, { taken: Candidate<O>; blockedBy: O }>();
  const gone = new Set<string>();
  const restored = new Set<string>();
  for (;;) {
    const taken = takeInOrder(
      all.filter((candidate) => !gone.has(slotKey(candidate.occurrence))),
    );
    const bySlot = new Map(taken.map((c) => [slotKey(c.occurrence), c]));
    const dropped = new Set<string>();
    for (const list of bySchedule.values()) {
      let previous: Candidate<O> | null = null;
      let blockedBy: O | null = null;
      for (const occurrence of list) {
        const candidate = bySlot.get(slotKey(occurrence));
        if (!candidate) {
          blockedBy ??= occurrence;
          continue;
        }
        if (
          blockedBy === null &&
          previous &&
          !writtenBefore(previous, candidate)
        ) {
          blockedBy = occurrence;
        }
        if (blockedBy === null) {
          previous = candidate;
          continue;
        }
        dropped.add(slotKey(occurrence));
        // The first, closest match a row lost is the one to report.
        if (blockedBy !== occurrence && !withdrawn.has(candidate.position)) {
          withdrawn.set(candidate.position, { taken: candidate, blockedBy });
        }
      }
    }
    if (dropped.size === 0) {
      const freed = [...bySchedule.values()].flatMap((list) =>
        list.flatMap((occurrence, index) => {
          const slot = slotKey(occurrence);
          return gone.has(slot) &&
            !restored.has(slot) &&
            index > 0 &&
            bySlot.has(slotKey(list[index - 1]))
            ? [slot]
            : [];
        }),
      );
      if (freed.length > 0) {
        for (const slot of freed) {
          gone.delete(slot);
          restored.add(slot);
        }
        for (const [position, { taken: lost }] of withdrawn) {
          if (freed.includes(slotKey(lost.occurrence))) {
            withdrawn.delete(position);
          }
        }
        continue;
      }
      const matchedRows = new Set(taken.map((c) => c.row.row));
      return {
        matches: taken
          .map(({ row, occurrence, exact }) => ({
            row: row.row,
            occurrence,
            exact,
          }))
          .sort((a, b) => a.row - b.row),
        blocked: [...withdrawn.values()]
          .filter(({ taken: { row } }) => !matchedRows.has(row.row))
          .map(({ taken: { row, occurrence }, blockedBy }) => ({
            row: row.row,
            occurrence,
            blockedBy,
          }))
          .sort((a, b) => a.row - b.row),
      };
    }
    for (const slot of dropped) gone.add(slot);
  }
}
