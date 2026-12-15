import { EntityManager } from "typeorm";
import { Account } from "../accounts/entities/account.entity";
import { EmailReceiptParser } from "../email-receipts/entities/email-receipt-parser.entity";
import { ScheduledTransaction } from "../scheduled-transactions/entities/scheduled-transaction.entity";
import { Transaction } from "../transactions/entities/transaction.entity";
import { Warranty } from "../warranties/entities/warranty.entity";
import { foreignKeysTo } from "../common/schema-references.test-helpers";
import { PayeeAlias } from "./entities/payee-alias.entity";
import {
  PAYEE_REFERENCE_MOVES,
  countPayeeUsage,
  findPayeeReferences,
  reassignPayeeReferences,
} from "./payee-references";

/**
 * Proves a payee merge moves every row that points at the payee it deletes.
 *
 * Both merges (the Merge dialog and Auto-Merge) used to move transactions,
 * scheduled transactions and aliases and nothing else, so deleting the source
 * payee let `ON DELETE SET NULL` clear its warranties, email receipt parsers,
 * loan overpayment links and shared-expense people (#2026). The list of what to
 * move is now `PAYEE_REFERENCE_MOVES`; what is left to go wrong is a migration
 * adding a reference and not extending it, so that is checked here against the
 * schema rather than against a list somebody has to remember to update.
 */

describe("PAYEE_REFERENCE_MOVES", () => {
  const schemaReferences = foreignKeysTo("payees");
  const moved = Object.keys(PAYEE_REFERENCE_MOVES).sort();

  it("finds the references the schema is known to declare", () => {
    // A parser that matched nothing would pass both directions below vacuously.
    expect(schemaReferences).toEqual(
      expect.arrayContaining([
        "transactions.payee_id",
        "warranties.payee_id",
        "accounts.overpayment_payee_id",
      ]),
    );
  });

  it("moves every foreign key to payees(id) the schema declares", () => {
    const missing = schemaReferences.filter((ref) => !moved.includes(ref));
    expect(missing).toEqual([]);
  });

  it("names no column the schema does not reference payees from", () => {
    const stale = moved.filter((ref) => !schemaReferences.includes(ref));
    expect(stale).toEqual([]);
  });
});

describe("reassignPayeeReferences", () => {
  const userId = "user-1";
  const reassignment = {
    userId,
    sourcePayeeId: "source",
    target: { id: "target", name: "Costco" },
  };

  function makeManager() {
    return {
      update: jest.fn().mockResolvedValue({ affected: 2 }),
      query: jest.fn((sql: string) =>
        Promise.resolve(sql.startsWith("SELECT") ? [] : [[], 1]),
      ),
    };
  }

  it("points every reference at the target, scoped to the user", async () => {
    const m = makeManager();

    const result = await reassignPayeeReferences(
      m as unknown as EntityManager,
      reassignment,
    );

    expect(m.update).toHaveBeenCalledWith(
      Transaction,
      { payeeId: "source", userId },
      { payeeId: "target", payeeName: "Costco" },
    );
    expect(m.update).toHaveBeenCalledWith(
      ScheduledTransaction,
      { payeeId: "source", userId },
      { payeeId: "target", payeeName: "Costco" },
    );
    expect(m.update).toHaveBeenCalledWith(
      PayeeAlias,
      { payeeId: "source", userId },
      { payeeId: "target" },
    );
    expect(m.update).toHaveBeenCalledWith(
      Warranty,
      { payeeId: "source", userId },
      { payeeId: "target" },
    );
    expect(m.update).toHaveBeenCalledWith(
      EmailReceiptParser,
      { payeeId: "source", userId },
      { payeeId: "target", revision: expect.any(Function) },
    );
    expect(m.update).toHaveBeenCalledWith(
      Account,
      { overpaymentPayeeId: "source", userId },
      { overpaymentPayeeId: "target" },
    );
    for (const table of ["shared_people", "shared_postings"]) {
      expect(m.query).toHaveBeenCalledWith(
        `UPDATE ${table} SET payee_id = $1 WHERE user_id = $2 AND payee_id = $3`,
        ["target", userId, "source"],
      );
    }
    expect(Object.keys(result).sort()).toEqual(
      [...Object.keys(PAYEE_REFERENCE_MOVES), "json"].sort(),
    );
    expect(m.query).toHaveBeenCalledWith(
      expect.stringContaining("INSERT INTO category_tax_line_payees"),
      ["target", userId, "source"],
    );
    expect(m.query).toHaveBeenCalledWith(
      "DELETE FROM category_tax_line_payees WHERE user_id = $1 AND payee_id = $2",
      [userId, "source"],
    );
    expect(result["category_tax_line_payees.payee_id"]).toBe(1);
    expect(m.query).toHaveBeenCalledWith(
      "UPDATE retirement_plan_kinds SET payee_id = $1 WHERE user_id = $2 AND payee_id = $3",
      ["target", userId, "source"],
    );
    expect(result["retirement_plan_kinds.payee_id"]).toBe(1);
    expect(result.json).toEqual({ rules: 0, reports: 0 });
    expect(result["transactions.payee_id"]).toBe(2);
    expect(result["shared_people.payee_id"]).toBe(1);
  });

  it("bumps a moved receipt parser's revision so a stale edit is refused", async () => {
    const m = makeManager();

    await reassignPayeeReferences(m as unknown as EntityManager, reassignment);

    const parserCall = m.update.mock.calls.find(
      ([entity]) => entity === EmailReceiptParser,
    );
    expect(parserCall?.[2].revision()).toBe("revision + 1");
  });

  it("reports zero for a reference whose update affected nothing", async () => {
    const m = makeManager();
    m.update.mockResolvedValue({});

    const result = await reassignPayeeReferences(
      m as unknown as EntityManager,
      reassignment,
    );

    expect(result["transactions.payee_id"]).toBe(0);
  });
});

