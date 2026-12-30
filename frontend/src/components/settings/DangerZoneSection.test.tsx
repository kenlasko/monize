import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@/test/render';
import { DangerZoneSection } from './DangerZoneSection';
import { User } from '@/types/auth';

vi.mock('@/lib/user-settings', () => ({
  userSettingsApi: {
    deleteAccount: vi.fn(),
    deleteData: vi.fn(),
  },
}));

vi.mock('@/lib/auth', () => ({
  authApi: {
    initiateOidc: vi.fn(),
    beginOidcReauth: vi.fn(),
  },
}));

const authState = {
  logout: vi.fn(),
  availableContexts: [] as Array<{ isSelf: boolean }>,
};
vi.mock('@/store/authStore', () => ({
  useAuthStore: vi.fn((selector?: (s: typeof authState) => unknown) =>
    selector ? selector(authState) : authState,
  ),
}));

const mockReleasePush = vi.fn().mockResolvedValue(undefined);
const mockHoldPush = vi.fn().mockResolvedValue(undefined);
vi.mock('@/lib/push', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/push')>()),
  releasePushForSignOut: () => mockReleasePush(),
  holdPushForSignOut: () => mockHoldPush(),
}));

vi.mock('@/lib/errors', () => ({
  getErrorMessage: vi.fn((_error: unknown, fallback: string) => fallback),
}));

import { userSettingsApi } from '@/lib/user-settings';
import { authApi } from '@/lib/auth';
import { endSignOut, isSigningOut } from '@/lib/logout-state';
import toast from 'react-hot-toast';
import { REMEMBERED_SIGN_IN_EMAIL_KEY } from '@/lib/remembered-sign-in-email';

const localUser: User = {
  id: '123',
  email: 'test@example.com',
  authProvider: 'local',
  hasPassword: true,
  role: 'user',
  isActive: true,
  mustChangePassword: false,
  createdAt: '2025-01-01',
  updatedAt: '2025-01-01',
};

const oidcUser: User = {
  ...localUser,
  authProvider: 'oidc',
  hasPassword: false,
};

