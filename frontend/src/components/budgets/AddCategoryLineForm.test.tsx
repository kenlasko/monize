import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@/test/render';
import { AddCategoryLineForm } from './AddCategoryLineForm';
import type { Category } from '@/types/category';

function makeCategory(overrides: Partial<Category> & { id: string; name: string }): Category {
  return {
    userId: 'user-1',
    parentId: null,
    parent: null,
    children: [],
    description: null,
    icon: null,
    color: null,
    effectiveColor: null,
    effectiveIcon: null,
    autoSign: null,
    effectiveAutoSign: true,
    categoryType: 'expense',
    isSystem: false,
    createdAt: '2026-01-01T00:00:00Z',
    ...overrides,
  } as Category;
}

const CATEGORIES = [
  makeCategory({ id: 'gifts', name: 'Gifts and Donations' }),
  makeCategory({ id: 'charity', name: 'Charity', parentId: 'gifts' }),
  makeCategory({ id: 'groceries', name: 'Groceries' }),
  makeCategory({ id: 'salary', name: 'Salary', categoryType: 'income' }),
];

function renderForm(onSave = vi.fn().mockResolvedValue(undefined), lined: string[] = []) {
  render(
    <AddCategoryLineForm
      categories={CATEGORIES}
      linedCategoryIds={new Set(lined)}
      currencyCode="CAD"
      onSave={onSave}
      onCancel={vi.fn()}
    />,
  );
  return onSave;
}

async function pick(label: string) {
  const input = screen.getByRole('textbox', { name: 'Category' });
  fireEvent.focus(input);
  // The combobox ignores a change straight after it opens.
  await new Promise((r) => setTimeout(r, 150));
  fireEvent.change(input, { target: { value: label.slice(0, 4) } });
  fireEvent.click(await screen.findByText(label));
}

describe('AddCategoryLineForm (issue #2910)', () => {
  it('offers a parent category with the switch, and sends it on', async () => {
    const onSave = renderForm();

    expect(screen.queryByRole('switch', { name: 'Include subcategories' })).not.toBeInTheDocument();
    await pick('Gifts and Donations');
    fireEvent.click(screen.getByRole('switch', { name: 'Include subcategories' }));
    fireEvent.change(screen.getByLabelText('Planned Amount'), { target: { value: '300' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));

    await waitFor(() => {
      expect(onSave).toHaveBeenCalledWith({
        categoryId: 'gifts',
        amount: 300,
        isIncome: false,
        includeSubcategories: true,
      });
    });
  });

  it('offers no switch for a category without subcategories', async () => {
    const onSave = renderForm();

    await pick('Groceries');
    expect(screen.queryByRole('switch', { name: 'Include subcategories' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));

    await waitFor(() => {
      expect(onSave).toHaveBeenCalledWith(
        expect.objectContaining({ categoryId: 'groceries', includeSubcategories: false }),
      );
    });
  });

  it('makes an income line for an Income category', async () => {
    const onSave = renderForm();

    await pick('Salary');
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));

    await waitFor(() => {
      expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ categoryId: 'salary', isIncome: true }));
    });
  });

  it('does not offer a category the budget already has a line on', async () => {
    renderForm(undefined, ['groceries']);

    const input = screen.getByRole('textbox', { name: 'Category' });
    fireEvent.focus(input);
    await new Promise((r) => setTimeout(r, 150));
    fireEvent.change(input, { target: { value: 'Groc' } });
    await waitFor(() => expect(screen.queryByText('Groceries')).not.toBeInTheDocument());
  });

  it('takes an expense line of an income-linked budget as a percent of income', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(
      <AddCategoryLineForm
        categories={CATEGORIES}
        linedCategoryIds={new Set()}
        currencyCode="CAD"
        incomeLinked
        onSave={onSave}
        onCancel={vi.fn()}
      />,
    );

    await pick('Groceries');
    expect(screen.queryByLabelText('Planned Amount')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Percent of Income'), { target: { value: '15' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));

    await waitFor(() => {
      expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ categoryId: 'groceries', amount: 15 }));
    });
  });

  it('keeps an income line of an income-linked budget an amount', async () => {
    render(
      <AddCategoryLineForm
        categories={CATEGORIES}
        linedCategoryIds={new Set()}
        currencyCode="CAD"
        incomeLinked
        onSave={vi.fn()}
        onCancel={vi.fn()}
      />,
    );

    await pick('Salary');
    expect(screen.getByLabelText('Planned Amount')).toBeInTheDocument();
  });

  it('refuses to add without a category', async () => {
    const onSave = renderForm();

    fireEvent.click(screen.getByRole('button', { name: 'Add' }));

    expect(await screen.findByText('Choose the category to budget')).toBeInTheDocument();
    expect(onSave).not.toHaveBeenCalled();
  });

  it('says a Pay Period budget amount is per pay period (#2710 M-14)', () => {
    render(
      <AddCategoryLineForm
        categories={CATEGORIES}
        linedCategoryIds={new Set()}
        currencyCode="CAD"
        budgetType="PAY_PERIOD"
        onSave={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(
      screen.getByText('Per pay period. Each month plans the pay periods in a year divided by twelve.'),
    ).toBeInTheDocument();
  });
});
