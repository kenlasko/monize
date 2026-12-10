import { describe, expect, it } from 'vitest';
import { dateLocale, intlLocale } from './intl-locale';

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

describe('dateLocale', () => {
  it('resolves a bare English, the browser sentinel and no locale to Australian', () => {
    for (const l of [undefined, 'en', 'browser', 'xx']) expect(dateLocale(l)).toBe('en-AU');
    expect(new Date(2024, 11, 31).toLocaleDateString(dateLocale('en'))).toBe('31/12/2024');
  });

  it('respects an explicit regional locale', () => {
    expect(dateLocale('en-US')).toBe('en-US');
  });
});
