import {
  ProjectedBill,
  ProjectedPaycheque,
  ProjectedRule,
  paychequeKey,
  projectPayrollDeductions,
} from "./payroll-deduction-projection";

/**
 * The cases of "buildForecast with payroll deductions" in
 * `frontend/src/lib/forecast.test.ts`, with the same figures: the two walks
 * answer alike or the account page and the bills page disagree (INV-PAYROLL-003).
 */
describe("projectPayrollDeductions", () => {
  const rule = (
    room: number,
    over: Partial<ProjectedRule> = {},
  ): ProjectedRule => {
    const merged = {
      categoryId: "ei",
      currencyCode: "USD",
      yearlyMaximum: 1077.48,
      paidToDate: 1077.48 - room,
      expectedPerPaycheque: 64,
      expectedSource: "line" as const,
      periodStart: "2026-01-01",
      nextResetOn: "2027-01-01",
      resetDate: "2026-01-01",
      ...over,
    };
    return {
      ...merged,
      nextPeriod: over.nextPeriod ?? {
        periodStart: merged.nextResetOn,
        yearlyMaximum: merged.yearlyMaximum,
        expectedPerPaycheque: merged.expectedPerPaycheque,
        expectedSource: merged.expectedSource,
        scheduled: false,
      },
    };
  };
  const line = (amount: number, id = `line${amount}`) => ({
    id,
    categoryId: "ei",
    transferAccountId: null,
    investmentAction: null,
    amount,
  });
  const bill = (
    rules: ProjectedRule[],
    amounts: number[] = [-64],
    id = "pay",
  ): ProjectedBill => ({
    id,
    rules,
    lines: amounts.map((amount, i) => line(amount, `${id}-${i}`)),
  });
  const pay = (
    dueDate: string,
    over: Partial<ProjectedPaycheque> = {},
  ): ProjectedPaycheque => ({
    billId: "pay",
    originalDate: dueDate,
    dueDate,
    stated: false,
    deductsNothing: false,
    uncapped: false,
    foreignTransfers: [],
    ...over,
  });
  /** The change on each date, 0 where the paycheque is as its bill has it. */
  const changes = (bills: ProjectedBill[], paycheques: ProjectedPaycheque[]) =>
    ((result) =>
      paycheques.map(
        (p) => result.get(paychequeKey(p.billId, p.originalDate)) ?? 0,
      ))(projectPayrollDeductions(bills, paycheques));
  const entered = (over: Partial<ProjectedRule> = {}, room = 0) =>
    rule(room, { expectedSource: "entered", ...over });

  it("changes nothing while the room covers the deduction", () => {
    expect(
      changes([bill([rule(1000)])], [pay("2026-04-24"), pay("2026-05-08")]),
    ).toEqual([0, 0]);
  });

  it("adds back what the room no longer covers (spec section 7)", () => {
    expect(
      changes([bill([rule(53.48)])], [pay("2026-04-24"), pay("2026-05-08")]),
    ).toEqual([10.52, 64]);
  });

  it("refills on the reset date", () => {
    expect(
      changes([bill([rule(0)])], [pay("2026-12-18"), pay("2027-01-01")]),
    ).toEqual([64, 0]);
  });

  it("leaves a zeroed line alone until the reset, then deducts the entered figure", () => {
    expect(
      changes([bill([entered()], [0])], [pay("2026-12-18"), pay("2027-01-01")]),
    ).toEqual([0, -64]);
  });

  it("deducts the entered figure when the bill has no line for the category", () => {
    expect(
      changes([bill([entered({}, 100)], [])], [pay("2026-04-24")]),
    ).toEqual([-64]);
  });

  it.each([
    ["a smaller maximum binds", { yearlyMaximum: 50 }, -50],
    ["its own expected figure is deducted", { expectedPerPaycheque: 70 }, -70],
  ])("uses the next period's figures from the reset: %s", (_, next, change) => {
    const nextPeriod = {
      periodStart: "2027-01-01",
      yearlyMaximum: 1077.48,
      expectedPerPaycheque: 64,
      expectedSource: "entered" as const,
      scheduled: true,
      ...next,
    };
    const bills = [bill([entered({ nextPeriod })], [0])];
    expect(changes(bills, [pay("2026-12-18"), pay("2027-01-01")])).toEqual([
      0,
      change,
    ]);
  });

  it("projects a deduction that starts only at the reset", () => {
    const starts = rule(1077.48, {
      expectedPerPaycheque: null,
      expectedSource: null,
      nextPeriod: {
        periodStart: "2027-01-01",
        yearlyMaximum: 1077.48,
        expectedPerPaycheque: 64,
        expectedSource: "entered",
        scheduled: true,
      },
    });
    expect(
      changes([bill([starts], [0])], [pay("2026-12-18"), pay("2027-01-01")]),
    ).toEqual([0, -64]);
  });

  it("leaves a stated paycheque as stated and still spends on it", () => {
    expect(
      changes(
        [bill([rule(53.48)])],
        [pay("2026-04-24", { stated: true }), pay("2026-05-08")],
      ),
    ).toEqual([0, 64]);
  });

  it("spends nothing on a paycheque held at 0", () => {
    expect(
      changes(
        [bill([rule(64)])],
        [
          pay("2026-04-24", { stated: true, deductsNothing: true }),
          pay("2026-05-08"),
        ],
      ),
    ).toEqual([0, 0]);
  });

  it("keeps the deductions of a split with an investment line whole, and spends them", () => {
    expect(
      changes(
        [bill([rule(50)])],
        [
          pay("2026-04-24", { uncapped: true }),
          pay("2026-05-08", { uncapped: true }),
          pay("2026-05-22"),
        ],
      ),
    ).toEqual([0, 0, 64]);
    // A zeroed line still waits for the reset: the posting books its 0.
    expect(
      changes(
        [bill([entered()], [0])],
        [
          pay("2026-12-18", { uncapped: true }),
          pay("2027-01-01", { uncapped: true }),
        ],
      ),
    ).toEqual([0, -64]);
  });

  it("leaves the bill alone when neither period has an expected figure", () => {
    const unknown = rule(53.48, {
      expectedPerPaycheque: null,
      expectedSource: null,
    });
    expect(changes([bill([unknown])], [pay("2026-04-24")])).toEqual([0]);
  });

  it("shares one room between two paycheques, in date order", () => {
    // Given month-end first: 15 April still spends before 30 April.
    const bills = [
      bill([rule(100)], [-64], "end"),
      bill([rule(100)], [-64], "mid"),
    ];
    const dates = [
      pay("2026-04-30", { billId: "end" }),
      pay("2026-05-30", { billId: "end" }),
      pay("2026-04-15", { billId: "mid" }),
      pay("2026-05-15", { billId: "mid" }),
    ];
    expect(changes(bills, dates)).toEqual([28, 64, 0, 64]);
  });

  it("spends in bill id order on one day, however the bills are listed", () => {
    const bills = ["a", "b"].map((id) => bill([rule(64)], [-64], id));
    const days = ["a", "b"].map((id) => pay("2026-04-15", { billId: id }));
    expect(changes(bills, days)).toEqual([0, 64]);
    expect(changes([...bills].reverse(), [...days].reverse())).toEqual([64, 0]);
  });

  it("lets the lower maximum, the lower room and the earlier reset bind", () => {
    const mid = bill([rule(100)], [-64], "mid");
    const tight = rule(0, {
      yearlyMaximum: 1000,
      paidToDate: 980,
      periodStart: "2025-07-01",
      nextResetOn: "2026-07-01",
      resetDate: "2025-07-01",
    });
    const end = bill([tight], [-64], "end");
    const dates = [
      pay("2026-04-15", { billId: "mid" }),
      pay("2026-04-30", { billId: "end" }),
      pay("2026-07-15", { billId: "mid" }),
    ];
    expect(changes([mid, end], dates)).toEqual([44, 64, 0]);
    expect(changes([end, mid], dates)).toEqual([44, 64, 0]);
  });

  it("neither changes nor spends on a closed period's paycheque", () => {
    const fresh = rule(64, {
      yearlyMaximum: 64,
      paidToDate: 0,
      periodStart: "2027-01-01",
      nextResetOn: "2028-01-01",
    });
    expect(
      changes([bill([fresh])], [pay("2026-12-25"), pay("2027-01-08")]),
    ).toEqual([0, 0]);
  });

  it("returns a leap-day anchor to the 29th, over several resets", () => {
    const leap = rule(0, {
      resetDate: "2024-02-29",
      periodStart: "2026-02-28",
      nextResetOn: "2027-02-28",
    });
    expect(
      changes(
        [bill([leap])],
        [pay("2027-02-27"), pay("2027-02-28"), pay("2028-02-29")],
      ),
    ).toEqual([64, 0, 0]);
  });

  it("answers for the last day a date can hold, whose next reset is year 10000", () => {
    expect(
      changes(
        [bill([rule(0)])],
        [pay("2026-12-18"), pay("9998-06-01"), pay("9999-12-31")],
      ),
    ).toEqual([64, 0, 0]);
  });

  describe("two lines in one category", () => {
    const two = (room: number, amounts: number[], over = {}) =>
      bill([rule(room, { expectedPerPaycheque: 74, ...over })], amounts);

    it("spends the room over both, in either order", () => {
      const dates = [pay("2026-04-24"), pay("2026-05-08")];
      expect(changes([two(100, [-64, -10])], dates)).toEqual([0, 48]);
      expect(changes([two(100, [-10, -64])], dates)).toEqual([0, 48]);
    });

    it("gives a refund line's amount back to the room", () => {
      // 90 + 30 of room for 150 of deductions.
      expect(changes([two(90, [-100, 30, -50])], [pay("2026-04-24")])).toEqual([
        30,
      ]);
    });

    it("puts an entered figure on one of two zeroed lines", () => {
      const bills = [
        two(100, [0, 0], {
          expectedSource: "entered",
          expectedPerPaycheque: 64,
        }),
      ];
      expect(changes(bills, [pay("2026-04-24")])).toEqual([-64]);
    });

    it("adds no deduction a refund would have to pay for", () => {
      expect(
        changes(
          [bill([entered()], [20])],
          [pay("2026-04-24"), pay("2026-05-08")],
        ),
      ).toEqual([0, -20]);
    });
  });

  it("does not reopen an over-collected maximum with a refund", () => {
    const over = { yearlyMaximum: 100, paidToDate: 200 };
    const bills = [
      bill([rule(0, over)], [-10, 40], "refund"),
      bill([rule(0, over)]),
    ];
    expect(
      changes(bills, [
        pay("2026-04-20", { billId: "refund" }),
        pay("2026-04-24"),
      ]),
    ).toEqual([0, 64]);
  });

  it("counts a transfer to a foreign account as paid, and caps no transfer", () => {
    const lines = [
      line(-10),
      { ...line(-64, "transfer"), transferAccountId: "acc-2" },
    ];
    const bills = [
      { id: "pay", lines, rules: [rule(78, { expectedPerPaycheque: 10 })] },
    ];
    const first = pay("2026-04-24", {
      foreignTransfers: [{ categoryId: "ei", amount: -64 }],
    });
    expect(changes(bills, [first, pay("2026-05-08")])).toEqual([0, 6]);
    expect(changes(bills, [pay("2026-04-24"), pay("2026-05-08")])).toEqual([
      0, 0,
    ]);
  });

  it("adds the changes of two categories on one paycheque", () => {
    const cpp = entered({ categoryId: "cpp", expectedPerPaycheque: 500 });
    expect(changes([bill([entered(), cpp], [0])], [pay("2027-01-14")])).toEqual(
      [-564],
    );
  });
});
