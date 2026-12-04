import { useSyncExternalStore } from 'react';
import { createListenerSet } from '@/lib/helpers/create-listener-set';
import { ICON_KEYWORDS } from './icon-keywords';

/** Lucide's search tags by icon name (`lucide-static/tags.json`). */
export type IconTags = Readonly<Record<string, readonly string[]>>;

let tags: IconTags | null = null;
let pending: Promise<IconTags> | null = null;
const listeners = createListenerSet();

/**
 * Load the search tags once per page, in their own chunk. Only the picker
 * needs them, so a page that merely draws icons never fetches them.
 */
export function loadIconTags(): Promise<IconTags> {
  if (tags) return Promise.resolve(tags);
  if (!pending) {
    pending = import('lucide-static/tags.json')
      .then((mod) => {
        tags = (mod.default ?? mod) as unknown as IconTags;
        listeners.notify();
        return tags;
      })
      .catch((error: unknown) => {
        pending = null;
        throw error;
      });
  }
  return pending;
}


/** The search tags, or `null` until loaded; starts the load on first use. */
export function useIconTags(): IconTags | null {
  const current = useSyncExternalStore(
    listeners.subscribe,
    () => tags,
    () => null,
  );
  if (!current && typeof window !== 'undefined') {
    loadIconTags().catch(() => undefined);
  }
  return current;
}

/** Lower-case words of a name or query, split on anything not a letter or digit. */
function words(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

/** One word's English singular, for the plurals finance names use. */
export function singular(word: string): string {
  if (word.length > 4 && word.endsWith('ies')) return `${word.slice(0, -3)}y`;
  if (word.length > 4 && /(ches|shes|xes|sses)$/.test(word)) return word.slice(0, -2);
  if (word.length > 3 && word.endsWith('s') && !word.endsWith('ss')) return word.slice(0, -1);
  return word;
}

/**
 * The word and its candidate singulars. "-ses" is ambiguous ("bonuses" drops
 * "es", "licenses" drops "s"), and so is "-ies" ("utilities" becomes "-y",
 * "movies" drops only the "s"), so both strips are tried.
 */
export function singularVariants(word: string): string[] {
  const variants = [word, singular(word)];
  if (word.length > 4 && word.endsWith('ses')) variants.push(word.slice(0, -2));
  if (word.length > 4 && word.endsWith('ies')) variants.push(word.slice(0, -1));
  return [...new Set(variants)];
}

function scoreWord(word: string, name: string, nameParts: readonly string[], iconTags: readonly string[]): number {
  if (name === word) return 100;
  if (name.startsWith(word)) return 80;
  if (nameParts.includes(word)) return 60;
  if (nameParts.some((part) => part.startsWith(word))) return 40;
  if (iconTags.includes(word)) return 30;
  if (iconTags.some((tag) => tag.startsWith(word))) return 15;
  return 0;
}

export interface IconSearchResult {
  /** The best matches, at most `limit`. */
  readonly names: string[];
  /** How many icons matched in all. */
  readonly total: number;
}

/**
 * Icons whose name or tags match every word of `query`, best first: an exact
 * name, then a name prefix, a whole word of the name, a word prefix, an exact
 * tag, a tag prefix; ties go to the shorter name.
 */
export function searchIcons(
  query: string,
  names: readonly string[],
  iconTags: IconTags | null,
  limit: number,
): IconSearchResult {
  const queryWords = words(query);
  if (queryWords.length === 0) return { names: [], total: 0 };
  const whole = queryWords.join('-');

  const scored: { name: string; score: number }[] = [];
  for (const name of names) {
    const parts = name.split('-');
    const nameTags = iconTags?.[name] ?? [];
    let score = name === whole ? 100 : 0;
    let all = true;
    for (const word of queryWords) {
      const s = scoreWord(word, name, parts, nameTags);
      if (s === 0) {
        all = false;
        break;
      }
      score += s;
    }
    if (all) scored.push({ name, score });
  }
  scored.sort((a, b) => b.score - a.score || a.name.length - b.name.length || a.name.localeCompare(b.name));
  return { names: scored.slice(0, limit).map((r) => r.name), total: scored.length };
}

/** Words that say nothing about what a category or tag is for. */
const STOP_WORDS = new Set([
  'a',
  'an',
  'and',
  'the',
  'of',
  'for',
  'to',
  'in',
  'on',
  'my',
  'our',
  'other',
  'others',
  'misc',
  'miscellaneous',
  'general',
  'various',
  'expense',
  'expenses',
  'payment',
  'payments',
  'cost',
  'costs',
  'report',
  'monthly',
  'yearly',
  'annual',
]);

const KEYWORD_WEIGHT = 200;
const NAME_PART_WEIGHT = 40;
const TAG_WEIGHT = 25;

/**
 * Icons that fit an element's name (a category, tag or report), best first.
 * Each meaningful word of the name, and its singular, scores: the curated
 * finance keyword map highest (earlier entries more), then a whole word of an
 * icon's name, then an exact Lucide tag. The scores add up across words, so
 * "Car Insurance" ranks a shield and a car above either alone.
 */
export function suggestIcons(
  elementName: string,
  names: readonly string[],
  iconTags: IconTags | null,
  limit: number,
): string[] {
  const nameWords = words(elementName).filter((w) => !STOP_WORDS.has(w));
  if (nameWords.length === 0) return [];
  const available = new Set(names);
  const scores = new Map<string, number>();
  const add = (icon: string, score: number) => {
    if (!available.has(icon)) return;
    scores.set(icon, (scores.get(icon) ?? 0) + score);
  };

  for (const raw of nameWords) {
    const variants = singularVariants(raw);
    // Own keys only: a name word such as "constructor" must not reach
    // Object.prototype through the map.
    const keywordIcons =
      variants.map((v) => (Object.hasOwn(ICON_KEYWORDS, v) ? ICON_KEYWORDS[v] : undefined)).find(Boolean) ?? [];
    keywordIcons.forEach((icon, rank) => add(icon, KEYWORD_WEIGHT - rank * 10));

    for (const name of names) {
      // A curated icon keeps its curated rank; a tag it also carries must
      // not lift the second choice over the first.
      if (keywordIcons.includes(name)) continue;
      const parts = name.split('-');
      if (variants.some((v) => parts.includes(v))) add(name, NAME_PART_WEIGHT);
      else if (iconTags && variants.some((v) => iconTags[name]?.includes(v))) add(name, TAG_WEIGHT);
    }
  }

  return [...scores.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].length - b[0].length || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([name]) => name);
}
