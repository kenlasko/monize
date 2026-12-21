'use client';

import { useEffect, useMemo, useRef, MutableRefObject } from 'react';
import { useTranslations } from 'next-intl';
import toast from 'react-hot-toast';
import { XMarkIcon } from '@heroicons/react/24/outline';
import { useForm, useWatch } from 'react-hook-form';
import '@/lib/zodConfig';
import { zodResolver } from '@hookform/resolvers/zod';
import { Input } from '@/components/ui/Input';
import { Combobox } from '@/components/ui/Combobox';
import { IconPicker } from '@/components/ui/IconPicker';
import { Select } from '@/components/ui/Select';
import { useFormSubmitRef } from '@/hooks/useFormSubmitRef';
import { useFormDirtyNotify } from '@/hooks/useFormDirtyNotify';
import { FormActions } from '@/components/ui/FormActions';
import { Category, BudgetMark, TaxTreatment } from '@/types/category';
import {
  buildCategorySchema,
  taxLinesToFormValues,
  toSubmitData,
  type CategoryFormData,
  type CategorySubmitData,
} from '@/components/categories/categoryFormSchema';
import { BUDGET_MARKS_BY_TYPE, TAX_TREATMENTS_BY_TYPE } from '@/lib/category-tax';
import { CategoryGroupSelect } from '@/components/categories/CategoryGroupSelect';
import { isAbbreviationConflict, type CategorySaveResult } from '@/lib/category-save';
import { CategoryTaxFields } from '@/components/categories/CategoryTaxFields';
import { type CategoryType, categoryTypeOf } from '@/lib/category-type';
import { categoryPickerIcon } from '@/components/categories/CategoryPickerIcon';
import { TOUR_ANCHORS, tourAnchor } from '@/lib/tours/anchors';

interface CategoryFormProps {
  category?: Category;
  categories: Category[];
  /** May resolve the saved category; its `taxAppliedToDescendants` count is toasted. */
  onSubmit: (data: CategorySubmitData) => Promise<unknown>;
  onCancel: () => void;
  onDirtyChange?: (isDirty: boolean) => void;
  submitRef?: MutableRefObject<(() => void) | null>;
}

/** The label of each kind of value a type change cleared. */
const CLEARED_FIELD_LABEL = {
  budgetMark: 'form.clearedMark',
  taxTreatment: 'form.clearedTreatment',
  taxLineTreatment: 'form.clearedLineTreatment',
} as const;

const colourPalette = [
  { value: '#ef4444', labelKey: 'red' },
  { value: '#f97316', labelKey: 'orange' },
  { value: '#eab308', labelKey: 'yellow' },
  { value: '#22c55e', labelKey: 'green' },
  { value: '#14b8a6', labelKey: 'teal' },
  { value: '#3b82f6', labelKey: 'blue' },
  { value: '#8b5cf6', labelKey: 'purple' },
  { value: '#ec4899', labelKey: 'pink' },
  { value: '#6b7280', labelKey: 'grey' },
];

