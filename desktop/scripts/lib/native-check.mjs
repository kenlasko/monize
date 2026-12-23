import { Buffer } from "node:buffer";
import fs from "node:fs";
import path from "node:path";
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

/**
 * Every native library under `dir` that x64 Windows could not load, as paths
 * relative to `dir`. The Windows files are staged on Linux in CI, so a package
 * that resolves its binary from the build machine would ship a Linux one, and
 * nothing would notice until that code path runs on a person's PC.
 */
export function foreignNatives(dir) {
  return fs
    .readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && NATIVE.test(entry.name))
    .map((entry) => path.join(entry.parentPath, entry.name))
    .filter((file) => peMachine(readHead(file)) !== MACHINE_X64)
    .map((file) => path.relative(dir, file).split(path.sep).join("/"))
    .sort();
}
