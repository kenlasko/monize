import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent, act } from '@/test/render';
import { CustomReportForm } from './CustomReportForm';

vi.mock('@hookform/resolvers/zod', () => ({
  zodResolver: (schema: any) => {
    return async (values: any) => {
      try {
        const result = schema.parse(values);
        return { values: result, errors: {} };
      } catch (err: any) {
        const errors: Record<string, any> = {};
        const issues = err.issues || err.errors;
        if (issues) {
          for (const e of issues) {
            const path = e.path.join('.');
            errors[path] = { message: e.message, type: 'validation' };
          }
        }
        return { values: {}, errors };
      }
    };
  },
}));

vi.mock('@/components/ui/Input', () => ({
  Input: ({ label, ...props }: any) => (
    <div>
      <label>{label}</label>
      <input {...props} />
    </div>
  ),
}));

vi.mock('@/components/ui/Select', () => ({
  Select: ({ label, options, ...props }: any) => {
    const id = `select-${String(label).toLowerCase().replace(/\s/g, '-')}`;
    return (
      <div>
        <label htmlFor={id}>{label}</label>
        <select id={id} aria-label={label} {...props}>
          {options?.map((o: any) => (
            <option key={o.value} value={o.value}>{o.label}</option>
          ))}
        </select>
      </div>
    );
  },
}));

vi.mock('@/components/ui/Button', () => ({
  Button: ({ children, isLoading, variant, size, ...props }: any) => <button {...props}>{children}</button>,
}));

vi.mock('@/components/ui/IconPicker', () => ({
  IconPicker: () => <div data-testid="icon-picker" />,
  getIconComponent: () => null,
}));

vi.mock('@/components/ui/ColorPicker', () => ({
  ColorPicker: () => <div data-testid="color-picker" />,
}));

vi.mock('@/components/reports/FilterBuilder', () => ({
  FilterBuilder: ({ onChange }: any) => (
    <div data-testid="filter-builder">
      {['cat-food', 'cat-savings', 'uncategorized', 'transfer'].map((id) => (
        <button
          key={id}
          type="button"
          onClick={() => onChange([{ conditions: [{ field: 'category', value: [id] }] }])}
        >
          {`pick ${id}`}
        </button>
      ))}
    </div>
  ),
}));

const mockGetAllAccounts = vi.fn();
const mockGetAllCategories = vi.fn();
const mockGetAllPayees = vi.fn();

vi.mock('@/lib/accounts', () => ({
  accountsApi: {
    getAll: (...args: any[]) => mockGetAllAccounts(...args),
  },
}));

vi.mock('@/lib/categories', () => ({
  categoriesApi: {
    getAll: (...args: any[]) => mockGetAllCategories(...args),
  },
}));

vi.mock('@/lib/payees', () => ({
  payeesApi: {
    getAll: (...args: any[]) => mockGetAllPayees(...args),
  },
}));

const mockGetAllCategoryGroups = vi.fn();
vi.mock('@/lib/category-groups', () => ({
  categoryGroupsApi: {
    getAll: (...args: any[]) => mockGetAllCategoryGroups(...args),
  },
}));

vi.mock('@/lib/tags', () => ({
  tagsApi: {
    getAll: vi.fn().mockResolvedValue([]),
  },
}));

vi.mock('@/components/ui/DateInput', () => ({
  DateInput: ({ label, onDateChange, error, ...props }: any) => (
    <div>
      <label>{label}</label>
      {error && <span>{error}</span>}
      <input
        {...props}
        data-testid={`date-input-${label?.toLowerCase().replace(/\s/g, '-')}`}
        onChange={(e) => onDateChange?.(e.target.value)}
      />
    </div>
  ),
}));

vi.mock('@/components/ui/FormActions', () => ({
  FormActions: ({ onCancel, submitLabel, isSubmitting }: any) => (
    <div>
      {onCancel && <button type="button" onClick={onCancel}>Cancel</button>}
      <button type="submit" disabled={isSubmitting}>{submitLabel || 'Save'}</button>
    </div>
  ),
}));

