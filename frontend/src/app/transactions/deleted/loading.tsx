import { PageHeaderSkeleton, FilterBarSkeleton, TableSkeleton } from '@/components/ui/LoadingSkeleton';

export default function DeletedTransactionsLoading() {
  return (
    <div className="page-ambient-glow min-h-screen bg-gray-50 dark:bg-gray-900">
      <div className="px-4 sm:px-6 lg:px-12 pt-6 pb-8">
        <PageHeaderSkeleton />
        <FilterBarSkeleton />
        <TableSkeleton rows={10} columns={9} />
      </div>
    </div>
  );
}
