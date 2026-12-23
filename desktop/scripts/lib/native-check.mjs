import { Buffer } from "node:buffer";
import fs from "node:fs";
import path from "node:path";
import { machoSupports } from "./macho.mjs";
import { MACHINE_X64, peMachine } from "./pe.mjs";

/** File names an operating system loads as machine code. */
const NATIVE = /\.(node|dll|dylib|so(\.\d+)*)$/i;

function readHead(file) {
  const fd = fs.openSync(file, "r");
  try {
    const head = Buffer.alloc(4096);
    return head.subarray(0, fs.readSync(fd, head, 0, head.length, 0));
  } finally {
    fs.closeSync(fd);
  }
}

/** The shipped targets: what loads on each, and what to call it. */
const TARGETS = {
  win32: {
    name: "x64 Windows",
    loads: (head) => peMachine(head) === MACHINE_X64,
  },
  darwin: {
    name: "Apple Silicon macOS",
    loads: (head) => machoSupports(head, "arm64"),
  },
};

/** What the check calls a platform, or undefined for one that is not shipped. */
export function nativeTargetName(platform) {
  return TARGETS[platform]?.name;
}

/**
 * Every native library under `dir` that the shipped target of `platform` could
 * not load, as paths relative to `dir`. The Windows and macOS files are staged
 * on Linux in CI, so a package that resolves its binary from the build machine
 * would ship a Linux one, and nothing would notice until that code path runs on
 * a person's computer.
 */
export function foreignNatives(dir, platform) {
  const { loads } = TARGETS[platform];
  return fs
    .readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && NATIVE.test(entry.name))
    .map((entry) => path.join(entry.parentPath, entry.name))
    .filter((file) => !loads(readHead(file)))
    .map((file) => path.relative(dir, file).split(path.sep).join("/"))
    .sort();
}
