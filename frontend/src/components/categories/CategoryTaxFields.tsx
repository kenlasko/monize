"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import toast from "react-hot-toast";
import { useFieldArray, useWatch, type UseFormReturn } from "react-hook-form";
import { NumericInput } from "@/components/ui/NumericInput";
import { Select } from "@/components/ui/Select";
import { ToggleSwitch } from "@/components/ui/ToggleSwitch";
import { taxFormsApi } from "@/lib/tax-forms";
import { tagsApi } from "@/lib/tags";
import { payeesApi } from "@/lib/payees";
import { payeeOptionIcon } from "@/components/payees/withPayeeIcons";
import { buildTagOptions } from "@/lib/tag-options";
import type { MultiSelectOption } from "@/components/ui/MultiSelect";
import { getErrorMessage } from "@/lib/errors";
import { createLogger } from "@/lib/logger";
import {
  TAX_TREATMENTS_BY_TYPE,
  defaultTaxTreatment,
  treatmentTakesPercentage,
} from "@/lib/category-tax";
import type { CategoryType } from "@/lib/category-type";
import type { TaxForm } from "@/types/tax-form";
import {
  MAX_CATEGORY_TAX_LINES,
  emptyTaxLine,
  type CategoryFormData,
} from "./categoryFormSchema";
import { CategoryTaxLineFields } from "./CategoryTaxLineFields";
import { AddLineFooterButton } from "@/components/transactions/SplitLineButtons";
import { TOUR_ANCHORS, tourAnchor } from '@/lib/tours/anchors';

const logger = createLogger("CategoryTaxFields");

interface CategoryTaxFieldsProps {
  form: UseFormReturn<CategoryFormData>;
  type: CategoryType;
  /** How many subcategories the edited category has; above 0 offers "apply to". */
  descendantCount: number;
}

/**
 * The category form's Tax section (docs/specs/category-tax-groups.md
 * section 11). Unticking "Include on tax reports" only greys the fields out:
 * their values are kept (CT-4). A category may be on several tax form lines,
 * on one form or on several (issue #3016): one row each, in order.
 */
