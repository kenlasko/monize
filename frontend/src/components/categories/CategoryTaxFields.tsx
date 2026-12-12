"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import toast from "react-hot-toast";
import { useWatch, type UseFormReturn } from "react-hook-form";
import { Combobox } from "@/components/ui/Combobox";
import { Input } from "@/components/ui/Input";
import { NumericInput } from "@/components/ui/NumericInput";
import { Select } from "@/components/ui/Select";
import { ToggleSwitch } from "@/components/ui/ToggleSwitch";
import { taxFormsApi } from "@/lib/tax-forms";
import { getErrorMessage } from "@/lib/errors";
import { createLogger } from "@/lib/logger";
import {
  TAX_TREATMENTS_BY_TYPE,
  defaultTaxTreatment,
  treatmentTakesPercentage,
} from "@/lib/category-tax";
import type { CategoryType } from "@/lib/category-type";
import type { TaxForm } from "@/types/tax-form";
import type { CategoryFormData } from "./categoryFormSchema";
import { TOUR_ANCHORS, tourAnchor } from '@/lib/tours/anchors';

const logger = createLogger("CategoryTaxFields");

interface CategoryTaxFieldsProps {
  form: UseFormReturn<CategoryFormData>;
  type: CategoryType;
  /** How many subcategories the edited category has; above 0 offers "apply to". */
  descendantCount: number;
  initialFormName?: string;
  initialLineName?: string;
}

/**
 * The category form's Tax section (docs/specs/category-tax-groups.md
 * section 11). Unticking "Include on tax reports" only greys the fields out:
 * their values are kept (CT-4).
 */
export function CategoryTaxFields({
  form,
  type,
  descendantCount,
  initialFormName,
  initialLineName,
}: CategoryTaxFieldsProps) {
  const t = useTranslations("categories.form");
  const tt = useTranslations("categories.list.taxTreatment");
  const { control, register, setValue, formState } = form;
  const { errors } = formState;
  const include = useWatch({ control, name: "taxInclude" });
  const treatment = useWatch({ control, name: "taxTreatment" });
  const formId = useWatch({ control, name: "taxFormId" });
  const lineId = useWatch({ control, name: "taxFormLineId" });
  const percentage = useWatch({ control, name: "taxPercentage" });
  const apply = useWatch({ control, name: "applyTaxToDescendants" });
  const [forms, setForms] = useState<TaxForm[]>([]);
  const disabled = !include;

  useEffect(() => {
    let cancelled = false;
    taxFormsApi
      .getAll()
      .then((all) => {
        if (!cancelled) setForms(all);
      })
      .catch((error) => {
        logger.error(error);
        if (!cancelled)
          toast.error(getErrorMessage(error, t("taxFormLoadFailed")));
      });
    return () => {
      cancelled = true;
    };
  }, [t]);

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

  const touch = { shouldDirty: true } as const;

  const handleInclude = (checked: boolean) => {
    setValue("taxInclude", checked, touch);
    if (checked && !treatment)
      setValue("taxTreatment", defaultTaxTreatment(type), touch);
  };

  const handleTreatment = (next: string) => {
    setValue("taxTreatment", next, touch);
    if (!treatmentTakesPercentage(next)) setValue("taxPercentage", "", touch);
  };

  const handleFormChange = (id: string) => {
    if (id === formId) return;
    setValue("taxFormId", id, touch);
    setValue("taxFormLineId", "", touch);
  };

  const handleCreateForm = useCallback(
    async (name: string) => {
      if (!name) return;
      try {
        const created = await taxFormsApi.create({ name });
        setForms((current) => [
          ...current,
          { ...created, lines: created.lines ?? [] },
        ]);
        setValue("taxFormId", created.id, touch);
        setValue("taxFormLineId", "", touch);
      } catch (error) {
        logger.error(error);
        toast.error(getErrorMessage(error, t("taxFormCreateFailed")));
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [setValue, t],
  );

  const handleCreateLine = useCallback(
    async (name: string) => {
      if (!name || !formId) return;
      try {
        const created = await taxFormsApi.createLine(formId, { name });
        setForms((current) =>
          current.map((f) =>
            f.id === formId ? { ...f, lines: [...f.lines, created] } : f,
          ),
        );
        setValue("taxFormLineId", created.id, touch);
      } catch (error) {
        logger.error(error);
        toast.error(getErrorMessage(error, t("taxLineCreateFailed")));
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [formId, setValue, t],
  );

  const treatmentOptions = [
    { value: "", label: t("taxTreatmentNone") },
    ...TAX_TREATMENTS_BY_TYPE[type].map((value) => ({
      value,
      label: tt(value),
    })),
  ];

  return (
    <fieldset
      className="space-y-4 rounded-lg border border-gray-200 p-3 dark:border-gray-700"
      {...tourAnchor(TOUR_ANCHORS.categoryTaxFields)}
    >
      <legend className="px-1 text-sm font-semibold text-gray-900 dark:text-gray-100">
        {t("taxHeading")}
      </legend>

      <label className="flex w-fit cursor-pointer items-center gap-2 text-sm text-gray-800 dark:text-gray-200">
        <ToggleSwitch
          checked={!!include}
          onChange={handleInclude}
          label={t("taxIncludeLabel")}
        />
        {t("taxIncludeLabel")}
      </label>

      <div
        className={`space-y-4 ${disabled ? "opacity-50" : ""}`}
        aria-disabled={disabled}
      >
        <div className="grid grid-cols-2 gap-4">
          <Select
            label={t("taxTreatmentLabel")}
            options={treatmentOptions}
            value={treatment ?? ""}
            disabled={disabled}
            onChange={(e) => handleTreatment(e.target.value)}
            error={errors.taxTreatment?.message}
          />
          {treatmentTakesPercentage(treatment) && (
            <NumericInput
              label={t("taxPercentageLabel")}
              value={percentage === "" ? undefined : Number(percentage)}
              onChange={(v) =>
                setValue("taxPercentage", v === undefined ? "" : String(v), touch)
              }
              decimalPlaces={2}
              max={100}
              disabled={disabled}
              error={errors.taxPercentage?.message}
            />
          )}
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Combobox
            label={t("taxFormLabel")}
            placeholder={t("taxFormPlaceholder")}
            options={formOptions}
            value={formId ?? ""}
            initialDisplayValue={initialFormName}
            onChange={handleFormChange}
            onCreateNew={handleCreateForm}
            disabled={disabled}
            allowCustomValue
            valueIsId
            usePortal
          />

          <Combobox
            label={t("taxLineLabel")}
            placeholder={t("taxLinePlaceholder")}
            options={lineOptions}
            value={lineId ?? ""}
            initialDisplayValue={initialLineName}
            onChange={(id) => setValue("taxFormLineId", id, touch)}
            onCreateNew={handleCreateLine}
            disabled={disabled || !formId}
            allowCustomValue
            valueIsId
            usePortal
          />
        </div>

        <Input
          label={t("taxCopyLabel")}
          placeholder={t("taxCopyPlaceholder")}
          disabled={disabled}
          error={errors.taxFormCopy?.message}
          {...register("taxFormCopy")}
        />
      </div>

      {descendantCount > 0 && (
        <label className="flex w-fit cursor-pointer items-center gap-2 text-sm text-gray-800 dark:text-gray-200">
          <ToggleSwitch
            checked={!!apply}
            onChange={(next) => setValue("applyTaxToDescendants", next, touch)}
            label={t("taxApplyToSubcategories", { count: descendantCount })}
          />
          {t("taxApplyToSubcategories", { count: descendantCount })}
        </label>
      )}
    </fieldset>
  );
}
