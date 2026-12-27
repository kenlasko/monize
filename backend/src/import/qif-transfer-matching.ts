import { daysBetweenYMD } from "../common/date-utils";

/**
 * The search behind `pairFileTransfers` (`qif-transfer-pairing.ts`): which of
 * two accounts' equal transfers are each other's side, by their dates.
 *
 * Every list is in date order and every answer is index pairs. Everything here
 * is pure.
 */

/** What the search needs to know of one side of a transfer. */
export interface MatchableSide {
  readonly date: string;
  /** Two split lines are never each other's side. */
  readonly isSplitLine: boolean;
}

/**
 * The most steps one set of equal transfers is searched for its closest pairs.
 * Past it (thousands of equal transfers within days of each other) they are
 * paired oldest first, which pairs as many and only gives up the closest dates.
 */
const MAX_SEARCH_STEPS = 2_000_000;

/** The same for `matchAcrossKinds`, whose steps are the cheaper ones. */
const MAX_KIND_SEARCH_STEPS = 50_000_000;

/** The entries of the second list within the window of each of the first. */
interface Reach {
  /** Both lists as day numbers. */
  readonly a: readonly number[];
  readonly b: readonly number[];
  /** Those of `b` in the window of `a[i]`: `from[i]` up to `to[i]`. */
  readonly from: readonly number[];
  readonly to: readonly number[];
  readonly steps: number;
}

/**
 * Pair two accounts' sides: as many pairs as there can be with no two dates more
 * than `windowDays` apart and no two split lines together, and of the ways to
 * do that the one with the fewest days apart in total.
 */
export function matchSides(
  first: readonly MatchableSide[],
  second: readonly MatchableSide[],
  windowDays: number,
  maxSteps: number = MAX_KIND_SEARCH_STEPS,
): [number, number][] {
  const dates = (sides: readonly MatchableSide[]) =>
    sides.map((side) => side.date);
  const pairs = matchByDate(dates(first), dates(second), windowDays);
  const isAllowed = ([i, j]: readonly [number, number]) =>
    !(first[i].isSplitLine && second[j].isSplitLine);
  // The best of all pairings is also the best of those that are allowed.
  if (pairs.every(isAllowed)) return pairs;

  const reach = reachOf(dates(first), dates(second), windowDays);
  if (reach.steps * Math.min(first.length, second.length) > maxSteps) {
    return pairs.filter(isAllowed);
  }
  return matchAcrossKinds(reach, (i, j) => isAllowed([i, j]));
}

/**
 * Pair two ascending lists of dates: as many pairs as there can be with no two
 * dates more than `windowDays` apart, and the fewest days apart in total.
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
  windowDays: number,
  maxSteps: number = MAX_SEARCH_STEPS,
): [number, number][] {
  const { a, b, from, to, steps } = reachOf(first, second, windowDays);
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

function reachOf(
  first: readonly string[],
  second: readonly string[],
  windowDays: number,
): Reach {
  const day = (date: string) => daysBetweenYMD("1970-01-01", date);
  const a = first.map(day);
  const b = second.map(day);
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
  return { a, b, from, to, steps };
}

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

/**
 * The same answer as `matchByDate` when some pairs are not allowed. A split line
 * and a row can then have to cross another pair, so there is no order to follow.
 *
 * One pair is added at a time, by the change that adds the fewest days: an open
 * entry takes a partner, whose own partner moves to another, up to one that was
 * open. Taking the cheapest change each time keeps every step the closest
 * pairing of its size, and when no change is left there is no larger one.
 */
function matchAcrossKinds(
  { a, b, from, to }: Reach,
  isAllowed: (i: number, j: number) => boolean,
): [number, number][] {
  const NONE = -1;
  const gap = (i: number, j: number) => Math.abs(a[i] - b[j]);
  const partnerOfFirst = new Array<number>(a.length).fill(NONE);
  const partnerOfSecond = new Array<number>(b.length).fill(NONE);
  for (;;) {
    // The fewest days a change adds by the time it gets to each entry.
    const toFirst = partnerOfFirst.map((j) => (j === NONE ? 0 : Infinity));
    const toSecond = new Array<number>(b.length).fill(Infinity);
    const cameFrom = new Array<number>(b.length).fill(NONE);
    const queue = [...a.keys()].filter((i) => partnerOfFirst[i] === NONE);
    const isQueued = partnerOfFirst.map((j) => j === NONE);
    // The queue grows as it is read, until nothing gets anywhere for less.
    for (const i of queue) {
      isQueued[i] = false;
      for (let j = from[i]; j < to[i]; j++) {
        const days = toFirst[i] + gap(i, j);
        if (days >= toSecond[j] || !isAllowed(i, j)) continue;
        toSecond[j] = days;
        cameFrom[j] = i;
        const displaced = partnerOfSecond[j];
        if (displaced === NONE) continue;
        const without = days - gap(displaced, j);
        if (without >= toFirst[displaced]) continue;
        toFirst[displaced] = without;
        if (!isQueued[displaced]) queue.push(displaced);
        isQueued[displaced] = true;
      }
    }

    let end = NONE;
    for (const [j, days] of toSecond.entries()) {
      if (partnerOfSecond[j] !== NONE || days === Infinity) continue;
      if (end === NONE || days < toSecond[end]) end = j;
    }
    if (end === NONE) break;
    while (end !== NONE) {
      const i = cameFrom[end];
      const freed = partnerOfFirst[i];
      partnerOfFirst[i] = end;
      partnerOfSecond[end] = i;
      end = freed;
    }
  }
  return partnerOfFirst.flatMap((j, i): [number, number][] =>
    j === NONE ? [] : [[i, j]],
  );
}
