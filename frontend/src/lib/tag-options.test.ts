import { describe, it, expect } from 'vitest';
import { buildTagEntryFields, buildTagOptions, RECENT_TAG_COUNT } from './tag-options';
import type { Tag, TagUsageMap } from '@/types/tag';

const tag = (id: string, name: string): Tag => ({
  id,
  userId: 'user-1',
  name,
  color: null,
  icon: null,
  createdAt: '2025-01-01T00:00:00Z',
  updatedAt: '2025-01-01T00:00:00Z',
});

const labels = (options: ReturnType<typeof buildTagOptions>) => options.map((o) => o.label);

describe('buildTagOptions', () => {
  it('is plain A-Z, case-insensitive, with no rule when nothing has been used', () => {
    const options = buildTagOptions(
      [tag('1', 'travel'), tag('2', 'Groceries'), tag('3', 'business')],
      {},
    );

    expect(labels(options)).toEqual(['business', 'Groceries', 'travel']);
    expect(options.some((o) => o.separatorAfter)).toBe(false);
  });

  it('puts recently used tags first and a stale project tag in the A-Z list (discussion #708)', () => {
    const tags = [
      tag('h08', 'Holiday 2008'),
      tag('h26', 'Holiday 2026'),
      tag('gro', 'Groceries'),
      tag('aaa', 'Art'),
    ];
    const usage: TagUsageMap = {
      // Heavily used, but long ago: recency outranks frequency.
      h08: { lastUsed: '2008-12-24', count: 500 },
      h26: { lastUsed: '2026-10-01', count: 3 },
      gro: { lastUsed: '2026-09-15', count: 80 },
    };

    const options = buildTagOptions(tags, usage);

    expect(labels(options)).toEqual(['Holiday 2026', 'Groceries', 'Holiday 2008', 'Art']);
    expect(options.filter((o) => o.separatorAfter).map((o) => o.label)).toEqual(['Holiday 2008']);
  });

  it('breaks a tie on date by use count, then by name', () => {
    const tags = [tag('c', 'Charlie'), tag('b', 'bravo'), tag('a', 'Alpha'), tag('z', 'Zulu')];
    const usage: TagUsageMap = {
      a: { lastUsed: '2026-10-01', count: 2 },
      b: { lastUsed: '2026-10-01', count: 2 },
      c: { lastUsed: '2026-10-01', count: 9 },
    };

    expect(labels(buildTagOptions(tags, usage))).toEqual(['Charlie', 'Alpha', 'bravo', 'Zulu']);
  });

  it(`keeps only ${RECENT_TAG_COUNT} in the recent group and lists the overflow A-Z`, () => {
    const names = ['K', 'J', 'I', 'H', 'G', 'F', 'E', 'D', 'C', 'B'];
    const tags = names.map((name) => tag(name, name));
    // K is newest, B oldest: one day apart each.
    const usage: TagUsageMap = Object.fromEntries(
      names.map((name, index) => [name, { lastUsed: `2026-09-${String(20 - index).padStart(2, '0')}`, count: 1 }]),
    );

    const options = buildTagOptions([...tags, tag('A', 'A')], usage);

    expect(labels(options)).toEqual(['K', 'J', 'I', 'H', 'G', 'F', 'E', 'D', 'A', 'B', 'C']);
    expect(options.findIndex((o) => o.separatorAfter)).toBe(RECENT_TAG_COUNT - 1);
  });

  it('draws no rule when every tag is in the recent group', () => {
    const options = buildTagOptions([tag('a', 'A'), tag('b', 'B')], {
      a: { lastUsed: '2026-01-01', count: 1 },
      b: { lastUsed: '2026-02-01', count: 1 },
    });

    expect(labels(options)).toEqual(['B', 'A']);
    expect(options.some((o) => o.separatorAfter)).toBe(false);
  });

  it('ignores usage for a tag that is not in the list', () => {
    const options = buildTagOptions([tag('a', 'A')], { gone: { lastUsed: '2026-01-01', count: 1 } });

    expect(options).toEqual([{ value: 'a', label: 'A' }]);
  });

  it('does not reorder the caller\'s array', () => {
    const tags = [tag('b', 'B'), tag('a', 'A')];

    buildTagOptions(tags, { a: { lastUsed: '2026-01-01', count: 1 } });

    expect(tags.map((t) => t.id)).toEqual(['b', 'a']);
  });
});

describe('buildTagEntryFields', () => {
  const used = { lastUsed: '2026-10-01', count: 1 };

  it('is the plain picker, with no key field, for a user without key:value tags', () => {
    const tags = [tag('1', 'Reimbursable'), tag('2', 'Date night')];
    const usage: TagUsageMap = { 1: used };

    expect(buildTagEntryFields(tags, usage)).toEqual({
      keyFields: [],
      tagOptions: buildTagOptions(tags, usage),
    });
  });

  it('gives each key in use a field of its values, and leaves plain tags in Tags', () => {
    const { keyFields, tagOptions } = buildTagEntryFields(
      [
        tag('japan', 'Project:Holiday Japan'),
        tag('kitchen', 'Project:Kitchen'),
        tag('family', 'Cost Centre:Family'),
        tag('reimb', 'Reimbursable'),
      ],
      { kitchen: used, family: used },
    );

    expect(keyFields.map((f) => [f.key, labels(f.options)])).toEqual([
      ['Cost Centre', ['Family']],
      // The value never used is offered too, after the recent one.
      ['Project', ['Kitchen', 'Holiday Japan']],
    ]);
    expect(labels(tagOptions)).toEqual(['Reimbursable']);
  });

  it('keeps a key no transaction uses in Tags, under its whole name', () => {
    const { keyFields, tagOptions } = buildTagEntryFields(
      [tag('pl', 'country:poland'), tag('japan', 'Project:Japan')],
      { japan: used },
    );

    expect(keyFields.map((f) => f.key)).toEqual(['Project']);
    expect(labels(tagOptions)).toEqual(['country:poland']);
  });

  it('joins spellings of one key that differ in case or spacing', () => {
    const { keyFields, tagOptions } = buildTagEntryFields(
      [tag('a', 'Project:Japan'), tag('b', 'project : Kitchen')],
      { b: used },
    );

    expect(keyFields.map((f) => [f.key, labels(f.options)])).toEqual([
      ['Project', ['Kitchen', 'Japan']],
    ]);
    expect(tagOptions).toEqual([]);
  });

  it('names two tags that share a value in full, so they can be told apart', () => {
    const { keyFields } = buildTagEntryFields(
      [tag('a', 'Project:Japan'), tag('b', 'Project: japan'), tag('c', 'Project:Rome')],
      { a: used },
    );

    expect(labels(keyFields[0].options)).toEqual(['Project:Japan', 'Project: japan', 'Rome']);
  });

  it('leaves a key with no value in Tags, which has no value to show', () => {
    const { keyFields, tagOptions } = buildTagEntryFields([tag('a', 'trip:')], { a: used });

    expect(keyFields).toEqual([]);
    expect(labels(tagOptions)).toEqual(['trip:']);
  });

  it('gives no key a field while usage is unknown', () => {
    const { keyFields, tagOptions } = buildTagEntryFields([tag('a', 'Project:Japan')], {});

    expect(keyFields).toEqual([]);
    expect(labels(tagOptions)).toEqual(['Project:Japan']);
  });
});
