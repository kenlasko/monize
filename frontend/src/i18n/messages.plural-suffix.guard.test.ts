import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

/**
 * No message may take an English plural suffix as an argument.
 *
 * `"{count} transaction{plural}"` with `plural: count !== 1 ? 's' : ''` reads
 * correctly only in English: every other locale received the English `s`, so
 * German showed "Buchungs" and Spanish "transacciónes". A count is pluralized
 * by ICU inside the message (`{count, plural, one {# x} other {# y}}`), where
 * each translation chooses its own forms.
 *
 * Caught mechanically by the argument's name: any placeholder named `plural` or
 * ending in `Plural` is a suffix being passed in from code.
 */

const here = dirname(fileURLToPath(import.meta.url));
const messagesDir = join(here, 'messages');

const SUFFIX_PLACEHOLDER = /\{(plural|\w+Plural)\}/;

function leaves(node: unknown, path: string, out: Array<[string, string]>): void {
  if (typeof node === 'string') {
    out.push([path, node]);
  } else if (node && typeof node === 'object') {
    for (const [key, value] of Object.entries(node)) {
      leaves(value, path ? `${path}.${key}` : key, out);
    }
  }
}

describe('plural-suffix placeholders', () => {
  it('no catalog passes a plural suffix in as an argument', () => {
    const offenders: string[] = [];
    for (const locale of readdirSync(messagesDir, { withFileTypes: true })) {
      if (!locale.isDirectory()) continue;
      const dir = join(messagesDir, locale.name);
      for (const file of readdirSync(dir).filter((f) => f.endsWith('.json'))) {
        const found: Array<[string, string]> = [];
        leaves(JSON.parse(readFileSync(join(dir, file), 'utf8')), '', found);
        for (const [key, value] of found) {
          if (SUFFIX_PLACEHOLDER.test(value)) offenders.push(`${locale.name}/${file}:${key}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});
