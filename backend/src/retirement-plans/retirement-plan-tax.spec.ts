import { taxYearRange } from "../built-in-reports/tax-year";
import type { RetirementPlanRow } from "./retirement-plan-row";
import {
  loadCategoryParents,
  loadRetirementPlanRows,
} from "./retirement-plan-rows";
import { ledgerRowKey, loadRetirementPlanTaxRows } from "./retirement-plan-tax";
import { loadPlanViews, type RetirementPlanView } from "./retirement-plan-view";

jest.mock("./retirement-plan-rows");
jest.mock("./retirement-plan-view", () => ({
  ...jest.requireActual("./retirement-plan-view"),
  loadPlanViews: jest.fn(),
}));

const loadRows = jest.mocked(loadRetirementPlanRows);
const loadParents = jest.mocked(loadCategoryParents);
const loadViews = jest.mocked(loadPlanViews);

type Kind = RetirementPlanView["kinds"][number];

function kind(id: string, over: Partial<Kind> = {}): Kind {
  return {
    id,
    name: `Kind ${id}`,
    position: 0,
    limitId: null,
    categoryId: "cat",
    payeeId: null,
    matchTransfersIn: false,
    taxTreatment: null,
    taxFormId: null,
    taxFormLineId: null,
    taxFormCopy: null,
    ...over,
  };
}

/** An RRSP: deadline 1 March of the next year, 2025's stored as 2026-03-02. */
function plan(over: Partial<RetirementPlanView> = {}): RetirementPlanView {
  return {
    id: "rrsp",
    name: "Ken's RRSP",
    holderName: "Ken",
    currencyCode: "CAD",
    deadlineMonth: 3,
    deadlineDay: 1,
    deadlineYearOffset: 1,
    accounts: [{ id: "a1", accountId: "acc", validFrom: null, validTo: null }],
    limits: [],
    kinds: [kind("k", { taxTreatment: "DEDUCTIBLE" })],
    years: [{ taxYear: 2025, deadline: "2026-03-02" }],
    createdAt: new Date(0),
    updatedAt: new Date(0),
    ...over,
  };
}

function row(
  date: string,
  kindId: string | null,
  over: Partial<RetirementPlanRow> = {},
): RetirementPlanRow {
  return {
    transactionId: `in-${date}`,
    splitId: null,
    accountId: "acc",
    date,
    amount: "100",
    transferIn: true,
    kindId,
    otherLeg: { transactionId: `out-${date}`, splitId: null },
    currency_code: "CAD",
    ...over,
  };
}

