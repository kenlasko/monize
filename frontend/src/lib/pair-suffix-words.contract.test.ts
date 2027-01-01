import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PAIR_SUFFIX_WORDS } from './pair-suffix-words';

const repoRoot = join(__dirname, '..', '..', '..');
const messagesDir = join(__dirname, '..', 'i18n', 'messages');

/**
 * The server strips a pair's suffix to match and rename accounts and the client
 * strips it to display them. A word only one side knows shows a name the other
 * cannot resolve.
 */
describe('PAIR_SUFFIX_WORDS contract', () => {
  const source = readFileSync(
    join(repoRoot, 'backend', 'src', 'accounts', 'pair-suffix-words.ts'),
    'utf8',
  );

  it.each(['cash', 'brokerage'] as const)('equals the backend list for %s', (half) => {
    const list = new RegExp(`\\b${half}: \\[([^\\]]*)\\]`).exec(source);
    expect(list).not.toBeNull();
    const words = [...list![1].matchAll(/"([^"]*)"/g)].map((m) => m[1]);
    expect(words.length).toBeGreaterThan(0);
    expect(PAIR_SUFFIX_WORDS[half]).toEqual(words);
  });
});

describe('the nameSuffix words of every catalog', () => {
  // `xx` is the generated pseudo-locale; it never ships in production.
  const catalogs = readdirSync(messagesDir)
    .filter((locale) => locale !== 'xx')
    .map((locale) => [locale, join(messagesDir, locale, 'accounts.json')] as const)
    .filter(([, file]) => existsSync(file));

  it.each(catalogs)('%s: are on the append-only list', (_locale, file) => {
    const { nameSuffix } = JSON.parse(readFileSync(file, 'utf8')) as {
      nameSuffix?: { cash?: string; brokerage?: string };
    };
    for (const half of ['cash', 'brokerage'] as const) {
      const word = nameSuffix?.[half];
      // A regional variant inherits the word from its base.
      if (word !== undefined) expect(PAIR_SUFFIX_WORDS[half]).toContain(word);
    }
  });
});
