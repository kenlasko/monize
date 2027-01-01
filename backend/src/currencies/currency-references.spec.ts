import { readFileSync } from "fs";
import { join } from "path";
import { CURRENCY_REFERENCE_COLUMNS } from "./currency-reference-columns";

/**
 * Proves the two currency-reference functions consult every foreign key that
 * points at `currencies(code)`.
 *
 * That list has been wrong three times, in three places, for three reasons.
 * `CurrenciesService.isInUseGlobally` named only some of the referencing columns
 * -- `budgets.currency_code` and both `exchange_rates` columns were absent, so
 * it could call a live code dead and hand the caller a foreign-key violation.
 * The backup restore's cleanup named all of them but ran under the caller's RLS
 * scope, where the clauses looking for other users' rows could not see them, and
 * the `user_currency_preferences` cascade then deleted another user's
 * activation. And the backup export did not use the list at all: it selected
 * currencies by `created_by_user_id`, so a user whose accounts were denominated
 * in somebody else's custom currency exported the references without the
 * definition.
 *
 * All three now go through SQL functions -- `currency_code_in_use_globally`
 * (migration 136) for the global question, `currency_codes_referenced_by_user`
 * (migration 137) for the per-user one. What is left to go wrong is a migration
 * adding a reference and not extending them, so that is checked here against
 * the schema rather than against a list somebody has to remember to update.
 */

const SCHEMA_PATH = join(__dirname, "..", "..", "..", "database", "schema.sql");
const schema = readFileSync(SCHEMA_PATH, "utf8");

/** Schema text with `--` comments blanked, so documentation cannot match. */
const uncommented = schema
  .split("\n")
  .map((line) => line.replace(/--.*$/, ""))
  .join("\n");

interface CurrencyReference {
  table: string;
  column: string;
}

/** Every column with a foreign key to `currencies(code)`. */
function parseCurrencyReferences(sql: string): CurrencyReference[] {
  const references: CurrencyReference[] = [];
  const tableBlocks = sql.matchAll(
    /CREATE TABLE(?: IF NOT EXISTS)?\s+(\w+)\s*\(([\s\S]*?)\n\);/g,
  );
  for (const [, table, body] of tableBlocks) {
    for (const match of body.matchAll(
      /^\s*(\w+)\s+[A-Za-z0-9_() ,]*?REFERENCES\s+currencies\s*\(\s*code\s*\)/gim,
    )) {
      references.push({ table, column: match[1] });
    }
    for (const match of body.matchAll(
      /FOREIGN KEY\s*\((\w+)\)\s*REFERENCES\s+currencies\s*\(\s*code\s*\)/gi,
    )) {
      references.push({ table, column: match[1] });
    }
  }
  for (const match of sql.matchAll(
    /ALTER TABLE\s+(?:IF EXISTS\s+)?(\w+)\s+ADD CONSTRAINT\s+\w+\s+FOREIGN KEY\s*\((\w+)\)\s*REFERENCES\s+currencies\s*\(\s*code\s*\)/gi,
  )) {
    references.push({ table: match[1], column: match[2] });
  }
  return references;
}

/** A function's body, so the assertions read the SQL that actually ships. */
function functionBody(sql: string, name: string): string {
  const match = new RegExp(
    `CREATE OR REPLACE FUNCTION ${name}\\([\\s\\S]*?\\nAS \\$\\$([\\s\\S]*?)\\$\\$;`,
  ).exec(sql);
  if (!match) {
    throw new Error(`${name} not found in database/schema.sql`);
  }
  return match[1];
}

/** Referencing tables with no `user_id` column, exempt from the per-user answer. */
function tablesWithoutUserId(tables: string[]): string[] {
  return tables.filter((table) => {
    const block = new RegExp(
      `CREATE TABLE(?: IF NOT EXISTS)?\\s+${table}\\s*\\(([\\s\\S]*?)\\n\\);`,
    ).exec(schema);
    return block ? !/^\s*user_id\s/m.test(block[1]) : false;
  });
}

