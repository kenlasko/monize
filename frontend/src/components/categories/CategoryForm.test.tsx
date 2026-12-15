import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act, waitFor } from '@/test/render';
import { CategoryForm } from './CategoryForm';
import { categoryGroupsApi } from '@/lib/category-groups';
import { taxFormsApi } from '@/lib/tax-forms';
import { tagsApi } from '@/lib/tags';
import { payeesApi } from '@/lib/payees';
import toast from 'react-hot-toast';
import type { TaxTreatment } from '@/types/category';

vi.mock('@/lib/category-groups', () => ({
  // Pending by default so a mount does not update state after a sync test ends.
  categoryGroupsApi: { getAll: vi.fn(() => new Promise(() => {})), create: vi.fn() },
}));
vi.mock('@/lib/tax-forms', () => ({
  taxFormsApi: { getAll: vi.fn(() => new Promise(() => {})), create: vi.fn(), createLine: vi.fn() },
}));
vi.mock('@/lib/tags', () => ({
  tagsApi: {
    // Pending by default so a mount does not update state after a sync test ends.
    getAll: vi.fn(() => new Promise(() => {})),
  },
}));
vi.mock('@/lib/payees', () => ({
  payeesApi: {
    // Pending by default so a mount does not update state after a sync test ends.
    getAll: vi.fn(() => new Promise(() => {})),
  },
}));
vi.mock('react-hot-toast', () => ({
  default: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
}));

// jsdom does not implement scrollIntoView, which the Combobox calls when its
// dropdown opens with a selected or highlighted option.
Element.prototype.scrollIntoView = vi.fn();

vi.mock('@hookform/resolvers/zod', () => ({
  // Pass values through so a submit test can read what the form sends.
  zodResolver: () => async (values: any) => ({ values, errors: {} }),
}));

