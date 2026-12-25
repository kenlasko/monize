import { posix } from "path";

/**
 * What differs because the application is a macOS bundle: whether it can
 * replace itself, where the bundle is, and whether that is a place it can stay.
 * The Electron calls are in `electron-main.ts` and `updater.ts`.
 */

/**
 * Whether builds carry an Apple Developer ID signature. They do not yet, and
 * macOS's updater only installs over an application with one, so an update is
 * offered as a download instead (`update-policy.ts`). Turning signing on means
 * changing this together with `mac` in `electron-builder.yml`;
 * `src/packaging.spec.ts` fails when the two disagree.
 */
export const MAC_BUILDS_ARE_SIGNED = false;

export function installsItsOwnUpdates(platform: NodeJS.Platform): boolean {
  return platform !== "darwin" || MAC_BUILDS_ARE_SIGNED;
}

/**
 * Where a person downloads `version`: the disk image itself, on GitHub. `tag` is
 * the release it was found in, which is not always named after the version: a
 * beta published again to add this image has a longer tag (`windows-beta` in
 * `.github/workflows/ci.yml`).
 */
export function macDownloadUrl(version: string, tag = `v${version}`): string {
  const release = encodeURIComponent(tag);
  const file = encodeURIComponent(`Monize-${version}-arm64.dmg`);
  return `https://github.com/kenlasko/monize/releases/download/${release}/${file}`;
}

/** `/Applications/Monize.app` for the executable inside it, else its folder. */
export function installDirOf(
  execPath: string,
  dirname: (path: string) => string,
  platform: NodeJS.Platform,
): string {
  const dir = dirname(execPath);
  return platform === "darwin" && dir.endsWith(".app/Contents/MacOS")
    ? posix.dirname(posix.dirname(dir))
    : dir;
}

/**
 * Whether the application was opened from somewhere it cannot stay: the disk
 * image it was downloaded in, or the random read-only folder macOS runs a
 * downloaded application from until it is moved. Its database server runs from
 * files in there, and they go away when the image is ejected.
 */
export function runsFromTemporaryPlace(execPath: string): boolean {
  return (
    execPath.includes("/AppTranslocation/") || execPath.startsWith("/Volumes/")
  );
}
