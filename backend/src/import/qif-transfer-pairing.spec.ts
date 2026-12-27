import { parseQifFull, QifTransaction } from "./qif-parser";
import {
  matchByDate,
  otherLegDate,
  pairFileTransfers,
  TRANSFER_PAIR_WINDOW_DAYS,
} from "./qif-transfer-pairing";

/** January 2024, or past it: day 32 is February 1. */
const day = (n: number) =>
  new Date(Date.UTC(2024, 0, n)).toISOString().slice(0, 10);

describe("matchByDate", () => {
  const match = (first: number[], second: number[], maxSteps?: number) =>
    matchByDate(
      first.map(day),
      second.map(day),
      TRANSFER_PAIR_WINDOW_DAYS,
      maxSteps,
    ).map(([i, j]) => [first[i], second[j]]);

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
    // Every pairing of two short lists, by brute force.
    const bestOf = (a: number[], b: number[]): [number, number] => {
      if (a.length === 0) return [0, 0];
      const [head, ...rest] = a;
      let best = bestOf(rest, b);
      for (const [j, other] of b.entries()) {
        const gap = Math.abs(head - other);
        if (gap > TRANSFER_PAIR_WINDOW_DAYS) continue;
        const [pairs, days] = bestOf(
          rest,
          b.filter((_, k) => k !== j),
        );
        if (
          pairs + 1 > best[0] ||
          (pairs + 1 === best[0] && days + gap < best[1])
        ) {
          best = [pairs + 1, days + gap];
        }
      }
      return best;
    };
    // A fixed linear congruential sequence: the same lists on every run.
    let seed = 3336;
    const next = (below: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return Math.floor((seed / 2147483648) * below);
    };
    const list = () =>
      Array.from({ length: next(6) }, () => 1 + next(28)).sort((x, y) => x - y);
    for (let run = 0; run < 300; run++) {
      const [a, b] = [list(), list()];
      const pairs = match(a, b);
      const days = pairs.reduce((sum, [x, y]) => sum + Math.abs(x - y), 0);
      expect({ a, b, best: [pairs.length, days] }).toEqual({
        a,
        b,
        best: bestOf(a, b),
      });
      // Oldest first gives up the closest dates, never a pair.
      expect(match(a, b, 0)).toHaveLength(pairs.length);
    }
  });

  it("answers for years of one daily transfer, and for thousands on one day", () => {
    const daily = Array.from({ length: 5000 }, (_, i) => day(i + 1));
    // One receipt is missing; every other row still pairs with its own day.
    const received = daily.filter((_, i) => i !== 2500);
    const pairs = matchByDate(daily, received);
    expect(pairs).toHaveLength(4999);
    expect(pairs.every(([i, j]) => daily[i] === received[j])).toBe(true);

    const oneDay = new Array<string>(20000).fill(day(1));
    expect(matchByDate(oneDay, oneDay)).toHaveLength(20000);
  });
});