describe('CategoryForm', () => {
  const categories = [
    { id: 'c1', name: 'Food', parentId: null, categoryType: 'expense' as const },
    { id: 'c2', name: 'Salary', parentId: null, categoryType: 'income' as const },
  ] as any[];

  const onSubmit = vi.fn().mockResolvedValue(undefined);
  const onCancel = vi.fn();

  it('renders create form with all fields', () => {
    render(<CategoryForm categories={categories} onSubmit={onSubmit} onCancel={onCancel} />);
    expect(screen.getByText('Category Name')).toBeInTheDocument();
    expect(screen.getByText('Parent Category')).toBeInTheDocument();
    expect(screen.getByText('Type')).toBeInTheDocument();
    expect(screen.getByText('Create Category')).toBeInTheDocument();
  });

  it('renders update form when editing a category', () => {
    const category = { id: 'c1', name: 'Food', parentId: null, categoryType: 'expense' as const, description: 'Meals', icon: '', color: '' } as any;
    render(<CategoryForm category={category} categories={categories} onSubmit={onSubmit} onCancel={onCancel} />);
    expect(screen.getByText('Update Category')).toBeInTheDocument();
  });

  it('calls onCancel when cancel is clicked', () => {
    render(<CategoryForm categories={categories} onSubmit={onSubmit} onCancel={onCancel} />);
    fireEvent.click(screen.getByText('Cancel'));
    expect(onCancel).toHaveBeenCalled();
  });

  it('renders colour swatches with palette options', () => {
    render(<CategoryForm categories={categories} onSubmit={onSubmit} onCancel={onCancel} />);
    expect(screen.getByText('Colour')).toBeInTheDocument();
    expect(screen.getByTitle('Red')).toBeInTheDocument();
    expect(screen.getByTitle('Blue')).toBeInTheDocument();
    expect(screen.getByTitle('Green')).toBeInTheDocument();
    expect(screen.getByTitle('No colour')).toBeInTheDocument();
  });

  it('shows "No colour" title when no parent is selected', () => {
    render(<CategoryForm categories={categories} onSubmit={onSubmit} onCancel={onCancel} />);
    expect(screen.getByTitle('No colour')).toBeInTheDocument();
  });

  it('shows "Inherit from parent" title when parent is selected', async () => {
    const categoriesWithColor = [
      { id: 'c1', name: 'Food', parentId: null, categoryType: 'expense' as const, effectiveColor: '#ef4444', color: '#ef4444' },
      { id: 'c2', name: 'Salary', parentId: null, categoryType: 'income' as const, effectiveColor: null, color: null },
    ] as any[];

    render(<CategoryForm categories={categoriesWithColor} onSubmit={onSubmit} onCancel={onCancel} />);

    // Select a parent category through the searchable combobox.
    const parentInput = screen.getByPlaceholderText('No parent (top-level)');
    await act(async () => { fireEvent.focus(parentInput); });
    await act(async () => { fireEvent.click(screen.getByText('Food')); });

    expect(screen.getByTitle('Inherit from parent')).toBeInTheDocument();
  });

  it('shows inheritance message when parent has colour and child has none', async () => {
    const categoriesWithColor = [
      { id: 'c1', name: 'Food', parentId: null, categoryType: 'expense' as const, effectiveColor: '#ef4444', color: '#ef4444' },
    ] as any[];

    render(<CategoryForm categories={categoriesWithColor} onSubmit={onSubmit} onCancel={onCancel} />);

    const parentInput = screen.getByPlaceholderText('No parent (top-level)');
    await act(async () => { fireEvent.focus(parentInput); });
    await act(async () => { fireEvent.click(screen.getByText('Food')); });

    expect(screen.getByText('Colour inherited from parent (Food)')).toBeInTheDocument();
  });

  it('renders the parent category as a searchable combobox, not a select', () => {
    render(<CategoryForm categories={categories} onSubmit={onSubmit} onCancel={onCancel} />);
    // The parent field is a text input using the "no parent" copy as its
    // placeholder, the same searchable Combobox the Payee form uses.
    const parentInput = screen.getByPlaceholderText('No parent (top-level)');
    expect(parentInput).toBeInTheDocument();
    expect(parentInput.tagName).toBe('INPUT');
  });

  it('filters parent options as the user types', async () => {
    const cats = [
      { id: 'c1', name: 'Food', parentId: null, categoryType: 'expense' as const },
      { id: 'c2', name: 'Salary', parentId: null, categoryType: 'income' as const },
      { id: 'c3', name: 'Shopping', parentId: null, categoryType: 'expense' as const },
    ] as any[];
    render(<CategoryForm categories={cats} onSubmit={onSubmit} onCancel={onCancel} />);

    const parentInput = screen.getByPlaceholderText('No parent (top-level)');
    await act(async () => { fireEvent.focus(parentInput); });
    // Clear the just-opened guard so typed input is treated as a filter.
    await new Promise((r) => setTimeout(r, 150));
    await act(async () => { fireEvent.change(parentInput, { target: { value: 'Sal' } }); });

    await waitFor(() => {
      expect(screen.getByText('Salary')).toBeInTheDocument();
      expect(screen.queryByText('Food')).not.toBeInTheDocument();
      expect(screen.queryByText('Shopping')).not.toBeInTheDocument();
    });
  });

  it('excludes the edited category and its descendants from the parent options', async () => {
    const cats = [
      { id: 'c1', name: 'Food', parentId: null, categoryType: 'expense' as const },
      { id: 'c2', name: 'Groceries', parentId: 'c1', categoryType: 'expense' as const },
      { id: 'c3', name: 'Salary', parentId: null, categoryType: 'income' as const },
    ] as any[];
    // Editing "Food": neither it nor its child "Groceries" may be offered as a
    // parent (that would create a cycle), but an unrelated category still is.
    render(<CategoryForm category={cats[0]} categories={cats} onSubmit={onSubmit} onCancel={onCancel} />);

    const parentInput = screen.getByPlaceholderText('No parent (top-level)');
    await act(async () => { fireEvent.focus(parentInput); });

    expect(screen.getByText('Salary')).toBeInTheDocument();
    expect(screen.queryByText('Food')).not.toBeInTheDocument();
    expect(screen.queryByText('Food: Groceries')).not.toBeInTheDocument();
  });

  it('selects colour when swatch is clicked', () => {
    render(<CategoryForm categories={categories} onSubmit={onSubmit} onCancel={onCancel} />);

    const redSwatch = screen.getByTitle('Red');
    fireEvent.click(redSwatch);

    // The red swatch should now have the selected ring style
    expect(redSwatch.className).toContain('ring-2');
  });

  it('offers the icon through the picker, never a free-text field', () => {
    render(<CategoryForm categories={categories} onSubmit={onSubmit} onCancel={onCancel} />);
    expect(screen.getByRole('button', { name: 'Icon' })).toHaveAttribute('aria-haspopup', 'dialog');
    expect(screen.queryByRole('textbox', { name: /icon/i })).not.toBeInTheDocument();
    expect(screen.queryByPlaceholderText('e.g., shopping-cart')).not.toBeInTheDocument();
  });

  it('renders a mobile colour dropdown with all palette options', () => {
    render(<CategoryForm categories={categories} onSubmit={onSubmit} onCancel={onCancel} />);
    // The mobile select should contain colour options
    const selects = screen.getAllByRole('combobox');
    const colourSelect = selects.find(s => {
      const options = s.querySelectorAll('option');
      return Array.from(options).some(o => o.textContent === 'Red');
    });
    expect(colourSelect).toBeTruthy();

    // Verify all palette colours are present as options
    const options = colourSelect!.querySelectorAll('option');
    const optionLabels = Array.from(options).map(o => o.textContent);
    expect(optionLabels).toContain('No colour');
    expect(optionLabels).toContain('Red');
    expect(optionLabels).toContain('Blue');
    expect(optionLabels).toContain('Green');
  });

  it('selects colour via mobile dropdown', () => {
    render(<CategoryForm categories={categories} onSubmit={onSubmit} onCancel={onCancel} />);
    const selects = screen.getAllByRole('combobox');
    const colourSelect = selects.find(s => {
      const options = s.querySelectorAll('option');
      return Array.from(options).some(o => o.textContent === 'Red');
    });
    expect(colourSelect).toBeTruthy();

    fireEvent.change(colourSelect!, { target: { value: '#ef4444' } });

    // The desktop red swatch should now show as selected
    const redSwatch = screen.getByTitle('Red');
    expect(redSwatch.className).toContain('ring-2');
  });
});

describe('CategoryForm icon field', () => {
  const categories = [
    { id: 'c1', name: 'Food', parentId: null, categoryType: 'expense' as const },
  ] as any[];
  const onSubmit = vi.fn().mockResolvedValue(undefined);
  const onCancel = vi.fn();

  it('renders the icon picker', () => {
    render(<CategoryForm categories={categories} onSubmit={onSubmit} onCancel={onCancel} />);
    expect(screen.getByText('Icon')).toBeInTheDocument();
  });

  it('writes a picked icon into the form state', async () => {
    const { container } = render(
      <CategoryForm categories={categories} onSubmit={onSubmit} onCancel={onCancel} />,
    );
    const trigger = screen.getByText('Icon').parentElement!.querySelector('button')!;
    await act(async () => { fireEvent.click(trigger); });
    await act(async () => { fireEvent.click(screen.getByTitle('shopping cart')); });
    const hidden = container.querySelector('input[name="icon"]') as HTMLInputElement;
    expect(hidden.value).toBe('shopping-cart');
  });

  it('clears the icon back to none', async () => {
    const category = {
      id: 'c1', name: 'Food', parentId: null, categoryType: 'expense' as const,
      description: '', color: '', icon: 'shopping-cart',
    } as any;
    const { container } = render(
      <CategoryForm category={category} categories={categories} onSubmit={onSubmit} onCancel={onCancel} />,
    );
    const trigger = screen.getByText('Icon').parentElement!.querySelector('button')!;
    await act(async () => { fireEvent.click(trigger); });
    await act(async () => { fireEvent.click(screen.getByText('No icon')); });
    const hidden = container.querySelector('input[name="icon"]') as HTMLInputElement;
    expect(hidden.value).toBe('');
  });
});

