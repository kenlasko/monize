import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@/test/render';
import { TaxFormsManager } from './TaxFormsManager';

const api = vi.hoisted(() => ({
  getAll: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  delete: vi.fn(),
  createLine: vi.fn(),
  updateLine: vi.fn(),
  deleteLine: vi.fn(),
}));
const categories = vi.hoisted(() => ({ getAll: vi.fn(), getById: vi.fn(), update: vi.fn() }));
const tags = vi.hoisted(() => ({ getAll: vi.fn() }));

vi.mock('@/lib/tax-forms', () => ({ taxFormsApi: api }));
vi.mock('@/lib/categories', () => ({ categoriesApi: categories }));
vi.mock('@/lib/tags', () => ({ tagsApi: tags }));
vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ error: vi.fn(), info: vi.fn(), warn: vi.fn(), debug: vi.fn() }),
}));

const line = (id: string, name: string, categoryCount: number, lineNumber: string | null = null) => ({
  id,
  taxFormId: 'f1',
  lineNumber,
  name,
  externalRef: null,
  createdAt: '2026-01-01T00:00:00Z',
  categoryCount,
});
const form = (id: string, name: string, categoryCount: number, lines = [] as ReturnType<typeof line>[]) => ({
  id,
  name,
  description: null,
  jurisdiction: null,
  externalRef: null,
  createdAt: '2026-01-01T00:00:00Z',
  categoryCount,
  lines,
});

const cat = (id: string, name: string, extra = {}) => ({
  id,
  name,
  parentId: null,
  categoryType: 'expense',
  taxInclude: false,
  ...extra,
});

