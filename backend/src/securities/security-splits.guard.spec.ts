import { execFileSync } from "child_process";
import { readFileSync } from "fs";
import { join } from "path";
import { SecuritySplitSource } from "./entities/security-split.entity";

/**
 * SSH-1: a split history entry never changes a holding, a balance or a cost
 * basis (`docs/specs/security-split-history.md`). The share counts already
 * include the split, so a replay that read one would apply it twice, which is
 * what the Money import did at seven measured positions.
 *
 * The rule holds because no code that computes a position can see the table, so
 * this lists every file that may name it. A file that computes a figure does
 * not belong here: the split that moves shares is an investment transaction
 * with action SPLIT.
 */
const SRC = join(__dirname, "..");

const MAY_NAME_IT: readonly string[] = [
  // The record itself: its table, its endpoints, its delete policy.
  "securities/entities/security-split.entity.ts",
  "securities/security-splits.service.ts",
  "securities/securities.controller.ts",
  "securities/securities.module.ts",
  "securities/security-references.ts",
  // Deleting a security keeps its history in the undo record.
  "securities/security-split-undo.ts",
  // The Money import fills it.
  "import/mny/writers/write-security-splits.ts",
  // Whole-user copies and wipes.
  "backup/backup-format.ts",
  "backup/export-table-queries.security-records.ts",
  "backup/restore-plan.ts",
  "backup/restore-references.ts",
  "backup/restore-wipe.ts",
  "backup/support-backup/support-backup-integrity.ts",
  "backup/support-backup/support-backup-rules.ts",
  "backup/support-backup/support-backup-sections.ts",
  "backup/support-backup/support-backup.service.ts",
  "database/demo-clear.ts",
];

const NAMES_IT =
  /\bsecurity_splits\b|\bSecuritySplit\b|\bSecuritySplitsService\b/;

describe("security_splits is a record nothing computes from", () => {
  const files = execFileSync("git", ["ls-files", "*.ts"], {
    cwd: SRC,
    encoding: "utf8",
  })
    .split("\n")
    .filter((file) => file && !file.endsWith(".spec.ts"));

  const naming = files.filter((file) =>
    NAMES_IT.test(readFileSync(join(SRC, file), "utf8")),
  );

  it("is named only by the files that store, copy or serve it", () => {
    expect(naming.filter((file) => !MAY_NAME_IT.includes(file))).toEqual([]);
  });

  it("has no stale entry in that list", () => {
    expect(MAY_NAME_IT.filter((file) => !naming.includes(file))).toEqual([]);
  });

  it("has the same sources in the database as in the enum", () => {
    const schema = readFileSync(join(SRC, "../../database/schema.sql"), "utf8");
    const check =
      /security_splits_source_check CHECK \(source IN \(([^)]*)\)\)/.exec(
        schema,
      );

    expect(
      [...(check?.[1] ?? "").matchAll(/'([^']+)'/g)].map((m) => m[1]).sort(),
    ).toEqual(Object.values(SecuritySplitSource).sort());
  });
});
