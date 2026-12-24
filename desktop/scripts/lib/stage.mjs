import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { formatSize, copySource, sizeOf } from "./copy.mjs";
import { installBackendDeps } from "./backend-deps.mjs";
import { stageHelpImages } from "./help-images.mjs";
import { foreignNatives, nativeTargetName } from "./native-check.mjs";
import { assertEntryPointsIntact } from "./prune-check.mjs";
import { countFiles, pruneTree } from "./prune.mjs";
import { loadManifest } from "./manifest.mjs";
import {
  archivePaths,
  BACKEND_DEPS_ARCHIVE,
  packArchive,
  packStagedDir,
} from "./pack-deps.mjs";
import { stagePostgres } from "./postgres.mjs";
import { stageVcRuntime } from "./vc-runtime.mjs";

/** Build output the script consumes and never produces. */
export const REQUIRED_BUILD_OUTPUT = [
  { path: "backend/dist/main.js", build: "cd backend && npm run build" },
  { path: "backend/dist/db-init.js", build: "cd backend && npm run build" },
  { path: "backend/dist/db-migrate.js", build: "cd backend && npm run build" },
  {
    path: "frontend/.next/standalone/server.js",
    build: "cd frontend && npm run build",
  },
  { path: "frontend/.next/static", build: "cd frontend && npm run build" },
];

/** What is missing from the build output, each with the command that makes it. */
export function missingBuildOutput(repoRoot) {
  return REQUIRED_BUILD_OUTPUT.filter(
    (item) => !fs.existsSync(path.join(repoRoot, item.path)),
  );
}

/** Refuses an --out that is, or contains, the repository. */
export function assertSafeOut(outDir, repoRoot) {
  const rel = path.relative(path.resolve(outDir), path.resolve(repoRoot));
  if (rel === "" || !rel.startsWith("..")) {
    throw new Error(
      `refusing to clear ${outDir}: it is or contains the repository (${repoRoot})`,
    );
  }
}

function isSkipped(entry, options) {
  const kind = entry.kind ?? "copy";
  const platform = options.platform ?? process.platform;
  return (
    (entry.platform !== undefined && entry.platform !== platform) ||
    (kind === "postgres" && options.skipPostgres) ||
    (kind === "backend-deps" && options.skipBackendDeps) ||
    // The Visual C++ runtime belongs to the Windows PostgreSQL binaries.
    (kind === "vc-runtime" && (options.skipPostgres || platform !== "win32"))
  );
}

/** What an entry promises under staging/: its files when it lists them, else `to`. */
function destinationsOf(entry) {
  return entry.kind === "vc-runtime"
    ? entry.files.map((file) => `${entry.to}/${file}`)
    : [entry.to];
}

/** The archive that holds the staged path `to` once staging has packed it. */
function archiveOf(manifest, to) {
  return manifest.archives.find(
    ({ root }) => to === root || to.startsWith(`${root}/`),
  )?.archive;
}

/**
 * Every non-skipped manifest destination that does not exist under `outDir`.
 * With `packed`, a destination that goes into an archive is looked for as that
 * archive: what it holds was checked before it was packed.
 */
export function missingDestinations(manifest, outDir, options = {}) {
  const wanted = manifest.entries
    .filter((entry) => !isSkipped(entry, options))
    .flatMap(destinationsOf)
    .map((to) => (options.packed && archiveOf(manifest, to)) || to);
  return [...new Set(wanted)].filter(
    (to) => !fs.existsSync(path.join(outDir, to)),
  );
}

/** The kinds copied from the build machine itself: its npm package, its VC++. */
const FROM_BUILD_MACHINE = ["postgres", "vc-runtime"];

/**
 * Assembles `outDir` from the manifest. Throws on the first problem; `log`
 * receives progress lines and `warn` receives warnings.
 *
 * It can run in two halves on two machines, which is how CI does it
 * (README.md, "Staging"): `skipPostgres` with `platform: "win32"` or
 * `"darwin"` on Linux stages everything but the PostgreSQL files, and
 * `postgresOnly` on that system adds those to that directory. The second half checks the whole manifest, so
 * a first half that lost a file on the way fails there.
 */
