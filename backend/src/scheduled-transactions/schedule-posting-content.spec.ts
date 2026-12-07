import { readFileSync } from "fs";
import { join } from "path";
import {
  OVERRIDE_TIMING_COLUMNS,
  SCHEDULE_TIMING_COLUMNS,
} from "./schedule-posting-content";

/** The column names of one `CREATE TABLE` in database/schema.sql. */
function columnsOf(table: string): string[] {
  const schema = readFileSync(
    join(__dirname, "../../../database/schema.sql"),
    "utf8",
  );
  const body = new RegExp(`CREATE TABLE ${table} \\(([\\s\\S]*?)\\n\\);`).exec(
    schema,
  );
  if (!body) throw new Error(`${table} not found in schema.sql`);
  return body[1]
    .split("\n")
    .map((line) => /^\s{4}([a-z_]+)\s+[A-Z]/.exec(line)?.[1])
    .filter((name): name is string => !!name && name !== "CONSTRAINT");
}

describe("schedule posting content (INV-RULE-001)", () => {
  // A listed name that is not a column would leave the real column counted as
  // content without anyone noticing; a column that changes what posts must
  // never be listed. Both lists are read against the schema.
  it.each([
    ["scheduled_transactions", SCHEDULE_TIMING_COLUMNS],
    ["scheduled_transaction_overrides", OVERRIDE_TIMING_COLUMNS],
  ])("lists only real columns of %s", (table, listed) => {
    const columns = columnsOf(table);
    expect(columns.length).toBeGreaterThan(5);
    expect(listed.filter((c) => !columns.includes(c))).toEqual([]);
  });

  it.each([
    [
      SCHEDULE_TIMING_COLUMNS,
      [
        "account_id",
        "payee_id",
        "payee_name",
        "category_id",
        "amount",
        "currency_code",
        "description",
        "is_split",
        "is_transfer",
        "transfer_account_id",
        "is_investment",
        "tag_ids",
      ],
    ],
    [
      OVERRIDE_TIMING_COLUMNS,
      ["amount", "category_id", "description", "is_split", "splits"],
    ],
  ])(
    "never treats what a posting is made from as timing",
    (listed, content) => {
      expect(
        content.filter((c) => (listed as readonly string[]).includes(c)),
      ).toEqual([]);
    },
  );
});
