import { readFileSync } from "fs";
import { join } from "path";

/**
 * A delegate's read arm admits no DELETE (docs/row-level-security-contract.md
 * section 5, migration 20261212144756).
 *
 * A policy that lets the delegate's own session read an owner's rows does it
 * with an arm through `account_delegates d` keyed on
 * `d.delegate_user_id = (SELECT app_real_user_id())`. In a FOR ALL policy that
 * arm is the USING of every command, and DELETE consults only USING, so the
 * delegate's session could delete what it may only read. WITH CHECK guards
 * INSERT and UPDATE; for DELETE the table needs a RESTRICTIVE
 * `<table>_owner_delete` policy admitting the owner's identity or the system
 * bypass alone.
 *
 * This reads `database/schema.sql` (migrations replay onto it as a no-op,
 * `scripts/verify-schema.sh`), so a new table given the read arm without the
 * delete policy fails here, with no database. The integration side is in
 * `backend/test/integration/rls-enforcement.integration.spec.ts` and
 * `category-tax-delegate-read.integration.spec.ts`.
 */

const SCHEMA_PATH = join(
  __dirname,
  "..",
  "..",
  "..",
  "..",
  "database",
  "schema.sql",
);

interface Policy {
  readonly name: string;
  readonly table: string;
  readonly body: string;
}

/** Every `CREATE POLICY` in the schema, comments stripped. */
export function parsePolicies(sql: string): Policy[] {
  const code = sql.replace(/--[^\n]*/g, "");
  const policies = [
    ...code.matchAll(/CREATE POLICY (\w+) ON (\w+)([\s\S]*?);/g),
  ].map(([, name, table, body]) => ({ name, table, body }));
  if (policies.length === 0) {
    throw new Error(
      "No CREATE POLICY found in database/schema.sql: the schema moved or " +
        "this parser broke, and the guard is checking nothing.",
    );
  }
  return policies;
}

/** The delegation read arm, in the USING half of a permissive policy. */
const DELEGATE_READ_ARM =
  /\bd\.delegate_user_id\s*=\s*\(SELECT app_real_user_id\(\)\)/;

export function tablesWithDelegateReadArm(policies: Policy[]): string[] {
  return [
    ...new Set(
      policies
        .filter(({ body }) => !/AS\s+RESTRICTIVE/i.test(body))
        .filter(({ body }) => {
          const using = body.split(/WITH\s+CHECK/i)[0];
          return DELEGATE_READ_ARM.test(using);
        })
        .map(({ table }) => table),
    ),
  ].sort();
}

/** The owner arm a restrictive delete policy must hold, and nothing wider. */
const OWNER_ONLY =
  /app_current_user_id\(\)[\s\S]*app_bypass_rls\(\)|app_bypass_rls\(\)[\s\S]*app_current_user_id\(\)/;

export function ownerDeleteProblems(policies: Policy[]): string[] {
  return tablesWithDelegateReadArm(policies).flatMap((table) => {
    const name = `${table}_owner_delete`;
    const policy = policies.find((p) => p.name === name && p.table === table);
    if (!policy) return [`${table}: no ${name} policy`];
    const problems: string[] = [];
    if (!/AS\s+RESTRICTIVE\s+FOR\s+DELETE/i.test(policy.body)) {
      problems.push(`${name}: not AS RESTRICTIVE FOR DELETE`);
    }
    if (!OWNER_ONLY.test(policy.body)) {
      problems.push(`${name}: does not admit the owner and the bypass`);
    }
    if (/app_real_user_id|account_delegate/.test(policy.body)) {
      problems.push(`${name}: admits a delegate`);
    }
    return problems;
  });
}

describe("a delegate's read arm admits no DELETE", () => {
  const policies = parsePolicies(readFileSync(SCHEMA_PATH, "utf8"));

  it("finds the tables that give a delegate's session a read arm", () => {
    // A snapshot, so a table gaining or losing the arm is a visible decision.
    expect(tablesWithDelegateReadArm(policies)).toEqual([
      "accounts",
      "categories",
      "category_groups",
      "category_tax_line_payees",
      "category_tax_line_tags",
      "category_tax_lines",
      "monthly_account_balances",
      "payees",
      "tags",
      "tax_form_lines",
      "tax_forms",
      "transaction_splits",
      "transaction_tags",
      "transactions",
    ]);
  });

  it("gives each of them an owner-only RESTRICTIVE delete policy", () => {
    expect(ownerDeleteProblems(policies)).toEqual([]);
  });

  describe("the scan", () => {
    const readArm = `CREATE POLICY t_isolation ON t
      USING (user_id = (SELECT app_current_user_id())
          OR EXISTS (SELECT 1 FROM account_delegates d
                     WHERE d.delegate_user_id = (SELECT app_real_user_id())))
      WITH CHECK (user_id = (SELECT app_current_user_id()));`;
    const ownerDelete = `CREATE POLICY t_owner_delete ON t
      AS RESTRICTIVE FOR DELETE
      USING (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()));`;

    it("flags a read arm with no delete policy", () => {
      expect(ownerDeleteProblems(parsePolicies(readArm))).toEqual([
        "t: no t_owner_delete policy",
      ]);
    });

    it("accepts the read arm beside its delete policy", () => {
      expect(
        ownerDeleteProblems(parsePolicies(`${readArm}\n${ownerDelete}`)),
      ).toEqual([]);
    });

    it("flags a permissive delete policy, which would widen rather than narrow", () => {
      const permissive = ownerDelete.replace("AS RESTRICTIVE ", "");
      expect(
        ownerDeleteProblems(parsePolicies(`${readArm}\n${permissive}`)),
      ).toEqual(["t_owner_delete: not AS RESTRICTIVE FOR DELETE"]);
    });

    it("flags a delete policy that still admits the delegate", () => {
      const wide = ownerDelete.replace(
        "OR (SELECT app_bypass_rls())",
        "OR (SELECT app_bypass_rls()) OR user_id = (SELECT app_real_user_id())",
      );
      expect(ownerDeleteProblems(parsePolicies(`${readArm}\n${wide}`))).toEqual(
        ["t_owner_delete: admits a delegate"],
      );
    });

    it("ignores a delegate arm keyed on the delegation row itself", () => {
      const grants = `CREATE POLICY g_isolation ON g
        USING (EXISTS (SELECT 1 FROM account_delegates ad
                       WHERE ad.delegate_user_id = (SELECT app_real_user_id())));`;
      expect(tablesWithDelegateReadArm(parsePolicies(grants))).toEqual([]);
    });

    it("ignores an arm that sits only in WITH CHECK", () => {
      const checkOnly = `CREATE POLICY c_isolation ON c
        USING (user_id = (SELECT app_current_user_id()))
        WITH CHECK (EXISTS (SELECT 1 FROM account_delegates d
                    WHERE d.delegate_user_id = (SELECT app_real_user_id())));`;
      expect(tablesWithDelegateReadArm(parsePolicies(checkOnly))).toEqual([]);
    });
  });
});