describe('CategoryForm inherited icon', () => {
  const parent = { id: 'p1', name: 'Food', parentId: null, categoryType: 'expense' as const, icon: 'utensils', effectiveIcon: 'utensils' };
  const bare = { id: 'p2', name: 'Misc', parentId: null, categoryType: 'expense' as const, icon: null, effectiveIcon: null };
  const child = (icon: string) =>
    ({ id: 'c1', name: 'Dining', parentId: 'p1', categoryType: 'expense' as const, description: '', color: '', icon }) as any;
  const onSubmit = vi.fn().mockResolvedValue(undefined);
  const onCancel = vi.fn();

  it('shows the parent icon on a subcategory with none, and says the parent supplies it', () => {
    render(<CategoryForm category={child('')} categories={[parent, bare] as any[]} onSubmit={onSubmit} onCancel={onCancel} />);
    expect(screen.getByTestId('icon-picker-inherited')).toBeInTheDocument();
    expect(screen.getByText('Using the icon of Food. Pick another to override it.')).toBeInTheDocument();
  });

  it('names "No icon" as inheriting from the parent and points back to it on an override', async () => {
    const { container } = render(
      <CategoryForm category={child('car')} categories={[parent, bare] as any[]} onSubmit={onSubmit} onCancel={onCancel} />,
    );
    expect(screen.getByText('Choose "No icon (inherit from parent)" to use the icon of Food again.')).toBeInTheDocument();
    const trigger = screen.getByText('Icon').parentElement!.querySelector('button')!;
    await act(async () => { fireEvent.click(trigger); });
    await act(async () => { fireEvent.click(screen.getByText('No icon (inherit from parent)')); });
    expect((container.querySelector('input[name="icon"]') as HTMLInputElement).value).toBe('');
    expect(screen.getByText('Using the icon of Food. Pick another to override it.')).toBeInTheDocument();
  });

  it('shows no hint for an own icon when the parent has none to go back to', () => {
    const misc = { ...child('car'), parentId: 'p2' };
    render(<CategoryForm category={misc} categories={[parent, bare] as any[]} onSubmit={onSubmit} onCancel={onCancel} />);
    expect(screen.queryByText(/use the icon of Misc again/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Misc has no icon/)).not.toBeInTheDocument();
  });

  it('says so when the parent has no icon to inherit', () => {
    const misc = { ...child(''), parentId: 'p2' };
    render(<CategoryForm category={misc} categories={[parent, bare] as any[]} onSubmit={onSubmit} onCancel={onCancel} />);
    expect(screen.queryByTestId('icon-picker-inherited')).toBeNull();
    expect(screen.getByText('Misc has no icon, so this category has none unless you pick one.')).toBeInTheDocument();
  });
});

