import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@/test/render';
import TaxFormsPage from './page';

vi.mock('@/components/auth/ProtectedRoute', () => ({
  ProtectedRoute: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock('@/components/layout/PageLayout', () => ({
  PageLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('@/components/taxes/TaxFormsManager', () => ({
  TaxFormsManager: () => <div>manager</div>,
}));

describe('TaxFormsPage', () => {
  it('shows the heading, a way back to Taxes and the manager', () => {
    render(<TaxFormsPage />);
    expect(screen.getByRole('heading', { name: 'Tax forms & lines' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Back to Taxes/ })).toHaveAttribute('href', '/taxes');
    expect(screen.getByText('manager')).toBeInTheDocument();
  });

  it('carries a caret beside the title that switches to another tax tool', () => {
    render(<TaxFormsPage />);
    expect(screen.getByRole('button', { name: 'Switch to another tax tool' })).toBeInTheDocument();
  });
});
