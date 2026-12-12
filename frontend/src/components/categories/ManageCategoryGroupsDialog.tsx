"use client";

import { useCallback, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import "@/lib/zodConfig";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import toast from "react-hot-toast";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Input } from "@/components/ui/Input";
import { Modal } from "@/components/ui/Modal";
import { LoadingSpinner } from "@/components/ui/LoadingSpinner";
import { categoryGroupsApi } from "@/lib/category-groups";
import { getErrorMessage } from "@/lib/errors";
import { createLogger } from "@/lib/logger";
import type { CategoryGroup } from "@/types/category";
import { TABLE_BODY_CLASS } from '@/components/ui/Table';

const logger = createLogger("ManageCategoryGroups");

const buildSchema = (t: (key: string) => string) =>
  z.object({
    name: z.string().trim().min(1, t("validation.nameRequired")).max(255),
  });

type GroupNameData = z.infer<ReturnType<typeof buildSchema>>;

interface GroupNameFormProps {
  initialName?: string;
  submitLabel: string;
  inputLabel: string;
  onSubmit: (name: string) => Promise<void>;
  onCancel?: () => void;
}

/** One name field and its buttons: the create row and the inline rename. */
function GroupNameForm({
  initialName = "",
  submitLabel,
  inputLabel,
  onSubmit,
  onCancel,
}: GroupNameFormProps) {
  const t = useTranslations("categories.groups");
  const tc = useTranslations("common");
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<GroupNameData>({
    resolver: zodResolver(buildSchema(t)),
    defaultValues: { name: initialName },
  });

  const submit = handleSubmit(async (data) => {
    await onSubmit(data.name);
    if (!onCancel) reset({ name: "" });
  });

  return (
    <form onSubmit={submit} className="flex items-start gap-2">
      <div className="flex-1 min-w-0">
        <Input
          aria-label={inputLabel}
          placeholder={inputLabel}
          error={errors.name?.message}
          maxLength={255}
          {...register("name")}
        />
      </div>
      <Button type="submit" isLoading={isSubmitting} disabled={isSubmitting}>
        {submitLabel}
      </Button>
      {onCancel && (
        <Button type="button" variant="outline" onClick={onCancel}>
          {tc("cancel")}
        </Button>
      )}
    </form>
  );
}

interface ManageCategoryGroupsDialogProps {
  isOpen: boolean;
  onClose: () => void;
  /**
   * A group was created, renamed or deleted: the page reloads its categories
   * (their effective group names move) and its group list.
   */
  onChanged: () => void;
}

/**
 * The "Manage groups" dialog of the Categories page: every category group with
 * the number of categories naming it, and create, rename and delete. A name
 * the server refuses as a duplicate (409) shows inline beside the field.
 */
