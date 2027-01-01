import {
  matchScheduledOccurrences,
  payeeFit,
  type MatchOccurrence,
  type ScheduledMatchRow,
} from "./match-scheduled-occurrences";

const PAYEE = "payee-oakwood";
const ALIASES = new Map([[PAYEE, ["OAKWOOD*"]]]);

const rent = (
  date: string,
  overrides: Partial<MatchOccurrence> = {},
): MatchOccurrence => ({
  scheduledTransactionId: "rent",
  occurrenceDate: date,
  dueDate: date,
  amount: -1500,
  windowDays: 7,
  name: "Rent",
  payeeId: PAYEE,
  payeeName: "Oakwood Homes",
  transferAccountId: null,
  lines: null,
  ...overrides,
});
const row = (
  position: number,
  date: string,
  amount: number,
  payee: string | null,
  paysInto: string | null = null,
): ScheduledMatchRow => ({ row: position, date, amount, payee, paysInto });

const match = (rows: ScheduledMatchRow[], occurrences: MatchOccurrence[]) =>
  matchScheduledOccurrences(rows, occurrences, ALIASES);
/** `[row, occurrence date, exact]` of each match. */
const pairs = (rows: ScheduledMatchRow[], occurrences: MatchOccurrence[]) =>
  match(rows, occurrences).matches.map((m) => [
    m.row,
    m.occurrence.occurrenceDate,
    m.exact,
  ]);

const FEB = "2026-02-01";
const MAR = "2026-03-01";

