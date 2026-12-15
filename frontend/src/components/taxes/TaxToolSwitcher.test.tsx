import { describe, it, expect, vi } from 'vitest';
import { screen, fireEvent } from '@testing-library/react';
import { render } from '@/test/render';
import { EntitySwitcher } from '@/components/ui/EntitySwitcher';
import { useTaxToolSwitcher } from './TaxToolSwitcher';
import type { TaxToolKey } from './tax-tools';

// One router object, as the real hook returns: the switcher is memoized on it.
const router = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router }));

/** The caret exactly as a tax tool's page draws it beside its title. */
function TaxToolSwitcher({ current }: { current: TaxToolKey }) {
  return <EntitySwitcher {...useTaxToolSwitcher(current)} />;
}

function open(current: TaxToolKey) {
  router.push.mockClear();
  render(<TaxToolSwitcher current={current} />);
  fireEvent.click(screen.getByRole('button', { name: 'Switch to another tax tool' }));
}

describe('useTaxToolSwitcher', () => {
  it('lists every tax tool in the Taxes page order, the current one marked', () => {
    open('taxForms');
    const names = screen.getAllByRole('menuitem').map((item) => item.textContent);
    expect(names).toEqual(['Payroll Deductions', 'Tax forms & lines', 'Retirement Accounts']);
    expect(screen.getByRole('menuitem', { name: 'Tax forms & lines' })).toHaveAttribute(
      'aria-current',
      'true',
    );
  });

  it.each([
    ['Payroll Deductions', '/taxes/payroll-deductions'],
    ['Retirement Accounts', '/taxes/retirement-accounts'],
  ])('navigates to %s', (name, href) => {
    open('taxForms');
    fireEvent.click(screen.getByRole('menuitem', { name }));
    expect(router.push).toHaveBeenCalledWith(href);
  });

  it('does not navigate when the tool on screen is picked', () => {
    open('payrollDeductions');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Payroll Deductions' }));
    expect(router.push).not.toHaveBeenCalled();
  });
});
