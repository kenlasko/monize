import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@/test/render';
import type { Category } from '@/types/category';
import type { SuperannuationSettings } from '@/types/superannuation';
import { duplicateRoleCategories, SuperannuationSettingsForm } from './SuperannuationSettingsForm';

const updateSettings = vi.fn();
vi.mock('@/lib/superannuation', () => ({
  superannuationApi: { updateSettings: (...args: unknown[]) => updateSettings(...args) },
}));

const settings: SuperannuationSettings = {
  concessionalCap: 32500,
  nonConcessionalCap: 130000,
  currencyCode: 'AUD',
  employerCategoryId: null,
  salarySacrificeCategoryId: null,
  personalConcessionalCategoryId: null,
  nonConcessionalCategoryId: null,
  feesCategoryId: null,
  insuranceCategoryId: null,
  taxCategoryId: null,
  saved: false,
};

const category = (id: string, name: string, categoryType: 'income' | 'expense'): Category =>
  ({ id, name, parentId: null, categoryType, children: [] }) as unknown as Category;

const categories = [category('cat-sg', 'Super SG', 'income'), category('cat-fee', 'Super fees', 'expense')];
const currencies = [{ code: 'AUD', name: 'Australian Dollar', kind: 'FIAT' }] as never;

describe('duplicateRoleCategories', () => {
  it('flags one category in two roles', () => {
    expect(duplicateRoleCategories({ ...settings, employerCategoryId: 'a', feesCategoryId: 'a' })).toBe(true);
    expect(duplicateRoleCategories({ ...settings, employerCategoryId: 'a', feesCategoryId: 'b' })).toBe(false);
  });
});

/** Pick an option from the category dropdown labelled `label`. */
function pick(label: string, option: string) {
  fireEvent.click(screen.getByRole('combobox', { name: label }));
  fireEvent.click(screen.getByRole('option', { name: new RegExp(option) }));
}

describe('SuperannuationSettingsForm', () => {
  beforeEach(() => {
    updateSettings.mockReset().mockResolvedValue({ ...settings, saved: true });
  });

  it('says the caps are a starting point before the first save', () => {
    render(<SuperannuationSettingsForm settings={settings} categories={categories} currencies={currencies} onSaved={vi.fn()} />);
    expect(screen.getByText(/2026-27 caps as a starting point/)).toBeInTheDocument();
  });

  it('saves the chosen categories', async () => {
    const onSaved = vi.fn();
    render(<SuperannuationSettingsForm settings={settings} categories={categories} currencies={currencies} onSaved={onSaved} />);
    pick('Employer (SG)', 'Super SG');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(updateSettings).toHaveBeenCalledWith(
      expect.objectContaining({ employerCategoryId: 'cat-sg', concessionalCap: 32500, currencyCode: 'AUD' }),
    );
  });

  it('refuses one category in two roles before sending', () => {
    render(<SuperannuationSettingsForm settings={settings} categories={categories} currencies={currencies} onSaved={vi.fn()} />);
    pick('Employer (SG)', 'Super SG');
    pick('Fees', 'Super SG');
    expect(screen.getByRole('alert')).toHaveTextContent('Choose a different category');
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
  });
});
