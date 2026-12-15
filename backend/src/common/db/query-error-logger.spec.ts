import { stripVTControlCharacters } from "util";
import { PARAMETERS_NOT_LOGGED, QueryErrorLogger } from "./query-error-logger";

/**
 * A restore's multi-row INSERT carries up to a thousand rows of someone's
 * financial data as parameters, and TypeORM's console logger writes a failed
 * query's parameters out in full (issue #3057 review). The marker keeps them
 * out of the log; every other statement keeps them, because one row is what
 * makes an ordinary failure diagnosable.
 */
describe("QueryErrorLogger", () => {
  let output: string[];
  let spies: jest.SpyInstance[];

  beforeEach(() => {
    output = [];
    // TypeORM highlights SQL with ANSI colours wherever the terminal supports
    // them (CI does, a local run usually does not), which splits the text
    // the assertions look for. Compared as plain text.
    const capture = (...args: unknown[]) => {
      output.push(stripVTControlCharacters(args.map(String).join(" ")));
    };
    spies = (["log", "info", "warn", "error"] as const).map((method) =>
      jest.spyOn(console, method).mockImplementation(capture),
    );
  });

  afterEach(() => {
    for (const spy of spies) spy.mockRestore();
  });

  const SECRET = "Payee-Groceries-memo-4242";

  it("logs a marked statement's failure without its parameters", () => {
    new QueryErrorLogger(["error"]).logQueryError(
      "duplicate key value violates unique constraint",
      `INSERT INTO "payees" ("id", "name") VALUES ($1, $2), ($3, $4) ${PARAMETERS_NOT_LOGGED}`,
      ["a", SECRET, "b", "Other"],
    );
    const logged = output.join("\n");
    expect(logged).toContain('INSERT INTO "payees"');
    expect(logged).toContain("duplicate key value");
    expect(logged).not.toContain(SECRET);
    expect(logged).not.toContain("PARAMETERS:");
  });

  it("logs every other statement's parameters as TypeORM always has", () => {
    new QueryErrorLogger(["error"]).logQueryError(
      "boom",
      'SELECT * FROM "payees" WHERE "name" = $1',
      [SECRET],
    );
    expect(output.join("\n")).toContain(SECRET);
  });

  it("keeps a slow marked statement's parameters out too", () => {
    new QueryErrorLogger("all").logQuerySlow(
      5000,
      `INSERT INTO "payees" ("name") VALUES ($1) ${PARAMETERS_NOT_LOGGED}`,
      [SECRET],
    );
    const logged = output.join("\n");
    expect(logged).toContain('INSERT INTO "payees"');
    expect(logged).not.toContain(SECRET);
  });
});
