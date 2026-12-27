import { daysBetweenYMD } from "../common/date-utils";
import { MONEY_SCALE, roundMoney, sumMoney } from "../common/round.util";
import { TransactionStatus } from "../transactions/entities/transaction-status.enum";
import type { ImportContext } from "./import-context";
import { transferAccountIdOf } from "./import-transfer-dedupe";
import {
  isQifCashTransfer,
  qifCashTransferAmount,
} from "./qif-cash-transfer-action";
import type { QifSplit, QifTransaction } from "./qif-parser";
import { statusFromQifFlags } from "./qif-status.util";

/**
 * How a multi-account QIF file's transfers find their other side when the two
 * accounts date it differently (issue #3336).
 *
 * Each account's rows keep that account's own posting date, so one card
 * payment leaves checking on the 10th and reaches the card on the 12th. The
 * importer writes both legs from whichever side it reads first and recognises
 * the second by its exact date, so the pairs are worked out here, before the
 * first row is written, and each leg is then written at the date its own
 * account states. Every exact-date check (`import-transfer-dedupe.ts`,
 * `processCashTransfer`, the merged-split cleanup) holds as it is, and so does
 * a later import of either account.
 *
 * Accounts in one currency only: across currencies the two sides state
 * different amounts, so nothing but the date could pair them.
 *
 * Everything here is pure.
 */

/** How many calendar days apart, either way, the two sides of a transfer may be. */
export const TRANSFER_PAIR_WINDOW_DAYS = 7;

/** The gaps sides are paired within, in turn: equal dates before any other. */
const WINDOWS = [0, TRANSFER_PAIR_WINDOW_DAYS] as const;

/**
 * The most steps one set of equal transfers is searched for its closest pairs.
 * Past it (thousands of equal transfers within days of each other) they are
 * paired oldest first, which pairs as many and only gives up the closest dates.
 */
const MAX_SEARCH_STEPS = 2_000_000;

/** One account block of the file. */
export interface TransferPairingBlock {
  /** The account its cash moves in: an investment block's cash account. */
  readonly accountId: string;
  readonly isInvestment: boolean;
  readonly rows: readonly QifTransaction[];
}

/** What the file's transfers were paired to, by the rows and split lines naming them. */
export interface TransferPairing {
  /** The date the other account states; one with no other side is absent. */
  readonly partnerDates: ReadonlyMap<object, string>;
  /** The split lines the other account states as one row of their total. */
  readonly receivedAsTotal: ReadonlySet<object>;
  /**
   * Those looked at and left without another side in the file. A VOID one, and
   * one between two currencies, is in neither: nothing here says what became
   * of it, and the exact-date checks decide.
   */
  readonly unpaired: ReadonlySet<object>;
}

/** One side of a transfer, as one account's block states it. */
interface TransferSide {
  /** The rows or split lines it stands for; several for a merged split. */
  readonly lines: readonly object[];
  readonly accountId: string;
  readonly otherAccountId: string;
  readonly date: string;
  /** Signed as `accountId` holds it. */
  readonly amount: number;
  readonly isVoid: boolean;
}

/** The transfers of one amount and direction between two accounts, by date. */
interface TransferGroup {
  readonly first: TransferSide[];
  readonly second: TransferSide[];
}

/** The date the leg in the other account of `line`'s transfer is written at. */
export function otherLegDate(
  ctx: Pick<ImportContext, "transferPairing">,
  line: object,
  ownDate: string,
): string {
  return ctx.transferPairing?.partnerDates.get(line) ?? ownDate;
}

/**
 * Pair the two sides of every transfer of the file: the same two accounts, in
 * one currency, exactly opposite amounts, dates at most
 * `TRANSFER_PAIR_WINDOW_DAYS` apart, each side used once.
 *
 * Sides of one date are paired first, so a transfer both accounts date alike is
 * recognised whatever else the file holds. Of the rest as many are paired as
 * can be, and of the ways to do that the one with the closest dates, so a
 * weekly transfer that posts four days late is not paired with the week before.
 *
 * A split's transfer line is a side of its own. Quicken can write the receiving
 * side of several lines as one row of their total, so the lines a split sends
 * to one account are paired with such a row when they do not all have a row of
 * their own. A row that only one of them equals is then another transfer's, and
 * so is a row of the total whose other side has another date, if the split has
 * the row's own.
 */