export function CategoryTaxFields({
  form,
  type,
  descendantCount,
}: CategoryTaxFieldsProps) {
  const t = useTranslations("categories.form");
  const tt = useTranslations("categories.list.taxTreatment");
  const { control, setValue, getValues, formState } = form;
  const { errors } = formState;
  const { fields, append, remove } = useFieldArray({
    control,
    name: "taxLines",
  });
  // The rows as they stand now: an inline create writes to its row by the
  // row's id once the request answers, since a row above it may have been
  // removed while it was in flight.
  const fieldsRef = useRef(fields);
  useEffect(() => {
    fieldsRef.current = fields;
  }, [fields]);
  const indexOfRow = (rowId: string) =>
    fieldsRef.current.findIndex((field) => field.id === rowId);
  const include = useWatch({ control, name: "taxInclude" });
  const treatment = useWatch({ control, name: "taxTreatment" });
  const percentage = useWatch({ control, name: "taxPercentage" });
  const apply = useWatch({ control, name: "applyTaxToDescendants" });
  const [forms, setForms] = useState<TaxForm[]>([]);
  const [tagOptions, setTagOptions] = useState<MultiSelectOption[]>([]);
  const [payeeOptions, setPayeeOptions] = useState<MultiSelectOption[]>([]);
  const disabled = !include;

  // The tags a line may require (issue #3021), A-Z: a requirement, not a tag
  // applied to a transaction, so no recent-first order.
  useEffect(() => {
    let cancelled = false;
    tagsApi
      .getAll()
      .then((all) => {
        if (!cancelled) setTagOptions(buildTagOptions(all, {}));
      })
      .catch((error) => {
        logger.error(error);
        if (!cancelled) toast.error(getErrorMessage(error, t("tagsLoadFailed")));
      });
    return () => {
      cancelled = true;
    };
  }, [t]);

  // The payees a line may count or leave out (issue #3044), A-Z, inactive
  // ones included, since a line may already name one.
  useEffect(() => {
    let cancelled = false;
    payeesApi
      .getAll()
      .then((all) => {
        if (cancelled) return;
        setPayeeOptions(
          [...all]
            .sort((a, b) => a.name.localeCompare(b.name))
            .map((p) => ({ value: p.id, label: p.name, icon: payeeOptionIcon(p) })),
        );
      })
      .catch((error) => {
        logger.error(error);
        if (!cancelled) toast.error(getErrorMessage(error, t("payeesLoadFailed")));
      });
    return () => {
      cancelled = true;
    };
  }, [t]);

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

  const touch = { shouldDirty: true } as const;

  const handleInclude = (checked: boolean) => {
    setValue("taxInclude", checked, touch);
    if (!checked) return;
    // A line with no treatment of its own follows this one (issue #3047).
    if (!treatment) setValue("taxTreatment", defaultTaxTreatment(type), touch);
  };

  // A new line starts with the category's treatment (issue #3047), as one
  // added from elsewhere does on the server.
  const addLine = () =>
    append(
      emptyTaxLine({
        taxTreatment: treatment || (include ? defaultTaxTreatment(type) : ""),
        taxPercentage: treatment && treatmentTakesPercentage(treatment) ? (percentage ?? "") : "",
      }),
    );

  const handleTreatment = (next: string) => {
    setValue("taxTreatment", next, touch);
    if (!treatmentTakesPercentage(next)) setValue("taxPercentage", "", touch);
  };

  const handleCreateForm = useCallback(
    async (rowId: string, name: string) => {
      if (!name) return;
      try {
        const created = await taxFormsApi.create({ name });
        setForms((current) => [
          ...current,
          { ...created, lines: created.lines ?? [] },
        ]);
        const index = indexOfRow(rowId);
        if (index < 0) return;
        setValue(`taxLines.${index}.taxFormId`, created.id, touch);
        setValue(`taxLines.${index}.taxFormLineId`, "", touch);
      } catch (error) {
        logger.error(error);
        toast.error(getErrorMessage(error, t("taxFormCreateFailed")));
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [setValue, t],
  );

  const handleCreateLine = useCallback(
    async (rowId: string, name: string) => {
      const formId = getValues(`taxLines.${indexOfRow(rowId)}.taxFormId`);
      if (!name || !formId) return;
      try {
        const created = await taxFormsApi.createLine(formId, { name });
        setForms((current) =>
          current.map((f) =>
            f.id === formId ? { ...f, lines: [...f.lines, created] } : f,
          ),
        );
        // Only onto the row it was created for, still on that form.
        const index = indexOfRow(rowId);
        if (index < 0 || getValues(`taxLines.${index}.taxFormId`) !== formId)
          return;
        setValue(`taxLines.${index}.taxFormLineId`, created.id, touch);
      } catch (error) {
        logger.error(error);
        toast.error(getErrorMessage(error, t("taxLineCreateFailed")));
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [getValues, setValue, t],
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
        {/* A category on tax form lines is treated per line (issue #3047);
            its own treatment applies only while it is on none. */}
        {fields.length === 0 && (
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
        )}

        <fieldset className="space-y-3">
          <legend className="mb-1 block text-sm font-medium text-gray-700 dark:text-gray-300">
            {t("taxLinesLegend")}
          </legend>
          {fields.length === 0 ? (
            <p className="text-sm text-gray-500 dark:text-gray-400">
              {t("taxLinesEmpty")}
            </p>
          ) : (
            <p className="text-sm text-gray-500 dark:text-gray-400">
              {t("taxLinesTreatmentHint")}
            </p>
          )}
          {fields.map((field, index) => (
            <CategoryTaxLineFields
              key={field.id}
              form={form}
              index={index}
              forms={forms}
              type={type}
              tagOptions={tagOptions}
              payeeOptions={payeeOptions}
              disabled={disabled}
              onRemove={() => remove(index)}
              onCreateForm={(name) => handleCreateForm(field.id, name)}
              onCreateLine={(name) => handleCreateLine(field.id, name)}
            />
          ))}
          {(errors.taxLines?.root?.message ?? errors.taxLines?.message) && (
            <p className="text-sm text-red-600 dark:text-red-400" role="alert">
              {errors.taxLines?.root?.message ?? errors.taxLines?.message}
            </p>
          )}
          {fields.length < MAX_CATEGORY_TAX_LINES && (
            <AddLineFooterButton
              onClick={addLine}
              disabled={disabled}
              label={t("taxLineAdd")}
            />
          )}
        </fieldset>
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
