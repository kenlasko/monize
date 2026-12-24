// Self-test for the macOS part of the staging: the Mach-O reader, the cut of
// the PostgreSQL package to one processor, and the icon container.
// Run: node --test scripts/slim-mac-postgres.test.mjs
import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  CPU_TYPES,
  machoLinks,
  machoSlices,
  machoSupports,
  thinMacho,
} from "./lib/macho.mjs";
import { slimMacPostgres } from "./lib/slim-mac-postgres.mjs";
import { ICNS_TYPES, icnsFile } from "./make-icon.mjs";

const LC_LOAD_DYLIB = 0x0c;
const LC_ID_DYLIB = 0x0d;
const LC_RPATH = 0x8000001c;

/** One load command whose payload is a string, padded to eight bytes. */
function command(type, text, textAt) {
  const size = Math.ceil((textAt + text.length + 1) / 8) * 8;
  const out = Buffer.alloc(size);
  out.writeUInt32LE(type >>> 0, 0);
  out.writeUInt32LE(size, 4);
  out.writeUInt32LE(textAt, 8);
  out.write(text, textAt);
  return out;
}

/** A thin image loading `libraries`, with `content` standing in for its code. */
function image({ cpu = "arm64", libraries = [], rpaths = [], content = "" }) {
  const commands = [
    // Its own name, which is not something it loads.
    command(LC_ID_DYLIB, "@rpath/self.dylib", 24),
    ...libraries.map((name) => command(LC_LOAD_DYLIB, name, 24)),
    ...rpaths.map((name) => command(LC_RPATH, name, 12)),
  ];
  const head = Buffer.alloc(32);
  head.writeUInt32LE(0xfeedfacf, 0);
  head.writeUInt32LE(CPU_TYPES[cpu], 4);
  head.writeUInt32LE(commands.length, 16);
  return Buffer.concat([head, ...commands, Buffer.from(content)]);
}

/** A universal binary of the given `[cpu, image]` pairs. */
function universal(...parts) {
  const head = Buffer.alloc(4096);
  head.writeUInt32BE(0xcafebabe, 0);
  head.writeUInt32BE(parts.length, 4);
  let offset = head.length;
  parts.forEach(([cpu, data], i) => {
    const at = 8 + i * 20;
    head.writeUInt32BE(CPU_TYPES[cpu], at);
    head.writeUInt32BE(offset, at + 8);
    head.writeUInt32BE(data.length, at + 12);
    offset += data.length;
  });
  return Buffer.concat([head, ...parts.map(([, data]) => data)]);
}

const both = (spec) =>
  universal(
    ["x64", image({ ...spec, cpu: "x64" })],
    ["arm64", image({ ...spec, cpu: "arm64" })],
  );

/** A package directory holding `files`, a map of path to bytes. */
function packageDir(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "monize-slim-test-"));
  for (const [name, data] of Object.entries(files)) {
    const file = path.join(dir, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, data);
  }
  return dir;
}

const names = (dir) =>
  fs
    .readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => !entry.isDirectory())
    .map((entry) =>
      path
        .relative(dir, path.join(entry.parentPath, entry.name))
        .split(path.sep)
        .join("/"),
    )
    .sort();

const SYSTEM = "/usr/lib/libSystem.B.dylib";

test("machoSlices reads thin and universal images, and nothing else", () => {
  const arm = image({});
  assert.deepEqual(
    machoSlices(both({})).map(({ cpu }) => cpu),
    [CPU_TYPES.x64, CPU_TYPES.arm64],
  );
  assert.equal(machoSlices(arm).length, 1);
  assert.ok(machoSupports(both({}), "x64"));
  assert.ok(!machoSupports(arm, "x64"));
  assert.deepEqual(machoSlices(Buffer.from("#!/bin/sh\n".repeat(9))), []);
  assert.deepEqual(machoSlices(Buffer.alloc(3)), []);
  // A Java class file starts with the universal binary's four bytes.
  const java = Buffer.alloc(64);
  java.writeUInt32BE(0xcafebabe, 0);
  java.writeUInt32BE(65, 4);
  assert.deepEqual(machoSlices(java), []);
});

test("thinMacho returns one processor's part, byte for byte", () => {
  const spec = { libraries: [SYSTEM], content: "code" };
  assert.deepEqual(
    thinMacho(both(spec), "arm64"),
    image({ ...spec, cpu: "arm64" }),
  );
  assert.equal(thinMacho(image({ cpu: "x64" }), "arm64"), null);
});