describe('TaxFormsManager', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    categories.getAll.mockResolvedValue([]);
    tags.getAll.mockResolvedValue([
      { id: 't-family', name: 'Family' },
      { id: 't-kids', name: 'Kids' },
    ]);
    api.getAll.mockResolvedValue([
      form('f1', 'T1', 0, [line('l1', 'Medical expenses', 3, '33099'), line('l2', 'Rent', 0)]),
      form('f2', 'Schedule A', 4),
    ]);
  });

  const open = async () => {
    render(<TaxFormsManager />);
    await screen.findByText('T1');
  };

  it('shows forms with category counts and the selected form lines', async () => {
    await open();
    expect(screen.getByText('4 categories')).toBeInTheDocument();
    expect(screen.getByText('Select a form to see its lines.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show lines of T1' }));
    expect(await screen.findByText('Medical expenses')).toBeInTheDocument();
    expect(screen.getByText('33099')).toBeInTheDocument();
    expect(screen.getByText('3 categories')).toBeInTheDocument();
  });

  it('creates and renames a form', async () => {
    api.create.mockResolvedValue(form('f3', 'Form 3', 0));
    await open();
    fireEvent.change(screen.getByLabelText('New form name'), { target: { value: 'Form 3' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add form' }));
    await waitFor(() => expect(api.create).toHaveBeenCalledWith({ name: 'Form 3' }));
    await waitFor(() => expect(api.getAll).toHaveBeenCalledTimes(2));

    fireEvent.click(screen.getByRole('button', { name: 'Rename T1' }));
    fireEvent.change(screen.getByLabelText('Form name'), { target: { value: 'T1 General' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.update).toHaveBeenCalledWith('f1', { name: 'T1 General' }));

    // Schedule A is in use (4 categories), so the delete clears references.
    fireEvent.click(screen.getByRole('button', { name: 'Delete Schedule A' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete form' }));
    await waitFor(() => expect(api.delete).toHaveBeenCalledWith('f2', true));
  });

  it('deletes a form nothing uses without clearReferences', async () => {
    api.getAll.mockResolvedValue([form('f9', 'Empty', 0)]);
    render(<TaxFormsManager />);
    await screen.findByText('Empty');
    fireEvent.click(screen.getByRole('button', { name: 'Delete Empty' }));
    expect(screen.getByText('This also deletes its lines.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Delete form' }));
    await waitFor(() => expect(api.delete).toHaveBeenCalledWith('f9', false));
  });

  it('names the count and sends clearReferences when a form in use is deleted', async () => {
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Delete Schedule A' }));
    expect(screen.getByText(/4 categories use this form or its lines/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Delete form' }));
    await waitFor(() => expect(api.delete).toHaveBeenCalledWith('f2', true));
  });

  it('creates and edits a line, and deletes one in use with clearReferences', async () => {
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Show lines of T1' }));
    await screen.findByText('Medical expenses');

    fireEvent.change(screen.getByLabelText('Line number'), { target: { value: '10400' } });
    fireEvent.change(screen.getByLabelText('Line name'), { target: { value: 'Other income' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add line' }));
    await waitFor(() =>
      expect(api.createLine).toHaveBeenCalledWith('f1', { name: 'Other income', lineNumber: '10400' }),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Edit line Rent' }));
    const row = screen.getByLabelText('Line name', { selector: 'input[value="Rent"]' }).closest('form')!;
    fireEvent.change(within(row).getByLabelText('Line name'), { target: { value: 'Rent paid' } });
    fireEvent.click(within(row).getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(api.updateLine).toHaveBeenCalledWith('f1', 'l2', { name: 'Rent paid', lineNumber: null }),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Delete Medical expenses' }));
    expect(screen.getByText(/3 categories use this line/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Delete line' }));
    await waitFor(() => expect(api.deleteLine).toHaveBeenCalledWith('f1', 'l1', true));
  });

  it('deletes an unused line without clearReferences', async () => {
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Show lines of T1' }));
    await screen.findByText('Rent');
    fireEvent.click(screen.getByRole('button', { name: 'Delete Rent' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete line' }));
    await waitFor(() => expect(api.deleteLine).toHaveBeenCalledWith('f1', 'l2', false));
  });

  it('suggests tax categories and includes only the ticked ones', async () => {
    categories.getAll.mockResolvedValue([
      cat('c1', 'Medical'),
      cat('c2', 'Donations'),
      cat('c3', 'Groceries'),
      cat('c4', 'Dental', { taxInclude: true }),
    ]);
    categories.update.mockResolvedValue({});
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Suggest tax categories' }));
    const medical = await screen.findByRole('checkbox', { name: 'Include Medical on tax reports' });
    const donations = screen.getByRole('checkbox', { name: 'Include Donations on tax reports' });
    expect(medical).not.toBeChecked();
    expect(donations).not.toBeChecked();
    expect(screen.queryByText('Groceries')).not.toBeInTheDocument();
    expect(screen.queryByText('Dental')).not.toBeInTheDocument();

    fireEvent.click(donations);
    fireEvent.click(screen.getByRole('button', { name: 'Include 1 category' }));
    await waitFor(() => expect(categories.update).toHaveBeenCalledTimes(1));
    expect(categories.update).toHaveBeenCalledWith('c2', { taxInclude: true });
    await waitFor(() => expect(api.getAll).toHaveBeenCalledTimes(2));
  });

  describe('the tags each category requires on a line (#3021)', () => {
    const link = (taxFormLineId: string | null, requiredTagIds: string[] = [], taxFormCopy: string | null = null) => ({
      taxFormId: 'f1',
      taxFormLineId,
      taxFormCopy,
      requiredTagIds,
    });
    const medicalLinks = [link('l1', ['t-family']), link(null)];
    const medical = cat('c-med', 'Medical', { taxLines: medicalLinks });

    beforeEach(() => {
      categories.getAll.mockResolvedValue([medical, cat('c-rent', 'Rent', { taxLines: [link('l2')] })]);
    });

    const openLine = async () => {
      await open();
      fireEvent.click(screen.getByRole('button', { name: 'Show lines of T1' }));
      fireEvent.click(
        await screen.findByRole('button', { name: 'Show the categories on Medical expenses and the tags they require' }),
      );
    };

    it('lists the categories on a line with the tags they require there', async () => {
      await openLine();
      const list = screen.getByRole('list', { name: 'Categories on this line' });
      expect(within(list).getByText('Medical')).toBeInTheDocument();
      expect(within(list).getByText('Family')).toBeInTheDocument();
      expect(within(list).queryByText('Rent')).not.toBeInTheDocument();
    });

    it('saves a change to this link alone, leaving the other links to keep their stored tags', async () => {
      categories.getById.mockResolvedValue(medical);
      categories.update.mockResolvedValue({
        ...medical,
        taxLines: [link('l1', ['t-family', 't-kids']), link(null)],
      });
      await openLine();
      fireEvent.click(screen.getByText('Family'));
      fireEvent.click(screen.getByRole('checkbox', { name: 'Kids' }));
      await waitFor(() =>
        expect(categories.update).toHaveBeenCalledWith('c-med', {
          expectedTaxLines: medicalLinks,
          taxLines: [
            link('l1', ['t-family', 't-kids']),
            { taxFormId: 'f1', taxFormLineId: null, taxFormCopy: null },
          ],
        }),
      );
      expect(await screen.findByText('2 selected')).toBeInTheDocument();
    });

    it('refuses a change over tags changed elsewhere since the page loaded, writing nothing', async () => {
      categories.getById.mockResolvedValue({
        ...medical,
        taxLines: [link('l1', ['t-family', 't-kids']), link(null)],
      });
      await openLine();
      fireEvent.click(screen.getByText('Family'));
      fireEvent.click(screen.getByRole('checkbox', { name: 'Kids' }));
      expect(await screen.findByText('2 selected')).toBeInTheDocument();
      expect(categories.update).not.toHaveBeenCalled();
    });

    it('saves no more than twenty required tags on a line', async () => {
      const many = Array.from({ length: 21 }, (_, i) => ({ id: `t-${i}`, name: `Tag ${String(i).padStart(2, '0')}` }));
      tags.getAll.mockResolvedValue(many);
      categories.getAll.mockResolvedValue([
        cat('c-med', 'Medical', { taxLines: [link('l1', many.slice(0, 20).map((t) => t.id))] }),
      ]);
      await openLine();
      fireEvent.click(screen.getByText('20 selected'));
      fireEvent.click(screen.getByRole('checkbox', { name: 'Tag 20' }));
      await waitFor(() => expect(screen.getByText('20 selected')).toBeInTheDocument());
      expect(categories.getById).not.toHaveBeenCalled();
      expect(categories.update).not.toHaveBeenCalled();
    });

    it('shows the categories on the form with no line apart', async () => {
      await open();
      fireEvent.click(screen.getByRole('button', { name: 'Show lines of T1' }));
      expect(await screen.findByText('On the form, no line')).toBeInTheDocument();
    });
  });
});
