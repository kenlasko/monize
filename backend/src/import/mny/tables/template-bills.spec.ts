import { fakeMnyDatabase } from "../__fixtures__/fake-mny-database";
import { MnyValue } from "../msisam/open-mny";
import { readBillData } from "./read-bills";
import {
  keepsSeriesInTransactions,
  pendingInstanceHandles,
} from "./template-bills";

const COLUMNS = ["htrn", "frq", "cFrqInst", "dt", "htrnSrc"];

function money99(rows: ReadonlyArray<Record<string, MnyValue>>) {
  return fakeMnyDatabase({ TRN: { columns: COLUMNS, rows } }, "jet3");
}

describe("readBillData on a Money 97-99 file", () => {
  it("turns each recurrence template that names its pending instance into a series", () => {
    const data = readBillData(
      money99([
        // The paying leg of a scheduled transfer, and its pending instance.
        {
          htrn: 1,
          frq: 3,
          cFrqInst: 1,
          dt: new Date("2026-11-27T00:00:00Z"),
          htrnSrc: 3,
        },
        {
          htrn: 3,
          frq: -1,
          cFrqInst: null,
          dt: new Date("2026-11-27T00:00:00Z"),
          htrnSrc: 1,
        },
        // The receiving leg: a template too, but it names no instance.
        {
          htrn: 2,
          frq: 3,
          cFrqInst: 1,
          dt: new Date("2026-11-27T00:00:00Z"),
          htrnSrc: null,
        },
        // An ordinary posting.
        {
          htrn: 47,
          frq: -1,
          cFrqInst: null,
          dt: new Date("2026-10-27T00:00:00Z"),
          htrnSrc: null,
        },
      ]),
    );

    expect(data.supported).toBe(true);
    expect(data.bills).toEqual([
      {
        handle: 1,
        status: -1,
        frequency: 3,
        occurrencesPerUnit: 1,
        nextDue: "2026-11-27",
        templateTransaction: 1,
        series: 1,
        instance: 0,
        endsOn: null,
        maxInstances: -1,
        nextUnpaidInstance: -1,
      },
    ]);
  });

  it("does not report BILL as missing, and names a missing source column instead", () => {
    const data = readBillData(
      fakeMnyDatabase(
        {
          TRN: {
            columns: ["htrn", "frq", "cFrqInst", "dt"],
            rows: [
              {
                htrn: 1,
                frq: 3,
                cFrqInst: 1,
                dt: new Date("2026-11-27T00:00:00Z"),
              },
            ],
          },
        },
        "jet3",
      ),
    );

    expect(data.availability.table).toBe("TRN");
    expect(data.availability.missingFields).toEqual(["pendingInstance"]);
    expect(data.bills).toEqual([]);
  });

  it("is not consulted for a Money 2002+ file, which has BILL", () => {
    const data = readBillData(
      fakeMnyDatabase({
        BILL: { columns: ["hbill", "frq", "dt", "lHtrn"], rows: [] },
        TRN: {
          columns: COLUMNS,
          rows: [
            {
              htrn: 1,
              frq: 3,
              cFrqInst: 1,
              dt: new Date("2026-11-27T00:00:00Z"),
              htrnSrc: 3,
            },
          ],
        },
      }),
    );

    expect(data.supported).toBe(true);
    expect(data.availability.table).toBe("BILL");
    expect(data.bills).toEqual([]);
  });
});

describe("readBillData on a Money 2000 / 2001 file with no BILL table", () => {
  it("reads its series from TRN templates, as on Money 99", () => {
    // German Money 2000 (v8.0), issue #2975: a monthly template and the
    // pending instance its htrnSrc names, beside an ordinary posting.
    const data = readBillData(
      fakeMnyDatabase({
        TRN: {
          columns: COLUMNS,
          rows: [
            {
              htrn: 8,
              frq: 3,
              cFrqInst: 1,
              dt: new Date("2027-01-01T00:00:00Z"),
              htrnSrc: 9,
            },
            {
              htrn: 9,
              frq: -1,
              cFrqInst: null,
              dt: new Date("2027-01-01T00:00:00Z"),
              htrnSrc: 8,
            },
            {
              htrn: 1,
              frq: -1,
              cFrqInst: null,
              dt: new Date("2026-12-02T00:00:00Z"),
              htrnSrc: null,
            },
          ],
        },
      }),
    );

    expect(data.supported).toBe(true);
    expect(data.availability.table).toBe("TRN");
    expect(data.bills).toEqual([
      expect.objectContaining({
        handle: 8,
        frequency: 3,
        nextDue: "2027-01-01",
        templateTransaction: 8,
      }),
    ]);
  });
});

describe("keepsSeriesInTransactions", () => {
  it("is true for Jet 3 and for an MSISAM file without BILL", () => {
    expect(keepsSeriesInTransactions(fakeMnyDatabase({}, "jet3"))).toBe(true);
    expect(keepsSeriesInTransactions(fakeMnyDatabase({}))).toBe(true);
    expect(
      keepsSeriesInTransactions(
        fakeMnyDatabase({ BILL: { columns: ["hbill"] } }),
      ),
    ).toBe(false);
  });
});

describe("pendingInstanceHandles", () => {
  it("names only the instances templates point at", () => {
    const db = fakeMnyDatabase({
      TRN: {
        columns: COLUMNS,
        rows: [
          { htrn: 8, frq: 3, htrnSrc: 9 },
          // The instance names its template back; that is not a template.
          { htrn: 9, frq: -1, htrnSrc: 8 },
          // A posted occurrence names nothing.
          { htrn: 20, frq: -1, htrnSrc: null },
          // A receiving-leg template names nothing either.
          { htrn: 30, frq: 3, htrnSrc: null },
        ],
      },
    });

    expect([...pendingInstanceHandles(db)]).toEqual([9]);
  });

  it("makes no series of a template whose instance does not name it back", () => {
    // Review finding: row 9 imports as the posting it is (it does not name
    // template 8), so a series dated on it would book that occurrence twice.
    const db = fakeMnyDatabase({
      TRN: {
        columns: COLUMNS,
        rows: [
          { htrn: 8, frq: 3, htrnSrc: 9, dt: new Date("2027-01-01T00:00:00Z") },
          {
            htrn: 9,
            frq: -1,
            htrnSrc: null,
            dt: new Date("2027-01-01T00:00:00Z"),
          },
        ],
      },
    });

    expect([...pendingInstanceHandles(db)]).toEqual([]);
    expect(readBillData(db).bills).toEqual([]);
  });
});