describe("pairFileTransfers", () => {
  const IDS = { Checking: "acc-1", Visa: "acc-2", Savings: "acc-3" } as const;
  type Name = keyof typeof IDS;
  const accountMap = new Map<string, string | null>(Object.entries(IDS));
  const inUsd = new Map<string, string>(
    Object.values(IDS).map((id) => [id, "USD"]),
  );

  /** `lines` as the QIF of one account, parsed the way the import parses it. */
  const block = (name: Name, type: string, records: string[]) => {
    const [parsed] = parseQifFull(
      `!Account\nN${name}\nT${type}\n^\n!Type:${type}\n${records
        .map((record) => `${record}\n^\n`)
        .join("")}`,
      "MM/DD/YYYY",
    ).accountBlocks;
    return {
      accountId: IDS[name],
      isInvestment: parsed.accountType === "INVESTMENT",
      rows: parsed.transactions,
    };
  };
  const row = (n: number, amount: number, other: Name | "Elsewhere") =>
    `D1/${n}'24\nT${amount.toFixed(2)}\nL[${other}]`;
  const split = (n: number, lines: [string, number][]) =>
    [
      `D1/${n}'24`,
      `T${lines.reduce((sum, [, amount]) => sum + amount, 0).toFixed(2)}`,
      `L${lines[0][0]}`,
      ...lines.map(([target, amount]) => `S${target}\n$${amount.toFixed(2)}`),
    ].join("\n");

  type Block = ReturnType<typeof block>;
  const pairing = (blocks: Block[], currencies = inUsd) =>
    pairFileTransfers(blocks, accountMap, currencies);
  const pair = (blocks: Block[], currencies = inUsd) =>
    pairing(blocks, currencies).partnerDates;
  /** Each row of `rows` as "own date > other leg's date". */
  const dated = (rows: QifTransaction[], dates: ReturnType<typeof pair>) =>
    rows.map((r) => `${r.date} > ${dates.get(r) ?? "none"}`);

  it("gives each side the date of the other", () => {
    const checking = block("Checking", "Bank", [row(10, -100, "Visa")]);
    const visa = block("Visa", "CCard", [row(12, 100, "Checking")]);

    for (const blocks of [
      [checking, visa],
      [visa, checking],
    ]) {
      const dates = pair(blocks);
      expect(dated(checking.rows, dates)).toEqual(["2024-01-10 > 2024-01-12"]);
      expect(dated(visa.rows, dates)).toEqual(["2024-01-12 > 2024-01-10"]);
    }
  });

  it("pairs only opposite amounts between the same two accounts", () => {
    const checking = block("Checking", "Bank", [
      row(10, -100, "Visa"),
      row(10, -50, "Elsewhere"),
      row(10, -20, "Checking"),
      "D1/10'24\nT-30.00\nLFood",
    ]);
    const visa = block("Visa", "CCard", [
      row(11, 100.01, "Checking"),
      row(11, -100, "Checking"),
      row(11, 100, "Savings"),
    ]);
    expect(pair([checking, visa]).size).toBe(0);
  });

  it("matches the account name whatever its case, as the import does", () => {
    const checking = block("Checking", "Bank", ["D1/10'24\nT-5.00\nL[VISA]"]);
    const visa = block("Visa", "CCard", [row(12, 5, "Checking")]);
    expect(pair([checking, visa]).size).toBe(2);
  });

  it("says which sides it found nothing for, and not of those it cannot judge", () => {
    const checking = block("Checking", "Bank", [
      row(10, -100, "Visa"),
      row(11, -70, "Visa"),
      "D1/11'24\nT0.00\nPVOID Card Payment\nL[Visa]",
    ]);
    const visa = block("Visa", "CCard", [row(12, 100, "Checking")]);
    const found = pairing([checking, visa]);
    expect([...found.unpaired]).toContain(checking.rows[1]);
    expect(found.unpaired.has(checking.rows[0])).toBe(false);
    const apart = pairing(
      [checking, visa],
      new Map([...inUsd, [IDS.Visa, "EUR"]]),
    );
    expect(apart.unpaired.size).toBe(0);
  });

  it("leaves accounts in two currencies alone", () => {
    const checking = block("Checking", "Bank", [row(10, -100, "Visa")]);
    const visa = block("Visa", "CCard", [row(12, 100, "Checking")]);
    const currencies = new Map(inUsd).set(IDS.Visa, "CAD");
    expect(pair([checking, visa], currencies).size).toBe(0);
  });

  it("keeps genuine repeats: each side is used once", () => {
    const checking = block("Checking", "Bank", [
      row(10, -100, "Visa"),
      row(11, -100, "Visa"),
      row(30, -100, "Visa"),
    ]);
    const visa = block("Visa", "CCard", [
      row(12, 100, "Checking"),
      row(13, 100, "Checking"),
    ]);
    expect(dated(checking.rows, pair([checking, visa]))).toEqual([
      "2024-01-10 > 2024-01-12",
      "2024-01-11 > 2024-01-13",
      "2024-01-30 > none",
    ]);
  });

  it("leaves the last of several equal rows of one day without a partner", () => {
    // The importer's duplicate count skips the first ones, so those have to be
    // the ones the other account already wrote.
    const checking = block("Checking", "Bank", [
      row(10, -100, "Visa"),
      row(10, -100, "Visa"),
      row(10, -100, "Visa"),
    ]);
    const visa = block("Visa", "CCard", [
      row(8, 100, "Checking"),
      row(12, 100, "Checking"),
    ]);
    expect(dated(checking.rows, pair([checking, visa]))).toEqual([
      "2024-01-10 > 2024-01-08",
      "2024-01-10 > 2024-01-12",
      "2024-01-10 > none",
    ]);
  });

  it("keeps the sides of one date together, though more pairs could be made", () => {
    // Every row has a neighbour a week away. The -50 of the 22nd and the +50
    // of the 1st have no other side in the file.
    const checking = block(
      "Checking",
      "Bank",
      [8, 15, 22].map((n) => row(n, -50, "Visa")),
    );
    const visa = block(
      "Visa",
      "CCard",
      [1, 8, 15].map((n) => row(n, 50, "Checking")),
    );
    const dates = pair([checking, visa]);
    expect(dated(checking.rows, dates)).toEqual([
      "2024-01-08 > 2024-01-08",
      "2024-01-15 > 2024-01-15",
      "2024-01-22 > none",
    ]);
    expect(dated(visa.rows, dates)).toEqual([
      "2024-01-01 > none",
      "2024-01-08 > 2024-01-08",
      "2024-01-15 > 2024-01-15",
    ]);
  });

  it("pairs what the equal dates leave with other dates", () => {
    const checking = block("Checking", "Bank", [
      row(10, -50, "Visa"),
      row(10, -50, "Visa"),
      row(10, -50, "Visa"),
    ]);
    const visa = block("Visa", "CCard", [
      row(10, 50, "Checking"),
      row(12, 50, "Checking"),
    ]);
    expect(dated(checking.rows, pair([checking, visa]))).toEqual([
      "2024-01-10 > 2024-01-10",
      "2024-01-10 > 2024-01-12",
      "2024-01-10 > none",
    ]);
  });

  it("does not pair a void row with a live one", () => {
    const checking = block("Checking", "Bank", [
      "D1/10'24\nT0.00\nPVOID Card Payment\nL[Visa]",
    ]);
    const live = block("Visa", "CCard", [row(12, 0, "Checking")]);
    const voided = block("Visa", "CCard", [
      "D1/12'24\nT0.00\nPVOID Card Payment\nL[Checking]",
    ]);
    expect(pair([checking, live]).size).toBe(0);
    expect(pair([checking, voided]).size).toBe(2);
  });

  it("pairs an investment block's cash transfer by the way its money moves", () => {
    const brokerage = block("Savings", "Invst", [
      "D1/12'24\nNXOut\nT100.00\nL[Checking]\n$100.00",
      "D1/12'24\nNBuy\nYACME\nI10.00\nQ10\nT100.00",
    ]);
    const checking = block("Checking", "Bank", [row(15, 100, "Savings")]);
    const dates = pair([brokerage, checking]);
    expect(dated(brokerage.rows, dates)).toEqual([
      "2024-01-12 > 2024-01-15",
      "2024-01-12 > none",
    ]);
  });

  describe("splits", () => {
    it("pairs each transfer line with its own row", () => {
      const checking = block("Checking", "Bank", [
        split(10, [
          ["[Visa]", -60],
          ["[Savings]", -30],
          ["Food", -10],
        ]),
      ]);
      const visa = block("Visa", "CCard", [row(12, 60, "Checking")]);
      const savings = block("Savings", "Bank", [row(11, 30, "Checking")]);
      const dates = pair([checking, visa, savings]);
      const [parent] = checking.rows;

      expect(parent.splits.map((line) => dates.get(line))).toEqual([
        "2024-01-12",
        "2024-01-11",
        undefined,
      ]);
      // The parent names the first line's account; its total is no transfer.
      expect(dates.has(parent)).toBe(false);
      expect(dated(visa.rows, dates)).toEqual(["2024-01-12 > 2024-01-10"]);
    });

    it.each([
      ["split first", false],
      ["merged row first", true],
    ])("pairs the lines with one row of their total, %s", (_label, swap) => {
      const checking = block("Checking", "Bank", [
        split(10, [
          ["[Visa]", -50],
          ["[Visa]", -40],
          ["Food", -10],
        ]),
      ]);
      const visa = block("Visa", "CCard", [row(12, 90, "Checking")]);
      const dates = pair(swap ? [visa, checking] : [checking, visa]);

      expect(checking.rows[0].splits.map((line) => dates.get(line))).toEqual([
        "2024-01-12",
        "2024-01-12",
        undefined,
      ]);
      expect(dated(visa.rows, dates)).toEqual(["2024-01-12 > 2024-01-10"]);
    });

    it("pairs the total before a row that only one line equals", () => {
      const checking = block("Checking", "Bank", [
        split(10, [
          ["[Visa]", -50],
          ["[Visa]", -40],
        ]),
      ]);
      const visa = block("Visa", "CCard", [
        row(11, 50, "Checking"),
        row(12, 90, "Checking"),
      ]);
      const dates = pair([checking, visa]);
      expect(checking.rows[0].splits.map((line) => dates.get(line))).toEqual([
        "2024-01-12",
        "2024-01-12",
      ]);
      expect(dated(visa.rows, dates)).toEqual([
        "2024-01-11 > none",
        "2024-01-12 > 2024-01-10",
      ]);
    });

    const mergedLines = split(10, [
      ["[Visa]", -50],
      ["[Visa]", -40],
    ]);

    it("does not take a row of the total from its transfer while each line has its own", () => {
      const checking = block("Checking", "Bank", [
        row(8, -90, "Visa"),
        mergedLines,
      ]);
      const visa = block("Visa", "CCard", [
        row(10, 90, "Checking"),
        row(10, 50, "Checking"),
        row(12, 40, "Checking"),
      ]);
      expect(dated(visa.rows, pair([checking, visa]))).toEqual([
        "2024-01-10 > 2024-01-08",
        "2024-01-10 > 2024-01-10",
        "2024-01-12 > 2024-01-10",
      ]);
    });

    it("finds a later total although one line has a row of the same date", () => {
      const checking = block("Checking", "Bank", [mergedLines]);
      const visa = block("Visa", "CCard", [
        row(10, 50, "Checking"),
        row(12, 90, "Checking"),
      ]);
      expect(dated(visa.rows, pair([checking, visa]))).toEqual([
        "2024-01-10 > none",
        "2024-01-12 > 2024-01-10",
      ]);
    });

    it("pairs a total with its own date before a transfer of another date", () => {
      const checking = block("Checking", "Bank", [
        row(8, -90, "Visa"),
        mergedLines,
      ]);
      const one = block("Visa", "CCard", [row(10, 90, "Checking")]);
      expect(dated(one.rows, pair([checking, one]))).toEqual([
        "2024-01-10 > 2024-01-10",
      ]);
      const two = block("Visa", "CCard", [
        row(10, 90, "Checking"),
        row(12, 90, "Checking"),
      ]);
      expect(dated(two.rows, pair([checking, two]))).toEqual([
        "2024-01-10 > 2024-01-10",
        "2024-01-12 > 2024-01-08",
      ]);
    });

    it("leaves the total alone when every line has a row of its own", () => {
      const checking = block("Checking", "Bank", [
        split(10, [
          ["[Visa]", -50],
          ["[Visa]", -40],
        ]),
      ]);
      const visa = block("Visa", "CCard", [
        row(11, 50, "Checking"),
        row(12, 90, "Checking"),
        row(13, 40, "Checking"),
      ]);
      const dates = pair([checking, visa]);
      expect(checking.rows[0].splits.map((line) => dates.get(line))).toEqual([
        "2024-01-11",
        "2024-01-13",
      ]);
      expect(dated(visa.rows, dates)[1]).toBe("2024-01-12 > none");
    });

    it("gives the row a line gave up to the transfer it belongs to", () => {
      // The split's -50 is nearer the 11th than the plain -50 of the 4th is.
      const checking = block("Checking", "Bank", [
        row(4, -50, "Visa"),
        split(10, [
          ["[Visa]", -50],
          ["[Visa]", -40],
        ]),
      ]);
      const visa = block("Visa", "CCard", [
        row(11, 50, "Checking"),
        row(12, 90, "Checking"),
      ]);
      const dates = pair([checking, visa]);
      expect(dated(checking.rows.slice(0, 1), dates)).toEqual([
        "2024-01-04 > 2024-01-11",
      ]);
      expect(dated(visa.rows, dates)).toEqual([
        "2024-01-11 > 2024-01-04",
        "2024-01-12 > 2024-01-10",
      ]);
    });
  });
});

describe("otherLegDate", () => {
  it("is the partner's date, and the row's own without one", () => {
    const line = {};
    const ctx = {
      transferPairing: {
        partnerDates: new Map([[line, day(12)]]),
        receivedAsTotal: new Set<object>(),
        unpaired: new Set<object>(),
      },
    };
    expect(otherLegDate(ctx, line, day(10))).toBe(day(12));
    expect(otherLegDate(ctx, {}, day(10))).toBe(day(10));
    expect(otherLegDate({}, line, day(10))).toBe(day(10));
  });
});
