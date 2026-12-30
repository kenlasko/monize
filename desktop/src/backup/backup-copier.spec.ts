import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
} from "fs";
import { tmpdir } from "os";
import { join } from "path";

import { copyBackups, CopyRequest } from "./backup-copier";
import { folderErrorFrom } from "./backup-folder";

const ANN = "11111111-1111-4111-8111-111111111111";
const BOB = "22222222-2222-4222-8222-222222222222";
const RETENTION = { daily: 2, weekly: 1, monthly: 1 };

describe("copyBackups", () => {
  let root: string;
  let dataDir: string;
  let backupsDir: string;
  let folder: string;

  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), "monize-copier-")));
    dataDir = join(root, "data");
    backupsDir = join(dataDir, "backups");
    folder = join(root, "cloud");
    mkdirSync(backupsDir, { recursive: true });
    mkdirSync(folder);
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  const localDir = (account: string) =>
    join(backupsDir, account.slice(0, 2), account.slice(2, 4), account);
  const local = (account: string, name: string, text = name): string => {
    mkdirSync(localDir(account), { recursive: true });
    const path = join(localDir(account), name);
    writeFileSync(path, text);
    return path;
  };
  const copyDir = (account: string) => join(folder, "Monize backups", account);
  const copies = (account: string) => readdirSync(copyDir(account)).sort();
  const daily = (day: string, ext = "mzbe") =>
    `monize-backup-daily-2026-12-${day}.${ext}`;
  const copy = (copied: CopyRequest["copied"] = {}) =>
    copyBackups({ backupsDir, dataDir, folder, retention: RETENTION, copied });

  it("copies each account's encrypted backups into a folder of its own", async () => {
    local(ANN, daily("27"), "ann");
    local(ANN, "monize-backup-weekly-2026-12-21.mzbe");
    local(ANN, "monize-backup-monthly-26-12.mzbe");
    local(BOB, daily("27"), "bob");
    const report = await copy();
    expect(report).toMatchObject({ written: 4, unencrypted: [] });
    expect(copies(ANN)).toEqual([
      daily("27"),
      "monize-backup-monthly-26-12.mzbe",
      "monize-backup-weekly-2026-12-21.mzbe",
    ]);
    expect(readFileSync(join(copyDir(BOB), daily("27")), "utf8")).toBe("bob");
  });

  it("never copies a backup anyone could open, and names the account", async () => {
    local(ANN, daily("27", "json.gz"));
    local(BOB, daily("26", "json.gz"));
    local(BOB, daily("27"));
    local(BOB, "monize-backup-partial-2026-12-27.mzbe");
    const report = await copy();
    expect(report.unencrypted).toEqual([ANN]);
    expect(existsSync(copyDir(ANN))).toBe(false);
    expect(copies(BOB)).toEqual([daily("27")]);
  });

  it("copies a file again only when it changed or its copy is gone", async () => {
    const path = local(ANN, daily("27"), "one");
    const first = await copy();
    expect((await copy(first.copied)).written).toBe(0);

    writeFileSync(path, "two");
    utimesSync(path, new Date(), new Date(Date.now() + 5000));
    const second = await copy(first.copied);
    expect(second.written).toBe(1);
    expect(readFileSync(join(copyDir(ANN), daily("27")), "utf8")).toBe("two");

    unlinkSync(join(copyDir(ANN), daily("27")));
    expect((await copy(second.copied)).written).toBe(1);
  });

  it("takes iCloud's placeholder for the file it stands for", async () => {
    local(ANN, daily("27"));
    const { copied } = await copy();
    unlinkSync(join(copyDir(ANN), daily("27")));
    writeFileSync(join(copyDir(ANN), `.${daily("27")}.icloud`), "");
    expect((await copy(copied)).written).toBe(0);
  });

  it("keeps as many of each kind as the server does, and nobody else's files", async () => {
    local(ANN, daily("20"));
    local(ANN, daily("21"));
    const { copied } = await copy();
    writeFileSync(join(copyDir(ANN), "notes.txt"), "mine");
    unlinkSync(local(ANN, daily("20")));
    local(ANN, daily("22"));
    await copy(copied);
    expect(copies(ANN)).toEqual([daily("21"), daily("22"), "notes.txt"]);
  });

  it("never deletes a copy because the original is gone", async () => {
    local(ANN, daily("26"));
    local(ANN, daily("27"));
    const { copied } = await copy();
    rmSync(backupsDir, { recursive: true });
    mkdirSync(backupsDir);
    const report = await copy(copied);
    expect(report.copied).toEqual({});
    expect(copies(ANN)).toEqual([daily("26"), daily("27")]);

    // A new installation with an account of its own leaves it alone, too.
    local(BOB, daily("28"));
    await copy({});
    expect(copies(ANN)).toEqual([daily("26"), daily("27")]);
  });

  it("clears away a copy that was cut short", async () => {
    local(ANN, daily("27"));
    mkdirSync(copyDir(ANN), { recursive: true });
    writeFileSync(join(copyDir(ANN), ".monize-copy-x.tmp"), "half");
    await copy();
    expect(copies(ANN)).toEqual([daily("27")]);
  });

  it("refuses a folder that is gone, rather than making it", async () => {
    local(ANN, daily("27"));
    rmSync(folder, { recursive: true });
    await expect(copy()).rejects.toMatchObject({ problem: "missing" });
    expect(existsSync(folder)).toBe(false);
  });

  it("refuses the data folder and anything in it", async () => {
    folder = dataDir;
    await expect(copy()).rejects.toMatchObject({ problem: "inside-data" });
    folder = backupsDir;
    await expect(copy()).rejects.toMatchObject({ problem: "inside-data" });
    // The folder around it is fine: the copies are not lost with the data.
    folder = root;
    await expect(copy()).resolves.toBeDefined();
  });

  // Neither root nor Windows is refused by a folder's mode bits.
  const modeBitsHold = process.platform !== "win32" && process.getuid?.() !== 0;
  const whereRefused = modeBitsHold ? it : it.skip;
  whereRefused("says when it may not write there", async () => {
    chmodSync(folder, 0o500);
    try {
      await expect(copy()).rejects.toMatchObject({ problem: "not-writable" });
    } finally {
      chmodSync(folder, 0o700);
    }
  });

  it.each(["EACCES", "EPERM", "EROFS"])(
    "reads a refusal with %s as a folder it may not write to",
    (code) => {
      const refusal = Object.assign(new Error("refused"), { code });
      expect(folderErrorFrom(refusal)).toMatchObject({
        problem: "not-writable",
      });
    },
  );
});
