'use client';

import { useTranslations } from 'next-intl';
import { Input } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import { DOCUMENT_PARENT_KINDS, type DocumentParentKind } from '@/types/document-library';

interface DocumentsToolbarProps {
  parentKind: DocumentParentKind | null;
  onParentKindChange: (kind: DocumentParentKind | null) => void;
  search: string;
  onSearchChange: (search: string) => void;
}

/** The attached-to filter and the filename search; both fill the line on a phone. */
export function DocumentsToolbar({
  parentKind,
  onParentKindChange,
  search,
  onSearchChange,
}: DocumentsToolbarProps) {
  const t = useTranslations('settings.documents');

  const options = [
    { value: '', label: t('toolbar.kindAll') },
    ...DOCUMENT_PARENT_KINDS.map((kind) => ({ value: kind, label: t(`kinds.${kind}`) })),
  ];

  return (
    <div className="mb-4 flex flex-wrap items-end gap-3">
      <div className="w-full sm:w-56">
        <Select
          id="documents-kind-filter"
          label={t('toolbar.kindLabel')}
          value={parentKind ?? ''}
          options={options}
          onChange={(event) =>
            onParentKindChange((event.target.value || null) as DocumentParentKind | null)
          }
        />
      </div>
      <div className="w-full sm:w-72">
        <Input
          id="documents-search"
          type="search"
          label={t('toolbar.searchLabel')}
          placeholder={t('toolbar.searchPlaceholder')}
          maxLength={200}
          value={search}
          onChange={(event) => onSearchChange(event.target.value)}
        />
      </div>
    </div>
  );
}
