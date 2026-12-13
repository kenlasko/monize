import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@/test/render';
import { TransactionConfirmationCard } from './TransactionConfirmationCard';
import { BulkConfirmationCard } from './BulkConfirmationCard';
import { aiActionCardKind } from '@/lib/ai-action-card';
import type { PendingAction } from '@/types/ai';

function makeAction(overrides: Partial<PendingAction>): PendingAction {
  return {
    actionId: 'a1',
    type: 'create_category',
    status: 'pending',
    expiresAt: Date.now() + 60_000,
    signature: 'sig',
    descriptor: { type: 'create_category' },
    preview: {},
    ...overrides,
  };
}

const single = (action: PendingAction) =>
  render(<TransactionConfirmationCard action={action} onConfirm={vi.fn()} onCancel={vi.fn()} />);

describe('category confirmation cards', () => {
  it('renders every category type on the single card', () => {
    for (const type of ['create_category', 'update_category', 'delete_category']) {
      expect(aiActionCardKind(type)).toBe('single');
    }
  });

  it('shows a new subcategory with its group, mark, tax settings and lines, linking to it once created', () => {
    single(
      makeAction({
        status: 'confirmed',
        resultId: 'c1',
        preview: {
          name: 'Internet',
          categoryParent: 'Bills',
          categoryType: 'expense',
          categoryGroup: 'Essentials',
          categoryBudgetMark: 'NEED',
          categoryAbbreviation: 'NET',
          categoryTaxInclude: true,
          categoryTaxTreatment: 'DEDUCTIBLE',
          categoryTaxPercentage: 50,
          categoryTaxLines: [
            { form: 'T2125', line: '8220 Internet', copy: '2' },
            { form: 'T1', line: null, copy: null },
          ],
        },
      }),
    );
    expect(screen.getByText('Create this category?')).toBeInTheDocument();
    expect(screen.getByText('Internet')).toBeInTheDocument();
    expect(screen.getByText('Parent category')).toBeInTheDocument();
    expect(screen.getByText('Bills')).toBeInTheDocument();
    expect(screen.getByText('Expense')).toBeInTheDocument();
    expect(screen.getByText('Essentials')).toBeInTheDocument();
    expect(screen.getByText('Necessary')).toBeInTheDocument();
    expect(screen.getByText('NET')).toBeInTheDocument();
    expect(screen.getByText('Deductible')).toBeInTheDocument();
    expect(screen.getByText(/T2125: 8220 Internet \(copy 2\)\s+T1/)).toBeInTheDocument();
    expect(screen.getByText('Category created')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'View categories' })).toHaveAttribute(
      'href',
      '/categories?highlight=c1',
    );
  });

  it('shows a move, a rename and the lines an edit adds and removes, and nothing it leaves alone', () => {
    single(
      makeAction({
        type: 'update_category',
        descriptor: { type: 'update_category' },
        preview: {
          name: 'Phone',
          previousName: 'Bills: Cell Phone',
          categoryParent: null,
          previousCategoryParent: 'Bills',
          categoryGroup: null,
          categoryBudgetMark: null,
          addedCategoryTaxLines: [{ form: 'T1', line: '33099 Medical', copy: null }],
          removedCategoryTaxLines: [{ form: 'T1', line: null, copy: null }],
          categoryTaxLines: [{ form: 'T1', line: '33099 Medical', copy: null }],
          categoryTaxToDescendants: true,
        },
      }),
    );
    expect(screen.getByText('Edit this category?')).toBeInTheDocument();
    expect(screen.getByText('Current name')).toBeInTheDocument();
    expect(screen.getByText('Bills: Cell Phone')).toBeInTheDocument();
    expect(screen.getByText('Current parent category')).toBeInTheDocument();
    expect(screen.getByText('None (top level)')).toBeInTheDocument();
    // Now top-level, a cleared group and mark take nothing from a parent.
    expect(screen.getByText('No group')).toBeInTheDocument();
    expect(screen.getByText('Not marked')).toBeInTheDocument();
    expect(screen.queryByText('Inherit from parent')).toBeNull();
    expect(screen.getByText('Tax form lines added')).toBeInTheDocument();
    expect(screen.getByText('Tax form lines removed')).toBeInTheDocument();
    expect(screen.getByText('Get the same tax settings')).toBeInTheDocument();
    expect(screen.queryByText('Abbreviation (optional)')).toBeNull();
    expect(screen.queryByText('Tax treatment')).toBeNull();
  });

  it('says how many subcategories a type change re-types, and shows a cleared group as the parent one', () => {
    single(
      makeAction({
        type: 'update_category',
        descriptor: { type: 'update_category' },
        preview: {
          name: 'Bills',
          categoryType: 'income',
          previousCategoryType: 'expense',
          categorySubtreeRetyped: 2,
          categoryGroup: null,
          categoryGroupInherited: true,
        },
      }),
    );
    expect(screen.getByText('Current type')).toBeInTheDocument();
    expect(screen.getByText('Income')).toBeInTheDocument();
    expect(
      screen.getByText(/^2 subcategories take the same type; a mark or tax treatment/),
    ).toBeInTheDocument();
    expect(screen.getByText('Inherit from parent')).toBeInTheDocument();
    expect(screen.queryByText('No group')).toBeNull();
  });

  it('shows a cleared mark on a subcategory as the parent one', () => {
    single(
      makeAction({
        type: 'update_category',
        descriptor: { type: 'update_category' },
        preview: {
          name: 'Bills: Phone',
          categoryBudgetMark: null,
          categoryBudgetMarkInherited: true,
        },
      }),
    );
    expect(screen.getByText('Mark as (budgeting and trending)')).toBeInTheDocument();
    expect(screen.getByText('Inherit from parent')).toBeInTheDocument();
    expect(screen.queryByText('Not marked')).toBeNull();
  });

  it('says where a deleted category records go, with no link once deleted', () => {
    single(
      makeAction({
        type: 'delete_category',
        status: 'confirmed',
        descriptor: { type: 'delete_category' },
        preview: { name: 'Medical', categoryUsageCount: 3, categoryReassignTo: null },
      }),
    );
    expect(screen.getByText('Delete this category?')).toBeInTheDocument();
    expect(screen.getByText('3 records')).toBeInTheDocument();
    expect(screen.getByText('Uncategorized')).toBeInTheDocument();
    expect(screen.getByText('Category deleted')).toBeInTheDocument();
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('titles and describes a batch of category edits on the bulk card', () => {
    render(
      <BulkConfirmationCard
        action={makeAction({
          type: 'batch_actions',
          descriptor: { type: 'batch_actions', operation: 'update_category' },
          preview: {
            rows: [
              {
                status: 'ok',
                name: 'Medical',
                categoryAbbreviation: 'MED',
                categoryTaxPercentage: 25,
              },
            ],
          },
        })}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(screen.getByText('Edit these categories?')).toBeInTheDocument();
    expect(
      screen.getByText(/^Abbreviation \(optional\): MED · Percentage \(%\): 25/),
    ).toBeInTheDocument();
  });

  it('reports a batch of deletions with the count and a link to the categories page', () => {
    render(
      <BulkConfirmationCard
        action={makeAction({
          type: 'batch_actions',
          status: 'confirmed',
          resultCount: 2,
          descriptor: { type: 'batch_actions', operation: 'delete_category' },
          preview: {
            rows: [
              { status: 'ok', name: 'A', categoryUsageCount: 0 },
              { status: 'ok', name: 'B', categoryUsageCount: 0 },
            ],
          },
        })}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(screen.getByText('2 categories deleted')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'View categories' })).toHaveAttribute(
      'href',
      '/categories',
    );
  });
});