export function CategoryForm({ category, categories, onSubmit, onCancel, onDirtyChange, submitRef }: CategoryFormProps) {
  const t = useTranslations('categories');
  const form = useForm<CategoryFormData>({
    resolver: zodResolver(buildCategorySchema(t)),
    defaultValues: category
      ? {
          name: category.name,
          parentId: category.parentId || '',
          description: category.description || '',
          color: category.color || '',
          icon: category.icon || '',
          type: categoryTypeOf(category),
          autoSign: category.autoSign ?? null,
          abbreviation: category.abbreviation || '',
          categoryGroupId: category.categoryGroupId || '',
          budgetMark: category.budgetMark || '',
          taxInclude: category.taxInclude ?? false,
          taxTreatment: category.taxTreatment || '',
          taxPercentage: category.taxPercentage != null ? String(category.taxPercentage) : '',
          taxLines: taxLinesToFormValues(category.taxLines),
          applyTaxToDescendants: false,
        }
      : {
          parentId: '',
          type: 'expense' as const,
          autoSign: null,
          abbreviation: '',
          categoryGroupId: '',
          budgetMark: '',
          taxInclude: false,
          taxTreatment: '',
          taxPercentage: '',
          taxLines: [],
          applyTaxToDescendants: false,
        },
  });
  const {
    register,
    handleSubmit,
    control,
    setValue,
    getValues,
    setError,
    formState: { errors, isSubmitting, isDirty },
  } = form;

  // Saves, then reports how many subcategories "apply to" changed. A refused
  // duplicate abbreviation (409) is shown on its field and handled there; any
  // other error propagates so the page keeps the form open.
  const submit = async (values: CategoryFormData) => {
    const data = toSubmitData(values);
    try {
      const saved = (await onSubmit(data)) as CategorySaveResult | undefined;
      notifySaved(saved);
    } catch (error) {
      if (isAbbreviationConflict(error)) {
        const message = (error as { response?: { data?: { message?: unknown } } }).response?.data?.message;
        setError('abbreviation', {
          type: 'server',
          message: typeof message === 'string' ? message : t('form.abbreviationTaken'),
        });
        return;
      }
      throw error;
    }
  };

  // Says what the save did beyond the row itself: subcategories the tax
  // settings reached or skipped, and marks or treatments the type left unfit.
  const notifySaved = (saved: CategorySaveResult | undefined) => {
    const applied = saved?.taxAppliedToDescendants;
    if (applied) toast.success(t('form.taxAppliedCount', { count: applied.changed }));
    if (applied?.skippedCategoryIds.length) {
      const names = applied.skippedCategoryIds.map(
        (id) => categories.find((c) => c.id === id)?.name ?? id,
      );
      toast(t('form.taxSkipped', { count: names.length, names: names.join(', ') }));
    }
    if (saved?.clearedValues?.length) {
      const items = saved.clearedValues.map(
        (c) => `${c.name} (${t(CLEARED_FIELD_LABEL[c.field])})`,
      );
      toast(t('form.clearedNotice', { count: items.length, items: items.join(', ') }));
    }
  };

  useFormDirtyNotify(isDirty, onDirtyChange);

  useFormSubmitRef(submitRef, handleSubmit, submit);

  const watchedColor = useWatch({ control, name: 'color' });
  const watchedIcon = useWatch({ control, name: 'icon' });
  const watchedName = useWatch({ control, name: 'name' });
  const watchedParentId = useWatch({ control, name: 'parentId' });
  const watchedType = useWatch({ control, name: 'type' });
  const watchedAutoSign = useWatch({ control, name: 'autoSign' });

  // When parent category changes, set type to match parent. The automatic
  // sign is deliberately not copied: an inherited value and an explicit one
  // that happens to match are different choices.
  useEffect(() => {
    // Only a parent the user picked sets the type: opening a category must not
    // rewrite the type it is stored with.
    if (watchedParentId && watchedParentId !== (category?.parentId || '')) {
      const parentCategory = categories.find(c => c.id === watchedParentId);
      if (parentCategory) {
        setValue('type', categoryTypeOf(parentCategory));
      }
    }
  }, [watchedParentId, categories, setValue, category?.parentId]);

  // A mark or treatment the new type does not take is cleared (CT-1).
  const watchedMark = useWatch({ control, name: 'budgetMark' });
  const watchedTreatment = useWatch({ control, name: 'taxTreatment' });
  const watchedGroupId = useWatch({ control, name: 'categoryGroupId' });
  const previousType = useRef(watchedType);
  useEffect(() => {
    // Only a change of type made here clears; the loaded values stay as stored.
    if (previousType.current === watchedType) return;
    previousType.current = watchedType;
    if (watchedMark && !BUDGET_MARKS_BY_TYPE[watchedType].includes(watchedMark as BudgetMark)) {
      setValue('budgetMark', '', { shouldDirty: true });
    }
    if (watchedTreatment && !TAX_TREATMENTS_BY_TYPE[watchedType].includes(watchedTreatment as TaxTreatment)) {
      setValue('taxTreatment', '', { shouldDirty: true });
      setValue('taxPercentage', '', { shouldDirty: true });
    }
    // Each tax form line's own treatment, likewise (issue #3047).
    getValues('taxLines').forEach((row, index) => {
      if (row.taxTreatment && !TAX_TREATMENTS_BY_TYPE[watchedType].includes(row.taxTreatment as TaxTreatment)) {
        setValue(`taxLines.${index}.taxTreatment`, '', { shouldDirty: true });
        setValue(`taxLines.${index}.taxPercentage`, '', { shouldDirty: true });
      }
    });
  }, [watchedType, watchedMark, watchedTreatment, setValue, getValues]);

  // Check if a parent is selected (type should be locked)
  const hasParent = !!watchedParentId;
  const parentCategory = hasParent ? categories.find(c => c.id === watchedParentId) : null;

  // Filter out the current category and its children from parent options
  const getAvailableParents = () => {
    // Build set of IDs to exclude (current category and its descendants)
    const excludeIds = new Set<string>();
    if (category) {
      excludeIds.add(category.id);
      const collectChildren = (parentId: string) => {
        categories.forEach((c) => {
          if (c.parentId === parentId) {
            excludeIds.add(c.id);
            collectChildren(c.id);
          }
        });
      };
      collectChildren(category.id);
    }

    // Build hierarchical tree structure
    const buildTree = (parentId: string | null = null, level: number = 0): Array<{ category: Category; level: number }> => {
      return categories
        .filter((c) => c.parentId === parentId && !excludeIds.has(c.id))
        .sort((a, b) => a.name.localeCompare(b.name))
        .flatMap((cat) => [
          { category: cat, level },
          ...buildTree(cat.id, level + 1),
        ]);
    };

    return buildTree();
  };

  const parentOptions = getAvailableParents().map(({ category: cat }) => {
    const parent = cat.parentId ? categories.find(c => c.id === cat.parentId) : null;
    const displayName = parent ? `${parent.name}: ${cat.name}` : cat.name;
    return {
      value: cat.id,
      label: displayName,
      icon: categoryPickerIcon(cat),
    };
  });

  // Sync the parent selection from the searchable combobox back into the form.
  const handleParentChange = (parentId: string) => {
    setValue('parentId', parentId || '', { shouldDirty: true });
  };

  // Resolve the display name for the initially selected parent so the combobox
  // can show it before the matching option is looked up (mirrors PayeeForm).
  const initialParentId = category?.parentId;
  const initialParentName = useMemo(() => {
    if (!initialParentId) return '';
    const cat = categories.find(c => c.id === initialParentId);
    if (!cat) return '';
    const parent = cat.parentId ? categories.find(c => c.id === cat.parentId) : null;
    return parent ? `${parent.name}: ${cat.name}` : cat.name;
  }, [initialParentId, categories]);

  const autoSignOptions = [
    ...(hasParent ? [{ value: '', label: t('form.autoSignInherit') }] : []),
    { value: 'true', label: t('form.autoSignOn') },
    { value: 'false', label: t('form.autoSignOff') },
  ];
  const autoSignValue =
    watchedAutoSign === null || watchedAutoSign === undefined
      ? (hasParent ? '' : 'true')
      : String(watchedAutoSign);

  // Where a subcategory's icon comes from: its parent's, its own over the
  // parent's, or none when the parent has none and none is picked here.
  const iconHint = !parentCategory
    ? null
    : !parentCategory.effectiveIcon
      ? watchedIcon
        ? null
        : t('form.iconParentHasNone', { name: parentCategory.name })
      : watchedIcon
        ? t('form.iconOverrideHelp', { name: parentCategory.name })
        : t('form.iconInheritedFrom', { name: parentCategory.name });

  // The mark a subcategory with none of its own takes from its parent.
  const inheritedMark = parentCategory?.effectiveBudgetMark
    ? t(`marks.${parentCategory.effectiveBudgetMark}`)
    : null;
  const markOptions = [
    {
      value: '',
      label: !hasParent
        ? t('form.markNone')
        : inheritedMark
          ? t('form.markInheritValue', { mark: inheritedMark })
          : t('form.markInherit'),
    },
    ...BUDGET_MARKS_BY_TYPE[watchedType].map((value) => ({ value, label: t(`marks.${value}`) })),
  ];

  // Every descendant "apply to" would reach.
  const descendantCount = useMemo(() => {
    if (!category) return 0;
    const seen = new Set<string>();
    const walk = (id: string) => {
      for (const c of categories) {
        if (c.parentId === id && !seen.has(c.id)) {
          seen.add(c.id);
          walk(c.id);
        }
      }
    };
    walk(category.id);
    return seen.size;
  }, [category, categories]);

  const typeOptions = [
    { value: 'expense', label: t('form.typeExpense') },
    { value: 'income', label: t('form.typeIncome') },
    { value: 'transfer', label: t('form.typeTransfer') },
  ];

  return (
    <form onSubmit={handleSubmit(submit)} className="space-y-4">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <Input
          label={t('form.nameLabel')}
          error={errors.name?.message}
          {...register('name')}
        />

        <div {...tourAnchor(TOUR_ANCHORS.categoryAbbreviation)}>
          <Input
            label={t('form.abbreviationLabel')}
            maxLength={20}
            error={errors.abbreviation?.message}
            {...register('abbreviation')}
          />
          <p className="mt-1 text-xs text-gray-500">{t('form.abbreviationHelp')}</p>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <Combobox
          label={t('form.parentLabel')}
          placeholder={t('form.noParent')}
          options={parentOptions}
          value={watchedParentId}
          initialDisplayValue={initialParentName}
          onChange={handleParentChange}
          error={errors.parentId?.message}
          usePortal
        />

        <div>
          <input type="hidden" {...register('icon')} />
          <IconPicker
            label={t('form.iconLabel')}
            value={watchedIcon || null}
            onChange={(icon) => setValue('icon', icon, { shouldDirty: true })}
            onClear={() => setValue('icon', '', { shouldDirty: true })}
            clearLabel={hasParent ? t('form.iconInherit') : t('form.iconNone')}
            inheritedIcon={parentCategory?.effectiveIcon}
            suggestFor={watchedName}
          />
          {iconHint && <p className="mt-1 text-xs text-gray-500">{iconHint}</p>}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-4">
        <div>
          <Select
            label={t('form.typeLabel')}
            options={typeOptions}
            error={errors.type?.message}
            disabled={hasParent}
            value={watchedType}
            onChange={(e) =>
              setValue('type', e.target.value as CategoryType, { shouldDirty: true })
            }
          />
          {hasParent && parentCategory && (
            <p className="mt-1 text-xs text-gray-500">
              {t('form.typeInherited')}
            </p>
          )}
        </div>

        <div>
          <input type="hidden" {...register('color')} />
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">{t('form.colourLabel')}</label>
          {/* Mobile: dropdown select */}
          <div className="md:hidden">
            <div className="flex items-center gap-2">
              <span
                className="w-6 h-6 rounded-full border border-gray-300 dark:border-gray-600 flex-shrink-0"
                style={
                  watchedColor
                    ? { backgroundColor: watchedColor }
                    : parentCategory?.effectiveColor
                      ? { backgroundColor: parentCategory.effectiveColor, opacity: 0.4 }
                      : { backgroundColor: '#e5e7eb' }
                }
              />
              <select
                value={watchedColor || ''}
                onChange={(e) => setValue('color', e.target.value, { shouldDirty: true })}
                className="block w-full rounded-md border-gray-300 dark:border-gray-600 shadow-sm focus:border-blue-500 focus:ring-blue-500 dark:bg-gray-800 dark:text-gray-100 text-sm"
              >
                <option value="">{hasParent ? t('form.colourInherit') : t('form.colourNone')}</option>
                {colourPalette.map((opt) => (
                  <option key={opt.value} value={opt.value}>{t(`form.colours.${opt.labelKey}`)}</option>
                ))}
              </select>
            </div>
          </div>
          {/* Desktop: colour swatches */}
          <div className="hidden md:flex flex-wrap gap-2 items-center">
            <button
              type="button"
              onClick={() => setValue('color', '', { shouldDirty: true })}
              className={`w-8 h-8 rounded-full border-2 flex items-center justify-center transition-all ${
                !watchedColor
                  ? 'border-blue-500 dark:border-blue-400 ring-2 ring-blue-200 dark:ring-blue-800'
                  : 'border-gray-300 dark:border-gray-600 hover:border-gray-400 dark:hover:border-gray-500'
              }`}
              title={hasParent ? t('form.colourInherit') : t('form.colourNone')}
              style={
                !watchedColor && parentCategory?.effectiveColor
                  ? { backgroundColor: parentCategory.effectiveColor, opacity: 0.4 }
                  : undefined
              }
            >
              {!watchedColor && !parentCategory?.effectiveColor && (
                <XMarkIcon className="w-4 h-4 text-gray-400 dark:text-gray-500" aria-hidden="true" />
              )}
            </button>
            {colourPalette.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setValue('color', opt.value, { shouldDirty: true })}
                className={`w-8 h-8 rounded-full border-2 transition-all ${
                  watchedColor === opt.value
                    ? 'border-blue-500 dark:border-blue-400 ring-2 ring-blue-200 dark:ring-blue-800 scale-110'
                    : 'border-transparent hover:border-gray-400 dark:hover:border-gray-500 hover:scale-110'
                }`}
                style={{ backgroundColor: opt.value }}
                title={t(`form.colours.${opt.labelKey}`)}
              />
            ))}
          </div>
          {hasParent && !watchedColor && parentCategory?.effectiveColor && (
            <p className="mt-1 text-xs text-gray-500">
              {t('form.colourInheritedFrom', { name: parentCategory.name })}
            </p>
          )}
        </div>
      </div>

      <div>
        <Select
          label={t('form.autoSignLabel')}
          options={autoSignOptions}
          error={errors.autoSign?.message}
          value={autoSignValue}
          onChange={(e) =>
            setValue(
              'autoSign',
              e.target.value === '' ? null : e.target.value === 'true',
              { shouldDirty: true },
            )
          }
        />
        <p className="mt-1 text-xs text-gray-500">{t('form.autoSignHelp')}</p>
        {hasParent && autoSignValue === '' && parentCategory && (
          <p className="mt-1 text-xs text-gray-500">
            {t('form.autoSignInheritedFrom', {
              name: parentCategory.name,
              state: parentCategory.effectiveAutoSign === false
                ? t('form.autoSignOff')
                : t('form.autoSignOn'),
            })}
          </p>
        )}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <CategoryGroupSelect
          value={watchedGroupId}
          onChange={(id) => setValue('categoryGroupId', id, { shouldDirty: true })}
          initialName={category?.categoryGroupId ? category.effectiveCategoryGroupName ?? undefined : undefined}
          inheritedName={parentCategory?.effectiveCategoryGroupName}
        />

        <div>
          <Select
            label={t('form.markLabel')}
            options={markOptions}
            value={watchedMark}
            onChange={(e) => setValue('budgetMark', e.target.value, { shouldDirty: true })}
          />
          {parentCategory && inheritedMark && (
            <p className="mt-1 text-xs text-gray-500">
              {watchedMark
                ? t('form.markOverrideHelp', { mark: inheritedMark, name: parentCategory.name })
                : t('form.markInheritedHelp', { name: parentCategory.name })}
            </p>
          )}
        </div>
      </div>

      <Input
        label={t('form.descriptionLabel')}
        error={errors.description?.message}
        {...register('description')}
      />

      <CategoryTaxFields form={form} type={watchedType} descendantCount={descendantCount} />

      <FormActions
        onCancel={onCancel}
        submitLabel={category ? t('form.submitUpdate') : t('form.submitCreate')}
        isSubmitting={isSubmitting}
        anchorProps={tourAnchor(TOUR_ANCHORS.categoryFormActions)}
      />
    </form>
  );
}
