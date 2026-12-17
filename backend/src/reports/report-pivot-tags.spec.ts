import type { EntityManager } from "typeorm";
import type { Transaction } from "../transactions/entities/transaction.entity";
import { filtersByTag, loadAllLineTags } from "./report-pivot-tags";

interface Row {
  id: string;
  tags: unknown[];
  splits?: Row[];
}

const row = (id: string, splits?: Row[]): Row => ({
  id,
  tags: [{ id: "filtered" }],
  splits,
});

describe("filtersByTag", () => {
  it("tells a tag or tag pattern condition from the others", () => {
    expect(filtersByTag([])).toBe(false);
    expect(
      filtersByTag([{ conditions: [{ field: "category", value: "c" }] }]),
    ).toBe(false);
    expect(
      filtersByTag([{ conditions: [{ field: "tag", value: ["t"] }] }]),
    ).toBe(true);
    expect(
      filtersByTag([
        { conditions: [] },
        { conditions: [{ field: "tagPattern", value: "" }] },
      ]),
    ).toBe(true);
  });
});

describe("loadAllLineTags", () => {
  it("indexes every tag of each transaction and split line, leaving the rows as loaded", async () => {
    const query = jest
      .fn()
      .mockResolvedValueOnce([
        { owner: "tx-1", id: "t-a", name: "Project:Trip A", color: null },
        { owner: "tx-1", id: "t-v", name: "Vacation", color: "#f00" },
      ])
      .mockResolvedValueOnce([
        { owner: "sp-1", id: "t-b", name: "Project:Trip B", color: null },
      ]);
    const manager = { query } as unknown as EntityManager;
    const split = row("sp-1");
    const original = [row("tx-1", [split]), row("tx-2")];

    const index = await loadAllLineTags(
      manager,
      original as unknown as Transaction[],
    );

    expect(index.byTransaction.get("tx-1")?.map((t) => t.name)).toEqual([
      "Project:Trip A",
      "Vacation",
    ]);
    expect(index.bySplit.get("sp-1")?.map((t) => t.name)).toEqual([
      "Project:Trip B",
    ]);
    expect(index.byTransaction.get("tx-2")).toBeUndefined();
    expect(original[0].tags).toEqual([{ id: "filtered" }]);
    expect(split.tags).toEqual([{ id: "filtered" }]);
    expect(query.mock.calls[0][1]).toEqual([["tx-1", "tx-2"]]);
    expect(query.mock.calls[1][1]).toEqual([["sp-1"]]);
  });

  it("reads nothing for no transactions, and no split tags without splits", async () => {
    const query = jest.fn().mockResolvedValue([]);
    const manager = { query } as unknown as EntityManager;
    const empty = await loadAllLineTags(manager, []);
    expect(empty.byTransaction.size).toBe(0);
    expect(query).not.toHaveBeenCalled();
    await loadAllLineTags(manager, [row("tx-1")] as unknown as Transaction[]);
    expect(query).toHaveBeenCalledTimes(1);
  });
});
