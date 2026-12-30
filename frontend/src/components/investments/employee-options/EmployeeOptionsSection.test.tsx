import { createRef } from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { cleanup } from '@testing-library/react';
import { render, screen, fireEvent, waitFor, act } from '@/test/render';
import { EmployeeOptionsSection, type EmployeeOptionsSectionHandle } from './EmployeeOptionsSection';
import { investmentsApi } from '@/lib/investments';
import { accountsApi } from '@/lib/accounts';
import { categoriesApi } from '@/lib/categories';
import { NO_ACCOUNT_ID } from '@/lib/no-account';
import { grantSummary } from './fixtures';

vi.mock('@/hooks/useNumberFormat', async () => {
  const { numberFormatMockDefaults } = await import('@/test/number-format-mock');
  return { useNumberFormat: () => ({ ...numberFormatMockDefaults(), defaultCurrency: 'USD' }) };
});
vi.mock('@/lib/investments', () => ({
  investmentsApi: { getEmployeeOptions: vi.fn(), getSecurities: vi.fn(), exerciseEmployeeOption: vi.fn() },
}));
const grantFormProps = vi.hoisted(() => vi.fn());
vi.mock('./EmployeeOptionGrantForm', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./EmployeeOptionGrantForm')>();
  return {
    ...actual,
    EmployeeOptionGrantForm: (props: Parameters<typeof actual.EmployeeOptionGrantForm>[0]) => {
      grantFormProps(props);
      return <actual.EmployeeOptionGrantForm {...props} />;
    },
  };
});
vi.mock('@/lib/accounts', () => ({ accountsApi: { getAll: vi.fn() } }));
vi.mock('@/lib/categories', () => ({ categoriesApi: { getAll: vi.fn(), create: vi.fn() } }));
vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ error: vi.fn(), info: vi.fn(), warn: vi.fn(), debug: vi.fn() }),
}));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

const api = vi.mocked(investmentsApi);

beforeEach(() => {
  vi.clearAllMocks();
  api.getSecurities.mockResolvedValue([]);
  vi.mocked(accountsApi.getAll).mockResolvedValue([]);
  vi.mocked(categoriesApi.getAll).mockResolvedValue([]);
});

async function renderSection(props: Record<string, unknown> = {}, ref = createRef<EmployeeOptionsSectionHandle>()) {
  await act(async () => {
    render(<EmployeeOptionsSection ref={ref} {...props} />);
  });
  await waitFor(() => expect(api.getEmployeeOptions).toHaveBeenCalled());
  return ref;
}

describe('EmployeeOptionsSection', () => {
  it('shows nothing while there is no grant', async () => {
    api.getEmployeeOptions.mockResolvedValue({ asOf: '2026-12-20', grants: [] });
    await renderSection();
    expect(screen.queryByTestId('employee-options-panel')).toBeNull();
    expect(screen.queryByTestId('employee-options-error')).toBeNull();
  });

  it('shows the panel when the summary has a grant', async () => {
    api.getEmployeeOptions.mockResolvedValue({ asOf: '2026-12-20', grants: [grantSummary()] });
    await renderSection();
    expect(await screen.findByTestId('employee-options-panel')).toBeInTheDocument();
  });

  it('shows only the grants held in the given accounts', async () => {
    api.getEmployeeOptions.mockResolvedValue({
      asOf: '2026-12-20',
      grants: [grantSummary(), grantSummary({ securityId: 'eso-2', accountId: 'a2', name: 'Other account grant' })],
    });
    await renderSection({ accountIds: ['a2'] });
    expect(await screen.findByText('Other account grant')).toBeInTheDocument();
    expect(screen.queryByText('ACME 2019 grant')).toBeNull();
  });

  it('shows nothing for an account that holds no grant', async () => {
    api.getEmployeeOptions.mockResolvedValue({ asOf: '2026-12-20', grants: [grantSummary()] });
    await renderSection({ accountIds: ['a9'] });
    expect(screen.queryByTestId('employee-options-panel')).toBeNull();
  });

  it('says so when the read fails, never an empty panel, and retries', async () => {
    api.getEmployeeOptions.mockRejectedValueOnce(new Error('boom'));
    api.getEmployeeOptions.mockResolvedValue({ asOf: '2026-12-20', grants: [grantSummary()] });
    await renderSection();
    expect(await screen.findByTestId('employee-options-error')).toHaveTextContent('could not be loaded');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    });
    expect(await screen.findByTestId('employee-options-panel')).toBeInTheDocument();
    expect(screen.queryByTestId('employee-options-error')).toBeNull();
  });

  it('opens the grant form from the handle, with no grant yet', async () => {
    api.getEmployeeOptions.mockResolvedValue({ asOf: '2026-12-20', grants: [] });
    const ref = await renderSection();
    await act(async () => {
      ref.current?.openGrantForm();
    });
    expect(await screen.findByText('Add an employee option grant')).toBeInTheDocument();
  });

  it('starts a grant on the one account shown, and on none where no account matches', async () => {
    api.getEmployeeOptions.mockResolvedValue({ asOf: '2026-12-20', grants: [] });
    vi.mocked(accountsApi.getAll).mockResolvedValue([
      { id: 'a1', name: 'Broker', accountType: 'INVESTMENT', accountSubType: null, currencyCode: 'USD', isClosed: false },
    ] as never);
    const openForm = async (accountIds: string[]) => {
      const ref = await renderSection({ accountIds });
      await act(async () => ref.current?.openGrantForm());
      return (await screen.findByText('Add an employee option grant')) && grantFormProps.mock.calls.at(-1)?.[0];
    };
    expect(await openForm(['a1'])).toMatchObject({ defaultAccountId: 'a1' });
    cleanup();
    expect(await openForm([NO_ACCOUNT_ID])).toMatchObject({ defaultAccountId: undefined });
  });

  it('opens the exercise form from a grant and asks again after the host bumps its key', async () => {
    api.getEmployeeOptions.mockResolvedValue({ asOf: '2026-12-20', grants: [grantSummary()] });
    const ref = createRef<EmployeeOptionsSectionHandle>();
    const { rerender } = await (async () => {
      let result!: ReturnType<typeof render>;
      await act(async () => {
        result = render(<EmployeeOptionsSection ref={ref} refreshKey={0} />);
      });
      return result;
    })();
    await act(async () => {
      fireEvent.click(await screen.findByRole('button', { name: 'Exercise ACME 2019 grant' }));
    });
    expect(await screen.findByText('Exercise employee options')).toBeInTheDocument();
    expect(screen.getByText('At most 32 (vested and outstanding)')).toBeInTheDocument();
    await act(async () => {
      rerender(<EmployeeOptionsSection ref={ref} refreshKey={1} />);
    });
    await waitFor(() => expect(api.getEmployeeOptions).toHaveBeenCalledTimes(2));
  });
});
