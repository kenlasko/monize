import { applyPayeeFilter, payeeFilterNarrows } from "./payee-filter";

describe("payee-filter", () => {
  const recorder = () => {
    const calls: Array<[string, Record<string, unknown>]> = [];
    const qb = {
      andWhere: (sql: string, params: Record<string, unknown>) => {
        calls.push([sql, params]);
        return qb;
      },
    };
    return { qb, calls };
  };

  it("keeps the named payees", () => {
    const { qb, calls } = recorder();
    applyPayeeFilter(qb as never, "transaction.payeeId", { payeeIds: ["p1"] });
    expect(calls).toEqual([
      [
        "transaction.payeeId = ANY(:payeeFilterInclude)",
        { payeeFilterInclude: ["p1"] },
      ],
    ]);
  });

  it("hides the excluded payees and keeps rows with no payee", () => {
    const { qb, calls } = recorder();
    applyPayeeFilter(
      qb as never,
      "t.payeeId",
      { excludePayeeIds: ["p1", "p2"] },
      "bf",
    );
    expect(calls).toEqual([
      [
        "(t.payeeId IS NULL OR t.payeeId <> ALL(:bfExclude))",
        { bfExclude: ["p1", "p2"] },
      ],
    ]);
  });

  it("adds nothing for an absent or empty filter", () => {
    const { qb, calls } = recorder();
    applyPayeeFilter(qb as never, "t.payeeId", undefined);
    applyPayeeFilter(qb as never, "t.payeeId", {
      payeeIds: [],
      excludePayeeIds: [],
    });
    expect(calls).toEqual([]);
  });

  it("narrows only when a list names a payee", () => {
    expect(payeeFilterNarrows(undefined)).toBe(false);
    expect(payeeFilterNarrows({ payeeIds: [], excludePayeeIds: [] })).toBe(
      false,
    );
    expect(payeeFilterNarrows({ payeeIds: ["p1"] })).toBe(true);
    expect(payeeFilterNarrows({ excludePayeeIds: ["p1"] })).toBe(true);
  });
});
