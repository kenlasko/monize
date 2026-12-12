"use client";

import { useCallback, useEffect, useState } from "react";
import { PlusIcon } from "@heroicons/react/20/solid";
import { useTranslations } from "next-intl";
import toast from "react-hot-toast";
import { Combobox } from "@/components/ui/Combobox";
import { categoryGroupsApi } from "@/lib/category-groups";
import { getErrorMessage } from "@/lib/errors";
import { createLogger } from "@/lib/logger";
import { NewCategoryGroupModal } from "@/components/categories/NewCategoryGroupModal";
import type { CategoryGroup } from "@/types/category";

const logger = createLogger("CategoryGroupSelect");

interface CategoryGroupSelectProps {
  /** The chosen group's id, or '' for none (the category inherits its parent's). */
  value: string;
  onChange: (groupId: string) => void;
  /** The group an unset category inherits from its parent, shown as a hint. */
  inheritedName?: string | null;
  /** The name to show for `value` before the groups load. */
  initialName?: string;
}

/**
 * The category form's Category group field: a searchable select over the
 * user's groups. Typing a name that is not a group offers a Create row that
 * makes it at once, as the transaction form's payee field does; the "New
 * group" link opens a modal for a name and a description.
 */
export function CategoryGroupSelect({
  value,
  onChange,
  inheritedName,
  initialName,
}: CategoryGroupSelectProps) {
  const t = useTranslations("categories.form");
  const [groups, setGroups] = useState<CategoryGroup[]>([]);
  const [creating, setCreating] = useState<string | null>(null);
  // Remounts the picker when the modal is cancelled, so the name typed into
  // it does not stay on show over a value that never changed.
  const [pickerKey, setPickerKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    categoryGroupsApi
      .getAll()
      .then((all) => {
        if (!cancelled) setGroups(all);
      })
      .catch((error) => {
        logger.error(error);
        if (!cancelled)
          toast.error(getErrorMessage(error, t("groupLoadFailed")));
      });
    return () => {
      cancelled = true;
    };
  }, [t]);

  const handleCreate = useCallback(
    async (name: string) => {
      if (!name) return;
      try {
        const created = await categoryGroupsApi.create({ name });
        setGroups((current) => [...current, created]);
        onChange(created.id);
      } catch (error) {
        logger.error(error);
        toast.error(getErrorMessage(error, t("groupCreateFailed")));
      }
    },
    [onChange, t],
  );

  const handleCreated = useCallback(
    (created: CategoryGroup) => {
      setGroups((current) => [...current, created]);
      setCreating(null);
      setPickerKey((k) => k + 1);
      onChange(created.id);
    },
    [onChange],
  );

  const handleCancelCreate = () => {
    setCreating(null);
    setPickerKey((k) => k + 1);
  };

  return (
    <div>
      <Combobox
        key={pickerKey}
        label={t("groupLabel")}
        placeholder={t("groupPlaceholder")}
        options={groups.map((g) => ({ value: g.id, label: g.name }))}
        value={value}
        initialDisplayValue={initialName}
        onChange={(id) => onChange(id)}
        onCreateNew={handleCreate}
        allowCustomValue
        valueIsId
        usePortal
      />
      <div className="mt-1 flex items-start justify-between gap-2">
        <p className="text-xs text-gray-500">
          {!value && inheritedName
            ? t("groupInheritedFrom", { name: inheritedName })
            : null}
        </p>
        <button
          type="button"
          onClick={() => setCreating("")}
          className="inline-flex flex-shrink-0 items-center gap-0.5 rounded text-xs font-medium text-blue-600 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:text-blue-400"
        >
          <PlusIcon className="h-3.5 w-3.5" aria-hidden="true" />
          {t("groupNew")}
        </button>
      </div>
      <NewCategoryGroupModal
        isOpen={creating !== null}
        initialName={creating ?? ""}
        onClose={handleCancelCreate}
        onCreated={handleCreated}
      />
    </div>
  );
}
