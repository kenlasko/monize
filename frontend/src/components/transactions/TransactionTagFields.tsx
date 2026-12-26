'use client';

import { useTranslations } from 'next-intl';
import { MultiSelect } from '@/components/ui/MultiSelect';
import type { TagKeyField } from '@/lib/tag-options';
import { cn } from '@/lib/utils';
import type { TransactionFormModel } from './useTransactionFormModel';

type TagFieldsModel = Pick<
  TransactionFormModel,
  'tagKeyFields' | 'tagFieldsPending' | 'tagOptions' | 'selectedTagIds' | 'setSelectedTagIds' | 'setShowTagForm'
>;

interface TagKeySelectProps {
  model: TagFieldsModel;
  field: TagKeyField;
  /** The host draws the key beside the field, so the field does not repeat it. */
  hideLabel?: boolean;
}

/**
 * The values of one `key:value` key. It reads and writes only its own tags, so
 * a pick here leaves every other field's tags on the transaction.
 */
export function TagKeySelect({ model, field, hideLabel = false }: TagKeySelectProps) {
  const t = useTranslations('transactions');
  const { selectedTagIds, setSelectedTagIds } = model;
  const own = new Set(field.options.map((option) => option.value));
  return (
    // The group names the key and leaves the button's own name to the value
    // picked: an aria-label on the button would replace it.
    <div role="group" aria-label={field.key} className="min-w-0">
      <MultiSelect
        label={hideLabel ? undefined : field.key}
        options={field.options}
        value={selectedTagIds.filter((id) => own.has(id))}
        onChange={(values) =>
          setSelectedTagIds((prev) => [...prev.filter((id) => !own.has(id)), ...values])
        }
        placeholder={t('form.placeholders.selectTagValue')}
      />
    </div>
  );
}

/**
 * The key fields side by side, as many to a line as fit; nothing for a user
 * without `key:value` tags on a transaction.
 */
export function TransactionTagKeyFields({
  model,
  className = 'gap-4',
}: {
  model: TagFieldsModel;
  /** The host grid's own gap, so the fields line up with the ones around them. */
  className?: string;
}) {
  if (model.tagKeyFields.length === 0) return null;
  return (
    <div className={cn('grid grid-cols-[repeat(auto-fit,minmax(9rem,1fr))]', className)}>
      {model.tagKeyFields.map((field) => (
        <TagKeySelect key={field.key} model={model} field={field} />
      ))}
    </div>
  );
}

/** The Tags field: every tag no key field holds, and the way to a new one. */
export function TransactionTagsSelect({
  model,
  hideLabel = false,
}: {
  model: TagFieldsModel;
  hideLabel?: boolean;
}) {
  const t = useTranslations('transactions');
  const {
    tagKeyFields,
    tagFieldsPending,
    tagOptions,
    selectedTagIds,
    setSelectedTagIds,
    setShowTagForm,
  } = model;
  const keyed = new Set(tagKeyFields.flatMap((field) => field.options.map((o) => o.value)));
  const label = t('form.fields.tags');
  return (
    <MultiSelect
      label={hideLabel ? undefined : label}
      ariaLabel={hideLabel ? label : undefined}
      options={tagOptions}
      value={selectedTagIds.filter((id) => !keyed.has(id))}
      onChange={(values) =>
        setSelectedTagIds((prev) => [...prev.filter((id) => keyed.has(id)), ...values])
      }
      placeholder={t('form.placeholders.selectTags')}
      disabled={tagFieldsPending}
      onCreateNew={() => setShowTagForm(true)}
      createNewLabel={t('form.placeholders.createNewTag')}
    />
  );
}
