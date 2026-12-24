"use client";
import { useParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { ProtectedRoute } from "@/components/auth/ProtectedRoute";
import { PageLayout } from "@/components/layout/PageLayout";
import { PageHeader } from "@/components/layout/PageHeader";
import { SharedPrivateFinances } from "@/components/shared-expenses/SharedPrivateFinances";

export default function PrivateSharedBookingsPage() {
  const { groupId } = useParams<{ groupId: string }>();
  const t = useTranslations("sharedExpenses");
  return (
    <ProtectedRoute>
      <PageLayout>
        <main className="mx-auto max-w-6xl px-(--page-gutter) py-6 space-y-5">
          <PageHeader title={t("retainedFinance")} help="sharedExpenses" />
          <SharedPrivateFinances initialGroupId={groupId} />
        </main>
      </PageLayout>
    </ProtectedRoute>
  );
}