describe('CategoryForm automatic sign', () => {
  const parent = {
    id: 'p1', name: 'Food', parentId: null, categoryType: 'expense' as const,
    autoSign: false, effectiveAutoSign: false,
  };
  const other = {
    id: 'p2', name: 'Travel', parentId: null, categoryType: 'expense' as const,
    autoSign: null, effectiveAutoSign: true,
  };
  const categories = [parent, other] as any[];
  const onCancel = vi.fn();

  const autoSignSelect = () =>
    screen.getByLabelText('Automatic sign') as HTMLSelectElement;
  const optionLabels = () =>
    Array.from(autoSignSelect().options).map((o) => o.textContent);

  const subcategory = (autoSign: boolean | null, parentId = 'p1') => ({
    id: 'child', name: 'Groceries', parentId, categoryType: 'expense' as const,
    description: '', color: '', icon: '',
    autoSign, effectiveAutoSign: autoSign ?? false,
  }) as any;

  async function pickParent(name: string) {
    const parentInput = screen.getByPlaceholderText('No parent (top-level)');
    await act(async () => { fireEvent.focus(parentInput); });
    await act(async () => { fireEvent.click(screen.getByText(name)); });
  }

  it('offers only Enabled and Disabled for a root category, defaulting to Enabled', () => {
    render(<CategoryForm categories={categories} onSubmit={vi.fn()} onCancel={onCancel} />);
    expect(optionLabels()).toEqual(['Enabled', 'Disabled']);
    expect(autoSignSelect().value).toBe('true');
    expect(screen.queryByText(/Inherited from parent/)).not.toBeInTheDocument();
  });

  it('shows Inherit and the inherited state for a subcategory with no own setting', () => {
    render(
      <CategoryForm category={subcategory(null)} categories={categories} onSubmit={vi.fn()} onCancel={onCancel} />,
    );
    expect(optionLabels()).toEqual(['Inherit from parent', 'Enabled', 'Disabled']);
    expect(autoSignSelect().value).toBe('');
    expect(
      screen.getByText('Inherited from parent (Food): currently Disabled'),
    ).toBeInTheDocument();
  });

  it('shows an explicit Disabled without the inherited hint', () => {
    render(
      <CategoryForm category={subcategory(false, 'p2')} categories={categories} onSubmit={vi.fn()} onCancel={onCancel} />,
    );
    expect(autoSignSelect().value).toBe('false');
    expect(screen.queryByText(/Inherited from parent \(/)).not.toBeInTheDocument();
  });

  it('does not copy the parent setting when the parent changes', async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    render(
      <CategoryForm category={subcategory(null, 'p2')} categories={categories} onSubmit={onSubmit} onCancel={onCancel} />,
    );
    await pickParent('Food');
    // Food is explicitly off; the child still inherits rather than copying it.
    expect(autoSignSelect().value).toBe('');
    expect(
      screen.getByText('Inherited from parent (Food): currently Disabled'),
    ).toBeInTheDocument();
    await act(async () => { fireEvent.click(screen.getByText('Update Category')); });
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit.mock.calls[0][0]).toMatchObject({ parentId: 'p1', autoSign: null });
  });

  it('keeps an explicit Enabled when moved under a parent that is off', async () => {
    render(
      <CategoryForm category={subcategory(true, 'p2')} categories={categories} onSubmit={vi.fn()} onCancel={onCancel} />,
    );
    await pickParent('Food');
    expect(autoSignSelect().value).toBe('true');
  });

  it.each([
    ['false', false],
    ['true', true],
    ['', null],
  ] as const)('submits autoSign for option "%s" as %s', async (option, expected) => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    render(
      <CategoryForm category={subcategory(true)} categories={categories} onSubmit={onSubmit} onCancel={onCancel} />,
    );
    await act(async () => {
      fireEvent.change(autoSignSelect(), { target: { value: option } });
    });
    await act(async () => { fireEvent.click(screen.getByText('Update Category')); });
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit.mock.calls[0][0].autoSign).toBe(expected);
  });

  describe('the category type', () => {
    const typeSelect = () => screen.getByLabelText('Type') as HTMLSelectElement;

    it('offers Income, Expense and Transfer', () => {
      render(<CategoryForm categories={categories} onSubmit={vi.fn()} onCancel={onCancel} />);
      expect(Array.from(typeSelect().options).map((o) => o.value)).toEqual(['expense', 'income', 'transfer']);
    });

    it('submits the chosen type', async () => {
      const onSubmit = vi.fn().mockResolvedValue(undefined);
      render(<CategoryForm categories={categories} onSubmit={onSubmit} onCancel={onCancel} />);
      await act(async () => {
        fireEvent.change(typeSelect(), { target: { value: 'transfer' } });
      });
      await act(async () => { fireEvent.click(screen.getByText('Create Category')); });
      expect(onSubmit.mock.calls[0][0].type).toBe('transfer');
    });

    it('opens a Transfer category as one, and locks a child to its parent', () => {
      const transferParent = { id: 't1', name: 'Transfers', parentId: null, categoryType: 'transfer' };
      const child = { id: 't2', name: 'Brokerage', parentId: 't1', categoryType: 'transfer' } as any;
      render(
        <CategoryForm category={child} categories={[...categories, transferParent] as any[]} onSubmit={vi.fn()} onCancel={onCancel} />,
      );
      expect(typeSelect().value).toBe('transfer');
      expect(typeSelect()).toBeDisabled();
    });
  });

  describe('abbreviation, group, mark and tax', () => {
    const forms = [
      {
        id: 'f1', name: 'Schedule A', description: null, jurisdiction: null, externalRef: null,
        createdAt: '', categoryCount: 0,
        lines: [
          { id: 'l1', taxFormId: 'f1', lineNumber: '11', name: 'Charity', externalRef: null, createdAt: '', categoryCount: 0 },
        ],
      },
      {
        id: 'f2', name: 'T1 General', description: null, jurisdiction: null, externalRef: null,
        createdAt: '', categoryCount: 0,
        lines: [
          { id: 'l2', taxFormId: 'f2', lineNumber: '20800', name: 'RRSP', externalRef: null, createdAt: '', categoryCount: 0 },
        ],
      },
    ];
    const submitButton = () => screen.getByText('Update Category');
    const base = (extra: any = {}) =>
      ({ id: 'c1', name: 'Food', parentId: null, categoryType: 'expense' as const, description: '', ...extra }) as any;
    const lastSubmit = (fn: any) => fn.mock.calls[fn.mock.calls.length - 1][0];
    const taxLine = (
      taxFormId: string,
      taxFormLineId: string | null = null,
      taxFormCopy: string | null = null,
      requiredTagIds: string[] = [],
      // The treatment these tests' categories have, which each line carries
      // (issue #3047).
      taxTreatment: TaxTreatment | null = 'DEDUCTIBLE',
      taxPercentage: number | null = null,
    ) => ({
      taxFormId,
      taxFormLineId,
      taxFormCopy,
      requiredTagIds,
      taxTreatment,
      taxPercentage,
      payeeMode: 'any' as const,
      payeeIds: [] as string[],
    });
    const addTaxLine = async () => {
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Add a tax form line' })); });
    };

    beforeEach(() => {
      vi.mocked(taxFormsApi.getAll).mockResolvedValue(forms as any);
      vi.mocked(tagsApi.getAll).mockResolvedValue([
        { id: 't-family', name: 'Family' },
        { id: 't-kids', name: 'Kids' },
      ] as any);
      vi.mocked(payeesApi.getAll).mockResolvedValue([
        { id: 'p-clinic', name: 'Clinic' },
        { id: 'p-gym', name: 'Gym' },
      ] as any);
      vi.mocked(categoryGroupsApi.getAll).mockResolvedValue([] as any);
    });

    const renderEdit = async (category: any, cats: any[] = [category], onSubmit: any = vi.fn().mockResolvedValue(undefined)) => {
      await act(async () => {
        render(<CategoryForm category={category} categories={cats} onSubmit={onSubmit} onCancel={onCancel} />);
      });
      return onSubmit;
    };
    const markValues = () =>
      Array.from((screen.getByLabelText('Mark as (budgeting and trending)') as HTMLSelectElement).options).map((o) => o.value);

    it('offers marks that follow the category type and clears one that no longer fits', async () => {
      const onSubmit = await renderEdit(base({ budgetMark: 'NEED' }));
      expect(markValues()).toEqual(['', 'NEED', 'WANT', 'SAVING']);
      expect(screen.getByText('Necessary')).toBeInTheDocument();
      await act(async () => {
        fireEvent.change(screen.getByLabelText('Type'), { target: { value: 'income' } });
      });
      expect(markValues()).toEqual(['', 'REGULAR_INCOME', 'IRREGULAR_INCOME']);
      await act(async () => { fireEvent.click(submitButton()); });
      expect(lastSubmit(onSubmit).budgetMark).toBeNull();
    });

    it('greys out the tax fields on untick but keeps their values', async () => {
      const onSubmit = await renderEdit(
        base({ taxInclude: true, taxTreatment: 'DEDUCTIBLE', taxPercentage: 50, taxLines: [taxLine('f1', 'l1', '2')] }),
      );
      const treatment = screen.getByLabelText('Tax treatment') as HTMLSelectElement;
      expect(treatment).not.toBeDisabled();
      const include = screen.getByRole('switch', { name: 'Include on tax reports' });
      expect(include).toHaveAttribute('aria-checked', 'true');
      await act(async () => { fireEvent.click(include); });
      expect(include).toHaveAttribute('aria-checked', 'false');
      expect(treatment).toBeDisabled();
      expect(screen.getByLabelText('Form copy')).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Add a tax form line' })).toBeDisabled();
      await act(async () => { fireEvent.click(submitButton()); });
      expect(lastSubmit(onSubmit)).toMatchObject({
        taxInclude: false, taxTreatment: 'DEDUCTIBLE', taxPercentage: 50,
        taxLines: [taxLine('f1', 'l1', '2')],
      });
    });

    describe("each line's tax treatment (#3047)", () => {
      it('shows the treatment on each line, not on the category, and saves each', async () => {
        const onSubmit = await renderEdit(
          base({
            taxInclude: true,
            taxTreatment: 'DEDUCTIBLE',
            taxPercentage: 50,
            taxLines: [
              taxLine('f1', 'l1', null, [], 'DEDUCTIBLE', 30),
              // Holds no treatment of its own: follows the category's.
              taxLine('f2', null, null, [], null),
            ],
          }),
        );
        const treatments = screen.getAllByLabelText('Tax treatment') as HTMLSelectElement[];
        expect(treatments).toHaveLength(2);
        expect(treatments.map((select) => select.value)).toEqual(['DEDUCTIBLE', '']);
        expect(treatments[1].selectedOptions[0]).toHaveTextContent('Same as the category (Deductible 50%)');
        expect(
          (screen.getAllByLabelText('Percentage (%)') as HTMLInputElement[]).map((input) => input.value),
        ).toEqual(['30.00']);
        expect(screen.getByText(/Each tax form line has its own tax treatment/)).toBeInTheDocument();

        await act(async () => { fireEvent.change(treatments[1], { target: { value: 'INFORMATIONAL' } }); });
        expect(screen.getAllByLabelText('Percentage (%)')).toHaveLength(1);
        await act(async () => { fireEvent.click(submitButton()); });
        expect(lastSubmit(onSubmit).taxLines).toEqual([
          taxLine('f1', 'l1', null, [], 'DEDUCTIBLE', 30),
          taxLine('f2', null, null, [], 'INFORMATIONAL'),
        ]);
      });

      it('saves an unedited line that follows its category still following it', async () => {
        const onSubmit = await renderEdit(
          base({ taxInclude: true, taxTreatment: 'CREDIT', taxPercentage: 15, taxLines: [taxLine('f1', 'l1', null, [], null)] }),
        );
        await act(async () => { fireEvent.change(screen.getByLabelText('Description (optional)'), { target: { value: 'Renamed' } }); });
        await act(async () => { fireEvent.click(submitButton()); });
        expect(lastSubmit(onSubmit).taxLines).toEqual([taxLine('f1', 'l1', null, [], null)]);
      });

      it('names the percentage a following line claims under the category', async () => {
        await renderEdit(
          base({ taxInclude: true, taxTreatment: 'DEDUCTIBLE', taxPercentage: 50, taxLines: [taxLine('f1', 'l1', null, [], null)] }),
        );
        const [treatment] = screen.getAllByLabelText('Tax treatment') as HTMLSelectElement[];
        expect(treatment.selectedOptions[0]).toHaveTextContent('Same as the category (Deductible 50%)');
      });

      it("names the type's default on a following line of an included category with no treatment", async () => {
        await renderEdit(base({ taxInclude: true, taxTreatment: null, taxLines: [taxLine('f1', 'l1', null, [], null)] }));
        const [treatment] = screen.getAllByLabelText('Tax treatment') as HTMLSelectElement[];
        expect(treatment.selectedOptions[0]).toHaveTextContent('Same as the category (Deductible)');
      });

      it("names the category's treatment on a line's empty option, which the line then follows", async () => {
        const onSubmit = await renderEdit(
          base({
            taxInclude: true,
            taxTreatment: 'DEDUCTIBLE',
            taxPercentage: 50,
            taxLines: [taxLine('f1', 'l1', null, [], 'CREDIT')],
          }),
        );
        const [treatment] = screen.getAllByLabelText('Tax treatment') as HTMLSelectElement[];
        expect(treatment.options[0]).toHaveTextContent('Same as the category (Deductible 50%)');
        await act(async () => { fireEvent.change(treatment, { target: { value: '' } }); });
        await act(async () => { fireEvent.click(submitButton()); });
        expect(lastSubmit(onSubmit).taxLines).toEqual([taxLine('f1', 'l1', null, [], null)]);
      });

      it("starts a new line with the category's treatment and percentage", async () => {
        const onSubmit = await renderEdit(base({ taxInclude: true, taxTreatment: 'CREDIT', taxPercentage: 15 }));
        // On no line: the category's own treatment is shown.
        expect(screen.getAllByLabelText('Tax treatment')).toHaveLength(1);
        await addTaxLine();
        const treatments = screen.getAllByLabelText('Tax treatment') as HTMLSelectElement[];
        expect(treatments).toHaveLength(1);
        expect(treatments[0].value).toBe('CREDIT');
        await act(async () => { fireEvent.focus(screen.getByPlaceholderText('Search forms and lines, or type a new form')); });
        await act(async () => { fireEvent.click(screen.getByText('Schedule A')); });
        await act(async () => { fireEvent.click(submitButton()); });
        expect(lastSubmit(onSubmit)).toMatchObject({
          taxTreatment: 'CREDIT',
          taxPercentage: 15,
          taxLines: [taxLine('f1', null, null, [], 'CREDIT', 15)],
        });
      });

      it('clears a line treatment the new type does not take', async () => {
        const onSubmit = await renderEdit(
          base({ taxInclude: true, taxTreatment: 'DEDUCTIBLE', taxLines: [taxLine('f1', null, null, [], 'TAX_PAID')] }),
        );
        await act(async () => {
          fireEvent.change(screen.getByLabelText('Type'), { target: { value: 'income' } });
        });
        await act(async () => { fireEvent.click(submitButton()); });
        expect(lastSubmit(onSubmit).taxLines).toEqual([taxLine('f1', null, null, [], null)]);
      });
    });

    it('shows the percentage only for DEDUCTIBLE and CREDIT', async () => {
      await renderEdit(base({ taxInclude: true, taxTreatment: 'DEDUCTIBLE' }));
      const treatment = screen.getByLabelText('Tax treatment');
      expect(screen.getByLabelText('Percentage (%)')).toBeInTheDocument();
      await act(async () => { fireEvent.change(treatment, { target: { value: 'CREDIT' } }); });
      expect(screen.getByLabelText('Percentage (%)')).toBeInTheDocument();
      await act(async () => { fireEvent.change(treatment, { target: { value: 'TAX_PAID' } }); });
      expect(screen.queryByLabelText('Percentage (%)')).not.toBeInTheDocument();
    });

    it('lists only the chosen form\'s lines and clears the line when the form changes', async () => {
      const onSubmit = await renderEdit(
        base({ taxInclude: true, taxTreatment: 'DEDUCTIBLE', taxLines: [taxLine('f1', 'l1')] }),
      );
      const lineInput = screen.getByPlaceholderText('Search lines, or type a new line');
      await act(async () => { fireEvent.focus(lineInput); });
      expect(screen.getByText('11 Charity')).toBeInTheDocument();
      expect(screen.queryByText('20800 RRSP')).not.toBeInTheDocument();

      const formInput = screen.getByPlaceholderText('Search forms and lines, or type a new form');
      await act(async () => { fireEvent.focus(formInput); });
      await act(async () => { fireEvent.click(screen.getByText('T1 General')); });
      await act(async () => { fireEvent.click(submitButton()); });
      expect(lastSubmit(onSubmit)).toMatchObject({ taxLines: [taxLine('f2')] });
    });

    it('shows a row per stored line, adds and removes rows, and saves them in order', async () => {
      const onSubmit = await renderEdit(
        base({ taxInclude: true, taxTreatment: 'DEDUCTIBLE', taxLines: [taxLine('f1', 'l1'), taxLine('f2', 'l2', '2')] }),
      );
      expect(screen.getAllByTestId('category-tax-line')).toHaveLength(2);

      await addTaxLine();
      expect(screen.getAllByTestId('category-tax-line')).toHaveLength(3);
      const formInputs = screen.getAllByPlaceholderText('Search forms and lines, or type a new form');
      await act(async () => { fireEvent.focus(formInputs[2]); });
      await act(async () => { fireEvent.click(screen.getByText('Schedule A')); });

      await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Remove tax form line 1' })); });
      expect(screen.getAllByTestId('category-tax-line')).toHaveLength(2);

      await act(async () => { fireEvent.click(submitButton()); });
      expect(lastSubmit(onSubmit).taxLines).toEqual([taxLine('f2', 'l2', '2'), taxLine('f1')]);
    });

    it('round-trips the tags a line requires and saves one picked on its row (#3021)', async () => {
      const onSubmit = await renderEdit(
        base({
          taxInclude: true,
          taxTreatment: 'DEDUCTIBLE',
          taxLines: [taxLine('f1', 'l1', null, ['t-family']), taxLine('f2')],
        }),
      );
      await act(async () => { fireEvent.click(submitButton()); });
      expect(lastSubmit(onSubmit).taxLines).toEqual([taxLine('f1', 'l1', null, ['t-family']), taxLine('f2')]);

      // The second row's picker: nothing required yet, so it reads "Any transaction".
      const pickers = screen.getAllByText('Any transaction');
      await act(async () => { fireEvent.click(pickers[pickers.length - 1]); });
      await act(async () => { fireEvent.click(screen.getByRole('checkbox', { name: 'Kids' })); });
      await act(async () => { fireEvent.click(submitButton()); });
      expect(lastSubmit(onSubmit).taxLines).toEqual([
        taxLine('f1', 'l1', null, ['t-family']),
        taxLine('f2', null, null, ['t-kids']),
      ]);
    });

    it('round-trips the payees a line counts and saves one ticked on its row (#3044)', async () => {
      const excluding = { ...taxLine('f1', 'l1'), payeeMode: 'except' as const, payeeIds: ['p-gym'] };
      const onSubmit = await renderEdit(
        base({ taxInclude: true, taxTreatment: 'DEDUCTIBLE', taxLines: [excluding, taxLine('f2')] }),
      );
      await act(async () => { fireEvent.click(submitButton()); });
      expect(lastSubmit(onSubmit).taxLines).toEqual([excluding, taxLine('f2')]);
      // The first row's picker reads as the register's: all payees except one.
      expect(screen.getByText('All payees except 1')).toBeInTheDocument();

      // The second row's picker: no payee named, so it reads "Any payee".
      const pickers = screen.getAllByText('Any payee');
      await act(async () => { fireEvent.click(pickers[pickers.length - 1]); });
      await act(async () => { fireEvent.click(screen.getByRole('checkbox', { name: 'Clinic' })); });
      await act(async () => { fireEvent.click(submitButton()); });
      expect(lastSubmit(onSubmit).taxLines).toEqual([
        excluding,
        { ...taxLine('f2'), payeeMode: 'only', payeeIds: ['p-clinic'] },
      ]);
    });

    it('leaves a row with no form out of the save, and sends an empty list when every row is removed', async () => {
      const onSubmit = await renderEdit(base({ taxInclude: true, taxTreatment: 'DEDUCTIBLE', taxLines: [taxLine('f1')] }));
      await addTaxLine();
      await act(async () => { fireEvent.click(submitButton()); });
      expect(lastSubmit(onSubmit).taxLines).toEqual([taxLine('f1')]);

      await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Remove tax form line 2' })); });
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Remove tax form line 1' })); });
      await act(async () => { fireEvent.click(submitButton()); });
      expect(lastSubmit(onSubmit).taxLines).toEqual([]);
      expect(screen.getByText('Not on any tax form line yet.')).toBeInTheDocument();
    });

    it('puts a form created inline on its own row when a row above is removed while the create is in flight', async () => {
      let answer: (form: unknown) => void = () => {};
      vi.mocked(taxFormsApi.create).mockImplementation(
        () => new Promise((resolve) => { answer = resolve as (form: unknown) => void; }),
      );
      const onSubmit = await renderEdit(base({ taxInclude: true, taxTreatment: 'DEDUCTIBLE', taxLines: [taxLine('f1')] }));
      await addTaxLine();
      await addTaxLine();
      // Row 3 is on T1 General; the form is created from row 2.
      const third = screen.getAllByPlaceholderText('Search forms and lines, or type a new form')[2];
      await act(async () => { fireEvent.focus(third); });
      await act(async () => { fireEvent.click(screen.getByText('T1 General')); });
      const input = screen.getAllByPlaceholderText('Search forms and lines, or type a new form')[1];
      await act(async () => { fireEvent.focus(input); });
      await new Promise((r) => setTimeout(r, 150));
      await act(async () => { fireEvent.change(input, { target: { value: 'Form 9' } }); });
      await act(async () => { fireEvent.click(screen.getByText('Create "Form 9"')); });

      await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Remove tax form line 1' })); });
      await act(async () => { answer({ ...forms[0], id: 'f9', name: 'Form 9', lines: [] }); });

      await act(async () => { fireEvent.click(submitButton()); });
      // Not onto T1 General's row, which now holds the old index.
      expect(lastSubmit(onSubmit).taxLines).toEqual([taxLine('f9'), taxLine('f2')]);
    });

    it('finds a form by one of its line names', async () => {
      await renderEdit(base({ taxInclude: true }));
      await addTaxLine();
      const formInput = screen.getByPlaceholderText('Search forms and lines, or type a new form');
      await act(async () => { fireEvent.focus(formInput); });
      await new Promise((r) => setTimeout(r, 150));
      await act(async () => { fireEvent.change(formInput, { target: { value: 'RRSP' } }); });
      expect(screen.getByText('T1 General')).toBeInTheDocument();
      expect(screen.queryByText('Schedule A')).not.toBeInTheDocument();
    });

    it('creates a group, a form and a line inline', async () => {
      vi.mocked(categoryGroupsApi.create).mockResolvedValue({ id: 'g9', name: 'Home', description: null, createdAt: '', categoryCount: 0, customReportCount: 0 });
      vi.mocked(taxFormsApi.create).mockResolvedValue({ ...forms[0], id: 'f9', name: 'Form 9', lines: [] } as any);
      vi.mocked(taxFormsApi.createLine).mockResolvedValue({ id: 'l9', taxFormId: 'f9', lineNumber: null, name: 'Line 9', externalRef: null, createdAt: '', categoryCount: 0, retirementKindCount: 0 });
      const onSubmit = await renderEdit(base({ taxInclude: true, taxTreatment: 'DEDUCTIBLE' }));
      await addTaxLine();

      const create = async (placeholder: string, text: string) => {
        const input = screen.getByPlaceholderText(placeholder);
        await act(async () => { fireEvent.focus(input); });
        await new Promise((r) => setTimeout(r, 150));
        await act(async () => { fireEvent.change(input, { target: { value: text } }); });
        await act(async () => { fireEvent.click(screen.getByText(`Create "${text}"`)); });
      };
      // A typed group is created from the Create row at once, as a payee is.
      await create('No group', 'Home');
      expect(screen.queryByRole('dialog', { name: 'New category group' })).not.toBeInTheDocument();
      await create('Search forms and lines, or type a new form', 'Form 9');
      await create('Search lines, or type a new line', 'Line 9');

      expect(categoryGroupsApi.create).toHaveBeenCalledWith({ name: 'Home' });
      expect(taxFormsApi.create).toHaveBeenCalledWith({ name: 'Form 9' });
      expect(taxFormsApi.createLine).toHaveBeenCalledWith('f9', { name: 'Line 9' });
      await act(async () => { fireEvent.click(submitButton()); });
      expect(lastSubmit(onSubmit)).toMatchObject({ categoryGroupId: 'g9', taxLines: [taxLine('f9', 'l9')] });
    });

    it('shows the inherited group and mark when the parent has them', async () => {
      const parent = base({ id: 'p1', name: 'Home', effectiveCategoryGroupName: 'Housing', effectiveBudgetMark: 'NEED' });
      const child = base({ id: 'c2', name: 'Rent', parentId: 'p1' });
      await renderEdit(child, [parent, child]);
      expect(screen.getByText('Inherited from parent: Housing')).toBeInTheDocument();
      const mark = screen.getByLabelText('Mark as (budgeting and trending)') as HTMLSelectElement;
      expect(mark.value).toBe('');
      expect(mark.selectedOptions[0].textContent).toBe('Necessary (inherited from parent)');
      expect(screen.getByText('Inherited from Home. Choose another mark to override it.')).toBeInTheDocument();
      await act(async () => { fireEvent.change(mark, { target: { value: 'WANT' } }); });
      expect(
        screen.getByText('Choose "Necessary (inherited from parent)" to use the mark of Home again.'),
      ).toBeInTheDocument();
    });

    it('keeps the plain inherit option when the parent has no mark', async () => {
      const parent = base({ id: 'p1', name: 'Home' });
      const child = base({ id: 'c2', name: 'Rent', parentId: 'p1' });
      await renderEdit(child, [parent, child]);
      const mark = screen.getByLabelText('Mark as (budgeting and trending)') as HTMLSelectElement;
      expect(mark.selectedOptions[0].textContent).toBe('Inherit from parent');
      expect(screen.queryByText(/Choose another mark/)).not.toBeInTheDocument();
    });

    it('offers "apply to subcategories" only on a parent and sends the flag', async () => {
      const parent = base({ id: 'p1', name: 'Home', taxInclude: true });
      const kids = [base({ id: 'k1', name: 'Rent', parentId: 'p1' }), base({ id: 'k2', name: 'Fix', parentId: 'p1' })];
      const onSubmit = vi.fn().mockResolvedValue({ taxAppliedToDescendants: { changed: 2, skippedCategoryIds: [] } });
      await renderEdit(parent, [parent, ...kids], onSubmit);
      const apply = screen.getByRole('switch', { name: 'Apply to 2 subcategories' });
      expect(apply).toHaveAttribute('aria-checked', 'false');
      await act(async () => { fireEvent.click(apply); });
      expect(apply).toHaveAttribute('aria-checked', 'true');
      await act(async () => { fireEvent.click(submitButton()); });
      expect(lastSubmit(onSubmit).applyTaxToDescendants).toBe(true);
      expect(toast.success).toHaveBeenCalledWith('Tax settings applied to 2 subcategories');
    });

    it('hides "apply to subcategories" without children and omits the flag', async () => {
      const onSubmit = await renderEdit(base());
      expect(screen.queryByLabelText(/Apply to/)).not.toBeInTheDocument();
      await act(async () => { fireEvent.click(submitButton()); });
      expect(lastSubmit(onSubmit)).not.toHaveProperty('applyTaxToDescendants');
    });

    it('shows a duplicate abbreviation refusal on the field', async () => {
      const conflict = Object.assign(new Error('conflict'), {
        response: { status: 409, data: { message: 'The abbreviation "gr" is already used by Groceries', errorCode: 'CATEGORY_ABBREVIATION_TAKEN' } },
      });
      const onSubmit = vi.fn().mockRejectedValue(conflict);
      await renderEdit(base({ abbreviation: 'gr' }), [base()], onSubmit);
      await act(async () => { fireEvent.click(submitButton()); });
      expect(await screen.findByText('The abbreviation "gr" is already used by Groceries')).toBeInTheDocument();
    });

    it('keeps a subcategory\'s stored mark and treatment when its type differs from its parent\'s', async () => {
      const parent = base({ id: 'p1', name: 'Pay', categoryType: 'income' });
      const child = base({
        id: 'c2', name: 'Brokerage', parentId: 'p1', categoryType: 'transfer',
        budgetMark: 'SAVING', taxInclude: true, taxTreatment: 'DEDUCTIBLE',
      });
      const onDirtyChange = vi.fn();
      const onSubmit = vi.fn().mockResolvedValue(undefined);
      await act(async () => {
        render(
          <CategoryForm category={child} categories={[parent, child]} onSubmit={onSubmit} onCancel={onCancel} onDirtyChange={onDirtyChange} />,
        );
      });
      expect(onDirtyChange).not.toHaveBeenCalledWith(true);
      await act(async () => { fireEvent.click(submitButton()); });
      expect(lastSubmit(onSubmit)).toMatchObject({ type: 'transfer', budgetMark: 'SAVING', taxTreatment: 'DEDUCTIBLE' });
    });

    it('names skipped subcategories and cleared values after a save', async () => {
      const parent = base({ id: 'p1', name: 'Home', taxInclude: true });
      const kid = base({ id: 'k1', name: 'Rent', parentId: 'p1' });
      const onSubmit = vi.fn().mockResolvedValue({
        taxAppliedToDescendants: { changed: 1, skippedCategoryIds: ['k1'] },
        clearedValues: [
          { categoryId: 'k1', name: 'Rent', field: 'budgetMark', previous: 'NEED' },
          { categoryId: 'k1', name: 'Rent', field: 'taxLineTreatment', previous: 'DEDUCTIBLE' },
        ],
      });
      await renderEdit(parent, [parent, kid], onSubmit);
      await act(async () => { fireEvent.click(submitButton()); });
      expect(toast).toHaveBeenCalledWith('Not changed: its type does not fit the tax treatment: Rent');
      expect(toast).toHaveBeenCalledWith(
        'Cleared because they no longer fit the type: Rent (mark), Rent (tax treatment on its tax form lines)',
      );
    });

    it('matches the abbreviation refusal without reading the message text', async () => {
      const conflict = Object.assign(new Error('conflict'), {
        response: { status: 409, data: { message: 'L\u2019abr\u00e9viation \u00ab gr \u00bb est d\u00e9j\u00e0 utilis\u00e9e', errorCode: 'CATEGORY_ABBREVIATION_TAKEN' } },
      });
      await renderEdit(base({ abbreviation: 'gr' }), [base()], vi.fn().mockRejectedValue(conflict));
      await act(async () => { fireEvent.click(submitButton()); });
      expect(await screen.findByText(/est d\u00e9j\u00e0 utilis\u00e9e/)).toBeInTheDocument();
    });
  });
});
