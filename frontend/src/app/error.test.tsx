import { describe, it, expect, vi } from 'vitest';
import { render as rtlRender } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { render, screen, fireEvent } from '@/test/render';
import xxCommon from '@/i18n/messages/xx/common.json';
import ErrorPage from './error';

vi.mock('@/lib/logger', () => ({
  createLogger: () => ({
    error: vi.fn(),
    warn: vi.fn(),
    info: vi.fn(),
    debug: vi.fn(),
  }),
}));

describe('ErrorPage', () => {
  const mockReset = vi.fn();

  it('renders error heading', () => {
    render(<ErrorPage error={new Error('test error')} reset={mockReset} />);
    expect(screen.getByText('Something went wrong')).toBeInTheDocument();
  });

  it('renders error description', () => {
    render(<ErrorPage error={new Error('test error')} reset={mockReset} />);
    expect(screen.getByText(/An unexpected error occurred/i)).toBeInTheDocument();
  });

  it('renders Try again button', () => {
    render(<ErrorPage error={new Error('test error')} reset={mockReset} />);
    expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument();
  });

  it('calls reset when Try again button is clicked', () => {
    render(<ErrorPage error={new Error('test error')} reset={mockReset} />);
    fireEvent.click(screen.getByRole('button', { name: /try again/i }));
    expect(mockReset).toHaveBeenCalledTimes(1);
  });

  it('renders dashboard link', () => {
    render(<ErrorPage error={new Error('test error')} reset={mockReset} />);
    expect(screen.getByText('Go to Dashboard')).toBeInTheDocument();
  });

  it('does not show error digest when not present', () => {
    render(<ErrorPage error={new Error('test error')} reset={mockReset} />);
    expect(screen.queryByText(/Error ID/i)).not.toBeInTheDocument();
  });

  it('shows error digest when present', () => {
    const errorWithDigest = Object.assign(new Error('test'), { digest: 'abc123' });
    render(<ErrorPage error={errorWithDigest} reset={mockReset} />);
    expect(screen.getByText(/Error ID: abc123/i)).toBeInTheDocument();
  });

  it('renders the active catalog rather than hard-coded copy', () => {
    // The pseudo-locale is the one non-source catalog monizeAUD keeps.
    rtlRender(
      <NextIntlClientProvider locale="xx" messages={{ common: xxCommon }}>
        <ErrorPage error={new Error('test error')} reset={mockReset} />
      </NextIntlClientProvider>,
    );
    expect(screen.getByText('[XX-Something went wrong-XX]')).toBeInTheDocument();
    expect(screen.getByText(/\[XX-An unexpected error occurred/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '[XX-Try again-XX]' })).toBeInTheDocument();
  });
});
