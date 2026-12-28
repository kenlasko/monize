import { ConflictException } from "@nestjs/common";
import { EntityManager } from "typeorm";
import * as postingHistory from "../scheduled-transactions/scheduled-posting-history";
import { RemovedScheduleSnapshot } from "../scheduled-transactions/scheduled-posting-history";
import { ActionHistory } from "./entities/action-history.entity";
import {
  redoneScheduleDelete,
  undoScheduleDelete,
} from "./schedule-delete-undo";

// The restore itself is proved against PostgreSQL in
// test/integration/scheduled-delete-undo.integration.spec.ts; this holds which
// entries take it.
describe("undo of a schedule delete", () => {
  const removedSchedule = {
    schedule: { id: "st-1" },
    splits: [{ id: "sp-1" }],
    splitTags: [],
    overrides: [],
    payrollRules: [],
    payrollRulePeriods: [],
    linkedAccountIds: [],
  } satisfies RemovedScheduleSnapshot;

  const entry = (over: Partial<ActionHistory> = {}): ActionHistory =>
    ({
      id: "a-1",
      userId: "u-1",
      entityType: "scheduled_transaction",
      entityId: "st-1",
      action: "delete",
      beforeData: { id: "st-1", name: "Phone", removedSchedule },
      afterData: null,
      ...over,
    }) as ActionHistory;

  const managerWith = (rows: unknown[]): EntityManager =>
    ({ query: jest.fn().mockResolvedValue(rows) }) as unknown as EntityManager;

  afterEach(() => jest.restoreAllMocks());

  it("restores the snapshot under the entry's own user", async () => {
    const restore = jest
      .spyOn(postingHistory, "restoreRemovedSchedule")
      .mockResolvedValue(true);
    const manager = managerWith([]);

    await expect(undoScheduleDelete(entry(), manager)).resolves.toBe(true);

    expect(restore).toHaveBeenCalledWith(
      manager,
      "u-1",
      removedSchedule,
      expect.any(Function),
    );
    const refusal = restore.mock.calls[0][3]!();
    expect(refusal).toBeInstanceOf(ConflictException);
    expect(refusal.getResponse()).toMatchObject({
      errorCode: "SCHEDULE_DELETE_UNDO_REFERENCE_GONE",
    });
  });

  it.each([
    [
      "recorded before the delete kept its rows",
      { beforeData: { id: "st-1", name: "Phone" } },
    ],
    ["with no snapshot at all", { beforeData: null }],
    ["of an edit", { action: "update" }],
  ])("leaves an entry %s to the caller", async (_label, over) => {
    const restore = jest.spyOn(postingHistory, "restoreRemovedSchedule");
    await expect(
      undoScheduleDelete(
        entry(over as Partial<ActionHistory>),
        managerWith([]),
      ),
    ).resolves.toBe(false);
    expect(restore).not.toHaveBeenCalled();
  });

  it("reads the rows again before a delete is redone", async () => {
    const fresh = { ...removedSchedule, overrides: [{ id: "ov-new" }] };
    jest
      .spyOn(postingHistory, "snapshotDeletedSchedule")
      .mockResolvedValue(fresh);

    await expect(
      redoneScheduleDelete(entry(), managerWith([{ id: "st-1" }])),
    ).resolves.toEqual({
      id: "st-1",
      name: "Phone",
      removedSchedule: fresh,
    });
  });

  it.each([
    ["the schedule is already gone", {}, []],
    ["the entry is an edit", { action: "update" }, [{ id: "st-1" }]],
    ["the entry names no schedule", { entityId: null }, [{ id: "st-1" }]],
    ["it is another kind of entry", { entityType: "payee" }, [{ id: "st-1" }]],
  ])("keeps the entry as it is when %s", async (_label, over, rows) => {
    const snapshot = jest.spyOn(postingHistory, "snapshotDeletedSchedule");
    await expect(
      redoneScheduleDelete(
        entry(over as Partial<ActionHistory>),
        managerWith(rows),
      ),
    ).resolves.toBeNull();
    expect(snapshot).not.toHaveBeenCalled();
  });
});
