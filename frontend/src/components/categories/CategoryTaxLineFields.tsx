"use client";

import { useMemo } from "react";
import { useTranslations } from "next-intl";
import { useNumberFormat } from "@/hooks/useNumberFormat";
import { Controller, useWatch, type UseFormReturn } from "react-hook-form";
import { Combobox } from "@/components/ui/Combobox";
import { Input } from "@/components/ui/Input";
import { MultiSelect, type MultiSelectOption } from "@/components/ui/MultiSelect";
import { NumericInput } from "@/components/ui/NumericInput";
import { Select } from "@/components/ui/Select";
import { TAX_TREATMENTS_BY_TYPE, defaultTaxTreatment, treatmentTakesPercentage } from "@/lib/category-tax";
import type { CategoryType } from "@/lib/category-type";
import { RemoveSplitLineButton } from "@/components/transactions/SplitLineButtons";
import type { TaxForm } from "@/types/tax-form";
import {
  MAX_CATEGORY_TAX_LINE_PAYEES,
  payeeRuleFromSelection,
  type CategoryFormData,
} from "./categoryFormSchema";

interface CategoryTaxLineFieldsProps {
  form: UseFormReturn<CategoryFormData>;
  index: number;
  forms: TaxForm[];
  /** The category's type: the treatments the line may carry (CT-1). */
  type: CategoryType;
  /** The user's tags, for the ones this line requires (issue #3021). */
  tagOptions: MultiSelectOption[];
  /** The user's payees, for the ones this line counts or leaves out (issue #3044). */
  payeeOptions: MultiSelectOption[];
  disabled: boolean;
  onRemove: () => void;
  /** Creates a form named `name` and puts it on this row. */
  onCreateForm: (name: string) => void;
  /** Creates a line named `name` on this row's form and puts it on this row. */
  onCreateLine: (name: string) => void;
}

/**
 * One tax form line of a category (issue #3016): a form, optionally one of
 * its lines, optionally a copy, and the tags the line requires (issue
 * #3021): with any, the category counts on the line only for a transaction
 * or split line carrying one of them; and the payees it counts (issue
 * #3044): ticked payees only, or with Select all every payee but the ones
 * unticked, as the register's payee filter reads them. Changing the form
 * clears the line, which belongs to the form it was picked from (CT-2). Each
 * line carries its own treatment and percentage (issue #3047), on the row
 * after the form and line: a category may be treated differently on each
 * form.
 */