test("machoLinks names what an image loads and where it looks", () => {
  const libraries = [SYSTEM, "@rpath/libpq.5.dylib"];
  const rpaths = ["@loader_path/../lib"];
  assert.deepEqual(machoLinks(image({ libraries, rpaths })), {
    libraries,
    rpaths,
  });
  assert.throws(() => machoLinks(both({})), /not a thin/);
});

test("the package is cut to one processor, what loads, and one copy of each library", (t) => {
  if (process.platform === "win32") {
    t.skip(
      "symlinks need a privilege on Windows, where no Mac build is staged",
    );
    return;
  }
  const rpaths = ["@loader_path/../lib"];
  const icu = both({ libraries: [SYSTEM], content: "icu" });
  const dir = packageDir({
    "bin/postgres": both({
      libraries: ["@rpath/libicu.77.dylib", SYSTEM],
      rpaths,
    }),
    "lib/libicu.dylib": icu,
    "lib/libicu.77.dylib": icu,
    "lib/libicu.77.1.dylib": icu,
    "lib/libpq.5.dylib": both({
      libraries: ["@loader_path/libicu.77.1.dylib"],
      content: "pq",
    }),
    "lib/libpq-oauth.dylib": both({
      libraries: ["/usr/local/lib/libcurl.4.dylib"],
    }),
    "lib/postgresql/dblink.dylib": both({
      libraries: ["@loader_path/../libpq.5.dylib"],
    }),
    "lib/postgresql/plperl.dylib": both({
      libraries: ["/Library/edb/languagepack/Perl/libperl.dylib"],
    }),
    "share/postgresql/postgres.bki": "catalog",
  });
  const result = slimMacPostgres({ dir, arch: "arm64" });

  assert.deepEqual(names(dir), [
    "bin/postgres",
    "lib/libicu.77.1.dylib",
    "lib/libicu.77.dylib",
    "lib/libpq.5.dylib",
    "lib/postgresql/dblink.dylib",
    "share/postgresql/postgres.bki",
  ]);
  assert.deepEqual(result, {
    removed: ["plperl.dylib"],
    libraries: 2,
    linked: 1,
  });
  // Relative, so it still holds wherever the application is copied.
  assert.equal(
    fs.readlinkSync(path.join(dir, "lib/libicu.77.dylib")),
    "libicu.77.1.dylib",
  );
  const server = fs.readFileSync(path.join(dir, "bin/postgres"));
  assert.deepEqual(
    machoSlices(server).map(({ cpu }) => cpu),
    [CPU_TYPES.arm64],
  );
});

test("a program or a loaded library that could not start fails the staging", () => {
  const curl = ["/usr/local/lib/libcurl.4.dylib"];
  assert.throws(
    () =>
      slimMacPostgres({
        dir: packageDir({ "bin/postgres": both({ libraries: curl }) }),
        arch: "arm64",
      }),
    /postgres loads \/usr\/local\/lib\/libcurl/,
  );
  assert.throws(
    () =>
      slimMacPostgres({
        dir: packageDir({
          "bin/initdb": both({ libraries: ["@loader_path/../lib/a.dylib"] }),
          "lib/a.dylib": both({ libraries: curl }),
        }),
        arch: "arm64",
      }),
    /a\.dylib loads/,
  );
  assert.throws(
    () =>
      slimMacPostgres({
        dir: packageDir({ "bin/postgres": image({ cpu: "x64" }) }),
        arch: "arm64",
      }),
    /no arm64 code/,
  );
});

test("the macOS icon holds every size, each PNG as large as its type says", () => {
  const icon = fs.readFileSync(
    path.join(
      path.dirname(fileURLToPath(import.meta.url)),
      "../build/icon.icns",
    ),
  );
  assert.equal(icon.toString("latin1", 0, 4), "icns");
  assert.equal(icon.readUInt32BE(4), icon.length);
  const images = [];
  for (let at = 8; at < icon.length; at += icon.readUInt32BE(at + 4)) {
    const data = icon.subarray(at + 8, at + icon.readUInt32BE(at + 4));
    assert.equal(data.toString("latin1", 1, 4), "PNG");
    images.push({ type: icon.toString("latin1", at, at + 4), data });
  }
  assert.deepEqual(
    images.map(({ type, data }) => [type, data.readUInt32BE(16)]),
    ICNS_TYPES,
  );
  assert.deepEqual(icnsFile(images), icon);
});
