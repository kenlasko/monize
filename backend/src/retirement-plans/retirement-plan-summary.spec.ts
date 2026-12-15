import { FxConversion } from "../common/fx-conversion";
import type { ReportConverter } from "../built-in-reports/report-currency.service";
import type { RetirementPlanRow } from "./retirement-plan-row";
import {
  assembleRetirementPlanSummary,
  type RetirementPlanSummaryInput,
  type SummaryKindInput,
  type SummaryLimitInput,
} from "./retirement-plan-summary";

/** Table A: RRSP, default 1 March offset 1; 2025's deadline is stored. */
const DEFAULTS = {
  deadlineMonth: 3,
  deadlineDay: 1,
  deadlineYearOffset: 1,
} as const;
const STORED = new Map([[2025, "2026-03-02"]]);

const convert: ReportConverter = (amount, row) => {
  if (row.currency_code === "CAD") return FxConversion.identity(amount);
  if (row.currency_code === "EUR") return FxConversion.multiply(amount, 1.5);
  return null;
};

let seq = 0;
function row(
  date: string,
  amount: string,
  kindId: string | null,
  extra: Partial<RetirementPlanRow> = {},
): RetirementPlanRow {
  seq += 1;
  return {
    transactionId: `t${seq}`,
    splitId: null,
    accountId: "a1",
    date,
    amount,
    transferIn: true,
    kindId,
    otherLeg: null,
    currency_code: "CAD",
    ...extra,
  };
}

const KIND: SummaryKindInput = {
  id: "k1",
  name: "RRSP contribution",
  limitId: "l1",
  tracked: true,
};

function limit(
  years: Record<number, string>,
  roomMode: "TOTAL" | "CUMULATIVE" = "TOTAL",
  id = "l1",
): SummaryLimitInput {
  return {
    id,
    name: `Limit ${id}`,
    roomMode,
    years: new Map(Object.entries(years).map(([y, a]) => [Number(y), a])),
  };
}

function summarize(
  overrides: Partial<RetirementPlanSummaryInput> = {},
): ReturnType<typeof assembleRetirementPlanSummary> {
  return assembleRetirementPlanSummary({
    plan: {
      id: "p1",
      name: "Ken's RRSP",
      holderName: "Ken",
      currencyCode: "CAD",
      defaults: DEFAULTS,
      storedDeadlines: STORED,
    },
    taxYear: 2026,
    aligned: false,
    kinds: [KIND],
    limits: [limit({ 2026: "18400" })],
    rows: [],
    convert,
    places: 2,
    ...overrides,
  });
}

/** Rows whose total in a plan year is `amount`, dated inside that window. */
function yearRows(planYear: number, ...amounts: string[]): RetirementPlanRow[] {
  return amounts.map((amount) => row(`${planYear}-07-01`, amount, "k1"));
}

