/**
 * KEY:VALUE tag convention (frontend mirror of the backend
 * `tag-key-value.util.ts`).
 *
 * A tag name may encode a namespaced dimension by embedding a single colon,
 * e.g. `country:poland` -> key `country`, value `poland`. Plain tags (no
 * colon) have no key. Keep this in sync with the backend parser: both must
 * agree so a tag renders and filters the same way on either side.
 */

export interface ParsedTag {
  /** Namespace key (original case) or null for a plain label. */
  key: string | null;
  /** Value under the key (original case), or null when key present but empty. */
  value: string | null;
}

export function parseTag(name: string): ParsedTag {
  const raw = (name ?? "").trim();
  const idx = raw.indexOf(":");
  if (idx === -1) return { key: null, value: null };

  const key = raw.slice(0, idx).trim();
  if (key === "") return { key: null, value: null };

  const value = raw.slice(idx + 1).trim();
  return { key, value: value === "" ? null : value };
}

/** True when the tag name follows the `key:value` (or `key:`) convention. */
export function isKeyValueTag(name: string): boolean {
  return parseTag(name).key !== null;
}

/** Case-folded key for grouping/comparison. Null for plain-label tags. */
export function normalizeTagKey(name: string): string | null {
  const { key } = parseTag(name);
  return key === null ? null : key.toLowerCase();
}

/** Distinct namespace keys present in a set of tag names, case-folded, sorted. */
export function collectTagKeys(names: Iterable<string>): string[] {
  const keys = new Set<string>();
  for (const name of names) {
    const key = normalizeTagKey(name);
    if (key !== null) keys.add(key);
  }
  return [...keys].sort();
}

/**
 * Distinct namespace keys as the user first spelled them (`Project`, not
 * `project`), one per case-folded key, sorted case-insensitively: what a
 * picker offers, since the server compares keys case-insensitively anyway.
 */
export function collectTagKeySpellings(names: Iterable<string>): string[] {
  const keys = new Map<string, string>();
  for (const name of names) {
    const { key } = parseTag(name);
    if (key !== null && !keys.has(key.toLowerCase())) keys.set(key.toLowerCase(), key);
  }
  return [...keys.values()].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
}

/**
 * Distinct values the user has under one tag key, original case, sorted. The
 * key matches case-insensitively, like the server's tag-key predicates; a tag
 * whose value is empty (`key:`) carries no value and is skipped.
 */
export function collectTagValues(names: Iterable<string>, key: string): string[] {
  const wanted = key.trim().toLowerCase();
  const values = new Set<string>();
  for (const name of names) {
    const parsed = parseTag(name);
    if (parsed.key !== null && parsed.value !== null && parsed.key.toLowerCase() === wanted) {
      values.add(parsed.value);
    }
  }
  return [...values].sort((a, b) => a.localeCompare(b));
}

/**
 * A chosen key and value as a report request's tag filter; null unless both
 * are chosen, since the server rejects one without the other.
 */
export function tagFilterParams(filter: {
  tagKey: string;
  tagValue: string;
}): { tagKey: string; tagValue: string } | null {
  return filter.tagKey !== '' && filter.tagValue !== ''
    ? { tagKey: filter.tagKey, tagValue: filter.tagValue }
    : null;
}
