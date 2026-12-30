import { readFileSync } from "fs";
import { join } from "path";
import { ALLOWED_COLUMNS } from "./action-history.service";
import { UNDO_JSONB_COLUMNS, undoInsertValue } from "./undo-jsonb-columns";

const schema = readFileSync(
  join(__dirname, "../../../database/schema.sql"),
  "utf8",
);

function jsonbColumnsOf(table: string): string[] {
  const body = new RegExp(
    `CREATE TABLE (?:IF NOT EXISTS )?${table} \\(\\n([\\s\\S]*?)\\n\\);`,
  ).exec(schema)?.[1];
  if (!body) throw new Error(`${table} not found in schema.sql`);
  return [...body.matchAll(/^\s+(\w+)\s+JSONB\b/gm)].map((match) => match[1]);
}

describe("UNDO_JSONB_COLUMNS", () => {
  it.each(Object.keys(ALLOWED_COLUMNS))(
    "names exactly the JSONB columns an undo writes to %s",
    (table) => {
      const replayed = jsonbColumnsOf(table).filter((column) =>
        ALLOWED_COLUMNS[table].has(column),
      );
      expect([...(UNDO_JSONB_COLUMNS[table] ?? [])].sort()).toEqual(
        replayed.sort(),
      );
    },
  );

  it("binds an array as JSON for a JSONB column only", () => {
    expect(undoInsertValue("scheduled_transactions", "tag_ids", [])).toBe("[]");
    expect(undoInsertValue("payees", "abbreviations", ["hd"])).toEqual(["hd"]);
    expect(undoInsertValue("securities", "asset_weightings", null)).toBeNull();
  });
});
