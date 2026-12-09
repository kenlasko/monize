import {
  DEMO_LEDGER_MONTHS,
  demoLedgerStart,
  generateTransactions,
  type DemoTransaction,
} from "./transactions";

/** Every account a row moves: its own, its transfer target, its split legs'. */
function accountsMoved(t: DemoTransaction): string[] {
  return [
    t.accountKey,
    ...(t.transferAccountKey ? [t.transferAccountKey] : []),
    ...(t.splits ?? []).flatMap((s) =>
      s.transferAccountKey ? [s.transferAccountKey] : [],
    ),
  ];
}

const ymd = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

// The 1st, mid-month, the 31st and the year's last day: a window that opened
// on the reference day's date lost the 1st-of-month rows of its first month.
const REFERENCE_DATES = [
  new Date(2026, 11, 8, 12),
  new Date(2026, 6, 1, 12),
  new Date(2026, 2, 31, 12),
  new Date(2026, 11, 31, 12),
];

describe("demo ledger window", () => {
  it.each(REFERENCE_DATES)(
    "starts on the 1st of the month twelve months before %s",
    (reference) => {
      const start = demoLedgerStart(reference);
      expect(start.getDate()).toBe(1);
      const months =
        (reference.getFullYear() - start.getFullYear()) * 12 +
        reference.getMonth() -
        start.getMonth();
      expect(months).toBe(DEMO_LEDGER_MONTHS);
    },
  );

  it.each(REFERENCE_DATES)(
    "gives every account it moves a row in its first month (%s)",
    (reference) => {
      const ledger = generateTransactions(reference);
      const start = demoLedgerStart(reference);
      const firstMonthEnd = ymd(
        new Date(start.getFullYear(), start.getMonth() + 1, 0),
      );
      const inFirstMonth = new Set(
        ledger
          .filter((t) => t.date <= firstMonthEnd)
          .flatMap((t) => accountsMoved(t)),
      );
      // The wallet starts empty and is first bought into sixty days ago, so
      // leaving it out of the earlier months moves no net worth.
      const moved = new Set(
        ledger.flatMap((t) => accountsMoved(t)).filter((k) => k !== "crypto"),
      );
      expect([...moved].filter((k) => !inFirstMonth.has(k))).toEqual([]);
      // Liabilities beside the assets from the first month on.
      for (const key of ["mortgage", "visa", "mastercard"]) {
        expect(inFirstMonth.has(key)).toBe(true);
      }
    },
  );

  it.each(REFERENCE_DATES)(
    "holds the current month up to today and nothing after it (%s)",
    (reference) => {
      const ledger = generateTransactions(reference);
      const today = reference.toISOString().split("T")[0];
      expect(ledger.every((t) => t.date <= today)).toBe(true);
      const start = ymd(demoLedgerStart(reference));
      expect(ledger.every((t) => t.date >= start)).toBe(true);
      const thisMonth = today.slice(0, 7);
      expect(ledger.some((t) => t.date.startsWith(thisMonth))).toBe(true);
    },
  );

  it("pays the mortgage once a month, the current month included once due", () => {
    const reference = new Date(2026, 11, 8, 12);
    const payments = generateTransactions(reference).filter((t) =>
      t.splits?.some((s) => s.transferAccountKey === "mortgage"),
    );
    expect(payments).toHaveLength(DEMO_LEDGER_MONTHS + 1);
  });
});
