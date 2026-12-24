'use client';

import { useId, useState, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { ChevronDownIcon } from '@heroicons/react/24/outline';
import { MultiSelect } from '@/components/ui/MultiSelect';
import { Select } from '@/components/ui/Select';
import { SharedExpenseSection } from '@/components/shared-expenses/SharedExpenseSection';
import { useIsMobile } from '@/hooks/useIsMobile';
import { canLinkSharedExpense } from '@/lib/shared-link';
import { cn } from '@/lib/utils';
import { useTourStore } from '@/store/tourStore';
import { TransactionStatus, type Transaction } from '@/types/transaction';
import { TransactionFormAttachmentsField, TransactionFormWarrantiesField } from './TransactionFormAttachments';
import type { TransactionFormModel } from './useTransactionFormModel';

type SectionId = 'tags' | 'status' | 'attachments' | 'warranties' | 'shared';

interface Section {
  id: SectionId;
  content: ReactNode;
  className?: string;
  testId?: string;
}

/** The More line is itself the rule above whatever comes first under it. */
const FIRST_UNDER_MORE_CLASS = 'border-t-0 pt-0 [&>section]:border-t-0 [&>section]:pt-0';

interface TransactionFormSectionsProps {
  model: TransactionFormModel;
  transaction?: Transaction;
  onOpenWarranty?: (warrantyId: string) => void;
  onWarrantyLinked?: () => void;
  onDeliveriesChanged?: () => void;
  onOpenSharedExpense?: (href: string) => void;
  onCancel?: () => void;
}

/**
 * The sections holding nothing when the form opened: what a phone folds under
 * "More". A count the row does not carry is unknown, not zero, so its section
 * stays in view. Tags are always in view.
 */
function unusedSections(
  transaction: Transaction | undefined,
  stagedFileCount: number,
): ReadonlySet<SectionId> {
  if (!transaction) {
    // Files handed over from the share sheet are already on the entry.
    return new Set<SectionId>(
      stagedFileCount > 0 ? ['status', 'warranties'] : ['status', 'attachments', 'warranties'],
    );
  }
  const unused = new Set<SectionId>();
  if (transaction.status === TransactionStatus.UNRECONCILED) unused.add('status');
  if (transaction.attachmentCount === 0) unused.add('attachments');
  if (transaction.warrantyCount === 0) unused.add('warranties');
  // An absent link means "none" only on a row the register's enrichment filled
  // in; Reconcile's rows carry neither the counts nor the link.
  if (!transaction.sharedLink && transaction.attachmentCount !== undefined) unused.add('shared');
  return unused;
}

/**
 * The end of the standard transaction form: Tags, Status, Attachments,
 * Warranties and the Shared Expense link.
 *
 * From `sm` up every section is in view. On a phone the ones not in use sit
 * under a "More" line, closed until it is tapped (issue #3271). Which ones is
 * settled when the form opens, so a section never moves while it is being
 * filled in; the host mounts this with the transaction's id as its key.
 *
 * Every section is a keyed child of one grid and a folded one is hidden, not
 * unmounted: turning the phone sideways crosses the breakpoint, and must not
 * throw away an open document scan or an upload.
 */
export function TransactionFormSections({
  model,
  transaction,
  onOpenWarranty,
  onWarrantyLinked,
  onDeliveriesChanged,
  onOpenSharedExpense,
  onCancel,
}: TransactionFormSectionsProps) {
  const {
    userId,
    selectedIsJoint,
    actingAsDelegate,
    stagedAttachments,
    showWarrantiesLine,
    tagOptions,
    selectedTagIds,
    setSelectedTagIds,
    setShowTagForm,
    register,
    hasUnsavedChanges,
  } = model;
  const t = useTranslations('transactions');
  const isMobile = useIsMobile();
  const baseId = useId();
  const [unused] = useState(() => unusedSections(transaction, stagedAttachments.length));
  // A tour points at these sections, so a form opened during one starts with
  // them open. Read once, not followed: ending the tour must not fold away what
  // the reader is filling in.
  const [open, setOpen] = useState(() => useTourStore.getState().active !== null);

  const sections: Section[] = [];
  // Tags are per-user, so a joint account's row shows Status alone.
  if (!selectedIsJoint) {
    sections.push({
      id: 'tags',
      content: (
        <MultiSelect
          label={t('form.fields.tags')}
          options={tagOptions}
          value={selectedTagIds}
          onChange={setSelectedTagIds}
          placeholder={t('form.placeholders.selectTags')}
          onCreateNew={() => setShowTagForm(true)}
          createNewLabel={t('form.placeholders.createNewTag')}
        />
      ),
    });
  }
  sections.push({
    id: 'status',
    className: selectedIsJoint ? 'md:col-start-2' : undefined,
    content: (
      <Select
        label={t('form.fields.status')}
        options={[
          { value: TransactionStatus.UNRECONCILED, label: t('form.statusOptions.unreconciled') },
          { value: TransactionStatus.CLEARED, label: t('form.statusOptions.cleared') },
          { value: TransactionStatus.RECONCILED, label: t('form.statusOptions.reconciled') },
          { value: TransactionStatus.VOID, label: t('form.statusOptions.void') },
        ]}
        {...register('status')}
      />
    ),
  });
  // Neither Attachments nor Warranties is offered on a joint account's row
  // (both are the reader's own).
  if (!selectedIsJoint) {
    sections.push({
      id: 'attachments',
      content: (
        <TransactionFormAttachmentsField
          model={model}
          transaction={transaction}
          // The same refresh a delivery or a link asks for: the row's count
          // decides whether this section is folded the next time it opens.
          onAttachmentsChanged={onDeliveriesChanged}
        />
      ),
    });
    if (showWarrantiesLine) {
      sections.push({
        id: 'warranties',
        testId: 'warranties-divider',
        // A dividing line sets Warranties apart from Attachments: above it
        // when the two stack, beside it when they share the line.
        className:
          'border-t border-gray-200 pt-4 dark:border-gray-700 md:border-t-0 md:border-l md:pt-0 md:pl-4',
        content: (
          <TransactionFormWarrantiesField
            model={model}
            transaction={transaction}
            onOpenWarranty={onOpenWarranty}
            onWarrantyLinked={onWarrantyLinked}
          />
        ),
      });
    }
  }
  // The shared expense this saved transaction is linked to, private to the
  // reader. Last of the sections; it draws nothing on a row no link can be
  // made for, and its cell then takes no room.
  if (transaction && !selectedIsJoint && !actingAsDelegate) {
    sections.push({
      id: 'shared',
      className: 'empty:hidden md:col-span-2',
      content: (
        <SharedExpenseSection
          transaction={transaction}
          onChanged={onDeliveriesChanged}
          onNavigate={onOpenSharedExpense}
          onClose={onCancel}
          hasUnsavedChanges={hasUnsavedChanges}
        />
      ),
    });
  }

  const isFolded = (section: Section) => isMobile && unused.has(section.id);
  const inView = sections.filter((section) => !isFolded(section));
  const folded = sections.filter(isFolded);
  // The Shared Expense section draws nothing on a row no link can be made for,
  // so on its own it is no reason to offer More.
  const hasMore = folded.some(
    ({ id }) =>
      id !== 'shared' ||
      (transaction !== undefined && canLinkSharedExpense(transaction, userId ?? null, null)),
  );

  const sectionDomId = (id: SectionId) => `${baseId}-${id}`;
  const renderSection = (section: Section, className?: string, hidden = false) => (
    <div
      key={section.id}
      id={sectionDomId(section.id)}
      data-testid={section.testId}
      hidden={hidden}
      className={cn('min-w-0', section.className, className)}
    >
      {section.content}
    </div>
  );

  const moreLine = (
    <button
      key="more"
      type="button"
      onClick={() => setOpen(!open)}
      aria-expanded={open}
      aria-controls={folded.map(({ id }) => sectionDomId(id)).join(' ')}
      className="flex min-h-11 w-full items-center gap-3 rounded text-left text-sm font-medium text-gray-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:text-gray-300"
    >
      {t('form.moreSections')}
      <span aria-hidden="true" className="flex-1 border-t border-gray-200 dark:border-gray-700" />
      <ChevronDownIcon
        aria-hidden="true"
        className={cn(
          'h-5 w-5 shrink-0 text-gray-500 transition-transform motion-reduce:transition-none dark:text-gray-400',
          open && 'rotate-180',
        )}
      />
    </button>
  );

  // One array, not one per side of the line: React matches keys within an
  // array, so a section keeps its state when the breakpoint moves it across.
  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
      {[
        ...inView.map((section) => renderSection(section)),
        ...(hasMore ? [moreLine] : []),
        ...folded.map((section, index) =>
          renderSection(section, index === 0 ? FIRST_UNDER_MORE_CLASS : undefined, !open),
        ),
      ]}
    </div>
  );
}
