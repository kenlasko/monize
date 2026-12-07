import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@/test/render';

// A production build ships English alone, so there is no language to choose
// between. The flag is computed from NODE_ENV at module load; tests run outside
// production (where the pseudo-locale keeps the pickers), so the production
// value is stated here.
vi.mock('@/i18n/config', async () => {
  const actual = await vi.importActual<typeof import('@/i18n/config')>('@/i18n/config');
  return { ...actual, HAS_LANGUAGE_CHOICE: false };
});

vi.mock('next/navigation', async () => {
  const actual = await vi.importActual<typeof import('next/navigation')>('next/navigation');
  return {
    ...actual,
    useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
  };
});

import { LanguageSelector } from './LanguageSelector';
import { AuthLanguagePicker } from '@/components/auth/AuthLanguagePicker';

describe('language pickers in an English-only build', () => {
  it('hides the settings language selector', () => {
    render(<LanguageSelector value="en" onChange={vi.fn()} />);
    expect(screen.queryByRole('combobox', { name: 'Language' })).not.toBeInTheDocument();
  });

  it('hides the sign-in language picker', () => {
    render(<AuthLanguagePicker />);
    expect(screen.queryByRole('combobox', { name: 'Language' })).not.toBeInTheDocument();
  });
});
