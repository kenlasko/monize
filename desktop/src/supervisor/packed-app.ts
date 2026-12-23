import { posix, win32 } from "path";

/**
 * The preload every backend and frontend process loads after parent-watch:
 * `desktop/resources/packed-app.cjs`, staged to
 * `<resources>/shell/packed-app.cjs`. Staging packs the compiled backend and
 * the whole frontend into one archive each, so that the installer writes two
 * files instead of about 11,000; this preload is what lets the container's own
 * start commands (`dist/main.js`, `server.js`) find their scripts in them. The
 * file's header says how.
 *
 * `boot-contract.guard.spec.ts` holds the commands to the container's behind
 * the named prefixes, of which this preload is one.
 */

export const PACKED_APP_DIR = "shell";
export const PACKED_APP_FILE = "packed-app.cjs";

/** Where the preload is under a resources directory, in the platform's flavour. */
export function packedAppPath(
  resourcesDir: string,
  platform: NodeJS.Platform = process.platform,
): string {
  const path = platform === "win32" ? win32 : posix;
  return path.join(resourcesDir, PACKED_APP_DIR, PACKED_APP_FILE);
}
