import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { validateSync } from "class-validator";
import { IsAccountFilterIds } from "./is-account-filter-ids.validator";

const NIL = "00000000-0000-0000-0000-000000000000";
const V4 = "3f0c1a52-8d1b-4a6e-9c55-0a7b1c2d3e4f";

class Filter {
  @IsAccountFilterIds()
  accountIds: unknown;
}
const refused = (accountIds: unknown) =>
  validateSync(Object.assign(new Filter(), { accountIds })).length > 0;

describe("IsAccountFilterIds", () => {
  it("takes accounts and the id no account has, and nothing that is not a UUID", () => {
    expect(refused([V4])).toBe(false);
    expect(refused([NIL])).toBe(false);
    expect(refused([V4, "x"])).toBe(true);
    expect(refused(["' OR 1=1"])).toBe(true);
  });
});

/**
 * The client sends the nil id for an account filter that matches no account
 * (`NO_ACCOUNT_ID`): an endpoint that refuses it answers an error where the
 * reader should see an empty report.
 */
describe("every read narrowed to accounts takes the nil id", () => {
  const src = join(__dirname, "../..");
  const files = (readdirSync(src, { recursive: true }) as string[])
    .filter((file) => /\.(dto|controller)\.ts$/.test(file))
    .map((file) => join(src, file));
  const matching = (pattern: RegExp) =>
    files
      .filter((file) => pattern.test(readFileSync(file, "utf8")))
      .map((file) => relative(src, file));

  it("in the query DTOs, through IsAccountFilterIds", () => {
    const queries = matching(/class \w*QueryDto/).filter((file) =>
      /^ {2}\w*ccountIds\??:/m.test(readFileSync(join(src, file), "utf8")),
    );
    expect(queries.length).toBeGreaterThanOrEqual(10);
    const strict = matching(
      /@IsUUID\([^)]*\)\n {2}(accountIds|transferScopeAccountIds)\??:/,
    );
    expect(queries.filter((file) => strict.includes(file))).toEqual([]);
  });

  it("in the controllers that check a list themselves, through UUID_REGEX", () => {
    // The version 4 pattern written out by hand.
    expect(
      matching(/-4\[0-9a-f\]\{3\}-/).filter((file) =>
        file.endsWith(".controller.ts"),
      ),
    ).toEqual([]);
  });
});
