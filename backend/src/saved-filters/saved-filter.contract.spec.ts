import { readFileSync } from "fs";
import { join } from "path";
import { SAVED_FILTER_NAME_UNIQUE_INDEX } from "./entities/saved-filter.entity";
import {
  SAVED_FILTER_NAME_MAX_LENGTH,
  SAVED_FILTER_SURFACES,
} from "./saved-filter.types";

/**
 * What the module states about its table, against the table: a page known to
 * one and not the other is a save the database refuses with a 500, and a
 * renamed index turns the 409 on a taken name into one.
 */
const database = join(__dirname, "..", "..", "..", "database");

describe.each([
  ["schema.sql", "schema.sql"],
  ["the migration", "migrations/20261228230253_saved_filters.sql"],
])("saved_filters in %s", (_label, file) => {
  const sql = readFileSync(join(database, file), "utf8");
  const table =
    /CREATE TABLE (?:IF NOT EXISTS )?saved_filters \(([\s\S]*?)\n\);/.exec(
      sql,
    )?.[1] ?? "";

  it("accepts exactly the pages the API accepts", () => {
    const check =
      /saved_filters_surface_check CHECK \(surface IN \(([^)]*)\)\)/.exec(
        table,
      )?.[1] ?? "";
    expect([...check.matchAll(/'([^']+)'/g)].map((m) => m[1]).sort()).toEqual(
      [...SAVED_FILTER_SURFACES].sort(),
    );
  });

  it("is as wide as the longest name the API accepts", () => {
    expect(table).toMatch(
      new RegExp(`\\bname VARCHAR\\(${SAVED_FILTER_NAME_MAX_LENGTH}\\)`),
    );
  });

  it("holds the name unique per person and page, ignoring case", () => {
    expect(sql.replace(/\s+/g, " ")).toMatch(
      new RegExp(
        `CREATE UNIQUE INDEX (IF NOT EXISTS )?${SAVED_FILTER_NAME_UNIQUE_INDEX} ` +
          String.raw`ON saved_filters \(user_id, surface, lower\(name\)\);`,
      ),
    );
  });
});
