import { describe, it, expect } from 'vitest';
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { SUPPORTED_LOCALE_CODES } from './config';

/**
 * monizeAUD is English only. The frontend ships the `en` source catalogs and
 * the generated `xx` pseudo-locale (covered by `npm run i18n:check`); every
 * other language and the regional English variants were removed so that no
 * change needs translating. This guard fails if a language folder is added
 * back.
 */

const here = dirname(fileURLToPath(import.meta.url));
const messagesDir = join(here, 'messages');

describe('frontend locales (English only)', () => {
  it('ships only the en catalogs and the xx pseudo-locale', () => {
    const folders = readdirSync(messagesDir, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort();
    expect(folders).toEqual(['en', 'xx']);
  });

  it('lists exactly those locales as supported outside production', () => {
    expect([...SUPPORTED_LOCALE_CODES].sort()).toEqual(['en', 'xx']);
  });
});
