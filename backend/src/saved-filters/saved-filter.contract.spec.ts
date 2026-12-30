import { readdirSync, readFileSync } from "fs";
import { join } from "path";
import { compareMigrationFilenames } from "../common/db/migration-filename";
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
const migrations = join(database, "migrations");

const readSql = (file: string) => readFileSync(join(database, file), "utf8");

/** The surfaces the last `saved_filters_surface_check` in a file accepts. */
const acceptedSurfaces = (sql: string): string[] => {
  const checks = [
    ...sql.matchAll(
      /saved_filters_surface_check\s+CHECK \(surface IN \(([^)]*)\)\)/g,
    ),
  ];
  const last = checks[checks.length - 1]?.[1] ?? "";
  return [...last.matchAll(/'([^']+)'/g)].map((m) => m[1]).sort();
};

const API_SURFACES = [...SAVED_FILTER_SURFACES].sort();

describe("the pages the database accepts", () => {
  it("are the API's in schema.sql", () => {
    expect(acceptedSurfaces(readSql("schema.sql"))).toEqual(API_SURFACES);
  });

  // A page added later widens the check in a migration of its own, so a
  // migrated database accepts what the newest one says.
  it("are the API's in the newest migration that states them", () => {
    const stated = readdirSync(migrations)
      .filter((file) => /^\d{14}_.*\.sql$/.test(file))
      .sort(compareMigrationFilenames)
      .map((file) => acceptedSurfaces(readSql(join("migrations", file))))
      .filter((surfaces) => surfaces.length > 0);
    expect(stated[stated.length - 1]).toEqual(API_SURFACES);
  });
});

describe.each([
  ["schema.sql", "schema.sql"],
  ["the migration", "migrations/20261228230253_saved_filters.sql"],
])("saved_filters in %s", (_label, file) => {
  const sql = readSql(file);
  const table =
    /CREATE TABLE (?:IF NOT EXISTS )?saved_filters \(([\s\S]*?)\n\);/.exec(
      sql,
    )?.[1] ?? "";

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
