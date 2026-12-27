import { EntityManager } from "typeorm";
import { addDaysYMD, todayYMD } from "../common/date-utils";
import {
  carrySplitLegDates,
  readSplitLegDates,
  transferDateMove,
  withoutUnchangedDate,
  type SplitLegDate,
} from "./transfer-leg-dates";

const leg = (transactionDate: string) => ({ transactionDate });

describe("withoutUnchangedDate", () => {
  it("drops a date the opened leg already holds and keeps the rest", () => {
    const edit = { transactionDate: "2026-01-12", payeeName: "Visa" };
    expect(withoutUnchangedDate(edit, leg("2026-01-12"))).toEqual({
      payeeName: "Visa",
    });
    // The caller's DTO is not written to.
    expect(edit.transactionDate).toBe("2026-01-12");
  });

  it("drops it when the request spells it with a time part", () => {
    expect(
      withoutUnchangedDate(
        { transactionDate: "2026-01-12T00:00:00Z" },
        leg("2026-01-12"),
      ),
    ).toEqual({});
  });

  it("keeps a new date, and an edit that names none", () => {
    const moved = { transactionDate: "2026-01-10" };
    expect(withoutUnchangedDate(moved, leg("2026-01-12"))).toBe(moved);
    const other: { transactionDate?: string; amount: number } = { amount: 5 };
    expect(withoutUnchangedDate(other, leg("2026-01-12"))).toBe(other);
  });
});

describe("transferDateMove", () => {
  const tomorrow = addDaysYMD(todayYMD(), 1);

  it("moves nothing without a date, whatever the legs hold", () => {
    expect(
      transferDateMove([leg("2026-01-10"), leg("2026-01-12")], undefined),
    ).toEqual({ dateChanged: false, anyFuture: false });
  });

  it("is a change when either leg holds another date", () => {
    const legs = [leg("2026-01-10"), leg("2026-01-12")];
    expect(transferDateMove(legs, "2026-01-10").dateChanged).toBe(true);
    expect(transferDateMove(legs, "2026-01-12").dateChanged).toBe(true);
    expect(
      transferDateMove([leg("2026-01-10"), leg("2026-01-10")], "2026-01-10")
        .dateChanged,
    ).toBe(false);
  });

  it("sees a future date on either leg and on the date asked for", () => {
    const past = leg("2026-01-10");
    expect(transferDateMove([leg(tomorrow), past], undefined).anyFuture).toBe(
      true,
    );
    expect(transferDateMove([past, leg(tomorrow)], undefined).anyFuture).toBe(
      true,
    );
    expect(transferDateMove([past, past], tomorrow).anyFuture).toBe(true);
    expect(transferDateMove([past, past], todayYMD()).anyFuture).toBe(false);
  });
});

describe("readSplitLegDates", () => {
  const parent = { id: "split-1", transactionDate: "2026-01-10" };
  const managerWith = (lines: unknown[]) => {
    const find = jest.fn().mockResolvedValue(lines);
    return { find, m: { find } as unknown as EntityManager };
  };
  const line = (
    accountId: string,
    amount: string,
    transactionDate: string,
  ) => ({
    amount,
    linkedTransaction: { accountId, transactionDate },
  });
  const category = { amount: "-60.00000000", linkedTransaction: null };

  it("reads the transfer legs of a split with one dated apart from it", async () => {
    const { m } = managerWith([
      category,
      line("visa", "-100.00000000", "2026-01-12"),
      line("savings", "-50.00000000", "2026-01-10"),
    ]);
    expect(await readSplitLegDates(m, parent, "2026-01-10")).toEqual([
      { accountId: "visa", amount: -100, date: "2026-01-12" },
      { accountId: "savings", amount: -50, date: "2026-01-10" },
    ]);
  });

  it("reads none when every leg is on the split's date", async () => {
    const { m } = managerWith([
      category,
      line("visa", "-100.00000000", "2026-01-10"),
    ]);
    expect(await readSplitLegDates(m, parent, "2026-01-10")).toEqual([]);
  });

  it("reads none when the edit moves the split", async () => {
    const { m, find } = managerWith([]);
    expect(await readSplitLegDates(m, parent, "2026-01-11")).toEqual([]);
    expect(find).not.toHaveBeenCalled();
  });
});

describe("carrySplitLegDates", () => {
  const recorded: SplitLegDate[] = [
    { accountId: "visa", amount: -100, date: "2026-01-10" },
    { accountId: "visa", amount: -50, date: "2026-01-12" },
    { accountId: "savings", amount: -50, date: "2026-01-14" },
  ];
  const to = (transferAccountId: string | null, amount: number) => ({
    transferAccountId,
    amount,
  });
  const carried = (...lines: ReturnType<typeof to>[]) =>
    lines.map((_, index) => carrySplitLegDates(recorded, lines).get(index));

  it("matches each line by account and amount, whatever their order", () => {
    expect(carried(to(null, -60), to("savings", -50), to("visa", -50))).toEqual(
      [undefined, "2026-01-14", "2026-01-12"],
    );
  });

  it("gives an edited amount the leg its unedited sibling leaves", () => {
    expect(carried(to("visa", -120), to("visa", -50))).toEqual([
      "2026-01-10",
      "2026-01-12",
    ]);
  });

  it("uses each recorded leg once, and leaves an added line without a date", () => {
    expect(
      carried(to("savings", -50), to("savings", -50), to("cash", -5)),
    ).toEqual(["2026-01-14", undefined, undefined]);
  });
});
