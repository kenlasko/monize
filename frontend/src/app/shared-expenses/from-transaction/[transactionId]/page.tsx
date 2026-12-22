"use client";

import { useParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { ProtectedRoute } from "@/components/auth/ProtectedRoute";
import { PageLayout } from "@/components/layout/PageLayout";
import { PageHeader } from "@/components/layout/PageHeader";
import { SharedFromTransaction } from "@/components/shared-expenses/SharedFromTransaction";

export default function SharedFromTransactionPage() {
  const t = useTranslations("sharedExpenses");
  const { transactionId } = useParams<{ transactionId: string }>();
  return (
    <ProtectedRoute>
      <PageLayout>
        <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6 lg:px-8 space-y-5">
          <PageHeader
            title={t("splitWithPeople")}
            subtitle={t("bankStartHelp")}
            help="sharedExpenses"
          />
          <SharedFromTransaction transactionId={transactionId} />
        </main>
      </PageLayout>
    </ProtectedRoute>
  );
}