export function CategoryTaxLineFields({
  form,
  index,
  forms,
  type,
  tagOptions,
  payeeOptions,
  disabled,
  onRemove,
  onCreateForm,
  onCreateLine,
}: CategoryTaxLineFieldsProps) {
  const t = useTranslations("categories.form");
  const tt = useTranslations("categories.list.taxTreatment");
  const tl = useTranslations("categories.list");
  const { formatPercentTrimmed } = useNumberFormat();
  const { control, register, setValue, formState } = form;
  const errors = formState.errors.taxLines?.[index];
  const formId = useWatch({ control, name: `taxLines.${index}.taxFormId` });
  const lineId = useWatch({ control, name: `taxLines.${index}.taxFormLineId` });
  const treatment = useWatch({ control, name: `taxLines.${index}.taxTreatment` });
  const percentage = useWatch({ control, name: `taxLines.${index}.taxPercentage` });
  const categoryTreatment = useWatch({ control, name: 'taxTreatment' });
  const included = useWatch({ control, name: 'taxInclude' });
  const categoryPercentage = useWatch({ control, name: 'taxPercentage' });
  // What a following line reports under: the category's treatment, or, on a
  // category included with none, its type's default, which the save gives it.
  const followed = categoryTreatment || (included ? defaultTaxTreatment(type) : '');
  const payeeMode = useWatch({ control, name: `taxLines.${index}.payeeMode` });
  const payeeIds = useWatch({ control, name: `taxLines.${index}.payeeIds` });
  const ordinal = index + 1;
  const touch = { shouldDirty: true } as const;

  // A form is found by its name or by any of its lines' names and numbers.
  const formOptions = useMemo(
    () =>
      forms.map((f) => ({
        value: f.id,
        label: f.name,
        keywords: f.lines.flatMap((l) => [
          l.name,
          ...(l.lineNumber ? [l.lineNumber] : []),
        ]),
      })),
    [forms],
  );
  const lineOptions = useMemo(
    () =>
      (forms.find((f) => f.id === formId)?.lines ?? []).map((l) => ({
        value: l.id,
        label: l.lineNumber ? `${l.lineNumber} ${l.name}` : l.name,
      })),
    [forms, formId],
  );

  // An empty treatment saves the line following the category's own (issue
  // #3047), which the form hides while the category has lines: the option
  // names it, with the percentage it claims, rather than claiming the line
  // has none.
  const followedPercent =
    followed === categoryTreatment && treatmentTakesPercentage(followed) && categoryPercentage !== ''
      ? formatPercentTrimmed(Number(categoryPercentage))
      : null;
  const followedLabel = !followed
    ? ''
    : followedPercent !== null && (followed === 'DEDUCTIBLE' || followed === 'CREDIT')
      ? tl(`taxTreatmentPercent.${followed}`, { percent: followedPercent })
      : tt(followed);
  const treatmentOptions = [
    {
      value: "",
      label: followedLabel
        ? t("taxLineTreatmentFollows", { treatment: followedLabel })
        : t("taxTreatmentNone"),
    },
    ...TAX_TREATMENTS_BY_TYPE[type].map((value) => ({
      value,
      label: tt(value),
    })),
  ];

  const handleTreatment = (next: string) => {
    setValue(`taxLines.${index}.taxTreatment`, next, touch);
    if (!treatmentTakesPercentage(next)) {
      setValue(`taxLines.${index}.taxPercentage`, "", touch);
    }
  };

  const handleFormChange = (id: string) => {
    if (id === formId) return;
    setValue(`taxLines.${index}.taxFormId`, id, touch);
    setValue(`taxLines.${index}.taxFormLineId`, "", touch);
  };

  return (
    <div
      className="relative space-y-3 rounded-md border border-gray-200 p-3 dark:border-gray-700"
      data-testid="category-tax-line"
    >
      <div className="absolute top-2 right-2">
        <RemoveSplitLineButton
          onClick={onRemove}
          disabled={disabled}
          title={t("taxLineRemove", { index: ordinal })}
        />
      </div>
      <div className="grid grid-cols-1 gap-4 pr-8 sm:grid-cols-2">
        <Combobox
          label={t("taxFormLabel")}
          placeholder={t("taxFormPlaceholder")}
          options={formOptions}
          value={formId ?? ""}
          onChange={handleFormChange}
          onCreateNew={onCreateForm}
          disabled={disabled}
          error={errors?.taxFormId?.message}
          allowCustomValue
          valueIsId
          usePortal
        />

        <Combobox
          label={t("taxLineLabel")}
          placeholder={t("taxLinePlaceholder")}
          options={lineOptions}
          value={lineId ?? ""}
          onChange={(id) =>
            setValue(`taxLines.${index}.taxFormLineId`, id, touch)
          }
          onCreateNew={onCreateLine}
          disabled={disabled || !formId}
          allowCustomValue
          valueIsId
          usePortal
        />
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Select
          id={`category-tax-line-treatment-${index}`}
          label={t("taxTreatmentLabel")}
          options={treatmentOptions}
          value={treatment ?? ""}
          disabled={disabled}
          onChange={(e) => handleTreatment(e.target.value)}
          error={errors?.taxTreatment?.message}
        />
        {treatmentTakesPercentage(treatment) && (
          <NumericInput
            id={`category-tax-line-percentage-${index}`}
            label={t("taxPercentageLabel")}
            value={percentage === "" || percentage == null ? undefined : Number(percentage)}
            onChange={(v) =>
              setValue(
                `taxLines.${index}.taxPercentage`,
                v === undefined ? "" : String(v),
                touch,
              )
            }
            decimalPlaces={2}
            max={100}
            disabled={disabled}
            error={errors?.taxPercentage?.message}
          />
        )}
      </div>

      <Input
        id={`category-tax-line-copy-${index}`}
        label={t("taxCopyLabel")}
        placeholder={t("taxCopyPlaceholder")}
        disabled={disabled}
        error={errors?.taxFormCopy?.message}
        {...register(`taxLines.${index}.taxFormCopy`)}
      />

      <div>
        <Controller
          control={control}
          name={`taxLines.${index}.requiredTagIds`}
          render={({ field }) => (
            <MultiSelect
              label={t("taxRequiredTagsLabel")}
              placeholder={t("taxRequiredTagsPlaceholder")}
              options={tagOptions}
              value={field.value ?? []}
              onChange={field.onChange}
              disabled={disabled}
              error={errors?.requiredTagIds?.message}
            />
          )}
        />
        <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
          {t("taxRequiredTagsHint")}
        </p>
      </div>

      <div>
        <MultiSelect
          label={t("taxPayeesLabel")}
          placeholder={t("taxPayeesPlaceholder")}
          options={payeeOptions}
          value={payeeMode === "any" ? [] : (payeeIds ?? [])}
          exclude={payeeMode === "except"}
          onSelectionChange={(values, exclude) => {
            const rule = payeeRuleFromSelection(values, exclude);
            setValue(`taxLines.${index}.payeeMode`, rule.payeeMode, touch);
            setValue(`taxLines.${index}.payeeIds`, rule.payeeIds, touch);
          }}
          allLabel={t("taxPayeesAll")}
          allExceptLabel={(count) => t("taxPayeesAllExcept", { count })}
          allExcludedLabel={t("taxPayeesNone")}
          maxSelected={MAX_CATEGORY_TAX_LINE_PAYEES}
          disabled={disabled}
          error={errors?.payeeIds?.message}
        />
        <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
          {t("taxPayeesHint")}
        </p>
      </div>
    </div>
  );
}
