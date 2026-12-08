'use client';

import { useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import toast from 'react-hot-toast';
import { Button } from '@/components/ui/Button';
import { CARD_CLASS } from '@/components/ui/Card';
import { CurrencyInput } from '@/components/ui/CurrencyInput';
import { IconSelect } from '@/components/ui/IconSelect';
import { Select } from '@/components/ui/Select';
import { withCategoryIcons } from '@/components/categories/CategoryPickerIcon';
import { getCategorySelectOptionsFor } from '@/lib/categoryUtils';
import { getErrorMessage } from '@/lib/errors';
import type { CurrencyInfo } from '@/lib/exchange-rates';
import { superannuationApi } from '@/lib/superannuation';
import type { Category } from '@/types/category';
import {
  SUPER_ROLES,
  roleField,
  type SuperannuationSettings,
  type SuperannuationSettingsData,
} from '@/types/superannuation';

interface SuperannuationSettingsFormProps {
  settings: SuperannuationSettings;
  categories: Category[];
  currencies: CurrencyInfo[];
  onSaved: (settings: SuperannuationSettings) => void;
}

/** The roles that hold the same category, which the server refuses. */
export function duplicateRoleCategories(data: SuperannuationSettingsData): boolean {
  const chosen = SUPER_ROLES.map((r) => data[roleField(r)]).filter((id): id is string => !!id);
  return new Set(chosen).size !== chosen.length;
}

/**
 * The caps and the category that marks each kind of fund row. Every value is
 * the reader's: the caps start at the server's defaults and are kept current
 * here when the law changes.
 */
export function SuperannuationSettingsForm({
  settings,
  categories,
  currencies,
  onSaved,
}: SuperannuationSettingsFormProps) {
  const t = useTranslations('taxes.superannuation');
  const tc = useTranslations('common');
  const [draft, setDraft] = useState<SuperannuationSettingsData>(() => {
    const { saved: _saved, ...data } = settings;
    return data;
  });
  const [saving, setSaving] = useState(false);

  // Any category type: an employer contribution is income, a fee an expense,
  // and a personal contribution is often a transfer.
  const categoryOptions = useMemo(
    () => [
      { value: '', label: t('settings.noCategory') },
      ...withCategoryIcons(getCategorySelectOptionsFor(categories, 'transfer'), categories),
    ],
    [categories, t],
  );
  const currencyOptions = useMemo(
    () =>
      currencies
        .filter((c) => c.kind !== 'CRYPTO' || c.code === draft.currencyCode)
        .map((c) => ({ value: c.code, label: `${c.code} - ${c.name}` })),
    [currencies, draft.currencyCode],
  );
  const duplicate = duplicateRoleCategories(draft);
  const capsMissing = draft.concessionalCap === undefined || draft.nonConcessionalCap === undefined;

  const handleSave = async () => {
    setSaving(true);
    try {
      const saved = await superannuationApi.updateSettings(draft);
      toast.success(t('toasts.settingsSaved'));
      onSaved(saved);
    } catch (error) {
      toast.error(getErrorMessage(error, t('toasts.settingsSaveFailed')));
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className={`${CARD_CLASS} p-4`}>
      <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">{t('settings.title')}</h2>
      <p className="mt-1 text-sm text-gray-600 dark:text-gray-400">
        {settings.saved ? t('settings.help') : t('settings.defaultsHelp')}
      </p>
      <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-3">
        <CurrencyInput
          label={t('settings.concessionalCap')}
          value={draft.concessionalCap}
          onChange={(v) => setDraft((d) => ({ ...d, concessionalCap: v as number }))}
        />
        <CurrencyInput
          label={t('settings.nonConcessionalCap')}
          value={draft.nonConcessionalCap}
          onChange={(v) => setDraft((d) => ({ ...d, nonConcessionalCap: v as number }))}
        />
        <Select
          label={t('settings.currency')}
          options={currencyOptions}
          value={draft.currencyCode}
          onChange={(e) => setDraft((d) => ({ ...d, currencyCode: e.target.value }))}
        />
      </div>
      <h3 className="mt-6 text-sm font-medium text-gray-700 dark:text-gray-300">{t('settings.categoriesTitle')}</h3>
      <p className="mt-1 text-sm text-gray-600 dark:text-gray-400">{t('settings.categoriesHelp')}</p>
      <div className="mt-3 grid grid-cols-1 gap-4 md:grid-cols-2">
        {SUPER_ROLES.map((role) => (
          <IconSelect
            key={role}
            label={t(`roles.${role}`)}
            options={categoryOptions}
            value={draft[roleField(role)] ?? ''}
            onChange={(e) => setDraft((d) => ({ ...d, [roleField(role)]: e.target.value || null }))}
          />
        ))}
      </div>
      {duplicate && (
        <p className="mt-3 text-sm text-red-600 dark:text-red-400" role="alert">
          {t('settings.duplicateCategory')}
        </p>
      )}
      <div className="mt-4 flex justify-end">
        <Button onClick={handleSave} disabled={saving || duplicate || capsMissing}>
          {tc('save')}
        </Button>
      </div>
    </section>
  );
}