const references = parseCurrencyReferences(uncommented);
const body = functionBody(uncommented, "currency_code_in_use_globally");
const perUserBody = functionBody(
  uncommented,
  "currency_codes_referenced_by_user",
);
const perUserDataBody = functionBody(
  uncommented,
  "currency_codes_referenced_by_user_data",
);
const dataBody = functionBody(uncommented, "currency_code_referenced_by_data");
const minPlacesBody = functionBody(
  uncommented,
  "currency_min_decimal_places_in_use",
);
const othersBody = functionBody(
  uncommented,
  "currency_code_used_by_other_users",
);

/** Whether a function body reads `table` and compares `column` with `p_code`. */
const consults = (fnBody: string, table: string, column: string): boolean =>
  new RegExp(`FROM\\s+${table}\\b`, "i").test(fnBody) &&
  new RegExp(`\\b${column}\\s*=\\s*p_code`, "i").test(fnBody);

describe("currency global liveness", () => {
  // Every assertion below depends on the parser. A regex that stops matching
  // would leave them all vacuously true, so the parser is checked first.
  describe("schema parser", () => {
    it("finds the references it is meant to find", () => {
      const has = (table: string, column: string) =>
        references.some((r) => r.table === table && r.column === column);

      expect(has("accounts", "currency_code")).toBe(true);
      expect(has("user_currency_preferences", "currency_code")).toBe(true);
      expect(has("exchange_rates", "from_currency")).toBe(true);
      expect(has("exchange_rates", "to_currency")).toBe(true);
      // The two the old service-side query forgot.
      expect(has("budgets", "currency_code")).toBe(true);
      expect(has("user_preferences", "default_currency")).toBe(true);
    });

    it("finds more than a handful", () => {
      // A sanity floor for the parser, not a census: the completeness claim is
      // the next test's, which needs no count.
      expect(references.length).toBeGreaterThanOrEqual(8);
    });
  });

  it("consults every column that references currencies(code)", () => {
    const notConsulted = references.filter(
      ({ table, column }) =>
        !new RegExp(`FROM\\s+${table}\\b`, "i").test(body) ||
        !new RegExp(`\\b${column}\\s*=\\s*p_code`, "i").test(body),
    );

    // A reference the function does not consult means the code can be reported
    // as unreferenced while a row still holds it. For the cascading FK on
    // user_currency_preferences that deletes another user's data; for the rest
    // it aborts whatever statement was relying on the answer.
    expect(
      notConsulted.map(({ table, column }) => `${table}.${column}`),
    ).toEqual([]);
  });

  /**
   * The kind-change gate's question (INV-CRYPTO-001,
   * `docs/specs/crypto-accounts.md` decision 8): every reference except an
   * activation. Every creator holds their currency through a
   * `user_currency_preferences` row, so counting activations made a kind
   * immutable from birth; leaving out anything else lets a CRYPTO account's
   * currency turn FIAT under it.
   */
  describe("currency_code_referenced_by_data", () => {
    it("consults every column that references currencies(code) except activations", () => {
      const notConsulted = references
        .filter(({ table }) => table !== "user_currency_preferences")
        .filter(({ table, column }) => !consults(dataBody, table, column));

      expect(
        notConsulted.map(({ table, column }) => `${table}.${column}`),
      ).toEqual([]);
    });

    it("does not count an activation", () => {
      expect(dataBody).not.toMatch(/user_currency_preferences/i);
    });

    it("is its sibling's list less activations, so the two cannot drift apart", () => {
      const columnsOf = (fnBody: string) =>
        references
          .filter(({ table, column }) => consults(fnBody, table, column))
          .map(({ table, column }) => `${table}.${column}`)
          .sort();

      expect(columnsOf(dataBody)).toEqual(
        columnsOf(body).filter(
          (c) => c !== "user_currency_preferences.currency_code",
        ),
      );
    });

    it("is SECURITY DEFINER with a pinned search_path, not executable by PUBLIC", () => {
      const definition =
        /CREATE OR REPLACE FUNCTION currency_code_referenced_by_data\([\s\S]*?\nAS \$\$/.exec(
          uncommented,
        )![0];
      expect(definition).toMatch(/SECURITY DEFINER/);
      expect(definition).toMatch(/SET search_path = public, pg_temp/);
      expect(uncommented).toMatch(
        /REVOKE ALL ON FUNCTION currency_code_referenced_by_data\(VARCHAR\) FROM PUBLIC;/,
      );
    });

    it("is what the kind-change gate asks, not the sibling", () => {
      const currenciesService = readFileSync(
        join(__dirname, "currencies.service.ts"),
        "utf8",
      );
      expect(currenciesService).toContain("currency_code_referenced_by_data");
    });
  });

  /**
   * The first-price-symbol gate (M3): a coin's creator may price a coin only
   * they use. It must see every owned use of the code by another user --
   * activations included, since an adopter holds the coin before any account
   * -- and no global reference data, which is nobody's use.
   */
  describe("currency_code_used_by_other_users", () => {
    const columnsOf = (fnBody: string) =>
      references
        .filter(({ table, column }) => consults(fnBody, table, column))
        .map(({ table, column }) => `${table}.${column}`)
        .sort();

    it("consults every reference but global reference data, activations included", () => {
      // Tables with no owner of any kind: rates, coverage, the bond catalog.
      // The shared tables have none of their own but belong to a group's
      // owner and members, so they stay in.
      const global = new Set(
        tablesWithoutUserId([...new Set(references.map((r) => r.table))]),
      );
      global.delete("shared_groups");
      global.delete("shared_entries");
      expect(columnsOf(othersBody)).toEqual(
        references
          .filter(({ table }) => !global.has(table))
          .map(({ table, column }) => `${table}.${column}`)
          .sort(),
      );
      expect(columnsOf(othersBody)).toContain(
        "user_currency_preferences.currency_code",
      );
    });

    it("excludes the caller on every owned table it reads", () => {
      const ownedTables = [
        ...new Set(
          references
            .filter(({ table, column }) => consults(othersBody, table, column))
            .map(({ table }) => table),
        ),
      ].filter((table) => !tablesWithoutUserId([table]).length);
      for (const table of ownedTables) {
        const branch = new RegExp(
          `FROM\\s+${table}\\b[\\s\\S]*?(?=UNION ALL|\\)\\s*$)`,
        ).exec(othersBody)?.[0];
        expect([table, branch]).toEqual([
          table,
          expect.stringMatching(/user_id\s*<>\s*p_user_id/),
        ]);
      }
    });

    it("is SECURITY DEFINER with a pinned search_path, not executable by PUBLIC", () => {
      const definition =
        /CREATE OR REPLACE FUNCTION currency_code_used_by_other_users\([\s\S]*?\nAS \$\$/.exec(
          uncommented,
        )![0];
      expect(definition).toMatch(/SECURITY DEFINER/);
      expect(definition).toMatch(/SET search_path = public, pg_temp/);
      expect(uncommented).toMatch(
        /REVOKE ALL ON FUNCTION currency_code_used_by_other_users\(VARCHAR, uuid\) FROM PUBLIC;/,
      );
    });

    it("is what the first-price-symbol gate asks", () => {
      const currenciesService = readFileSync(
        join(__dirname, "currencies.service.ts"),
        "utf8",
      );
      expect(currenciesService).toContain("currency_code_used_by_other_users");
    });
  });

  /**
   * The per-user companion (migration 137), which the backup export uses to
   * decide which currency definitions to include. Same list of referencing
   * columns, different question -- and the export used to answer it with
   * `created_by_user_id = $1`, so a user whose accounts were denominated in
   * somebody else's custom currency exported the references without the
   * definition and the restore invented the metadata.
   */
  describe("currency_codes_referenced_by_user", () => {
    it("consults every referencing column whose table has an owner", () => {
      const ownerless = new Set(
        tablesWithoutUserId([...new Set(references.map((r) => r.table))]),
      );
      const notConsulted = references
        .filter(({ table }) => !ownerless.has(table))
        // The activation row is the composite's own branch, not the data
        // function's -- see the derivation test below for why they differ.
        .filter(({ table }) => table !== "user_currency_preferences")
        .filter(
          ({ table, column }) =>
            !new RegExp(`FROM\\s+${table}\\b`, "i").test(perUserDataBody) ||
            !new RegExp(`SELECT\\s+${column}\\b`, "i").test(perUserDataBody),
        );

      // A missed column means two things at once: a currency the user's data
      // depends on is left out of their backup, and the restore guesses its
      // name, symbol and decimal places instead -- and the delete gate reports
      // the code as free, so the user's activation is removed while a row still
      // names it. `budgets.currency_code` was missing from the gate's own
      // spelling of this list, which is how the second half was found.
      expect(
        notConsulted.map(({ table, column }) => `${table}.${column}`),
      ).toEqual([]);
    });

    it("classifies direct ownership, group membership and global reference tables", () => {
      // Not an exception list: a referencing table with no `user_id` cannot
      // contribute to a per-user answer. Asserted so the rule stays visible if a
      // future table joins exchange_rates in that category.
      expect(
        tablesWithoutUserId([
          ...new Set(references.map((r) => r.table)),
        ]).sort(),
      ).toEqual([
        "bond_instruments",
        "bond_programs",
        "exchange_rate_coverage",
        "exchange_rates",
        "shared_entries",
        "shared_groups",
      ]);
      for (const table of [
        "exchange_rates",
        "exchange_rate_coverage",
        "bond_instruments",
        "bond_programs",
      ]) {
        expect(perUserDataBody).not.toMatch(
          new RegExp(`FROM\\s+${table}\\b`, "i"),
        );
        expect(perUserBody).not.toMatch(new RegExp(`FROM\\s+${table}\\b`, "i"));
      }
    });

    it("scopes every branch to the requested user", () => {
      const branches = perUserDataBody
        .split(/UNION/i)
        .map((b) => b.trim())
        .filter(Boolean);
      expect(branches.length).toBeGreaterThan(5);
      // A branch without the predicate would return every user's codes, so a
      // backup would carry currency rows the exporter has nothing to do with.
      for (const branch of branches) {
        if (/FROM shared_(groups|entries) WHERE/.test(branch)) {
          expect(branch).toMatch(/WHERE id IN|WHERE group_id IN/);
          expect(branch).toContain("g.owner_user_id = p_user_id");
          expect(branch).toContain(
            "m.group_id = g.id AND m.user_id = p_user_id AND m.revoked_at IS NULL",
          );
        } else expect(branch).toMatch(/WHERE user_id = p_user_id/);
      }
    });

    it("filters NULLs out of the per-user answer", () => {
      // Three of the columns are nullable. A NULL in the set turns a caller's
      // `NOT IN` into a silently empty answer, which is the kind of mistake that
      // reads as "nothing referenced" rather than as a bug.
      expect(perUserDataBody).toMatch(/WHERE code IS NOT NULL/i);
    });

    /**
     * The delete gate and the backup export ask *almost* the same question. The
     * export needs the user's activation row counted, so a currency activated
     * but not yet spent in still travels with the backup. The gate must not
     * count it: it runs before deleting that very row, so counting it would
     * report every visible currency as in use and no currency could ever be
     * deleted.
     *
     * Two questions, one list. The composite calls the data function rather than
     * repeating its branches -- repeating them is how the list reached three
     * spellings and two of them wrong.
     */
    it("derives the composite from the data function", () => {
      expect(perUserBody).toMatch(/currency_codes_referenced_by_user_data\(/);
      // The activation row is the composite's one extra branch.
      expect(perUserBody).toMatch(/FROM user_currency_preferences/);
      // And it must not re-list what the data function already covers.
      for (const table of ["accounts", "transactions", "budgets"]) {
        expect(perUserBody).not.toMatch(new RegExp(`FROM ${table}\\b`));
      }
    });

    it("is the predicate the delete gate uses", () => {
      const currenciesService = readFileSync(
        join(__dirname, "currencies.service.ts"),
        "utf8",
      );
      // `isInUse` guards a destructive action with "does your data still need
      // this code". Spelling the tables out there is what left `budgets` off.
      expect(currenciesService).toContain(
        "currency_codes_referenced_by_user_data(",
      );
      const spelledOut =
        /FROM accounts WHERE currency_code[\s\S]{0,600}?FROM scheduled_transactions/.test(
          currenciesService,
        );
      expect(spelledOut).toBe(false);
    });

    it("is SECURITY INVOKER", () => {
      for (const name of [
        "currency_codes_referenced_by_user",
        "currency_codes_referenced_by_user_data",
      ]) {
        const definition = new RegExp(
          `CREATE OR REPLACE FUNCTION ${name}\\(p_user_id[\\s\\S]*?\\nAS \\$\\$`,
        ).exec(uncommented)![0];
        // The caller's own policies are meant to scope these; a definer function
        // would hand back other tenants' codes.
        expect(definition).not.toMatch(/SECURITY DEFINER/);
      }
    });
  });

  /**
   * The decimal-places lowering gate's question (INV-MONEY-001): the fewest
   * places every stored amount in the currency fits, across every user. It reads
   * amount columns rather than reference columns, so it is held to the
   * referencing tables that carry amounts in the code -- an account, a
   * transaction, a scheduled transaction -- and to the currency columns it
   * compares, which must be ones `CURRENCY_REFERENCE_COLUMNS` lists.
   */
  describe("currency_min_decimal_places_in_use", () => {
    /** Referencing tables with amounts in the code, and the amount columns read. */
    const SCANNED: Readonly<Record<string, readonly string[]>> = {
      accounts: [
        "opening_balance",
        "current_balance",
        "credit_limit",
        "low_balance_threshold",
        "high_balance_threshold",
      ],
      // Stored in its account's currency, reached through the account.
      account_statements: ["statement_balance"],
      transactions: ["amount", "original_amount"],
      transaction_splits: ["amount"],
      scheduled_transactions: ["amount", "original_amount"],
      scheduled_transaction_splits: ["amount"],
      scheduled_transaction_overrides: ["amount"],
      // Stored in its plan's currency, reached through the plan's limit.
      retirement_plan_limit_years: ["amount"],
    };

    /** A table's CREATE TABLE body in schema.sql. */
    const tableBody = (table: string): string => {
      const match = new RegExp(
        `CREATE TABLE(?: IF NOT EXISTS)?\\s+${table}\\s*\\(([\\s\\S]*?)\\n\\);`,
      ).exec(uncommented);
      if (!match) throw new Error(`${table} not found in database/schema.sql`);
      return match[1];
    };

    it("reads every amount column it is meant to, and each is a NUMERIC(24, 8) column", () => {
      for (const [table, columns] of Object.entries(SCANNED)) {
        expect(minPlacesBody).toMatch(new RegExp(`\\b${table}\\b`));
        for (const column of columns) {
          expect(tableBody(table)).toMatch(
            new RegExp(`^\\s*${column}\\s+NUMERIC\\(\\s*24,\\s*8\\)`, "m"),
          );
          // Accounts' columns come through the VALUES list as `a.<column>`.
          expect(minPlacesBody).toMatch(new RegExp(`\\b[a-z]+\\.${column}\\b`));
        }
      }
    });

    it("reads every referencing table that carries amounts, and only currency columns the list names", () => {
      const roots = [
        "accounts",
        "transactions",
        "scheduled_transactions",
        "retirement_plans",
      ];
      for (const table of roots) {
        // A referencing table the function omits would leave its rows unseen.
        expect(Object.keys(CURRENCY_REFERENCE_COLUMNS)).toContain(table);
        expect(minPlacesBody).toMatch(
          new RegExp(`(?:FROM|JOIN)\\s+${table}\\b`, "i"),
        );
      }
      // Every `<alias>.<currency column> = p_code` comparison names a column that
      // CURRENCY_REFERENCE_COLUMNS lists for one of the referencing tables.
      const listed = new Set(Object.values(CURRENCY_REFERENCE_COLUMNS).flat());
      const compared = [
        ...minPlacesBody.matchAll(/\b\w+\.(\w+)\s*=\s*p_code/gi),
      ].map((m) => m[1]);
      expect(compared.length).toBeGreaterThan(0);
      for (const column of compared) expect(listed).toContain(column);
      // And the original-currency columns are consulted for the original amounts.
      for (const table of ["transactions", "scheduled_transactions"]) {
        expect(CURRENCY_REFERENCE_COLUMNS[table]).toContain(
          "original_currency_code",
        );
      }
      expect(minPlacesBody).toMatch(/original_currency_code\s*=\s*p_code/i);
    });

    it("is SECURITY DEFINER with a pinned search_path, not executable by PUBLIC", () => {
      const definition =
        /CREATE OR REPLACE FUNCTION currency_min_decimal_places_in_use\([\s\S]*?\nAS \$\$/.exec(
          uncommented,
        )![0];
      expect(definition).toMatch(/SECURITY DEFINER/);
      expect(definition).toMatch(/SET search_path = public, pg_temp/);
      expect(uncommented).toMatch(
        /REVOKE ALL ON FUNCTION currency_min_decimal_places_in_use\(VARCHAR\) FROM PUBLIC;/,
      );
    });

    it("is what the lowering gate asks, not a scan under the caller's RLS", () => {
      const currenciesService = readFileSync(
        join(__dirname, "currencies.service.ts"),
        "utf8",
      );
      expect(currenciesService).toContain("currency_min_decimal_places_in_use");
      expect(currenciesService).not.toMatch(/FROM transaction_splits/);
    });
  });

  it("is SECURITY DEFINER with a pinned search_path", () => {
    const definition =
      /CREATE OR REPLACE FUNCTION currency_code_in_use_globally\([\s\S]*?\nAS \$\$/.exec(
        uncommented,
      )![0];
    // SECURITY DEFINER is the whole point: as an invoker function it would be
    // filtered by the caller's RLS policies and answer the wrong question.
    expect(definition).toMatch(/SECURITY DEFINER/);
    // A definer function without a pinned search_path can be redirected at
    // objects the caller controls.
    expect(definition).toMatch(/SET search_path = public, pg_temp/);
  });

  it("is not executable by PUBLIC", () => {
    expect(uncommented).toMatch(
      /REVOKE ALL ON FUNCTION currency_code_in_use_globally\(VARCHAR\) FROM PUBLIC;/,
    );
  });

  it("declares only the known, reviewed SECURITY DEFINER functions", () => {
    // The RLS design relies on invoker functions everywhere else; a definer
    // function bypasses the caller's policies, so each one is a privilege
    // decision that needs its own review -- this list is that review. A new
    // definer function must be added here deliberately, not noticed later.
    // Counted over function definitions only -- COMMENT ON bodies are string
    // literals that survive comment stripping and mention the attribute in prose.
    // Up to the body's opening quote, whatever its tag: stopping only at `$$` runs
    // a `$fn$` function into the next one, which then hides behind its name.
    const definitions =
      uncommented.match(/CREATE (?:OR REPLACE )?FUNCTION[\s\S]*?\$\w*\$/g) ??
      [];
    expect(definitions).toHaveLength(
      (uncommented.match(/CREATE (?:OR REPLACE )?FUNCTION/g) ?? []).length,
    );
    const definers = definitions.filter((d) => /SECURITY DEFINER/.test(d));
    const names = definers.map((d) => /FUNCTION\s+(\w+)/.exec(d)?.[1]).sort();
    expect(names).toEqual([
      // The Transfer category FIT backstop (INV-CATEGORY-001): it reads a
      // category's type and its owner under RLS, which the caller's scope would
      // hide, and takes the per-owner advisory lock; one uuid and one table name
      // in, nothing out, raising only when the category is a Transfer category.
      "assert_category_fits_category_row",
      // The same backstop for an investment transaction's categories
      // (INV-CHARGE-004, docs/specs/investment-charges.md section 8): it reads a
      // category's type and its owner, which the caller's scope would hide, and
      // takes the per-owner advisory lock shared; one uuid, the required type
      // and a table name in, nothing out, raising only on another type.
      "assert_category_has_type",
      // The deferred check that an investment transaction's commission is the
      // sum of its charge lines (INV-CHARGE-001): a constraint trigger function
      // reading one row and its lines as the table owner, so a writer under any
      // scope is held to it; it writes nothing and raises only on a mismatch.
      "assert_investment_commission_is_charge_sum",
      // The deleted-transactions audit capture (#777): a BEFORE DELETE trigger
      // writing the removed row's record as the table owner, so a cross-owner
      // transfer delete under the system context is captured for the leg's own
      // owner; it writes only from OLD and two GUCs, and is skipped only by the
      // local app.skip_delete_audit (docs/specs/deleted-transactions-audit.md).
      "capture_deleted_transaction",
      // The categories triggers (INV-CATEGORY-003): the type mirror of the legacy
      // flag and a child's type from its parent, and the subtree cascade of a
      // type change. They read and write the owner's own categories, and run as
      // the table owner so the cascade and the parent read are not hidden by the
      // caller's scope.
      "categories_cascade_type",
      "categories_sync_type",
      // Whether an investment charge line, or a distribution as its income
      // category, holds a category, for the type-change gate (INV-CHARGE-004);
      // one uuid in, one boolean out, EXECUTE revoked from PUBLIC and granted to
      // the runtime role, the shape of category_held_by_category_row below.
      "category_held_as_investment_charge",
      "category_held_as_investment_income",
      // Whether a category row or a setting that takes only an Income or Expense
      // category holds a category, for the type-change gate; one uuid in, one
      // boolean out, EXECUTE revoked from PUBLIC and granted to the runtime role.
      "category_held_by_category_row",
      // Shared access helpers reviewed in docs/specs/shared-expenses-security.md.
      "check_attachment_pair_parent",
      // The global currency-liveness answer, evaluated across every tenant.
      "currency_code_in_use_globally",
      // Its sibling without activations, for the currency kind-change gate
      // (INV-CRYPTO-001); same shape, one VARCHAR in, one boolean out.
      "currency_code_referenced_by_data",
      // Whether any user other than the caller activates or holds a code, for
      // the first-price-symbol gate (INV-CRYPTO-001, the M3 audit finding);
      // one VARCHAR and one uuid in, one boolean out, evaluated across every
      // tenant so a coin's creator cannot price other users' holdings.
      "currency_code_used_by_other_users",
      // The fewest decimal places every user's stored amounts in a currency fit,
      // for the decimal-places lowering gate (INV-MONEY-001); one VARCHAR in,
      // one smallint out, evaluated across every tenant.
      "currency_min_decimal_places_in_use",
      // Whether a grant's account belongs to the delegation's owner, for the
      // account_delegate_grants WITH CHECK: the policy cannot read accounts
      // under RLS (the accounts policy reads the grants -- a policy cycle). One
      // boolean about two ids the caller supplies (A26-M06).
      "delegation_grant_account_is_owners",
      // The closed budget months to recalculate (INV-BUDGET-009): inserts one mark
      // per (owner, month) a ledger change touched, only where that owner has a
      // budget period. The owner is not always the caller (a cross-owner
      // transfer), so neither the period read nor the insert may run under the
      // caller's scope. Ids and months in, nothing out, EXECUTE revoked from
      // PUBLIC: only the four trigger functions below call it.
      "mark_budget_ledger_changes",
      // Its statement triggers, one per ledger table: each works out the owners
      // and months from the changed rows (and a line's parent or a transfer's
      // linked leg, which the caller's scope could hide) and calls the function
      // above. They write nothing else.
      "mark_budget_months_of_charges",
      "mark_budget_months_of_investments",
      "mark_budget_months_of_splits",
      "mark_budget_months_of_transactions",
      // The audit's AFTER INSERT sibling: marks the newest unrestored record of
      // the re-inserted row's own id and owner restored (an undo); it updates
      // only restored_at, scoped by NEW.user_id.
      "mark_deleted_transaction_restored",
      // Records an attachment-blob tombstone as the table owner, so the deletion
      // is captured under RLS whichever tenant's DELETE fired the trigger
      // (migration 140).
      "record_attachment_blob_tombstone",
      // The FIT backstop's trigger functions: they call the helper above for the
      // row's category (an override's, only when its schedule is not a transfer).
      "refuse_transfer_category_on_category_row",
      "refuse_transfer_category_on_override",
      // The investment type backstop's trigger functions (INV-CHARGE-004): they
      // call assert_category_has_type for a line's category and a distribution's
      // income category, with the one type each takes.
      "require_expense_category_on_investment_charge",
      "require_income_category_on_investment_income",
      // The same for a scheduled distribution's income category, whose column
      // is investment_income_category_id on both schedule tables
      // (docs/specs/investment-charges.md 2.4).
      "require_income_category_on_scheduled_investment",
      "shared_document_group",
      "shared_entry_writable",
      "shared_group_role",
      "shared_group_writable",
      "shared_invitation_allows",
      "shared_pending_notifications",
      "shared_validate_entry_allocations",
    ]);
    // Every definer function pins its search_path: without it, a definer can be
    // redirected at objects the caller controls -- the escalation this allowlist
    // exists to keep reviewed.
    for (const d of definers) {
      expect(d).toMatch(/SET search_path = /);
    }
  });

  /**
   * The one caller that cannot ask the database: the support backup rewrites
   * currency codes in an in-memory export, after the rows have left Postgres, so
   * it needs the list in TypeScript. Which makes it the fourth place this list
   * could drift -- hence this.
   */
  it("keeps CURRENCY_REFERENCE_COLUMNS identical to the schema", () => {
    const fromSchema = references
      .map(({ table, column }) => `${table}.${column}`)
      .sort();
    const fromCode = Object.entries(CURRENCY_REFERENCE_COLUMNS)
      .flatMap(([table, columns]) => columns.map((c) => `${table}.${c}`))
      .sort();

    // Both directions: a missing entry leaves a real reference un-rewritten (the
    // pseudonymised code and the row pointing at it disagree, and the artifact
    // will not restore), and a stale entry names a column that no longer exists.
    expect(fromCode).toEqual(fromSchema);
  });

  it("is the predicate both callers use", () => {
    const currenciesService = readFileSync(
      join(__dirname, "currencies.service.ts"),
      "utf8",
    );
    // The restore's teardown, which is where the delete this predicate guards
    // lives -- issue #1092 moved it out of `backup.service.ts`, then it moved
    // again into `restore-wipe.ts`, and a guard left pointed at the old file
    // would have gone on passing with nothing to find.
    const backupService = readFileSync(
      join(__dirname, "..", "backup", "restore-wipe.ts"),
      "utf8",
    );
    // Re-deriving the predicate at either call site is how it drifted the first
    // two times.
    expect(currenciesService).toContain("currency_code_in_use_globally");
    expect(backupService).toContain("currency_code_in_use_globally");
    for (const [name, source] of [
      ["currencies.service.ts", currenciesService],
      ["restore-wipe.ts", backupService],
    ] as const) {
      const spelledOut = /FROM exchange_rates[\s\S]{0,400}?FROM budgets/.test(
        source,
      );
      expect({ file: name, spelledOut }).toEqual({
        file: name,
        spelledOut: false,
      });
    }
  });
});
