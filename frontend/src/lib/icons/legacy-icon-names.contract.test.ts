import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LEGACY_ICON_RENAMES, SEEDED_EMOJI_ICONS } from './legacy-icon-names';

/**
 * The rename the database ran (`rename_legacy_icon_names`) and the one the
 * frontend applies when a legacy value reaches it anyway are one list. The
 * SQL is the migration's and `schema.sql`'s; this holds both equal to the
 * TypeScript maps, so an entry added to one side alone fails here.
 */
const REPO_ROOT = join(__dirname, '..', '..', '..', '..');
const MIGRATION = 'database/migrations/20261204145327_lucide_icon_names.sql';

/** `U&'\+01F4B0'` or `U&'\2695'` to the character it names; a plain `'x'` to `x`. */
function sqlLiteral(literal: string): string {
  const unicode = /^U&'(.*)'$/.exec(literal);
  if (!unicode) return literal.replace(/^'|'$/g, '');
  return unicode[1].replace(/\\\+([0-9A-Fa-f]{6})|\\([0-9A-Fa-f]{4})/g, (_, six, four) =>
    String.fromCodePoint(parseInt(six ?? four, 16)),
  );
}

function arrayOf(sql: string, variable: string): string[] {
  const match = new RegExp(`${variable} text\\[\\] := ARRAY\\[([\\s\\S]*?)\\];`).exec(sql);
  if (!match) throw new Error(`${variable} not found`);
  return match[1]
    .split('\n')
    .map((line) => line.trim().replace(/,$/, ''))
    .filter((line) => line && !line.startsWith('--'))
    .map(sqlLiteral);
}

function renamesIn(path: string): Record<string, string> {
  const sql = readFileSync(join(REPO_ROOT, path), 'utf8');
  const fn = sql.slice(sql.indexOf('CREATE OR REPLACE FUNCTION rename_legacy_icon_names'));
  const olds = arrayOf(fn, 'v_old');
  const news = arrayOf(fn, 'v_new');
  expect(olds).toHaveLength(news.length);
  return Object.fromEntries(olds.map((old, i) => [old, news[i]]));
}

const expected = { ...LEGACY_ICON_RENAMES, ...SEEDED_EMOJI_ICONS };

describe('rename_legacy_icon_names matches the frontend maps', () => {
  it.each([MIGRATION, 'database/schema.sql'])('%s', (path) => {
    expect(renamesIn(path)).toEqual(expected);
  });

  it('names no source with its variation selector, which the SQL strips before comparing', () => {
    expect(Object.keys(SEEDED_EMOJI_ICONS).filter((emoji) => emoji.includes('\uFE0F'))).toEqual([]);
  });
});
