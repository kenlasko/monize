import { EntityManager } from "typeorm";
import { lastPaidDateOf, loadLastPaidDates } from "./last-paid-date";
import { createScopedDbMocks } from "../test-helpers/scoped-db-testing";

describe("loadLastPaidDates", () => {
  it("reads nothing for no schedules", async () => {
    const manager = createScopedDbMocks().manager;

    const result = await loadLastPaidDates(
      manager as unknown as EntityManager,
      [],
    );

    expect(result.size).toBe(0);
    expect(manager.query).not.toHaveBeenCalled();
  });

  it("keys the newest non-void posted date by schedule, parameterized", async () => {
    const manager = createScopedDbMocks().manager;
    manager.query.mockResolvedValue([
      { id: "st-1", last_paid: "2026-11-15" },
      { id: "st-2", last_paid: null },
    ]);

    const result = await loadLastPaidDates(
      manager as unknown as EntityManager,
      ["st-1", "st-2", "st-3"],
    );

    expect(result.get("st-1")).toEqual({ lastPaid: "2026-11-15" });
    expect(result.get("st-2")).toEqual({ lastPaid: null });
    expect(result.has("st-3")).toBe(false);
    const [sql, params] = manager.query.mock.calls[0];
    expect(sql).toContain("MAX(stp.posted_date)");
    expect(sql).toContain("IS DISTINCT FROM 'VOID'");
    expect(sql).toContain("ANY($1::uuid[])");
    expect(params).toEqual([["st-1", "st-2", "st-3"]]);
  });
});

describe("lastPaidDateOf", () => {
  it("uses the claim table's date when the schedule has claims", () => {
    expect(lastPaidDateOf({ lastPaid: "2026-11-15" }, "2026-11-20")).toBe(
      "2026-11-15",
    );
  });

  it("is null when every claim was voided, never the stored posting day", () => {
    expect(lastPaidDateOf({ lastPaid: null }, "2026-11-20")).toBeNull();
  });

  it("falls back to last_posted_date for a schedule with no claim rows", () => {
    expect(lastPaidDateOf(undefined, "2024-03-01")).toBe("2024-03-01");
  });

  it("is null for a schedule never paid", () => {
    expect(lastPaidDateOf(undefined, null)).toBeNull();
    expect(lastPaidDateOf(undefined, undefined)).toBeNull();
  });
});
