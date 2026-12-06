import { describe, it, expect } from 'vitest';
import { render, screen } from '@/test/render';
import { AccountLogo } from './AccountLogo';
import { AccountPickerIcon } from './AccountPickerIcon';

const institution = { id: 'inst-1', name: 'RBC', hasLogo: true };

describe('AccountLogo', () => {
  it("draws the account's own icon instead of the institution's logo", () => {
    const { container } = render(<AccountLogo icon="piggy-bank" institution={institution} />);
    const mark = screen.getByTestId('account-icon');
    expect(mark).toHaveAttribute('data-icon', 'piggy-bank');
    expect(mark.querySelector('svg')).not.toBeNull();
    expect(container.querySelector('img')).toBeNull();
  });

  it("falls back to the institution's logo when the account has no icon", () => {
    const { container } = render(<AccountLogo icon={null} institution={institution} />);
    expect(screen.queryByTestId('account-icon')).not.toBeInTheDocument();
    expect(container.querySelector('img')).toHaveAttribute('src', expect.stringContaining('inst-1'));
  });

  it("keeps the institution logo's own fallback when there is neither", () => {
    render(<AccountLogo fallbackIcon={<span data-testid="type-icon" />} />);
    expect(screen.queryByTestId('account-icon')).not.toBeInTheDocument();
    expect(screen.getByTestId('type-icon')).toBeInTheDocument();
  });

  it('sizes the chip as asked', () => {
    render(<AccountLogo icon="landmark" size={40} />);
    expect(screen.getByTestId('account-icon')).toHaveStyle({ width: '40px', height: '40px' });
  });

  it("marks an account in a picker with its own icon, over the institution's logo", () => {
    const { container } = render(
      <AccountPickerIcon icon="wallet" institution={institution} accountType="CHEQUING" />,
    );
    expect(screen.getByTestId('account-icon')).toHaveAttribute('data-icon', 'wallet');
    expect(container.querySelector('img')).toBeNull();
  });
});
