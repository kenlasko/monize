import { createHash } from "crypto";
import { existsSync, readFileSync } from "fs";
import { dirname, join } from "path";

import { resolveDataDir } from "./app-paths";
import {
  CONFIG_FILE,
  isSetAsideDatabase,
  OWNED_TOP_LEVEL,
  PGDATA_DIR,
  TOMBSTONE_FILE,
} from "./move/layout";
import {
  LOCATION_SECTION,
  locationFileFor,
  serializeLocation,
} from "./move/location";
import { journalFileFor } from "./move/records";
import { QUIT_FLAG } from "./shell/launch-args";
import { MAC_BUILDS_ARE_SIGNED, macDownloadUrl } from "./shell/mac-app";
import { QUIT_WAIT_MS } from "./shell/quit-wait";
import { INIT_MARKER } from "./supervisor/postgres-context";

/**
 * The installer is built on Windows only and the disk image on macOS only, so
 * the parts of their configuration that the application's own code depends on
 * are held here, where every platform runs them: what is packed, what is left
 * out, and the names the NSIS include shares with the TypeScript.
 */

const desktopRoot = join(__dirname, "..");
const read = (file: string): string =>
  readFileSync(join(desktopRoot, file), "utf8");

const config = read("electron-builder.yml");
const nsh = read("build/installer.nsh");
const manifest = JSON.parse(read("staging-manifest.json")) as {
  entries: { to: string }[];
};
const pkg = JSON.parse(read("package.json")) as {
  main: string;
  scripts: Record<string, string>;
  dependencies: Record<string, string>;
  devDependencies: Record<string, string>;
};

/** The lines of one top-level YAML block, without its key line. */
function block(key: string): string {
  const match = new RegExp(`^${key}:\\n((?:[ #].*\\n|\\n)+)`, "m").exec(config);
  expect({ key, found: match !== null }).toEqual({ key, found: true });
  return match?.[1] ?? "";
}

