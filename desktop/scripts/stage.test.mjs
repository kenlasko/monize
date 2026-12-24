// Self-test for scripts/lib/*.mjs against a small fixture tree.
// Run: node --test scripts/stage.test.mjs
import { Buffer } from "node:buffer";
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { copySource, globToRegExp, sizeOf } from "./lib/copy.mjs";
import { installBackendDeps } from "./lib/backend-deps.mjs";
import { stageHelpImages } from "./lib/help-images.mjs";
import { loadManifest } from "./lib/manifest.mjs";
import { CPU_TYPES } from "./lib/macho.mjs";
import { foreignNatives } from "./lib/native-check.mjs";
import { postgresPackageName, stagePostgres } from "./lib/postgres.mjs";
import {
  assertSafeOut,
  missingBuildOutput,
  missingDestinations,
  stage,
} from "./lib/stage.mjs";
import {
  BACKEND_DEPS_ARCHIVE,
  asarCliPath,
  packStagedDir,
} from "./lib/pack-deps.mjs";

const { extractFile, listPackage } = createRequire(import.meta.url)(
  "@electron/asar",
);

const BACKEND_ARCHIVE = "backend/dist.asar";
const FRONTEND_ARCHIVE = "frontend/app.asar";

/** Every path in an archive, "/"-separated and without the leading one. */
function archived(out, archive) {
  return listPackage(path.join(out, archive), { isPack: false }).map((p) =>
    p.split(path.sep).join("/").slice(1),
  );
}

const here = path.dirname(fileURLToPath(import.meta.url));
const realManifest = path.join(here, "..", "staging-manifest.json");

