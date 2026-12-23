import { Buffer } from "node:buffer";

/**
 * Just enough of the macOS executable format to thin a universal binary to
 * one processor and to read which libraries an image loads. Written here
 * rather than run through Apple's `lipo` and `otool`, so that the staging rules
 * are tested on Linux, where every other desktop spec runs.
 */

const FAT_MAGIC = 0xcafebabe;
const MACHO_64_MAGIC = 0xfeedfacf;
/** A Java class file starts with the same four bytes; its next word is larger. */
const MAX_FAT_SLICES = 16;
const HEADER_64_SIZE = 32;

export const CPU_TYPES = { arm64: 0x0100000c, x64: 0x01000007 };

/** The load commands that name another library this image needs. */
const LOAD_DYLIB = new Set([0x0c, 0x80000018, 0x8000001f, 0x80000023]);
const LC_RPATH = 0x8000001c;

/** `{ cpu, offset, size }` for each processor in the file; [] when not Mach-O. */
export function machoSlices(buffer) {
  if (buffer.length < HEADER_64_SIZE) return [];
  if (buffer.readUInt32LE(0) === MACHO_64_MAGIC) {
    return [{ cpu: buffer.readUInt32LE(4), offset: 0, size: buffer.length }];
  }
  if (buffer.readUInt32BE(0) !== FAT_MAGIC) return [];
  const count = buffer.readUInt32BE(4);
  if (count > MAX_FAT_SLICES) return [];
  return Array.from({ length: count }, (_, i) => {
    const at = 8 + i * 20;
    return {
      cpu: buffer.readUInt32BE(at),
      offset: buffer.readUInt32BE(at + 8),
      size: buffer.readUInt32BE(at + 12),
    };
  });
}

/** Whether the file's bytes hold code for `arch` (`arm64` or `x64`). */
export function machoSupports(buffer, arch) {
  return machoSlices(buffer).some(({ cpu }) => cpu === CPU_TYPES[arch]);
}

/**
 * The part of a universal binary for one processor, as a file of its own. A
 * code signature is stored inside each part, so it stays valid. Null when the
 * file has no code for `arch`.
 */
export function thinMacho(buffer, arch) {
  const slice = machoSlices(buffer).find(({ cpu }) => cpu === CPU_TYPES[arch]);
  return slice === undefined
    ? null
    : Buffer.from(buffer.subarray(slice.offset, slice.offset + slice.size));
}

/** The libraries a thin image loads at start and the paths `@rpath` stands for. */
export function machoLinks(image) {
  if (
    image.length < HEADER_64_SIZE ||
    image.readUInt32LE(0) !== MACHO_64_MAGIC
  ) {
    throw new Error("not a thin 64-bit Mach-O image");
  }
  const libraries = [];
  const rpaths = [];
  let at = HEADER_64_SIZE;
  for (let i = image.readUInt32LE(16); i > 0; i -= 1) {
    const command = image.readUInt32LE(at);
    const size = image.readUInt32LE(at + 4);
    if (LOAD_DYLIB.has(command) || command === LC_RPATH) {
      const from = at + image.readUInt32LE(at + 8);
      const text = image.toString("utf8", from, at + size).split("\0", 1)[0];
      (command === LC_RPATH ? rpaths : libraries).push(text);
    }
    at += size;
  }
  return { libraries, rpaths };
}
