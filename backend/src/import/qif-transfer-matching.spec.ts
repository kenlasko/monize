import {
  matchByDate,
  matchSides,
  MatchableSide,
} from "./qif-transfer-matching";
import { TRANSFER_PAIR_WINDOW_DAYS as WINDOW } from "./qif-transfer-pairing";

/** January 2024, or past it: day 32 is February 1. */
const day = (n: number) =>
  new Date(Date.UTC(2024, 0, n)).toISOString().slice(0, 10);

/** A fixed linear congruential sequence: the same numbers on every run. */
const sequence = () => {
  let seed = 3336;
  return (below: number) => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return Math.floor((seed / 2147483648) * below);
  };
};
const days = (next: (below: number) => number, below: number) =>
  Array.from({ length: next(below) }, () => 1 + next(28)).sort((x, y) => x - y);

/** The most pairs and then the fewest days apart, by trying every pairing. */
const bestOf = (
  a: readonly number[],
  b: readonly number[],
  isAllowed: (i: number, j: number) => boolean,
  i = 0,
  used: readonly number[] = [],
): [number, number] => {
  if (i === a.length) return [0, 0];
  let best = bestOf(a, b, isAllowed, i + 1, used);
  for (const [j, other] of b.entries()) {
    const gap = Math.abs(a[i] - other);
    if (gap > WINDOW || used.includes(j) || !isAllowed(i, j)) continue;
    const [pairs, apart] = bestOf(a, b, isAllowed, i + 1, [...used, j]);
    if (
      pairs + 1 > best[0] ||
      (pairs + 1 === best[0] && apart + gap < best[1])
    ) {
      best = [pairs + 1, apart + gap];
    }
  }
  return best;
};

describe("matchByDate", () => {
  const match = (first: number[], second: number[], maxSteps?: number) =>
    matchByDate(first.map(day), second.map(day), WINDOW, maxSteps).map(
      ([i, j]) => [first[i], second[j]],
    );

  it.each<[string, number[], number[], number[][]]>([
    ["one date", [10], [10], [[10, 10]]],
    ["a later receipt", [10], [12], [[10, 12]]],
    ["an earlier receipt", [12], [10], [[12, 10]]],
    ["the last day of the window", [10], [17], [[10, 17]]],
    ["a day past the window", [10], [18], []],
    ["nothing on one side", [10], [], []],
  ])("pairs %s", (_label, first, second, expected) => {
    expect(match(first, second)).toEqual(expected);
  });

  it("pairs every weekly payment that posts four days late with its own receipt", () => {
    // The 5th is nearer the 8th than the 1st: nearest first would pair those
    // two and leave the 1st and the last receipt without a partner.
    expect(match([1, 8, 15], [5, 12, 19])).toEqual([
      [1, 5],
      [8, 12],
      [15, 19],
    ]);
  });

  it("prefers the closest dates when a side has no partner", () => {
    expect(match([5, 10], [10])).toEqual([[10, 10]]);
    expect(match([10], [4, 11, 15])).toEqual([[10, 11]]);
  });

  it("does not trade a pair for a closer date", () => {
    expect(match([1, 8], [8, 15])).toEqual([
      [1, 8],
      [8, 15],
    ]);
  });

  it("agrees with trying every pairing", () => {
    const next = sequence();
    for (let run = 0; run < 300; run++) {
      const [a, b] = [days(next, 6), days(next, 6)];
      const pairs = match(a, b);
      const apart = pairs.reduce((sum, [x, y]) => sum + Math.abs(x - y), 0);
      expect({ a, b, best: [pairs.length, apart] }).toEqual({
        a,
        b,
        best: bestOf(a, b, () => true),
      });
      // Oldest first gives up the closest dates, never a pair.
      expect(match(a, b, 0)).toHaveLength(pairs.length);
    }
  });

  it("answers for years of one daily transfer, and for thousands on one day", () => {
    const daily = Array.from({ length: 5000 }, (_, i) => day(i + 1));
    // One receipt is missing; every other row still pairs with its own day.
    const received = daily.filter((_, i) => i !== 2500);
    const pairs = matchByDate(daily, received, WINDOW);
    expect(pairs).toHaveLength(4999);
    expect(pairs.every(([i, j]) => daily[i] === received[j])).toBe(true);

    const oneDay = new Array<string>(20000).fill(day(1));
    expect(matchByDate(oneDay, oneDay, WINDOW)).toHaveLength(20000);
  });
});

describe("matchSides", () => {
  const row = (n: number): MatchableSide => ({
    date: day(n),
    isSplitLine: false,
  });
  const line = (n: number): MatchableSide => ({
    date: day(n),
    isSplitLine: true,
  });

  it("does not pair two split lines, though nothing else is left for them", () => {
    expect(matchSides([line(10)], [line(10)], WINDOW)).toEqual([]);
    expect(matchSides([row(10)], [line(10)], WINDOW)).toEqual([[0, 0]]);
  });

  it("gives two split lines the rows that would have been each other's", () => {
    const first = [line(10), row(15)];
    const second = [line(11), row(14)];
    expect(matchSides(first, second, WINDOW)).toEqual([
      [0, 1],
      [1, 0],
    ]);
    // Too far apart to exchange: the rows keep each other.
    expect(matchSides([line(1), row(15)], [line(1), row(15)], WINDOW)).toEqual([
      [1, 1],
    ]);
  });

  it("agrees with trying every pairing that keeps split lines apart", () => {
    const next = sequence();
    let searched = 0;
    for (let run = 0; run < 1500; run++) {
      const [a, b] = [days(next, 7), days(next, 7)];
      const sides = (list: number[]) =>
        list.map((n) => (next(2) === 0 ? line(n) : row(n)));
      const [first, second] = [sides(a), sides(b)];
      const isAllowed = (i: number, j: number) =>
        !(first[i].isSplitLine && second[j].isSplitLine);
      const pairs = matchSides(first, second, WINDOW);

      const gaps = pairs.map(([i, j]) => Math.abs(a[i] - b[j]));
      expect(pairs.every(([i, j]) => isAllowed(i, j))).toBe(true);
      expect(gaps.every((gap) => gap <= WINDOW)).toBe(true);
      expect(new Set(pairs.map(([i]) => i)).size).toBe(pairs.length);
      expect(new Set(pairs.map(([, j]) => j)).size).toBe(pairs.length);
      expect({
        first,
        second,
        best: [pairs.length, gaps.reduce((sum, gap) => sum + gap, 0)],
      }).toEqual({ first, second, best: bestOf(a, b, isAllowed) });
      if (pairs.length < matchByDate(a.map(day), b.map(day), WINDOW).length) {
        searched++;
      }
      // Past the limit it keeps what the dates alone give, less two lines.
      const limited = matchSides(first, second, WINDOW, 0);
      expect(limited.every(([i, j]) => isAllowed(i, j))).toBe(true);
    }
    expect(searched).toBeGreaterThan(100);
  });

  it("answers for years of one weekly transfer with split lines on both sides", () => {
    // Ten years, each received three days late; every fourth is a split line
    // in both accounts, so its two lines have to trade with a week's rows.
    const weekly = (late: number) =>
      Array.from({ length: 520 }, (_, i) =>
        i % 4 === 0 ? line(7 * i + 1 + late) : row(7 * i + 1 + late),
      );
    const pairs = matchSides(weekly(0), weekly(3), WINDOW);
    expect(pairs.length).toBeGreaterThan(500);
  });
});
