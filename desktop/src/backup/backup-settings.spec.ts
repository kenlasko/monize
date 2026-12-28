import { mkdtempSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

import {
  BackupSettings,
  NO_BACKUP_SETTINGS,
  parseBackupSettings,
  readBackupSettings,
  writeBackupSettings,
} from "./backup-settings";

describe("backup settings", () => {
  let dir: string;
  beforeEach(() => (dir = mkdtempSync(join(tmpdir(), "monize-settings-"))));
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("reads back what it wrote", async () => {
    const file = join(dir, "backup-copies.json");
    const settings: BackupSettings = {
      folder: "/cloud",
      onExit: false,
      dismissed: true,
      copiedAt: "2026-12-28T00:00:00.000Z",
      copied: { "a/b.mzbe": "1:2" },
      complete: { a: { filename: "b.mzbe", fingerprint: "f" } },
    };
    await writeBackupSettings(file, settings);
    await expect(readBackupSettings(file)).resolves.toEqual(settings);
  });

  it("starts from nothing where there is no file, or a damaged one", async () => {
    const file = join(dir, "backup-copies.json");
    await expect(readBackupSettings(file)).resolves.toEqual(NO_BACKUP_SETTINGS);
    writeFileSync(file, "{");
    await expect(readBackupSettings(file)).resolves.toEqual(NO_BACKUP_SETTINGS);
  });

  it("drops the parts that are not what they should be", () => {
    expect(
      parseBackupSettings(
        JSON.stringify({
          folder: 1,
          onExit: "yes",
          dismissed: 1,
          copied: { a: 1, b: "2" },
          complete: { a: null, b: { filename: "f" } },
        }),
      ),
    ).toEqual({ ...NO_BACKUP_SETTINGS, copied: { b: "2" } });
    expect(parseBackupSettings("[]")).toEqual(NO_BACKUP_SETTINGS);
  });
});