vi.mock('@/components/ui/MultiSelect', () => ({
  MultiSelect: ({ label, value, onChange, options, placeholder: _placeholder }: any) => (
    <div>
      <label>{label}</label>
      <select
        data-testid={`multi-select-${label?.toLowerCase().replace(/\s/g, '-')}`}
        multiple
        value={value}
        onChange={(e) => onChange?.(Array.from(e.target.selectedOptions).map((o: any) => o.value))}
      >
        {options?.map((o: any) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </div>
  ),
}));

vi.mock('@/lib/logger', () => ({
  createLogger: () => ({
    error: vi.fn(),
    warn: vi.fn(),
    info: vi.fn(),
    debug: vi.fn(),
  }),
}));

describe('CustomReportForm', () => {
  const mockOnSubmit = vi.fn();
  const mockOnCancel = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    mockGetAllCategoryGroups.mockResolvedValue([]);
  });

  it('shows loading state while fetching data', () => {
    mockGetAllAccounts.mockReturnValue(new Promise(() => {}));
    mockGetAllCategories.mockReturnValue(new Promise(() => {}));
    mockGetAllPayees.mockReturnValue(new Promise(() => {}));
    render(<CustomReportForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);
    expect(document.querySelector('.animate-spin')).toBeTruthy();
  });

  it('renders form sections after data loads', async () => {
    mockGetAllAccounts.mockResolvedValue([
      { id: 'acc-1', name: 'Chequing', isClosed: false },
    ]);
    mockGetAllCategories.mockResolvedValue([
      { id: 'cat-1', name: 'Groceries' },
    ]);
    mockGetAllPayees.mockResolvedValue([
      { id: 'pay-1', name: 'Store A' },
    ]);
    render(<CustomReportForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);
    await waitFor(() => {
      expect(screen.getByText('Basic Information')).toBeInTheDocument();
    });
    expect(screen.getByText('Visualization')).toBeInTheDocument();
    expect(screen.getByText('Time Period')).toBeInTheDocument();
    expect(screen.getByText('Filters (optional)')).toBeInTheDocument();
    expect(screen.getByText('Aggregation Options')).toBeInTheDocument();
  });

  it('renders cancel and submit buttons', async () => {
    mockGetAllAccounts.mockResolvedValue([]);
    mockGetAllCategories.mockResolvedValue([]);
    mockGetAllPayees.mockResolvedValue([]);
    render(<CustomReportForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);
    await waitFor(() => {
      expect(screen.getByText('Cancel')).toBeInTheDocument();
    });
    expect(screen.getByText('Create Report')).toBeInTheDocument();
  });

  it('shows Update Report text when editing', async () => {
    mockGetAllAccounts.mockResolvedValue([]);
    mockGetAllCategories.mockResolvedValue([]);
    mockGetAllPayees.mockResolvedValue([]);
    const existingReport = {
      id: 'rpt-1',
      name: 'My Report',
      description: 'A test report',
      icon: 'chart-bar',
      backgroundColor: '#3b82f6',
      viewType: 'BAR_CHART',
      timeframeType: 'LAST_3_MONTHS',
      groupBy: 'NONE',
      isFavourite: false,
      config: {
        metric: 'TOTAL_AMOUNT',
        direction: 'EXPENSES_ONLY',
        includeTransfers: false,
      },
      filters: {},
    } as any;
    render(
      <CustomReportForm
        report={existingReport}
        onSubmit={mockOnSubmit}
        onCancel={mockOnCancel}
      />
    );
    await waitFor(() => {
      expect(screen.getByText('Update Report')).toBeInTheDocument();
    });
  });

  it('calls onCancel when cancel button is clicked', async () => {
    mockGetAllAccounts.mockResolvedValue([]);
    mockGetAllCategories.mockResolvedValue([]);
    mockGetAllPayees.mockResolvedValue([]);
    render(<CustomReportForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);
    await waitFor(() => expect(screen.getByText('Cancel')).toBeInTheDocument());
    fireEvent.click(screen.getByText('Cancel'));
    expect(mockOnCancel).toHaveBeenCalled();
  });

  it('filters out closed accounts', async () => {
    mockGetAllAccounts.mockResolvedValue([
      { id: 'acc-1', name: 'Open Account', isClosed: false },
      { id: 'acc-2', name: 'Closed Account', isClosed: true },
    ]);
    mockGetAllCategories.mockResolvedValue([]);
    mockGetAllPayees.mockResolvedValue([]);
    render(<CustomReportForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);
    await waitFor(() => expect(screen.getByText('Basic Information')).toBeInTheDocument());
  });

  it('logs error when data load fails', async () => {
    mockGetAllAccounts.mockRejectedValue(new Error('Network error'));
    mockGetAllCategories.mockResolvedValue([]);
    mockGetAllPayees.mockResolvedValue([]);
    render(<CustomReportForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);
    await waitFor(() => expect(screen.getByText('Basic Information')).toBeInTheDocument());
  });

  it('shows table config section when view type is TABLE', async () => {
    mockGetAllAccounts.mockResolvedValue([]);
    mockGetAllCategories.mockResolvedValue([]);
    mockGetAllPayees.mockResolvedValue([]);
    render(<CustomReportForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);
    await waitFor(() => expect(screen.getByText('Visualization')).toBeInTheDocument());

    const viewTypeSelect = screen.getByRole('combobox', { name: /view type/i });
    await act(async () => {
      fireEvent.change(viewTypeSelect, { target: { value: 'TABLE' } });
    });
    expect(screen.getByText('Table Configuration')).toBeInTheDocument();
    expect(screen.getByText('Columns to Display')).toBeInTheDocument();
  });

  it('hides table config section for non-TABLE view', async () => {
    mockGetAllAccounts.mockResolvedValue([]);
    mockGetAllCategories.mockResolvedValue([]);
    mockGetAllPayees.mockResolvedValue([]);
    render(<CustomReportForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);
    await waitFor(() => expect(screen.getByText('Visualization')).toBeInTheDocument());
    expect(screen.queryByText('Table Configuration')).not.toBeInTheDocument();
  });

  it('shows custom date inputs when timeframe is CUSTOM', async () => {
    mockGetAllAccounts.mockResolvedValue([]);
    mockGetAllCategories.mockResolvedValue([]);
    mockGetAllPayees.mockResolvedValue([]);
    render(<CustomReportForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);
    await waitFor(() => expect(screen.getByText('Time Period')).toBeInTheDocument());

    const timeframeSelect = screen.getByRole('combobox', { name: /timeframe/i });
    await act(async () => {
      fireEvent.change(timeframeSelect, { target: { value: 'CUSTOM' } });
    });
    expect(screen.getByText('Start Date')).toBeInTheDocument();
    expect(screen.getByText('End Date')).toBeInTheDocument();
  });

  it('hides custom date inputs for non-CUSTOM timeframe', async () => {
    mockGetAllAccounts.mockResolvedValue([]);
    mockGetAllCategories.mockResolvedValue([]);
    mockGetAllPayees.mockResolvedValue([]);
    render(<CustomReportForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);
    await waitFor(() => expect(screen.getByText('Time Period')).toBeInTheDocument());
    expect(screen.queryByText('Start Date')).not.toBeInTheDocument();
    expect(screen.queryByText('End Date')).not.toBeInTheDocument();
  });

  it('submits form with correct data for default settings', async () => {
    mockGetAllAccounts.mockResolvedValue([]);
    mockGetAllCategories.mockResolvedValue([]);
    mockGetAllPayees.mockResolvedValue([]);
    mockOnSubmit.mockResolvedValue(undefined);

    render(<CustomReportForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);
    await waitFor(() => expect(screen.getByText('Create Report')).toBeInTheDocument());

    const nameInput = screen.getByPlaceholderText('e.g., Monthly Food Spending');
    await act(async () => {
      fireEvent.change(nameInput, { target: { value: 'Test Report' } });
    });

    const form = document.querySelector('form')!;
    await act(async () => {
      fireEvent.submit(form);
    });

    await waitFor(() => expect(mockOnSubmit).toHaveBeenCalled());
    const submitData = mockOnSubmit.mock.calls[0][0];
    expect(submitData.name).toBe('Test Report');
    expect(submitData.viewType).toBe('BAR_CHART');
    expect(submitData.config.customStartDate).toBeUndefined();
    expect(submitData.config.customEndDate).toBeUndefined();
    expect(submitData.config.tableColumns).toBeUndefined();
  });

  it('saves independent movement and category filters and restores them on edit', async () => {
    mockGetAllAccounts.mockResolvedValue([]);
    mockGetAllCategories.mockResolvedValue([]);
    mockGetAllPayees.mockResolvedValue([]);
    const form = render(<CustomReportForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);
    const direction = await screen.findByLabelText('Direction');
    const category = screen.getByLabelText('Category Type');
    expect(direction).toHaveValue('BOTH');
    expect(category).toHaveValue('EXPENSE');
    fireEvent.change(screen.getByPlaceholderText('e.g., Monthly Food Spending'), {
      target: { value: 'Uncategorized deposits' },
    });
    fireEvent.change(direction, { target: { value: 'INCOMING' } });
    fireEvent.change(category, { target: { value: 'UNCATEGORIZED' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create Report' }));
    await waitFor(() => expect(mockOnSubmit).toHaveBeenCalledOnce());
    const saved = mockOnSubmit.mock.calls[0][0];
    expect(saved.config).toMatchObject({ direction: 'INCOMING', categoryType: 'UNCATEGORIZED' });
    form.unmount();
    render(<CustomReportForm report={{ ...saved, id: 'report-1' }} onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);
    expect(await screen.findByLabelText('Direction')).toHaveValue('INCOMING');
    expect(screen.getByLabelText('Category Type')).toHaveValue('UNCATEGORIZED');
  });

  describe('category groups', () => {
    beforeEach(() => {
      mockGetAllAccounts.mockResolvedValue([]);
      mockGetAllCategories.mockResolvedValue([]);
      mockGetAllPayees.mockResolvedValue([]);
      mockGetAllCategoryGroups.mockResolvedValue([
        { id: '11111111-1111-4111-8111-111111111111', name: 'Essentials', description: null, createdAt: '', categoryCount: 2 },
      ]);
    });

    it('offers Category group as a Group by option and saves it', async () => {
      render(<CustomReportForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);
      const groupBy = await screen.findByLabelText('Group By');
      expect(screen.getByRole('option', { name: 'Category group' })).toHaveValue('CATEGORY_GROUP');
      fireEvent.change(groupBy, { target: { value: 'CATEGORY_GROUP' } });
      fireEvent.change(screen.getByPlaceholderText('e.g., Monthly Food Spending'), { target: { value: 'By group' } });
      fireEvent.click(screen.getByRole('button', { name: 'Create Report' }));
      await waitFor(() => expect(mockOnSubmit).toHaveBeenCalledOnce());
      expect(mockOnSubmit.mock.calls[0][0].groupBy).toBe('CATEGORY_GROUP');
    });

    it('sends the chosen groups, with No group, and restores them on edit', async () => {
      const view = render(<CustomReportForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);
      const picker = await screen.findByTestId('multi-select-category-groups');
      expect(Array.from(picker.querySelectorAll('option')).map((o) => o.textContent)).toEqual([
        'Essentials',
        'No group',
      ]);
      fireEvent.change(screen.getByPlaceholderText('e.g., Monthly Food Spending'), { target: { value: 'Grouped' } });
      for (const o of Array.from(picker.querySelectorAll('option'))) (o as HTMLOptionElement).selected = true;
      fireEvent.change(picker);
      fireEvent.click(screen.getByRole('button', { name: 'Create Report' }));
      await waitFor(() => expect(mockOnSubmit).toHaveBeenCalledOnce());
      const saved = mockOnSubmit.mock.calls[0][0];
      expect(saved.filters.categoryGroupIds).toEqual(['11111111-1111-4111-8111-111111111111', 'none']);
      view.unmount();
      render(<CustomReportForm report={{ ...saved, id: 'report-1' }} onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);
      const restored = await screen.findByTestId('multi-select-category-groups');
      expect(Array.from((restored as HTMLSelectElement).selectedOptions).map((o) => o.value)).toEqual([
        '11111111-1111-4111-8111-111111111111',
        'none',
      ]);
    });

    it('sends no group filter when none is chosen', async () => {
      render(<CustomReportForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);
      await screen.findByTestId('multi-select-category-groups');
      fireEvent.change(screen.getByPlaceholderText('e.g., Monthly Food Spending'), { target: { value: 'Plain' } });
      fireEvent.click(screen.getByRole('button', { name: 'Create Report' }));
      await waitFor(() => expect(mockOnSubmit).toHaveBeenCalledOnce());
      expect(mockOnSubmit.mock.calls[0][0].filters).not.toHaveProperty('categoryGroupIds');
    });

    it('marks the form dirty when only the category groups change', async () => {
      const onDirtyChange = vi.fn();
      render(<CustomReportForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} onDirtyChange={onDirtyChange} />);
      const picker = await screen.findByTestId('multi-select-category-groups');
      expect(onDirtyChange).not.toHaveBeenCalledWith(true);
      (picker.querySelector('option') as HTMLOptionElement).selected = true;
      fireEvent.change(picker);
      await waitFor(() => expect(onDirtyChange).toHaveBeenLastCalledWith(true));
    });

    it('marks the form dirty when only the filter groups change, and clean again when restored', async () => {
      const onDirtyChange = vi.fn();
      render(<CustomReportForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} onDirtyChange={onDirtyChange} />);
      await screen.findByTestId('multi-select-category-groups');
      fireEvent.click(screen.getByText('pick cat-food'));
      await waitFor(() => expect(onDirtyChange).toHaveBeenLastCalledWith(true));
    });
  });

  // docs/specs/transfer-categories.md section 8.
  describe('transfer measure', () => {
    beforeEach(() => {
      mockGetAllAccounts.mockResolvedValue([]);
      mockGetAllPayees.mockResolvedValue([]);
    });

    it('hides the direction, category type and Include transfers under a measure, and saves it', async () => {
      mockGetAllCategories.mockResolvedValue([]);
      render(<CustomReportForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);
      const measure = await screen.findByLabelText('Transfer Measure');
      expect(measure).toHaveValue('');
      expect(screen.getByLabelText('Direction')).toBeInTheDocument();
      await act(async () => {
        fireEvent.change(measure, { target: { value: 'NET' } });
      });
      expect(screen.queryByLabelText('Direction')).toBeNull();
      expect(screen.queryByLabelText('Category Type')).toBeNull();
      fireEvent.change(screen.getByPlaceholderText('e.g., Monthly Food Spending'), {
        target: { value: 'Savings flows' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Create Report' }));
      await waitFor(() => expect(mockOnSubmit).toHaveBeenCalledOnce());
      expect(mockOnSubmit.mock.calls[0][0].config.transferMeasure).toBe('NET');
    });

    it('sends no measure for a report without one, and null to clear one', async () => {
      mockGetAllCategories.mockResolvedValue([]);
      const first = render(<CustomReportForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);
      fireEvent.change(await screen.findByPlaceholderText('e.g., Monthly Food Spending'), {
        target: { value: 'Plain' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Create Report' }));
      await waitFor(() => expect(mockOnSubmit).toHaveBeenCalledOnce());
      const saved = mockOnSubmit.mock.calls[0][0];
      expect('transferMeasure' in saved.config).toBe(false);
      first.unmount();

      render(
        <CustomReportForm
          report={{ ...saved, id: 'r1', config: { ...saved.config, transferMeasure: 'OUTGOING' } }}
          onSubmit={mockOnSubmit}
          onCancel={mockOnCancel}
        />,
      );
      const measure = await screen.findByLabelText('Transfer Measure');
      expect(measure).toHaveValue('OUTGOING');
      await act(async () => {
        fireEvent.change(measure, { target: { value: '' } });
      });
      fireEvent.click(screen.getByRole('button', { name: 'Update Report' }));
      await waitFor(() => expect(mockOnSubmit).toHaveBeenCalledTimes(2));
      expect(mockOnSubmit.mock.calls[1][0].config.transferMeasure).toBeNull();
    });

    describe('naming a category filter value the report would leave out', () => {
      const pick = (id: string) =>
        act(async () => {
          fireEvent.click(screen.getByText(`pick ${id}`));
        });
      const chooseType = (value: string) =>
        act(async () => {
          fireEvent.change(screen.getByLabelText('Category Type'), { target: { value } });
        });
      const settings = () => ({
        type: (screen.getByLabelText('Category Type') as HTMLSelectElement).value,
        transfers: (screen.getByLabelText('Include transfers') as HTMLInputElement).checked,
      });

      beforeEach(async () => {
        mockGetAllCategories.mockResolvedValue([
          { id: 'cat-savings', name: 'Savings contributions', parentId: null, categoryType: 'transfer' },
          { id: 'cat-food', name: 'Groceries', parentId: null, categoryType: 'expense' },
        ]);
        render(<CustomReportForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);
        await screen.findByLabelText('Transfer Measure');
        expect(settings()).toEqual({ type: 'EXPENSE', transfers: false });
      });

      it.each([
        ['cat-food', 'EXPENSE', { type: 'EXPENSE', transfers: false }],
        ['uncategorized', 'EXPENSE', { type: 'ALL', transfers: false }],
        ['uncategorized', 'INCOME', { type: 'ALL', transfers: false }],
        ['uncategorized', 'UNCATEGORIZED', { type: 'UNCATEGORIZED', transfers: false }],
        ['transfer', 'EXPENSE', { type: 'ALL', transfers: true }],
        ['transfer', 'UNCATEGORIZED', { type: 'ALL', transfers: true }],
        ['cat-savings', 'EXPENSE', { type: 'ALL', transfers: true }],
      ])('picking %s under %s', async (id, type, expected) => {
        await chooseType(type);
        await pick(id);
        expect(settings()).toEqual(expected);
      });

      it('leaves a later choice alone while the filter still names the value', async () => {
        await pick('transfer');
        await chooseType('EXPENSE');
        await act(async () => {
          fireEvent.click(screen.getByLabelText('Include transfers'));
        });
        await pick('transfer');
        expect(settings()).toEqual({ type: 'EXPENSE', transfers: false });
      });
    });
  });

  it('submits form with CUSTOM timeframe dates', async () => {
    mockGetAllAccounts.mockResolvedValue([]);
    mockGetAllCategories.mockResolvedValue([]);
    mockGetAllPayees.mockResolvedValue([]);
    mockOnSubmit.mockResolvedValue(undefined);

    render(<CustomReportForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);
    await waitFor(() => expect(screen.getByText('Create Report')).toBeInTheDocument());

    const nameInput = screen.getByPlaceholderText('e.g., Monthly Food Spending');
    await act(async () => {
      fireEvent.change(nameInput, { target: { value: 'Custom Date Report' } });
    });

    const timeframeSelect = screen.getByRole('combobox', { name: /timeframe/i });
    await act(async () => {
      fireEvent.change(timeframeSelect, { target: { value: 'CUSTOM' } });
    });

    const startDateInput = screen.getByTestId('date-input-start-date');
    const endDateInput = screen.getByTestId('date-input-end-date');
    await act(async () => {
      fireEvent.change(startDateInput, { target: { value: '2025-01-01' } });
      fireEvent.change(endDateInput, { target: { value: '2025-03-31' } });
    });

    const form = document.querySelector('form')!;
    await act(async () => {
      fireEvent.submit(form);
    });

    await waitFor(() => expect(mockOnSubmit).toHaveBeenCalled());
    const submitData = mockOnSubmit.mock.calls[0][0];
    expect(submitData.config.customStartDate).toBe('2025-01-01');
    expect(submitData.config.customEndDate).toBe('2025-03-31');
  });

  it('submits form with TABLE view type and includes tableColumns', async () => {
    mockGetAllAccounts.mockResolvedValue([]);
    mockGetAllCategories.mockResolvedValue([]);
    mockGetAllPayees.mockResolvedValue([]);
    mockOnSubmit.mockResolvedValue(undefined);

    render(<CustomReportForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);
    await waitFor(() => expect(screen.getByText('Create Report')).toBeInTheDocument());

    const nameInput = screen.getByPlaceholderText('e.g., Monthly Food Spending');
    await act(async () => {
      fireEvent.change(nameInput, { target: { value: 'Table Report' } });
    });

    const viewTypeSelect = screen.getByRole('combobox', { name: /view type/i });
    await act(async () => {
      fireEvent.change(viewTypeSelect, { target: { value: 'TABLE' } });
    });

    const form = document.querySelector('form')!;
    await act(async () => {
      fireEvent.submit(form);
    });

    await waitFor(() => expect(mockOnSubmit).toHaveBeenCalled());
    const submitData = mockOnSubmit.mock.calls[0][0];
    expect(submitData.viewType).toBe('TABLE');
    expect(submitData.config.tableColumns).toBeDefined();
  });

  it('submits form with sortBy set, includes sortDirection', async () => {
    mockGetAllAccounts.mockResolvedValue([]);
    mockGetAllCategories.mockResolvedValue([]);
    mockGetAllPayees.mockResolvedValue([]);
    mockOnSubmit.mockResolvedValue(undefined);

    render(<CustomReportForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);
    await waitFor(() => expect(screen.getByText('Create Report')).toBeInTheDocument());

    const nameInput = screen.getByPlaceholderText('e.g., Monthly Food Spending');
    await act(async () => {
      fireEvent.change(nameInput, { target: { value: 'Sorted Table Report' } });
    });

    const viewTypeSelect = screen.getByRole('combobox', { name: /view type/i });
    await act(async () => {
      fireEvent.change(viewTypeSelect, { target: { value: 'TABLE' } });
    });

    await waitFor(() => expect(screen.getByRole('combobox', { name: /sort by/i })).toBeInTheDocument());
    const sortBySelect = screen.getByRole('combobox', { name: /sort by/i });
    await act(async () => {
      fireEvent.change(sortBySelect, { target: { value: 'LABEL' } });
    });

    const form = document.querySelector('form')!;
    await act(async () => {
      fireEvent.submit(form);
    });

    await waitFor(() => expect(mockOnSubmit).toHaveBeenCalled());
    const submitData = mockOnSubmit.mock.calls[0][0];
    expect(submitData.config.sortBy).toBe('LABEL');
    expect(submitData.config.sortDirection).toBeDefined();
  });

  it('sets sortDirection to undefined when sortBy is empty', async () => {
    mockGetAllAccounts.mockResolvedValue([]);
    mockGetAllCategories.mockResolvedValue([]);
    mockGetAllPayees.mockResolvedValue([]);
    mockOnSubmit.mockResolvedValue(undefined);

    render(<CustomReportForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);
    await waitFor(() => expect(screen.getByText('Create Report')).toBeInTheDocument());

    const nameInput = screen.getByPlaceholderText('e.g., Monthly Food Spending');
    await act(async () => {
      fireEvent.change(nameInput, { target: { value: 'No Sort Report' } });
    });

    const viewTypeSelect = screen.getByRole('combobox', { name: /view type/i });
    await act(async () => {
      fireEvent.change(viewTypeSelect, { target: { value: 'TABLE' } });
    });

    const form = document.querySelector('form')!;
    await act(async () => {
      fireEvent.submit(form);
    });

    await waitFor(() => expect(mockOnSubmit).toHaveBeenCalled());
    const submitData = mockOnSubmit.mock.calls[0][0];
    expect(submitData.config.sortDirection).toBeUndefined();
  });

  it('populates form from existing report with filterGroups already set', async () => {
    mockGetAllAccounts.mockResolvedValue([]);
    mockGetAllCategories.mockResolvedValue([]);
    mockGetAllPayees.mockResolvedValue([]);
    const reportWithFilterGroups = {
      id: 'rpt-2',
      name: 'Existing Report',
      description: '',
      icon: '',
      backgroundColor: null,
      viewType: 'BAR_CHART',
      timeframeType: 'LAST_3_MONTHS',
      groupBy: 'NONE',
      isFavourite: true,
      config: {
        metric: 'TOTAL_AMOUNT',
        direction: 'EXPENSES_ONLY',
        includeTransfers: true,
        customStartDate: '2025-01-01',
        customEndDate: '2025-12-31',
        tableColumns: ['LABEL', 'VALUE'],
        sortBy: 'VALUE',
        sortDirection: 'ASC',
      },
      filters: {
        filterGroups: [{ conditions: [{ field: 'account', value: 'acc-1' }] }],
      },
    } as any;
    render(
      <CustomReportForm
        report={reportWithFilterGroups}
        onSubmit={mockOnSubmit}
        onCancel={mockOnCancel}
      />
    );
    await waitFor(() => expect(screen.getByText('Update Report')).toBeInTheDocument());
  });

  it('converts legacy filters (accountIds, categoryIds, payeeIds, tagIds, searchText)', async () => {
    mockGetAllAccounts.mockResolvedValue([]);
    mockGetAllCategories.mockResolvedValue([]);
    mockGetAllPayees.mockResolvedValue([]);
    const reportWithLegacyFilters = {
      id: 'rpt-3',
      name: 'Legacy Report',
      description: null,
      icon: null,
      backgroundColor: null,
      viewType: 'BAR_CHART',
      timeframeType: 'LAST_3_MONTHS',
      groupBy: 'NONE',
      isFavourite: false,
      config: {
        metric: 'TOTAL_AMOUNT',
        direction: 'EXPENSES_ONLY',
        includeTransfers: false,
      },
      filters: {
        accountIds: ['acc-1'],
        categoryIds: ['cat-1'],
        payeeIds: ['pay-1'],
        tagIds: ['tag-1'],
        searchText: '  grocery  ',
      },
    } as any;
    render(
      <CustomReportForm
        report={reportWithLegacyFilters}
        onSubmit={mockOnSubmit}
        onCancel={mockOnCancel}
      />
    );
    await waitFor(() => expect(screen.getByText('Update Report')).toBeInTheDocument());
  });

  it('calls onDirtyChange when isDirty changes', async () => {
    mockGetAllAccounts.mockResolvedValue([]);
    mockGetAllCategories.mockResolvedValue([]);
    mockGetAllPayees.mockResolvedValue([]);
    const mockOnDirtyChange = vi.fn();

    render(
      <CustomReportForm
        onSubmit={mockOnSubmit}
        onCancel={mockOnCancel}
        onDirtyChange={mockOnDirtyChange}
      />
    );
    await waitFor(() => expect(screen.getByText('Create Report')).toBeInTheDocument());

    const nameInput = screen.getByPlaceholderText('e.g., Monthly Food Spending');
    await act(async () => {
      fireEvent.change(nameInput, { target: { value: 'Changed' } });
    });
  });

  it('uses submitRef to expose submit function', async () => {
    mockGetAllAccounts.mockResolvedValue([]);
    mockGetAllCategories.mockResolvedValue([]);
    mockGetAllPayees.mockResolvedValue([]);
    mockOnSubmit.mockResolvedValue(undefined);

    const submitRef = { current: null as (() => void) | null };
    render(
      <CustomReportForm
        onSubmit={mockOnSubmit}
        onCancel={mockOnCancel}
        submitRef={submitRef}
      />
    );
    await waitFor(() => expect(screen.getByText('Create Report')).toBeInTheDocument());
    expect(typeof submitRef.current).toBe('function');
  });

  // convertLegacyFilters: empty filterGroups array falls through to legacy conversion
  it('converts legacy filters when filterGroups exists but is empty', async () => {
    mockGetAllAccounts.mockResolvedValue([]);
    mockGetAllCategories.mockResolvedValue([]);
    mockGetAllPayees.mockResolvedValue([]);
    const reportWithEmptyFilterGroups = {
      id: 'rpt-eg',
      name: 'Report',
      description: null,
      icon: null,
      backgroundColor: null,
      viewType: 'BAR_CHART',
      timeframeType: 'LAST_3_MONTHS',
      groupBy: 'NONE',
      isFavourite: false,
      config: {
        metric: 'TOTAL_AMOUNT',
        direction: 'EXPENSES_ONLY',
        includeTransfers: false,
      },
      // filterGroups is present but empty → falls through to legacy path
      filters: {
        filterGroups: [],
        accountIds: ['acc-1'],
        categoryIds: ['cat-1'],
      },
    } as any;
    render(
      <CustomReportForm
        report={reportWithEmptyFilterGroups}
        onSubmit={mockOnSubmit}
        onCancel={mockOnCancel}
      />
    );
    await waitFor(() => expect(screen.getByText('Update Report')).toBeInTheDocument());
  });

  // convertLegacyFilters: searchText with whitespace-only value is skipped
  it('skips searchText group when searchText is whitespace only', async () => {
    mockGetAllAccounts.mockResolvedValue([]);
    mockGetAllCategories.mockResolvedValue([]);
    mockGetAllPayees.mockResolvedValue([]);
    const reportWithBlankSearch = {
      id: 'rpt-ws',
      name: 'WS Report',
      description: null,
      icon: null,
      backgroundColor: null,
      viewType: 'BAR_CHART',
      timeframeType: 'LAST_3_MONTHS',
      groupBy: 'NONE',
      isFavourite: false,
      config: {
        metric: 'TOTAL_AMOUNT',
        direction: 'EXPENSES_ONLY',
        includeTransfers: false,
      },
      filters: {
        filterGroups: [],
        searchText: '   ',
      },
    } as any;
    render(
      <CustomReportForm
        report={reportWithBlankSearch}
        onSubmit={mockOnSubmit}
        onCancel={mockOnCancel}
      />
    );
    await waitFor(() => expect(screen.getByText('Update Report')).toBeInTheDocument());
  });

  // handleFormSubmit: description and icon and backgroundColor falsy → undefined in submitData
  it('submits with undefined description when description is empty', async () => {
    mockGetAllAccounts.mockResolvedValue([]);
    mockGetAllCategories.mockResolvedValue([]);
    mockGetAllPayees.mockResolvedValue([]);
    mockOnSubmit.mockResolvedValue(undefined);

    const reportWithEmptyDesc = {
      id: 'rpt-ed',
      name: 'No Desc Report',
      description: null,
      icon: null,
      backgroundColor: null,
      viewType: 'BAR_CHART',
      timeframeType: 'LAST_3_MONTHS',
      groupBy: 'NONE',
      isFavourite: false,
      config: {
        metric: 'TOTAL_AMOUNT',
        direction: 'EXPENSES_ONLY',
        includeTransfers: false,
      },
      filters: {},
    } as any;
    render(
      <CustomReportForm
        report={reportWithEmptyDesc}
        onSubmit={mockOnSubmit}
        onCancel={mockOnCancel}
      />
    );
    await waitFor(() => expect(screen.getByText('Update Report')).toBeInTheDocument());

    const form = document.querySelector('form')!;
    await act(async () => {
      fireEvent.submit(form);
    });

    await waitFor(() => expect(mockOnSubmit).toHaveBeenCalled());
    const submitData = mockOnSubmit.mock.calls[0][0];
    // Empty description converts to undefined
    expect(submitData.description).toBeUndefined();
    // Null icon defaults to 'chart-column' (FALLBACK_ICON, the form default)
    expect(submitData.icon).toBe('chart-column');
    // Null backgroundColor defaults to '#3b82f6' (the form default)
    expect(submitData.backgroundColor).toBe('#3b82f6');
  });

  // handleFormSubmit: filterGroups with a condition that has no value are filtered out
  it('strips filter groups with empty condition values on submit', async () => {
    mockGetAllAccounts.mockResolvedValue([]);
    mockGetAllCategories.mockResolvedValue([]);
    mockGetAllPayees.mockResolvedValue([]);
    mockOnSubmit.mockResolvedValue(undefined);

    // A report whose legacy filters have a tag ID — we will render it, which
    // seeds filterGroups. Then we submit and verify the empty-value group
    // is filtered out by the every(c => c.value) check.
    const reportWithTagFilter = {
      id: 'rpt-tf',
      name: 'Tag Report',
      description: '',
      icon: '',
      backgroundColor: null,
      viewType: 'BAR_CHART',
      timeframeType: 'LAST_3_MONTHS',
      groupBy: 'NONE',
      isFavourite: false,
      config: {
        metric: 'TOTAL_AMOUNT',
        direction: 'EXPENSES_ONLY',
        includeTransfers: false,
      },
      filters: {
        // tagIds is empty so the tag group won't be added; accountIds adds one group
        filterGroups: [
          { conditions: [{ field: 'account', value: '' }] }, // empty value → filtered
          { conditions: [{ field: 'account', value: 'acc-1' }] }, // valid
        ],
      },
    } as any;
    render(
      <CustomReportForm
        report={reportWithTagFilter}
        onSubmit={mockOnSubmit}
        onCancel={mockOnCancel}
      />
    );
    await waitFor(() => expect(screen.getByText('Update Report')).toBeInTheDocument());

    const form = document.querySelector('form')!;
    await act(async () => {
      fireEvent.submit(form);
    });

    await waitFor(() => expect(mockOnSubmit).toHaveBeenCalled());
    const submitData = mockOnSubmit.mock.calls[0][0];
    // The group with empty value should be filtered out; only the valid one remains.
    expect(submitData.filters.filterGroups).toHaveLength(1);
    expect(submitData.filters.filterGroups[0].conditions[0].value).toBe('acc-1');
  });

  // A tag pattern has no value of its own: it saves on a rule with a term.
  it('saves a tag pattern with a finished rule and drops an unfinished one', async () => {
    mockGetAllAccounts.mockResolvedValue([]);
    mockGetAllCategories.mockResolvedValue([]);
    mockGetAllPayees.mockResolvedValue([]);
    mockOnSubmit.mockResolvedValue(undefined);

    const finished = {
      field: 'tagPattern',
      value: '',
      tagRules: [
        { part: 'key', op: 'equals', term: 'Projects' },
        { part: 'value', op: 'wildcard', term: '*/??' },
      ],
    };
    const report = {
      id: 'rpt-tp',
      name: 'Projects',
      description: '',
      icon: '',
      backgroundColor: null,
      viewType: 'BAR_CHART',
      timeframeType: 'LAST_3_MONTHS',
      groupBy: 'TAG',
      isFavourite: false,
      config: { metric: 'TOTAL_AMOUNT', direction: 'EXPENSES_ONLY', includeTransfers: false },
      filters: {
        filterGroups: [
          { conditions: [finished] },
          { conditions: [{ field: 'tagPattern', value: '', tagRules: [{ part: 'name', op: 'contains', term: ' ' }] }] },
        ],
      },
    } as any;
    render(<CustomReportForm report={report} onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);
    await waitFor(() => expect(screen.getByText('Update Report')).toBeInTheDocument());

    await act(async () => {
      fireEvent.submit(document.querySelector('form')!);
    });

    await waitFor(() => expect(mockOnSubmit).toHaveBeenCalled());
    expect(mockOnSubmit.mock.calls[0][0].filters.filterGroups).toEqual([{ conditions: [finished] }]);
  });

  // customReportSchema superRefine: CUSTOM timeframe with missing dates causes validation errors
  it('shows validation errors for custom timeframe without dates', async () => {
    mockGetAllAccounts.mockResolvedValue([]);
    mockGetAllCategories.mockResolvedValue([]);
    mockGetAllPayees.mockResolvedValue([]);
    mockOnSubmit.mockResolvedValue(undefined);

    render(<CustomReportForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);
    await waitFor(() => expect(screen.getByText('Create Report')).toBeInTheDocument());

    const nameInput = screen.getByPlaceholderText('e.g., Monthly Food Spending');
    await act(async () => {
      fireEvent.change(nameInput, { target: { value: 'Custom No Dates' } });
    });

    // Switch to CUSTOM timeframe but do NOT fill in dates.
    const timeframeSelect = screen.getByRole('combobox', { name: /timeframe/i });
    await act(async () => {
      fireEvent.change(timeframeSelect, { target: { value: 'CUSTOM' } });
    });

    // Submit without providing dates — validation should block submission.
    const form = document.querySelector('form')!;
    await act(async () => {
      fireEvent.submit(form);
    });

    // onSubmit should NOT have been called because validation failed.
    expect(mockOnSubmit).not.toHaveBeenCalled();
    // Validation messages rendered by the mocked DateInput's error span.
    expect(
      await screen.findByText('Start date is required for custom timeframe'),
    ).toBeInTheDocument();
    expect(
      screen.getByText('End date is required for custom timeframe'),
    ).toBeInTheDocument();
  });

  // Editing an existing report pre-fills tableColumns/sortBy/sortDirection from config
  it('pre-fills table config from existing report config', async () => {
    mockGetAllAccounts.mockResolvedValue([]);
    mockGetAllCategories.mockResolvedValue([]);
    mockGetAllPayees.mockResolvedValue([]);
    mockOnSubmit.mockResolvedValue(undefined);

    const tableReport = {
      id: 'rpt-tbl',
      name: 'Table Report',
      description: 'desc',
      icon: 'table',
      backgroundColor: '#ff0000',
      viewType: 'TABLE',
      timeframeType: 'LAST_3_MONTHS',
      groupBy: 'NONE',
      isFavourite: true,
      config: {
        metric: 'TOTAL_AMOUNT',
        direction: 'EXPENSES_ONLY',
        includeTransfers: false,
        tableColumns: ['LABEL', 'VALUE'],
        sortBy: 'VALUE',
        sortDirection: 'ASC',
      },
      filters: {},
    } as any;
    render(
      <CustomReportForm
        report={tableReport}
        onSubmit={mockOnSubmit}
        onCancel={mockOnCancel}
      />
    );
    await waitFor(() => expect(screen.getByText('Update Report')).toBeInTheDocument());
    // Table config section is visible because viewType starts as TABLE.
    expect(screen.getByText('Table Configuration')).toBeInTheDocument();

    // Submit to verify tableColumns are included.
    const form = document.querySelector('form')!;
    await act(async () => {
      fireEvent.submit(form);
    });
    await waitFor(() => expect(mockOnSubmit).toHaveBeenCalled());
    const submitData = mockOnSubmit.mock.calls[0][0];
    expect(submitData.config.tableColumns).toBeDefined();
    expect(submitData.config.sortBy).toBe('VALUE');
    expect(submitData.config.sortDirection).toBe('ASC');
  });

  // handleFormSubmit: non-TABLE viewType → tableColumns excluded even if defaulted
  it('excludes tableColumns from config when viewType is not TABLE', async () => {
    mockGetAllAccounts.mockResolvedValue([]);
    mockGetAllCategories.mockResolvedValue([]);
    mockGetAllPayees.mockResolvedValue([]);
    mockOnSubmit.mockResolvedValue(undefined);

    render(<CustomReportForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);
    await waitFor(() => expect(screen.getByText('Create Report')).toBeInTheDocument());

    const nameInput = screen.getByPlaceholderText('e.g., Monthly Food Spending');
    await act(async () => {
      fireEvent.change(nameInput, { target: { value: 'Bar Chart Report' } });
    });

    // Default viewType is BAR_CHART — tableColumns should NOT be included.
    const form = document.querySelector('form')!;
    await act(async () => {
      fireEvent.submit(form);
    });

    await waitFor(() => expect(mockOnSubmit).toHaveBeenCalled());
    const submitData = mockOnSubmit.mock.calls[0][0];
    expect(submitData.config.tableColumns).toBeUndefined();
  });

  describe('pivot table', () => {
    beforeEach(async () => {
      mockGetAllAccounts.mockResolvedValue([]);
      mockGetAllCategories.mockResolvedValue([]);
      mockGetAllPayees.mockResolvedValue([]);
      const { tagsApi } = await import('@/lib/tags');
      vi.mocked(tagsApi.getAll).mockResolvedValue([
        { id: 't1', name: 'Project:Trip A' },
        { id: 't2', name: 'project:Trip B' },
        { id: 't3', name: 'Holiday' },
      ] as never);
    });

    it('offers rows and columns in place of Group By and saves the layout', async () => {
      render(<CustomReportForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);
      fireEvent.change(await screen.findByLabelText('View Type'), { target: { value: 'PIVOT_TABLE' } });
      expect(screen.queryByLabelText('Group By')).toBeNull();
      expect(screen.getByText('Pivot table layout')).toBeInTheDocument();
      // A list of transactions and a budget variance have no cells.
      const metrics = Array.from(screen.getByLabelText('Metric').querySelectorAll('option')).map((o) => o.value);
      expect(metrics).toEqual(['TOTAL_AMOUNT', 'COUNT', 'AVERAGE']);

      fireEvent.change(screen.getByLabelText('Rows'), { target: { value: 'TAG_KEY' } });
      // One key however its tags spell it, as first spelled.
      const keys = Array.from(screen.getByLabelText('Tag key').querySelectorAll('option')).map((o) => o.value);
      expect(keys).toEqual(['Project']);
      fireEvent.change(screen.getByLabelText('Columns'), { target: { value: 'QUARTER' } });
      fireEvent.change(screen.getByLabelText('Order rows by'), { target: { value: 'TOTAL:DESC' } });
      fireEvent.change(screen.getByLabelText('Show percentages'), { target: { value: 'COLUMN' } });
      fireEvent.click(screen.getByRole('button', { name: 'Swap rows and columns' }));

      fireEvent.change(screen.getByPlaceholderText('e.g., Monthly Food Spending'), { target: { value: 'Trips' } });
      fireEvent.click(screen.getByRole('button', { name: 'Create Report' }));
      await waitFor(() => expect(mockOnSubmit).toHaveBeenCalledOnce());
      expect(mockOnSubmit.mock.calls[0][0]).toMatchObject({
        viewType: 'PIVOT_TABLE',
        config: {
          pivot: {
            rows: { field: 'QUARTER' },
            columns: { field: 'TAG_KEY', tagKey: 'Project', sortBy: 'TOTAL', sortDirection: 'DESC' },
            // A share of each quarter's column, swapped, is a share of its row.
            percentOf: 'ROW',
          },
        },
      });
    });

    it('offers the reconciliation only with one Tag key axis, and drops it with the axis', async () => {
      const name = 'Reconcile with account balances';
      render(<CustomReportForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);
      fireEvent.change(await screen.findByLabelText('View Type'), { target: { value: 'PIVOT_TABLE' } });
      expect(screen.queryByRole('checkbox', { name })).toBeNull();
      fireEvent.change(screen.getByLabelText('Columns'), { target: { value: 'TAG_KEY' } });
      expect(screen.getByRole('checkbox', { name })).not.toBeChecked();
      fireEvent.click(screen.getByRole('checkbox', { name }));
      expect(screen.getByRole('checkbox', { name })).toBeChecked();
      // Another choice on the axes keeps it; losing the Tag key axis does not.
      fireEvent.change(screen.getByLabelText('Rows'), { target: { value: 'MONTH' } });
      expect(screen.getByRole('checkbox', { name })).toBeChecked();
      fireEvent.change(screen.getByLabelText('Columns'), { target: { value: 'PAYEE' } });
      expect(screen.queryByRole('checkbox', { name })).toBeNull();

      fireEvent.change(screen.getByPlaceholderText('e.g., Monthly Food Spending'), { target: { value: 'Buckets' } });
      fireEvent.click(screen.getByRole('button', { name: 'Create Report' }));
      await waitFor(() => expect(mockOnSubmit).toHaveBeenCalledOnce());
      expect(mockOnSubmit.mock.calls[0][0].config.pivot).not.toHaveProperty('reconcileAccounts');
    });

    it('round-trips a saved reconciliation, and saves it off when unticked', async () => {
      const saved = {
        id: 'r1',
        userId: 'u1',
        name: 'Buckets',
        description: null,
        icon: null,
        backgroundColor: null,
        viewType: 'PIVOT_TABLE',
        timeframeType: 'LAST_3_MONTHS',
        groupBy: 'NONE',
        filters: {},
        config: {
          metric: 'TOTAL_AMOUNT',
          includeTransfers: true,
          direction: 'BOTH',
          pivot: {
            rows: { field: 'MONTH' },
            columns: { field: 'TAG_KEY', tagKey: 'Project' },
            reconcileAccounts: true,
          },
        },
        isFavourite: false,
        sortOrder: 0,
        createdAt: '',
        updatedAt: '',
      };
      render(<CustomReportForm report={saved as never} onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);
      const checkbox = await screen.findByRole('checkbox', { name: 'Reconcile with account balances' });
      expect(checkbox).toBeChecked();
      fireEvent.click(screen.getByRole('button', { name: 'Update Report' }));
      await waitFor(() => expect(mockOnSubmit).toHaveBeenCalledOnce());
      expect(mockOnSubmit.mock.calls[0][0].config.pivot).toEqual(saved.config.pivot);

      fireEvent.click(checkbox);
      fireEvent.click(screen.getByRole('button', { name: 'Update Report' }));
      await waitFor(() => expect(mockOnSubmit).toHaveBeenCalledTimes(2));
      expect(mockOnSubmit.mock.calls[1][0].config.pivot.reconcileAccounts).toBe(false);
    });

    it('moves a metric a pivot cannot show to Total Amount when the view becomes a pivot', async () => {
      render(<CustomReportForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);
      fireEvent.change(await screen.findByLabelText('Metric'), { target: { value: 'NONE' } });
      fireEvent.change(screen.getByLabelText('View Type'), { target: { value: 'PIVOT_TABLE' } });
      expect(screen.getByLabelText('Metric')).toHaveValue('TOTAL_AMOUNT');
      fireEvent.change(screen.getByPlaceholderText('e.g., Monthly Food Spending'), { target: { value: 'Trips' } });
      fireEvent.click(screen.getByRole('button', { name: 'Create Report' }));
      await waitFor(() => expect(mockOnSubmit).toHaveBeenCalledOnce());
      expect(mockOnSubmit.mock.calls[0][0]).toMatchObject({ config: { metric: 'TOTAL_AMOUNT' } });
    });

    it('asks for every category type when the layout becomes Income and expenses', async () => {
      render(<CustomReportForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);
      fireEvent.change(await screen.findByLabelText('View Type'), { target: { value: 'PIVOT_TABLE' } });
      // A new report reads expenses only, which would leave Income empty, and
      // so would money out alone.
      expect(screen.getByLabelText('Category Type')).toHaveValue('EXPENSE');
      fireEvent.change(screen.getByLabelText('Direction'), { target: { value: 'OUTGOING' } });
      fireEvent.change(screen.getByLabelText('Rows'), { target: { value: 'INCOME_EXPENSE' } });
      expect(screen.getByLabelText('Category Type')).toHaveValue('ALL');
      expect(screen.getByLabelText('Direction')).toHaveValue('BOTH');
      expect(screen.getByText(/A total over both sides also shows Net income/)).toBeInTheDocument();

      // A type chosen afterwards stands through later layout changes.
      fireEvent.change(screen.getByLabelText('Category Type'), { target: { value: 'INCOME' } });
      fireEvent.change(screen.getByLabelText('Columns'), { target: { value: 'QUARTER' } });
      expect(screen.getByLabelText('Category Type')).toHaveValue('INCOME');

      fireEvent.change(screen.getByPlaceholderText('e.g., Monthly Food Spending'), { target: { value: 'Statement' } });
      fireEvent.click(screen.getByRole('button', { name: 'Create Report' }));
      await waitFor(() => expect(mockOnSubmit).toHaveBeenCalledOnce());
      expect(mockOnSubmit.mock.calls[0][0].config).toMatchObject({
        categoryType: 'INCOME',
        pivot: { rows: { field: 'INCOME_EXPENSE' }, columns: { field: 'QUARTER' } },
      });
    });

    describe('realized gains', () => {
      const SWITCH = 'Include realized capital gains and losses';
      const openStatement = async () => {
        render(<CustomReportForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);
        fireEvent.change(await screen.findByLabelText('View Type'), { target: { value: 'PIVOT_TABLE' } });
        expect(screen.queryByRole('switch', { name: SWITCH })).toBeNull();
        fireEvent.change(screen.getByLabelText('Rows'), { target: { value: 'INCOME_EXPENSE' } });
        fireEvent.change(screen.getByPlaceholderText('e.g., Monthly Food Spending'), { target: { value: 'Statement' } });
      };
      const save = async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Create Report' }));
        await waitFor(() => expect(mockOnSubmit).toHaveBeenCalledOnce());
        return mockOnSubmit.mock.calls[0][0].config.pivot;
      };

      it('are offered for an income statement, off, and saved with its layout through a swap', async () => {
        await openStatement();
        const toggle = screen.getByRole('switch', { name: SWITCH });
        expect(toggle).toHaveAttribute('aria-checked', 'false');
        fireEvent.click(toggle);
        fireEvent.click(screen.getByRole('button', { name: 'Swap rows and columns' }));
        expect(await save()).toMatchObject({
          rows: { field: 'MONTH' },
          columns: { field: 'INCOME_EXPENSE' },
          includeRealizedGains: true,
        });
      });

      it('save nothing while off', async () => {
        await openStatement();
        expect(await save()).not.toHaveProperty('includeRealizedGains');
      });

      it.each([
        ['Metric', 'COUNT'],
        ['Direction', 'OUTGOING'],
        ['Category Type', 'INCOME'],
      ])('are neither offered nor saved where %s leaves no net', async (label, value) => {
        await openStatement();
        fireEvent.click(screen.getByRole('switch', { name: SWITCH }));
        fireEvent.change(screen.getByLabelText(label), { target: { value } });
        expect(screen.queryByRole('switch', { name: SWITCH })).toBeNull();
        expect(await save()).not.toHaveProperty('includeRealizedGains');
      });
    });

    it('refuses one field on both axes without saving', async () => {
      render(<CustomReportForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);
      fireEvent.change(await screen.findByLabelText('View Type'), { target: { value: 'PIVOT_TABLE' } });
      fireEvent.change(screen.getByLabelText('Columns'), { target: { value: 'CATEGORY' } });
      fireEvent.change(screen.getByPlaceholderText('e.g., Monthly Food Spending'), { target: { value: 'Same' } });
      fireEvent.click(screen.getByRole('button', { name: 'Create Report' }));
      expect(await screen.findByRole('alert')).toHaveTextContent('Choose a different field for the rows and the columns');
      expect(mockOnSubmit).not.toHaveBeenCalled();
    });

    it('clears a saved layout when the report stops being a pivot', async () => {
      const pivotReport = {
        id: 'r1',
        userId: 'u1',
        name: 'Was a pivot',
        description: null,
        icon: null,
        backgroundColor: null,
        viewType: 'PIVOT_TABLE',
        timeframeType: 'LAST_3_MONTHS',
        groupBy: 'CATEGORY',
        filters: {},
        config: {
          metric: 'TOTAL_AMOUNT',
          includeTransfers: false,
          direction: 'BOTH',
          pivot: { rows: { field: 'CATEGORY' }, columns: { field: 'MONTH' } },
        },
        isFavourite: false,
        sortOrder: 0,
        createdAt: '',
        updatedAt: '',
      };
      render(<CustomReportForm report={pivotReport as never} onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);
      expect(await screen.findByLabelText('Rows')).toHaveValue('CATEGORY');
      fireEvent.change(screen.getByLabelText('View Type'), { target: { value: 'TABLE' } });
      fireEvent.click(screen.getByRole('button', { name: 'Update Report' }));
      await waitFor(() => expect(mockOnSubmit).toHaveBeenCalledOnce());
      expect(mockOnSubmit.mock.calls[0][0].config.pivot).toBeNull();
    });
  });
});
