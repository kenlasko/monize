"use client";

import { useCallback, useState } from "react";
import dynamic from "next/dynamic";
import toast from "react-hot-toast";
import { useTranslations } from "next-intl";
import { TransactionFormPlaceholder } from "@/components/transactions/TransactionFormPlaceholder";
import type { TransactionFormDraft } from "@/components/transactions/transaction-form-draft";
import { transactionModalProps } from "@/components/transactions/transaction-modal";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { InfoTooltip } from "@/components/ui/InfoTooltip";
import { LoadingSpinner } from "@/components/ui/LoadingSpinner";
import { Modal } from "@/components/ui/Modal";
import { UnsavedChangesDialog } from "@/components/ui/UnsavedChangesDialog";
import { useFormModal } from "@/hooks/useFormModal";
import { useReportData } from "@/hooks/useReportData";
import { getErrorMessage } from "@/lib/errors";
import { createLogger } from "@/lib/logger";
import { repaymentPayee, sharedEntryDraft } from "@/lib/shared-entry-transaction";
import { sharedExpensesApi } from "@/lib/shared-expenses";
import type {
  SharedEntry,
  SharedEntryLinks,
  SharedGroupDetail,
} from "@/types/shared-expense";
import { SharedLinkTransactionDialog } from "./SharedLinkTransactionDialog";
import {
  SharedLinkTransactionFacts,
  useLinkAmountText,
  useLinkTransactionName,
} from "./SharedLinkTransactionFacts";
import { SharedError } from "./SharedPrimitives";

const logger = createLogger("SharedLinkedTransactions");

const TransactionForm = dynamic(
  () =>
    import("@/components/transactions/TransactionForm").then(
      (m) => m.TransactionForm,
    ),
  { ssr: false, loading: TransactionFormPlaceholder },
);

/**
 * The reader's own transactions linked to an entry, in its detail: open,
 * unlink, link an existing one or create one. A link is private to the reader
 * and changes neither record (SE-013, SE-015), so this shows for a viewer and
 * in an archived group too.
 */
