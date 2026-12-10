import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within, act } from '@/test/render';
import { SecuritySection } from './SecuritySection';
import { User, UserPreferences } from '@/types/auth';

vi.mock('@/lib/user-settings', () => ({
  userSettingsApi: {
    changePassword: vi.fn(),
    removePassword: vi.fn(),
    updatePreferences: vi.fn(),
  },
}));

vi.mock('@/lib/auth', () => ({
  authApi: {
    getTrustedDevices: vi.fn().mockResolvedValue([]),
    revokeAllTrustedDevices: vi.fn().mockResolvedValue({ count: 0 }),
    revokeTrustedDevice: vi.fn().mockResolvedValue({}),
    disable2FA: vi.fn().mockResolvedValue({}),
    reset2FA: vi.fn().mockResolvedValue({}),
    generateBackupCodes: vi.fn().mockResolvedValue({ codes: [] }),
  },
}));

const { mockUpdatePreferencesStore } = vi.hoisted(() => ({
  mockUpdatePreferencesStore: vi.fn(),
}));

vi.mock('@/store/preferencesStore', () => ({
  usePreferencesStore: vi.fn((selector: any) => selector({ updatePreferences: mockUpdatePreferencesStore })),
}));

vi.mock('@/components/auth/TwoFactorSetup', () => ({
  TwoFactorSetup: ({ onComplete, onSkip }: { onComplete: () => void; onSkip: () => void }) => (
    <div data-testid="two-factor-setup">
      2FA Setup
      <button data-testid="2fa-complete" onClick={onComplete}>Complete</button>
      <button data-testid="2fa-skip" onClick={onSkip}>Skip</button>
    </div>
  ),
}));

vi.mock('@/components/auth/BackupCodesDisplay', () => ({
  BackupCodesDisplay: ({ codes, onDone }: { codes: string[]; onDone: () => void }) => (
    <div data-testid="backup-codes-display">
      {codes.map((code: string) => <span key={code}>{code}</span>)}
      <button data-testid="backup-codes-done" onClick={onDone}>Done</button>
    </div>
  ),
}));

vi.mock('@/lib/errors', () => ({
  getErrorMessage: vi.fn((_error: unknown, fallback: string) => fallback),
}));

import { userSettingsApi } from '@/lib/user-settings';
import { authApi } from '@/lib/auth';
import toast from 'react-hot-toast';
import { useRouter } from 'next/navigation';

const mockUser: User = {
  id: '1',
  email: 'test@example.com',
  firstName: 'John',
  lastName: 'Doe',
  authProvider: 'local',
  hasPassword: true,
  role: 'user',
  isActive: true,
  mustChangePassword: false,
  createdAt: '2024-01-01T00:00:00Z',
  updatedAt: '2024-01-01T00:00:00Z',
};

const mockPreferences: UserPreferences = {
  userId: 'user-1',
  dateFormat: 'YYYY-MM-DD',
  numberFormat: 'en-US',
  timezone: 'UTC',
  theme: 'system',
  colorTheme: 'default',
  uiStyle: 'standard',
  defaultCurrency: 'CAD',
  notificationEmail: false,
  twoFactorEnabled: false,
  gettingStartedDismissed: false,
  weekStartsOn: 1,
  budgetDigestEnabled: true,
  budgetDigestDay: 'MONDAY',
  showCreatedAt: false,
  timeFormat: '24h',
  favouriteReportIds: [],
  dashboardWidgets: [],
  dashboardWidgetConfig: {},
  hiddenTableColumns: {},
  preferredExchanges: [],
    defaultQuoteProvider: 'yahoo' as const,
    recentTransactionsLimit: 5,
  aiBubbleEnabled: false,
  aiTriviaEnabled: true,
  showWhatsNew: true,
  lockReconciledTransactions: false,
  investmentDescriptionAsCashPayee: false,
  payeeContactLookupEnabled: false,
  language: 'en',
  defaultMapProvider: 'device',
  createdAt: '2024-01-01T00:00:00Z',
  updatedAt: '2024-01-01T00:00:00Z',
};

