import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { test } from "@playwright/test";
import { docShot, theme } from "./capture";

// The desktop app's Backups window (`desktop/src/backup-window/`), a local
// page with no server behind it. It needs the desktop app built first
// (`cd desktop && npm ci && npm run build`) and neither the stack nor the demo
// data, so it runs on its own with `--no-deps`.
const DESKTOP_DIST = resolve(__dirname, "../../desktop/dist");

const SYSTEMS = [
  {
    name: "windows-backups",
    platform: "win32",
    folder: "C:\\Users\\Sam\\OneDrive",
    service: "OneDrive",
    backupsDir: "C:\\Users\\Sam\\AppData\\Local\\Monize\\backups",
  },
  {
    name: "macos-backups",
    platform: "darwin",
    folder: "/Users/sam/Library/Mobile Documents/com~apple~CloudDocs",
    service: "iCloud Drive",
    backupsDir: "/Users/sam/Library/Application Support/Monize/backups",
  },
] as const;

/** The window's own view, with the words the app uses on that system. */
function viewFor(system: (typeof SYSTEMS)[number]): unknown {
  const real = Object.getOwnPropertyDescriptor(process, "platform");
  Object.defineProperty(process, "platform", { value: system.platform });
  try {
    for (const loaded of Object.keys(require.cache)) {
      if (loaded.startsWith(DESKTOP_DIST)) delete require.cache[loaded];
    }
    const { backupView } = require(join(DESKTOP_DIST, "shell/backup-view.js"));
    const view = backupView({
      state: {
        settings: {
          folder: system.folder,
          onExit: true,
          dismissed: false,
          copiedAt: "Dec 28, 2026, 2:00 a.m.",
          copied: {},
          complete: {},
        },
        server: {
          accounts: 1,
          enabled: true,
          frequency: "daily",
          hour: 2,
          retention: { daily: 7, weekly: 4, monthly: 6 },
          lastBackupAt: "Dec 28, 2026, 2:00 a.m.",
          lastBackupStatus: "success",
          lastBackupError: null,
          nextBackupAt: null,
        },
        busy: null,
        copyFailure: null,
        backupFailure: null,
        unencrypted: 0,
      },
      folder: system.folder,
      synced: { service: system.service, certain: true },
      backupsDir: system.backupsDir,
      formatDate: (value: string) => value,
    });
    // Paths are joined with this computer's separator, not that system's.
    return system.platform === "win32"
      ? {
          ...view,
          folderNote: view.folderNote.replace("/Monize", "\\Monize"),
        }
      : view;
  } finally {
    if (real) Object.defineProperty(process, "platform", real);
  }
}

for (const system of SYSTEMS) {
  test(system.name, async ({ browser }) => {
    const context = await browser.newContext({
      viewport: { width: 680, height: 830 },
      deviceScaleFactor: 2,
      colorScheme: theme(),
      // docShot adds a style, which the page itself would refuse.
      bypassCSP: true,
    });
    const page = await context.newPage();
    await page.addInitScript((view) => {
      const answer = () => Promise.resolve(view);
      Object.assign(window, {
        monizeBackup: { view: answer, subscribe: () => undefined },
      });
    }, viewFor(system));
    const html = join(DESKTOP_DIST, "backup-window/backup-window.html");
    await page.goto(pathToFileURL(html).href);
    await page.getByRole("button", { name: "Save" }).waitFor();
    await docShot(page, system.name);
    await context.close();
  });
}
