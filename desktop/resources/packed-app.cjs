"use strict";

/*
 * Lets the desktop start a layer whose own files are packed into an archive.
 * The staging script (desktop/scripts/lib/stage.mjs) packs the compiled
 * backend into `<resources>/backend/dist.asar` and the whole frontend into
 * `<resources>/frontend/app.asar`: two files where the installer used to
 * write, and Windows Defender to scan, about 11,000. Each process still starts
 * with the container's own command (`dist/main.js`, `server.js`), in the same
 * working directory, on Monize.exe with ELECTRON_RUN_AS_NODE, whose `fs` reads
 * inside an .asar archive as if it were a directory.
 *
 * Loaded with `--require` into every backend and frontend process
 * (src/supervisor/packed-app.ts). It adds three rules:
 *
 * - A file the command line names (the main script, or a `--require` after
 *   this one) that is not on disk is looked for at the same place inside the
 *   layer's archive. Only those have no parent module; a require() or import
 *   made by the application is never touched, and inside an archive the
 *   ordinary lookup works unchanged. `require.main` is the archived script.
 * - process.chdir() into an archive does nothing. The frontend's server.js
 *   starts with `process.chdir(__dirname)`, the operating system cannot enter
 *   a file, and the supervisor has already started it in the folder that
 *   holds the archive.
 * - fs.promises.access() finds a directory inside an archive. Electron's says
 *   ENOENT for one, though its stat, readdir and existsSync all see it, and
 *   nestjs-i18n looks for the backend's locales folder that way.
 *
 * Without the archive (a layout this preload does not expect) it does
 * nothing, and a missing script fails exactly as it would without it.
 */

const fs = require("fs");
const Module = require("module");
const path = require("path");

/**
 * What staging packs, relative to this file in `<resources>/shell/`: the
 * directory the container's command knows, and the archive that holds its
 * contents. src/packaging.spec.ts holds these to the staging manifest.
 */
const PACKED = [
  {
    dir: path.join(__dirname, "..", "backend", "dist"),
    archive: path.join(__dirname, "..", "backend", "dist.asar"),
    present: fs.existsSync(path.join(__dirname, "..", "backend", "dist.asar")),
  },
  {
    dir: path.join(__dirname, "..", "frontend"),
    archive: path.join(__dirname, "..", "frontend", "app.asar"),
    present: fs.existsSync(path.join(__dirname, "..", "frontend", "app.asar")),
  },
].filter(({ present }) => present);

/**
 * `file`'s path relative to `dir`, or null when it is `dir` or outside it.
 * A relative `file` is taken from the working directory, as `fs` takes it.
 */
function inside(dir, file) {
  const rel = path.relative(dir, file);
  const outside =
    rel === "" ||
    rel === ".." ||
    rel.startsWith(`..${path.sep}`) ||
    path.isAbsolute(rel);
  return outside ? null : rel;
}

/** Where a file of a packed directory would be in its archive, or null. */
function archived(file) {
  for (const { dir, archive } of PACKED) {
    const rel = inside(dir, file);
    if (rel !== null) return `${archive}${path.sep}${rel}`;
  }
  return null;
}

function installResolver() {
  Module.registerHooks({
    resolve(specifier, context, nextResolve) {
      try {
        return nextResolve(specifier, context);
      } catch (error) {
        const named =
          context.parentURL === undefined &&
          (path.isAbsolute(specifier) || specifier.startsWith("."));
        const file = named ? archived(specifier) : null;
        if (file === null) throw error;
        try {
          return nextResolve(file, context);
        } catch {
          throw error;
        }
      }
    },
  });
}

function keepWorkingDirectory() {
  const chdir = process.chdir.bind(process);
  process.chdir = (directory) => {
    const packed = PACKED.some(
      ({ archive }) =>
        path.relative(archive, directory) === "" ||
        inside(archive, directory) !== null,
    );
    if (!packed) chdir(directory);
  };
}

function findPackedDirectories() {
  const access = fs.promises.access;
  fs.promises.access = async (target, mode) => {
    try {
      return await access(target, mode);
    } catch (error) {
      const packed =
        error.code === "ENOENT" &&
        typeof target === "string" &&
        PACKED.some(({ archive }) => inside(archive, target) !== null);
      const readable = ((mode ?? 0) & fs.constants.W_OK) === 0;
      if (!packed || !readable) throw error;
      if (!(await fs.promises.stat(target)).isDirectory()) throw error;
      return undefined;
    }
  };
}

if (PACKED.length > 0) {
  installResolver();
  keepWorkingDirectory();
  findPackedDirectories();
}