export function ManageCategoryGroupsDialog({
  isOpen,
  onClose,
  onChanged,
}: ManageCategoryGroupsDialogProps) {
  const t = useTranslations("categories.groups");
  const [groups, setGroups] = useState<CategoryGroup[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<CategoryGroup | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Writes live in `run` so they land after the request, not during the effect.
  const load = useCallback(() => {
    const run = async () => {
      try {
        setGroups(await categoryGroupsApi.getAll());
      } catch (e) {
        setError(getErrorMessage(e, t('loadFailed')));
        logger.error(e);
      } finally {
        setIsLoading(false);
      }
    };
    return run();
  }, [t]);

  useEffect(() => {
    if (isOpen) load();
  }, [isOpen, load]);

  /** Runs one write; its failure (a 409 duplicate included) is shown inline and never rethrown. */
  const write = async (
    action: () => Promise<void>,
    fallback: string,
  ): Promise<boolean> => {
    setError(null);
    try {
      await action();
      await load();
      onChanged();
      return true;
    } catch (e) {
      setError(getErrorMessage(e, fallback));
      logger.error(e);
      return false;
    }
  };

  const handleCreate = async (name: string) => {
    await write(async () => {
      await categoryGroupsApi.create({ name });
      toast.success(t("created"));
    }, t("createFailed"));
  };

  const handleRename = async (group: CategoryGroup, name: string) => {
    const ok = await write(async () => {
      await categoryGroupsApi.update(group.id, { name });
      toast.success(t("renamed"));
    }, t("renameFailed"));
    if (ok) setRenamingId(null);
  };

  const handleDelete = async () => {
    const group = deleting;
    if (!group) return;
    setDeleting(null);
    // The confirmation named the reports filtering on the group, so the
    // delete may remove it from them; a report added since the list loaded
    // answers 409, shown inline, and the reloaded count asks again.
    const clearReports = group.customReportCount > 0;
    await write(async () => {
      await categoryGroupsApi.delete(group.id, clearReports);
      toast.success(t("deleted"));
    }, t("deleteFailed"));
  };

  const deleteMessage = (group: CategoryGroup | null): string => {
    const categories = t("deleteMessage", {
      name: group?.name ?? "",
      count: group?.categoryCount ?? 0,
    });
    const reports = group?.customReportCount ?? 0;
    return reports > 0
      ? `${categories} ${t("deleteReportsMessage", { count: reports })}`
      : categories;
  };

  return (
    <>
      <Modal
        isOpen={isOpen}
        onClose={onClose}
        title={t("title")}
        maxWidth="lg"
        className="p-6"
        pushHistory
      >
        <p className="text-sm text-gray-500 dark:text-gray-400 mb-4">
          {t("description")}
        </p>

        <GroupNameForm
          submitLabel={t("add")}
          inputLabel={t("newNameLabel")}
          onSubmit={handleCreate}
        />

        {error && (
          <p
            role="alert"
            className="mt-2 text-sm text-red-600 dark:text-red-400"
          >
            {error}
          </p>
        )}

        <div className="mt-4">
          {isLoading ? (
            <LoadingSpinner text={t("loading")} />
          ) : groups.length === 0 ? (
            <p className="text-sm text-gray-500 dark:text-gray-400">
              {t("empty")}
            </p>
          ) : (
            <ul className={`${TABLE_BODY_CLASS} border border-gray-200 dark:border-gray-700 rounded-md`}>
              {groups.map((group) => (
                <li key={group.id} className="p-3">
                  {renamingId === group.id ? (
                    <GroupNameForm
                      initialName={group.name}
                      submitLabel={t("save")}
                      inputLabel={t("renameLabel", { name: group.name })}
                      onSubmit={(name) => handleRename(group, name)}
                      onCancel={() => setRenamingId(null)}
                    />
                  ) : (
                    <div className="flex items-center gap-3">
                      <span className="flex-1 min-w-0 break-words text-sm font-medium text-gray-900 dark:text-gray-100">
                        {group.name}
                      </span>
                      <span className="text-sm text-gray-500 dark:text-gray-400 whitespace-nowrap">
                        {t("categoryCount", { count: group.categoryCount })}
                      </span>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setError(null);
                          setRenamingId(group.id);
                        }}
                        aria-label={t("renameAria", { name: group.name })}
                      >
                        {t("rename")}
                      </Button>
                      <Button
                        size="sm"
                        variant="danger"
                        onClick={() => setDeleting(group)}
                        aria-label={t("deleteAria", { name: group.name })}
                      >
                        {t("delete")}
                      </Button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="mt-6 flex justify-end">
          <Button variant="outline" onClick={onClose}>
            {t("close")}
          </Button>
        </div>
      </Modal>

      <ConfirmDialog
        isOpen={deleting !== null}
        title={t("deleteTitle", { name: deleting?.name ?? "" })}
        message={deleteMessage(deleting)}
        confirmLabel={t("delete")}
        variant="danger"
        onConfirm={handleDelete}
        onCancel={() => setDeleting(null)}
      />
    </>
  );
}
