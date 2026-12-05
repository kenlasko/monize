import {
  TransferDestinationFacts,
  TransferDestinationLedger,
  applyBalanceFloor,
  floorFor,
  transferBalanceFloors,
  transferFloorPlan,
} from "./transfer-estimate-floor";

/**
 * The balance floor of an estimated transfer (issue #2164,
 * docs/specs/scheduled-amount-estimate.md section 10).
 */
describe("transfer-estimate-floor", () => {
  /** The card in the issue: the statement closes on the 5th, payment is due on the 26th. */
  const card: TransferDestinationFacts = {
    accountType: "CREDIT_CARD",
    statementSettlementDay: 5,
    statementDueDay: 26,
  };
  /** The history's estimate of every payment: $2000 out of chequing. */
  const BASELINE = -2000;

  /** What the occurrence due on `dueDate` is estimated at, `today`, given the card's ledger. */
  const estimateOn = (
    today: string,
    ledger: TransferDestinationLedger,
    dueDate: string,
    nextOccurrenceDueDate = "2026-11-26",
    statementClosedToday = false,
  ): number => {
    const plan = transferFloorPlan(
      card,
      "MONTHLY",
      today,
      statementClosedToday,
    );
    const floors = transferBalanceFloors(
      plan,
      ledger,
      nextOccurrenceDueDate,
      4,
    );
    return applyBalanceFloor(BASELINE, floorFor(floors, dueDate), 2).amount;
  };

  describe("statement mode: the issue's worked example", () => {
    // The Oct 5 statement owed 1000 and was paid on Oct 26.
    const beforeNovemberClose = (balanceToday: number) => ({
      balanceToday,
      balanceAtLastSettlement: -1000,
      creditsSinceLastSettlement: 1000,
      creditsAfterToday: 0,
    });
    // The Nov 5 statement owed 2700.
    const afterNovemberClose = (balanceToday: number, credits = 0) => ({
      balanceToday,
      balanceAtLastSettlement: -2700,
      creditsSinceLastSettlement: credits,
      creditsAfterToday: 0,
    });

    it.each([
      // date, balance, Nov 26 bill
      // Owed so far plus the baseline's share of the days the cycle has left
      // (of 31): 1200 + 2000 x 10/31 on Oct 26, never under the baseline.
      ["2026-10-26", -1200, -2000], // 1845.16 projected: the baseline
      ["2026-10-27", -1500, -2080.65], // 1500 + 2000 x 9/31
      ["2026-10-30", -1900, -2287.1], // 1900 + 2000 x 6/31
      ["2026-11-02", -2100, -2293.55], // 2100 + 2000 x 3/31
      ["2026-11-04", -2500, -2564.52], // 2500 + 2000 x 1/31
      ["2026-11-05", -2700, -2700], // the cycle closes at the end of today
    ])(
      "on %s with the card at %d, the Nov 26 payment is %d",
      (today, balance, expected) => {
        expect(
          estimateOn(today, beforeNovemberClose(balance), "2026-11-26"),
        ).toBe(expected);
      },
    );

    it.each([
      // date, balance, credits since Nov 5, Nov 26 bill, Dec 26 bill
      // Dec 26 pays the cycle (Nov 5, Dec 5], 30 days: what the card owes
      // beyond the pending 2700, plus the baseline's share of the days left.
      ["2026-11-10", -3000, 0, -2700, -2000], // 300 + 2000 x 25/30 = 1966.67: the baseline
      ["2026-11-19", -4800, 0, -2700, -3166.67], // 2100 + 2000 x 16/30
      ["2026-11-25", -5000, 0, -2700, -2966.67], // 2300 + 2000 x 10/30
    ])(
      "on %s with the card at %d, Nov 26 is the closed statement and Dec 26 what lies beyond it",
      (today, balance, credits, november, december) => {
        const ledger = afterNovemberClose(balance, credits);
        expect(estimateOn(today, ledger, "2026-11-26")).toBe(november);
        expect(estimateOn(today, ledger, "2026-12-26", "2026-11-26")).toBe(
          december,
        );
      },
    );

    it.each([
      ["2026-11-26", -2300, -2900], // the bill is paid: 2300 + 2000 x 9/30
      ["2026-11-28", -2500, -2966.67], // 2500 + 2000 x 7/30
    ])(
      "on %s, once the Nov 5 statement is paid, the Dec 26 payment is the card's balance and the days left: %d",
      (today, balance, expected) => {
        expect(
          estimateOn(
            today,
            afterNovemberClose(balance, 2700),
            "2026-12-26",
            "2026-12-26",
          ),
        ).toBe(expected);
      },
    );

    it("leaves a payment two cycles out at the baseline", () => {
      expect(
        estimateOn("2026-11-19", afterNovemberClose(-9000), "2027-01-26"),
      ).toBe(BASELINE);
    });

    it("counts a partial payment made outside the schedule against the closed statement", () => {
      // 2700 owed at the close, 1000 paid by hand since: 1700 left, under the baseline.
      expect(
        estimateOn("2026-11-19", afterNovemberClose(-4800, 1000), "2026-11-26"),
      ).toBe(BASELINE);
      // The open cycle is what the card owes beyond those 1700, 3100, plus
      // 2000 x 16/30 for the days left.
      expect(
        estimateOn("2026-11-19", afterNovemberClose(-4800, 1000), "2026-12-26"),
      ).toBe(-4166.67);
    });

    it("counts a payment posted ahead of its date as paid", () => {
      // Nov 19: the Nov 26 occurrence is posted early, dated Nov 26, so today's
      // balance does not hold it yet. Dec 26 is what it would be once paid.
      const ledger = {
        balanceToday: -4800,
        balanceAtLastSettlement: -2700,
        creditsSinceLastSettlement: 2700,
        creditsAfterToday: 2700,
      };
      expect(estimateOn("2026-11-19", ledger, "2026-12-26", "2026-12-26")).toBe(
        -3166.67,
      );
      const balanceFloors = transferBalanceFloors(
        { mode: "balance" },
        { ...ledger, balanceAtLastSettlement: null },
        "2026-12-26",
        4,
      );
      expect(balanceFloors[0].owed).toBe(2100);
    });

    it("places the cycle by the settlement dates around today", () => {
      expect(transferFloorPlan(card, "MONTHLY", "2026-11-05")).toEqual({
        mode: "statement",
        lastSettlement: "2026-10-05",
        openSettlement: "2026-11-05",
        followingSettlement: "2026-12-05",
        openCycleRemaining: 0,
      });
      expect(transferFloorPlan(card, "MONTHLY", "2026-11-06")).toEqual({
        mode: "statement",
        lastSettlement: "2026-11-05",
        openSettlement: "2026-12-05",
        followingSettlement: "2027-01-05",
        openCycleRemaining: 29 / 30,
      });
    });

    describe("a statement reconciled on its settlement day", () => {
      // Dec 5: the statement settling today owes 4429.42 and is reconciled.
      // An 11423.76 charge is entered afterwards, dated today as well; the
      // ledger reads the statement from its reconciled rows, so the charge
      // is not on it. The baseline is 2000.
      const reconciledToday = {
        balanceToday: -15853.18,
        balanceAtLastSettlement: -4429.42,
        creditsSinceLastSettlement: 0,
        creditsAfterToday: 0,
      };

      it("closes the statement today, so the next cycle is the open one", () => {
        expect(transferFloorPlan(card, "MONTHLY", "2026-12-05", true)).toEqual({
          mode: "statement",
          lastSettlement: "2026-12-05",
          openSettlement: "2027-01-05",
          followingSettlement: "2027-02-05",
          openCycleRemaining: 1,
        });
      });

      it("ignores the flag on any other day", () => {
        expect(transferFloorPlan(card, "MONTHLY", "2026-12-04", true)).toEqual(
          transferFloorPlan(card, "MONTHLY", "2026-12-04"),
        );
      });

      it("prices the payment of the reconciled statement at its balance", () => {
        expect(
          estimateOn(
            "2026-12-05",
            reconciledToday,
            "2026-12-28",
            "2026-12-28",
            true,
          ),
        ).toBe(-4429.42);
      });

      it("prices the payment after it at the new charge plus a whole baseline", () => {
        expect(
          estimateOn(
            "2026-12-05",
            reconciledToday,
            "2027-01-26",
            "2026-12-28",
            true,
          ),
        ).toBe(-13423.76);
      });

      it("without the reconciliation, today's cycle is still open and holds the charge", () => {
        // The Nov 5 statement is paid; everything owed is the Dec 28 payment's.
        const unreconciled = {
          balanceToday: -15853.18,
          balanceAtLastSettlement: -3000,
          creditsSinceLastSettlement: 3000,
          creditsAfterToday: 0,
        };
        expect(
          estimateOn("2026-12-05", unreconciled, "2026-12-28", "2026-12-28"),
        ).toBe(-15853.18);
        expect(
          estimateOn("2026-12-05", unreconciled, "2027-01-26", "2026-12-28"),
        ).toBe(BASELINE);
      });
    });

    it("clamps a settlement day past the month's end", () => {
      expect(
        transferFloorPlan(
          { ...card, statementSettlementDay: 31 },
          "MONTHLY",
          "2027-02-10",
        ),
      ).toEqual({
        mode: "statement",
        lastSettlement: "2027-01-31",
        openSettlement: "2027-02-28",
        followingSettlement: "2027-03-31",
        openCycleRemaining: 18 / 28,
      });
    });
  });

  describe("balance mode", () => {
    it.each([
      [
        "no settlement day",
        { ...card, statementSettlementDay: null },
        "MONTHLY",
      ],
      ["no due day", { ...card, statementDueDay: null }, "MONTHLY"],
      [
        "a line of credit",
        { ...card, accountType: "LINE_OF_CREDIT" },
        "MONTHLY",
      ],
      ["a schedule more often than monthly", card, "BIWEEKLY"],
    ] as const)("applies to %s", (_label, facts, frequency) => {
      expect(transferFloorPlan(facts, frequency, "2026-11-10")).toEqual({
        mode: "balance",
      });
    });

    it("applies when the destination is unknown", () => {
      expect(transferFloorPlan(null, "MONTHLY", "2026-11-10")).toEqual({
        mode: "balance",
      });
    });

    it("raises the next occurrence to what the destination owes today, and no later one", () => {
      const floors = transferBalanceFloors(
        { mode: "balance" },
        {
          balanceToday: -2600.5,
          balanceAtLastSettlement: null,
          creditsSinceLastSettlement: 0,
          creditsAfterToday: 0,
        },
        "2026-11-26",
        4,
      );
      expect(floors).toEqual([
        { after: "2026-11-25", through: "2026-11-26", owed: 2600.5 },
      ]);
      expect(
        applyBalanceFloor(BASELINE, floorFor(floors, "2026-11-26"), 2),
      ).toEqual({ amount: -2600.5, raised: true, projected: false });
      // Only the next occurrence's own date: a weekly schedule's occurrences
      // before a next occurrence moved later are not each asked for the debt.
      expect(floorFor(floors, "2026-11-19")).toBeNull();
      expect(floorFor(floors, "2026-12-26")).toBeNull();
    });

    it("raises an overdue next occurrence on its own date", () => {
      const floors = transferBalanceFloors(
        { mode: "balance" },
        {
          balanceToday: -2600.5,
          balanceAtLastSettlement: null,
          creditsSinceLastSettlement: 0,
          creditsAfterToday: 0,
        },
        "2026-10-26",
        4,
      );
      expect(
        applyBalanceFloor(BASELINE, floorFor(floors, "2026-10-26"), 2).amount,
      ).toBe(-2600.5);
    });

    it.each(["LOAN", "MORTGAGE"])(
      "never raises an installment into a %s to its whole debt",
      (accountType) => {
        const plan = transferFloorPlan(
          { ...card, accountType, statementSettlementDay: null },
          "MONTHLY",
          "2026-11-10",
        );
        expect(plan).toEqual({ mode: "none" });
        expect(
          transferBalanceFloors(
            plan,
            {
              balanceToday: -300000,
              balanceAtLastSettlement: null,
              creditsSinceLastSettlement: 0,
              creditsAfterToday: 0,
            },
            "2026-11-26",
            4,
          ),
        ).toEqual([]);
      },
    );

    it("never raises anything for a destination holding money", () => {
      const floors = transferBalanceFloors(
        { mode: "balance" },
        {
          balanceToday: 5000,
          balanceAtLastSettlement: null,
          creditsSinceLastSettlement: 0,
          creditsAfterToday: 0,
        },
        "2026-11-26",
        4,
      );
      expect(floors[0].owed).toBe(0);
      expect(
        applyBalanceFloor(BASELINE, floorFor(floors, "2026-11-26"), 2),
      ).toEqual({ amount: BASELINE, raised: false, projected: false });
    });
  });

  describe("applyBalanceFloor", () => {
    const floor = {
      after: "2026-11-25",
      through: "2026-11-26",
      owed: 2100.456,
    };

    it("keeps the estimate when it is at least the debt", () => {
      expect(applyBalanceFloor(-2500, floor, 2)).toEqual({
        amount: -2500,
        raised: false,
        projected: false,
      });
    });

    it("rounds the debt to the entry places and keeps the estimate's sign", () => {
      expect(applyBalanceFloor(-2000, floor, 2)).toEqual({
        amount: -2100.46,
        raised: true,
        projected: false,
      });
      expect(applyBalanceFloor(2000, floor, 2)).toEqual({
        amount: 2100.46,
        raised: true,
        projected: false,
      });
    });

    it("leaves an occurrence no floor governs alone", () => {
      expect(applyBalanceFloor(-2000, null, 2)).toEqual({
        amount: -2000,
        raised: false,
        projected: false,
      });
    });

    it("adds the estimate's share of the open cycle's remaining days to the debt", () => {
      const open = { ...floor, owed: 1200, cycleRemaining: 0.5 };
      expect(applyBalanceFloor(-2000, open, 2)).toEqual({
        amount: -2200,
        raised: true,
        projected: true,
      });
      // Spending behind the baseline's pace never lowers the estimate.
      expect(applyBalanceFloor(-2000, { ...open, owed: 900 }, 2)).toEqual({
        amount: -2000,
        raised: false,
        projected: false,
      });
      // The day the cycle closes nothing is left to project.
      expect(
        applyBalanceFloor(-2000, { ...open, owed: 2600, cycleRemaining: 0 }, 2),
      ).toEqual({ amount: -2600, raised: true, projected: false });
    });
  });
});
