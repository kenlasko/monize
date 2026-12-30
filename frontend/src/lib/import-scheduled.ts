import { moneyDecimalsForCurrency, roundMoney, sumMoney } from '@/lib/format';
import type { ImportScheduledLine, ImportScheduledMatch, ImportScheduledPost } from '@/lib/import';

/**
 * The decisions a person makes about the rows of a file that look like a
 * scheduled bill or deposit (docs/specs/import-scheduled-match.md section 5).
 * Pure: which rows match, and the amounts of the lines, are the server's.
 */

/** What the person changed about one match; what is absent has its default. */
export interface ScheduledChoice {
  /** Post the scheduled transaction in the row's place. */
  post?: boolean;
  /** The line of a split that takes the difference in amount. */
  differenceLineId?: string;
}

/** The person's choices, by `scheduledMatchKey`. */
export type ScheduledChoices = ReadonlyMap<string, ScheduledChoice>;

/** The matches of one file, as the check answered them. */
export interface ScheduledMatchFile {
  fileIndex: number;
  currencyCode: string;
  scheduledMatches: readonly ImportScheduledMatch[];
}

/** Why a match cannot be posted as the choices stand. */
export type ScheduledHold =
  /** An earlier occurrence of the same schedule is not being posted. */
  | { reason: 'earlier'; dueDate: string }
  /** A row of another file already posts this occurrence. */
  | { reason: 'otherFile' };

/** A match with its choices applied. */
export interface ResolvedScheduledMatch {
  match: ImportScheduledMatch;
  post: boolean;
  hold: ScheduledHold | null;
  /** What the file's amount is over or under the lines; zero when they add up, or there are none. */
  difference: number;
  differenceLineId: string | null;
  /** The lines as they will be posted: they add up to the file's amount. */
  lines: ImportScheduledLine[];
}

export const scheduledMatchKey = (fileIndex: number, row: number) => `${fileIndex}:${row}`;

export function withScheduledChoice(
  choices: ScheduledChoices,
  key: string,
  choice: ScheduledChoice,
): ScheduledChoices {
  return new Map(choices).set(key, { ...choices.get(key), ...choice });
}

/** The lines at the file's amount, with the difference on the chosen one. */
function resolveLines(match: ImportScheduledMatch, choice: ScheduledChoice, currencyCode: string) {
  const { lines, differenceLineId: suggested } = match.scheduled;
  const decimals = moneyDecimalsForCurrency(currencyCode);
  const difference =
    lines.length === 0
      ? 0
      : sumMoney([match.amount, -sumMoney(lines.map((line) => line.amount), decimals)], decimals);
  const chosen = choice.differenceLineId;
  const differenceLineId = lines.some((line) => line.id === chosen) ? (chosen as string) : suggested;
  return {
    difference,
    differenceLineId,
    lines: lines.map((line) =>
      difference !== 0 && line.id === differenceLineId
        ? { ...line, amount: roundMoney(line.amount + difference, decimals) }
        : line,
    ),
  };
}

/**
 * Every match with its choices applied. An exact match starts as posted, any
 * other as an ordinary row. A schedule posts its occurrences in order, so a
 * match is held back while an earlier one of the same file is not posted, and
 * an occurrence is posted by one file only: the files are imported in turn, so
 * a later one would find it gone.
 */
export function resolveScheduledMatches(
  files: readonly ScheduledMatchFile[],
  choices: ScheduledChoices,
): Map<string, ResolvedScheduledMatch> {
  const resolved = new Map<string, ResolvedScheduledMatch>();
  const taken = new Set<string>();
  for (const { fileIndex, currencyCode, scheduledMatches } of files) {
    const notPosted = new Map<string, string>();
    const inOrder = [...scheduledMatches].sort((a, b) =>
      a.scheduled.occurrenceDate.localeCompare(b.scheduled.occurrenceDate),
    );
    for (const match of inOrder) {
      const { scheduledTransactionId, occurrenceDate, dueDate } = match.scheduled;
      const key = scheduledMatchKey(fileIndex, match.row);
      const slot = `${scheduledTransactionId}|${occurrenceDate}`;
      const choice = choices.get(key) ?? {};
      const earlier = notPosted.get(scheduledTransactionId);
      const hold: ScheduledHold | null = taken.has(slot)
        ? { reason: 'otherFile' }
        : earlier !== undefined
          ? { reason: 'earlier', dueDate: earlier }
          : null;
      const post = hold === null && (choice.post ?? match.exact);
      if (post) taken.add(slot);
      // An occurrence another file posts is settled by the time this one runs.
      else if (hold?.reason !== 'otherFile' && earlier === undefined) {
        notPosted.set(scheduledTransactionId, dueDate);
      }
      resolved.set(key, { match, post, hold, ...resolveLines(match, choice, currencyCode) });
    }
  }
  return resolved;
}

/** The matches of one file the import posts, as its request carries them. */
export function scheduledPostsOf(
  file: ScheduledMatchFile,
  resolved: ReadonlyMap<string, ResolvedScheduledMatch>,
): ImportScheduledPost[] {
  return file.scheduledMatches.flatMap(({ row, scheduled }) => {
    const answer = resolved.get(scheduledMatchKey(file.fileIndex, row));
    if (!answer?.post) return [];
    return [
      {
        row,
        scheduledTransactionId: scheduled.scheduledTransactionId,
        occurrenceDate: scheduled.occurrenceDate,
        overrideId: scheduled.overrideId,
        ...(answer.lines.length > 0
          ? { lines: answer.lines.map(({ id, amount }) => ({ id, amount })) }
          : {}),
      },
    ];
  });
}
