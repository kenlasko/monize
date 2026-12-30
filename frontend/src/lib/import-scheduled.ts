import { moneyDecimalsForCurrency, roundMoney, sumMoney } from '@/lib/format';
import type {
  ImportScheduledBlocked,
  ImportScheduledLine,
  ImportScheduledMatch,
  ImportScheduledPost,
} from '@/lib/import';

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
  /** The accounts the other files of the import go to. */
  otherAccountIds: readonly string[];
  scheduledMatches: readonly ImportScheduledMatch[];
  scheduledBlocked: readonly ImportScheduledBlocked[];
}

/** Why a match cannot be posted as the choices stand. */
export type ScheduledHold =
  /** An earlier occurrence of the same schedule is not being posted. */
  | { reason: 'earlier'; dueDate: string }
  /** Another file of the import has the same schedule, or a row of the account it pays into. */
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

/**
 * The schedules each file leaves to an earlier one, by file index. Every file
 * was checked against the account as it is now, but they are imported in turn:
 * what an earlier file does with a schedule's rows, posted or imported as they
 * are, changes what a later one finds. So one file per schedule offers it.
 */
export function schedulesOfEarlierFiles(
  files: readonly ScheduledMatchFile[],
): ReadonlyMap<number, ReadonlySet<string>> {
  const seen = new Set<string>();
  const earlier = new Map<number, ReadonlySet<string>>();
  for (const file of files) {
    earlier.set(file.fileIndex, new Set(seen));
    for (const { scheduled } of file.scheduledMatches) seen.add(scheduled.scheduledTransactionId);
    for (const { scheduledTransactionId } of file.scheduledBlocked) seen.add(scheduledTransactionId);
  }
  return earlier;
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
 * match is held back while an earlier one of the same file is not posted. It is
 * also held back when an earlier file has the same schedule, and when another
 * file goes to an account the posting writes in: that file has the other side
 * of the transfer, which would be written twice.
 */
export function resolveScheduledMatches(
  files: readonly ScheduledMatchFile[],
  choices: ScheduledChoices,
): Map<string, ResolvedScheduledMatch> {
  const resolved = new Map<string, ResolvedScheduledMatch>();
  const earlierFiles = schedulesOfEarlierFiles(files);
  for (const { fileIndex, currencyCode, otherAccountIds, scheduledMatches } of files) {
    const notPosted = new Map<string, string>();
    const inOrder = [...scheduledMatches].sort((a, b) =>
      a.scheduled.occurrenceDate.localeCompare(b.scheduled.occurrenceDate),
    );
    for (const match of inOrder) {
      const { scheduledTransactionId, dueDate, transferAccountIds } = match.scheduled;
      const key = scheduledMatchKey(fileIndex, match.row);
      const choice = choices.get(key) ?? {};
      const earlier = notPosted.get(scheduledTransactionId);
      const inOtherFile =
        earlierFiles.get(fileIndex)?.has(scheduledTransactionId) ||
        transferAccountIds.some((id) => otherAccountIds.includes(id));
      const hold: ScheduledHold | null = inOtherFile
        ? { reason: 'otherFile' }
        : earlier !== undefined
          ? { reason: 'earlier', dueDate: earlier }
          : null;
      const post = hold === null && (choice.post ?? match.exact);
      if (!post && earlier === undefined) notPosted.set(scheduledTransactionId, dueDate);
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