describe("electron-builder.yml", () => {
  it("ships every staged directory as a resource, from staging/ itself", () => {
    const resources = block("extraResources");
    // electron-builder drops a node_modules at the root of a `from`, so a
    // per-directory entry would ship the backend without its dependencies.
    expect(resources).toMatch(/^ {2}- from: staging\n {4}to: \.\n/);
    expect(resources).not.toMatch(/from: staging\//);
    const shipped = [...resources.matchAll(/^ {6}- (\w+)\/\*\*$/gm)].map(
      (m) => m[1],
    );
    const staged = [
      ...new Set(manifest.entries.map((entry) => entry.to.split("/")[0])),
    ];
    expect(shipped.sort()).toEqual(staged.sort());
  });

  it("packs the compiled shell and leaves out tests and the PostgreSQL packages", () => {
    const files = block("files");
    expect(pkg.main).toBe("dist/electron-main.js");
    for (const line of [
      "- package.json",
      "- dist/**",
      '- "!dist/test-support{,/**}"',
      '- "!dist/**/*.spec.js"',
      '- "!dist/**/*.fake.js"',
      '- "!**/node_modules/@embedded-postgres{,/**}"',
    ]) {
      expect(files).toContain(line);
    }
    expect(config).toMatch(/^asar: true$/m);
  });

  it("builds a per-user x64 NSIS installer with the updater's metadata", () => {
    const nsis = block("nsis");
    for (const line of [
      "oneClick: false",
      "perMachine: false",
      "allowToChangeInstallationDirectory: true",
      "include: build/installer.nsh",
      "artifactName: Monize-Setup-${version}.${ext}",
      "deleteAppDataOnUninstall: false",
    ]) {
      expect(nsis).toContain(`  ${line}\n`);
    }
    // Left on (the default), so the build writes the blockmap the updater
    // downloads differences with.
    expect(nsis).not.toMatch(/differentialPackage:\s*false/);
    expect(block("win")).toMatch(/target: nsis\n\s+arch:\n\s+- x64\n/);
    expect(block("publish")).toMatch(
      /provider: github\n\s+owner: kenlasko\n\s+repo: monize\n/,
    );
    expect(config).not.toMatch(/^electronVersion:/m);
    expect(pkg.devDependencies.electron).toMatch(/^\d+\.\d+\.\d+$/);
    expect(pkg.devDependencies["electron-builder"]).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it("names the setup program Monize Setup, and only the setup program", () => {
    // The installer's FileDescription (what Task Manager shows) is the
    // package description; Monize.exe's is productName.
    expect(block("extraMetadata").trim()).toBe("description: Monize Setup");
    expect(config).toMatch(/^productName: Monize$/m);
    // The template's shortcut and "Installed apps" comments use the same
    // value, so installer.nsh puts the application's name back there.
    expect(nsh).toMatch(
      /!ifdef APP_DESCRIPTION\n\s+!undef APP_DESCRIPTION\n!endif\n!define APP_DESCRIPTION "Monize"\n/,
    );
  });

  it("stages the backend's dependencies as the one archive the backend-deps preload reads", () => {
    // pack-deps.mjs names the archive, the manifest stages it, and the
    // preload in <resources>/shell/ looks for it one directory up.
    const packDeps = read("scripts/lib/pack-deps.mjs");
    const preload = read("resources/backend-deps.cjs");
    const deps = (manifest.entries as { kind?: string; to: string }[]).filter(
      (entry) => entry.kind === "backend-deps",
    );
    expect(packDeps).toContain(
      'export const BACKEND_DEPS_ARCHIVE = "backend/node_modules.asar";',
    );
    expect(deps.map((entry) => entry.to)).toEqual([
      "backend/node_modules.asar",
    ]);
    expect(preload).toContain(
      'path.join(__dirname, "..", "backend", "node_modules.asar")',
    );
    expect(block("extraResources")).toContain("      - backend/**\n");
  });

  it("packs the layers into the archives the packed-app preload starts them from", () => {
    const { archives } = manifest as unknown as {
      archives: { root: string; archive: string }[];
    };
    const literal = (path: string): string =>
      ["..", ...path.split("/")].map((part) => `"${part}"`).join(", ");
    const preload = read("resources/packed-app.cjs");
    const known = [
      ...preload.matchAll(
        /dir: path\.join\(__dirname, (.+)\),\n\s+archive: path\.join\(__dirname, (.+)\),/g,
      ),
    ].map(([, dir, archive]) => [dir, archive]);

    expect(archives.map(({ root }) => root)).toEqual([
      "backend/dist",
      "frontend",
    ]);
    expect(known).toEqual(
      archives.map(({ root, archive }) => [literal(root), literal(archive)]),
    );
  });

  it("is what the installed-application smoke test looks for", () => {
    // smoke-install.ps1 runs only on Windows, in the last job of the desktop build.
    const smoke = read("scripts/smoke-install.ps1");
    const { entries, archives } = manifest as unknown as {
      entries: { kind?: string; to: string }[];
      archives: { root: string; archive: string }[];
    };
    const staged = [
      ...entries
        .map(({ to }) => to)
        .filter((to) => /^(shell\/.*\.cjs|.*\.asar)$/.test(to)),
      ...archives.map(({ archive }) => archive),
    ];
    for (const to of staged) {
      expect(smoke).toContain(`'resources\\${to.replace(/\//g, "\\")}'`);
    }
    for (const { root } of archives) {
      const loose = `'resources\\${root.replace(/\//g, "\\")}\\`;
      expect(smoke.replace(/\\[^\\']+\.asar'/g, "")).not.toContain(loose);
    }
    expect(smoke).toContain(
      `'${/^!define MONIZE_PARTIAL_FILE "(.+)"$/m.exec(nsh)?.[1]}'`,
    );
  });

  it("is what the macOS smoke test looks for", () => {
    const smoke = read("scripts/smoke-install-mac.mjs");
    const { entries, archives } = manifest as unknown as {
      entries: { to: string; platform?: string }[];
      archives: { archive: string }[];
    };
    const staged = [
      ...entries
        .filter(({ platform }) => platform !== "win32")
        .map(({ to }) => to)
        .filter((to) => /^(shell\/|.*\.asar$)/.test(to)),
      ...archives.map(({ archive }) => archive),
    ];
    for (const to of staged) {
      expect(smoke).toContain(`  "${to}",\n`);
    }
  });

  it("builds an Apple Silicon disk image, named as the update offer names it", () => {
    const mac = block("mac");
    const name = /^ {2}artifactName: (.+)$/m.exec(block("dmg"))?.[1] ?? "";
    expect(mac).toMatch(/- target: dmg\n\s+arch:\n\s+- arm64\n/);
    expect(mac).not.toMatch(/- (x64|universal)$/m);
    const file = name
      .replace("${version}", "1.25.0")
      .replace("${arch}", "arm64")
      .replace("${ext}", "dmg");
    expect(macDownloadUrl("1.25.0")).toBe(
      `https://github.com/kenlasko/monize/releases/download/v1.25.0/${file}`,
    );
  });

  it("installs its own updates on macOS only in builds that are signed", () => {
    const mac = block("mac");
    // Ad hoc, never `null`: Apple Silicon calls an unsealed download "damaged".
    expect(/^ {2}identity: "-"$/m.test(mac)).toBe(!MAC_BUILDS_ARE_SIGNED);
    expect(mac).not.toMatch(/^ {2}identity: null/m);
    // The hardened runtime refuses libraries that no team signed.
    expect(/^ {2}hardenedRuntime: false$/m.test(mac)).toBe(
      !MAC_BUILDS_ARE_SIGNED,
    );
    // macOS's updater installs from a zip, never from the disk image.
    expect(/- target: zip$/m.test(mac)).toBe(MAC_BUILDS_ARE_SIGNED);
  });

  it("names build resources that exist", () => {
    for (const file of [
      "build/icon.ico",
      "build/icon.icns",
      "build/installer.nsh",
    ]) {
      expect(config).toContain(file);
      expect({ file, exists: existsSync(join(desktopRoot, file)) }).toEqual({
        file,
        exists: true,
      });
    }
  });
});

describe("the dist script", () => {
  it("typechecks, builds, stages with WebP required, then packages without publishing", () => {
    expect(pkg.scripts.dist).toBe(
      "npm run typecheck && npm run build && npm run stage -- --require-webp && electron-builder --win --publish never",
    );
  });

  it("differs from the one CI runs only in where the staged files come from", () => {
    expect(pkg.scripts["dist:staged"]).toBe(
      pkg.scripts.dist.replace("--require-webp", "--postgres-only"),
    );
  });

  it("is the same for macOS, but for what electron-builder makes", () => {
    for (const [mac, windows] of [
      ["dist:mac", "dist"],
      ["dist:mac:staged", "dist:staged"],
    ]) {
      expect(pkg.scripts[mac]).toBe(
        pkg.scripts[windows].replace("--win", "--mac"),
      );
    }
  });
});

describe("build/installer.nsh", () => {
  const define = (name: string): string | undefined =>
    new RegExp(`^!define ${name} "?([^"\\n]+)"?$`, "m").exec(nsh)?.[1];

  it("protects the folder the application keeps its data in", () => {
    const dataDir = resolveDataDir({
      env: { LOCALAPPDATA: "C:\\Users\\a\\AppData\\Local" },
      platform: "win32",
      isPackaged: true,
      resourcesPath: "C:\\x\\resources",
      desktopRoot: "C:\\x",
      homeDir: "C:\\Users\\a",
    });
    expect(dataDir).toBe(
      `C:\\Users\\a\\AppData\\Local\\${define("MONIZE_DATA_DIR_NAME")}`,
    );
  });

  it("stops the application with the flag the shell understands, and outwaits it", () => {
    expect(nsh).toContain(
      `'"$INSTDIR\\\${APP_EXECUTABLE_FILENAME}" ${QUIT_FLAG}'`,
    );
    expect(Number(define("MONIZE_QUIT_TIMEOUT_MS"))).toBeGreaterThan(
      QUIT_WAIT_MS,
    );
  });

  describe("unpacking straight into the installation folder", () => {
    const extract = read("build/extract-in-place.nsh");
    const templates = join(
      dirname(require.resolve("app-builder-lib/package.json")),
      "templates",
      "nsis",
    );
    const template = (file: string): string =>
      readFileSync(join(templates, file), "utf8");
    const macro = (text: string, name: string): string =>
      new RegExp(`^!macro ${name}\\b[\\s\\S]*?^!macroend`, "m").exec(
        text,
      )?.[0] ?? "";

    it("replaces the template's macro, inside the section, after it is defined and before it is used", () => {
      const section = template("installSection.nsh");
      const at = (text: string): number => {
        const index = section.indexOf(text);
        expect({ text, found: index >= 0 }).toEqual({ text, found: true });
        return index;
      };
      expect(extract).toMatch(
        /^!macroundef extractUsing7za\n!macro extractUsing7za FILE\n/m,
      );
      expect(macro(nsh, "customCheckAppRunning")).toContain(
        '!include "${BUILD_RESOURCES_DIR}\\extract-in-place.nsh"',
      );
      expect(at("!include installer.nsh")).toBeLessThan(
        at("!insertmacro CHECK_APP_RUNNING"),
      );
      expect(at("!insertmacro CHECK_APP_RUNNING")).toBeLessThan(
        at("!insertmacro installApplicationFiles"),
      );
      expect(at("!insertmacro uninstallOldVersion")).toBeLessThan(
        at("!insertmacro installApplicationFiles"),
      );
    });

    it("still replaces the macro it was written against", () => {
      // An electron-builder upgrade changed how the application is unpacked:
      // read the new macro, bring build/extract-in-place.nsh in line with it,
      // then record it here.
      const original = macro(
        template("include/extractAppPackage.nsh"),
        "extractUsing7za",
      ).replace(/\r\n/g, "\n");
      expect(createHash("sha256").update(original).digest("hex")).toBe(
        "f4f4d581a1de189c21c7026a828612f7f2ebb7750e88bf7b4aff797d6fc1df4e",
      );
    });

    it("writes each file once: nothing is unpacked to the temp folder and copied", () => {
      const code = extract.replace(/^\s*;.*$/gm, "");
      expect(code).toContain(
        'SetOutPath $INSTDIR\n    Nsis7z::Extract "${FILE}"',
      );
      expect(code).not.toMatch(/CopyFiles|PLUGINSDIR/);
    });

    it("fails rather than finishes when files are missing, and can then be run again", () => {
      expect(extract).toContain("${If} $R0 < ${APP_64_UNPACKED_SIZE}");
      expect(extract).toMatch(
        /\/SD IDCANCEL[^\n]*\n\s*SetErrorLevel 2\n\s*Quit/,
      );
      const mark = '"$INSTDIR\\${MONIZE_PARTIAL_FILE}"';
      const created = extract.indexOf(`FileOpen $R0 ${mark} w`);
      const removed = extract.indexOf(`Delete ${mark}`);
      expect(created).toBeGreaterThan(-1);
      expect(created).toBeLessThan(extract.indexOf('Nsis7z::Extract "$'));
      expect(removed).toBeGreaterThan(extract.indexOf("Quit"));
      // The folder check lets a folder that carries the mark through.
      expect(nsh).toContain(
        '${AndIfNot} ${FileExists} "$0\\${MONIZE_PARTIAL_FILE}"',
      );
      // And Setup does not wait for the Monize.exe in it, which may not be able
      // to start without the files that are missing. A folder with an
      // uninstaller is a finished installation whatever else is in it: a mark
      // that outlived its Setup must not cost a running Monize its clean quit.
      expect(macro(nsh, "monizeStopRunningApp")).toContain(
        `\${If} \${FileExists} "$INSTDIR\\\${APP_EXECUTABLE_FILENAME}"\n` +
          `    \${If} \${FileExists} "$INSTDIR\\\${UNINSTALL_FILENAME}"\n` +
          `    \${OrIfNot} \${FileExists} ${mark}\n`,
      );
    });
  });

  it("defines the hooks the template inserts, each once", () => {
    for (const hook of [
      "customHeader",
      "customInit",
      "customInstallMode",
      "customCheckAppRunning",
      "customInstall",
      "customUnInstall",
      "customUnInstallSection",
    ]) {
      const count = nsh.split(`\n!macro ${hook}\n`).length - 1;
      expect({ hook, count }).toEqual({ hook, count: 1 });
    }
  });

  it("removes data only from the unticked checkbox or the explicit switch, never on an update", () => {
    expect(nsh).toMatch(/Section \/o "un\.\$\{MONIZE_TXT_REMOVE_DATA\}"/);
    expect(define("MONIZE_REMOVE_DATA_SWITCH")).toBe("--remove-data");
    const remove = /Function un\.MonizeRemoveData\n([\s\S]*?)FunctionEnd/.exec(
      nsh,
    )?.[1];
    expect(remove).toMatch(
      /^\s*;.*\n\s*;.*\n\s*\$\{If\} \$\{isUpdated\}\n\s*Return/,
    );
  });

  describe("the moved data folder", () => {
    it("finds the pointer where the shell writes it, and reads the keys it writes", () => {
      const dataDir = "C:\\Users\\a\\AppData\\Local\\Monize";
      expect(locationFileFor(dataDir)).toBe(
        `${dataDir}${define("MONIZE_LOCATION_SUFFIX")}`,
      );
      expect(journalFileFor(dataDir)).toBe(
        `${dataDir}${define("MONIZE_JOURNAL_SUFFIX")}`,
      );
      expect(define("MONIZE_LOCATION_SECTION")).toBe(LOCATION_SECTION);
      const written = serializeLocation({
        dataDir: "D:\\Monize",
        previousDataDir: dataDir,
        state: "confirmed",
        movedAt: "2026-11-13T10:00:00.000Z",
      })
        .subarray(2)
        .toString("utf16le");
      for (const key of ["dataDir", "previousDataDir"]) {
        expect(written).toContain(`\r\n${key}=`);
        expect(nsh).toContain(`"\${MONIZE_LOCATION_SECTION}" "${key}"`);
      }
    });

    it("protects it like the default folder: every data folder is tried", () => {
      const relation =
        /Function \$\{MONIZE_UN\}MonizeRelationToData\n([\s\S]*?)FunctionEnd/.exec(
          nsh,
        )?.[1];
      for (const folder of [
        "$monizeDataDir",
        "$monizeDataDirAlt",
        "$monizeDataDirMoved",
        "$monizeDataDirPrev",
      ]) {
        expect(relation).toContain(
          `!insertmacro monizeTryRelation ${folder}\n`,
        );
      }
    });

    it("recognises a moved folder by what the shell puts in one, and removes only that", () => {
      const remove =
        /Function un\.MonizeRemoveMovedFolder\n([\s\S]*?)FunctionEnd/.exec(
          nsh,
        )?.[1] ?? "";
      expect(define("MONIZE_INIT_MARKER")).toBe(INIT_MARKER);
      expect(remove).toContain(`\${FileExists} "$0\\${CONFIG_FILE}"`);
      expect(remove).toContain(
        `\${FileExists} "$0\\${PGDATA_DIR}\\\${MONIZE_INIT_MARKER}"`,
      );
      const removed = [
        ...remove.matchAll(/(?:RMDir \/r|Delete) "\$0\\([^"]+)"/g),
      ]
        .map((match) => match[1])
        .sort();
      expect(removed).toEqual([...OWNED_TOP_LEVEL, TOMBSTONE_FILE].sort());
      // The folder itself goes only when that left it empty.
      expect(remove).toMatch(/\n\s*RMDir "\$0"\n/);
      expect(remove).not.toMatch(/RMDir \/r "\$0"/);
    });

    it("removes the databases that were put aside, by the shell's own names", () => {
      const time = "20261228T120514697Z";
      expect(define("MONIZE_ASIDE_TIME_LENGTH")).toBe(String(time.length));
      const prefixes = [
        ...nsh.matchAll(
          /Push "\$0"\n\s*Push "([^"]+)"\n\s*Call un\.MonizeRemoveSetAside/g,
        ),
      ].map((match) => match[1]);
      expect(prefixes).toEqual(["pgdata.damaged-", "pgdata.incomplete-"]);
      const runner = readFileSync(
        join(__dirname, "supervisor", "postgres-datadir.ts"),
        "utf8",
      );
      for (const prefix of prefixes) {
        expect(isSetAsideDatabase(`${prefix}${time}`)).toBe(true);
        expect(runner).toContain(prefix.slice(PGDATA_DIR.length) + "${");
      }
    });

    it("removes it, the copy a move left, and the pointer, only with the data", () => {
      const remove =
        /Function un\.MonizeRemoveData\n([\s\S]*?)FunctionEnd/.exec(nsh)?.[1];
      expect(remove).toMatch(
        /Push \$monizeDataDirMoved\n\s*Call un\.MonizeRemoveMovedFolder/,
      );
      expect(remove).toMatch(
        /Push \$monizeDataDirPrev\n\s*Call un\.MonizeRemoveMovedFolder/,
      );
      expect(remove).toContain(
        'Delete "$monizeDataDir${MONIZE_LOCATION_SUFFIX}"',
      );
      // Nothing else in the file deletes a moved folder.
      expect(nsh.split("Call un.MonizeRemoveMovedFolder").length - 1).toBe(2);
    });
  });
});
