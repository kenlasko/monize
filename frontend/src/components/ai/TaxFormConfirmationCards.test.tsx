import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@/test/render';
import { TransactionConfirmationCard } from './TransactionConfirmationCard';
import { BulkConfirmationCard } from './BulkConfirmationCard';
import { aiActionCardKind } from '@/lib/ai-action-card';
import type { PendingAction } from '@/types/ai';

function makeAction(overrides: Partial<PendingAction>): PendingAction {
  return {
    actionId: 'a1',
    type: 'create_tax_form',
    status: 'pending',
    expiresAt: Date.now() + 60_000,
    signature: 'sig',
    descriptor: { type: 'create_tax_form' },
    preview: {},
    ...overrides,
  };
}

const single = (action: PendingAction) =>
  render(<TransactionConfirmationCard action={action} onConfirm={vi.fn()} onCancel={vi.fn()} />);

describe('tax form confirmation cards', () => {
  it('renders every tax form type on the single card', () => {
    for (const type of [
      'create_tax_form',
      'update_tax_form',
      'delete_tax_form',
      'create_tax_form_line',
      'update_tax_form_line',
      'delete_tax_form_line',
    ]) {
      expect(aiActionCardKind(type)).toBe('single');
    }
  });

  it('shows a new form with its lines and links to the tax forms page once created', () => {
    single(
      makeAction({
        status: 'confirmed',
        preview: {
          name: 'Schedule A',
          taxFormDescription: null,
          taxFormJurisdiction: 'US',
          taxFormLines: ['1 Medical', 'Gifts'],
        },
      }),
    );
    expect(screen.getByText('Create this tax form?')).toBeInTheDocument();
    expect(screen.getByText('Schedule A')).toBeInTheDocument();
    expect(screen.getByText('US')).toBeInTheDocument();
    expect(screen.getByText(/1 Medical\s+Gifts/)).toBeInTheDocument();
    expect(screen.getByText('Tax form created')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'View tax forms' })).toHaveAttribute(
      'href',
      '/taxes/forms',
    );
  });

  it('shows a rename beside the current name and only the fields the edit sets', () => {
    single(
      makeAction({
        type: 'update_tax_form',
        descriptor: { type: 'update_tax_form' },
        preview: { name: 'T1 General', previousName: 'T1', taxFormDescription: null },
      }),
    );
    expect(screen.getByText('Edit this tax form?')).toBeInTheDocument();
    expect(screen.getByText('Current name')).toBeInTheDocument();
    expect(screen.getByText('New name')).toBeInTheDocument();
    expect(screen.getByText('Description')).toBeInTheDocument();
    expect(screen.queryByText('Jurisdiction')).toBeNull();
  });

  it('says what a form deletion takes with it, with no link once deleted', () => {
    single(
      makeAction({
        type: 'delete_tax_form',
        status: 'confirmed',
        descriptor: { type: 'delete_tax_form' },
        preview: { name: 'T1', taxFormLineCount: 3, taxFormCategoryCount: 1 },
      }),
    );
    expect(screen.getByText('3 lines')).toBeInTheDocument();
    expect(screen.getByText('1 category')).toBeInTheDocument();
    // No retirement plan kind uses it: the card does not mention them.
    expect(screen.queryByText(/Retirement plan/)).toBeNull();
    expect(screen.getByText('Tax form deleted')).toBeInTheDocument();
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('names the retirement plan contribution kinds a deletion clears', () => {
    single(
      makeAction({
        type: 'delete_tax_form',
        descriptor: { type: 'delete_tax_form' },
        preview: {
          name: 'T1',
          taxFormLineCount: 1,
          taxFormCategoryCount: 0,
          taxFormRetirementKindCount: 2,
        },
      }),
    );
    expect(screen.getByText('None')).toBeInTheDocument();
    expect(screen.getByText('Retirement plan contribution kinds that lose it')).toBeInTheDocument();
    expect(screen.getByText('2 kinds')).toBeInTheDocument();
  });

  it('names the form of a line and shows a cleared number as none', () => {
    single(
      makeAction({
        type: 'update_tax_form_line',
        descriptor: { type: 'update_tax_form_line' },
        preview: {
          name: 'Medical',
          taxFormName: 'T1',
          taxLineNumber: null,
          previousTaxLineNumber: '33099',
        },
      }),
    );
    expect(screen.getByText('Edit this tax form line?')).toBeInTheDocument();
    expect(screen.getByText('Tax form')).toBeInTheDocument();
    expect(screen.getByText('T1')).toBeInTheDocument();
    expect(screen.getByText('Current line number')).toBeInTheDocument();
    expect(screen.getByText('33099')).toBeInTheDocument();
  });

  it('titles and describes a batch of line deletions on the bulk card', () => {
    render(
      <BulkConfirmationCard
        action={makeAction({
          type: 'batch_actions',
          descriptor: { type: 'batch_actions', operation: 'delete_tax_form_line' },
          preview: {
            rows: [
              {
                status: 'ok',
                name: 'Medical',
                taxFormName: 'T1',
                taxLineNumber: '33099',
                taxFormCategoryCount: 2,
              },
            ],
          },
        })}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(screen.getByText('Delete these tax form lines?')).toBeInTheDocument();
    expect(
      screen.getByText(
        'Tax form: T1 · Line number: 33099 · Categories that lose it: 2 categories',
      ),
    ).toBeInTheDocument();
  });

  it('reports a batch of new forms with the count and a link to the tax forms page', () => {
    render(
      <BulkConfirmationCard
        action={makeAction({
          type: 'batch_actions',
          status: 'confirmed',
          resultCount: 2,
          descriptor: { type: 'batch_actions', operation: 'create_tax_form' },
          preview: {
            rows: [
              { status: 'ok', name: 'A', taxFormLines: ['1 X', '2 Y'] },
              { status: 'ok', name: 'B' },
            ],
          },
        })}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(screen.getByText('2 tax forms created')).toBeInTheDocument();
    expect(screen.getByText('Lines: 1 X, 2 Y')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'View tax forms' })).toHaveAttribute(
      'href',
      '/taxes/forms',
    );
  });
});
