"use client";

import { useRef, useState } from "react";
import dynamic from "next/dynamic";
import { useTranslations } from "next-intl";
import { Button, ButtonLink } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { LoadingSpinner } from "@/components/ui/LoadingSpinner";
import { Select } from "@/components/ui/Select";
import { useDateFormat } from "@/hooks/useDateFormat";
import { useReportData } from "@/hooks/useReportData";
import {
  transactionEntryChoices,
  transactionEntryPrefill,
} from "@/lib/shared-entry-transaction";
import { sharedExpensesApi } from "@/lib/shared-expenses";
import type { SharedEntry, SharedEntryType } from "@/types/shared-expense";
import type { Transaction } from "@/types/transaction";
import { SharedError } from "./SharedPrimitives";
import { SharedRefundSourceList } from "./SharedRefundSourceList";

const SharedEntryEditor = dynamic(
  () => import("./SharedEntryEditor").then((m) => m.SharedEntryEditor),
  { ssr: false },
);

/** Which label each kind of entry carries here, by the money's direction. */
function kindLabel(type: SharedEntryType, paid: boolean) {
  if (type === "EXPENSE") return "linkKindExpense" as const;
  if (type === "INCOME") return "linkKindIncome" as const;
  if (type === "REFUND") return "linkKindRefund" as const;
  return paid
    ? ("linkKindRepaymentOut" as const)
    : ("linkKindRepaymentIn" as const);
}

/**
 * "Create a shared expense" from a transaction: choose the group and what the
 * money was, then review the entry the editor opens with. It is linked to the
 * transaction in the same save; a refused link leaves no entry.
 */
export function SharedCreateFromTransaction({
  transaction,
  onLinked,
}: {
  transaction: Transaction;
  /** The entry is saved and linked, and the editor has closed. */
  onLinked: () => void;
}) {
  const t = useTranslations("sharedExpenses");
  const { formatDate } = useDateFormat();
  const groups = useReportData(sharedExpensesApi.groups, []);
  const paid = Number(transaction.amount) < 0;
  const choices = transactionEntryChoices(Number(transaction.amount));
  const [groupId, setGroupId] = useState("");
  const [type, setType] = useState<SharedEntryType>(choices[0]);
  const [refundSource, setRefundSource] = useState<SharedEntry | null>(null);
  const [editing, setEditing] = useState(false);
  // A ref: the editor saves and closes within one call, before a re-render.
  const saved = useRef(false);
  const detail = useReportData(
    async () => (groupId ? sharedExpensesApi.group(groupId) : null),
    [groupId],
    { requestKey: groupId },
  );
  const group =
    detail.dataKey === groupId && detail.data?.id === groupId
      ? detail.data
      : null;

  const writable = (groups.data ?? []).filter(
    (candidate) => candidate.role !== "VIEWER" && !candidate.archivedAt,
  );
  const needsSource = type === "REFUND" && !refundSource;
  const prefill = group
    ? transactionEntryPrefill(
        transaction,
        type,
        group,
        type === "REFUND" ? (refundSource ?? undefined) : undefined,
      )
    : null;
  const notice =
    prefill?.amountLeftEmpty === "precision"
      ? t("linkAmountPrecision")
      : prefill?.amountLeftEmpty === "currency"
        ? t("linkAmountCurrency", {
            currency: prefill.values.currencyCode ?? "",
          })
        : undefined;

  let body;
  if (groups.error) {
    body = (
      <SharedError
        error={groups.error}
        title={t("linkGroupsFailed")}
        retry={groups.reload}
      />
    );
  } else if (!groups.data) {
    body = <LoadingSpinner />;
  } else if (writable.length === 0) {
    body = (
      <div className="space-y-3">
        <p className="text-sm">{t("linkNoGroups")}</p>
        <ButtonLink href="/shared-expenses" variant="outline" size="sm">
          {t("groups")}
        </ButtonLink>
      </div>
    );
  } else {
    body = (
      <div className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <Select
            label={t("group")}
            value={groupId}
            options={[
              { value: "", label: t("choose") },
              ...writable.map((candidate) => ({
                value: candidate.id,
                label: candidate.name,
              })),
            ]}
            onChange={(event) => {
              setGroupId(event.target.value);
              setRefundSource(null);
            }}
          />
          <Select
            label={t("linkKind")}
            value={type}
            options={choices.map((choice) => ({
              value: choice,
              label: t(kindLabel(choice, paid)),
            }))}
            onChange={(event) =>
              setType(event.target.value as SharedEntryType)
            }
          />
        </div>
        <SharedError
          error={detail.error}
          title={t("linkGroupLoadFailed")}
          retry={detail.reload}
        />
        {group && type === "REFUND" && (
          <>
            {refundSource ? (
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span className="min-w-0 break-words">
                  {t("linkRefundChosen", {
                    title: refundSource.title,
                    date: formatDate(refundSource.date),
                  })}
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setRefundSource(null)}
                >
                  {t("linkRefundChange")}
                </Button>
              </div>
            ) : (
              <SharedRefundSourceList
                key={group.id}
                groupId={group.id}
                onChoose={setRefundSource}
              />
            )}
          </>
        )}
        <Button
          type="button"
          disabled={!group || needsSource || detail.isLoading || !!detail.error}
          isLoading={!!groupId && !detail.error && (!group || detail.isLoading)}
          onClick={() => setEditing(true)}
        >
          {t("linkContinue")}
        </Button>
      </div>
    );
  }

  return (
    <Card padding="md" className="space-y-3">
      <h2 className="font-semibold">{t("createSharedExpense")}</h2>
      {body}
      {editing && group && prefill && (
        <SharedEntryEditor
          group={group}
          kind={type}
          refundSource={
            type === "REFUND" ? (refundSource ?? undefined) : undefined
          }
          initialValues={prefill.values}
          linkTransactionId={transaction.id}
          prefillNotice={notice}
          // The page changes only once the editor has closed: files staged
          // with the entry are still uploading when it is saved.
          onSaved={() => {
            saved.current = true;
          }}
          onClose={() => {
            setEditing(false);
            if (saved.current) onLinked();
            // Closed unsaved, perhaps over a refusal: a repayment is sent with
            // the group revision it opened on, which may have moved on.
            else detail.reload();
          }}
        />
      )}
    </Card>
  );
}