export function stage({
  repoRoot,
  desktopRoot,
  outDir,
  manifestFile = path.join(desktopRoot, "staging-manifest.json"),
  skipPostgres = false,
  skipBackendDeps = false,
  postgresOnly = false,
  requireWebp = false,
  platform = process.platform,
  vcRedistDir,
  log = () => {},
  warn = () => {},
  hooks = {},
}) {
  const options = { skipPostgres, skipBackendDeps, platform };
  const manifest = loadManifest(manifestFile);

  if (postgresOnly && (skipPostgres || skipBackendDeps)) {
    throw new Error(
      "--postgres-only cannot be combined with --skip-postgres or --skip-backend-deps",
    );
  }
  const missing = postgresOnly ? [] : missingBuildOutput(repoRoot);
  if (missing.length > 0) {
    const lines = missing.map((m) => `  ${m.path}  (run: ${m.build})`);
    throw new Error(
      `build output is missing; this script does not build:\n${lines.join("\n")}`,
    );
  }
  assertSafeOut(outDir, repoRoot);

  // --skip-backend-deps keeps the previously staged archive (and the native
  // addons unpacked beside it) across the clear.
  const stagedDeps = path.join(outDir, BACKEND_DEPS_ARCHIVE);
  const keep = `${path.resolve(outDir)}.backend-deps-keep`;
  const kept = archivePaths(stagedDeps);
  fs.rmSync(keep, { recursive: true, force: true });
  if (skipBackendDeps) {
    if (!fs.existsSync(stagedDeps)) {
      throw new Error(
        `--skip-backend-deps needs an existing ${stagedDeps}; run once without it`,
      );
    }
    fs.mkdirSync(keep, { recursive: true });
    for (const from of kept.filter((p) => fs.existsSync(p))) {
      fs.renameSync(from, path.join(keep, path.basename(from)));
    }
  }
  if (!postgresOnly) {
    fs.rmSync(outDir, { recursive: true, force: true });
  }
  fs.mkdirSync(outDir, { recursive: true });
  if (skipBackendDeps) {
    fs.mkdirSync(path.dirname(stagedDeps), { recursive: true });
    for (const to of kept) {
      const from = path.join(keep, path.basename(to));
      if (fs.existsSync(from)) fs.renameSync(from, to);
    }
    fs.rmSync(keep, { recursive: true, force: true });
  }

  const sizes = [];
  let prune = null;
  for (const entry of manifest.entries) {
    const kind = entry.kind ?? "copy";
    const dest = path.join(outDir, entry.to);
    if (isSkipped(entry, options)) {
      log(`skip   ${entry.to}`);
      continue;
    }
    if (postgresOnly && !FROM_BUILD_MACHINE.includes(kind)) {
      log(`keep   ${entry.to}`);
      continue;
    }
    log(`stage  ${entry.to}`);
    if (kind === "copy" || kind === "desktop") {
      copySource({
        src: path.join(repoRoot, entry.from),
        dest,
        exclude: entry.exclude,
        dereference: entry.dereference,
      });
    } else if (kind === "backend-deps") {
      // Installed, pruned and checked as a plain node_modules outside the
      // staging directory, then packed into one archive (pack-deps.mjs).
      const work = `${path.resolve(outDir)}.backend-deps`;
      const deps = path.join(work, "node_modules");
      fs.rmSync(work, { recursive: true, force: true });
      try {
        (hooks.installBackendDeps ?? installBackendDeps)({
          backendDir: path.join(repoRoot, "backend"),
          dest: deps,
          platform,
        });
        prune = pruneBackendDeps(deps, log);
        (hooks.packArchive ?? packArchive)({ root: work, archive: dest });
      } finally {
        fs.rmSync(work, { recursive: true, force: true });
      }
    } else if (kind === "help-images") {
      (hooks.stageHelpImages ?? stageHelpImages)({
        src: path.join(repoRoot, entry.from),
        out: dest,
        script: path.join(
          repoRoot,
          "backend",
          "scripts",
          "convert-help-images.sh",
        ),
        requireWebp,
        warn,
      });
    } else if (kind === "vc-runtime") {
      const used = (hooks.stageVcRuntime ?? stageVcRuntime)({
        postgresDir: path.join(outDir, "postgres"),
        files: entry.files,
        platform,
        explicitDir: vcRedistDir,
        warn,
      });
      log(`       from ${used.dir} [${used.source}]`);
    } else {
      fs.rmSync(dest, { recursive: true, force: true });
      (hooks.stagePostgres ?? stagePostgres)({ desktopRoot, dest, log });
    }
  }

  // The second half was given the archives the first one made.
  const absent = missingDestinations(manifest, outDir, {
    ...options,
    packed: postgresOnly,
  });
  if (absent.length > 0) {
    throw new Error(
      `staging is incomplete; missing under ${outDir}: ${absent.join(", ")}`,
    );
  }
  const target = nativeTargetName(platform);
  if (target !== undefined) {
    const foreign = foreignNatives(outDir, platform);
    if (foreign.length > 0) {
      throw new Error(
        `these native libraries under ${outDir} are not for ${target}: ${foreign.join(", ")}. Leave them out in staging-manifest.json, or stage that system's build of the package.`,
      );
    }
  }
  for (const entry of manifest.entries) {
    if (!isSkipped(entry, options)) {
      for (const to of destinationsOf(entry)) {
        const file = path.join(outDir, to);
        if (fs.existsSync(file)) sizes.push({ to, bytes: sizeOf(file) });
      }
    }
  }
  // Last, so that every check above reads plain files.
  for (const { root, archive } of manifest.archives) {
    if (!postgresOnly) {
      log(`pack   ${root} -> ${archive}`);
      packStagedDir({ outDir, root, archive, pack: hooks.packArchive });
    }
    sizes.push({ to: archive, bytes: sizeOf(path.join(outDir, archive)) });
  }
  return { sizes, total: sizeOf(outDir), files: countFiles(outDir), prune };
}

/**
 * Removes the files Node never executes from the staged backend dependencies,
 * then fails unless every declared entry point still resolves.
 */
function pruneBackendDeps(dir, log) {
  const { removed, before, after } = pruneTree(dir);
  const checked = assertEntryPointsIntact(dir, removed);
  log(
    `       pruned ${removed.length} files; entry-point check: ${checked.targets} targets in ${checked.packages} packages`,
  );
  return { before, after, ...checked };
}

export function formatSummary({ sizes, total, files, prune }) {
  const width = Math.max(...sizes.map((s) => s.to.length));
  const rows = sizes.map(
    (s) => `  ${s.to.padEnd(width)}  ${formatSize(s.bytes)}`,
  );
  const lines = [...rows, `  ${"total".padEnd(width)}  ${formatSize(total)}`];
  if (prune) {
    lines.push(
      `  backend/node_modules files: ${prune.before} before prune, ${prune.after} after`,
    );
  }
  if (files !== undefined) {
    lines.push(`  staged files: ${files}`);
  }
  return lines.join("\n");
}
