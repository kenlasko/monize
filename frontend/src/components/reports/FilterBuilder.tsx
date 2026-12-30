'use client';

import { Badge } from '@/components/ui/Badge';
import { useMemo } from 'react';
import { useTranslations } from 'next-intl';
import { FilterGroup, FilterCondition, FilterField } from '@/types/custom-report';
import { Account } from '@/types/account';
import { Category } from '@/types/category';
import { Payee } from '@/types/payee';
import { Tag } from '@/types/tag';
import { MultiSelect, MultiSelectOption } from '@/components/ui/MultiSelect';
import { PlusIcon, XMarkIcon } from '@heroicons/react/24/outline';
import { AccountConditionPicker } from '@/components/reports/AccountConditionPicker';
import { categoryPickerIcon } from '@/components/categories/CategoryPickerIcon';
import { payeeOptionIcon } from '@/components/payees/withPayeeIcons';
import { NEW_TAG_MATCH_RULE, TagPatternEditor } from '@/components/reports/TagPatternEditor';

interface FilterBuilderProps {
  value: FilterGroup[];
  onChange: (groups: FilterGroup[]) => void;
  accounts: Account[];
  categories: Category[];
  payees: Payee[];
  tags: Tag[];
}

const ENTITY_FIELDS: FilterField[] = ['account', 'category', 'payee', 'tag'];

const NONE_CHOSEN: string[] = [];

const chosenIds = (condition: FilterCondition): string[] =>
  Array.isArray(condition.value)
    ? condition.value
    : condition.value
      ? [condition.value]
      : NONE_CHOSEN;

