"use client";

import { useTranslations } from "next-intl";
import { ProtectedRoute } from "@/components/auth/ProtectedRoute";
import { PageLayout } from "@/components/layout/PageLayout";
import { PageHeader } from "@/components/layout/PageHeader";
import { InfoTooltip } from "@/components/ui/InfoTooltip";
import { SharedReviewContent } from "@/components/shared-expenses/SharedReviewContent";

export default function SharedReviewPage() {
  const t = useTranslations("sharedExpenses");
  return (
    <ProtectedRoute>
      <PageLayout>
        <main className="mx-auto max-w-6xl px-(--page-gutter) py-6 space-y-5">
          <PageHeader
            title={t("reviewTitle")}
            titleAdornment={<InfoTooltip text={t("reviewLedgerBasis")} />}
            help="sharedExpenses"
          />
          <SharedReviewContent />
        </main>
      </PageLayout>
    </ProtectedRoute>
  );
}
