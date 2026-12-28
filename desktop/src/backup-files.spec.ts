import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "fs";
import { tmpdir } from "os";
import { join } from "path";

import { backupDay, findBackups } from "./backup-files";

describe("backupDay", () => {
  it.each([
    ["monize-backup-daily-2026-12-27.mzbe", "2026-12-27"],
    ["monize-backup-weekly-2026-12-21.json.gz", "2026-12-21"],
    ["monize-backup-monthly-26-12.mzbe", "2026-12-01"],
    ["monize-backup-partial-2026-12-28.mzbe", null],
    ["monize-backup-daily-2026-12-27.mzbe.tmp", null],
    ["notes.txt", null],
  ])("%s -> %s", (name, day) => {
    expect(backupDay(name)).toBe(day);
  });

  it("knows the names the backend writes", () => {
    const source = readFileSync(
      join(__dirname, "../../backend/src/backup/backup-file-names.ts"),
      "utf8",
    );
    expect(source).toContain('BACKUP_FILE_PREFIX = "monize-backup-"');
    for (const pattern of [
      "/^monize-backup-daily-(\\d{4}-\\d{2}-\\d{2})\\.(json\\.gz|mzbe)$/",
      "/^monize-backup-weekly-(\\d{4}-\\d{2}-\\d{2})\\.(json\\.gz|mzbe)$/",
      "/^monize-backup-monthly-(\\d{2}-\\d{2})\\.(json\\.gz|mzbe)$/",
    ]) {
      expect(source).toContain(pattern);
    }
  });
});

describe("findBackups", () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "monize-backups-"));
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  const add = (user: string, name: string): string => {
    const folder = join(root, "ab", "cd", user);
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, name), "");
    return join(folder, name);
  };

  it("finds the newest by the day in its name, and counts the users", async () => {
    add("one", "monize-backup-daily-2026-12-26.mzbe");
    const newest = add("two", "monize-backup-daily-2026-12-27.mzbe");
    add("two", "monize-backup-monthly-26-12.mzbe");
    add("two", "monize-backup-partial-2026-12-28.mzbe");
    await expect(findBackups(root)).resolves.toEqual({ newest, users: 2 });
  });

  it("answers null for no backup and for no folder", async () => {
    add("one", "monize-backup-partial-2026-12-28.mzbe");
    await expect(findBackups(root)).resolves.toBeNull();
    await expect(findBackups(join(root, "missing"))).resolves.toBeNull();
  });
});
