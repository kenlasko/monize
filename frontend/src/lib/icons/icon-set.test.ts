import { describe, it, expect } from 'vitest';
import { FALLBACK_ICON, loadIconNodes, resolveIconName, type IconNodes } from './icon-set';

const available: IconNodes = {
  house: [['path', { d: 'M0 0' }]],
  bolt: [['path', { d: 'M1 1' }]],
  zap: [['path', { d: 'M2 2' }]],
  plane: [['path', { d: 'M3 3' }]],
  [FALLBACK_ICON]: [['path', { d: 'M4 4' }]],
};

describe('resolveIconName', () => {
  it('keeps a Lucide name', () => {
    expect(resolveIconName('house', available)).toBe('house');
  });

  it('maps a legacy name that is not a Lucide name', () => {
    expect(resolveIconName('home', available)).toBe('house');
  });

  it('never re-maps a Lucide name that shares a legacy one', () => {
    expect(resolveIconName('bolt', available)).toBe('bolt');
  });

  it('maps a seeded emoji, with or without U+FE0F', () => {
    expect(resolveIconName('\u2708', available)).toBe('plane');
    expect(resolveIconName('\u2708\uFE0F', available)).toBe('plane');
  });

  it('ignores surrounding whitespace', () => {
    expect(resolveIconName(' house ', available)).toBe('house');
  });

  it('falls back for an unknown value, a legacy target the set lacks, or an inherited key', () => {
    expect(resolveIconName('nope', available)).toBe(FALLBACK_ICON);
    expect(resolveIconName('cash', available)).toBe(FALLBACK_ICON);
    expect(resolveIconName('toString', available)).toBe(FALLBACK_ICON);
    expect(resolveIconName('constructor', available)).toBe(FALLBACK_ICON);
    expect(resolveIconName('__proto__', available)).toBe(FALLBACK_ICON);
  });
});

describe('loadIconNodes', () => {
  it('loads the set once and hands every caller the same object', async () => {
    const [a, b] = await Promise.all([loadIconNodes(), loadIconNodes()]);
    expect(a).toBe(b);
    expect(Object.keys(a).length).toBeGreaterThan(2000);
  });
});
