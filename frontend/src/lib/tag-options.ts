import type { MultiSelectOption } from '@/components/ui/MultiSelect';
import type { Tag, TagUsageMap } from '@/types/tag';
import { collectTagKeySpellings, normalizeTagKey, parseTag } from '@/lib/tag-key-value';

/** How many recently used tags lead a picker before the A-Z list. */
export const RECENT_TAG_COUNT = 8;

const foldedKey = (tag: Tag) => normalizeTagKey(tag.name);

const byName = (a: Tag, b: Tag) =>
  a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });

/** Newest first. `YYYY-MM-DD` orders as plain text, so no locale collation. */
const byDateDesc = (a: string, b: string) => (a < b ? 1 : a > b ? -1 : 0);

/**
 * Options for a picker that applies tags to a transaction (components reach
 * it through `useTagPickerOptions`): the `RECENT_TAG_COUNT` tags used most
 * recently (latest transaction date, then most uses, then name), a group
 * rule, then every other tag A-Z. Nothing is
 * dropped, so a finished project's tag still turns up when searched for; it
 * just stops sitting at the top. MultiSelect keeps this order while filtering,
 * so a search lists recent matches first, and drops the rule while searching.
 * Without usage (none recorded, or the lookup failed) the list is plain A-Z.
 */
export function buildTagOptions(tags: Tag[], usage: TagUsageMap): MultiSelectOption[] {
  const recent = tags
    .filter((tag) => usage[tag.id])
    .sort((a, b) =>
      byDateDesc(usage[a.id].lastUsed, usage[b.id].lastUsed) ||
      usage[b.id].count - usage[a.id].count ||
      byName(a, b))
    .slice(0, RECENT_TAG_COUNT);

  const recentIds = new Set(recent.map((tag) => tag.id));
  const rest = tags.filter((tag) => !recentIds.has(tag.id)).sort(byName);

  return [
    ...recent.map((tag, index) => ({
      value: tag.id,
      label: tag.name,
      separatorAfter: index === recent.length - 1 && rest.length > 0,
    })),
    ...rest.map((tag) => ({ value: tag.id, label: tag.name })),
  ];
}

/** One `key:value` key with a field of its own on the transaction form. */
export interface TagKeyField {
  /** The key as the user spells it: the field's label. */
  key: string;
  /** The key's tags, each labelled with its value (its whole name where two share one). */
  options: MultiSelectOption[];
}

/**
 * A key's options named by value. `Project:Japan` and `Project: Japan` are two
 * tags with one value, so options that share a value keep their whole names:
 * two rows reading "Japan" would hide which tag is being picked.
 */
function labelByValue(options: MultiSelectOption[]): MultiSelectOption[] {
  const valueOf = (option: MultiSelectOption) => parseTag(option.label).value ?? option.label;
  const counts = new Map<string, number>();
  for (const option of options) {
    const folded = valueOf(option).toLowerCase();
    counts.set(folded, (counts.get(folded) ?? 0) + 1);
  }
  return options.map((option) =>
    counts.get(valueOf(option).toLowerCase()) === 1
      ? { ...option, label: valueOf(option) }
      : option,
  );
}

/** Whether any tag names a value under a key, so might belong in a key's field. */
export function hasKeyValueTags(tags: Tag[]): boolean {
  return tags.some((tag) => parseTag(tag.name).value !== null);
}

export interface TagEntryFields {
  /** One field per key in use, A-Z; empty for a user without `key:value` tags. */
  keyFields: TagKeyField[];
  /** What the Tags field lists: every tag no key field holds. */
  tagOptions: MultiSelectOption[];
}

/**
 * How the transaction form offers a user's tags (issue #3300): a field for each
 * `key:value` key, and the Tags field for the rest. A key earns a field once
 * one of its tags is on a transaction, so a key used only on securities
 * (`country:`) stays in the Tags field, and so does a tag with no value
 * (`trip:`). Every tag is in exactly one field. Without usage (none recorded,
 * or the lookup failed) no key has a field and Tags lists everything.
 */
export function buildTagEntryFields(tags: Tag[], usage: TagUsageMap): TagEntryFields {
  const valued = tags.filter((tag) => parseTag(tag.name).value !== null);
  const usedKeys = new Set(
    valued.filter((tag) => usage[tag.id]).map((tag) => foldedKey(tag)),
  );
  const keyed = valued.filter((tag) => usedKeys.has(foldedKey(tag)));
  const keyedIds = new Set(keyed.map((tag) => tag.id));

  return {
    keyFields: collectTagKeySpellings(keyed.map((tag) => tag.name)).map((key) => ({
      key,
      options: labelByValue(
        buildTagOptions(
          keyed.filter((tag) => foldedKey(tag) === key.toLowerCase()),
          usage,
        ),
      ),
    })),
    tagOptions: buildTagOptions(
      tags.filter((tag) => !keyedIds.has(tag.id)),
      usage,
    ),
  };
}
