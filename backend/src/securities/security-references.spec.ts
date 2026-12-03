import { EntityManager } from "typeorm";
import { foreignKeysTo } from "../common/schema-references.test-helpers";
import {
  SECURITY_REFERENCES,
  findSecurityReferences,
} from "./security-references";

describe("SECURITY_REFERENCES", () => {
  const schemaReferences = foreignKeysTo("securities");
  const mapped = Object.keys(SECURITY_REFERENCES).sort();

  it("finds the references the schema is known to declare", () => {
    expect(schemaReferences).toEqual(
      expect.arrayContaining([
        "holdings.security_id",
        "investment_transactions.security_id",
        "security_prices.security_id",
      ]),
    );
  });

  it("gives every foreign key to securities(id) a policy", () => {
    expect(schemaReferences.filter((ref) => !mapped.includes(ref))).toEqual([]);
  });

  it("names no column the schema does not reference securities from", () => {
    expect(mapped.filter((ref) => !schemaReferences.includes(ref))).toEqual([]);
  });

  it("counts every refuse entry: by its own sql or by a named special case", () => {
    const uncounted = Object.entries(SECURITY_REFERENCES).filter(
      ([, ref]) => ref.policy === "refuse" && !("sql" in ref),
    );
    expect(uncounted.map(([column]) => column)).toEqual([]);
  });
});

describe("findSecurityReferences", () => {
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

  it("returns nothing for an unused security", async () => {
    const m = makeManager();
    expect(
      await findSecurityReferences(m as unknown as EntityManager, "u", "s"),
    ).toEqual([]);
  });

  it("counts every refuse column once, scoped to the user", async () => {
    const m = makeManager();
    await findSecurityReferences(m as unknown as EntityManager, "u", "s");
    // The refuse columns plus the override and AI review proposal JSON entries.
    expect(m.query).toHaveBeenCalledTimes(
      Object.values(SECURITY_REFERENCES).filter((r) => r.policy === "refuse")
        .length + 2,
    );
    for (const [, params] of m.query.mock.calls) {
      expect(params).toEqual(["u", "s"]);
    }
  });

  it("counts only a nonzero holding", async () => {
    const m = makeManager();
    await findSecurityReferences(m as unknown as EntityManager, "u", "s");
    const sql = m.query.mock.calls
      .map(([s]) => s as string)
      .find((s) => s.includes("FROM holdings"));
    expect(sql).toContain("ABS(h.quantity) > 0.00000001");
  });

  it("merges schedule and scheduled-split rows into one kind", async () => {
    const m = makeManager({
      "FROM scheduled_transactions WHERE": 1,
      "FROM scheduled_transaction_splits s JOIN": 2,
      "FROM holdings": 4,
      "FROM investment_transactions": 5,
      "FROM gem_strategy_assets": 1,
      "FROM gem_strategy_signals": 9, // history: never counted
      "FROM security_documents": 3,
    });
    expect(
      await findSecurityReferences(m as unknown as EntityManager, "u", "s"),
    ).toEqual([
      { kind: "holdings", count: 4 },
      { kind: "investmentTransactions", count: 5 },
      { kind: "scheduledTransactions", count: 3 },
      { kind: "gemStrategies", count: 1 },
      { kind: "securityDocuments", count: 3 },
    ]);
  });

  it("refuses a security named only by an upcoming override's investment line", async () => {
    const m = makeManager({ "FROM scheduled_transaction_overrides": 1 });
    expect(
      await findSecurityReferences(m as unknown as EntityManager, "u", "S"),
    ).toEqual([{ kind: "scheduledTransactions", count: 1 }]);
    const sql = m.query.mock.calls
      .map(([s]) => s as string)
      .find((s) => s.includes("scheduled_transaction_overrides"));
    expect(sql).toContain("line->'investment'->>'securityId'");
    expect(sql).toContain("sto.original_date >= st.next_due_date");
    // An override that never posts its splits is not a reference.
    expect(sql).toContain("sto.is_split IS NOT FALSE");
    // A schedule the foreign-key entries already count is not counted again.
    expect(sql).toContain(
      "st.investment_security_id::text IS DISTINCT FROM $2",
    );
    expect(sql).toContain("FROM scheduled_transaction_splits sts");
    // JSON keeps ids lowercase.
    expect(m.query).toHaveBeenLastCalledWith(expect.any(String), ["u", "s"]);
  });
});

describe("findSecurityReferences and AI review proposals", () => {
  it("reads the proposal's security path for a request still waiting, never its text", async () => {
    const m = { query: jest.fn().mockResolvedValue([{ count: 0 }]) };
    await findSecurityReferences(m as unknown as EntityManager, "u", "ABC");
    const sql = m.query.mock.calls
      .map(([s]) => s as string)
      .find((s) => s.includes("FROM ai_review_requests"));
    expect(sql).toContain("$.action.descriptor.securityId");
    expect(sql).toContain("r.status IN ('pending', 'claimed', 'proposed')");
    expect(sql).toContain("r.expires_at > clock_timestamp()");
    expect(sql).not.toContain("proposal::text");
    expect(m.query).toHaveBeenCalledWith(sql, ["u", "abc"]);
  });
});
