import { readFileSync } from "fs";
import { join } from "path";

import { BACKUP_CHANNELS as MAIN_CHANNELS } from "./shell/backup-channels";

const exposed: [string, unknown][] = [];
const invoked: unknown[][] = [];
const listened: string[] = [];

jest.mock("electron", () => ({
  contextBridge: {
    exposeInMainWorld: (key: string, value: unknown) => {
      exposed.push([key, value]);
    },
  },
  ipcRenderer: {
    invoke: (...args: unknown[]) => {
      invoked.push(args);
      return Promise.resolve(null);
    },
    on: (channel: string) => listened.push(channel),
  },
}));

type Preload = typeof import("./backup-preload");
// eslint-disable-next-line @typescript-eslint/no-require-imports
const preload: Preload = require("./backup-preload");

describe("Backups preload", () => {
  it("keeps its copy of the channel names equal to the main process's", () => {
    expect(preload.BACKUP_CHANNELS).toEqual(MAIN_CHANNELS);
  });

  it("exposes a function for each channel and no ipcRenderer", () => {
    expect(exposed.map(([key]) => key)).toEqual(["monizeBackup"]);
    const api = exposed[0][1] as Record<string, unknown>;
    expect(Object.keys(api).sort()).toEqual(
      Object.keys(MAIN_CHANNELS)
        .map((name) => (name === "changed" ? "subscribe" : name))
        .sort(),
    );
    expect(Object.values(api).every((v) => typeof v === "function")).toBe(true);
  });

  it("sends a value with Save alone, so the page never names a folder", async () => {
    const api = preload.backupApi as unknown as Record<
      string,
      (value: unknown) => unknown
    >;
    for (const [name, call] of Object.entries(api)) {
      if (name !== "subscribe") await call("value");
    }
    api.subscribe(() => undefined);
    expect(invoked.filter((args) => args.length > 1)).toEqual([
      [MAIN_CHANNELS.save, "value"],
    ]);
    expect(listened).toEqual([MAIN_CHANNELS.changed]);
  });

  it("imports nothing but electron at runtime (it runs sandboxed)", () => {
    const source = readFileSync(join(__dirname, "backup-preload.ts"), "utf8");
    const imports = [...source.matchAll(/^import\s+[^;]*?from\s+"([^"]+)"/gms)];
    expect(imports.map((match) => match[1])).toEqual(["electron"]);
  });
});

describe("Backups page", () => {
  const page = (file: string) =>
    readFileSync(join(__dirname, "backup-window", file), "utf8");

  it("has a strict CSP and no inline script or handler", () => {
    const html = page("backup-window.html");
    expect(html).toContain(
      "default-src 'none'; script-src 'self'; style-src 'self'; base-uri 'none'",
    );
    expect(html).not.toMatch(/<script(?![^>]*\ssrc=)[^>]*>/);
    expect(html).not.toMatch(/\son[a-z]+=/i);
    expect(html).not.toMatch(/https?:\/\//);
  });

  it("never writes markup from data", () => {
    expect(page("backup-window-page.ts")).not.toMatch(
      /innerHTML|outerHTML|insertAdjacentHTML|document\.write/,
    );
  });
});
