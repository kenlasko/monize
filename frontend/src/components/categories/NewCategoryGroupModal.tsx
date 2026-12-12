"use client";

import { useId, useState, type SyntheticEvent } from "react";
import { useTranslations } from "next-intl";
import toast from "react-hot-toast";
import { Input } from "@/components/ui/Input";
import { Modal } from "@/components/ui/Modal";
import { FormActions } from "@/components/ui/FormActions";
import { categoryGroupsApi } from "@/lib/category-groups";
import { getErrorMessage } from "@/lib/errors";
import { createLogger } from "@/lib/logger";
import type { CategoryGroup } from "@/types/category";

const logger = createLogger("NewCategoryGroupModal");

interface NewCategoryGroupModalProps {
  isOpen: boolean;
  /** What was typed in the group picker, to start the name from. */
  initialName: string;
  onClose: () => void;
  onCreated: (group: CategoryGroup) => void;
}

/**
 * Creates a category group from inside the category form, the way the
 * transaction form opens the tag form in a modal of its own. The form is
 * mounted only while open, so each opening starts from `initialName`.
 */
export function NewCategoryGroupModal({
  isOpen,
  initialName,
  onClose,
  onCreated,
}: NewCategoryGroupModalProps) {
  const t = useTranslations("categories.groups");
  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      maxWidth="lg"
      padding="md"
      pushHistory
      title={t("newTitle")}
    >
      {isOpen && (
        <NewCategoryGroupForm
          initialName={initialName}
          onCancel={onClose}
          onCreated={onCreated}
        />
      )}
    </Modal>
  );
}

function NewCategoryGroupForm({
  initialName,
  onCancel,
  onCreated,
}: {
  initialName: string;
  onCancel: () => void;
  onCreated: (group: CategoryGroup) => void;
}) {
  const t = useTranslations("categories.groups");
  const [name, setName] = useState(initialName);
  const [description, setDescription] = useState("");
  const [nameError, setNameError] = useState<string | undefined>();
  const [isSubmitting, setIsSubmitting] = useState(false);
  // Input derives its id from the label, and the category form behind this
  // modal has a "Description (optional)" field too.
  const idBase = useId();

  const submit = async (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    // The modal is portalled, but React still bubbles a submit through the
    // component tree into the category form around it.
    event.stopPropagation();
    const trimmed = name.trim();
    if (!trimmed) {
      setNameError(t("validation.nameRequired"));
      return;
    }
    setIsSubmitting(true);
    try {
      const created = await categoryGroupsApi.create({
        name: trimmed,
        description: description.trim() || null,
      });
      toast.success(t("created"));
      onCreated(created);
    } catch (error) {
      logger.error(error);
      toast.error(getErrorMessage(error, t("createFailed")));
      setIsSubmitting(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <Input
        id={`${idBase}-name`}
        label={t("nameLabel")}
        value={name}
        maxLength={255}
        autoFocus
        error={nameError}
        onChange={(e) => {
          setName(e.target.value);
          if (nameError) setNameError(undefined);
        }}
      />
      <Input
        id={`${idBase}-description`}
        label={t("descriptionLabel")}
        value={description}
        maxLength={1000}
        onChange={(e) => setDescription(e.target.value)}
      />
      <FormActions
        onCancel={onCancel}
        submitLabel={t("createSubmit")}
        isSubmitting={isSubmitting}
      />
    </form>
  );
}