describe('DangerZoneSection', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders the danger zone heading and both action buttons', () => {
    render(<DangerZoneSection user={localUser} />);

    expect(screen.getByText('Danger Zone')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Delete Data...' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Delete Account' })).toBeInTheDocument();
  });

  describe('Delete Account', () => {
    it('shows confirmation inputs when Delete Account is clicked', () => {
      render(<DangerZoneSection user={localUser} />);

      fireEvent.click(screen.getByRole('button', { name: 'Delete Account' }));

      expect(screen.getByText(/Type DELETE to confirm/)).toBeInTheDocument();
      expect(screen.getByPlaceholderText('Type DELETE')).toBeInTheDocument();
      expect(screen.getByText(/Enter your password:/)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Confirm Delete' })).toBeDisabled();
    });

    it('requires both DELETE text and password for local users', () => {
      render(<DangerZoneSection user={localUser} />);

      fireEvent.click(screen.getByRole('button', { name: 'Delete Account' }));

      // Just DELETE text is not enough
      fireEvent.change(screen.getByPlaceholderText('Type DELETE'), { target: { value: 'DELETE' } });
      expect(screen.getByRole('button', { name: 'Confirm Delete' })).toBeDisabled();

      // Add password too
      fireEvent.change(screen.getByPlaceholderText('Enter your password'), { target: { value: 'mypass' } });
      expect(screen.getByRole('button', { name: 'Confirm Delete' })).not.toBeDisabled();
    });

    it('does not show password field for OIDC users', () => {
      render(<DangerZoneSection user={oidcUser} />);

      fireEvent.click(screen.getByRole('button', { name: 'Delete Account' }));

      expect(screen.queryByText(/Enter your password:/)).not.toBeInTheDocument();
    });

    it('does not show password field for OIDC users even when they have a password', () => {
      const oidcWithPassword: User = { ...oidcUser, hasPassword: true };
      render(<DangerZoneSection user={oidcWithPassword} />);

      fireEvent.click(screen.getByRole('button', { name: 'Delete Account' }));

      expect(screen.queryByText(/Enter your password:/)).not.toBeInTheDocument();
    });

    it('calls deleteAccount API with password when confirmed', async () => {
      (userSettingsApi.deleteAccount as ReturnType<typeof vi.fn>).mockResolvedValue({
        downgraded: false,
      });

      render(<DangerZoneSection user={localUser} />);

      fireEvent.click(screen.getByRole('button', { name: 'Delete Account' }));
      fireEvent.change(screen.getByPlaceholderText('Type DELETE'), { target: { value: 'DELETE' } });
      fireEvent.change(screen.getByPlaceholderText('Enter your password'), { target: { value: 'mypass' } });
      fireEvent.click(screen.getByRole('button', { name: 'Confirm Delete' }));

      await waitFor(() => {
        expect(userSettingsApi.deleteAccount).toHaveBeenCalledWith({ password: 'mypass' });
        expect(toast.success).toHaveBeenCalledWith('Account deleted');
      });
    });

    // The address outlives a sign-out, so the deletion has to forget it itself.
    // A downgraded account still signs in with it.
    it.each([
      { downgraded: false, left: null },
      { downgraded: true, left: 'me@example.com' },
    ])('leaves $left as the remembered sign-in email when downgraded is $downgraded', async ({ downgraded, left }) => {
      window.__MONIZE_SHELL__ = { kind: 'electron', version: '1.2.3' };
      window.localStorage.setItem(REMEMBERED_SIGN_IN_EMAIL_KEY, 'me@example.com');
      (userSettingsApi.deleteAccount as ReturnType<typeof vi.fn>).mockResolvedValue({ downgraded });

      render(<DangerZoneSection user={localUser} />);

      fireEvent.click(screen.getByRole('button', { name: 'Delete Account' }));
      fireEvent.change(screen.getByPlaceholderText('Type DELETE'), { target: { value: 'DELETE' } });
      fireEvent.change(screen.getByPlaceholderText('Enter your password'), { target: { value: 'mypass' } });
      fireEvent.click(screen.getByRole('button', { name: 'Confirm Delete' }));

      await waitFor(() => expect(authState.logout).toHaveBeenCalled());
      expect(window.localStorage.getItem(REMEMBERED_SIGN_IN_EMAIL_KEY)).toBe(left);
      delete window.__MONIZE_SHELL__;
    });

    it.each([
      { downgraded: false, left: null },
      { downgraded: true, left: 'clinic' },
    ])('leaves $left as the remembered transaction search when downgraded is $downgraded', async ({ downgraded, left }) => {
      window.localStorage.setItem('transactions.filter.search', 'clinic');
      (userSettingsApi.deleteAccount as ReturnType<typeof vi.fn>).mockResolvedValue({ downgraded });

      render(<DangerZoneSection user={localUser} />);

      fireEvent.click(screen.getByRole('button', { name: 'Delete Account' }));
      fireEvent.change(screen.getByPlaceholderText('Type DELETE'), { target: { value: 'DELETE' } });
      fireEvent.change(screen.getByPlaceholderText('Enter your password'), { target: { value: 'mypass' } });
      fireEvent.click(screen.getByRole('button', { name: 'Confirm Delete' }));

      await waitFor(() => expect(authState.logout).toHaveBeenCalled());
      expect(window.localStorage.getItem('transactions.filter.search')).toBe(left);
    });

    // Only the header sign-out holds a device. A deleted or downgraded account
    // cannot resume one, so its row and subscription are released in full.
    it('releases push in full rather than holding it', async () => {
      (userSettingsApi.deleteAccount as ReturnType<typeof vi.fn>).mockResolvedValue({
        downgraded: true,
      });

      render(<DangerZoneSection user={localUser} />);

      fireEvent.click(screen.getByRole('button', { name: 'Delete Account' }));
      fireEvent.change(screen.getByPlaceholderText('Type DELETE'), { target: { value: 'DELETE' } });
      fireEvent.change(screen.getByPlaceholderText('Enter your password'), { target: { value: 'mypass' } });
      fireEvent.click(screen.getByRole('button', { name: 'Confirm Delete' }));

      await waitFor(() => expect(authState.logout).toHaveBeenCalled());
      expect(mockReleasePush).toHaveBeenCalledTimes(1);
      expect(mockHoldPush).not.toHaveBeenCalled();
    });

    // The page still mounted after deletion polls and gets 401s. Unless the
    // sign-out is marked, the interceptor hard-replaces to /login and aborts
    // this component's own router.push('/login').
    it('marks the sign-out before the account is deleted', async () => {
      endSignOut();
      let signingOutAtDelete: boolean | undefined;
      (userSettingsApi.deleteAccount as ReturnType<typeof vi.fn>).mockImplementationOnce(
        async () => {
          signingOutAtDelete = isSigningOut();
          return { downgraded: false };
        },
      );

      render(<DangerZoneSection user={localUser} />);

      fireEvent.click(screen.getByRole('button', { name: 'Delete Account' }));
      fireEvent.change(screen.getByPlaceholderText('Type DELETE'), { target: { value: 'DELETE' } });
      fireEvent.change(screen.getByPlaceholderText('Enter your password'), { target: { value: 'mypass' } });
      fireEvent.click(screen.getByRole('button', { name: 'Confirm Delete' }));

      await waitFor(() => expect(authState.logout).toHaveBeenCalled());
      expect(signingOutAtDelete).toBe(true);
      endSignOut();
    });

    it('clears the sign-out mark when the deletion fails', async () => {
      endSignOut();
      (userSettingsApi.deleteAccount as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
        new Error('Wrong password'),
      );

      render(<DangerZoneSection user={localUser} />);

      fireEvent.click(screen.getByRole('button', { name: 'Delete Account' }));
      fireEvent.change(screen.getByPlaceholderText('Type DELETE'), { target: { value: 'DELETE' } });
      fireEvent.change(screen.getByPlaceholderText('Enter your password'), { target: { value: 'mypass' } });
      fireEvent.click(screen.getByRole('button', { name: 'Confirm Delete' }));

      await waitFor(() => expect(toast.error).toHaveBeenCalled());
      expect(isSigningOut()).toBe(false);
      expect(authState.logout).not.toHaveBeenCalled();
    });

    it('shows a downgrade-aware toast when the backend reports downgraded=true', async () => {
      (userSettingsApi.deleteAccount as ReturnType<typeof vi.fn>).mockResolvedValue({
        downgraded: true,
      });

      render(<DangerZoneSection user={localUser} />);

      fireEvent.click(screen.getByRole('button', { name: 'Delete Account' }));
      fireEvent.change(screen.getByPlaceholderText('Type DELETE'), {
        target: { value: 'DELETE' },
      });
      fireEvent.change(screen.getByPlaceholderText('Enter your password'), {
        target: { value: 'mypass' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Confirm Delete' }));

      await waitFor(() => {
        expect(toast.success).toHaveBeenCalledWith(
          expect.stringMatching(/Your own data was removed/i),
          expect.any(Object),
        );
      });
    });

    it('shows the delegate-aware notice when the user is a delegate elsewhere', () => {
      authState.availableContexts = [
        { isSelf: true },
        { isSelf: false },
      ];
      render(<DangerZoneSection user={localUser} />);
      expect(
        screen.getByText(/You are a delegate of another account/i),
      ).toBeInTheDocument();
      authState.availableContexts = [];
    });

    it('hides the delegate-aware notice when the user is not a delegate', () => {
      authState.availableContexts = [];
      render(<DangerZoneSection user={localUser} />);
      expect(
        screen.queryByText(/You are a delegate of another account/i),
      ).not.toBeInTheDocument();
    });

    it('hides confirmation when Cancel is clicked', () => {
      render(<DangerZoneSection user={localUser} />);

      fireEvent.click(screen.getByRole('button', { name: 'Delete Account' }));
      expect(screen.getByText(/Type DELETE to confirm/)).toBeInTheDocument();

      // There may be multiple Cancel buttons; get the last one (delete account section)
      const cancelButtons = screen.getAllByRole('button', { name: 'Cancel' });
      fireEvent.click(cancelButtons[cancelButtons.length - 1]);
      expect(screen.queryByText(/Type DELETE to confirm/)).not.toBeInTheDocument();
    });
  });

  describe('Delete Data', () => {
    it('shows data deletion options when Delete Data is clicked', () => {
      render(<DangerZoneSection user={localUser} />);

      fireEvent.click(screen.getByRole('button', { name: 'Delete Data...' }));

      expect(screen.getByText(/The following will always be deleted/)).toBeInTheDocument();
      expect(screen.getByText('Accounts')).toBeInTheDocument();
      expect(screen.getByText('Categories')).toBeInTheDocument();
      expect(screen.getByText('Payees')).toBeInTheDocument();
      expect(screen.getByText('Currency preferences')).toBeInTheDocument();
      expect(
        screen.getByText('All transactions and splits'),
      ).toBeInTheDocument();
      expect(
        screen.getByText('Action history (undo/redo)'),
      ).toBeInTheDocument();
    });

    it('requires password for local auth users', () => {
      render(<DangerZoneSection user={localUser} />);

      fireEvent.click(screen.getByRole('button', { name: 'Delete Data...' }));

      expect(screen.getByText(/Enter your password to confirm/)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Confirm Delete Data' })).toBeDisabled();
    });

    it('shows OIDC re-auth button for OIDC users', () => {
      render(<DangerZoneSection user={oidcUser} />);

      fireEvent.click(screen.getByRole('button', { name: 'Delete Data...' }));

      expect(screen.getByText(/Re-authenticate with your identity provider/)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Re-authenticate and Delete' })).toBeInTheDocument();
    });

    it('shows OIDC re-auth for OIDC users with a password (not password field)', () => {
      const oidcWithPassword: User = { ...oidcUser, hasPassword: true };
      render(<DangerZoneSection user={oidcWithPassword} />);

      fireEvent.click(screen.getByRole('button', { name: 'Delete Data...' }));

      expect(screen.getByText(/Re-authenticate with your identity provider/)).toBeInTheDocument();
      expect(screen.queryByPlaceholderText('Enter your password')).not.toBeInTheDocument();
    });

    it('calls deleteData API with password and options', async () => {
      (userSettingsApi.deleteData as ReturnType<typeof vi.fn>).mockResolvedValue({ deleted: { transactions: 50 } });

      render(<DangerZoneSection user={localUser} />);

      fireEvent.click(screen.getByRole('button', { name: 'Delete Data...' }));
      fireEvent.click(screen.getByLabelText('Accounts'));
      fireEvent.change(screen.getByPlaceholderText('Enter your password'), { target: { value: 'mypassword' } });
      fireEvent.click(screen.getByRole('button', { name: 'Confirm Delete Data' }));

      await waitFor(() => {
        expect(userSettingsApi.deleteData).toHaveBeenCalledWith({
          password: 'mypassword',
          deleteAccounts: true,
          deleteCategories: false,
          deletePayees: false,
          deleteExchangeRates: false,
        });
        expect(toast.success).toHaveBeenCalledWith('Deleted 50 records successfully');
      });
    });

    it('clears saved filters after the data is deleted, keeping display settings (#3063)', async () => {
      window.localStorage.setItem('monize-bills-payee-ids', '["old-payee"]');
      window.localStorage.setItem('monize-theme', '"dark"');
      (userSettingsApi.deleteData as ReturnType<typeof vi.fn>).mockResolvedValue({ deleted: { payees: 1 } });

      render(<DangerZoneSection user={localUser} />);
      fireEvent.click(screen.getByRole('button', { name: 'Delete Data...' }));
      fireEvent.change(screen.getByPlaceholderText('Enter your password'), { target: { value: 'mypassword' } });
      fireEvent.click(screen.getByRole('button', { name: 'Confirm Delete Data' }));

      await waitFor(() => {
        expect(window.localStorage.getItem('monize-bills-payee-ids')).toBeNull();
      });
      expect(window.localStorage.getItem('monize-theme')).toBe('"dark"');
      window.localStorage.removeItem('monize-theme');
    });

    it('keeps saved filters when deleting data fails', async () => {
      window.localStorage.setItem('monize-bills-payee-ids', '["kept"]');
      (userSettingsApi.deleteData as ReturnType<typeof vi.fn>).mockRejectedValue(new Error('nope'));

      render(<DangerZoneSection user={localUser} />);
      fireEvent.click(screen.getByRole('button', { name: 'Delete Data...' }));
      fireEvent.change(screen.getByPlaceholderText('Enter your password'), { target: { value: 'mypassword' } });
      fireEvent.click(screen.getByRole('button', { name: 'Confirm Delete Data' }));

      await waitFor(() => expect(toast.error).toHaveBeenCalled());
      expect(window.localStorage.getItem('monize-bills-payee-ids')).toBe('["kept"]');
      window.localStorage.removeItem('monize-bills-payee-ids');
    });

    it('hides data delete form when Cancel is clicked', () => {
      render(<DangerZoneSection user={localUser} />);

      fireEvent.click(screen.getByRole('button', { name: 'Delete Data...' }));
      expect(screen.getByText(/The following will always be deleted/)).toBeInTheDocument();

      const cancelButtons = screen.getAllByRole('button', { name: 'Cancel' });
      fireEvent.click(cancelButtons[0]);

      expect(screen.queryByText(/The following will always be deleted/)).not.toBeInTheDocument();
    });

    it('shows balance reset note when accounts are not being deleted', () => {
      render(<DangerZoneSection user={localUser} />);

      fireEvent.click(screen.getByRole('button', { name: 'Delete Data...' }));

      expect(screen.getByText(/Account balances will be reset/)).toBeInTheDocument();
    });

    it('hides balance reset note when accounts are being deleted', () => {
      render(<DangerZoneSection user={localUser} />);

      fireEvent.click(screen.getByRole('button', { name: 'Delete Data...' }));
      fireEvent.click(screen.getByLabelText('Accounts'));

      expect(screen.queryByText(/Account balances will be reset/)).not.toBeInTheDocument();
    });

    it('sends all selected optional flags to API', async () => {
      (userSettingsApi.deleteData as ReturnType<typeof vi.fn>).mockResolvedValue({ deleted: { transactions: 10, accounts: 5, categories: 3, payees: 2 } });

      render(<DangerZoneSection user={localUser} />);

      fireEvent.click(screen.getByRole('button', { name: 'Delete Data...' }));
      fireEvent.click(screen.getByLabelText('Accounts'));
      fireEvent.click(screen.getByLabelText('Categories'));
      fireEvent.click(screen.getByLabelText('Payees'));
      fireEvent.click(screen.getByLabelText('Currency preferences'));
      fireEvent.change(screen.getByPlaceholderText('Enter your password'), { target: { value: 'pass' } });
      fireEvent.click(screen.getByRole('button', { name: 'Confirm Delete Data' }));

      await waitFor(() => {
        expect(userSettingsApi.deleteData).toHaveBeenCalledWith({
          password: 'pass',
          deleteAccounts: true,
          deleteCategories: true,
          deletePayees: true,
          deleteExchangeRates: true,
        });
      });
    });

    it('shows error toast when deleteData fails', async () => {
      (userSettingsApi.deleteData as ReturnType<typeof vi.fn>).mockRejectedValue(new Error('Server error'));

      render(<DangerZoneSection user={localUser} />);

      fireEvent.click(screen.getByRole('button', { name: 'Delete Data...' }));
      fireEvent.change(screen.getByPlaceholderText('Enter your password'), { target: { value: 'pass' } });
      fireEvent.click(screen.getByRole('button', { name: 'Confirm Delete Data' }));

      await waitFor(() => {
        expect(toast.error).toHaveBeenCalledWith('Failed to delete data');
      });
    });

    it('resets form after successful deletion', async () => {
      (userSettingsApi.deleteData as ReturnType<typeof vi.fn>).mockResolvedValue({ deleted: { transactions: 5 } });

      render(<DangerZoneSection user={localUser} />);

      fireEvent.click(screen.getByRole('button', { name: 'Delete Data...' }));
      fireEvent.click(screen.getByLabelText('Accounts'));
      fireEvent.change(screen.getByPlaceholderText('Enter your password'), { target: { value: 'pass' } });
      fireEvent.click(screen.getByRole('button', { name: 'Confirm Delete Data' }));

      await waitFor(() => {
        expect(toast.success).toHaveBeenCalled();
      });

      // Form should be hidden after success
      expect(screen.queryByText(/The following will always be deleted/)).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Delete Data...' })).toBeInTheDocument();
    });

    // The OIDC button used to redirect unconditionally and nothing resumed on
    // return, so an OIDC user re-ticked the boxes, clicked, and was redirected
    // again -- the flow could never complete. It now goes through the same
    // handler as the local one, which spends an artifact if it has one and starts
    // the round trip if it does not.
    it('sends the user to the identity provider when it has no artifact', async () => {
      render(<DangerZoneSection user={oidcUser} />);

      fireEvent.click(screen.getByRole('button', { name: 'Delete Data...' }));
      fireEvent.click(screen.getByRole('button', { name: 'Re-authenticate and Delete' }));

      await waitFor(() => {
        expect(authApi.beginOidcReauth).toHaveBeenCalledWith('delete-data');
      });
      expect(userSettingsApi.deleteData).not.toHaveBeenCalled();
    });

    it('completes the deletion with the artifact on return', async () => {
      (userSettingsApi.deleteData as ReturnType<typeof vi.fn>).mockResolvedValue({
        deleted: { transactions: 3 },
      });
      sessionStorage.setItem('oidcReauthArtifact', 'signed.artifact.value');

      render(<DangerZoneSection user={oidcUser} />);

      fireEvent.click(screen.getByRole('button', { name: 'Delete Data...' }));
      fireEvent.click(screen.getByRole('button', { name: 'Re-authenticate and Delete' }));

      await waitFor(() => {
        expect(userSettingsApi.deleteData).toHaveBeenCalledWith(
          expect.objectContaining({ oidcIdToken: 'signed.artifact.value' }),
        );
      });
    });

    it('enables delete button when password is entered', () => {
      render(<DangerZoneSection user={localUser} />);

      fireEvent.click(screen.getByRole('button', { name: 'Delete Data...' }));
      expect(screen.getByRole('button', { name: 'Confirm Delete Data' })).toBeDisabled();

      fireEvent.change(screen.getByPlaceholderText('Enter your password'), { target: { value: 'mypass' } });
      expect(screen.getByRole('button', { name: 'Confirm Delete Data' })).not.toBeDisabled();
    });
  });

  describe('Delete Account (OIDC)', () => {
    // P2-005. The client used to send the literal string
    // 'oidc-session-confirmed' and the server accepted any non-empty value, so
    // the second proof for account deletion was possession of the session that
    // was already required. Now the client can only present an artifact the OIDC
    // callback minted -- and when it has none, it must not call the endpoint at
    // all.
    it('sends the user to the identity provider when it has no artifact', async () => {
      (userSettingsApi.deleteAccount as ReturnType<typeof vi.fn>).mockResolvedValue(undefined);

      render(<DangerZoneSection user={oidcUser} />);

      fireEvent.click(screen.getByRole('button', { name: 'Delete Account' }));
      fireEvent.change(screen.getByPlaceholderText('Type DELETE'), { target: { value: 'DELETE' } });
      fireEvent.click(screen.getByRole('button', { name: 'Confirm Delete' }));

      await waitFor(() => {
        expect(authApi.beginOidcReauth).toHaveBeenCalledWith('delete-account');
      });
      expect(userSettingsApi.deleteAccount).not.toHaveBeenCalled();
    });

    it('spends the artifact once it has one, and never a sentinel', async () => {
      (userSettingsApi.deleteAccount as ReturnType<typeof vi.fn>).mockResolvedValue(undefined);
      sessionStorage.setItem('oidcReauthArtifact', 'signed.artifact.value');

      render(<DangerZoneSection user={oidcUser} />);

      fireEvent.click(screen.getByRole('button', { name: 'Delete Account' }));
      fireEvent.change(screen.getByPlaceholderText('Type DELETE'), { target: { value: 'DELETE' } });
      fireEvent.click(screen.getByRole('button', { name: 'Confirm Delete' }));

      await waitFor(() => {
        expect(userSettingsApi.deleteAccount).toHaveBeenCalledWith({
          oidcIdToken: 'signed.artifact.value',
        });
      });
      // Spent: a second attempt has to earn a fresh one.
      expect(sessionStorage.getItem('oidcReauthArtifact')).toBeNull();
    });

    it('enables delete button without password for OIDC users', () => {
      render(<DangerZoneSection user={oidcUser} />);

      fireEvent.click(screen.getByRole('button', { name: 'Delete Account' }));
      fireEvent.change(screen.getByPlaceholderText('Type DELETE'), { target: { value: 'DELETE' } });

      // OIDC user doesn't need password, just DELETE text
      expect(screen.getByRole('button', { name: 'Confirm Delete' })).not.toBeDisabled();
    });

    it('shows error toast when deleteAccount fails', async () => {
      (userSettingsApi.deleteAccount as ReturnType<typeof vi.fn>).mockRejectedValue(new Error('Server error'));

      render(<DangerZoneSection user={localUser} />);

      fireEvent.click(screen.getByRole('button', { name: 'Delete Account' }));
      fireEvent.change(screen.getByPlaceholderText('Type DELETE'), { target: { value: 'DELETE' } });
      fireEvent.change(screen.getByPlaceholderText('Enter your password'), { target: { value: 'pass' } });
      fireEvent.click(screen.getByRole('button', { name: 'Confirm Delete' }));

      await waitFor(() => {
        expect(toast.error).toHaveBeenCalledWith('Failed to delete account');
      });
    });
  });
});