export function FilterBuilder({ value, onChange, accounts, categories, payees, tags }: FilterBuilderProps) {
  const t = useTranslations('reports');

  const FIELD_OPTIONS: { value: FilterField; label: string }[] = [
    { value: 'account', label: t('filterBuilder.fieldAccount') },
    { value: 'category', label: t('filterBuilder.fieldCategory') },
    { value: 'payee', label: t('filterBuilder.fieldPayee') },
    { value: 'tag', label: t('filterBuilder.fieldTag') },
    { value: 'tagPattern', label: t('filterBuilder.fieldTagPattern') },
    { value: 'text', label: t('filterBuilder.fieldText') },
  ];

  const categoryOptions: MultiSelectOption[] = useMemo(() => {
    const specialOptions: MultiSelectOption[] = [
      { value: 'uncategorized', label: t('filterBuilder.categoryUncategorized') },
      { value: 'transfer', label: t('filterBuilder.categoryTransfers') },
    ];
    const buildOptions = (parentId: string | null = null): MultiSelectOption[] => {
      return categories
        .filter(c => c.parentId === parentId)
        .sort((a, b) => a.name.localeCompare(b.name))
        .flatMap(cat => {
          const children = buildOptions(cat.id);
          return [{
            value: cat.id,
            label: cat.name,
            icon: categoryPickerIcon(cat),
            parentId: cat.parentId,
            children: children.length > 0 ? children : undefined,
          }];
        });
    };
    return [...specialOptions, ...buildOptions()];
   
  }, [categories, t]);

  const payeeOptions: MultiSelectOption[] = useMemo(() =>
    [...payees]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((p) => ({ value: p.id, label: p.name, icon: payeeOptionIcon(p) })),
    [payees]
  );

  const tagOptions: MultiSelectOption[] = useMemo(() =>
    [...tags]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((t) => ({ value: t.id, label: t.name })),
    [tags]
  );

  const getValueOptions = (field: FilterField): MultiSelectOption[] => {
    switch (field) {
      case 'category':
        return categoryOptions;
      case 'payee':
        return payeeOptions;
      case 'tag':
        return tagOptions;
      default:
        return [];
    }
  };

  const addGroup = () => {
    onChange([...value, { conditions: [{ field: 'category', value: [] }] }]);
  };

  const removeGroup = (groupIndex: number) => {
    onChange(value.filter((_, i) => i !== groupIndex));
  };

  const addCondition = (groupIndex: number) => {
    const updated = value.map((group, i) => {
      if (i !== groupIndex) return group;
      return {
        ...group,
        conditions: [...group.conditions, { field: 'category' as FilterField, value: [] as string[] }],
      };
    });
    onChange(updated);
  };

  const removeCondition = (groupIndex: number, conditionIndex: number) => {
    const updated = value.map((group, i) => {
      if (i !== groupIndex) return group;
      const newConditions = group.conditions.filter((_, ci) => ci !== conditionIndex);
      return { ...group, conditions: newConditions };
    });
    // Remove group if no conditions left
    onChange(updated.filter((g) => g.conditions.length > 0));
  };

  const updateCondition = (
    groupIndex: number,
    conditionIndex: number,
    update: Partial<FilterCondition>,
  ) => {
    const updated = value.map((group, i) => {
      if (i !== groupIndex) return group;
      return {
        ...group,
        conditions: group.conditions.map((cond, ci) => {
          if (ci !== conditionIndex) return cond;
          const newCond = { ...cond, ...update };
          // Reset value when field changes
          if (update.field && update.field !== cond.field) {
            newCond.value = ENTITY_FIELDS.includes(update.field) ? [] : '';
            delete newCond.exclude;
            if (update.field === 'tagPattern') newCond.tagRules = [{ ...NEW_TAG_MATCH_RULE }];
            else delete newCond.tagRules;
          }
          return newCond;
        }),
      };
    });
    onChange(updated);
  };

  if (value.length === 0) {
    return (
      <div className="text-center py-6">
        <p className="text-sm text-gray-500 dark:text-gray-400 mb-3">
          {t('filterBuilder.noFilters')}
        </p>
        <button
          type="button"
          onClick={addGroup}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-900/30 hover:bg-blue-100 dark:hover:bg-blue-900/50 rounded-md transition-colors"
        >
          <PlusIcon className="h-4 w-4" aria-hidden="true" />
          {t('filterBuilder.addFilterGroup')}
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {value.map((group, gi) => (
        <div key={gi}>
          {gi > 0 && (
            <div className="flex items-center justify-center py-2">
              <Badge variant="amber" className="font-semibold">
                AND
              </Badge>
            </div>
          )}
          <div className="border border-gray-200 dark:border-gray-600 rounded-lg p-3 relative">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wide">
                {t('filterBuilder.matchAny')}
              </span>
              <button
                type="button"
                onClick={() => removeGroup(gi)}
                className="p-1 text-gray-400 hover:text-red-500 dark:hover:text-red-400 transition-colors"
                title={t('filterBuilder.removeGroup')}
              >
                <XMarkIcon className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <div className="space-y-2">
              {group.conditions.map((condition, ci) => (
                <div key={ci}>
                  {ci > 0 && (
                    <div className="flex items-center justify-center py-1">
                      <Badge variant="blue">
                        OR
                      </Badge>
                    </div>
                  )}
                  <div className="grid grid-cols-[auto_1fr_auto] items-start gap-2">
                    <select
                      value={condition.field}
                      onChange={(e) =>
                        updateCondition(gi, ci, { field: e.target.value as FilterField })
                      }
                      className="rounded-md border border-gray-300 shadow-sm px-2 py-1.5 text-sm dark:bg-gray-800 dark:border-gray-600 dark:text-gray-100 focus:border-blue-500 focus:ring-1 focus:ring-blue-500 focus:outline-none mt-0.5"
                    >
                      {FIELD_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>

                    {condition.field === 'tagPattern' ? (
                      <TagPatternEditor
                        rules={condition.tagRules ?? []}
                        onChange={(tagRules) => updateCondition(gi, ci, { tagRules })}
                        tags={tags}
                      />
                    ) : condition.field === 'text' ? (
                      <input
                        type="text"
                        value={condition.value as string}
                        onChange={(e) => updateCondition(gi, ci, { value: e.target.value })}
                        placeholder={t('filterBuilder.searchTextPlaceholder')}
                        className="min-w-0 rounded-md border border-gray-300 shadow-sm px-2 py-1.5 text-sm dark:bg-gray-800 dark:border-gray-600 dark:text-gray-100 dark:placeholder-gray-400 focus:border-blue-500 focus:ring-1 focus:ring-blue-500 focus:outline-none"
                      />
                    ) : condition.field === 'account' ? (
                      <AccountConditionPicker
                        accounts={accounts}
                        accountIds={chosenIds(condition)}
                        onChange={(accountIds) => updateCondition(gi, ci, { value: accountIds })}
                        placeholder={t('filterBuilder.selectPlaceholder.account')}
                      />
                    ) : (
                      <MultiSelect
                        options={getValueOptions(condition.field)}
                        value={chosenIds(condition)}
                        onChange={(values) => updateCondition(gi, ci, { value: values })}
                        {...(condition.field === 'payee'
                          ? {
                              // "Every payee but these": saved as the payees
                              // left out with `exclude` (FilterCondition).
                              exclude: condition.exclude === true,
                              onSelectionChange: (values: string[], exclude: boolean) =>
                                updateCondition(gi, ci, exclude ? { value: values, exclude: true } : { value: values, exclude: undefined }),
                              allLabel: t('filterBuilder.allPayees'),
                              allExceptLabel: (count: number) => t('filterBuilder.allPayeesExcept', { count }),
                              allExcludedLabel: t('filterBuilder.onlyNoPayee'),
                            }
                          : {})}
                        placeholder={t(`filterBuilder.selectPlaceholder.${condition.field}`)}
                      />
                    )}

                    <button
                      type="button"
                      onClick={() => removeCondition(gi, ci)}
                      className="flex-shrink-0 p-1 text-gray-400 hover:text-red-500 dark:hover:text-red-400 transition-colors mt-0.5"
                      title={t('filterBuilder.removeCondition')}
                    >
                      <XMarkIcon className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
            <button
              type="button"
              onClick={() => addCondition(gi)}
              className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300 transition-colors"
            >
              <PlusIcon className="h-3.5 w-3.5" aria-hidden="true" />
              {t('filterBuilder.addOrCondition')}
            </button>
          </div>
        </div>
      ))}

      <button
        type="button"
        onClick={addGroup}
        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-900/30 hover:bg-blue-100 dark:hover:bg-blue-900/50 rounded-md transition-colors"
      >
        <PlusIcon className="h-4 w-4" aria-hidden="true" />
        {t('filterBuilder.addAndGroup')}
      </button>
    </div>
  );
}
