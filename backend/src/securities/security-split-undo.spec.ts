import { SecuritySplit } from "./entities/security-split.entity";
import {
  restoreSplitHistory,
  snapshotSplitHistory,
  withCurrentSplitHistory,
} from "./security-split-undo";

/**
 * The undo record's copy of a split history. What the replays write is proven
 * against a real database
 * (`test/integration/security-splits.integration.spec.ts`); here, when they
 * write nothing.
 */
describe("security split undo", () => {
  const entry = {
    id: "split-1",
    splitDate: "2020-08-31",
    newShares: 4,
    oldShares: 1,
    source: "MANUAL",
  };
  const stored = { ...entry, userId: "user-1", securityId: "sec-1" };
  let find: jest.Mock;
  let insert: Record<string, jest.Mock>;
  let manager: any;

  beforeEach(() => {
    find = jest.fn().mockResolvedValue([stored]);
    insert = {
      insert: jest.fn().mockReturnThis(),
      into: jest.fn().mockReturnThis(),
      values: jest.fn().mockReturnThis(),
      orIgnore: jest.fn().mockReturnThis(),
      execute: jest.fn().mockResolvedValue(undefined),
    };
    manager = {
      getRepository: jest.fn(() => ({ find })),
      createQueryBuilder: jest.fn(() => insert),
      query: jest.fn().mockResolvedValue([{ id: "sec-1" }]),
    };
  });

  it("keeps what an entry says, not whose it is", async () => {
    expect(await snapshotSplitHistory(manager, "user-1", "sec-1")).toEqual([
      entry,
    ]);
    expect(find).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId: "user-1", securityId: "sec-1" },
      }),
    );
  });

  it("writes entries back for the acting user's security, whatever the snapshot names", async () => {
    await restoreSplitHistory(manager, "user-1", "sec-1", [
      { ...stored, userId: "stranger", securityId: "other" } as never,
    ]);

    expect(insert.into).toHaveBeenCalledWith(SecuritySplit);
    expect(insert.values).toHaveBeenCalledWith([stored]);
  });

  it.each([[undefined], [[]]])(
    "writes nothing for a record that holds %p",
    async (snapshot) => {
      await restoreSplitHistory(manager, "user-1", "sec-1", snapshot);
      expect(manager.createQueryBuilder).not.toHaveBeenCalled();
    },
  );

  describe("withCurrentSplitHistory", () => {
    const refresh = (snapshot: Record<string, any> | null) =>
      withCurrentSplitHistory(manager, "user-1", "sec-1", snapshot);

    it("replaces the recorded history with the one there now, under the security's lock", async () => {
      expect(await refresh({ symbol: "ACME", splitHistory: [] })).toEqual({
        symbol: "ACME",
        splitHistory: [entry],
      });
      expect(manager.query).toHaveBeenCalledWith(
        expect.stringContaining("FOR UPDATE"),
        ["sec-1", "user-1"],
      );
    });

    it("records that a history was emptied", async () => {
      find.mockResolvedValue([]);
      expect(await refresh({ symbol: "ACME", splitHistory: [entry] })).toEqual({
        symbol: "ACME",
        splitHistory: [],
      });
    });

    it("leaves the record alone when there is nothing to keep, or no security", async () => {
      expect(await refresh(null)).toBeNull();
      find.mockResolvedValue([]);
      expect(await refresh({ symbol: "ACME" })).toBeNull();
      manager.query.mockResolvedValue([]);
      expect(await refresh({ splitHistory: [entry] })).toBeNull();
    });
  });
});
