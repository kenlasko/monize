import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { render } from '@/test/render';
import { NotificationPreferencesMatrix } from './NotificationPreferencesMatrix';
import { notifyPushDevicesChanged } from '@/lib/pushDevicesSignal';

const list = vi.fn();
const update = vi.fn();
const windowsChannel = vi.fn();
vi.mock('@/lib/notification-preferences', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/notification-preferences')>()),
  notificationPreferencesApi: {
    list: (...a: unknown[]) => list(...a),
    update: (...a: unknown[]) => update(...a),
    windowsChannel: (...a: unknown[]) => windowsChannel(...a),
  },
}));

const listDevices = vi.fn();
const getConfig = vi.fn();
const currentFingerprint = vi.fn();
vi.mock('@/lib/push', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/push')>()),
  pushApi: {
    listDevices: (...a: unknown[]) => listDevices(...a),
    getConfig: (...a: unknown[]) => getConfig(...a),
  },
  // The matrix asks which endpoint THIS browser holds, so it can tell "the
  // account has a live device" from "the machine in front of you has one".
  currentDeviceFingerprint: (...a: unknown[]) => currentFingerprint(...a),
  getPushSupport: () => ({ supported: true }),
}));

// A live web-push device (absent transport reads as webpush); a disabled one;
// and a live UnifiedPush device for the unifiedpush-column test.
const THIS_ENDPOINT = 'aaaa1111';
const liveDevice = {
  id: 'd1',
  disabledAt: null,
  endpointFingerprint: THIS_ENDPOINT,
};
const disabledDevice = {
  id: 'd2',
  disabledAt: '2026-09-01T00:00:00Z',
  endpointFingerprint: THIS_ENDPOINT,
};
const liveUnifiedDevice = {
  id: 'd3',
  disabledAt: null,
  transport: 'unifiedpush',
  endpointFingerprint: 'cccc3333',
};