export function pairFileTransfers(
  blocks: readonly TransferPairingBlock[],
  accountMap: ImportContext["accountMap"],
  currencyByAccount: ReadonlyMap<string, string>,
): TransferPairing {
  const inOneCurrency = (side: TransferSide) =>
    currencyByAccount.get(side.accountId) ===
    currencyByAccount.get(side.otherAccountId);
  const { rows, splits } = sidesOf(blocks, accountMap);
  const plain = rows.filter(inOneCurrency);
  const splitLines = splits
    .map((lines) => lines.filter(inOneCurrency))
    .filter((lines) => lines.length > 0);
  const single = [...plain, ...splitLines.flat()];
  const totals = splitLines
    .flatMap(mergedSides)
    .filter((side) => side.lines.length > 1);

  // Settling a total frees the rows its lines, or its own row, were paired with
  // before, so everything else is then paired again without them.
  const receivedAsTotal = new Map<object, string>();
  for (;;) {
    const partnerDates = new Map(receivedAsTotal);
    for (const windowDays of WINDOWS) {
      const open = single.filter((side) => !partnerDates.has(side.lines[0]));
      for (const { first, second } of groupSides(open)) {
        recordPairs(partnerDates, first, second, windowDays);
      }
    }
    const settled = receivedAsTotal.size;
    const lacksRows = totals.filter((side) =>
      side.lines.some((line) => !partnerDates.has(line)),
    );
    for (const windowDays of WINDOWS) {
      pairTotals(
        receivedAsTotal,
        lacksRows.filter((side) => !receivedAsTotal.has(side.lines[0])),
        plain.filter(({ lines: [row], date }) => {
          const partner = partnerDates.get(row);
          const isFree =
            partner === undefined || (windowDays === 0 && partner !== date);
          return isFree && !receivedAsTotal.has(row);
        }),
        windowDays,
      );
    }
    if (receivedAsTotal.size === settled) {
      const unpaired = single
        .filter((side) => !side.isVoid && !partnerDates.has(side.lines[0]))
        .flatMap((side) => side.lines);
      return {
        partnerDates,
        receivedAsTotal: new Set(receivedAsTotal.keys()),
        unpaired: new Set(unpaired),
      };
    }
  }
}

/** Pair the totals of splits with the rows of the other account. */
function pairTotals(
  partnerDates: Map<object, string>,
  totals: readonly TransferSide[],
  rows: readonly TransferSide[],
  windowDays: number,
): void {
  const isTotal = new Set(totals);
  for (const { first, second } of groupSides([...totals, ...rows])) {
    const of = (sides: readonly TransferSide[], wanted: boolean) =>
      sides.filter((side) => isTotal.has(side) === wanted);
    recordPairs(partnerDates, of(first, true), of(second, false), windowDays);
    recordPairs(partnerDates, of(first, false), of(second, true), windowDays);
  }
}

/** Every side the file states: whole rows, and each split's transfer lines. */
function sidesOf(
  blocks: readonly TransferPairingBlock[],
  accountMap: ImportContext["accountMap"],
): { rows: TransferSide[]; splits: TransferSide[][] } {
  const rows: TransferSide[] = [];
  const splits: TransferSide[][] = [];
  for (const { accountId, isInvestment, rows: blockRows } of blocks) {
    for (const row of blockRows) {
      const sideOf = (
        line: QifTransaction | QifSplit,
        amount: number,
      ): TransferSide[] => {
        const otherAccountId =
          line.isTransfer && line.transferAccount
            ? transferAccountIdOf({ accountMap }, line.transferAccount)
            : undefined;
        if (!otherAccountId || otherAccountId === accountId) return [];
        return [
          {
            lines: [line],
            accountId,
            otherAccountId,
            date: row.date,
            amount: amount || 0,
            isVoid: statusFromQifFlags(row) === TransactionStatus.VOID,
          },
        ];
      };
      if (isInvestment) {
        if (isQifCashTransfer(row.action ?? "", row.transferAccount)) {
          rows.push(...sideOf(row, qifCashTransferAmount(row)));
        }
      } else if (row.splits?.length > 0) {
        splits.push(row.splits.flatMap((line) => sideOf(line, line.amount)));
      } else {
        rows.push(...sideOf(row, row.amount));
      }
    }
  }
  return { rows, splits };
}

/** The transfer lines of one split, one side per account they go to. */
function mergedSides(lines: readonly TransferSide[]): TransferSide[] {
  const byAccount = new Map<string, TransferSide[]>();
  for (const line of lines) {
    const known = byAccount.get(line.otherAccountId);
    if (known) known.push(line);
    else byAccount.set(line.otherAccountId, [line]);
  }
  return [...byAccount.values()].map((sides) => ({
    ...sides[0],
    lines: sides.flatMap((side) => side.lines),
    amount: sumMoney(
      sides.map((side) => side.amount),
      MONEY_SCALE,
    ),
  }));
}

/**
 * The sides that could be each other's: one pair of accounts, one amount, both
 * VOID or neither. Each half is in date order, and in file order within a date.
 */
function groupSides(sides: readonly TransferSide[]): TransferGroup[] {
  const groups = new Map<string, TransferGroup>();
  for (const side of sides) {
    const isFirst = side.accountId < side.otherAccountId;
    const accounts = isFirst
      ? [side.accountId, side.otherAccountId]
      : [side.otherAccountId, side.accountId];
    // As the first account holds it, so the two sides of a transfer agree.
    const amount = roundMoney(
      isFirst ? side.amount : -side.amount,
      MONEY_SCALE,
    );
    const key = [...accounts, amount, side.isVoid].join("|");
    const group = groups.get(key) ?? { first: [], second: [] };
    group[isFirst ? "first" : "second"].push(side);
    groups.set(key, group);
  }
  const byDate = (a: TransferSide, b: TransferSide) =>
    a.date < b.date ? -1 : a.date > b.date ? 1 : 0;
  for (const { first, second } of groups.values()) {
    first.sort(byDate);
    second.sort(byDate);
  }
  return [...groups.values()];
}

