import {
  validateReceiptParserDefinition,
  type ReceiptParserValidationError,
} from "./receipt-parser.validation";
import type { ReceiptParserDefinition } from "./receipt-parser.types";

/**
 * How many times a draft is trimmed and checked again. Each pass removes at
 * least one part, and removing a part can only expose a problem in the part
 * holding it (an emptied list, a section left without its shape), which the
 * next pass removes: the depth of a definition is far below this.
 */
const MAX_PASSES = 8;

export interface ReadableDefinition {
  /** The draft with every part the validator refused removed, validated. */
  definition: ReceiptParserDefinition;
  /** What the validator refused in the draft as sent; empty when nothing was set aside. */
  setAside: ReceiptParserValidationError[];
}

type Segment = { key: string; index?: number };

/** `items.record[0].line[1]` as `items`, `record[0]`, `line[1]`; null for a path this cannot walk. */
function segmentsOf(path: string): Segment[] | null {
  if (path === "") return null;
  const segments: Segment[] = [];
  for (const part of path.split(".")) {
    const match = /^([A-Za-z]\w*)(?:\[(\d+)\])?$/.exec(part);
    if (!match) return null;
    segments.push(
      match[2] === undefined
        ? { key: match[1] }
        : { key: match[1], index: Number(match[2]) },
    );
  }
  return segments;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Where a problem's part is held: the deepest list entry on its path (the
 * pattern line `total[0]` for `total[0].label`), else the key it names. The
 * root and `version` hold the whole definition, which cannot be set aside.
 */
function removalOf(
  path: string,
): { parent: Segment[]; key: string; index?: number } | null {
  const segments = segmentsOf(path);
  if (segments === null || segments[0].key === "version") return null;
  let last = segments.length - 1;
  for (let at = segments.length - 1; at >= 0; at--) {
    if (segments[at].index !== undefined) {
      last = at;
      break;
    }
  }
  const target = segments[last];
  return {
    parent: segments.slice(0, last),
    key: target.key,
    index: target.index,
  };
}

/** A copy of `draft` without the parts at `paths`, or null when none of them could be removed. */
function withoutParts(
  draft: Record<string, unknown>,
  paths: readonly string[],
): Record<string, unknown> | null {
  const copy = structuredClone(draft);
  const removals = paths
    .map(removalOf)
    .filter((removal) => removal !== null)
    // Later entries of one list first, so an earlier removal does not shift a later index.
    .sort((a, b) => (b.index ?? -1) - (a.index ?? -1));
  let removed = false;
  const seen = new Set<string>();
  for (const removal of removals) {
    const id = JSON.stringify(removal);
    if (seen.has(id)) continue;
    seen.add(id);
    let holder: unknown = copy;
    for (const segment of removal.parent) {
      if (!isRecord(holder)) break;
      holder = holder[segment.key];
      if (segment.index !== undefined) {
        holder = Array.isArray(holder) ? holder[segment.index] : undefined;
      }
    }
    if (!isRecord(holder) || !(removal.key in holder)) continue;
    const value = holder[removal.key];
    if (removal.index === undefined) {
      delete holder[removal.key];
      removed = true;
    } else if (Array.isArray(value) && removal.index < value.length) {
      value.splice(removal.index, 1);
      // An emptied list is the same as none: an empty one is refused (`empty`).
      if (value.length === 0) delete holder[removal.key];
      removed = true;
    }
  }
  return removed ? copy : null;
}

/**
 * What a profile still being written reads: the draft with each part the
 * validator refuses set aside (a pattern line without its capture, a section
 * left half-filled), so the parts that are complete are read and marked in
 * the email while the rest is typed. Validated with `reading` (the checks that
 * the profile can BOOK what it reads are skipped). Null when nothing readable
 * is left (the draft is not an object, names another version, or a problem
 * names no part that can be removed): the caller refuses it as `validate` does.
 * Only a read uses this; a save and a test still refuse the whole draft.
 */
export function readableDefinition(input: unknown): ReadableDefinition | null {
  if (!isRecord(input)) return null;
  let draft: Record<string, unknown> = input;
  let setAside: ReceiptParserValidationError[] | null = null;
  for (let pass = 0; pass < MAX_PASSES; pass++) {
    const validation = validateReceiptParserDefinition(draft, {
      reading: true,
    });
    if (validation.ok) {
      return { definition: validation.definition, setAside: setAside ?? [] };
    }
    setAside ??= validation.errors;
    const next = withoutParts(
      draft,
      validation.errors.map((error) => error.path),
    );
    if (next === null) return null;
    draft = next;
  }
  return null;
}
