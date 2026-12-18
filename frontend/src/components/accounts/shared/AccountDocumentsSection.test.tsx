import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, act } from '@/test/render';
import { AccountDocumentsSection } from './AccountDocumentsSection';
import { useAuthStore } from '@/store/authStore';
import type { Account } from '@/types/account';

// The uploader has its own suites; here only the parent it is given.
vi.mock('@/components/transactions/AttachmentsSection', () => ({
  AttachmentsSection: (props: any) => (
    <div
      data-testid="attachments-section"
      data-account-id={props.accountId}
      data-as-field={String(!!props.asField)}
    />
  ),
}));

const account = { id: 'acc-1', name: 'Chequing', isJoint: false } as Account;

afterEach(() => {
  act(() => {
    useAuthStore.getState().setDelegation(null, [], null, null);
  });
});

describe('AccountDocumentsSection', () => {
  it("renders the account's documents in a titled card section", () => {
    render(<AccountDocumentsSection account={account} />);
    const section = screen.getByRole('region', { name: 'Documents' });
    expect(section).toHaveClass('ui-card');
    const list = screen.getByTestId('attachments-section');
    expect(section).toContainElement(list);
    expect(list).toHaveAttribute('data-account-id', 'acc-1');
    // A section of its own: the list draws its own heading.
    expect(list).toHaveAttribute('data-as-field', 'false');
  });

  it("renders nothing on a joint account's grantee view, which the server refuses", () => {
    render(<AccountDocumentsSection account={{ ...account, isJoint: true }} />);
    expect(screen.queryByTestId('attachments-section')).not.toBeInTheDocument();
    expect(screen.queryByRole('region')).not.toBeInTheDocument();
  });

  it('renders nothing for an acting delegate', () => {
    act(() => {
      useAuthStore.getState().setDelegation('owner-1', [], null, { accounts: true } as never);
    });
    render(<AccountDocumentsSection account={account} />);
    expect(screen.queryByTestId('attachments-section')).not.toBeInTheDocument();
  });
});
