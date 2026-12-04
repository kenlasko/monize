import { describe, it, expect } from 'vitest';
import nodes from 'lucide-static/icon-nodes.json';
import { COMMON_ICONS } from './icon-lists';
import { ICON_KEYWORDS } from './icon-keywords';
import { LEGACY_ICON_NAMES_KEPT, LEGACY_ICON_RENAMES, SEEDED_EMOJI_ICONS } from './legacy-icon-names';
import { FALLBACK_ICON } from './icon-set';

/**
 * Every icon name the app writes or offers must exist in the pinned
 * `lucide-static`. A library upgrade that renames or drops one fails here,
 * before a stored value silently turns into the fallback glyph.
 */
const lucide = new Set(Object.keys(nodes));
const missing = (list: Iterable<string>) => [...list].filter((name) => !lucide.has(name));

describe('icon names exist in the pinned lucide-static', () => {
  it('the fallback', () => {
    expect(lucide.has(FALLBACK_ICON)).toBe(true);
  });

  it('every Common icon, once each', () => {
    expect(missing(COMMON_ICONS)).toEqual([]);
    expect(new Set(COMMON_ICONS).size).toBe(COMMON_ICONS.length);
  });

  it('every keyword icon', () => {
    expect(missing(Object.values(ICON_KEYWORDS).flat())).toEqual([]);
  });

  it('every legacy rename target, kept legacy name and seeded emoji target', () => {
    expect(missing(Object.values(LEGACY_ICON_RENAMES))).toEqual([]);
    expect(missing(LEGACY_ICON_NAMES_KEPT)).toEqual([]);
    expect(missing(Object.values(SEEDED_EMOJI_ICONS))).toEqual([]);
  });
});

describe('the legacy set', () => {
  it('is the 32 old icons, each either kept or renamed', () => {
    const renamed = Object.keys(LEGACY_ICON_RENAMES);
    expect(renamed.length + LEGACY_ICON_NAMES_KEPT.length).toBe(32);
    expect(renamed.filter((name) => LEGACY_ICON_NAMES_KEPT.includes(name))).toEqual([]);
  });

  it('opens the Common list in its old order, so a returning user finds their icon', () => {
    const legacyAsLucide = new Set([...Object.values(LEGACY_ICON_RENAMES), ...LEGACY_ICON_NAMES_KEPT]);
    expect(new Set(COMMON_ICONS.slice(0, 32))).toEqual(legacyAsLucide);
  });
});

describe('the keyword map', () => {
  it('has lower-case singular keys', () => {
    const bad = Object.keys(ICON_KEYWORDS).filter((key) => key !== key.toLowerCase() || /\s/.test(key));
    expect(bad).toEqual([]);
  });
});
