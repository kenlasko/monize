'use client';

import { use } from 'react';
import { ProtectedRoute } from '@/components/auth/ProtectedRoute';
import { PageLayout } from '@/components/layout/PageLayout';
import { CustomReportViewer } from '@/components/reports/CustomReportViewer';

interface PageProps {
  params: Promise<{ id: string }>;
}

export default function ViewCustomReportPage({ params }: PageProps) {
  const { id } = use(params);

  return (
    <ProtectedRoute>
      <PageLayout>
        <main className="px-(--page-gutter) pt-6 pb-8">
          <CustomReportViewer reportId={id} />
        </main>
      </PageLayout>
    </ProtectedRoute>
  );
}
