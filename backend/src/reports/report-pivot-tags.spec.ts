import type { EntityManager } from "typeorm";
import type { Transaction } from "../transactions/entities/transaction.entity";
import { filtersByTag, withAllLineTags } from "./report-pivot-tags";

class Row {
  id = "";
  tags: unknown[] = [];
  splits?: Row[];
  get kind(): string {
    return "row";
  }
}

const row = (id: string, splits?: Row[]): Row =>
  Object.assign(new Row(), { id, tags: [{ id: "filtered" }], splits });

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

describe("withAllLineTags", () => {
  it("gives each transaction and split line every tag it has, as copies", async () => {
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

    const [first, second] = await withAllLineTags(
      manager,
      original as unknown as Transaction[],
    );

    expect(first.tags.map((t) => t.name)).toEqual([
      "Project:Trip A",
      "Vacation",
    ]);
    expect(first.splits[0].tags.map((t) => t.name)).toEqual(["Project:Trip B"]);
    expect(second.tags).toEqual([]);
    expect(second.splits).toBeUndefined();
    // The loaded entities are untouched, and the copies keep their class.
    expect(original[0].tags).toEqual([{ id: "filtered" }]);
    expect(split.tags).toEqual([{ id: "filtered" }]);
    expect((first as unknown as Row).kind).toBe("row");
    expect(query.mock.calls[0][1]).toEqual([["tx-1", "tx-2"]]);
    expect(query.mock.calls[1][1]).toEqual([["sp-1"]]);
  });

  it("reads nothing for no transactions, and no split tags without splits", async () => {
    const query = jest.fn().mockResolvedValue([]);
    const manager = { query } as unknown as EntityManager;
    expect(await withAllLineTags(manager, [])).toEqual([]);
    expect(query).not.toHaveBeenCalled();
    await withAllLineTags(manager, [row("tx-1")] as unknown as Transaction[]);
    expect(query).toHaveBeenCalledTimes(1);
  });
});
