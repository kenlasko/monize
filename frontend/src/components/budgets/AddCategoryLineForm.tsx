"use client";

import { useMemo } from "react";
import { useTranslations } from "next-intl";
import { useForm, useWatch, Controller } from "react-hook-form";
import "@/lib/zodConfig";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { FormActions } from "@/components/ui/FormActions";
import { CurrencyInput } from "@/components/ui/CurrencyInput";
import { NumericInput } from "@/components/ui/NumericInput";
import { Combobox } from "@/components/ui/Combobox";
import { entryDecimalPlaces, getCurrencySymbol } from "@/lib/format";
import { buildCategoryPickerOptions } from "@/lib/categoryUtils";
import { isIncomeCategory } from "@/lib/category-type";
import { IncludeSubcategoriesToggle } from "./IncludeSubcategoriesToggle";
import type { Category } from "@/types/category";
import type { BudgetType, CreateBudgetCategoryData } from "@/types/budget";
import { BudgetAmountPeriodNote } from "./BudgetAmountPeriodNote";

const buildSchema = (t: (key: string) => string) =>
  z.object({
    categoryId: z.string().min(1, t("addCategoryForm.categoryRequired")),
    amount: z.number().min(0, t("categoryValidation.amountMin")),
    includeSubcategories: z.boolean(),
  });

type AddCategoryLineFormData = z.infer<ReturnType<typeof buildSchema>>;

interface AddCategoryLineFormProps {
  /** Every category of the person's, for the "Parent: Child" labels and the subcategory check. */
  categories: Category[];
  /** The ids the budget already has a line on: not offered again. */
  linedCategoryIds: ReadonlySet<string>;
  currencyCode: string;
  /**
   * The budget is income-linked: an expense line's amount is a percentage of
   * income there (the server reads it so), an income line's still an amount.
   */
  incomeLinked?: boolean;
  /** The budget's type; an Annual or Pay Period budget names the amount's period. */
  budgetType?: BudgetType;
  onSave: (data: CreateBudgetCategoryData) => Promise<void>;
  onCancel: () => void;
  isSaving?: boolean;
}

/**
 * Adds a category line to a budget, a parent category included
 * (docs/specs/budget-subcategory-rollup.md section 7). An Income category
 * makes an income line; a category with subcategories offers "Include
 * subcategories".
 */
export function AddCategoryLineForm({
  categories,
  linedCategoryIds,
  currencyCode,
  incomeLinked = false,
  budgetType,
  onSave,
  onCancel,
  isSaving = false,
}: AddCategoryLineFormProps) {
  const t = useTranslations("budgets");
  const {
    handleSubmit,
    control,
    formState: { errors },
  } = useForm<AddCategoryLineFormData>({
    resolver: zodResolver(buildSchema(t)),
    defaultValues: { categoryId: "", amount: 0, includeSubcategories: false },
  });

  const categoryId = useWatch({ control, name: "categoryId" });
  const options = useMemo(
    () =>
      buildCategoryPickerOptions(categories, "category", (category, label) => ({
        value: category.id,
        label,
      })).filter((option) => !linedCategoryIds.has(option.value)),
    [categories, linedCategoryIds],
  );
  const parentIds = useMemo(
    () =>
      new Set(
        categories.map((c) => c.parentId).filter((id): id is string => !!id),
      ),
    [categories],
  );
  const hasSubcategories = categoryId !== "" && parentIds.has(categoryId);
  const chosen = categories.find((c) => c.id === categoryId);
  const isPercent =
    incomeLinked && !(chosen !== undefined && isIncomeCategory(chosen));

  const onSubmit = (data: AddCategoryLineFormData) => {
    const category = categories.find((c) => c.id === data.categoryId);
    return onSave({
      categoryId: data.categoryId,
      amount: data.amount,
      isIncome: category !== undefined && isIncomeCategory(category),
      includeSubcategories: hasSubcategories && data.includeSubcategories,
    });
  };

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
      <p className="text-sm text-gray-500 dark:text-gray-400">
        {t("addCategoryForm.hint")}
      </p>
      <Controller
        name="categoryId"
        control={control}
        render={({ field }) => (
          <Combobox
            label={t("addCategoryForm.category")}
            aria-label={t("addCategoryForm.category")}
            placeholder={t("addCategoryForm.categoryPlaceholder")}
            options={options}
            value={field.value}
            onChange={(value) => field.onChange(value)}
            error={errors.categoryId?.message}
            usePortal
            valueIsId
            openOnFocus={false}
          />
        )}
      />
      <Controller
        name="amount"
        control={control}
        render={({ field }) =>
          isPercent ? (
            <NumericInput
              label={t("addCategoryForm.percentOfIncome")}
              value={field.value}
              onChange={(value) => field.onChange(value ?? 0)}
              onBlur={field.onBlur}
              decimalPlaces={2}
              max={100}
              suffix="%"
              error={errors.amount?.message}
            />
          ) : (
            <CurrencyInput
              label={t("addCategoryForm.amount")}
              value={field.value}
              onChange={(value) => field.onChange(value ?? 0)}
              onBlur={field.onBlur}
              allowNegative={false}
              decimalPlaces={entryDecimalPlaces(currencyCode)}
              prefix={getCurrencySymbol(currencyCode)}
              error={errors.amount?.message}
            />
          )
        }
      />
      {!isPercent && <BudgetAmountPeriodNote budgetType={budgetType} />}
      {hasSubcategories && (
        <Controller
          name="includeSubcategories"
          control={control}
          render={({ field }) => (
            <IncludeSubcategoriesToggle
              checked={field.value}
              onChange={field.onChange}
            />
          )}
        />
      )}
      <FormActions
        onCancel={onCancel}
        submitLabel={t("addCategoryForm.submit")}
        isSubmitting={isSaving}
      />
    </form>
  );
}