describe("findPayeeReferences and saved reports", () => {
  it("refuses a payee named only by a saved report's filters, by kind and count", async () => {
    const m = {
      query: jest.fn((sql: string) =>
        Promise.resolve(
          sql.startsWith("SELECT id FROM")
            ? []
            : [{ count: sql.includes("FROM custom_reports") ? 2 : 0 }],
        ),
      ),
    };
    expect(
      await findPayeeReferences(m as unknown as EntityManager, "u", "p-1"),
    ).toEqual([{ kind: "customReports", count: 2 }]);
    expect(m.query).toHaveBeenCalledWith(
      expect.stringContaining("lower(filters::text) LIKE $2"),
      ["u", "%p-1%"],
    );
  });

  it("counts the same references in the list as in the guard", async () => {
    const m = { query: jest.fn().mockResolvedValue([]) };
    await countPayeeUsage(m as unknown as EntityManager, "u");
    expect(
      m.query.mock.calls.some(([sql]) => sql.includes("FROM custom_reports")),
    ).toBe(true);
  });
});

describe("findPayeeReferences and category tax lines (#3044)", () => {
  it("refuses a payee a tax form line counts or leaves out, by kind and count", async () => {
    const m = {
      query: jest.fn((sql: string) =>
        Promise.resolve(
          sql.startsWith("SELECT id FROM")
            ? []
            : [
                {
                  count: sql.includes("FROM category_tax_line_payees") ? 3 : 0,
                },
              ],
        ),
      ),
    };
    expect(
      await findPayeeReferences(m as unknown as EntityManager, "u", "p-1"),
    ).toEqual([{ kind: "categoryTaxLines", count: 3 }]);
  });
});

describe("findPayeeReferences with an uppercase id", () => {
  it("matches rule JSON by the lowercase id", async () => {
    const m = { query: jest.fn().mockResolvedValue([{ count: 0 }]) };
    await findPayeeReferences(m as unknown as EntityManager, "u", "ABC-1");
    expect(m.query).toHaveBeenCalledWith(
      expect.stringContaining("FROM transaction_rules"),
      ["u", "%abc-1%"],
    );
  });
});

describe("findPayeeReferences and AI review proposals", () => {
  it("reads the proposal's payee path for a request still waiting, never its text", async () => {
    const m = { query: jest.fn().mockResolvedValue([{ count: 0 }]) };
    await findPayeeReferences(m as unknown as EntityManager, "u", "ABC");
    const sql = m.query.mock.calls
      .map(([s]) => s as string)
      .find((s) => s.includes("FROM ai_review_requests"));
    expect(sql).toContain("$.action.descriptor.payeeId");
    expect(sql).toContain("r.status IN ('pending', 'claimed', 'proposed')");
    expect(sql).toContain("r.expires_at > clock_timestamp()");
    expect(sql).not.toContain("proposal::text");
    expect(m.query).toHaveBeenCalledWith(sql, ["u", "abc"]);
  });
});