export function SharedLinkedTransactions({
  entry,
  group,
  onOpen,
  onChanged,
}: {
  entry: SharedEntry;
  group: SharedGroupDetail;
  onOpen: (transactionId: string) => void;
  onChanged: () => void;
}) {
  const t = useTranslations("sharedExpenses");
  const tt = useTranslations("transactions");
  const amountText = useLinkAmountText();
  const nameOf = useLinkTransactionName();
  const links = useReportData(
    () => sharedExpensesApi.entryLinks(group.id, entry.id),
    [group.id, entry.id],
  );
  const [picking, setPicking] = useState(false);
  const [unlinking, setUnlinking] = useState<
    SharedEntryLinks["items"][number] | null
  >(null);
  const [busy, setBusy] = useState<"unlink" | "create" | null>(null);
  const [draft, setDraft] = useState<TransactionFormDraft | null>(null);
  const formModal = useFormModal<never>();
  // Stable, because Back re-renders this page while the event is still being
  // dispatched: a new `onClose` would swap the dialog's popstate listener out
  // from under it, and Back would close nothing.
  const closePicker = useCallback(() => setPicking(false), []);
  const cancelUnlink = useCallback(() => setUnlinking(null), []);

  const refresh = () => {
    links.reload();
    onChanged();
  };

  const unlink = async (linkId: string) => {
    setUnlinking(null);
    setBusy("unlink");
    try {
      await sharedExpensesApi.unlinkTransaction(linkId);
      toast.success(t("linkRemoved"));
      refresh();
    } catch (cause) {
      logger.error(cause);
      toast.error(getErrorMessage(cause, t("linkRemoveFailed")));
    } finally {
      setBusy(null);
    }
  };

  const create = async (own: SharedEntryLinks) => {
    setBusy("create");
    // The payee is a convenience: a failed lookup says so and leaves the field
    // to the reader rather than keeping them from recording the payment.
    const payee = await repaymentPayee(group, entry).catch((cause) => {
      logger.error(cause);
      toast.error(t("linkPayeeFailed"));
      return null;
    });
    setDraft(sharedEntryDraft(entry, own, payee));
    formModal.openCreate();
    setBusy(null);
  };

  let body;
  if (links.error) {
    body = (
      <SharedError
        error={links.error}
        title={t("linksLoadFailed")}
        retry={links.reload}
      />
    );
  } else if (!links.data) {
    body = <LoadingSpinner />;
  } else {
    const own = links.data;
    const ownAmount = Number(own.ownAmount);
    const disabled = busy !== null || links.isLoading;
    const amount = amountText(Math.abs(ownAmount), own.currencyCode);
    body = (
      <div className="space-y-3" aria-busy={links.isLoading}>
        <p className="text-sm text-gray-500 dark:text-gray-400">
          {ownAmount === 0
            ? t("linkNoMoney")
            : t(ownAmount < 0 ? "linkOwnPaid" : "linkOwnReceived", { amount })}
        </p>
        {own.items.length > 0 && (
          <ul className="divide-y divide-gray-200 rounded-lg border border-gray-200 dark:divide-gray-700 dark:border-gray-700">
            {own.items.map((row) => (
              <li
                key={row.id}
                className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:gap-4"
              >
                <SharedLinkTransactionFacts row={row} />
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    className="flex-1 sm:flex-none"
                    disabled={disabled}
                    aria-label={t("linkOpenNamed", { name: nameOf(row) })}
                    onClick={() => onOpen(row.transactionId)}
                  >
                    {t("linkOpen")}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    className="flex-1 sm:flex-none"
                    disabled={disabled}
                    aria-label={t("linkRemoveNamed", { name: nameOf(row) })}
                    onClick={() => setUnlinking(row)}
                  >
                    {t("linkRemove")}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
        {own.items.length === 0 && ownAmount !== 0 && (
          <p className="text-sm">{t("linksEmpty")}</p>
        )}
        {ownAmount !== 0 && entry.state === "REVERSED" && (
          <p className="text-sm text-gray-500 dark:text-gray-400">
            {t("linkEntryReversed")}
          </p>
        )}
        {ownAmount !== 0 && entry.state !== "REVERSED" && (
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
            <Button
              variant="outline"
              disabled={disabled}
              onClick={() => setPicking(true)}
            >
              {t("linkTransaction")}
            </Button>
            <Button
              variant="outline"
              disabled={disabled}
              isLoading={busy === "create"}
              onClick={() => void create(own)}
            >
              {t("linkCreate")}
            </Button>
          </div>
        )}
      </div>
    );
  }

  return (
    <section className="space-y-2 pt-4" aria-label={t("linkedTransactions")}>
      <div className="flex items-center gap-2">
        <h3 className="font-semibold">{t("linkedTransactions")}</h3>
        <InfoTooltip
          text={t("linksHelp")}
          learnMore="sharedExpenseLinks"
          usePortal
        />
      </div>
      {body}
      {picking && (
        <SharedLinkTransactionDialog
          groupId={group.id}
          entry={entry}
          onClose={closePicker}
          onLinked={() => {
            setPicking(false);
            toast.success(t("linkAdded"));
            refresh();
          }}
        />
      )}
      <ConfirmDialog
        isOpen={unlinking !== null}
        pushHistory
        variant="warning"
        title={t("linkRemoveTitle")}
        message={t("linkRemoveConfirm")}
        confirmLabel={t("linkRemove")}
        onCancel={cancelUnlink}
        onConfirm={() => {
          if (unlinking) void unlink(unlinking.id);
        }}
      />
      <Modal
        isOpen={formModal.showForm}
        onClose={formModal.close}
        {...formModal.modalProps}
        {...transactionModalProps}
        title={tt("page.editModal.newTitle")}
      >
        {formModal.showForm && draft && (
          <TransactionForm
            draft={draft}
            onSuccess={() => {
              formModal.close();
              refresh();
            }}
            onCancel={formModal.close}
            onDirtyChange={formModal.setFormDirty}
            submitRef={formModal.formSubmitRef}
          />
        )}
      </Modal>
      <UnsavedChangesDialog {...formModal.unsavedChangesDialog} />
    </section>
  );
}
