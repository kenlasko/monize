import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * Guard test for the page's left and right margin (issue #3276).
 *
 * The margin was `px-4 sm:px-6 lg:px-12`, written out on every page, on the app
 * header and on the pinned bar. It is now one value, `--page-gutter` in
 * `src/app/globals.css`, so a page that writes its own is wider or narrower
 * than the header above it. A row that bleeds to the screen edge cancels the
 * gutter with `-mx-(--page-gutter)`; a literal there scrolls the page sideways.
 */
const sources = import.meta.glob('/src/**/*.tsx', {
  query: '?raw',
  eager: true,
  import: 'default',
}) as Record<string, string>;

// Read from disk: Vitest answers a CSS import, `?raw` included, with an empty string.
const globalsCss = readFileSync(resolve(process.cwd(), 'src/app/globals.css'), 'utf8');

/** Screens that center a card or a message and have no page content to line up. */
const CENTERED_SCREENS: Record<string, string> = {
  '/src/components/auth/AuthShell.tsx': 'the sign-in card, centered on an otherwise empty screen',
  '/src/app/settings/email-receipts/page.tsx': 'a centered progress message shown while redirecting',
};

/** A `<main>` with a literal horizontal padding other than none. */
const LITERAL_MAIN = /<main\b[^>]*[\s"'`:]px-(?!0\b)[\d[]/;
/** The old margin, on whatever element and in whatever order. */
const LITERAL_GUTTER = /\blg:px-(?:8|12)\b/;

/** The page's own vertical padding, which marks a wrapper whatever its element (every `loading.tsx` is a `<div>`). */
const isPageWrapper = (classes: string) => /\bpt-6\b/.test(classes) && /\bpb-8\b/.test(classes);
const LITERAL_PADDING = /(?:^|[\s:])px-(?!0\b)[\d[]/;
/** A literal negative side margin, bare or behind a variant. */
const LITERAL_BLEED = /(?:^|[\s"'`:])-mx-[\d[]/;
/** A back link pulled left on a phone, where the pull is as wide as the gutter. */
const PHONE_BACK_LINK_PULL = /\bmb-2 -ml-\d/;

/** Rows that run to the screen edge by cancelling the gutter. */
const BLEEDING_ROWS = [
  '/src/app/reconcile/page.tsx',
  '/src/app/settings/page.tsx',
  '/src/components/strategies/GemStrategyTabs.tsx',
];

const classStrings = (content: string) =>
  [...content.matchAll(/"([^"\n]*)"|'([^'\n]*)'|`([^`]*)`/g)].map((m) => m[1] ?? m[2] ?? m[3]);

const hasLiteralGutter = (content: string) =>
  LITERAL_MAIN.test(content) ||
  LITERAL_GUTTER.test(content) ||
  classStrings(content).some((classes) => isPageWrapper(classes) && LITERAL_PADDING.test(classes));

describe('page gutter', () => {
  it('is never written as a literal padding', () => {
    const offenders = Object.entries(sources)
      .filter(([path]) => !/\.test\.tsx$/.test(path) && !(path in CENTERED_SCREENS))
      .filter(([, content]) => hasLiteralGutter(content))
      .map(([path]) => path);
    // Write `px-(--page-gutter)`.
    expect(offenders).toEqual([]);
  });

  it('lists only centered screens that still set their own padding', () => {
    const stale = Object.keys(CENTERED_SCREENS).filter((path) => !hasLiteralGutter(sources[path] ?? ''));
    expect(stale).toEqual([]);
  });

  it('is defined, and is read by the header and the pinned bar', () => {
    expect(globalsCss).toMatch(/--page-gutter:\s*[\d.]+rem/);
    expect(sources['/src/components/layout/AppHeader.tsx']).toContain('px-(--page-gutter)');
    expect(sources['/src/components/layout/FloatingPageBar.tsx']).toContain('px-(--page-gutter)');
  });

  it.each(BLEEDING_ROWS)('is cancelled by its own value in %s', (path) => {
    expect(sources[path]).toContain('-mx-(--page-gutter)');
    expect(sources[path]).not.toMatch(LITERAL_BLEED);
  });

  it('is not used up by a back link on a phone', () => {
    const offenders = Object.entries(sources)
      .filter(([, content]) => PHONE_BACK_LINK_PULL.test(content))
      .map(([path]) => path);
    // Write `sm:-ml-1`: a bare `-ml-1` puts the link and its focus ring at the screen edge.
    expect(offenders).toEqual([]);
  });

  it('recognises the padding it replaced', () => {
    expect(hasLiteralGutter('<main className="px-4 sm:px-6 lg:px-12 pt-6 pb-8">')).toBe(true);
    expect(hasLiteralGutter('<main className="mx-auto max-w-lg px-4 py-8">')).toBe(true);
    expect(hasLiteralGutter('<main className="px-(--page-gutter) pt-6 pb-8">')).toBe(false);
    expect(hasLiteralGutter('<div className="px-4 sm:px-6 pt-6 pb-8">')).toBe(true);
    expect(hasLiteralGutter('<div className="pt-6 pb-8 sm:px-6">')).toBe(true);
    expect(hasLiteralGutter('<div className="px-(--page-gutter) pt-6 pb-8">')).toBe(false);
    expect(LITERAL_BLEED.test('className="max-sm:-mx-4 overflow-hidden"')).toBe(true);
    expect(LITERAL_BLEED.test('className="-mx-4 px-4"')).toBe(true);
    expect(LITERAL_BLEED.test('className="-mx-(--page-gutter) sm:mx-0"')).toBe(false);
    expect(PHONE_BACK_LINK_PULL.test('mb-2 -ml-1 inline-flex')).toBe(true);
    expect(PHONE_BACK_LINK_PULL.test('mb-2 sm:-ml-1 inline-flex')).toBe(false);
  });
});