function tmp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "monize-stage-test-"));
}
function write(root, rel, content = rel) {
  const file = path.join(root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

/** The start of a PE image: enough for the machine type. */
function peStub(machine) {
  const head = Buffer.alloc(0x80);
  head.writeUInt16LE(0x5a4d, 0);
  head.writeUInt32LE(0x40, 0x3c);
  head.writeUInt32LE(0x00004550, 0x40);
  head.writeUInt16LE(machine, 0x44);
  return head;
}
const X64 = 0x8664;
const ARM64 = 0xaa64;

/** The start of a Mach-O image: enough for the processor it is for. */
function machoStub(cpu) {
  const head = Buffer.alloc(0x80);
  head.writeUInt32LE(0xfeedfacf, 0);
  head.writeUInt32LE(cpu, 4);
  return head;
}

/** A repository with just enough build output and tracked sources. */
function fixtureRepo() {
  const root = tmp();
  for (const f of ["main.js", "db-init.js", "db-migrate.js", "main.js.map"]) {
    write(root, `backend/dist/${f}`);
  }
  write(root, "backend/dist/i18n/locales/en/a.json", "{}");
  write(root, "backend/package.json", "{}");
  write(root, "backend/package-lock.json", "{}");
  write(root, "backend/scripts/convert-help-images.sh", "#!/bin/sh\n");
  write(root, "database/schema.sql");
  write(root, "database/migrations/1.sql");
  write(root, "docs/release-notes/v1.md");
  write(root, "website/docs/a.md");
  write(root, "website/docs/b.md");
  write(root, "website/docs/nav.json", "{}");
  write(root, "website/docs/search-index.json", "{}");
  write(root, "website/docs/images/x.png");
  write(root, "website/docs/images/x.light.png");
  write(root, "frontend/.next/standalone/server.js");
  write(root, "frontend/.next/standalone/node_modules/n/index.js");
  write(root, "frontend/.next/static/chunks/c.js");
  write(root, "frontend/public/favicon.ico");
  write(root, "frontend/server-log-format.cjs");
  write(root, "desktop/resources/parent-watch.cjs");
  write(root, "desktop/resources/backend-deps.cjs");
  write(root, "desktop/resources/packed-app.cjs");
  write(root, "desktop/build/icon.ico");
  write(root, "desktop/build/monizeTemplate.png");
  write(root, "desktop/build/monizeTemplate@2x.png");
  return root;
}

const fakeDeps = ({ dest }) => {
  write(dest, "pkg/index.js");
  write(dest, "addon/addon.node", peStub(X64));
};
const fakeImages = ({ out }) => write(out, "x.webp");
const fakeHooks = { installBackendDeps: fakeDeps, stageHelpImages: fakeImages };

test("asarCliPath finds the installed CLI through the package's bin", () => {
  const cli = asarCliPath();

  assert.ok(fs.statSync(cli).isFile(), cli);
  assert.match(path.basename(cli), /^asar\.m?js$/);
});

test("globToRegExp matches one segment and escapes dots", () => {
  assert.ok(globToRegExp("*.md").test("a.md"));
  assert.ok(!globToRegExp("*.md").test("a.mdx"));
  assert.ok(!globToRegExp("*.md").test("amd"));
  assert.ok(globToRegExp("*.js.map").test("main.js.map"));
});

test("copySource copies a directory, honours exclude, and a glob", () => {
  const repo = fixtureRepo();
  const out = tmp();
  const n = copySource({
    src: path.join(repo, "backend/dist"),
    dest: path.join(out, "dist"),
    exclude: ["*.js.map"],
  });
  assert.equal(n, 4);
  assert.ok(fs.existsSync(path.join(out, "dist/main.js")));
  assert.ok(!fs.existsSync(path.join(out, "dist/main.js.map")));
  copySource({
    src: path.join(repo, "website/docs/*.md"),
    dest: path.join(out, "help"),
  });
  assert.deepEqual(fs.readdirSync(path.join(out, "help")).sort(), [
    "a.md",
    "b.md",
  ]);
  assert.throws(
    () => copySource({ src: path.join(repo, "nope/*.md"), dest: out }),
    /ENOENT|nothing matches/,
  );
  assert.throws(
    () => copySource({ src: path.join(repo, "nope"), dest: out }),
    /missing source/,
  );
});

test("copySource dereferences symlinks when asked", (t) => {
  const root = tmp();
  write(root, "real/f.txt", "hi");
  fs.mkdirSync(path.join(root, "src"));
  try {
    fs.symlinkSync(path.join(root, "real"), path.join(root, "src/link"), "dir");
  } catch {
    t.skip("symlinks are not available here");
    return;
  }
  copySource({
    src: path.join(root, "src"),
    dest: path.join(root, "out"),
    dereference: true,
  });
  const copied = path.join(root, "out/link");
  assert.ok(!fs.lstatSync(copied).isSymbolicLink());
  assert.equal(fs.readFileSync(path.join(copied, "f.txt"), "utf8"), "hi");
});

test("missingBuildOutput names what is missing and how to make it", () => {
  const repo = fixtureRepo();
  assert.deepEqual(missingBuildOutput(repo), []);
  fs.rmSync(path.join(repo, "frontend/.next/static"), { recursive: true });
  fs.rmSync(path.join(repo, "backend/dist/db-init.js"));
  const missing = missingBuildOutput(repo);
  assert.deepEqual(
    missing.map((m) => m.path),
    ["backend/dist/db-init.js", "frontend/.next/static"],
  );
  assert.match(missing[0].build, /backend && npm run build/);
});

test("assertSafeOut refuses the repository and its parents", () => {
  assert.throws(() => assertSafeOut("/a/b", "/a/b"), /refusing/);
  assert.throws(() => assertSafeOut("/a", "/a/b"), /refusing/);
  assert.doesNotThrow(() => assertSafeOut("/a/b/desktop/staging", "/a/b"));
  assert.doesNotThrow(() => assertSafeOut("/tmp/x", "/a/b"));
});

test("stage assembles the manifest layout from a fixture", () => {
  const repo = fixtureRepo();
  // Build output nothing loads at run time, which the manifest leaves out.
  for (const f of ["main.d.ts", "main.spec.js", "tsconfig.tsbuildinfo"]) {
    write(repo, `backend/dist/${f}`);
  }
  const out = path.join(tmp(), "staging");
  const logs = [];
  const result = stage({
    repoRoot: repo,
    desktopRoot: path.join(here, ".."),
    outDir: out,
    platform: "win32",
    skipPostgres: true,
    hooks: fakeHooks,
    log: (l) => logs.push(l),
  });
  for (const rel of [
    BACKEND_ARCHIVE,
    "backend/node_modules.asar",
    "backend/node_modules.asar.unpacked/node_modules/addon/addon.node",
    "backend/package.json",
    "backend/package-lock.json",
    "backend/schema.sql",
    "backend/migrations/1.sql",
    "backend/release-notes/v1.md",
    "backend/help/a.md",
    "backend/help/nav.json",
    "backend/help/search-index.json",
    "backend/help/images/x.webp",
    FRONTEND_ARCHIVE,
    "shell/parent-watch.cjs",
    "shell/backend-deps.cjs",
    "shell/packed-app.cjs",
    "shell/icon.ico",
  ]) {
    assert.ok(fs.existsSync(path.join(out, rel)), `${rel} staged`);
  }
  // The layers' own files are in one archive each, and nowhere else.
  const backend = archived(out, BACKEND_ARCHIVE);
  for (const rel of ["main.js", "i18n/locales/en/a.json"]) {
    assert.ok(backend.includes(rel), `${rel} in ${BACKEND_ARCHIVE}`);
  }
  const frontend = archived(out, FRONTEND_ARCHIVE);
  for (const rel of [
    "server.js",
    "node_modules/n/index.js",
    ".next/static/chunks/c.js",
    "public/favicon.ico",
    "server-log-format.cjs",
  ]) {
    assert.ok(frontend.includes(rel), `${rel} in ${FRONTEND_ARCHIVE}`);
  }
  assert.equal(
    String(extractFile(path.join(out, FRONTEND_ARCHIVE), "server.js")),
    "frontend/.next/standalone/server.js",
  );
  assert.ok(!fs.existsSync(path.join(out, "backend/dist")));
  assert.deepEqual(fs.readdirSync(path.join(out, "frontend")), ["app.asar"]);
  assert.ok(!fs.existsSync(`${out}.packing`));
  for (const rel of [
    "main.js.map",
    "main.d.ts",
    "main.spec.js",
    "tsconfig.tsbuildinfo",
  ]) {
    assert.ok(!backend.includes(rel), `${rel} left out`);
  }
  // The dependencies are one archive whose root is node_modules; the native
  // addon is listed in it but stored beside it, and nothing is left loose.
  const deps = archived(out, BACKEND_DEPS_ARCHIVE);
  assert.ok(deps.includes("node_modules/pkg/index.js"));
  assert.ok(deps.includes("node_modules/addon/addon.node"));
  assert.ok(!fs.existsSync(path.join(out, "backend/node_modules")));
  assert.ok(!fs.existsSync(`${out}.backend-deps`));
  assert.ok(!fs.existsSync(path.join(out, "postgres")));
  assert.ok(result.total > 0);
  assert.ok(logs.includes("skip   postgres"));
});

test("a file for one system is staged for that system only", () => {
  const icons = (platform, machine) => {
    const out = path.join(tmp(), "staging");
    stage({
      repoRoot: fixtureRepo(),
      desktopRoot: path.join(here, ".."),
      outDir: out,
      platform,
      skipPostgres: true,
      hooks: {
        stageHelpImages: fakeImages,
        installBackendDeps: ({ dest }) => write(dest, "a/a.node", machine),
      },
    });
    return fs
      .readdirSync(path.join(out, "shell"))
      .filter((name) => !name.endsWith(".cjs"))
      .sort();
  };
  assert.deepEqual(icons("win32", peStub(X64)), ["icon.ico"]);
  assert.deepEqual(icons("darwin", machoStub(CPU_TYPES.arm64)), [
    "monizeTemplate.png",
    "monizeTemplate@2x.png",
  ]);
  assert.deepEqual(icons("linux", "\x7fELF"), []);
});

test("stage clears old content and --skip-backend-deps keeps the archive", () => {
  const repo = fixtureRepo();
  const out = path.join(tmp(), "staging");
  const base = {
    repoRoot: repo,
    desktopRoot: path.join(here, ".."),
    outDir: out,
    platform: "win32",
    skipPostgres: true,
    hooks: fakeHooks,
  };
  assert.throws(() => stage({ ...base, skipBackendDeps: true }), /existing/);
  stage(base);
  write(out, "stale.txt");
  const archive = path.join(out, BACKEND_DEPS_ARCHIVE);
  const packed = fs.readFileSync(archive);
  write(out, "backend/node_modules.asar.unpacked/marker.txt");
  stage({
    ...base,
    skipBackendDeps: true,
    hooks: {
      installBackendDeps: () => assert.fail("npm ci must not run"),
      stageHelpImages: fakeImages,
    },
  });
  assert.ok(!fs.existsSync(path.join(out, "stale.txt")));
  assert.deepEqual(fs.readFileSync(archive), packed);
  assert.ok(
    fs.existsSync(
      path.join(out, "backend/node_modules.asar.unpacked/marker.txt"),
    ),
  );
});

test("foreignNatives names what x64 Windows cannot load, and nothing else", () => {
  const dir = tmp();
  write(dir, "ok/skia.node", peStub(X64));
  write(dir, "ok/libvips-42.dll", peStub(X64));
  write(dir, "ok/es.array.some.js");
  write(dir, "ok/sharp.node.wasm");
  assert.deepEqual(foreignNatives(dir, "win32"), []);
  write(dir, "a/sharp-linux-x64.node", "\x7fELF");
  write(dir, "a/libvips-cpp.so.8.18.7", "\x7fELF");
  write(dir, "b/arm.dll", peStub(ARM64));
  assert.deepEqual(foreignNatives(dir, "win32"), [
    "a/libvips-cpp.so.8.18.7",
    "a/sharp-linux-x64.node",
    "b/arm.dll",
  ]);
});

test("foreignNatives names what an Apple Silicon Mac cannot load", () => {
  const dir = tmp();
  write(dir, "ok/skia.node", machoStub(CPU_TYPES.arm64));
  write(dir, "a/intel.dylib", machoStub(CPU_TYPES.x64));
  write(dir, "a/linux.node", "\x7fELF");
  write(dir, "a/windows.dll", peStub(ARM64));
  assert.deepEqual(foreignNatives(dir, "darwin"), [
    "a/intel.dylib",
    "a/linux.node",
    "a/windows.dll",
  ]);
});

test("the backend's dependencies are installed for the target platform", () => {
  const repo = fixtureRepo();
  const installArgs = (platform) => {
    let args;
    installBackendDeps({
      backendDir: path.join(repo, "backend"),
      dest: path.join(tmp(), "node_modules"),
      platform,
      run: (_command, given, { cwd }) => {
        args = given;
        write(cwd, "node_modules/p/i.js");
        return { status: 0 };
      },
    });
    // A command link would be an absolute symlink by the time it is packed.
    assert.ok(args.includes("--no-bin-links"));
    return args.filter((arg) => /^--(os|cpu)=/.test(arg));
  };
  const other = process.platform === "win32" ? "linux" : "win32";
  assert.deepEqual(installArgs(other), [`--os=${other}`, "--cpu=x64"]);
  assert.deepEqual(installArgs(process.platform), []);
  assert.deepEqual(installArgs(undefined), []);
});

test("staging in two halves gives what one run gives", () => {
  const repo = fixtureRepo();
  // What next build traces in from the Linux machine it ran on.
  const img = "frontend/.next/standalone/node_modules/@img";
  write(repo, `${img}/sharp-linux-x64/lib/sharp-linux-x64.node`, "\x7fELF");
  write(repo, `${img}/sharp-libvips-linux-x64/lib/libvips-cpp.so.8`, "\x7fELF");
  write(repo, `${img}/colour/index.cjs`);
  const out = path.join(tmp(), "staging");
  const platforms = [];
  const hooks = {
    stageHelpImages: fakeImages,
    installBackendDeps: ({ dest, platform }) => {
      platforms.push(platform);
      write(dest, "pkg/index.js");
      write(dest, "addon/addon.node", peStub(X64));
    },
    stagePostgres: ({ dest }) => write(dest, "bin/postgres.exe", peStub(X64)),
    stageVcRuntime: ({ postgresDir, files }) => {
      for (const file of files) write(postgresDir, `bin/${file}`, peStub(X64));
      return { dir: "vc", source: "test" };
    },
  };
  const base = {
    repoRoot: repo,
    desktopRoot: path.join(here, ".."),
    outDir: out,
    platform: "win32",
    hooks,
  };

  stage({ ...base, skipPostgres: true });
  assert.deepEqual(platforms, ["win32"]);
  assert.ok(!fs.existsSync(path.join(out, "postgres")));
  const sharp = archived(out, FRONTEND_ARCHIVE).filter((p) =>
    p.startsWith("node_modules/@img/"),
  );
  assert.deepEqual(sharp, [
    "node_modules/@img/colour",
    "node_modules/@img/colour/index.cjs",
  ]);

  // The second machine has the repository but none of its build output.
  fs.rmSync(path.join(repo, "backend/dist"), { recursive: true });
  fs.rmSync(path.join(repo, "frontend/.next"), { recursive: true });
  const second = {
    ...base,
    postgresOnly: true,
    hooks: {
      ...hooks,
      installBackendDeps: () => assert.fail("npm ci must not run"),
      stageHelpImages: () => assert.fail("the images are already converted"),
    },
  };
  const packed = fs.readFileSync(path.join(out, FRONTEND_ARCHIVE));
  stage(second);
  assert.deepEqual(
    missingDestinations(loadManifest(realManifest), out, {
      platform: "win32",
      packed: true,
    }),
    [],
  );
  // It adds to what the first half made and packs nothing again.
  assert.deepEqual(fs.readFileSync(path.join(out, FRONTEND_ARCHIVE)), packed);

  // A first half that lost something on the way is refused, naming it.
  fs.rmSync(path.join(out, FRONTEND_ARCHIVE));
  assert.throws(() => stage(second), /missing under .*frontend\/app\.asar/);
  assert.throws(
    () => stage({ ...second, skipPostgres: true }),
    /cannot be combined/,
  );
});

test("a native library stays a real file beside its archive, with the DLLs it loads", () => {
  const repo = fixtureRepo();
  const pkg = "node_modules/@img/sharp-win32-x64/lib";
  for (const file of ["sharp.node", "libvips-42.dll"]) {
    write(repo, `frontend/.next/standalone/${pkg}/${file}`, peStub(X64));
  }
  const out = path.join(tmp(), "staging");
  stage({
    repoRoot: repo,
    desktopRoot: path.join(here, ".."),
    outDir: out,
    platform: "win32",
    skipPostgres: true,
    hooks: fakeHooks,
  });
  const beside = path.join(out, `${FRONTEND_ARCHIVE}.unpacked`, pkg);
  assert.deepEqual(fs.readdirSync(beside).sort(), [
    "libvips-42.dll",
    "sharp.node",
  ]);
});

test("a directory that cannot be packed stays as it was, and fails the run", () => {
  const out = tmp();
  write(out, "frontend/server.js");
  assert.throws(
    () =>
      packStagedDir({
        outDir: out,
        root: "frontend",
        archive: FRONTEND_ARCHIVE,
        pack: () => {
          throw new Error("asar pack failed");
        },
      }),
    /asar pack failed/,
  );
  assert.ok(fs.existsSync(path.join(out, "frontend/server.js")));
  assert.ok(!fs.existsSync(`${out}.packing`));
});

test("a Linux native library fails a Windows staging, by name", () => {
  const repo = fixtureRepo();
  write(repo, "frontend/.next/standalone/node_modules/n/n.node", "\x7fELF");
  const base = {
    repoRoot: repo,
    desktopRoot: path.join(here, ".."),
    skipPostgres: true,
    hooks: {
      stageHelpImages: fakeImages,
      installBackendDeps: ({ dest }) => write(dest, "p/i.js"),
    },
  };
  assert.throws(
    () => stage({ ...base, outDir: path.join(tmp(), "s"), platform: "win32" }),
    /not for x64 Windows: frontend\/node_modules\/n\/n\.node/,
  );
  assert.doesNotThrow(() =>
    stage({ ...base, outDir: path.join(tmp(), "s"), platform: "linux" }),
  );
});

test("stage fails naming missing build output and the command", () => {
  const repo = fixtureRepo();
  fs.rmSync(path.join(repo, "frontend/.next"), { recursive: true });
  assert.throws(
    () =>
      stage({
        repoRoot: repo,
        desktopRoot: path.join(here, ".."),
        outDir: path.join(tmp(), "s"),
        skipPostgres: true,
        hooks: fakeHooks,
      }),
    /frontend\/\.next\/standalone\/server\.js.*cd frontend && npm run build/s,
  );
});

test("missingDestinations reports what is absent, ignoring skipped entries", () => {
  const manifest = loadManifest(realManifest);
  const out = tmp();
  const all = missingDestinations(manifest, out);
  assert.ok(all.includes("postgres") && all.includes("backend/dist"));
  const some = missingDestinations(manifest, out, {
    skipPostgres: true,
    skipBackendDeps: true,
  });
  assert.ok(!some.includes("postgres"));
  assert.ok(!some.includes(BACKEND_DEPS_ARCHIVE));
});

test("the Visual C++ runtime is staged on Windows only, after PostgreSQL", () => {
  const manifest = loadManifest(realManifest);
  const out = tmp();
  const dll = "postgres/bin/vcruntime140.dll";
  assert.ok(
    missingDestinations(manifest, out, { platform: "win32" }).includes(dll),
  );
  for (const options of [
    { platform: "linux" },
    { platform: "win32", skipPostgres: true },
  ]) {
    assert.ok(!missingDestinations(manifest, out, options).includes(dll));
  }

  const kinds = manifest.entries.map((entry) => entry.kind ?? "copy");
  assert.ok(kinds.indexOf("vc-runtime") > kinds.indexOf("postgres"));

  // On Windows the step runs with the manifest's list; a missing DLL fails the run.
  const repo = fixtureRepo();
  const desktop = path.join(repo, "desktop");
  write(
    desktop,
    "staging-manifest.json",
    fs.readFileSync(realManifest, "utf8"),
  );
  // PostgreSQL is always this machine's own (stage.mjs).
  const postgres = postgresPackageName(process.platform, process.arch);
  for (const d of ["bin", "lib", "share"]) {
    write(desktop, `node_modules/${postgres}/native/${d}/f`);
  }
  const calls = [];
  const base = {
    repoRoot: repo,
    desktopRoot: desktop,
    outDir: path.join(tmp(), "staging"),
    platform: "win32",
  };
  assert.throws(
    () =>
      stage({
        ...base,
        hooks: {
          ...fakeHooks,
          stageVcRuntime: (args) => {
            calls.push(args);
            return { dir: "C:\\redist", source: "test" };
          },
        },
      }),
    /staging is incomplete.*postgres\/bin\/vcruntime140\.dll/,
  );
  assert.deepEqual(calls[0].files, [
    "vcruntime140.dll",
    "vcruntime140_1.dll",
    "msvcp140.dll",
  ]);
  assert.equal(calls[0].platform, "win32");
  assert.ok(calls[0].postgresDir.endsWith("postgres"));

  const logs = [];
  stage({
    ...base,
    log: (line) => logs.push(line),
    hooks: {
      ...fakeHooks,
      stageVcRuntime: ({ postgresDir, files }) => {
        for (const file of files) {
          write(postgresDir, `bin/${file}`, peStub(X64));
        }
        return { dir: "C:\\redist", source: "test" };
      },
    },
  });
  assert.ok(logs.some((line) => line.includes("[test]")));

  // Elsewhere the step is skipped, not attempted.
  const skipped = [];
  stage({
    ...base,
    platform: "linux",
    log: (line) => skipped.push(line),
    hooks: { ...fakeHooks, stageVcRuntime: () => assert.fail("not on Linux") },
  });
  assert.ok(skipped.includes("skip   postgres/bin"));
});

test("help images: PNG fallback warns, --require-webp fails, cwebp runs the script", () => {
  const repo = fixtureRepo();
  const src = path.join(repo, "website/docs/images");
  const script = path.join(repo, "backend/scripts/convert-help-images.sh");
  const out = path.join(tmp(), "images");
  const warnings = [];
  const kind = stageHelpImages({
    src,
    out,
    script,
    cwebpAvailable: false,
    warn: (w) => warnings.push(w),
  });
  assert.equal(kind, "png");
  assert.deepEqual(fs.readdirSync(out).sort(), ["x.light.png", "x.png"]);
  assert.match(warnings[0], /PNG/);

  assert.throws(
    () =>
      stageHelpImages({
        src,
        out,
        script,
        cwebpAvailable: false,
        requireWebp: true,
      }),
    /--require-webp/,
  );

  const calls = [];
  const run = (cmd, args) => {
    calls.push([cmd, ...args]);
    return { status: 0 };
  };
  assert.equal(
    stageHelpImages({ src, out, script, cwebpAvailable: true, run }),
    "webp",
  );
  assert.equal(calls[0][0], "sh");
  assert.ok(calls[0][1].endsWith("convert-help-images.sh"));
  assert.throws(
    () =>
      stageHelpImages({
        src,
        out,
        script,
        cwebpAvailable: true,
        run: () => ({ status: 1 }),
      }),
    /convert-help-images\.sh failed/,
  );
});

test("postgres: package by platform, and a clear failure when absent", () => {
  assert.equal(
    postgresPackageName("win32", "x64"),
    "@embedded-postgres/windows-x64",
  );
  assert.equal(
    postgresPackageName("linux", "x64"),
    "@embedded-postgres/linux-x64",
  );
  assert.equal(
    postgresPackageName("darwin", "arm64"),
    "@embedded-postgres/darwin-arm64",
  );
  // Intel Macs are not a shipped target.
  assert.throws(() => postgresPackageName("darwin", "x64"), /no embedded/);

  const desktop = tmp();
  assert.throws(
    () =>
      stagePostgres({
        desktopRoot: desktop,
        dest: path.join(tmp(), "pg"),
        platform: "win32",
        arch: "x64",
      }),
    /@embedded-postgres\/windows-x64 is not installed/,
  );
  for (const d of ["bin", "lib", "share"]) {
    write(desktop, `node_modules/@embedded-postgres/windows-x64/native/${d}/f`);
  }
  const dest = path.join(tmp(), "pg");
  stagePostgres({ desktopRoot: desktop, dest, platform: "win32", arch: "x64" });
  assert.ok(fs.existsSync(path.join(dest, "bin/f")));
  assert.equal(sizeOf(path.join(dest, "bin/f")) > 0, true);
});

test("the real manifest loads and rejects a malformed one", () => {
  assert.ok(loadManifest(realManifest).entries.length > 10);
  const bad = path.join(tmp(), "m.json");
  fs.writeFileSync(bad, JSON.stringify({ entries: [{ from: "a", to: "b" }] }));
  assert.throws(() => loadManifest(bad), /"mirrors"/);
});

test("a desktop entry comes from desktop/ and stays out of the layers", () => {
  const manifest = loadManifest(realManifest);
  const desktop = manifest.entries.filter((e) => e.kind === "desktop");
  assert.deepEqual(
    desktop.map((e) => e.to),
    [
      "shell/parent-watch.cjs",
      "shell/backend-deps.cjs",
      "shell/packed-app.cjs",
      "shell/icon.ico",
      "shell/monizeTemplate.png",
      "shell/monizeTemplate@2x.png",
    ],
  );
  const entry = { kind: "desktop", from: "desktop/x.cjs", mirrors: "none: x" };
  for (const bad of [
    { ...entry, to: "backend/x.cjs" },
    { ...entry, to: "frontend/x.cjs" },
    { ...entry, from: "backend/x.cjs", to: "shell/x.cjs" },
  ]) {
    const file = path.join(tmp(), "m.json");
    fs.writeFileSync(file, JSON.stringify({ entries: [bad] }));
    assert.throws(() => loadManifest(file), /desktop entry/);
  }
});

test("only a desktop entry can be limited to a platform, and to a shipped one", () => {
  const entry = {
    kind: "desktop",
    from: "desktop/x.png",
    to: "shell/x.png",
    mirrors: "none: x",
  };
  const load = (given) => {
    const file = path.join(tmp(), "m.json");
    fs.writeFileSync(file, JSON.stringify({ entries: [given] }));
    return loadManifest(file);
  };
  assert.doesNotThrow(() => load({ ...entry, platform: "darwin" }));
  assert.throws(() => load({ ...entry, platform: "mac" }), /unknown platform/);
  assert.throws(
    () =>
      load({ from: "a", to: "backend/a", mirrors: "x", platform: "darwin" }),
    /only a desktop entry/,
  );
});

test("an archive replaces a staged directory by an .asar in the same layer", () => {
  const { entries, archives } = loadManifest(realManifest);
  assert.ok(archives.length > 0);
  for (const bad of [
    { root: "frontend/nope", archive: FRONTEND_ARCHIVE },
    { root: "frontend", archive: "frontend/app.zip" },
    { root: "frontend", archive: "shell/app.asar" },
    { root: "frontend" },
  ]) {
    const file = path.join(tmp(), "m.json");
    fs.writeFileSync(file, JSON.stringify({ entries, archives: [bad] }));
    assert.throws(() => loadManifest(file), /an archive names/);
  }
});

test("a vc-runtime entry lists runtime DLLs and stages under postgres/", () => {
  const entry = {
    kind: "vc-runtime",
    from: "vc-redist/x64",
    to: "postgres/bin",
    files: ["vcruntime140.dll"],
    mirrors: "none: x",
  };
  for (const bad of [
    { ...entry, files: [] },
    { ...entry, files: undefined },
    { ...entry, files: ["kernel32.dll"] },
    { ...entry, files: ["VCRUNTIME140.dll"] },
    { ...entry, to: "backend/bin" },
  ]) {
    const file = path.join(tmp(), "m.json");
    fs.writeFileSync(file, JSON.stringify({ entries: [bad] }));
    assert.throws(() => loadManifest(file), /vc-runtime entry/);
  }
  const file = path.join(tmp(), "m.json");
  fs.writeFileSync(file, JSON.stringify({ entries: [entry] }));
  assert.doesNotThrow(() => loadManifest(file));
});
