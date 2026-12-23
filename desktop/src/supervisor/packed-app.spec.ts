import { spawnSync } from "child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "fs";
import { tmpdir } from "os";
import { dirname, join } from "path";

import { PACKED_APP_FILE, packedAppPath } from "./packed-app";

/**
 * The packed-app preload against real Node processes. Outside Electron an
 * `.asar` path is an ordinary directory, so directories of those names stand
 * in for the archives, as in backend-deps.spec.ts. What only Electron does
 * (reading the bytes, and access() not finding a directory) is proved by
 * `npm run dev:boot` and by CI's installed application.
 */

const PRELOAD = join(__dirname, "..", "..", "resources", PACKED_APP_FILE);

let resources: string;

function write(rel: string, content: string): void {
  const file = join(resources, rel);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
}

/** Runs a layer's command line behind the preload, in the layer's folder. */
function run(
  layer: "backend" | "frontend",
  ...args: string[]
): { status: number | null; out: string; err: string } {
  mkdirSync(join(resources, layer), { recursive: true });
  const result = spawnSync(
    process.execPath,
    ["--require", join(resources, "shell", PACKED_APP_FILE), ...args],
    { cwd: join(resources, layer), encoding: "utf8" },
  );
  return { status: result.status, out: result.stdout, err: result.stderr };
}

beforeEach(() => {
  resources = realpathSync(mkdtempSync(join(tmpdir(), "monize-packed-app-")));
  mkdirSync(join(resources, "shell"));
  copyFileSync(PRELOAD, join(resources, "shell", PACKED_APP_FILE));
});

afterEach(() => {
  rmSync(resources, { recursive: true, force: true });
});

describe("packedAppPath", () => {
  it("is <resources>/shell/packed-app.cjs in the platform's flavour", () => {
    expect(packedAppPath("C:\\Monize\\resources", "win32")).toBe(
      "C:\\Monize\\resources\\shell\\packed-app.cjs",
    );
    expect(packedAppPath("/opt/monize/resources", "linux")).toBe(
      "/opt/monize/resources/shell/packed-app.cjs",
    );
  });
});

describe("the packed-app preload, with real processes", () => {
  jest.setTimeout(20_000);

  it("runs the backend's own command from the archive, as the main module", () => {
    // db-init.js and db-migrate.js do their work only under this condition.
    write(
      "backend/dist.asar/db-init.js",
      'if (require.main === module) console.log(require("./lib/a"), __dirname);',
    );
    write("backend/dist.asar/lib/a.js", 'module.exports = "a";');

    expect(run("backend", "dist/db-init.js")).toEqual({
      status: 0,
      out: `a ${join(resources, "backend", "dist.asar")}\n`,
      err: "",
    });
  });

  it("runs the frontend's: the log formatter's --require, then a server that enters its own folder", () => {
    write("frontend/app.asar/server-log-format.cjs", "globalThis.pre = 1;");
    write(
      "frontend/app.asar/server.js",
      "process.chdir(__dirname); console.log(globalThis.pre, process.cwd());",
    );

    expect(
      run("frontend", "--require", "./server-log-format.cjs", "server.js"),
    ).toEqual({
      status: 0,
      out: `1 ${join(resources, "frontend")}\n`,
      err: "",
    });
  });

  it("still changes directory anywhere else", () => {
    write("frontend/app.asar/server.js", "");
    write(
      "frontend/probe.js",
      'process.chdir(".."); console.log(process.cwd());',
    );

    expect(run("frontend", "probe.js").out).toBe(`${resources}\n`);
  });

  it("prefers a script on disk to the archive's", () => {
    write("backend/dist/main.js", 'console.log("disk");');
    write("backend/dist.asar/main.js", 'console.log("archive");');

    expect(run("backend", "dist/main.js").out).toBe("disk\n");
  });

  it("redirects only what the command line names, never the application's own require", () => {
    write(
      "backend/dist.asar/main.js",
      `try { require(${JSON.stringify("../dist/only-packed")}); } catch (e) { console.log(e.code); }`,
    );
    write("backend/dist.asar/only-packed.js", "");

    expect(run("backend", "dist/main.js").out).toBe("MODULE_NOT_FOUND\n");
  });

  it("fails as Node does for a script that is in neither place, or with no archive", () => {
    write("backend/dist.asar/main.js", "");
    const missing = run("backend", "dist/nope.js");
    expect(missing.status).toBe(1);
    expect(missing.err).toContain("MODULE_NOT_FOUND");
    expect(missing.err).toContain(join("backend", "dist", "nope.js"));

    rmSync(join(resources, "backend"), { recursive: true });
    const unpacked = run("backend", "dist/main.js");
    expect(unpacked.status).toBe(1);
    expect(unpacked.err).toContain("MODULE_NOT_FOUND");
  });

  it("finds an archived directory that access() alone does not, and still refuses the rest", () => {
    // Electron's access() says ENOENT for a directory in an archive; plain
    // Node has no archives, so the case is made with a stand-in for it.
    write(
      "shell/electron-access.cjs",
      [
        'const fs = require("fs");',
        "const real = fs.promises.access;",
        "fs.promises.access = async (p, mode) => {",
        '  if (String(p).includes(".asar") && fs.statSync(p).isDirectory())',
        '    throw Object.assign(new Error("ENOENT"), { code: "ENOENT" });',
        "  return real(p, mode);",
        "};",
      ].join("\n"),
    );
    write("backend/dist.asar/i18n/locales/en.json", "{}");
    write(
      "backend/dist.asar/main.js",
      [
        'const fs = require("fs");',
        'const { join } = require("path");',
        "const ask = (...p) => fs.promises.access(...p).then(() => 'found', (e) => e.code);",
        "(async () => {",
        '  console.log(await ask(join(__dirname, "i18n", "locales") + "/"));',
        '  console.log(await ask(join(__dirname, "i18n"), fs.constants.W_OK));',
        '  console.log(await ask(join(__dirname, "nope")));',
        "})();",
      ].join("\n"),
    );

    const result = spawnSync(
      process.execPath,
      [
        "--require",
        join(resources, "shell", "electron-access.cjs"),
        "--require",
        join(resources, "shell", PACKED_APP_FILE),
        "dist/main.js",
      ],
      { cwd: join(resources, "backend"), encoding: "utf8" },
    );
    expect(`${result.stdout}${result.stderr}`).toBe("found\nENOENT\nENOENT\n");
  });
});