describe("matchScheduledOccurrences (docs/specs/import-scheduled-match.md)", () => {
  describe("section 6: one row against the rent", () => {
    it.each<[string, number, string | null, "exact" | "possible" | "none"]>([
      [FEB, -1500, "OAKWOOD 4471", "exact"],
      ["2026-02-03", -1500, "OAKWOOD 4471", "possible"],
      [FEB, -1500, "TRANSFER 99", "possible"],
      [FEB, -1500, null, "possible"],
      ["2026-02-03", -1500, "TRANSFER 99", "none"],
      [FEB, -1650, "OAKWOOD 4471", "possible"],
      [FEB, -1650.01, "OAKWOOD 4471", "none"],
      [FEB, -1350, "OAKWOOD 4471", "possible"],
      [FEB, 1500, "OAKWOOD 4471", "none"],
      ["2026-02-08", -1500, "OAKWOOD 4471", "possible"],
      ["2026-02-09", -1500, "OAKWOOD 4471", "none"],
      ["2026-01-25", -1500, "OAKWOOD 4471", "possible"],
    ])("%s %d %s: %s", (date, amount, payee, answer) => {
      const [found] = match([row(0, date, amount, payee)], [rent(FEB)]).matches;
      expect(found ? (found.exact ? "exact" : "possible") : "none").toBe(
        answer,
      );
    });
  });

  it("gives a possible duplicate only an occurrence dated nearer than its transaction", () => {
    const paired = (closerThanDays: number) => [
      { ...row(0, "2026-02-03", -1500, "OAKWOOD"), closerThanDays },
    ];
    expect(pairs(paired(3), [rent(FEB)])).toEqual([[0, FEB, false]]);
    expect(pairs(paired(2), [rent(FEB)])).toEqual([]);
    expect(pairs(paired(1), [rent(FEB)])).toEqual([]);
  });

  it("holds a short cycle to its own window", () => {
    const weekly = rent(FEB, { windowDays: 3 });
    expect(pairs([row(0, "2026-02-04", -1500, "OAKWOOD")], [weekly])).toEqual([
      [0, FEB, false],
    ]);
    expect(pairs([row(0, "2026-02-05", -1500, "OAKWOOD")], [weekly])).toEqual(
      [],
    );
  });

  it("compares the date an override moved the occurrence to", () => {
    const moved = rent(FEB, { dueDate: "2026-02-20" });
    expect(pairs([row(0, "2026-02-20", -1500, "OAKWOOD")], [moved])).toEqual([
      [0, FEB, true],
    ]);
    expect(pairs([row(0, FEB, -1500, "OAKWOOD")], [moved])).toEqual([]);
  });

  describe("one to one", () => {
    it("gives the occurrence to the exact row, then to the closest date", () => {
      expect(
        pairs(
          [
            row(0, "2026-02-02", -1500, "OAKWOOD"),
            row(1, FEB, -1500, "OAKWOOD"),
          ],
          [rent(FEB)],
        ),
      ).toEqual([[1, FEB, true]]);
      expect(
        pairs(
          [
            row(0, "2026-02-04", -1500, "OAKWOOD"),
            row(1, "2026-02-02", -1510, "OAKWOOD"),
          ],
          [rent(FEB)],
        ),
      ).toEqual([[1, FEB, false]]);
    });

    it("tells two schedules apart that differ only by a number, whatever their ids", () => {
      const loan = (id: string, payeeName: string) =>
        rent(FEB, {
          scheduledTransactionId: id,
          name: payeeName,
          payeeId: null,
          payeeName,
        });
      // The ids sort the other way round than the names.
      const loans = [loan("z", "Car Loan 1"), loan("a", "Car Loan 2")];
      const { matches } = match(
        [row(0, FEB, -1500, "CAR LOAN 1"), row(1, FEB, -1500, "CAR LOAN 2")],
        loans,
      );
      expect(
        matches.map((m) => [m.row, m.occurrence.payeeName, m.exact]),
      ).toEqual([
        [0, "Car Loan 1", true],
        [1, "Car Loan 2", true],
      ]);
      // With an amount apart nothing is exact, and the payee still decides.
      const near = match([row(0, FEB, -1510, "CAR LOAN 1")], loans).matches;
      expect(near.map((m) => m.occurrence.payeeName)).toEqual(["Car Loan 1"]);
    });

    it("breaks a tie on the closest amount, then the row's position", () => {
      expect(
        pairs(
          [row(0, FEB, -1520, "OAKWOOD"), row(1, FEB, -1510, "OAKWOOD")],
          [rent(FEB)],
        ),
      ).toEqual([[1, FEB, false]]);
      expect(
        pairs(
          [row(4, FEB, -1500, "OAKWOOD"), row(5, FEB, -1500, "OAKWOOD")],
          [rent(FEB)],
        ),
      ).toEqual([[4, FEB, true]]);
    });
  });

  describe("section 4: in order", () => {
    it("matches two occurrences of one file, whatever order the file lists them in", () => {
      expect(
        pairs(
          [row(0, MAR, -1500, "OAKWOOD"), row(1, FEB, -1500, "OAKWOOD")],
          [rent(FEB), rent(MAR)],
        ),
      ).toEqual([
        [0, MAR, true],
        [1, FEB, true],
      ]);
    });

    it("blocks an occurrence behind one no row pays, and names that one", () => {
      const answer = match(
        [row(0, MAR, -1500, "OAKWOOD")],
        [rent(FEB), rent(MAR)],
      );
      expect(answer.matches).toEqual([]);
      expect(answer.blocked).toEqual([
        { row: 0, occurrence: rent(MAR), blockedBy: rent(FEB) },
      ]);
    });

    it("an occurrence of unknown amount matches nothing and still holds its place", () => {
      const answer = match(
        [row(0, FEB, -1500, "OAKWOOD"), row(1, MAR, -1500, "OAKWOOD")],
        [rent(FEB, { amount: null }), rent(MAR)],
      );
      expect(answer.matches).toEqual([]);
      expect(answer.blocked.map((b) => b.row)).toEqual([1]);
    });

    it("offers a row its next best schedule when the first cannot post", () => {
      const other = rent(MAR, {
        scheduledTransactionId: "garage",
        name: "Garage",
        amount: -1490,
      });
      const answer = match(
        [row(0, MAR, -1500, "OAKWOOD")],
        [rent(FEB), rent(MAR), other],
      );
      expect(answer.matches).toEqual([
        { row: 0, occurrence: other, exact: false },
      ]);
      expect(answer.blocked).toEqual([]);
    });

    it("reports a row blocked by two schedules once, for its closest match", () => {
      const other = (date: string) =>
        rent(date, { scheduledTransactionId: "garage", amount: -1490 });
      const answer = match(
        [row(0, MAR, -1500, "OAKWOOD")],
        [rent(FEB), rent(MAR), other(FEB), other(MAR)],
      );
      expect(answer.blocked).toEqual([
        { row: 0, occurrence: rent(MAR), blockedBy: rent(FEB) },
      ]);
    });

    it("does not match occurrences whose rows would be written the other way round", () => {
      // The February occurrence was moved behind the March one.
      const answer = match(
        [row(0, "2026-03-05", -1500, "OAKWOOD"), row(1, MAR, -1500, "OAKWOOD")],
        [rent(FEB, { dueDate: "2026-03-05" }), rent(MAR)],
      );
      expect(answer.matches.map((m) => m.occurrence.occurrenceDate)).toEqual([
        FEB,
      ]);
    });
  });
});