/** Pair the two halves of a group and note each side's date for the other. */
function recordPairs(
  partnerDates: Map<object, string>,
  first: readonly TransferSide[],
  second: readonly TransferSide[],
  windowDays: number,
): void {
  if (first.length === 0 || second.length === 0) return;
  const pairs = matchByDate(
    first.map((side) => side.date),
    second.map((side) => side.date),
    windowDays,
  );
  const note = (
    sides: readonly TransferSide[],
    partners: ReadonlyMap<number, string>,
  ) => {
    for (const [index, date] of pairedFirst(sides, partners)) {
      for (const line of sides[index].lines) partnerDates.set(line, date);
    }
  };
  note(first, new Map(pairs.map(([i, j]) => [i, second[j].date])));
  note(second, new Map(pairs.map(([i, j]) => [j, first[i].date])));
}

/**
 * The partners, with those of one date moved to its first sides. Equal sides of
 * one date are interchangeable here, but the importer's duplicate count skips
 * the first of them, so the ones left without a partner have to come last.
 */
function pairedFirst(
  sides: readonly TransferSide[],
  partners: ReadonlyMap<number, string>,
): [number, string][] {
  const placed: [number, string][] = [];
  let next = 0;
  for (const [index, side] of sides.entries()) {
    if (index === 0 || sides[index - 1].date !== side.date) next = index;
    const date = partners.get(index);
    if (date !== undefined) placed.push([next++, date]);
  }
  return placed;
}

/**
 * Pair two ascending lists of dates: as many pairs as there can be with no two
 * dates more than `windowDays` apart, and the fewest days apart
 * in total. Answers index pairs.
 *
 * Pairs never need to cross (uncrossing two makes neither gap larger than the
 * larger one was), so the best answer for the rest of both lists depends only
 * on where each has got to. For one entry of `first` only the entries of
 * `second` within the window are a real choice, which keeps the search as wide
 * as the window and not as the file.
 */
export function matchByDate(
  first: readonly string[],
  second: readonly string[],
  windowDays: number = TRANSFER_PAIR_WINDOW_DAYS,
  maxSteps: number = MAX_SEARCH_STEPS,
): [number, number][] {
  const day = (date: string) => daysBetweenYMD("1970-01-01", date);
  const a = first.map(day);
  const b = second.map(day);

  // The entries of `second` within the window of a[i]: from[i] up to to[i].
  const from: number[] = [];
  const to: number[] = [];
  let steps = 0;
  for (let i = 0, low = 0, high = 0; i < a.length; i++) {
    while (low < b.length && b[low] < a[i] - windowDays) low++;
    while (high < b.length && b[high] <= a[i] + windowDays) {
      high++;
    }
    from.push(low);
    to.push(high);
    steps += high - low + 1;
  }
  if (steps > maxSteps) return matchOldestFirst(from, to);

  // One more pair is worth more than every day the others could save.
  const pairValue = windowDays * Math.min(a.length, b.length) + 1;
  const choices: Uint8Array[] = new Array(a.length);
  // Best value of the lists from (i + 1, j) on, for j from from[i + 1].
  let after = [0];
  let afterFrom = b.length;
  for (let i = a.length - 1; i >= 0; i--) {
    const width = to[i] - from[i];
    const best: number[] = new Array(width + 1);
    const choice = new Uint8Array(width + 1);
    const later = (j: number) => after[Math.max(j - afterFrom, 0)];
    best[width] = later(to[i]);
    choice[width] = SKIP_FIRST;
    for (let k = width - 1; k >= 0; k--) {
      const j = from[i] + k;
      const paired = pairValue - Math.abs(a[i] - b[j]) + later(j + 1);
      best[k] = Math.max(paired, later(j), best[k + 1]);
      choice[k] =
        best[k] === paired
          ? PAIR
          : best[k] === later(j)
            ? SKIP_FIRST
            : SKIP_SECOND;
    }
    choices[i] = choice;
    after = best;
    afterFrom = from[i];
  }

  const pairs: [number, number][] = [];
  for (let i = 0, j = 0; i < a.length;) {
    j = Math.max(j, from[i]);
    const choice = choices[i][j - from[i]];
    if (choice === PAIR) pairs.push([i, j]);
    if (choice !== SKIP_SECOND) i++;
    if (choice !== SKIP_FIRST) j++;
  }
  return pairs;
}

const SKIP_FIRST = 0;
const SKIP_SECOND = 1;
const PAIR = 2;

/** Pair each entry with the oldest one still free in its window. */
function matchOldestFirst(
  from: readonly number[],
  to: readonly number[],
): [number, number][] {
  const pairs: [number, number][] = [];
  let next = 0;
  for (const [i, low] of from.entries()) {
    next = Math.max(next, low);
    if (next < to[i]) pairs.push([i, next++]);
  }
  return pairs;
}
