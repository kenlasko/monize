import { describe, it, expect, beforeAll } from 'vitest';
import { loadIconNodes } from './icon-set';
import { loadIconTags, searchIcons, singular, singularVariants, suggestIcons, type IconTags } from './icon-search';

let names: string[];
let tags: IconTags;

beforeAll(async () => {
  names = Object.keys(await loadIconNodes());
  tags = await loadIconTags();
});

describe('searchIcons', () => {
  it('ranks an exact name first', () => {
    expect(searchIcons('car', names, tags, 10).names[0]).toBe('car');
  });

  it('finds an icon by one of its tags', () => {
    expect(searchIcons('gas', names, tags, 10).names[0]).toBe('fuel');
    expect(searchIcons('restaurant', names, tags, 20).names).toContain('utensils');
  });

  it('requires every word to match', () => {
    const { names: found } = searchIcons('piggy bank', names, tags, 10);
    expect(found[0]).toBe('piggy-bank');
    expect(found.every((n) => n.includes('piggy') || tags[n]?.some((t) => t.startsWith('piggy')))).toBe(true);
  });

  it('caps the list and reports the full count', () => {
    const result = searchIcons('a', names, tags, 5);
    expect(result.names).toHaveLength(5);
    expect(result.total).toBeGreaterThan(5);
  });

  it('matches nothing for an empty query or nonsense', () => {
    expect(searchIcons('   ', names, tags, 10)).toEqual({ names: [], total: 0 });
    expect(searchIcons('zzqqxx', names, tags, 10).total).toBe(0);
  });

  it('still searches names before the tags have loaded', () => {
    expect(searchIcons('wallet', names, null, 10).names[0]).toBe('wallet');
  });
});

describe('suggestIcons', () => {
  it.each([
    ['Groceries', 'shopping-cart'],
    ['Dining Out', 'utensils'],
    ['Rent', 'house'],
    ['Gas & Fuel', 'fuel'],
    ['Pet Care', 'paw-print'],
    ['Daycare', 'baby'],
    ['Internet', 'wifi'],
    ['Salary', 'banknote'],
    ['Charitable Donations', 'hand-heart'],
    ['Taxes', 'landmark'],
  ])('suggests %s -> %s first', (name, icon) => {
    expect(suggestIcons(name, names, tags, 8)[0]).toBe(icon);
  });

  it('adds scores across words, so a two-word name ranks both ideas high', () => {
    const top = suggestIcons('Car Insurance', names, tags, 4);
    expect(top).toEqual(expect.arrayContaining(['car', 'shield']));
  });

  it('falls back to Lucide names and tags for words outside the keyword map', () => {
    expect(suggestIcons('Bicycle repairs', names, tags, 8)).toContain('wrench');
    expect(suggestIcons('Boat', names, tags, 8)).toContain('sailboat');
  });

  it('never reaches Object.prototype through the keyword map', () => {
    expect(() => suggestIcons('Constructor', names, tags, 8)).not.toThrow();
    expect(() => suggestIcons('Constructors toString', names, tags, 8)).not.toThrow();
  });

  it('matches a keyword through an -es plural after a single s', () => {
    expect(suggestIcons('Bonuses', names, tags, 8)[0]).toBe('award');
  });

  it('suggests nothing for an empty or stop-word-only name', () => {
    expect(suggestIcons('', names, tags, 8)).toEqual([]);
    expect(suggestIcons('Other Misc', names, tags, 8)).toEqual([]);
  });

  it('never suggests an icon that does not exist', () => {
    const suggested = suggestIcons('Groceries Rent Salary Pets', names.slice(0, 50), tags, 8);
    expect(suggested.every((n) => names.slice(0, 50).includes(n))).toBe(true);
  });
});

describe('singularVariants', () => {
  it('tries both strips for a -ses plural', () => {
    expect(singularVariants('bonuses')).toEqual(['bonuses', 'bonuse', 'bonus']);
    expect(singularVariants('licenses')).toContain('license');
  });

  it('tries both strips for a -ies plural', () => {
    expect(singularVariants('movies')).toContain('movie');
    expect(singularVariants('utilities')).toContain('utility');
  });
});

describe('singular', () => {
  it.each([
    ['groceries', 'grocery'],
    ['utilities', 'utility'],
    ['taxes', 'tax'],
    ['bills', 'bill'],
    ['lunches', 'lunch'],
    ['gas', 'gas'],
    ['glass', 'glass'],
    ['bus', 'bus'],
  ])('%s -> %s', (word, expected) => {
    expect(singular(word)).toBe(expected);
  });
});