describe("loadRetirementPlanTaxRows", () => {
  const manager = {} as never;
  const run = (year = 2026, incomingDates: string[] = []) =>
    loadRetirementPlanTaxRows(manager, "user-1", {
      taxYear: taxYearRange(year),
      convertTo: "USD",
      incomingDates,
    });

  beforeEach(() => {
    jest.resetAllMocks();
    loadParents.mockResolvedValue(new Map());
    loadRows.mockResolvedValue([]);
  });

  it.each([
    ["no plan", []],
    ["no kind with a treatment", [plan({ kinds: [kind("k")] })]],
    ["no account", [plan({ accounts: [] })]],
  ])("reads no row and returns nothing with %s", async (_name, plans) => {
    loadViews.mockResolvedValue(plans);

    const result = await run();

    expect(result).toEqual({ kinds: [], countedKeys: new Set() });
    expect(loadRows).not.toHaveBeenCalled();
    expect(loadParents).not.toHaveBeenCalled();
  });

  it("reads the plan once, with every kind in order, over its window and the tax year", async () => {
    loadViews.mockResolvedValue([
      plan({
        kinds: [
          kind("employer", { categoryId: "employer" }),
          kind("k", { taxTreatment: "DEDUCTIBLE" }),
        ],
      }),
    ]);

    await run();

    expect(loadRows).toHaveBeenCalledTimes(1);
    const [, userId, planId, kinds, range, convertTo] = loadRows.mock.calls[0];
    expect([userId, planId, convertTo]).toEqual(["user-1", "rrsp", "USD"]);
    expect(kinds.map((k) => k.id)).toEqual(["employer", "k"]);
    expect(range).toEqual({ startDate: "2026-01-01", endDate: "2027-03-01" });
  });

  it("reaches an incoming leg dated outside the tax year and the window", async () => {
    loadViews.mockResolvedValue([plan()]);

    await run(2026, ["2025-12-30", "2026-05-01", "2027-03-04"]);

    expect(loadRows.mock.calls[0][4]).toEqual({
      startDate: "2025-12-30",
      endDate: "2027-03-04",
    });
  });

  it("returns a treated kind's rows of its window, both ends inclusive, and the keys of all it counted", async () => {
    loadViews.mockResolvedValue([
      plan({
        kinds: [
          kind("k", {
            name: "Contribution",
            taxTreatment: "DEDUCTIBLE",
            taxFormId: "t1",
            taxFormLineId: "20800",
            taxFormCopy: "Ken",
          }),
        ],
      }),
    ]);
    loadRows.mockResolvedValue([
      row("2026-03-02", "k"),
      row("2026-03-03", "k"),
      row("2027-03-01", "k"),
    ]);

    const result = await run();

    expect(result.kinds).toEqual([
      {
        planId: "rrsp",
        planName: "Ken's RRSP",
        kindId: "k",
        kindName: "Contribution",
        treatment: "DEDUCTIBLE",
        taxFormId: "t1",
        taxFormLineId: "20800",
        taxFormCopy: "Ken",
        startDate: "2026-03-03",
        endDate: "2027-03-01",
        aligned: false,
        rows: [
          expect.objectContaining({ date: "2026-03-03" }),
          expect.objectContaining({ date: "2027-03-01" }),
        ],
      },
    ]);
    // 2026-03-02 is plan year 2025's, and still leaves its category.
    expect(result.countedKeys).toEqual(
      new Set([
        "in-2026-03-02|",
        "out-2026-03-02|",
        "in-2026-03-03|",
        "out-2026-03-03|",
        "in-2027-03-01|",
        "out-2027-03-01|",
      ]),
    );
  });

  it("leaves a row an untreated kind takes first, and an unmatched transfer, with their category", async () => {
    loadViews.mockResolvedValue([
      plan({
        kinds: [kind("untreated"), kind("k", { taxTreatment: "DEDUCTIBLE" })],
      }),
    ]);
    loadRows.mockResolvedValue([
      row("2026-06-01", "untreated"),
      row("2026-06-02", null),
    ]);

    expect(await run()).toEqual({ kinds: [], countedKeys: new Set() });
  });

  it("names a split line on the transaction that holds it, whichever leg that is", async () => {
    loadViews.mockResolvedValue([plan()]);
    loadRows.mockResolvedValue([
      // A chequing split's line into the plan: the line is the parent's.
      row("2026-06-01", "k", {
        transactionId: "created",
        splitId: "line",
        otherLeg: { transactionId: "parent", splitId: "line" },
      }),
      // A split in the plan whose line takes money in from chequing.
      row("2026-06-02", "k", {
        transactionId: "plan-split",
        splitId: "in-line",
        otherLeg: { transactionId: "chequing", splitId: null },
      }),
      // A category line of a split in the plan: no other leg.
      row("2026-06-03", "k", {
        transactionId: "deposit",
        splitId: "cat-line",
        transferIn: false,
        otherLeg: null,
      }),
    ]);

    expect((await run()).countedKeys).toEqual(
      new Set([
        ledgerRowKey("created", null),
        ledgerRowKey("parent", "line"),
        ledgerRowKey("plan-split", "in-line"),
        ledgerRowKey("chequing", null),
        ledgerRowKey("deposit", "cat-line"),
      ]),
    );
  });

  it("marks the window aligned when it is the tax year, and lists a kind only with a row in it", async () => {
    loadViews.mockResolvedValue([
      plan({
        deadlineMonth: 12,
        deadlineDay: 31,
        deadlineYearOffset: 0,
        years: [],
        kinds: [
          kind("k", { taxTreatment: "DEDUCTIBLE" }),
          kind("idle", { taxTreatment: "INFORMATIONAL" }),
        ],
      }),
    ]);
    loadRows.mockResolvedValue([row("2026-12-31", "k")]);

    const { kinds } = await run();

    expect(kinds).toHaveLength(1);
    expect(kinds[0]).toMatchObject({
      kindId: "k",
      startDate: "2026-01-01",
      endDate: "2026-12-31",
      aligned: true,
    });
  });
});