describe("assembleRetirementPlanSummary", () => {
  describe("table D, room", () => {
    it("TOTAL: room is the figure, remaining the figure less used", () => {
      const s = summarize({ rows: yearRows(2026, "9900") });
      expect(s.limits[0]).toMatchObject({
        amount: 18400,
        room: 18400,
        used: 9900,
        knownUsed: 9900,
        remaining: 8500,
        missingYears: [],
      });
    });

    it("TOTAL: remaining is negative once over", () => {
      const s = summarize({ rows: yearRows(2026, "19000") });
      expect(s.limits[0].remaining).toBe(-600);
      expect(s.limits[0].room).toBe(18400);
    });

    it("TOTAL: no figure leaves amount, room and remaining null, used shown", () => {
      const s = summarize({
        limits: [limit({})],
        rows: yearRows(2026, "9900"),
      });
      expect(s.limits[0]).toMatchObject({
        amount: null,
        room: null,
        used: 9900,
        remaining: null,
      });
    });

    it("TOTAL: another year's figure does not carry forward", () => {
      const s = summarize({ limits: [limit({ 2025: "18000" })] });
      expect(s.limits[0]).toMatchObject({ amount: null, room: null });
    });

    it("CUMULATIVE: 7,000 x 3 with 3,000 / 0 / 10,000 used is 21,000 / 13,000 / 8,000", () => {
      const s = summarize({
        limits: [
          limit({ 2024: "7000", 2025: "7000", 2026: "7000" }, "CUMULATIVE"),
        ],
        rows: [...yearRows(2024, "3000"), ...yearRows(2026, "10000")],
      });
      expect(s.limits[0]).toMatchObject({
        amount: 7000,
        room: 21000,
        used: 13000,
        remaining: 8000,
        missingYears: [],
      });
    });

    it("CUMULATIVE: a gap year makes room and remaining null and is named", () => {
      const s = summarize({
        limits: [limit({ 2024: "7000", 2026: "7000" }, "CUMULATIVE")],
        rows: yearRows(2026, "1000"),
      });
      expect(s.limits[0]).toMatchObject({
        room: null,
        remaining: null,
        missingYears: [2025],
        used: 1000,
      });
    });

    it("CUMULATIVE: this year without a figure after an earlier one names this year", () => {
      const s = summarize({
        limits: [limit({ 2025: "7000" }, "CUMULATIVE")],
      });
      expect(s.limits[0]).toMatchObject({
        amount: null,
        room: null,
        remaining: null,
        missingYears: [2026],
      });
    });

    it("CUMULATIVE: no figure, or a first figure after the year, names no year", () => {
      for (const years of [{}, { 2027: "7000" }] as Record<number, string>[]) {
        const s = summarize({
          limits: [limit(years, "CUMULATIVE")],
          rows: yearRows(2026, "500"),
        });
        expect(s.limits[0]).toMatchObject({
          room: null,
          remaining: null,
          missingYears: [],
          used: 500,
        });
      }
    });

    it("CUMULATIVE: rows before the first entered year are not used", () => {
      const s = summarize({
        limits: [limit({ 2025: "7000", 2026: "7000" }, "CUMULATIVE")],
        rows: [...yearRows(2024, "999"), ...yearRows(2025, "1000")],
      });
      expect(s.limits[0]).toMatchObject({ room: 14000, used: 1000 });
    });
  });

  describe("section 10 example", () => {
    const rows = [
      row("2026-02-20", "5000", "k1"),
      row("2026-03-02", "1000", "k1"),
      row("2026-03-03", "500", "k1"),
      ...[4, 5, 6, 7, 8, 9, 10, 11, 12].map((m) =>
        row(`2026-${String(m).padStart(2, "0")}-15`, "600", "k1"),
      ),
      row("2026-09-10", "2000", null),
      row("2027-02-15", "4000", "k1"),
      row("2027-03-02", "700", "k1"),
    ];

    it("reads 2026: counted 9,900, room 18,400, remaining 8,500, one transfer in unmatched", () => {
      const s = summarize({ rows });
      expect(s.window).toEqual({
        startDate: "2026-03-03",
        endDate: "2027-03-01",
        deadline: "2027-03-01",
        deadlineIsDefault: true,
        aligned: false,
      });
      expect(s.kinds[0]).toMatchObject({
        total: 9900,
        knownTotal: 9900,
        transactionCount: 11,
        missingCurrencies: [],
      });
      expect(s.limits[0]).toMatchObject({ room: 18400, remaining: 8500 });
      expect(s.unmatchedTransfersIn).toEqual({
        count: 1,
        total: 2000,
        knownTotal: 2000,
        missingCurrencies: [],
      });
    });

    it("reads 2025 as 5,000 + 1,000 and no unmatched transfer", () => {
      const s = summarize({ rows, taxYear: 2025 });
      expect(s.kinds[0].total).toBe(6000);
      expect(s.window.deadline).toBe("2026-03-02");
      expect(s.window.deadlineIsDefault).toBe(false);
      expect(s.unmatchedTransfersIn.count).toBe(0);
    });

    it("with no 2026 figure, room and remaining are null and used is 9,900", () => {
      const s = summarize({ rows, limits: [limit({})] });
      expect(s.limits[0]).toMatchObject({
        amount: null,
        room: null,
        remaining: null,
        used: 9900,
      });
    });
  });

  describe("section 11, missing data", () => {
    it("a row with no rate nulls the kind total and limit used, keeping the rest", () => {
      const s = summarize({
        rows: [
          row("2026-06-01", "100", "k1"),
          row("2026-06-02", "50", "k1", { currency_code: "GBP" }),
        ],
      });
      expect(s.kinds[0]).toMatchObject({
        total: null,
        knownTotal: 100,
        transactionCount: 2,
        missingCurrencies: ["GBP"],
      });
      expect(s.limits[0]).toMatchObject({
        room: 18400,
        used: null,
        knownUsed: 100,
        remaining: null,
      });
    });

    it("a foreign row with a rate converts and rounds once at the places", () => {
      const s = summarize({
        rows: [row("2026-06-01", "10.01", "k1", { currency_code: "EUR" })],
      });
      expect(s.kinds[0].total).toBe(15.02);
    });

    it("an untracked kind reads a known zero, flagged", () => {
      const s = summarize({ kinds: [{ ...KIND, tracked: false }] });
      expect(s.kinds[0]).toMatchObject({
        tracked: false,
        total: 0,
        knownTotal: 0,
        transactionCount: 0,
      });
      expect(s.limits[0].used).toBe(0);
    });

    it("a plan with no rows reads known zeros, never null", () => {
      const s = summarize();
      expect(s.kinds[0]).toMatchObject({ total: 0, transactionCount: 0 });
      expect(s.limits[0]).toMatchObject({ used: 0, remaining: 18400 });
      expect(s.unmatchedTransfersIn).toEqual({
        count: 0,
        total: 0,
        knownTotal: 0,
        missingCurrencies: [],
      });
    });

    it("an unmatched transfer with no rate withholds its total", () => {
      const s = summarize({
        rows: [row("2026-06-01", "70", null, { currency_code: "GBP" })],
      });
      expect(s.unmatchedTransfersIn).toEqual({
        count: 1,
        total: null,
        knownTotal: 0,
        missingCurrencies: ["GBP"],
      });
    });
  });

  describe("kinds and limits", () => {
    it("a kind with no limit has its total and uses no limit", () => {
      const fees: SummaryKindInput = {
        id: "k2",
        name: "Fees",
        limitId: null,
        tracked: true,
      };
      const s = summarize({
        kinds: [KIND, fees],
        rows: [...yearRows(2026, "100"), row("2026-06-01", "25", "k2")],
      });
      expect(s.kinds[1]).toMatchObject({ total: 25, limitId: null });
      expect(s.limits[0].used).toBe(100);
    });

    it("a negative reversal nets within its kind", () => {
      const s = summarize({ rows: yearRows(2026, "500", "-150") });
      expect(s.kinds[0]).toMatchObject({ total: 350, transactionCount: 2 });
      expect(s.limits[0].used).toBe(350);
    });

    it("names the currency of a prior span year's row with no rate on the limit", () => {
      const s = summarize({
        limits: [
          limit({ 2024: "7000", 2025: "7000", 2026: "7000" }, "CUMULATIVE"),
        ],
        rows: [
          row("2024-07-01", "100", "k1", { currency_code: "GBP" }),
          row("2026-07-01", "7000", "k1"),
        ],
      });
      // This year's kind total is known; the span's used is not, and says why.
      expect(s.kinds[0]).toMatchObject({ total: 7000, missingCurrencies: [] });
      expect(s.limits[0]).toMatchObject({
        used: null,
        knownUsed: 7000,
        remaining: null,
        missingYears: [],
        missingCurrencies: ["GBP"],
      });
    });

    it("counts two split lines of one transaction as one transaction", () => {
      const s = summarize({
        rows: [
          row("2026-07-01", "300", "k1", {
            transactionId: "split",
            splitId: "l1",
          }),
          row("2026-07-01", "200", "k1", {
            transactionId: "split",
            splitId: "l2",
          }),
          row("2026-08-01", "2000", null, {
            transactionId: "in",
            splitId: "l3",
          }),
          row("2026-08-01", "100", null, {
            transactionId: "in",
            splitId: "l4",
          }),
        ],
      });
      expect(s.kinds[0]).toMatchObject({ total: 500, transactionCount: 1 });
      expect(s.unmatchedTransfersIn).toMatchObject({ count: 1, total: 2100 });
    });

    it("two limits are used by their own kinds only", () => {
      const k2: SummaryKindInput = {
        id: "k2",
        name: "Employer",
        limitId: "l2",
        tracked: true,
      };
      const k3: SummaryKindInput = {
        id: "k3",
        name: "Spousal",
        limitId: "l1",
        tracked: true,
      };
      const s = summarize({
        kinds: [KIND, k2, k3],
        limits: [
          limit({ 2026: "18400" }),
          limit({ 2026: "5000" }, "TOTAL", "l2"),
        ],
        rows: [
          ...yearRows(2026, "1000"),
          row("2026-06-01", "300", "k2"),
          row("2026-06-02", "200", "k3"),
        ],
      });
      expect(s.limits[0]).toMatchObject({ used: 1200, remaining: 17200 });
      expect(s.limits[1]).toMatchObject({ used: 300, remaining: 4700 });
    });

    it("rows of a kind not in the plan are ignored", () => {
      const s = summarize({ rows: [row("2026-06-01", "5", "gone")] });
      expect(s.kinds[0].total).toBe(0);
    });
  });
});
