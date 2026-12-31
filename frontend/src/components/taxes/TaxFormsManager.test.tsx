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
const payees = vi.hoisted(() => ({ getAll: vi.fn() }));

vi.mock('@/lib/tax-forms', () => ({ taxFormsApi: api }));
vi.mock('@/lib/categories', () => ({ categoriesApi: categories }));
vi.mock('@/lib/tags', () => ({ tagsApi: tags }));
vi.mock('@/lib/payees', () => ({ payeesApi: payees }));
vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ error: vi.fn(), info: vi.fn(), warn: vi.fn(), debug: vi.fn() }),
}));

const line = (
  id: string,
  name: string,
  categoryCount: number,
  lineNumber: string | null = null,
  retirementKindCount = 0,
) => ({
  id,
  taxFormId: 'f1',
  lineNumber,
  name,
  externalRef: null,
  createdAt: '2026-01-01T00:00:00Z',
  categoryCount,
  retirementKindCount,
});
const form = (
  id: string,
  name: string,
  categoryCount: number,
  lines = [] as ReturnType<typeof line>[],
  retirementKindCount = 0,
) => ({
  id,
  name,
  description: null,
  jurisdiction: null,
  externalRef: null,
  createdAt: '2026-01-01T00:00:00Z',
  categoryCount,
  retirementKindCount,
  lines,
});
const counts = (categories: number, retirementKinds = 0) => ({ categories, retirementKinds });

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
    payees.getAll.mockResolvedValue([
      { id: 'p-clinic', name: 'Clinic' },
      { id: 'p-gym', name: 'Gym' },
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

  it('links to the tax summary report', async () => {
    await open();
    expect(screen.getByRole('link', { name: 'View tax summary report' })).toHaveAttribute(
      'href',
      '/reports/tax-summary',
    );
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
    await waitFor(() => expect(api.delete).toHaveBeenCalledWith('f2', counts(4)));
  });

  it('deletes a form nothing uses without clearReferences', async () => {
    api.getAll.mockResolvedValue([form('f9', 'Empty', 0)]);
    render(<TaxFormsManager />);
    await screen.findByText('Empty');
    fireEvent.click(screen.getByRole('button', { name: 'Delete Empty' }));
    expect(screen.getByText('This also deletes its lines.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Delete form' }));
    await waitFor(() => expect(api.delete).toHaveBeenCalledWith('f9', counts(0)));
  });

  it('names the count and sends clearReferences when a form in use is deleted', async () => {
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Delete Schedule A' }));
    expect(screen.getByText(/4 categories use this form or its lines/)).toBeInTheDocument();
    expect(screen.queryByText(/retirement plan/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Delete form' }));
    await waitFor(() => expect(api.delete).toHaveBeenCalledWith('f2', counts(4)));
  });

  it("counts a category on one of the form's lines once, as the server's form count already does", async () => {
    // The server's form count holds every category naming the form, a line's included.
    api.getAll.mockResolvedValue([form('f9', 'T1', 1, [line('l9', 'Medical expenses', 1, '33099')])]);
    render(<TaxFormsManager />);
    await screen.findByText('T1');
    fireEvent.click(screen.getByRole('button', { name: 'Delete T1' }));
    expect(screen.getByText(/^1 category uses this form or its lines/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Delete form' }));
    await waitFor(() => expect(api.delete).toHaveBeenCalledWith('f9', counts(1)));
  });

  it('confirms and clears a form only a retirement plan contribution kind uses', async () => {
    api.getAll.mockResolvedValue([form('f9', 'T1', 0, [line('l9', 'RRSP deduction', 0, '20800', 1)], 1)]);
    render(<TaxFormsManager />);
    await screen.findByText('T1');
    fireEvent.click(screen.getByRole('button', { name: 'Delete T1' }));
    expect(
      screen.getByText(
        'Used by 1 retirement plan contribution kind, on this form or its lines. Deleting it removes the form and its lines from that kind; it keeps its tax treatment and appears under Unassigned in the Tax Summary.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText('This also deletes its lines.')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Delete form' }));
    await waitFor(() => expect(api.delete).toHaveBeenCalledWith('f9', counts(0, 1)));
  });

  it('names both counts when categories and retirement plan kinds use a form', async () => {
    api.getAll.mockResolvedValue([form('f9', 'T1', 2, [], 3)]);
    render(<TaxFormsManager />);
    await screen.findByText('T1');
    fireEvent.click(screen.getByRole('button', { name: 'Delete T1' }));
    expect(
      screen.getByText(/^Used by 2 categories and 3 retirement plan contribution kinds, on this form or its lines\./),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Delete form' }));
    await waitFor(() => expect(api.delete).toHaveBeenCalledWith('f9', counts(2, 3)));
  });

  describe('for an acting delegate, whose list carries no retirement plan kind count', () => {
    /** As `GET /tax-forms` answers a delegate: no `retirementKindCount` anywhere. */
    const delegateForm = (id: string, name: string, categoryCount: number) => {
      const { retirementKindCount: _f, lines: _l, ...rest } = form(id, name, categoryCount);
      const { retirementKindCount: _k, ...lineRest } = line('l9', 'RRSP deduction', categoryCount, '20800');
      return { ...rest, lines: [lineRest] };
    };

    it('names only the categories and sends no kind count', async () => {
      api.getAll.mockResolvedValue([delegateForm('f9', 'T1', 2)]);
      render(<TaxFormsManager />);
      await screen.findByText('T1');
      fireEvent.click(screen.getByRole('button', { name: 'Delete T1' }));
      expect(screen.getByText(/^2 categories use this form or its lines/)).toBeInTheDocument();
      expect(screen.queryByText(/retirement plan/)).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'Delete form' }));
      await waitFor(() =>
        expect(api.delete).toHaveBeenCalledWith('f9', { categories: 2, retirementKinds: undefined }),
      );
    });

    it("shows the server's refusal when the owner's retirement plans use the line", async () => {
      api.getAll.mockResolvedValue([delegateForm('f9', 'T1', 0)]);
      api.deleteLine.mockRejectedValue({
        response: {
          status: 403,
          data: { message: "The owner's retirement plans use this, so only the owner can delete it" },
        },
      });
      render(<TaxFormsManager />);
      await screen.findByText('T1');
      fireEvent.click(screen.getByRole('button', { name: 'Show lines of T1' }));
      await screen.findByText('RRSP deduction');
      fireEvent.click(screen.getByRole('button', { name: 'Delete RRSP deduction' }));
      expect(screen.queryByText(/retirement plan/)).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'Delete line' }));
      expect(
        await screen.findByText("The owner's retirement plans use this, so only the owner can delete it"),
      ).toBeInTheDocument();
      expect(api.deleteLine).toHaveBeenCalledWith('f9', 'l9', { categories: 0, retirementKinds: undefined });
    });
  });

  it('names both counts on a line, and sends them as what the delete may clear', async () => {
    api.getAll.mockResolvedValue([form('f1', 'T1', 1, [line('l1', 'RRSP deduction', 1, '20800', 1)], 1)]);
    render(<TaxFormsManager />);
    await screen.findByText('T1');
    fireEvent.click(screen.getByRole('button', { name: 'Show lines of T1' }));
    await screen.findByText('RRSP deduction');
    fireEvent.click(screen.getByRole('button', { name: 'Delete RRSP deduction' }));
    expect(
      screen.getByText(
        /^Used by 1 category and 1 retirement plan contribution kind\. Deleting it removes the line from them\./,
      ),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Delete line' }));
    await waitFor(() => expect(api.deleteLine).toHaveBeenCalledWith('f1', 'l1', counts(1, 1)));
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
    await waitFor(() => expect(api.deleteLine).toHaveBeenCalledWith('f1', 'l1', counts(3)));
  });

  it('deletes an unused line without clearReferences', async () => {
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Show lines of T1' }));
    await screen.findByText('Rent');
    fireEvent.click(screen.getByRole('button', { name: 'Delete Rent' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete line' }));
    await waitFor(() => expect(api.deleteLine).toHaveBeenCalledWith('f1', 'l2', counts(0)));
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

  describe('categories on a line', () => {
    const link = (taxFormLineId: string, taxFormCopy: string | null = null) => ({
      taxFormId: 'f1',
      taxFormLineId,
      taxFormCopy,
    });

    const showT1 = async () => {
      await open();
      fireEvent.click(screen.getByRole('button', { name: 'Show lines of T1' }));
      await screen.findByText('Medical expenses');
    };

    it('preselects the categories on a line and writes only the changed ones', async () => {
      categories.getAll.mockResolvedValue([
        cat('c1', 'Medical', { taxInclude: true, taxLines: [link('l1', '2')] }),
        cat('c2', 'Dental', { taxLines: [] }),
        cat('c3', 'Pharmacy', { taxInclude: true, taxLines: [link('l1'), link('l2')] }),
      ]);
      categories.update.mockResolvedValue({});
      await showT1();
      fireEvent.click(screen.getByRole('button', { name: 'Edit line Medical expenses' }));
      const row = screen.getByLabelText('Line name', { selector: 'input[value="Medical expenses"]' }).closest('form')!;
      fireEvent.click(within(row).getByRole('button', { name: /^Categories on this line:/ }));
      expect(screen.getByLabelText('Medical')).toBeChecked();
      expect(screen.getByLabelText('Pharmacy')).toBeChecked();
      expect(screen.getByLabelText('Dental')).not.toBeChecked();

      fireEvent.click(screen.getByLabelText('Dental'));
      fireEvent.click(screen.getByLabelText('Pharmacy'));
      fireEvent.click(within(row).getByRole('button', { name: 'Save' }));

      await waitFor(() => expect(categories.update).toHaveBeenCalledTimes(2));
      expect(categories.update).toHaveBeenCalledWith('c2', { taxLines: [link('l1')], taxInclude: true });
      expect(categories.update).toHaveBeenCalledWith('c3', { taxLines: [link('l2')] });
      // Name and number unchanged: the line itself is not rewritten.
      expect(api.updateLine).not.toHaveBeenCalled();
      await waitFor(() => expect(api.getAll).toHaveBeenCalledTimes(2));
    });

    it('assigns categories to a new line once it is created', async () => {
      categories.getAll.mockResolvedValue([cat('c1', 'Medical', { taxLines: [] })]);
      categories.update.mockResolvedValue({});
      api.createLine.mockResolvedValue(line('l9', 'Dental', 0));
      await showT1();
      fireEvent.change(screen.getByLabelText('Line name'), { target: { value: 'Dental' } });
      fireEvent.click(screen.getByRole('button', { name: /^Categories on this line:/ }));
      fireEvent.click(screen.getByLabelText('Medical'));
      fireEvent.click(screen.getByRole('button', { name: 'Add line' }));
      await waitFor(() =>
        expect(categories.update).toHaveBeenCalledWith('c1', { taxLines: [link('l9')], taxInclude: true }),
      );
    });

    it('gives a new line\'s categories the tax treatment and percentage chosen beside them (#3045)', async () => {
      categories.getAll.mockResolvedValue([cat('c1', 'Medical', { taxLines: [] })]);
      categories.update.mockResolvedValue({});
      api.createLine.mockResolvedValue(line('l9', 'Dental', 0));
      await showT1();
      const treatment = screen.getByLabelText('Tax treatment of the categories on this line');
      // Nothing to treat until a category is selected.
      expect(treatment).toBeDisabled();
      fireEvent.change(screen.getByLabelText('Line name'), { target: { value: 'Dental' } });
      fireEvent.click(screen.getByRole('button', { name: /^Categories on this line:/ }));
      fireEvent.click(screen.getByLabelText('Medical'));
      expect(treatment).toBeEnabled();
      expect(screen.queryByLabelText('Claimable percentage')).not.toBeInTheDocument();
      fireEvent.change(treatment, { target: { value: 'DEDUCTIBLE' } });
      fireEvent.change(screen.getByLabelText('Claimable percentage'), { target: { value: '50' } });
      fireEvent.click(screen.getByRole('button', { name: 'Add line' }));
      await waitFor(() =>
        expect(categories.update).toHaveBeenCalledWith('c1', {
          // On the category's link to the new line (#3047).
          taxLines: [{ ...link('l9'), taxTreatment: 'DEDUCTIBLE', taxPercentage: 50 }],
          taxInclude: true,
        }),
      );
    });

    it('starts an edit at the treatment its categories share and writes a change to each (#3045)', async () => {
      categories.getAll.mockResolvedValue([
        cat('c1', 'Medical', { taxInclude: true, taxTreatment: 'CREDIT', taxPercentage: 15, taxLines: [link('l1')] }),
        cat('c3', 'Pharmacy', { taxInclude: true, taxTreatment: 'CREDIT', taxPercentage: 15, taxLines: [link('l1')] }),
      ]);
      categories.update.mockResolvedValue({});
      await showT1();
      fireEvent.click(screen.getByRole('button', { name: 'Edit line Medical expenses' }));
      const row = screen.getByLabelText('Line name', { selector: 'input[value="Medical expenses"]' }).closest('form')!;
      const treatment = within(row).getByLabelText('Tax treatment of the categories on this line');
      expect(treatment).toHaveValue('CREDIT');
      // An expense category is offered the expense treatments only.
      expect(within(treatment).queryByRole('option', { name: 'Taxable income' })).not.toBeInTheDocument();
      fireEvent.change(treatment, { target: { value: 'INFORMATIONAL' } });
      fireEvent.click(within(row).getByRole('button', { name: 'Save' }));
      await waitFor(() => expect(categories.update).toHaveBeenCalledTimes(2));
      // Written to each category's link to this line, not to the category (#3047).
      const changed = { taxLines: [{ ...link('l1'), taxTreatment: 'INFORMATIONAL', taxPercentage: null }] };
      expect(categories.update).toHaveBeenCalledWith('c1', changed);
      expect(categories.update).toHaveBeenCalledWith('c3', changed);
    });

    it('shows "Keep" once a ticked category does not share the treatment, and writes none (#3045)', async () => {
      categories.getAll.mockResolvedValue([
        cat('c1', 'Medical', { taxInclude: true, taxTreatment: 'CREDIT', taxPercentage: 15, taxLines: [link('l1')] }),
        cat('c2', 'Dental', { taxInclude: true, taxTreatment: 'DEDUCTIBLE', taxPercentage: 50, taxLines: [] }),
      ]);
      categories.update.mockResolvedValue({});
      await showT1();
      fireEvent.click(screen.getByRole('button', { name: 'Edit line Medical expenses' }));
      const row = screen.getByLabelText('Line name', { selector: 'input[value="Medical expenses"]' }).closest('form')!;
      const treatment = within(row).getByLabelText('Tax treatment of the categories on this line');
      expect(treatment).toHaveValue('CREDIT');
      fireEvent.click(within(row).getByRole('button', { name: /^Categories on this line:/ }));
      fireEvent.click(screen.getByLabelText('Dental'));
      // The row says what a save does: each category keeps its own.
      expect(treatment).toHaveValue('');
      expect(within(row).queryByLabelText('Claimable percentage')).not.toBeInTheDocument();
      fireEvent.click(within(row).getByRole('button', { name: 'Save' }));
      await waitFor(() => expect(categories.update).toHaveBeenCalledTimes(1));
      expect(categories.update).toHaveBeenCalledWith('c2', { taxLines: [link('l1')] });
    });

    it('stays on the shared treatment when a ticked category already has it (#3045)', async () => {
      categories.getAll.mockResolvedValue([
        cat('c1', 'Medical', { taxInclude: true, taxTreatment: 'CREDIT', taxPercentage: 15, taxLines: [link('l1')] }),
        cat('c2', 'Dental', { taxInclude: true, taxTreatment: 'CREDIT', taxPercentage: 15, taxLines: [] }),
      ]);
      categories.update.mockResolvedValue({});
      await showT1();
      fireEvent.click(screen.getByRole('button', { name: 'Edit line Medical expenses' }));
      const row = screen.getByLabelText('Line name', { selector: 'input[value="Medical expenses"]' }).closest('form')!;
      fireEvent.click(within(row).getByRole('button', { name: /^Categories on this line:/ }));
      fireEvent.click(screen.getByLabelText('Dental'));
      expect(within(row).getByLabelText('Tax treatment of the categories on this line')).toHaveValue('CREDIT');
      expect(within(row).getByLabelText('Claimable percentage')).toHaveValue('15.00');
      fireEvent.click(within(row).getByRole('button', { name: 'Save' }));
      await waitFor(() => expect(categories.update).toHaveBeenCalledTimes(1));
      expect(categories.update).toHaveBeenCalledWith('c2', { taxLines: [link('l1')] });
    });

    it('drops a treatment the selection stops taking, and does not bring it back (#3045)', async () => {
      categories.getAll.mockResolvedValue([
        cat('c1', 'Medical', { taxLines: [] }),
        cat('c9', 'Salary', { categoryType: 'income', taxLines: [] }),
      ]);
      await showT1();
      const treatment = screen.getByLabelText('Tax treatment of the categories on this line');
      fireEvent.click(screen.getByRole('button', { name: /^Categories on this line:/ }));
      fireEvent.click(screen.getByLabelText('Medical'));
      fireEvent.change(treatment, { target: { value: 'DEDUCTIBLE' } });
      expect(screen.getByLabelText('Claimable percentage')).toBeInTheDocument();
      fireEvent.click(screen.getByLabelText('Salary'));
      expect(treatment).toHaveValue('');
      expect(screen.queryByLabelText('Claimable percentage')).not.toBeInTheDocument();
      fireEvent.click(screen.getByLabelText('Salary'));
      expect(treatment).toHaveValue('');
    });

    it('keeps each category\'s own treatment when they differ and none is chosen (#3045)', async () => {
      categories.getAll.mockResolvedValue([
        cat('c1', 'Medical', { taxInclude: true, taxTreatment: 'CREDIT', taxLines: [link('l1')] }),
        cat('c3', 'Pharmacy', { taxInclude: true, taxTreatment: 'DEDUCTIBLE', taxLines: [link('l1')] }),
      ]);
      await showT1();
      fireEvent.click(screen.getByRole('button', { name: 'Edit line Medical expenses' }));
      const row = screen.getByLabelText('Line name', { selector: 'input[value="Medical expenses"]' }).closest('form')!;
      expect(within(row).getByLabelText('Tax treatment of the categories on this line')).toHaveValue('');
      fireEvent.change(within(row).getByLabelText('Line name'), { target: { value: 'Medical' } });
      fireEvent.click(within(row).getByRole('button', { name: 'Save' }));
      await waitFor(() => expect(api.updateLine).toHaveBeenCalled());
      expect(categories.update).not.toHaveBeenCalled();
    });

    it('does not send a category already on the most lines, and names it', async () => {
      const full = Array.from({ length: 20 }, (_, i) => link(`x${i}`));
      categories.getAll.mockResolvedValue([cat('c1', 'Medical', { taxLines: full })]);
      await showT1();
      fireEvent.click(screen.getByRole('button', { name: 'Edit line Rent' }));
      const row = screen.getByLabelText('Line name', { selector: 'input[value="Rent"]' }).closest('form')!;
      fireEvent.click(within(row).getByRole('button', { name: /^Categories on this line:/ }));
      fireEvent.click(screen.getByLabelText('Medical'));
      fireEvent.click(within(row).getByRole('button', { name: 'Save' }));
      expect(await screen.findByRole('alert')).toHaveTextContent(/\(20\): Medical/);
      expect(categories.update).not.toHaveBeenCalled();
    });

    it('reports a category update that failed', async () => {
      categories.getAll.mockResolvedValue([cat('c1', 'Medical', { taxLines: [] })]);
      categories.update.mockRejectedValue(new Error('boom'));
      await showT1();
      fireEvent.click(screen.getByRole('button', { name: 'Edit line Rent' }));
      const row = screen.getByLabelText('Line name', { selector: 'input[value="Rent"]' }).closest('form')!;
      fireEvent.click(within(row).getByRole('button', { name: /^Categories on this line:/ }));
      fireEvent.click(screen.getByLabelText('Medical'));
      fireEvent.click(within(row).getByRole('button', { name: 'Save' }));
      expect(await screen.findByRole('alert')).toHaveTextContent('Failed to update 1 category');
    });

    const editRent = () => {
      fireEvent.click(screen.getByRole('button', { name: 'Edit line Rent' }));
      return screen.getByLabelText('Line name', { selector: 'input[value="Rent"]' }).closest('form')!;
    };

    it('does not take a line off its categories from an edit row opened before they loaded', async () => {
      categories.getAll
        .mockRejectedValueOnce(new Error('down'))
        .mockResolvedValue([cat('c1', 'Medical', { taxInclude: true, taxLines: [link('l2')] })]);
      categories.update.mockResolvedValue({});
      api.createLine.mockResolvedValue(line('l9', 'Other', 0));
      await showT1();
      editRent();
      expect(screen.queryByRole('button', { name: /^Categories on this line:/ })).not.toBeInTheDocument();

      // Another write reloads the page, and the categories load this time.
      const addRow = screen.getByRole('button', { name: 'Add line' }).closest('form')!;
      fireEvent.change(within(addRow).getByLabelText('Line name'), { target: { value: 'Other' } });
      fireEvent.click(within(addRow).getByRole('button', { name: 'Add line' }));
      await waitFor(() => expect(categories.getAll).toHaveBeenCalledTimes(2));

      const row = screen.getByLabelText('Line name', { selector: 'input[value="Rent"]' }).closest('form')!;
      fireEvent.click(await within(row).findByRole('button', { name: /^Categories on this line:/ }));
      expect(screen.getByLabelText('Medical')).toBeChecked();
      fireEvent.click(within(row).getByRole('button', { name: 'Save' }));
      await waitFor(() => expect(api.getAll).toHaveBeenCalledTimes(3));
      expect(categories.update).not.toHaveBeenCalled();
    });

    it('takes the line off a category holding more links than the cap', async () => {
      const many = [link('l2'), ...Array.from({ length: 21 }, (_, i) => link(`x${i}`))];
      categories.getAll.mockResolvedValue([cat('c1', 'Medical', { taxInclude: true, taxLines: many })]);
      categories.update.mockResolvedValue({});
      await showT1();
      const row = editRent();
      fireEvent.click(within(row).getByRole('button', { name: /^Categories on this line:/ }));
      fireEvent.click(screen.getByLabelText('Medical'));
      fireEvent.click(within(row).getByRole('button', { name: 'Save' }));
      await waitFor(() => expect(categories.update).toHaveBeenCalledWith('c1', { taxLines: many.slice(1) }));
      await waitFor(() => expect(api.getAll).toHaveBeenCalledTimes(2));
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('reports a rejected update beside a category withheld for the cap', async () => {
      const full = Array.from({ length: 20 }, (_, i) => link(`x${i}`));
      categories.getAll.mockResolvedValue([
        cat('c1', 'Medical', { taxLines: full }),
        cat('c2', 'Dental', { taxLines: [] }),
      ]);
      categories.update.mockRejectedValue(new Error('boom'));
      await showT1();
      const row = editRent();
      fireEvent.click(within(row).getByRole('button', { name: /^Categories on this line:/ }));
      fireEvent.click(screen.getByLabelText('Medical'));
      fireEvent.click(screen.getByLabelText('Dental'));
      fireEvent.click(within(row).getByRole('button', { name: 'Save' }));
      const alert = await screen.findByRole('alert');
      expect(alert).toHaveTextContent('Failed to update 1 category: boom');
      expect(alert).toHaveTextContent(/\(20\): Medical/);
      expect(categories.update).toHaveBeenCalledTimes(1);
      expect(categories.update).toHaveBeenCalledWith('c2', expect.anything());
    });

    it('withholds the picker and says why when the categories fail to load', async () => {
      categories.getAll.mockRejectedValue(new Error('down'));
      await showT1();
      expect(screen.getByRole('alert')).toHaveTextContent(/Failed to load categories/);
      expect(screen.queryByRole('button', { name: /^Categories on this line:/ })).not.toBeInTheDocument();
    });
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

    it('saves the payees a link counts, leaving its tags and the other links as stored (#3044)', async () => {
      categories.getById.mockResolvedValue(medical);
      categories.update.mockResolvedValue({
        ...medical,
        taxLines: [{ ...link('l1', ['t-family']), payeeMode: 'only', payeeIds: ['p-clinic'] }, link(null)],
      });
      await openLine();
      fireEvent.click(screen.getByRole('button', { name: /^Payees Medical counts on this line:/ }));
      fireEvent.click(screen.getByRole('checkbox', { name: 'Clinic' }));
      await waitFor(() =>
        expect(categories.update).toHaveBeenCalledWith('c-med', {
          expectedTaxLines: medicalLinks,
          taxLines: [
            { ...link('l1', ['t-family']), payeeMode: 'only', payeeIds: ['p-clinic'] },
            { taxFormId: 'f1', taxFormLineId: null, taxFormCopy: null },
          ],
        }),
      );
    });

    it('refuses a payee change over a payee rule changed elsewhere, writing nothing', async () => {
      categories.getById.mockResolvedValue({
        ...medical,
        taxLines: [{ ...link('l1', ['t-family']), payeeMode: 'except', payeeIds: ['p-gym'] }, link(null)],
      });
      await openLine();
      fireEvent.click(screen.getByRole('button', { name: /^Payees Medical counts on this line:/ }));
      fireEvent.click(screen.getByRole('checkbox', { name: 'Clinic' }));
      await waitFor(() => expect(categories.getById).toHaveBeenCalled());
      expect(categories.update).not.toHaveBeenCalled();
    });

    it('shows the categories on the form with no line apart', async () => {
      await open();
      fireEvent.click(screen.getByRole('button', { name: 'Show lines of T1' }));
      expect(await screen.findByText('On the form, no line')).toBeInTheDocument();
    });
  });
});