describe("payeeFit", () => {
  const oakwood = { name: "Rent", payeeName: "Oakwood Homes" };
  it.each<[string | null, string]>([
    ["oakwood homes", "match"],
    ["OAKWOOD HOMES INC", "similar"],
    ["Oakwood Homes Toronto", "similar"],
    ["Oakwod Homes", "similar"],
    ["Hydro One", "none"],
    ["  ", "none"],
    [null, "none"],
  ])("%s: %s", (text, fit) => {
    expect(payeeFit(text, oakwood, [])).toBe(fit);
  });

  it("matches an alias, and a schedule without a payee by its own name", () => {
    expect(payeeFit("PAP 4471 OAK", oakwood, ["*4471*"])).toBe("match");
    expect(payeeFit("Rent", { name: "Rent", payeeName: null }, [])).toBe(
      "match",
    );
  });

  it("matches a transfer only with a schedule that pays the account it names", () => {
    const transfer = rent(FEB, { transferAccountId: "savings" });
    const loan = rent(FEB, {
      lines: [{ transferAccountId: "loan" }] as MatchOccurrence["lines"],
    });
    const to = (account: string) => [row(0, FEB, -1500, null, account)];
    expect(pairs(to("savings"), [transfer])).toHaveLength(1);
    expect(pairs(to("loan"), [loan])).toHaveLength(1);
    expect(pairs(to("visa"), [transfer])).toEqual([]);
    expect(pairs(to("savings"), [rent(FEB)])).toEqual([]);
  });

  it("offers an occurrence again when the one ahead of it gets a row after all", () => {
    // The February row first pays the bill that is behind an open one.
    const other = (date: string) =>
      rent(date, { scheduledTransactionId: "a-other" });
    const answer = match(
      [row(0, FEB, -1500, "OAKWOOD 1"), row(1, MAR, -1500, "OAKWOOD 2")],
      [other("2025-12-01"), other(FEB), rent(FEB), rent(MAR)],
    );
    expect(
      answer.matches.map((m) => [
        m.row,
        m.occurrence.scheduledTransactionId,
        m.occurrence.occurrenceDate,
      ]),
    ).toEqual([
      [0, "rent", FEB],
      [1, "rent", MAR],
    ]);
    expect(answer.blocked).toEqual([]);
  });

  it("compares an occurrence only with the rows inside its window", () => {
    // Every row is a day apart, so a bill can reach 15 of the 2,000. Reading a
    // row's amount is the first step of comparing it.
    let compared = 0;
    const rows = Array.from({ length: 2000 }, (_, i): ScheduledMatchRow => {
      const date = new Date(Date.UTC(2021, 0, 1 + i));
      return {
        ...row(i, date.toISOString().slice(0, 10), 0, "OAKWOOD"),
        get amount() {
          compared++;
          return -1500;
        },
      };
    });
    expect(pairs(rows, [rent(FEB), rent(MAR)])).toEqual([
      [1857, FEB, true],
      [1885, MAR, true],
    ]);
    expect(compared).toBeLessThan(200);
  });
});