describe('NotificationPreferencesMatrix', () => {
  const allChannels = { email: true, emailNotification: true, push: true, unifiedpush: true, desktop: true };
  const pushOnly = { email: false, emailNotification: false, push: true, unifiedpush: true, desktop: true };

  beforeEach(() => {
    list.mockReset().mockResolvedValue([
      { category: 'PAYMENTS', email: true, emailNotification: false, push: false, unifiedpush: false, throttleMinutes: 0, supportedChannels: allChannels },
      { category: 'BUDGETS', email: false, emailNotification: true, push: false, unifiedpush: false, throttleMinutes: 15, supportedChannels: allChannels },
      { category: 'SYSTEM', email: false, emailNotification: false, push: false, unifiedpush: false, throttleMinutes: 0, supportedChannels: pushOnly },
    ]);
    update
      .mockReset()
      .mockResolvedValue({ category: 'PAYMENTS', email: false, emailNotification: false, push: false, unifiedpush: false, throttleMinutes: 0 });
    // One live web-push device by default, so the push column is a real control;
    // no UnifiedPush device, so that column self-gates disabled.
    listDevices.mockReset().mockResolvedValue([liveDevice, disabledDevice]);
    // This browser holds the endpoint that live row names, so by default it is
    // already registered and the enable action has nothing to offer.
    currentFingerprint.mockReset().mockResolvedValue(THIS_ENDPOINT);
    getConfig.mockReset().mockResolvedValue({
      enabled: true,
      publicKey: 'BPublicKey',
      configured: true,
      keyUnreadable: false,
    });
  });
  afterEach(() => cleanup());

  async function renderMatrix(emailAvailable = true) {
    await act(async () => {
      render(<NotificationPreferencesMatrix emailAvailable={emailAvailable} />);
    });
    await act(async () => {}); // drain the mount fetches (prefs + devices)
  }

  it('renders every category with its supported channel switches and a cooldown select', async () => {
    await renderMatrix();
    expect(screen.getByText('Bills and scheduled')).toBeInTheDocument();
    expect(screen.getByText('Budgets')).toBeInTheDocument();
    expect(screen.getByText('System alerts')).toBeInTheDocument();
    // In-app is not a column: the bell shows everything and there is nothing to
    // choose, so the sentence above the grid says it instead of a column of
    // permanent ticks spending a sixth of a phone's width.
    expect(screen.queryByText('In-app')).toBeNull();
    expect(screen.queryByText('Always shown in the bell')).toBeNull();
    // report + alert + push + unifiedpush + Windows for the two full rows
    // (10), push + unifiedpush + Windows for SYSTEM (3) = 13.
    expect(screen.getAllByRole('switch')).toHaveLength(13);
    // One cooldown select per row.
    expect(screen.getAllByRole('combobox')).toHaveLength(3);
  });

  it('renders SYSTEM as push-only, marking the two email cells not applicable', async () => {
    await renderMatrix();
    // Two email columns x SYSTEM row = two "not applicable" cells; the full rows
    // expose all four channels, so no other cell is marked.
    expect(
      screen.getAllByText('Not applicable for this notification type'),
    ).toHaveLength(2);
    // SYSTEM exposes push, unifiedpush and Windows (indices 10, 11, 12). Push
    // self-gates on the live web-push device; unifiedpush is disabled with no
    // UnifiedPush device.
    const switches = screen.getAllByRole('switch');
    expect(switches).toHaveLength(13);
    expect(switches[10]).not.toBeDisabled(); // SYSTEM push
    expect(switches[11]).toBeDisabled(); // SYSTEM unifiedpush (no UP device)
    await act(async () => fireEvent.click(switches[10]));
    await waitFor(() =>
      expect(update).toHaveBeenCalledWith('SYSTEM', { push: true }),
    );
  });

  it('renders the bank sync rows with no report email and the defaults the server sends', async () => {
    // What needs the user's action defaults to immediate email and push; what
    // only reports stays in the bell (docs/specs/bank-sync-notifications.md
    // section 2). The server resolves the defaults, so the grid just shows them.
    const bankSyncChannels = {
      email: false,
      emailNotification: true,
      push: true,
      unifiedpush: true,
      desktop: true,
    };
    list.mockResolvedValue([
      { category: 'BANK_SYNC', email: true, emailNotification: true, push: true, unifiedpush: false, throttleMinutes: 0, supportedChannels: bankSyncChannels },
      { category: 'BANK_SYNC_ACTIVITY', email: true, emailNotification: false, push: false, unifiedpush: false, throttleMinutes: 0, supportedChannels: bankSyncChannels },
    ]);
    await renderMatrix();

    expect(screen.getByText('Bank connections')).toBeInTheDocument();
    expect(screen.getByText('Bank sync results')).toBeInTheDocument();
    // The report-email cell of each row is not a control.
    expect(
      screen.getAllByText('Not applicable for this notification type'),
    ).toHaveLength(2);
    // Immediate email, push, UnifiedPush and Windows for each row; a row
    // without the Windows field (an older backend) reads as on.
    const switches = screen.getAllByRole('switch');
    expect(switches).toHaveLength(8);
    expect(switches.map((control) => control.getAttribute('aria-checked'))).toEqual([
      'true',
      'true',
      'false',
      'true',
      'false',
      'false',
      'false',
      'true',
    ]);
    await act(async () => fireEvent.click(switches[1]));
    await waitFor(() =>
      expect(update).toHaveBeenCalledWith('BANK_SYNC', { push: false }),
    );
  });

  it('renders the BONDS row with every channel', async () => {
    list.mockResolvedValue([
      { category: 'BONDS', email: true, emailNotification: true, push: true, unifiedpush: false, throttleMinutes: 0, supportedChannels: allChannels },
    ]);
    await renderMatrix();
    expect(screen.getByText('Bonds')).toBeInTheDocument();
    expect(screen.getAllByRole('switch')).toHaveLength(5);
    expect(screen.queryByText('Not applicable for this notification type')).toBeNull();
    await act(async () => fireEvent.click(screen.getAllByRole('switch')[2]));
    await waitFor(() =>
      expect(update).toHaveBeenCalledWith('BONDS', { push: false }),
    );
  });

  it('renders the AI_REVIEW row with every channel', async () => {
    list.mockResolvedValue([
      { category: 'AI_REVIEW', email: true, emailNotification: true, push: true, unifiedpush: false, throttleMinutes: 0, supportedChannels: allChannels },
    ]);
    await renderMatrix();
    expect(screen.getByText('AI review proposals')).toBeInTheDocument();
    expect(screen.getAllByRole('switch')).toHaveLength(5);
    await act(async () => fireEvent.click(screen.getAllByRole('switch')[2]));
    await waitFor(() =>
      expect(update).toHaveBeenCalledWith('AI_REVIEW', { push: false }),
    );
  });

  it('enables the UnifiedPush column only when a UnifiedPush device is live', async () => {
    listDevices.mockResolvedValue([liveDevice, liveUnifiedDevice]);
    await renderMatrix();
    const switches = screen.getAllByRole('switch');
    // PAYMENTS: report(0) alert(1) push(2) unifiedpush(3).
    expect(switches[3]).not.toBeDisabled();
    await act(async () => fireEvent.click(switches[3]));
    await waitFor(() =>
      expect(update).toHaveBeenCalledWith('PAYMENTS', { unifiedpush: true }),
    );
  });

  describe('the Windows column', () => {
    const withDesktop = { ...allChannels, desktop: true };

    beforeEach(() => {
      windowsChannel.mockReset().mockResolvedValue({ enabled: true });
      list.mockResolvedValue([
        { category: 'PAYMENTS', email: true, emailNotification: false, push: false, unifiedpush: false, desktop: true, throttleMinutes: 0, supportedChannels: withDesktop },
        { category: 'BUDGETS', email: true, emailNotification: false, push: false, unifiedpush: false, desktop: false, throttleMinutes: 0, supportedChannels: withDesktop },
      ]);
    });

    afterEach(() => {
      delete window.__MONIZE_SHELL__;
      delete window.__MONIZE_SHELL_NOTIFICATIONS__;
    });

    it('turns one category off and on inside the desktop app', async () => {
      window.__MONIZE_SHELL__ = { kind: 'electron', version: '1.0.0' };
      window.__MONIZE_SHELL_NOTIFICATIONS__ = { publish: vi.fn() };
      await renderMatrix();

      const bills = screen.getByRole('switch', {
        name: 'Windows notifications for Bills and scheduled',
      });
      const budgets = screen.getByRole('switch', {
        name: 'Windows notifications for Budgets',
      });
      expect(bills).toHaveAttribute('aria-checked', 'true');
      expect(budgets).toHaveAttribute('aria-checked', 'false');
      expect(bills).not.toBeDisabled();

      await act(async () => fireEvent.click(bills));
      await waitFor(() =>
        expect(update).toHaveBeenCalledWith('PAYMENTS', { desktop: false }),
      );
      await act(async () => fireEvent.click(budgets));
      await waitFor(() =>
        expect(update).toHaveBeenCalledWith('BUDGETS', { desktop: true }),
      );
      expect(
        screen.queryByText('Windows notifications appear only in the Monize desktop app.'),
      ).not.toBeInTheDocument();
    });

    it('is not a live control outside the desktop app, and says why', async () => {
      await renderMatrix();
      expect(
        screen.getByRole('switch', { name: 'Windows notifications for Bills and scheduled' }),
      ).toBeDisabled();
      expect(
        screen.getByText('Windows notifications appear only in the Monize desktop app.'),
      ).toBeInTheDocument();
    });

    it('is not a live control while an administrator has it off, and says so', async () => {
      window.__MONIZE_SHELL__ = { kind: 'electron', version: '1.0.0' };
      window.__MONIZE_SHELL_NOTIFICATIONS__ = { publish: vi.fn() };
      windowsChannel.mockResolvedValue({ enabled: false });
      await renderMatrix();
      expect(
        screen.getByRole('switch', { name: 'Windows notifications for Bills and scheduled' }),
      ).toBeDisabled();
      expect(
        screen.getByText(
          'An administrator has turned off Windows notifications, so this column cannot deliver.',
        ),
      ).toBeInTheDocument();
    });

    it('stays a live control when the instance switch cannot be read', async () => {
      window.__MONIZE_SHELL__ = { kind: 'electron', version: '1.0.0' };
      window.__MONIZE_SHELL_NOTIFICATIONS__ = { publish: vi.fn() };
      windowsChannel.mockRejectedValue(new Error('502'));
      await renderMatrix();
      expect(
        screen.getByRole('switch', { name: 'Windows notifications for Bills and scheduled' }),
      ).not.toBeDisabled();
    });

    it('reads a row from an older backend, without the field, as on', async () => {
      window.__MONIZE_SHELL__ = { kind: 'electron', version: '1.0.0' };
      window.__MONIZE_SHELL_NOTIFICATIONS__ = { publish: vi.fn() };
      list.mockResolvedValue([
        { category: 'PAYMENTS', email: true, emailNotification: false, push: false, unifiedpush: false, throttleMinutes: 0, supportedChannels: withDesktop },
      ]);
      await renderMatrix();
      expect(
        screen.getByRole('switch', { name: 'Windows notifications for Bills and scheduled' }),
      ).toHaveAttribute('aria-checked', 'true');
    });
  });

  it('disables the UnifiedPush column when no UnifiedPush device is live', async () => {
    await renderMatrix();
    // No UnifiedPush device by default -> the column is disabled.
    const switches = screen.getAllByRole('switch');
    expect(switches[3]).toBeDisabled(); // PAYMENTS unifiedpush
  });

  // The two column explanations moved out of the footnote list and onto the
  // columns they explain: a tooltip beside the heading from `md` up, the same
  // sentence inside each of that column's cells below it (where the grid has
  // no column headings to hang a tooltip on).
  it('explains UnifiedPush and the cooldown on the columns themselves', async () => {
    await renderMatrix();
    // Deliberately does NOT open with "UnifiedPush": on a phone the bold column
    // name is printed immediately before it, and a sentence repeating its own
    // subject read "UnifiedPush UnifiedPush delivers through...". It still has
    // to stand alone as the column tooltip, where the heading supplies the
    // subject instead.
    const unifiedpush =
      'Notifications are delivered through a distributor app you run yourself, such as ntfy, instead of a browser vendor\'s push service. Register an endpoint in that app to use this channel.';
    const cooldown =
      'Skip an alert or push when one from the same group fired within this window.';
    // The heading's tooltip carries it as its accessible name...
    expect(
      screen.getByRole('button', { name: unifiedpush }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: cooldown })).toBeInTheDocument();
    // ...and each appears exactly once as rendered text: the footnote a phone
    // gets instead, ONCE, not once per row -- the repetition is what a phone has
    // least room for. The portal variant draws its body only while hovered or
    // focused, so the accessible name above is the whole of the desktop half.
    expect(screen.getAllByText(unifiedpush)).toHaveLength(1);
    expect(screen.getAllByText(cooldown)).toHaveLength(1);
  });

  // The regression: the cooldown `<select>` sizes itself to its WIDEST OPTION
  // and its automatic minimum size is that width, so as a flex item it took
  // what it wanted and every bit of shrinking fell on the label beside it --
  // which, being `min-w-0`, collapsed and let "Cooldown" run underneath the
  // control. Capped and shrinkable, the two share the row.
  it('caps the cooldown control on a phone so its label keeps its space', async () => {
    await renderMatrix();
    for (const select of screen.getAllByRole('combobox')) {
      expect(select.className).toMatch(/\bmax-w-\[[\d.]+rem\]/);
      expect(select.className).toMatch(/\bmin-w-0\b/);
      // ...and neither applies from `md` up, where the column header carries
      // the label and the cell is its own grid track.
      expect(select.className).toMatch(/\bmd:max-w-none\b/);
    }
  });

  it('gates the email columns on email availability', async () => {
    await renderMatrix(false);
    // With email unavailable the report and alert switches are disabled...
    const switches = screen.getAllByRole('switch');
    // Rows render report, alert, push in order; the two email switches per row
    // are disabled, the push one is not (a device is live).
    expect(switches[0]).toBeDisabled(); // PAYMENTS report
    expect(switches[1]).toBeDisabled(); // PAYMENTS alert
    expect(switches[2]).not.toBeDisabled(); // PAYMENTS push
    expect(
      screen.getByText('Turn on email notifications above to send these by email.'),
    ).toBeInTheDocument();
  });

  it('disables the push column and explains why when no device is live', async () => {
    listDevices.mockResolvedValue([disabledDevice]);
    await renderMatrix();
    const switches = screen.getAllByRole('switch');
    expect(switches[2]).toBeDisabled(); // PAYMENTS push
    expect(
      screen.getByText(
        'No device is registered for push, so this channel cannot deliver.',
      ),
    ).toBeInTheDocument();
  });

  // A held device (its account signed out of that browser) resumes on the next
  // sign-in there, so its preferences still decide what it will receive.
  it('keeps the push column when the only live device is held', async () => {
    listDevices.mockResolvedValue([
      { ...liveDevice, heldAt: '2026-10-09T08:00:00Z' },
      disabledDevice,
    ]);
    await renderMatrix();
    expect(screen.getAllByRole('switch')[2]).not.toBeDisabled(); // PAYMENTS push
    expect(
      screen.queryByText(
        'No device is registered for push, so this channel cannot deliver.',
      ),
    ).toBeNull();
  });

  // The regression this section was missing: the matrix could say the push
  // column needed a device and offer nothing but a pointer to another panel.
  // The channel is registered per ENDPOINT, so the action belongs here.
  it('offers to register this browser when the account has no live device', async () => {
    listDevices.mockResolvedValue([disabledDevice]);
    await renderMatrix();
    expect(
      screen.getByText('This browser is not registered for push notifications.'),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Enable on this device' }),
    ).toBeInTheDocument();
  });

  // A working channel elsewhere is not a working channel here: the offer keys
  // off THIS endpoint, never off the account having some live device.
  it('still offers to register this browser when another device is live', async () => {
    listDevices.mockResolvedValue([liveUnifiedDevice]);
    currentFingerprint.mockResolvedValue('bbbb2222');
    await renderMatrix();
    expect(
      screen.getByRole('button', { name: 'Enable on this device' }),
    ).toBeInTheDocument();
  });

  // The other direction of the same seam: removing the last device from the
  // panel below has to re-gate these columns, which were left offering toggles
  // for a channel that could no longer deliver.
  it('re-gates its columns when a registration changes anywhere on the page', async () => {
    await renderMatrix();
    expect(screen.getAllByRole('switch')[2]).not.toBeDisabled(); // PAYMENTS push

    listDevices.mockResolvedValue([disabledDevice]);
    await act(async () => {
      notifyPushDevicesChanged();
    });

    await waitFor(() =>
      expect(screen.getAllByRole('switch')[2]).toBeDisabled(),
    );
  });

  it('offers nothing once this browser is registered', async () => {
    await renderMatrix();
    expect(screen.queryByRole('button', { name: 'Enable on this device' })).toBeNull();
    expect(
      screen.queryByText('This browser is not registered for push notifications.'),
    ).toBeNull();
  });

  // A button that can only fail is worse than no button -- and the sentence
  // beside it must not be left standing on its own either.
  it('offers nothing when this browser cannot receive push at all', async () => {
    getConfig.mockResolvedValue({
      enabled: false,
      publicKey: null,
      configured: false,
      keyUnreadable: false,
    });
    listDevices.mockResolvedValue([disabledDevice]);
    await renderMatrix();
    expect(screen.queryByRole('button', { name: 'Enable on this device' })).toBeNull();
    expect(
      screen.queryByText('This browser is not registered for push notifications.'),
    ).toBeNull();
  });

  it('persists each channel toggle for its category', async () => {
    await renderMatrix();
    const switches = screen.getAllByRole('switch');
    await act(async () => fireEvent.click(switches[0])); // PAYMENTS report on -> off
    await waitFor(() =>
      expect(update).toHaveBeenCalledWith('PAYMENTS', { email: false }),
    );
    await act(async () => fireEvent.click(switches[1])); // PAYMENTS alert off -> on
    await waitFor(() =>
      expect(update).toHaveBeenCalledWith('PAYMENTS', { emailNotification: true }),
    );
    await act(async () => fireEvent.click(switches[2])); // PAYMENTS push off -> on
    await waitFor(() =>
      expect(update).toHaveBeenCalledWith('PAYMENTS', { push: true }),
    );
  });

  it('enables the cooldown only where an interrupting channel is on, and saves the window', async () => {
    await renderMatrix();
    const selects = screen.getAllByRole('combobox');
    // PAYMENTS has neither alert email nor push on -> cooldown disabled.
    expect(selects[0]).toBeDisabled();
    // BUDGETS has alert email on -> cooldown editable.
    expect(selects[1]).not.toBeDisabled();
    await act(async () =>
      fireEvent.change(selects[1], { target: { value: '60' } }),
    );
    await waitFor(() =>
      expect(update).toHaveBeenCalledWith('BUDGETS', { throttleMinutes: 60 }),
    );
  });

  it('reverts the toggle when the save fails', async () => {
    update.mockRejectedValue(new Error('boom'));
    await renderMatrix();
    const paymentsReport = screen.getAllByRole('switch')[0];
    expect(paymentsReport.getAttribute('aria-checked')).toBe('true');
    await act(async () => fireEvent.click(paymentsReport));
    await act(async () => {}); // drain the rejection handler
    await waitFor(() =>
      expect(paymentsReport.getAttribute('aria-checked')).toBe('true'),
    );
  });
});
