import { EntityManager } from "typeorm";
import { foreignKeysTo } from "../common/schema-references.test-helpers";
import {
  TAG_REFERENCES,
  findTagBlockers,
  findTagReferences,
  restoreTaxLinesRequiringTag,
  stripTagFromSchedules,
  taxLinesRequiringTag,
} from "./tag-references";

describe("TAG_REFERENCES", () => {
  const schemaReferences = foreignKeysTo("tags");
  const mapped = Object.keys(TAG_REFERENCES).sort();

  it("finds the references the schema is known to declare", () => {
    expect(schemaReferences).toEqual(
      expect.arrayContaining([
        "transaction_tags.tag_id",
        "security_tags.tag_id",
      ]),
    );
  });

  it("gives every foreign key to tags(id) a policy", () => {
    expect(schemaReferences.filter((ref) => !mapped.includes(ref))).toEqual([]);
  });

  it("names no column the schema does not reference tags from", () => {
    expect(mapped.filter((ref) => !schemaReferences.includes(ref))).toEqual([]);
  });
});

describe("findTagReferences", () => {
  function makeManager(counts: Record<string, number> = {}) {
    return {
      query: jest.fn((sql: string, _params?: unknown[]) => {
        const hit = Object.entries(counts).find(([needle]) =>
          sql.includes(needle),
        );
        return Promise.resolve([{ count: hit ? hit[1] : 0 }]);
      }),
    };
  }

  it("returns nothing for an unused tag", async () => {
    const m = makeManager();
    expect(
      await findTagReferences(m as unknown as EntityManager, "u", "t"),
    ).toEqual([]);
  });

  it("sums links and JSON ids per kind", async () => {
    const m = makeManager({
      "FROM transaction_tags": 2,
      "FROM transaction_split_tags": 1,
      "FROM scheduled_transaction_split_tags": 1,
      "FROM scheduled_transactions": 2,
      "FROM security_tags": 4,
      "FROM transaction_rules": 5,
      "FROM custom_reports": 6,
    });
    const found = await findTagReferences(
      m as unknown as EntityManager,
      "u",
      "t",
    );
    expect(found).toEqual(
      expect.arrayContaining([
        { kind: "transactions", count: 3 },
        { kind: "scheduledTransactions", count: 3 },
        { kind: "securities", count: 4 },
        { kind: "rules", count: 5 },
        { kind: "customReports", count: 6 },
      ]),
    );
    expect(found).toHaveLength(5);
  });

  it("scopes every query to the user and matches JSON ids by LIKE", async () => {
    const m = makeManager();
    await findTagReferences(m as unknown as EntityManager, "u", "t-1");
    for (const [, params = []] of m.query.mock.calls) {
      expect(params[0]).toBe("u");
      expect(String(params[1])).toContain("t-1");
    }
    expect(m.query).toHaveBeenCalledWith(
      expect.stringContaining("FROM custom_reports"),
      ["u", "%t-1%"],
    );
  });
});

describe("findTagBlockers", () => {
  const manager = (count: number) => ({
    query: jest.fn().mockResolvedValue([{ count }]),
  });

  it("counts only rules and saved reports, by the lowercase id", async () => {
    const m = manager(2);
    expect(
      await findTagBlockers(m as unknown as EntityManager, "u", "ABC"),
    ).toEqual([
      { kind: "rules", count: 2 },
      { kind: "customReports", count: 2 },
    ]);
    expect(m.query).toHaveBeenCalledTimes(2);
    expect(m.query).toHaveBeenCalledWith(
      expect.stringContaining("FROM custom_reports"),
      ["u", "%abc%"],
    );
  });

  it("returns nothing when no rule or report names the tag", async () => {
    expect(
      await findTagBlockers(manager(0) as unknown as EntityManager, "u", "t"),
    ).toEqual([]);
  });
});

describe("stripTagFromSchedules", () => {
  it("strips the lowercase id from the owner's schedules only", async () => {
    const m = { query: jest.fn().mockResolvedValue([]) };
    await stripTagFromSchedules(m as unknown as EntityManager, "u", "ABC-1");
    expect(m.query).toHaveBeenCalledWith(
      expect.stringContaining("SET tag_ids = tag_ids - $1::text"),
      ["abc-1", "u"],
    );
    expect(m.query.mock.calls[0][0]).toContain("WHERE user_id = $2");
  });
});

describe("findTagReferences with an uppercase id", () => {
  it("matches JSON by the lowercase id", async () => {
    const m = { query: jest.fn().mockResolvedValue([{ count: 0 }]) };
    await findTagReferences(m as unknown as EntityManager, "u", "ABC-1");
    expect(m.query).toHaveBeenCalledWith(
      expect.stringContaining("FROM custom_reports"),
      ["u", "%abc-1%"],
    );
  });
});

describe("the category tax form lines a deleted tag leaves (#3021)", () => {
  it("reads the owner's lines requiring the tag", async () => {
    const m = {
      query: jest
        .fn()
        .mockResolvedValue([
          { category_tax_line_id: "l1" },
          { category_tax_line_id: "l2" },
        ]),
    };
    await expect(
      taxLinesRequiringTag(m as unknown as EntityManager, "u", "t"),
    ).resolves.toEqual(["l1", "l2"]);
    expect(m.query.mock.calls[0][1]).toEqual(["u", "t"]);
  });

  it("requires the restored tag again of the owner's lines still there", async () => {
    const m = { query: jest.fn().mockResolvedValue([]) };
    await restoreTaxLinesRequiringTag(m as unknown as EntityManager, "u", "t", [
      "l1",
      7,
      "l2",
    ]);
    expect(m.query).toHaveBeenCalledWith(
      expect.stringContaining("FROM category_tax_lines l"),
      ["u", "t", ["l1", "l2"]],
    );
    expect(m.query.mock.calls[0][0]).toContain("ON CONFLICT DO NOTHING");
  });

  it("writes nothing for a snapshot from before #3021 or with no lines", async () => {
    const m = { query: jest.fn() };
    for (const ids of [undefined, [], "l1"]) {
      await restoreTaxLinesRequiringTag(
        m as unknown as EntityManager,
        "u",
        "t",
        ids,
      );
    }
    expect(m.query).not.toHaveBeenCalled();
  });
});
