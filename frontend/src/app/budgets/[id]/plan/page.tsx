'use client';

import { useParams } from 'next/navigation';
import { PageLayout } from '@/components/layout/PageLayout';
import { ProtectedRoute } from '@/components/auth/ProtectedRoute';
import { BudgetAnnualPlan } from '@/components/budgets/BudgetAnnualPlan';

/** The annual plan of one budget (docs/specs/budget-monthly-plan.md). */
export default function BudgetPlanPage() {
  const params = useParams();
  const budgetId = params.id as string;
  return (
    <ProtectedRoute>
      <PageLayout>
        <main className="px-4 sm:px-6 lg:px-12 pt-6 pb-8">
          <BudgetAnnualPlan budgetId={budgetId} />
        </main>
      </PageLayout>
    </ProtectedRoute>
  );
}