describe('SecuritySection', () => {
  const mockOnPreferencesUpdated = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders the security heading and password change form', () => {
    render(
      <SecuritySection
        user={mockUser}
        preferences={mockPreferences}
        force2fa={false}
        onPreferencesUpdated={mockOnPreferencesUpdated}
      />
    );

    expect(screen.getByText('Security')).toBeInTheDocument();
    expect(screen.getByText('Change Password')).toBeInTheDocument();
    expect(screen.getByLabelText('Current Password')).toBeInTheDocument();
    expect(screen.getByLabelText('New Password')).toBeInTheDocument();
    expect(screen.getByLabelText('Confirm New Password')).toBeInTheDocument();
  });

  it('returns null when user has no password (OAuth only)', () => {
    const oauthUser = { ...mockUser, authProvider: 'oidc' as const, hasPassword: false };

    const { container } = render(
      <SecuritySection
        user={oauthUser}
        preferences={mockPreferences}
        force2fa={false}
        onPreferencesUpdated={mockOnPreferencesUpdated}
      />
    );

    expect(container.innerHTML).toBe('');
  });

  it('displays password requirements hint text', () => {
    render(
      <SecuritySection
        user={mockUser}
        preferences={mockPreferences}
        force2fa={false}
        onPreferencesUpdated={mockOnPreferencesUpdated}
      />
    );

    expect(screen.getByText(/Password must be at least 12 characters and contain/)).toBeInTheDocument();
  });

  it('shows password mismatch error', async () => {
    render(
      <SecuritySection
        user={mockUser}
        preferences={mockPreferences}
        force2fa={false}
        onPreferencesUpdated={mockOnPreferencesUpdated}
      />
    );

    fireEvent.change(screen.getByLabelText('Current Password'), { target: { value: 'OldPassword1!' } });
    fireEvent.change(screen.getByLabelText('New Password'), { target: { value: 'NewPassword1!' } });
    fireEvent.change(screen.getByLabelText('Confirm New Password'), { target: { value: 'DifferentPass1!' } });
    fireEvent.submit(screen.getByRole('button', { name: 'Change Password' }));

    await waitFor(() => {
      expect(screen.getByText('New passwords do not match')).toBeInTheDocument();
    });
  });

  it('shows two-factor authentication section', () => {
    render(
      <SecuritySection
        user={mockUser}
        preferences={mockPreferences}
        force2fa={false}
        onPreferencesUpdated={mockOnPreferencesUpdated}
      />
    );

    expect(screen.getByText('Two-Factor Authentication')).toBeInTheDocument();
  });

  it('shows trusted devices section when 2FA is enabled', async () => {
    const prefsWith2fa = { ...mockPreferences, twoFactorEnabled: true };

    render(
      <SecuritySection
        user={mockUser}
        preferences={prefsWith2fa}
        force2fa={false}
        onPreferencesUpdated={mockOnPreferencesUpdated}
      />
    );

    await waitFor(() => {
      expect(screen.getByText('Trusted Devices')).toBeInTheDocument();
    });
  });

  // --- Password change form renders with current/new/confirm fields ---
  it('renders password change form with correct input types', () => {
    render(
      <SecuritySection
        user={mockUser}
        preferences={mockPreferences}
        force2fa={false}
        onPreferencesUpdated={mockOnPreferencesUpdated}
      />
    );

    const currentPw = screen.getByLabelText('Current Password');
    const newPw = screen.getByLabelText('New Password');
    const confirmPw = screen.getByLabelText('Confirm New Password');

    expect(currentPw).toHaveAttribute('type', 'password');
    expect(newPw).toHaveAttribute('type', 'password');
    expect(confirmPw).toHaveAttribute('type', 'password');
  });

  it('renders password inputs with correct placeholders', () => {
    render(
      <SecuritySection
        user={mockUser}
        preferences={mockPreferences}
        force2fa={false}
        onPreferencesUpdated={mockOnPreferencesUpdated}
      />
    );

    expect(screen.getByPlaceholderText('Enter current password')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('Enter new password')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('Confirm new password')).toBeInTheDocument();
  });

  // --- Passwordless accounts ---
  it('lets a passwordless account add a password without a current one', async () => {
    (userSettingsApi.changePassword as any).mockResolvedValueOnce({});
    const onUserUpdated = vi.fn();
    const passwordlessUser = { ...mockUser, hasPassword: false };

    render(
      <SecuritySection
        user={passwordlessUser}
        preferences={mockPreferences}
        force2fa={false}
        onPreferencesUpdated={mockOnPreferencesUpdated}
        onUserUpdated={onUserUpdated}
      />
    );

    expect(screen.getByText('You sign in with your username alone. Add a password to require one at sign-in.')).toBeInTheDocument();
    expect(screen.queryByLabelText('Current Password')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Remove Password' })).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('New Password'), { target: { value: 'NewPassword1!' } });
    fireEvent.change(screen.getByLabelText('Confirm New Password'), { target: { value: 'NewPassword1!' } });
    fireEvent.submit(screen.getByRole('button', { name: 'Add Password' }));

    await waitFor(() => {
      expect(userSettingsApi.changePassword).toHaveBeenCalledWith({ newPassword: 'NewPassword1!' });
    });
    await waitFor(() => {
      expect(onUserUpdated).toHaveBeenCalledWith({ ...passwordlessUser, hasPassword: true });
    });
  });

  it('removes the password after asking for it', async () => {
    (userSettingsApi.removePassword as any).mockResolvedValueOnce({});
    const onUserUpdated = vi.fn();

    render(
      <SecuritySection
        user={mockUser}
        preferences={mockPreferences}
        force2fa={false}
        onPreferencesUpdated={mockOnPreferencesUpdated}
        onUserUpdated={onUserUpdated}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Remove Password' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Current Password'), { target: { value: 'OldPassword1!' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove Password' }));

    await waitFor(() => {
      expect(userSettingsApi.removePassword).toHaveBeenCalledWith('OldPassword1!');
    });
    await waitFor(() => {
      expect(onUserUpdated).toHaveBeenCalledWith({ ...mockUser, hasPassword: false });
    });
  });

  // --- Password change submission ---
  it('submits password change successfully', async () => {
    (userSettingsApi.changePassword as any).mockResolvedValueOnce({});

    render(
      <SecuritySection
        user={mockUser}
        preferences={mockPreferences}
        force2fa={false}
        onPreferencesUpdated={mockOnPreferencesUpdated}
      />
    );

    fireEvent.change(screen.getByLabelText('Current Password'), { target: { value: 'OldPassword1!' } });
    fireEvent.change(screen.getByLabelText('New Password'), { target: { value: 'NewPassword1!' } });
    fireEvent.change(screen.getByLabelText('Confirm New Password'), { target: { value: 'NewPassword1!' } });
    fireEvent.submit(screen.getByRole('button', { name: 'Change Password' }));

    await waitFor(() => {
      expect(userSettingsApi.changePassword).toHaveBeenCalledWith({
        currentPassword: 'OldPassword1!',
        newPassword: 'NewPassword1!',
      });
    });

    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith('Password changed successfully');
    });
  });

  it('shows complexity error for password missing required character types', async () => {
    render(
      <SecuritySection
        user={mockUser}
        preferences={mockPreferences}
        force2fa={false}
        onPreferencesUpdated={mockOnPreferencesUpdated}
      />
    );

    fireEvent.change(screen.getByLabelText('Current Password'), { target: { value: 'OldPassword1!' } });
    fireEvent.change(screen.getByLabelText('New Password'), { target: { value: 'alllowercase!1' } });
    fireEvent.change(screen.getByLabelText('Confirm New Password'), { target: { value: 'alllowercase!1' } });
    fireEvent.submit(screen.getByRole('button', { name: 'Change Password' }));

    await waitFor(() => {
      expect(screen.getByText('Must contain an uppercase letter')).toBeInTheDocument();
    });
  });

  it('shows minimum length error for short password', async () => {
    render(
      <SecuritySection
        user={mockUser}
        preferences={mockPreferences}
        force2fa={false}
        onPreferencesUpdated={mockOnPreferencesUpdated}
      />
    );

    fireEvent.change(screen.getByLabelText('Current Password'), { target: { value: 'oldpass123' } });
    fireEvent.change(screen.getByLabelText('New Password'), { target: { value: 'short' } });
    fireEvent.change(screen.getByLabelText('Confirm New Password'), { target: { value: 'short' } });
    fireEvent.submit(screen.getByRole('button', { name: 'Change Password' }));

    await waitFor(() => {
      expect(screen.getByText('Password must be at least 12 characters')).toBeInTheDocument();
    });
  });

  // --- Error handling for password change ---
  it('shows error toast when password change API fails', async () => {
    (userSettingsApi.changePassword as any).mockRejectedValueOnce(new Error('API error'));

    render(
      <SecuritySection
        user={mockUser}
        preferences={mockPreferences}
        force2fa={false}
        onPreferencesUpdated={mockOnPreferencesUpdated}
      />
    );

    fireEvent.change(screen.getByLabelText('Current Password'), { target: { value: 'OldPassword1!' } });
    fireEvent.change(screen.getByLabelText('New Password'), { target: { value: 'NewPassword1!' } });
    fireEvent.change(screen.getByLabelText('Confirm New Password'), { target: { value: 'NewPassword1!' } });
    fireEvent.submit(screen.getByRole('button', { name: 'Change Password' }));

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith('Failed to change password');
    });
  });

  it('clears password fields after successful change', async () => {
    (userSettingsApi.changePassword as any).mockResolvedValueOnce({});

    render(
      <SecuritySection
        user={mockUser}
        preferences={mockPreferences}
        force2fa={false}
        onPreferencesUpdated={mockOnPreferencesUpdated}
      />
    );

    fireEvent.change(screen.getByLabelText('Current Password'), { target: { value: 'OldPassword1!' } });
    fireEvent.change(screen.getByLabelText('New Password'), { target: { value: 'NewPassword1!' } });
    fireEvent.change(screen.getByLabelText('Confirm New Password'), { target: { value: 'NewPassword1!' } });
    fireEvent.submit(screen.getByRole('button', { name: 'Change Password' }));

    await waitFor(() => {
      expect((screen.getByLabelText('Current Password') as HTMLInputElement).value).toBe('');
      expect((screen.getByLabelText('New Password') as HTMLInputElement).value).toBe('');
      expect((screen.getByLabelText('Confirm New Password') as HTMLInputElement).value).toBe('');
    });
  });

  // --- 2FA setup button (when not enabled) ---
  it('shows Enable 2FA button when 2FA is not enabled', () => {
    render(
      <SecuritySection
        user={mockUser}
        preferences={mockPreferences}
        force2fa={false}
        onPreferencesUpdated={mockOnPreferencesUpdated}
      />
    );

    expect(screen.getByRole('button', { name: 'Enable 2FA' })).toBeInTheDocument();
    expect(screen.getByText('Add an extra layer of security to your account.')).toBeInTheDocument();
  });

  it('opens 2FA setup modal when Enable 2FA is clicked', async () => {
    render(
      <SecuritySection
        user={mockUser}
        preferences={mockPreferences}
        force2fa={false}
        onPreferencesUpdated={mockOnPreferencesUpdated}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Enable 2FA' }));

    await waitFor(() => {
      expect(screen.getByTestId('two-factor-setup')).toBeInTheDocument();
    });
  });

  // --- SSO account with a local password ---
  describe('SSO user with a local password', () => {
    const ssoUser = { ...mockUser, authProvider: 'oidc' as const, hasPassword: true };

    it('shows only the SSO-unavailable message when the instance flag is off', () => {
      render(
        <SecuritySection
          user={ssoUser}
          preferences={mockPreferences}
          force2fa={false}
          onPreferencesUpdated={mockOnPreferencesUpdated}
        />
      );
      expect(screen.getByText(/Two-factor authentication is not available for SSO accounts/)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Enable 2FA' })).not.toBeInTheDocument();
      expect(screen.getByText(/Password sign-in is turned off for SSO accounts on this server/)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Change Password' })).not.toBeInTheDocument();
    });

    it('shows the 2FA controls and the fallback notice when the flag is on', () => {
      render(
        <SecuritySection
          user={ssoUser}
          preferences={mockPreferences}
          force2fa={false}
          oidcPasswordLogin={true}
          onPreferencesUpdated={mockOnPreferencesUpdated}
        />
      );
      expect(screen.getByRole('button', { name: 'Enable 2FA' })).toBeInTheDocument();
      expect(screen.queryByText(/Two-factor authentication is not available for SSO accounts/)).not.toBeInTheDocument();
      expect(screen.getByText(/when SSO is unavailable/)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Change Password' })).toBeInTheDocument();
    });

    it('loads trusted devices when the flag is on and 2FA is enabled', async () => {
      render(
        <SecuritySection
          user={ssoUser}
          preferences={{ ...mockPreferences, twoFactorEnabled: true }}
          force2fa={false}
          oidcPasswordLogin={true}
          onPreferencesUpdated={mockOnPreferencesUpdated}
        />
      );
      await waitFor(() => expect(authApi.getTrustedDevices).toHaveBeenCalled());
      expect(screen.getByRole('button', { name: 'Disable 2FA' })).toBeInTheDocument();
    });
  });

  // --- 2FA disable button (when enabled) ---
  it('shows Disable 2FA button when 2FA is enabled and force2fa is false', async () => {
    const prefsWith2fa = { ...mockPreferences, twoFactorEnabled: true };

    render(
      <SecuritySection
        user={mockUser}
        preferences={prefsWith2fa}
        force2fa={false}
        onPreferencesUpdated={mockOnPreferencesUpdated}
      />
    );

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Disable 2FA' })).toBeInTheDocument();
    });
    expect(screen.getByText('Enabled')).toBeInTheDocument();
    expect(screen.getByText('Your account is protected with TOTP verification.')).toBeInTheDocument();
  });

  it('shows "Required by administrator" instead of Disable button when force2fa is true', async () => {
    const prefsWith2fa = { ...mockPreferences, twoFactorEnabled: true };

    render(
      <SecuritySection
        user={mockUser}
        preferences={prefsWith2fa}
        force2fa={true}
        onPreferencesUpdated={mockOnPreferencesUpdated}
      />
    );

    await waitFor(() => {
      expect(screen.getByText('Required by administrator')).toBeInTheDocument();
    });
    expect(screen.queryByRole('button', { name: 'Disable 2FA' })).not.toBeInTheDocument();
  });

  // --- 2FA verify code dialog ---
  it('opens disable 2FA modal when Disable 2FA is clicked', async () => {
    const prefsWith2fa = { ...mockPreferences, twoFactorEnabled: true };

    render(
      <SecuritySection
        user={mockUser}
        preferences={prefsWith2fa}
        force2fa={false}
        onPreferencesUpdated={mockOnPreferencesUpdated}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Disable 2FA' }));

    await waitFor(() => {
      expect(screen.getByText('Disable Two-Factor Authentication')).toBeInTheDocument();
      expect(screen.getByText('Enter the 6-digit code from your authenticator app, or one of your backup codes (xxxx-xxxx), to confirm disabling 2FA.')).toBeInTheDocument();
      expect(screen.getByLabelText('Verification Code')).toBeInTheDocument();
    });
  });

  it('disables the confirm button when code is less than 6 digits', async () => {
    const prefsWith2fa = { ...mockPreferences, twoFactorEnabled: true };

    render(
      <SecuritySection
        user={mockUser}
        preferences={prefsWith2fa}
        force2fa={false}
        onPreferencesUpdated={mockOnPreferencesUpdated}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Disable 2FA' }));

    await waitFor(() => {
      expect(screen.getByText('Disable Two-Factor Authentication')).toBeInTheDocument();
    });

    // Enter a short code
    fireEvent.change(screen.getByLabelText('Verification Code'), { target: { value: '123' } });

    // The Disable 2FA button in the modal should be disabled
    const disableButtons = screen.getAllByRole('button', { name: /Disable 2FA/ });
    const modalDisableBtn = disableButtons[disableButtons.length - 1];
    expect(modalDisableBtn).toBeDisabled();
  });

  it('calls disable2FA API with correct code when confirmed', async () => {
    const prefsWith2fa = { ...mockPreferences, twoFactorEnabled: true };
    (authApi.disable2FA as any).mockResolvedValueOnce({});

    render(
      <SecuritySection
        user={mockUser}
        preferences={prefsWith2fa}
        force2fa={false}
        onPreferencesUpdated={mockOnPreferencesUpdated}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Disable 2FA' }));

    await waitFor(() => {
      expect(screen.getByLabelText('Verification Code')).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText('Verification Code'), { target: { value: '123456' } });

    // Find the Disable 2FA button in the modal (not the one in the main section)
    const disableButtons = screen.getAllByRole('button', { name: /Disable 2FA/ });
    const modalDisableBtn = disableButtons[disableButtons.length - 1];
    fireEvent.click(modalDisableBtn);

    await waitFor(() => {
      expect(authApi.disable2FA).toHaveBeenCalledWith('123456');
    });

    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith('Two-factor authentication disabled');
    });
  });

  it('accepts a backup code to disable 2FA, for a user whose authenticator codes no longer work', async () => {
    const prefsWith2fa = { ...mockPreferences, twoFactorEnabled: true };
    (authApi.disable2FA as any).mockResolvedValueOnce({});

    render(
      <SecuritySection
        user={mockUser}
        preferences={prefsWith2fa}
        force2fa={false}
        onPreferencesUpdated={mockOnPreferencesUpdated}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Disable 2FA' }));
    await waitFor(() => {
      expect(screen.getByLabelText('Verification Code')).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText('Verification Code'), { target: { value: 'ABCD-EF01' } });
    const disableButtons = screen.getAllByRole('button', { name: /Disable 2FA/ });
    const modalDisableBtn = disableButtons[disableButtons.length - 1];
    expect(modalDisableBtn).not.toBeDisabled();
    fireEvent.click(modalDisableBtn);

    await waitFor(() => {
      expect(authApi.disable2FA).toHaveBeenCalledWith('abcd-ef01');
    });
  });

  it('closes disable 2FA modal when cancel is clicked', async () => {
    const prefsWith2fa = { ...mockPreferences, twoFactorEnabled: true };

    render(
      <SecuritySection
        user={mockUser}
        preferences={prefsWith2fa}
        force2fa={false}
        onPreferencesUpdated={mockOnPreferencesUpdated}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Disable 2FA' }));

    await waitFor(() => {
      expect(screen.getByText('Disable Two-Factor Authentication')).toBeInTheDocument();
    });

    // Click cancel in the modal
    const cancelButtons = screen.getAllByRole('button', { name: 'Cancel' });
    fireEvent.click(cancelButtons[0]);

    await waitFor(() => {
      expect(screen.queryByText('Disable Two-Factor Authentication')).not.toBeInTheDocument();
    });
  });

  // --- Trusted devices list rendering ---
  it('renders trusted devices list when devices are loaded', async () => {
    const prefsWith2fa = { ...mockPreferences, twoFactorEnabled: true };
    const mockDevices = [
      {
        id: 'dev-1',
        deviceName: 'Chrome on Windows',
        ipAddress: '192.168.1.1',
        lastUsedAt: '2024-01-15T00:00:00Z',
        expiresAt: '2024-02-15T00:00:00Z',
        createdAt: '2024-01-01T00:00:00Z',
        isCurrent: true,
      },
      {
        id: 'dev-2',
        deviceName: 'Firefox on macOS',
        ipAddress: '10.0.0.1',
        lastUsedAt: '2024-01-10T00:00:00Z',
        expiresAt: '2024-02-10T00:00:00Z',
        createdAt: '2024-01-05T00:00:00Z',
        isCurrent: false,
      },
    ];

    (authApi.getTrustedDevices as any).mockResolvedValueOnce(mockDevices);

    render(
      <SecuritySection
        user={mockUser}
        preferences={prefsWith2fa}
        force2fa={false}
        onPreferencesUpdated={mockOnPreferencesUpdated}
      />
    );

    await waitFor(() => {
      expect(screen.getByText('Chrome on Windows')).toBeInTheDocument();
      expect(screen.getByText('Firefox on macOS')).toBeInTheDocument();
    });

    // Check "Current" badge
    expect(screen.getByText('Current')).toBeInTheDocument();

    // Check IP addresses
    expect(screen.getByText('IP: 192.168.1.1')).toBeInTheDocument();
    expect(screen.getByText('IP: 10.0.0.1')).toBeInTheDocument();
  });

  it('shows no trusted devices message when list is empty', async () => {
    const prefsWith2fa = { ...mockPreferences, twoFactorEnabled: true };
    (authApi.getTrustedDevices as any).mockResolvedValueOnce([]);

    render(
      <SecuritySection
        user={mockUser}
        preferences={prefsWith2fa}
        force2fa={false}
        onPreferencesUpdated={mockOnPreferencesUpdated}
      />
    );

    await waitFor(() => {
      expect(screen.getByText(/No trusted devices/)).toBeInTheDocument();
    });
  });

  // --- Revoke single device button ---
  it('revokes a single device when Revoke button is clicked', async () => {
    const prefsWith2fa = { ...mockPreferences, twoFactorEnabled: true };
    const mockDevices = [
      {
        id: 'dev-1',
        deviceName: 'Chrome on Windows',
        ipAddress: '192.168.1.1',
        lastUsedAt: '2024-01-15T00:00:00Z',
        expiresAt: '2024-02-15T00:00:00Z',
        createdAt: '2024-01-01T00:00:00Z',
        isCurrent: false,
      },
    ];

    (authApi.getTrustedDevices as any).mockResolvedValueOnce(mockDevices);
    (authApi.revokeTrustedDevice as any).mockResolvedValueOnce({});

    render(
      <SecuritySection
        user={mockUser}
        preferences={prefsWith2fa}
        force2fa={false}
        onPreferencesUpdated={mockOnPreferencesUpdated}
      />
    );

    await waitFor(() => {
      expect(screen.getByText('Chrome on Windows')).toBeInTheDocument();
    });

    // Click the Revoke button next to the device
    const revokeButton = screen.getByRole('button', { name: 'Revoke' });
    fireEvent.click(revokeButton);

    await waitFor(() => {
      expect(authApi.revokeTrustedDevice).toHaveBeenCalledWith('dev-1');
    });

    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith('Device revoked');
    });
  });

  it('shows error toast when revoking a device fails', async () => {
    const prefsWith2fa = { ...mockPreferences, twoFactorEnabled: true };
    const mockDevices = [
      {
        id: 'dev-1',
        deviceName: 'Chrome on Windows',
        ipAddress: '192.168.1.1',
        lastUsedAt: '2024-01-15T00:00:00Z',
        expiresAt: '2024-02-15T00:00:00Z',
        createdAt: '2024-01-01T00:00:00Z',
        isCurrent: false,
      },
    ];

    (authApi.getTrustedDevices as any).mockResolvedValueOnce(mockDevices);
    (authApi.revokeTrustedDevice as any).mockRejectedValueOnce(new Error('Revoke failed'));

    render(
      <SecuritySection
        user={mockUser}
        preferences={prefsWith2fa}
        force2fa={false}
        onPreferencesUpdated={mockOnPreferencesUpdated}
      />
    );

    await waitFor(() => {
      expect(screen.getByText('Chrome on Windows')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Revoke' }));

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith('Failed to revoke device');
    });
  });

  // --- Revoke all devices button ---
  it('shows Revoke All button when there are trusted devices', async () => {
    const prefsWith2fa = { ...mockPreferences, twoFactorEnabled: true };
    const mockDevices = [
      {
        id: 'dev-1',
        deviceName: 'Chrome on Windows',
        ipAddress: '192.168.1.1',
        lastUsedAt: '2024-01-15T00:00:00Z',
        expiresAt: '2024-02-15T00:00:00Z',
        createdAt: '2024-01-01T00:00:00Z',
        isCurrent: false,
      },
    ];

    (authApi.getTrustedDevices as any).mockResolvedValueOnce(mockDevices);

    render(
      <SecuritySection
        user={mockUser}
        preferences={prefsWith2fa}
        force2fa={false}
        onPreferencesUpdated={mockOnPreferencesUpdated}
      />
    );

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Revoke All' })).toBeInTheDocument();
    });
  });

  it('opens revoke all confirmation modal', async () => {
    const prefsWith2fa = { ...mockPreferences, twoFactorEnabled: true };
    const mockDevices = [
      {
        id: 'dev-1',
        deviceName: 'Chrome on Windows',
        ipAddress: '192.168.1.1',
        lastUsedAt: '2024-01-15T00:00:00Z',
        expiresAt: '2024-02-15T00:00:00Z',
        createdAt: '2024-01-01T00:00:00Z',
        isCurrent: false,
      },
    ];

    (authApi.getTrustedDevices as any).mockResolvedValueOnce(mockDevices);

    render(
      <SecuritySection
        user={mockUser}
        preferences={prefsWith2fa}
        force2fa={false}
        onPreferencesUpdated={mockOnPreferencesUpdated}
      />
    );

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Revoke All' })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Revoke All' }));

    await waitFor(() => {
      expect(screen.getByText('Revoke All Trusted Devices')).toBeInTheDocument();
      expect(screen.getByText(/This will remove all trusted devices/)).toBeInTheDocument();
    });
  });

  it('revokes all devices when confirmed in modal', async () => {
    const prefsWith2fa = { ...mockPreferences, twoFactorEnabled: true };
    const mockDevices = [
      {
        id: 'dev-1',
        deviceName: 'Chrome on Windows',
        ipAddress: '192.168.1.1',
        lastUsedAt: '2024-01-15T00:00:00Z',
        expiresAt: '2024-02-15T00:00:00Z',
        createdAt: '2024-01-01T00:00:00Z',
        isCurrent: false,
      },
      {
        id: 'dev-2',
        deviceName: 'Firefox on macOS',
        ipAddress: '10.0.0.1',
        lastUsedAt: '2024-01-10T00:00:00Z',
        expiresAt: '2024-02-10T00:00:00Z',
        createdAt: '2024-01-05T00:00:00Z',
        isCurrent: false,
      },
    ];

    (authApi.getTrustedDevices as any).mockResolvedValueOnce(mockDevices);
    (authApi.revokeAllTrustedDevices as any).mockResolvedValueOnce({ count: 2 });

    render(
      <SecuritySection
        user={mockUser}
        preferences={prefsWith2fa}
        force2fa={false}
        onPreferencesUpdated={mockOnPreferencesUpdated}
      />
    );

    await waitFor(() => {
      expect(screen.getByText('Chrome on Windows')).toBeInTheDocument();
    });

    // Click the Revoke All button in the header
    const revokeAllButtons = screen.getAllByRole('button', { name: 'Revoke All' });
    fireEvent.click(revokeAllButtons[0]);

    await waitFor(() => {
      expect(screen.getByText('Revoke All Trusted Devices')).toBeInTheDocument();
    });

    // Confirm in the modal - find the Revoke All button inside the modal
    const modalRevokeAll = screen.getAllByRole('button', { name: 'Revoke All' });
    // The last one is in the modal
    fireEvent.click(modalRevokeAll[modalRevokeAll.length - 1]);

    await waitFor(() => {
      expect(authApi.revokeAllTrustedDevices).toHaveBeenCalled();
    });

    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith('2 device(s) revoked');
    });
  });

  it('closes revoke all modal when cancel is clicked', async () => {
    const prefsWith2fa = { ...mockPreferences, twoFactorEnabled: true };
    const mockDevices = [
      {
        id: 'dev-1',
        deviceName: 'Chrome on Windows',
        ipAddress: '192.168.1.1',
        lastUsedAt: '2024-01-15T00:00:00Z',
        expiresAt: '2024-02-15T00:00:00Z',
        createdAt: '2024-01-01T00:00:00Z',
        isCurrent: false,
      },
    ];

    (authApi.getTrustedDevices as any).mockResolvedValueOnce(mockDevices);

    render(
      <SecuritySection
        user={mockUser}
        preferences={prefsWith2fa}
        force2fa={false}
        onPreferencesUpdated={mockOnPreferencesUpdated}
      />
    );

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Revoke All' })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Revoke All' }));

    await waitFor(() => {
      expect(screen.getByText('Revoke All Trusted Devices')).toBeInTheDocument();
    });

    // Click cancel
    const cancelButton = screen.getByRole('button', { name: 'Cancel' });
    fireEvent.click(cancelButton);

    await waitFor(() => {
      expect(screen.queryByText('Revoke All Trusted Devices')).not.toBeInTheDocument();
    });
  });

  it('shows error toast when revoking all devices fails', async () => {
    const prefsWith2fa = { ...mockPreferences, twoFactorEnabled: true };
    const mockDevices = [
      {
        id: 'dev-1',
        deviceName: 'Chrome on Windows',
        ipAddress: null,
        lastUsedAt: '2024-01-15T00:00:00Z',
        expiresAt: '2024-02-15T00:00:00Z',
        createdAt: '2024-01-01T00:00:00Z',
        isCurrent: false,
      },
    ];

    (authApi.getTrustedDevices as any).mockResolvedValueOnce(mockDevices);
    (authApi.revokeAllTrustedDevices as any).mockRejectedValueOnce(new Error('Revoke all failed'));

    render(
      <SecuritySection
        user={mockUser}
        preferences={prefsWith2fa}
        force2fa={false}
        onPreferencesUpdated={mockOnPreferencesUpdated}
      />
    );

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Revoke All' })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Revoke All' }));

    await waitFor(() => {
      expect(screen.getByText('Revoke All Trusted Devices')).toBeInTheDocument();
    });

    const modalRevokeAll = screen.getAllByRole('button', { name: 'Revoke All' });
    fireEvent.click(modalRevokeAll[modalRevokeAll.length - 1]);

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith('Failed to revoke devices');
    });
  });

  // --- SSO info banner ---
  it('shows SSO info banner for OIDC users', () => {
    const oidcUser = { ...mockUser, authProvider: 'oidc' as const };

    render(
      <SecuritySection
        user={oidcUser}
        preferences={mockPreferences}
        force2fa={false}
        onPreferencesUpdated={mockOnPreferencesUpdated}
      />
    );

    const ssoElements = screen.getAllByText(/Single Sign-On \(SSO\)/);
    expect(ssoElements.length).toBeGreaterThanOrEqual(1);
  });

  it('does not show SSO info banner for local users', () => {
    render(
      <SecuritySection
        user={mockUser}
        preferences={mockPreferences}
        force2fa={false}
        onPreferencesUpdated={mockOnPreferencesUpdated}
      />
    );

    expect(screen.queryByText(/Single Sign-On \(SSO\)/)).not.toBeInTheDocument();
  });

  // --- SSO users: 2FA settings hidden ---
  it('hides 2FA controls for SSO users but keeps heading and explanation', () => {
    const oidcUser = { ...mockUser, authProvider: 'oidc' as const };

    render(
      <SecuritySection
        user={oidcUser}
        preferences={mockPreferences}
        force2fa={false}
        onPreferencesUpdated={mockOnPreferencesUpdated}
      />
    );

    expect(screen.getByText('Two-Factor Authentication')).toBeInTheDocument();
    expect(screen.getByText(/not available for SSO accounts/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Enable 2FA' })).not.toBeInTheDocument();
  });

  it('hides 2FA controls for SSO users even when 2FA was previously enabled', () => {
    const oidcUser = { ...mockUser, authProvider: 'oidc' as const };
    const prefsWith2fa = { ...mockPreferences, twoFactorEnabled: true };

    render(
      <SecuritySection
        user={oidcUser}
        preferences={prefsWith2fa}
        force2fa={false}
        onPreferencesUpdated={mockOnPreferencesUpdated}
      />
    );

    expect(screen.getByText('Two-Factor Authentication')).toBeInTheDocument();
    expect(screen.getByText(/not available for SSO accounts/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Disable 2FA' })).not.toBeInTheDocument();
    expect(screen.queryByText('Backup Codes')).not.toBeInTheDocument();
    expect(screen.queryByText('Trusted Devices')).not.toBeInTheDocument();
  });

  // --- 2FA disable error handling ---
  it('shows error toast when disable 2FA API fails', async () => {
    const prefsWith2fa = { ...mockPreferences, twoFactorEnabled: true };
    (authApi.disable2FA as any).mockRejectedValueOnce(new Error('Invalid code'));

    render(
      <SecuritySection
        user={mockUser}
        preferences={prefsWith2fa}
        force2fa={false}
        onPreferencesUpdated={mockOnPreferencesUpdated}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Disable 2FA' }));

    await waitFor(() => {
      expect(screen.getByLabelText('Verification Code')).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText('Verification Code'), { target: { value: '999999' } });

    const disableButtons = screen.getAllByRole('button', { name: /Disable 2FA/ });
    fireEvent.click(disableButtons[disableButtons.length - 1]);

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith('Failed to disable 2FA');
    });
  });

  // --- Trusted devices not shown when 2FA disabled ---
  it('does not show trusted devices section when 2FA is not enabled', () => {
    render(
      <SecuritySection
        user={mockUser}
        preferences={mockPreferences}
        force2fa={false}
        onPreferencesUpdated={mockOnPreferencesUpdated}
      />
    );

    expect(screen.queryByText('Trusted Devices')).not.toBeInTheDocument();
  });

  // --- 2FA Setup Modal onComplete callback ---
  it('enables 2FA and calls onPreferencesUpdated when setup is completed', async () => {
    render(
      <SecuritySection
        user={mockUser}
        preferences={mockPreferences}
        force2fa={false}
        onPreferencesUpdated={mockOnPreferencesUpdated}
      />
    );

    // Open the 2FA setup modal
    fireEvent.click(screen.getByRole('button', { name: 'Enable 2FA' }));

    await waitFor(() => {
      expect(screen.getByTestId('two-factor-setup')).toBeInTheDocument();
    });

    // Click the Complete button in the mocked TwoFactorSetup
    fireEvent.click(screen.getByTestId('2fa-complete'));

    await waitFor(() => {
      expect(mockOnPreferencesUpdated).toHaveBeenCalledWith(
        expect.objectContaining({ twoFactorEnabled: true })
      );
    });
  });

  // --- 2FA Setup Modal onSkip callback ---
  it('closes 2FA setup modal when skip is clicked', async () => {
    render(
      <SecuritySection
        user={mockUser}
        preferences={mockPreferences}
        force2fa={false}
        onPreferencesUpdated={mockOnPreferencesUpdated}
      />
    );

    // Open the 2FA setup modal
    fireEvent.click(screen.getByRole('button', { name: 'Enable 2FA' }));

    await waitFor(() => {
      expect(screen.getByTestId('two-factor-setup')).toBeInTheDocument();
    });

    // Click the Skip button in the mocked TwoFactorSetup
    fireEvent.click(screen.getByTestId('2fa-skip'));

    await waitFor(() => {
      expect(screen.queryByTestId('two-factor-setup')).not.toBeInTheDocument();
    });

    // onPreferencesUpdated should not have been called since user skipped
    expect(mockOnPreferencesUpdated).not.toHaveBeenCalled();
  });

  // --- Trusted devices: device without IP address ---
  it('renders device without IP address correctly', async () => {
    const prefsWith2fa = { ...mockPreferences, twoFactorEnabled: true };
    const mockDevices = [
      {
        id: 'dev-1',
        deviceName: 'Safari on iPhone',
        ipAddress: null,
        lastUsedAt: '2024-01-15T00:00:00Z',
        expiresAt: '2024-02-15T00:00:00Z',
        createdAt: '2024-01-01T00:00:00Z',
        isCurrent: false,
      },
    ];

    (authApi.getTrustedDevices as any).mockResolvedValueOnce(mockDevices);

    render(
      <SecuritySection
        user={mockUser}
        preferences={prefsWith2fa}
        force2fa={false}
        onPreferencesUpdated={mockOnPreferencesUpdated}
      />
    );

    await waitFor(() => {
      expect(screen.getByText('Safari on iPhone')).toBeInTheDocument();
    });

    // IP address should not be rendered when null
    expect(screen.queryByText(/IP:/)).not.toBeInTheDocument();
  });

  // --- Modal onClose callbacks (Escape key) ---
  it('closes 2FA setup modal via Escape key (onClose callback)', async () => {
    render(
      <SecuritySection
        user={mockUser}
        preferences={mockPreferences}
        force2fa={false}
        onPreferencesUpdated={mockOnPreferencesUpdated}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Enable 2FA' }));

    await waitFor(() => {
      expect(screen.getByTestId('two-factor-setup')).toBeInTheDocument();
    });

    fireEvent.keyDown(document, { key: 'Escape' });

    await waitFor(() => {
      expect(screen.queryByTestId('two-factor-setup')).not.toBeInTheDocument();
    });
  });

  it('closes disable 2FA modal via Escape key and clears the code (onClose callback)', async () => {
    const prefsWith2fa = { ...mockPreferences, twoFactorEnabled: true };

    render(
      <SecuritySection
        user={mockUser}
        preferences={prefsWith2fa}
        force2fa={false}
        onPreferencesUpdated={mockOnPreferencesUpdated}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Disable 2FA' }));

    await waitFor(() => {
      expect(screen.getByLabelText('Verification Code')).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText('Verification Code'), { target: { value: '123456' } });
    fireEvent.keyDown(document, { key: 'Escape' });

    await waitFor(() => {
      expect(screen.queryByText('Disable Two-Factor Authentication')).not.toBeInTheDocument();
    });
  });

  it('closes revoke all modal via Escape key (onClose callback)', async () => {
    const prefsWith2fa = { ...mockPreferences, twoFactorEnabled: true };
    const mockDevices = [
      {
        id: 'dev-1',
        deviceName: 'Chrome on Windows',
        ipAddress: '192.168.1.1',
        lastUsedAt: '2024-01-15T00:00:00Z',
        expiresAt: '2024-02-15T00:00:00Z',
        createdAt: '2024-01-01T00:00:00Z',
        isCurrent: false,
      },
    ];

    (authApi.getTrustedDevices as any).mockResolvedValueOnce(mockDevices);

    render(
      <SecuritySection
        user={mockUser}
        preferences={prefsWith2fa}
        force2fa={false}
        onPreferencesUpdated={mockOnPreferencesUpdated}
      />
    );

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Revoke All' })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Revoke All' }));

    await waitFor(() => {
      expect(screen.getByText('Revoke All Trusted Devices')).toBeInTheDocument();
    });

    fireEvent.keyDown(document, { key: 'Escape' });

    await waitFor(() => {
      expect(screen.queryByText('Revoke All Trusted Devices')).not.toBeInTheDocument();
    });
  });

  // --- Verification code keeps only what a TOTP or backup code can hold ---
  it('strips characters no authenticator or backup code contains', async () => {
    const prefsWith2fa = { ...mockPreferences, twoFactorEnabled: true };

    render(
      <SecuritySection
        user={mockUser}
        preferences={prefsWith2fa}
        force2fa={false}
        onPreferencesUpdated={mockOnPreferencesUpdated}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Disable 2FA' }));

    await waitFor(() => {
      expect(screen.getByLabelText('Verification Code')).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText('Verification Code'), { target: { value: 'xyz 12!3#' } });

    expect((screen.getByLabelText('Verification Code') as HTMLInputElement).value).toBe('123');
  });

  // --- Backup Codes ---
  it('shows Backup Codes section when 2FA is enabled', async () => {
    const prefsWith2fa = { ...mockPreferences, twoFactorEnabled: true };

    render(
      <SecuritySection
        user={mockUser}
        preferences={prefsWith2fa}
        force2fa={false}
        onPreferencesUpdated={mockOnPreferencesUpdated}
      />
    );

    await waitFor(() => {
      expect(screen.getByText('Backup Codes')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Regenerate codes' })).toBeInTheDocument();
    });
  });

  it('does not show Backup Codes section when 2FA is not enabled', () => {
    render(
      <SecuritySection
        user={mockUser}
        preferences={mockPreferences}
        force2fa={false}
        onPreferencesUpdated={mockOnPreferencesUpdated}
      />
    );

    expect(screen.queryByText('Backup Codes')).not.toBeInTheDocument();
  });

  it('opens verification modal when Regenerate codes is clicked', async () => {
    const prefsWith2fa = { ...mockPreferences, twoFactorEnabled: true };

    render(
      <SecuritySection
        user={mockUser}
        preferences={prefsWith2fa}
        force2fa={false}
        onPreferencesUpdated={mockOnPreferencesUpdated}
      />
    );

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Regenerate codes' })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Regenerate codes' }));

    await waitFor(() => {
      expect(screen.getByText('Regenerate Backup Codes')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Regenerate' })).toBeDisabled();
    });
  });

  it('generates and displays backup codes after verification', async () => {
    const prefsWith2fa = { ...mockPreferences, twoFactorEnabled: true };
    const mockCodes = ['a1b2-c3d4', 'e5f6-7890'];
    (authApi.generateBackupCodes as any).mockResolvedValueOnce({ codes: mockCodes });

    render(
      <SecuritySection
        user={mockUser}
        preferences={prefsWith2fa}
        force2fa={false}
        onPreferencesUpdated={mockOnPreferencesUpdated}
      />
    );

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Regenerate codes' })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Regenerate codes' }));

    await waitFor(() => {
      expect(screen.getByText('Regenerate Backup Codes')).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText('Verification Code'), { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: 'Regenerate' }));

    await waitFor(() => {
      expect(authApi.generateBackupCodes).toHaveBeenCalledWith('123456');
      expect(screen.getByTestId('backup-codes-display')).toBeInTheDocument();
    });
  });

  it('shows error toast when generating backup codes fails', async () => {
    const prefsWith2fa = { ...mockPreferences, twoFactorEnabled: true };
    (authApi.generateBackupCodes as any).mockRejectedValueOnce(new Error('Failed'));

    render(
      <SecuritySection
        user={mockUser}
        preferences={prefsWith2fa}
        force2fa={false}
        onPreferencesUpdated={mockOnPreferencesUpdated}
      />
    );

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Regenerate codes' })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Regenerate codes' }));

    await waitFor(() => {
      expect(screen.getByText('Regenerate Backup Codes')).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText('Verification Code'), { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: 'Regenerate' }));

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith('Failed to generate backup codes');
    });
  });

  it('closes backup codes modal when Done is clicked', async () => {
    const prefsWith2fa = { ...mockPreferences, twoFactorEnabled: true };
    const mockCodes = ['a1b2-c3d4', 'e5f6-7890'];
    (authApi.generateBackupCodes as any).mockResolvedValueOnce({ codes: mockCodes });

    render(
      <SecuritySection
        user={mockUser}
        preferences={prefsWith2fa}
        force2fa={false}
        onPreferencesUpdated={mockOnPreferencesUpdated}
      />
    );

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Regenerate codes' })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Regenerate codes' }));

    await waitFor(() => {
      expect(screen.getByText('Regenerate Backup Codes')).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText('Verification Code'), { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: 'Regenerate' }));

    await waitFor(() => {
      expect(screen.getByTestId('backup-codes-display')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId('backup-codes-done'));

    await waitFor(() => {
      expect(screen.queryByTestId('backup-codes-display')).not.toBeInTheDocument();
    });
  });

  // --- 2FA reset (replace an exposed or unusable authenticator) ---
  describe('Reset 2FA', () => {
    const prefsWith2fa = { ...mockPreferences, twoFactorEnabled: true };

    const renderEnabled = (force2fa: boolean) =>
      render(
        <SecuritySection
          user={mockUser}
          preferences={prefsWith2fa}
          force2fa={force2fa}
          onPreferencesUpdated={mockOnPreferencesUpdated}
        />
      );

    const openResetDialog = async () => {
      await waitFor(() => {
        expect(screen.getByRole('button', { name: 'Reset 2FA' })).toBeInTheDocument();
      });
      fireEvent.click(screen.getByRole('button', { name: 'Reset 2FA' }));
      await waitFor(() => {
        expect(screen.getByRole('dialog', { name: 'Reset Two-Factor Authentication' })).toBeInTheDocument();
      });
      return screen.getByRole('dialog', { name: 'Reset Two-Factor Authentication' });
    };

    const fillAndSubmit = (dialog: HTMLElement, password: string, code: string) => {
      fireEvent.change(within(dialog).getByLabelText('Account Password'), { target: { value: password } });
      fireEvent.change(within(dialog).getByLabelText('Authenticator or Backup Code'), { target: { value: code } });
      fireEvent.click(within(dialog).getByRole('button', { name: 'Reset 2FA' }));
    };

    it('is offered under FORCE_2FA, where Disable is not', async () => {
      renderEnabled(true);

      await waitFor(() => {
        expect(screen.getByRole('button', { name: 'Reset 2FA' })).toBeInTheDocument();
      });
      expect(screen.getByText('Required by administrator')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Disable 2FA' })).not.toBeInTheDocument();
    });

    it('is offered beside Disable when 2FA is optional, and not at all when 2FA is off', async () => {
      const { unmount } = renderEnabled(false);
      await waitFor(() => {
        expect(screen.getByRole('button', { name: 'Reset 2FA' })).toBeInTheDocument();
      });
      expect(screen.getByRole('button', { name: 'Disable 2FA' })).toBeInTheDocument();
      unmount();

      render(
        <SecuritySection
          user={mockUser}
          preferences={mockPreferences}
          force2fa={true}
          onPreferencesUpdated={mockOnPreferencesUpdated}
        />
      );
      expect(screen.queryByRole('button', { name: 'Reset 2FA' })).not.toBeInTheDocument();
    });

    it('explains when to use it and asks for the password and a code', async () => {
      renderEnabled(true);
      const dialog = await openResetDialog();

      expect(within(dialog).getByText(/stopped working \(for example after a server secret change\)/)).toBeInTheDocument();
      expect(within(dialog).getByText(/enter one of your backup codes/)).toBeInTheDocument();
      const submit = within(dialog).getByRole('button', { name: 'Reset 2FA' });
      expect(submit).toBeDisabled();

      // A password alone is not enough: the code is required.
      fireEvent.change(within(dialog).getByLabelText('Account Password'), { target: { value: 'pw' } });
      expect(submit).toBeDisabled();
      fireEvent.change(within(dialog).getByLabelText('Authenticator or Backup Code'), { target: { value: '12345' } });
      expect(submit).toBeDisabled();
      fireEvent.change(within(dialog).getByLabelText('Authenticator or Backup Code'), { target: { value: '123456' } });
      expect(submit).toBeEnabled();
    });

    it('resets with a backup code and starts enrollment in place when 2FA is optional', async () => {
      renderEnabled(false);
      const dialog = await openResetDialog();

      await act(async () => {
        fillAndSubmit(dialog, 'my-password', 'ABCD-EF01');
      });

      expect(authApi.reset2FA).toHaveBeenCalledWith('my-password', 'abcd-ef01');
      await waitFor(() => {
        expect(screen.getByTestId('two-factor-setup')).toBeInTheDocument();
      });
      expect(screen.queryByRole('dialog', { name: 'Reset Two-Factor Authentication' })).not.toBeInTheDocument();
      expect(mockOnPreferencesUpdated).toHaveBeenCalledWith({ ...prefsWith2fa, twoFactorEnabled: false });
      expect(mockUpdatePreferencesStore).toHaveBeenCalledWith({ ...prefsWith2fa, twoFactorEnabled: false });
      expect(toast.success).toHaveBeenCalledWith('Two-factor authentication reset. Set up your new authenticator now.');
      expect(useRouter().push).not.toHaveBeenCalled();
      // 2FA now reads as off until the new authenticator is confirmed.
      expect(screen.getByRole('button', { name: 'Enable 2FA' })).toBeInTheDocument();
    });

    it('records 2FA as off in the store and sends a forced user to /setup-2fa', async () => {
      renderEnabled(true);
      const dialog = await openResetDialog();

      await act(async () => {
        fillAndSubmit(dialog, 'my-password', '123456');
      });

      expect(authApi.reset2FA).toHaveBeenCalledWith('my-password', '123456');
      // The store says "off" before the navigation, so ProtectedRoute and
      // /setup-2fa agree about what is owed; the page flips it back on when
      // enrollment completes.
      expect(mockUpdatePreferencesStore).toHaveBeenCalledWith({ ...prefsWith2fa, twoFactorEnabled: false });
      expect(useRouter().push).toHaveBeenCalledWith('/setup-2fa');
      expect(mockUpdatePreferencesStore.mock.invocationCallOrder[0]).toBeLessThan(
        vi.mocked(useRouter().push).mock.invocationCallOrder[0],
      );
      expect(screen.queryByTestId('two-factor-setup')).not.toBeInTheDocument();
    });

    it('shows the error, keeps the dialog open and leaves 2FA enabled when the server refuses', async () => {
      vi.mocked(authApi.reset2FA).mockRejectedValueOnce(new Error('Invalid verification code'));
      renderEnabled(true);
      const dialog = await openResetDialog();

      await act(async () => {
        fillAndSubmit(dialog, 'my-password', '123456');
      });

      expect(toast.error).toHaveBeenCalledWith('Failed to reset 2FA');
      expect(screen.getByRole('dialog', { name: 'Reset Two-Factor Authentication' })).toBeInTheDocument();
      expect(mockUpdatePreferencesStore).not.toHaveBeenCalled();
      expect(mockOnPreferencesUpdated).not.toHaveBeenCalled();
      expect(useRouter().push).not.toHaveBeenCalled();
      expect(screen.getByText('Enabled')).toBeInTheDocument();
    });

    it('clears what was typed when cancelled', async () => {
      renderEnabled(false);
      const dialog = await openResetDialog();
      fireEvent.change(within(dialog).getByLabelText('Account Password'), { target: { value: 'pw' } });

      fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
      await waitFor(() => {
        expect(screen.queryByRole('dialog', { name: 'Reset Two-Factor Authentication' })).not.toBeInTheDocument();
      });

      const reopened = await openResetDialog();
      expect(within(reopened).getByLabelText('Account Password')).toHaveValue('');
      expect(authApi.reset2FA).not.toHaveBeenCalled();
    });
  });
});
