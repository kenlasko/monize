import { describe, expect, it } from 'vitest';
import { intlLocale } from './intl-locale';

describe('intlLocale', () => {
  it('canonicalizes a real tag', () => {
    expect(intlLocale('pt-br')).toBe('pt-BR');
  });

  it('falls back to English for the pseudo-locale, a missing or a malformed tag', () => {
    expect(intlLocale('xx')).toBe('en');
    expect(intlLocale(undefined)).toBe('en');
    expect(intlLocale('not a tag!')).toBe('en');
  });
});
