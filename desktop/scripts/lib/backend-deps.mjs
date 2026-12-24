import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";

/** The processor each desktop build is for. */
const SHIPPED_CPU = { win32: "x64", darwin: "arm64" };

/**
 * Installs the backend's production dependencies the way the Dockerfile's deps
 * stage does: `npm ci --omit=dev` from backend/package.json and the lockfile
 * alone, in a temp directory, so nothing in backend/node_modules (a dev
 * install, or a symlink to one) leaks in. No --libc=musl: the target is
 * Windows or macOS. The backend has no patches and no postinstall of its own; the only
 * install script of note is @scarf/scarf's telemetry, switched off by
 * SCARF_ANALYTICS=false. Moves the result to `dest`.
 *
 * `platform` is the platform the dependencies will run on. When it is not this
 * machine's, npm is told so (--os, --cpu): the backend's only
 * platform-specific packages are prebuilt optional ones (@napi-rs/canvas), so
 * a Linux machine installs the Windows or the macOS set without running
 * anything of it.
 *
 * --no-bin-links: the app runs none of the packages' commands. Off Windows
 * npm makes them symlinks, which the copy below turns absolute and the
 * archive then refuses; without them both systems install the same files.
 */
export function installBackendDeps({
  backendDir,
  dest,
  run = spawnSync,
  tmpRoot = os.tmpdir(),
  env = process.env,
  platform = process.platform,
}) {
  const work = fs.mkdtempSync(path.join(tmpRoot, "monize-backend-deps-"));
  try {
    for (const name of ["package.json", "package-lock.json"]) {
      fs.copyFileSync(path.join(backendDir, name), path.join(work, name));
    }
    const win = process.platform === "win32";
    const target =
      platform === process.platform
        ? []
        : [`--os=${platform}`, `--cpu=${SHIPPED_CPU[platform] ?? "x64"}`];
    const result = run(
      win ? "npm.cmd" : "npm",
      [
        "ci",
        "--omit=dev",
        "--no-audit",
        "--no-fund",
        "--no-bin-links",
        ...target,
      ],
      {
        cwd: work,
        stdio: "inherit",
        shell: win,
        env: { ...env, SCARF_ANALYTICS: "false" },
      },
    );
    if (result.error || result.status !== 0) {
      throw new Error(
        `npm ci --omit=dev failed in a temp copy of backend/ (${result.error ? result.error.message : `exit ${result.status}`})`,
      );
    }
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.cpSync(path.join(work, "node_modules"), dest, { recursive: true });
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}
