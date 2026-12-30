import { readdirSync, readFileSync, statSync } from "fs";
import { join, relative } from "path";
import { extractTsComments } from "../common/repo-paths.util";

/**
 * A `users` row is written by column, `repo.update({ id }, columns)`, never by
 * saving the entity (CONC-008).
 *
 * The row is shared by the profile form, every password path, two-factor setup
 * and SSO, several of which hash a password or call a provider between reading
 * and writing. `save` compares the entity with the row and writes every column
 * that differs, so a profile save put back a password reset meanwhile.
 *
 * Read by name: a save of something called a user or a delegate, or through a
 * `User` repository in the same expression. An entity under another name passes.
 */
const SRC_ROOT = join(__dirname, "..");

const LOCKED = "read under a row lock in the same transaction";
const INSERT = "inserts a new row";

/** The saves that may stay, by the argument they save, with the reason. */
const ALLOWED: Readonly<Record<string, readonly [string, string][]>> = {
  "admin/admin.service.ts": [
    ["user", `${INSERT}, or promotes a delegate login ${LOCKED}`],
    ["targetUser", `Unlink SSO, ${LOCKED}`],
  ],
  "auth/auth.service.ts": [
    ["newUser", `registration, ${INSERT}`],
    ["newUser", `first SSO sign-in, ${INSERT}`],
  ],
  "delegation/delegation.service.ts": [
    ["delegateUser", `${INSERT}, or updates a login ${LOCKED}`],
    ["delegate", `the owner's reset, ${LOCKED}`],
  ],
};

const SAVE =
  /(getRepository\(\s*User\s*\)\s*|scoped\(\s*User\s*,\s*(?:async\s*)?\(?\s*\w+\s*\)?\s*=>\s*\w+\s*)?\.save\(\s*(User\s*,\s*)?(\w*)/g;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) return sourceFiles(full);
    return entry.endsWith(".ts") && !entry.endsWith(".spec.ts") ? [full] : [];
  });
}

/** What each whole-row save of a user in `source` saves, comments left out. */
function userSaves(source: string): string[] {
  const code = extractTsComments(source).reduce(
    (text, body) =>
      text.replace(`//${body}`, () => "").replace(`/*${body}`, () => ""),
    source,
  );
  return [...code.matchAll(SAVE)]
    .filter(
      ([, repository, entity, saved]) =>
        repository || entity || /^(\w*[uU]ser|delegate)$/.test(saved),
    )
    .map(([, , , saved]) => saved);
}

describe("a users row is written by column", () => {
  it("saves a whole user only where the list says why", () => {
    const found = Object.fromEntries(
      sourceFiles(SRC_ROOT)
        .map((file) => [
          relative(SRC_ROOT, file).split("\\").join("/"),
          userSaves(readFileSync(file, "utf8")),
        ])
        .filter(([, saves]) => saves.length > 0),
    );
    const allowed = Object.fromEntries(
      Object.entries(ALLOWED).map(([file, saves]) => [
        file,
        saves.map(([saved]) => saved),
      ]),
    );

    // One more here: write the columns with `update`. One fewer: drop its line.
    expect(found).toEqual(allowed);
  });

  it.each([
    ["await this.scoped(User, (repo) => repo.save(toSave));", ["toSave"]],
    ["await manager.getRepository(User).save(row);", ["row"]],
    ["await manager\n  .getRepository(User)\n  .save(row);", ["row"]],
    ["return repo.save(targetUser);", ["targetUser"]],
    ["await manager.save(User, row);", ["row"]],
    ["// never repo.save(user)\nawait repo.update({ id }, columns);", []],
    ["/* `save(user)` */ await repo.save(user);", ["user"]],
    ["await repo.save(preferences);", []],
    ["await this.scoped(TrustedDevice, (repo) => repo.save(device));", []],
  ])("reads %j", (source, expected) => {
    expect(userSaves(source)).toEqual(expected);
  });
});
