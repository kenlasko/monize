import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, act } from '@/test/render';
import { AccountFormDocuments } from './AccountFormDocuments';
import { useAuthStore } from '@/store/authStore';
import type { Account } from '@/types/account';

// The uploader has its own suites; here only which mode the form asks for.
vi.mock('@/components/transactions/AttachmentsSection', () => ({
  AttachmentsSection: (props: any) => (
    <div
      data-testid="attachments-section"
      data-account-id={props.accountId ?? ''}
      data-as-field={String(!!props.asField)}
      data-staged-for={props.stagedFor ?? ''}
    />
  ),
}));

const account = { id: 'acc-1', name: 'Chequing', isJoint: false } as Account;

afterEach(() => {
  act(() => {
    useAuthStore.getState().setDelegation(null, [], null, null);
  });
});

describe('AccountFormDocuments', () => {
  it("manages the saved account's documents when editing, as a form field", () => {
    render(<AccountFormDocuments account={account} />);
    const section = screen.getByTestId('attachments-section');
    expect(section).toHaveAttribute('data-account-id', 'acc-1');
    expect(section).toHaveAttribute('data-as-field', 'true');
  });

  it('stages files for a new account', () => {
    render(<AccountFormDocuments stagedFiles={[]} onStagedFilesChange={vi.fn()} />);
    const section = screen.getByTestId('attachments-section');
    expect(section).toHaveAttribute('data-staged-for', 'account');
    expect(section).toHaveAttribute('data-account-id', '');
  });

  it('offers nothing on a create the host cannot upload for', () => {
    render(<AccountFormDocuments />);
    expect(screen.queryByTestId('attachments-section')).not.toBeInTheDocument();
  });

  it("offers nothing on a joint account's grantee view", () => {
    render(<AccountFormDocuments account={{ ...account, isJoint: true }} />);
    expect(screen.queryByTestId('attachments-section')).not.toBeInTheDocument();
  });

  it('offers nothing to an acting delegate, in either mode', () => {
    act(() => {
      useAuthStore.getState().setDelegation('owner-1', [], null, { accounts: true } as never);
    });
    render(
      <>
        <AccountFormDocuments account={account} />
        <AccountFormDocuments stagedFiles={[]} onStagedFilesChange={vi.fn()} />
      </>,
    );
    expect(screen.queryByTestId('attachments-section')).not.toBeInTheDocument();
  });
});
