import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { machoLinks, machoSlices, thinMacho } from "./macho.mjs";

/** Libraries macOS itself provides, on every Mac. */
const FROM_SYSTEM = /^(\/usr\/lib\/|\/System\/Library\/)/;

function filesUnder(dir) {
  return fs
    .readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath, entry.name));
}

/**
 * Where a library `file` loads is found, as dyld looks for it: a path of
 * macOS's own answers null, one under this directory answers the path, and
 * anything else answers undefined, because no person's Mac has it.
 */
function resolveLibrary(name, file, rpaths) {
  if (FROM_SYSTEM.test(name)) return null;
  const here = path.dirname(file);
  const expand = (text) =>
    text.startsWith("@loader_path")
      ? path.join(here, text.slice("@loader_path".length))
      : text;
  const candidates = name.startsWith("@rpath/")
    ? rpaths.map((dir) => path.join(expand(dir), name.slice("@rpath/".length)))
    : name.startsWith("@loader_path/")
      ? [expand(name)]
      : [];
  return candidates.find((candidate) => fs.existsSync(candidate));
}

/**
 * Cuts the staged macOS PostgreSQL to what one kind of Mac loads. The package
 * is universal and holds up to three full copies of each library, one per
 * version name (`libicudata.dylib`, `.77.dylib`, `.77.1.dylib`): 325 MB, all
 * of which the person would download, copy to Applications and wait for macOS
 * to check on the first launch.
 *
 * 1. Every image keeps its `arch` part only.
 * 2. A server module that loads a library no Mac has is removed: PL/Perl,
 *    PL/Python and PL/Tcl want the publisher's own language packs. A program,
 *    or a library something still loads, in that state fails the run instead.
 * 3. A library nothing left loads is removed.
 * 4. Copies of one library become one file and symlinks to it. The names are
 *    still needed, because the images refer to one library by different ones,
 *    and as links the system loads it once rather than once per name.
 */
export function slimMacPostgres({ dir, arch, log = () => {} }) {
  const lib = path.join(dir, "lib");
  const modules = path.join(lib, "postgresql");
  const links = new Map();
  for (const file of filesUnder(dir)) {
    const bytes = fs.readFileSync(file);
    const slices = machoSlices(bytes);
    if (slices.length === 0) continue;
    const thin = thinMacho(bytes, arch);
    if (thin === null) throw new Error(`${file} has no ${arch} code`);
    if (thin.length !== bytes.length) fs.writeFileSync(file, thin);
    links.set(file, machoLinks(thin));
  }

  const needs = new Map();
  const removed = [];
  for (const [file, { libraries, rpaths }] of links) {
    const found = libraries
      .map((name) => ({ name, target: resolveLibrary(name, file, rpaths) }))
      .filter(({ target }) => target !== null);
    if (
      path.dirname(file) === modules &&
      found.some(({ target }) => target === undefined)
    ) {
      fs.rmSync(file);
      removed.push(path.basename(file));
    } else {
      needs.set(file, found);
    }
  }

  const isRoot = (file) => path.dirname(file) !== lib;
  const reached = new Set();
  const queue = [...needs.keys()].filter(isRoot);
  while (queue.length > 0) {
    const file = queue.pop();
    if (reached.has(file)) continue;
    reached.add(file);
    for (const { name, target } of needs.get(file) ?? []) {
      if (target === undefined) {
        throw new Error(
          `${file} loads ${name}, which neither the PostgreSQL package nor macOS has`,
        );
      }
      queue.push(target);
    }
  }

  const kept = new Map();
  let linked = 0;
  // The longest name first: it carries the full version, so it is the file.
  const libraries = [...links.keys()]
    .filter((file) => !isRoot(file))
    .sort((a, b) => b.length - a.length || (a < b ? -1 : 1));
  for (const file of libraries) {
    if (!reached.has(file)) {
      fs.rmSync(file);
      continue;
    }
    const hash = createHash("sha256")
      .update(fs.readFileSync(file))
      .digest("hex");
    const original = kept.get(hash);
    if (original === undefined) {
      kept.set(hash, file);
    } else {
      fs.rmSync(file);
      fs.symlinkSync(path.basename(original), file);
      linked += 1;
    }
  }
  log(
    `       ${arch} only; ${kept.size} libraries, ${linked} links; left out ${removed.sort().join(", ") || "no module"}`,
  );
  return { removed, libraries: kept.size, linked };
}
