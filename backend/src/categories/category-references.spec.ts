import { EntityManager } from "typeorm";
import { foreignKeysTo } from "../common/schema-references.test-helpers";
import {
  CATEGORY_REFERENCES,
  findCategoryReferences,
} from "./category-references";

describe("CATEGORY_REFERENCES", () => {
  const schemaReferences = foreignKeysTo("categories");
  const mapped = Object.keys(CATEGORY_REFERENCES).sort();

  it("finds the references the schema is known to declare", () => {
    // A parser that matched nothing would pass both directions below vacuously.
    expect(schemaReferences).toEqual(
      expect.arrayContaining([
        "transactions.category_id",
        "accounts.principal_category_id",
        "payees.default_category_id",
      ]),
    );
  });

  it("gives every foreign key to categories(id) a policy", () => {
    expect(schemaReferences.filter((ref) => !mapped.includes(ref))).toEqual([]);
  });

  it("names no column the schema does not reference categories from", () => {
    expect(mapped.filter((ref) => !schemaReferences.includes(ref))).toEqual([]);
  });

  it("counts every refuse entry: by its own sql or by a named special case", () => {
    const uncounted = Object.entries(CATEGORY_REFERENCES).filter(
      ([, ref]) =>
        ref.policy === "refuse" && !("sql" in ref || "counted" in ref),
    );
    expect(uncounted.map(([column]) => column)).toEqual([]);
  });
});

describe("findCategoryReferences", () => {
  function makeManager(
    counts: Record<string, number> = {},
    loanIds: string[] = [],
  ) {
    return {
      query: jest.fn((sql: string, _params?: unknown[]) => {
        if (sql.startsWith("SELECT id FROM accounts")) {
          return Promise.resolve(loanIds.map((id) => ({ id })));
        }
        const hit = Object.entries(counts).find(([needle]) =>
          sql.includes(needle),
        );
        return Promise.resolve([{ count: hit ? hit[1] : 0 }]);
      }),
    };
  }

  it("returns nothing for an unused category", async () => {
    const m = makeManager();
    expect(
      await findCategoryReferences(m as unknown as EntityManager, "u", "c"),
    ).toEqual([]);
  });

  it("scopes every query to the user and the category", async () => {
    const m = makeManager();
    await findCategoryReferences(m as unknown as EntityManager, "u", "c");
    for (const [, params = []] of m.query.mock.calls) {
      expect(params[0]).toBe("u");
      expect(String(params[1])).toContain("c");
    }
  });

  it("sums transactions and splits into one kind and lists loan account ids", async () => {
    const m = makeManager(
      {
        "FROM transactions WHERE": 2,
        "FROM transaction_splits": 3,
        "FROM budget_categories": 1,
        "FROM transaction_rules": 4,
        "FROM custom_reports": 5,
        "FROM categories WHERE": 6,
        "FROM email_receipt_parsers": 1,
      },
      ["a1", "a2"],
    );
    const found = await findCategoryReferences(
      m as unknown as EntityManager,
      "u",
      "c",
    );
    expect(found).toEqual(
      expect.arrayContaining([
        { kind: "transactions", count: 5 },
        { kind: "budgetLines", count: 1 },
        { kind: "rules", count: 4 },
        { kind: "customReports", count: 5 },
        { kind: "emailReceiptParsers", count: 1 },
        { kind: "subcategories", count: 6 },
        { kind: "loanAccounts", count: 2, ids: ["a1", "a2"] },
      ]),
    );
    expect(found).toHaveLength(7);
  });

  it("matches the id inside rule JSON as a LIKE pattern", async () => {
    const m = makeManager();
    await findCategoryReferences(m as unknown as EntityManager, "u", "c-1");
    expect(m.query).toHaveBeenCalledWith(
      expect.stringContaining("FROM transaction_rules"),
      ["u", "%c-1%"],
    );
  });
});

describe("findCategoryReferences and receipt parser definitions", () => {
  it("counts a parser definition naming the category by the lowercase id", async () => {
    const m = {
      query: jest.fn((sql: string) =>
        Promise.resolve(
          sql.startsWith("SELECT id FROM accounts")
            ? []
            : [{ count: sql.includes("FROM email_receipt_parsers") ? 1 : 0 }],
        ),
      ),
    };
    expect(
      await findCategoryReferences(m as unknown as EntityManager, "u", "ABC"),
    ).toEqual([{ kind: "emailReceiptParsers", count: 1 }]);
    // Read from the named fields, never from the definition's text.
    const sql = m.query.mock.calls
      .map(([s]) => s as string)
      .find((s) => s.includes("FROM email_receipt_parsers"));
    expect(sql).toContain("$.categoryRules.categoryId");
    expect(sql).toContain("$.defaultCategoryId");
    expect(sql).toContain("$.shippingCategoryId");
    expect(sql).toContain("$.feesCategoryId");
    expect(sql).not.toContain("definition::text");
    expect(m.query).toHaveBeenCalledWith(sql, ["u", "abc"]);
  });
});

describe("findCategoryReferences with an uppercase id", () => {
  it("matches JSON by the lowercase id", async () => {
    const m = { query: jest.fn().mockResolvedValue([{ count: 0 }]) };
    await findCategoryReferences(m as unknown as EntityManager, "u", "ABC-1");
    expect(m.query).toHaveBeenCalledWith(
      expect.stringContaining("FROM transaction_rules"),
      ["u", "%abc-1%"],
    );
  });
});

describe("findCategoryReferences and AI review proposals", () => {
  it("reads the proposal's category paths for a request still waiting, never its text", async () => {
    const m = { query: jest.fn().mockResolvedValue([{ count: 0 }]) };
    await findCategoryReferences(m as unknown as EntityManager, "u", "ABC");
    const sql = m.query.mock.calls
      .map(([s]) => s as string)
      .find((s) => s.includes("FROM ai_review_requests"));
    expect(sql).toContain("$.action.descriptor.categoryId");
    expect(sql).toContain("$.action.descriptor.splits[*].categoryId");
    expect(sql).toContain("r.status IN ('pending', 'claimed', 'proposed')");
    expect(sql).toContain("r.expires_at > clock_timestamp()");
    expect(sql).not.toContain("proposal::text");
    expect(m.query).toHaveBeenCalledWith(sql, ["u", "abc"]);
  });
});
