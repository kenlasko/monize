"use client";

import { useCallback, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import toast from "react-hot-toast";
import { Combobox } from "@/components/ui/Combobox";
import { categoryGroupsApi } from "@/lib/category-groups";
import { getErrorMessage } from "@/lib/errors";
import { createLogger } from "@/lib/logger";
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
 * makes it at once, as the transaction form's payee field does.
 */
export function CategoryGroupSelect({
  value,
  onChange,
  inheritedName,
  initialName,
}: CategoryGroupSelectProps) {
  const t = useTranslations("categories.form");
  const [groups, setGroups] = useState<CategoryGroup[]>([]);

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

  return (
    <div>
      <Combobox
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
      {!value && inheritedName && (
        <p className="mt-1 text-xs text-gray-500">
          {t("groupInheritedFrom", { name: inheritedName })}
        </p>
      )}
    </div>
  );
}
