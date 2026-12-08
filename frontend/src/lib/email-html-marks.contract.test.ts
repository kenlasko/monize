import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { BLOCK_ELEMENTS, INVISIBLE_CHARACTERS } from './email-html-marks';

/**
 * The editor finds a parser's lines again in an email's HTML by folding the
 * HTML's text the way the server folds a line. The characters the server drops
 * are one list (`INVISIBLE` in the backend's `receipt-lines.ts`); this layer's
 * copy must be the same, or a line holding one of them is never found and the
 * editor says the line is missing from the HTML.
 */
const repoRoot = resolve(__dirname, '../../..');

describe('the invisible characters are one list in both layers', () => {
  it('matches the backend’s INVISIBLE character for character', () => {
    const source = readFileSync(resolve(repoRoot, 'backend/src/email-receipts/parsing/receipt-lines.ts'), 'utf8');
    const body = /const INVISIBLE =\s*\/(.+)\/g;/.exec(source);
    expect(body).not.toBeNull();
    const backend = new RegExp(body![1]);
    // Compared as sets of characters over every UTF-16 code unit: the source text
    // of this layer's literal is not stable (the transform may unescape it).
    const differing: string[] = [];
    for (let code = 0; code <= 0xffff; code++) {
      const ch = String.fromCharCode(code);
      if (backend.test(ch) !== INVISIBLE_CHARACTERS.test(ch)) differing.push(code.toString(16));
    }
    expect(differing).toEqual([]);
    expect(INVISIBLE_CHARACTERS.test('\u200b')).toBe(true);
  });
});

describe('the elements that end a line are one list in both layers', () => {
  it('matches the backend’s BLOCK_TAGS', () => {
    const source = readFileSync(resolve(repoRoot, 'backend/src/email-receipts/imap/html-lines.util.ts'), 'utf8');
    const body = /const BLOCK_TAGS: ReadonlySet<string> = new Set\(\[([\s\S]*?)\]\);/.exec(source);
    expect(body).not.toBeNull();
    const backend = [...body![1].matchAll(/"([a-z0-9]+)"/g)].map((m) => m[1].toUpperCase()).sort();
    expect([...BLOCK_ELEMENTS].sort()).toEqual(backend);
  });
});
