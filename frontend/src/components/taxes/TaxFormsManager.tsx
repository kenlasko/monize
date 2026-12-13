'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import toast from 'react-hot-toast';
import { Button } from '@/components/ui/Button';
import { CARD_CLASS } from '@/components/ui/Card';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Input } from '@/components/ui/Input';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { SuggestTaxCategoriesDialog } from '@/components/taxes/SuggestTaxCategoriesDialog';
import { TaxLineCategoryTags, type TaxLineCategoryLink } from '@/components/taxes/TaxLineCategoryTags';
import type { MultiSelectOption } from '@/components/ui/MultiSelect';
import { categoriesApi } from '@/lib/categories';
import { buildCategoryLabelMap } from '@/lib/categoryUtils';
import { tagsApi } from '@/lib/tags';
import { buildTagOptions } from '@/lib/tag-options';
import type { Category } from '@/types/category';
import { getErrorMessage } from '@/lib/errors';
import { createLogger } from '@/lib/logger';
import { taxFormsApi } from '@/lib/tax-forms';
import type { TaxForm, TaxFormLine } from '@/types/tax-form';
import { TABLE_BODY_CLASS } from '@/components/ui/Table';
import { TOUR_ANCHORS, tourAnchor } from '@/lib/tours/anchors';

const logger = createLogger('TaxFormsManager');

type Pending = { kind: 'form'; form: TaxForm } | { kind: 'line'; form: TaxForm; line: TaxFormLine };

interface NameRowProps {
  label: string;
  submitLabel: string;
  initialName?: string;
  initialNumber?: string | null;
  withNumber?: boolean;
  onSubmit: (name: string, number: string) => Promise<boolean>;
  onCancel?: () => void;
}

/** A name field (and a number field for a line) with its save button: the create row and the inline edit. */
function NameRow({
  label,
  submitLabel,
  initialName = '',
  initialNumber = '',
  withNumber = false,
  onSubmit,
  onCancel,
}: NameRowProps) {
  const t = useTranslations('taxes.forms');
  const tc = useTranslations('common');
  const [name, setName] = useState(initialName);
  const [number, setNumber] = useState(initialNumber ?? '');
  const [busy, setBusy] = useState(false);
  const [invalid, setInvalid] = useState(false);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!name.trim()) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    setBusy(true);
    const ok = await onSubmit(name.trim(), number.trim());
    setBusy(false);
    if (ok && !onCancel) {
      setName('');
      setNumber('');
    }
  };

  return (
    <form onSubmit={submit} className="flex flex-wrap items-start gap-2">
      {withNumber && (
        <div className="w-32">
          <Input
            aria-label={t('lineNumberLabel')}
            placeholder={t('lineNumberPlaceholder')}
            maxLength={50}
            value={number}
            onChange={(e) => setNumber(e.target.value)}
          />
        </div>
      )}
      <div className="flex-1 min-w-[10rem]">
        <Input
          aria-label={label}
          placeholder={label}
          maxLength={255}
          error={invalid ? t('nameRequired') : undefined}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </div>
      <Button type="submit" isLoading={busy} disabled={busy}>
        {submitLabel}
      </Button>
      {onCancel && (
        <Button type="button" variant="outline" onClick={onCancel}>
          {tc('cancel')}
        </Button>
      )}
    </form>
  );
}

/**
 * Tools > Taxes > Tax forms & lines: the forms on the left, the selected
 * form's lines on the right, each with the number of categories using it.
 * Deleting something in use asks first, naming the count, and clears the
 * reference from those categories.
 */
export function TaxFormsManager() {
  const t = useTranslations('taxes.forms');
  const [forms, setForms] = useState<TaxForm[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [renamingFormId, setRenamingFormId] = useState<string | null>(null);
  const [editingLineId, setEditingLineId] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showSuggest, setShowSuggest] = useState(false);
  // The categories on each line and the tags they require there (issue #3021).
  const [categories, setCategories] = useState<Category[]>([]);
  const [tagOptions, setTagOptions] = useState<MultiSelectOption[]>([]);
  const [openLineKey, setOpenLineKey] = useState<string | null>(null);

  const load = useCallback(() => {
    const run = async () => {
      try {
        setForms(await taxFormsApi.getAll());
      } catch (e) {
        setError(getErrorMessage(e, t('loadFailed')));
        logger.error(e);
      } finally {
        setIsLoading(false);
      }
    };
    return run();
  }, [t]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    let cancelled = false;
    Promise.all([categoriesApi.getAll(), tagsApi.getAll()])
      .then(([allCategories, tags]) => {
        if (cancelled) return;
        setCategories(allCategories);
        // A requirement, not a tag applied to a transaction: A-Z.
        setTagOptions(buildTagOptions(tags, {}));
      })
      .catch((e) => {
        logger.error(e);
        if (!cancelled) setError(getErrorMessage(e, t('lineCategories.loadFailed')));
      });
    return () => {
      cancelled = true;
    };
  }, [t]);

  const categoryNames = useMemo(() => buildCategoryLabelMap(categories), [categories]);
  /** Every category's links to `lineId` of `formId` (null: the form with no line). */
  const linksOf = (formId: string, lineId: string | null): TaxLineCategoryLink[] =>
    categories
      .flatMap((category) =>
        (category.taxLines ?? [])
          .filter((link) => link.taxFormId === formId && (link.taxFormLineId ?? null) === lineId)
          .map((link) => ({ category, name: categoryNames.get(category.id) ?? category.name, link })),
      )
      .sort((a, b) => a.name.localeCompare(b.name));
  const replaceCategory = (saved: Category) =>
    setCategories((current) =>
      current.map((c) => (c.id === saved.id ? { ...c, taxLines: saved.taxLines } : c)),
    );
  const toggleLine = (key: string) => setOpenLineKey((open) => (open === key ? null : key));
  const lineCategoriesPanel = (formId: string, lineId: string | null) =>
    openLineKey === `${formId}|${lineId ?? ''}` && (
      <div className="mt-3 border-t border-gray-200 pt-3 dark:border-gray-700">
        <TaxLineCategoryTags links={linksOf(formId, lineId)} tagOptions={tagOptions} onSaved={replaceCategory} />
      </div>
    );

  const selected = forms.find((f) => f.id === selectedId) ?? null;

  /** One write: its failure (a 409 duplicate included) shows inline; the list reloads after a success. */
  const write = async (action: () => Promise<void>, fallback: string): Promise<boolean> => {
    setError(null);
    try {
      await action();
      await load();
      return true;
    } catch (e) {
      setError(getErrorMessage(e, fallback));
      logger.error(e);
      return false;
    }
  };

  const createForm = (name: string) =>
    write(async () => {
      const created = await taxFormsApi.create({ name });
      setSelectedId(created.id);
      toast.success(t('toasts.formCreated'));
    }, t('toasts.formCreateFailed'));

  const renameForm = async (form: TaxForm, name: string) => {
    const ok = await write(async () => {
      await taxFormsApi.update(form.id, { name });
      toast.success(t('toasts.formRenamed'));
    }, t('toasts.formRenameFailed'));
    if (ok) setRenamingFormId(null);
    return ok;
  };

  const createLine = (form: TaxForm, name: string, number: string) =>
    write(async () => {
      await taxFormsApi.createLine(form.id, { name, lineNumber: number || null });
      toast.success(t('toasts.lineCreated'));
    }, t('toasts.lineCreateFailed'));

  const updateLine = async (form: TaxForm, line: TaxFormLine, name: string, number: string) => {
    const ok = await write(async () => {
      await taxFormsApi.updateLine(form.id, line.id, { name, lineNumber: number || null });
      toast.success(t('toasts.lineUpdated'));
    }, t('toasts.lineUpdateFailed'));
    if (ok) setEditingLineId(null);
    return ok;
  };

  const askDelete = (next: Pending) => {
    setError(null);
    setPending(next);
  };

  const confirmDelete = async () => {
    const target = pending;
    if (!target) return;
    setPending(null);
    if (target.kind === 'form') {
      const inUse = target.form.categoryCount > 0 || target.form.lines.some((l) => l.categoryCount > 0);
      await write(async () => {
        await taxFormsApi.delete(target.form.id, inUse);
        if (selectedId === target.form.id) setSelectedId(null);
        toast.success(t('toasts.formDeleted'));
      }, t('toasts.formDeleteFailed'));
    } else {
      await write(async () => {
        await taxFormsApi.deleteLine(target.form.id, target.line.id, target.line.categoryCount > 0);
        toast.success(t('toasts.lineDeleted'));
      }, t('toasts.lineDeleteFailed'));
    }
  };

  const formOnlyCount = selected ? linksOf(selected.id, null).length : 0;

  // The categories that lose a reference with a form: those naming it and those naming any of its lines.
  const pendingUsage =
    pending?.kind === 'form'
      ? pending.form.categoryCount + pending.form.lines.reduce((sum, l) => sum + l.categoryCount, 0)
      : pending?.kind === 'line'
        ? pending.line.categoryCount
        : 0;
  const pendingKey = pending?.kind === 'line' ? 'deleteLine' : 'deleteForm';
  const pendingName = pending?.kind === 'line' ? pending.line.name : (pending?.form.name ?? '');

  if (isLoading) return <LoadingSpinner text={t('loading')} />;

  return (
    <div>
      <div className="mb-4">
        <Button variant="outline" onClick={() => setShowSuggest(true)} {...tourAnchor(TOUR_ANCHORS.taxFormsSuggest)}>
          {t('suggest.button')}
        </Button>
      </div>

      {error && (
        <p role="alert" className="mb-3 text-sm text-red-600 dark:text-red-400">
          {error}
        </p>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6" {...tourAnchor(TOUR_ANCHORS.taxFormsPanes)}>
        <section className={`${CARD_CLASS} p-4`} aria-labelledby="tax-forms-heading">
          <h2 id="tax-forms-heading" className="mb-3 text-lg font-semibold text-gray-900 dark:text-gray-100">
            {t('formsHeading')}
          </h2>
          <NameRow label={t('newFormLabel')} submitLabel={t('addForm')} onSubmit={createForm} />
          {forms.length === 0 ? (
            <p className="mt-4 text-sm text-gray-500 dark:text-gray-400">{t('noForms')}</p>
          ) : (
            <ul className={`${TABLE_BODY_CLASS} mt-4 border border-gray-200 dark:border-gray-700 rounded-md`}>
              {forms.map((form) => (
                <li key={form.id} className={`p-3 ${form.id === selectedId ? 'bg-blue-50 dark:bg-blue-900/20' : ''}`}>
                  {renamingFormId === form.id ? (
                    <NameRow
                      label={t('formNameLabel')}
                      submitLabel={t('save')}
                      initialName={form.name}
                      onSubmit={(name) => renameForm(form, name)}
                      onCancel={() => setRenamingFormId(null)}
                    />
                  ) : (
                    <div className="flex flex-wrap items-center gap-3">
                      <button
                        type="button"
                        className="flex-1 min-w-0 text-left break-words text-sm font-medium text-gray-900 dark:text-gray-100"
                        aria-pressed={form.id === selectedId}
                        aria-label={t('selectAria', { name: form.name })}
                        onClick={() => setSelectedId(form.id)}
                      >
                        {form.name}
                      </button>
                      <span className="text-sm text-gray-500 dark:text-gray-400 whitespace-nowrap">
                        {t('categoryCount', { count: form.categoryCount })}
                      </span>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setError(null);
                          setRenamingFormId(form.id);
                        }}
                        aria-label={t('renameAria', { name: form.name })}
                      >
                        {t('rename')}
                      </Button>
                      <Button
                        size="sm"
                        variant="danger"
                        onClick={() => askDelete({ kind: 'form', form })}
                        aria-label={t('deleteAria', { name: form.name })}
                      >
                        {t('delete')}
                      </Button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className={`${CARD_CLASS} p-4`} aria-labelledby="tax-lines-heading">
          <h2 id="tax-lines-heading" className="mb-3 text-lg font-semibold text-gray-900 dark:text-gray-100">
            {selected ? `${t('linesHeading')}: ${selected.name}` : t('linesHeading')}
          </h2>
          {!selected ? (
            <p className="text-sm text-gray-500 dark:text-gray-400">{t('noFormSelected')}</p>
          ) : (
            <>
              <NameRow
                withNumber
                label={t('lineNameLabel')}
                submitLabel={t('addLine')}
                onSubmit={(name, number) => createLine(selected, name, number)}
              />
              {formOnlyCount > 0 && (
                <div className="mt-4 rounded-md border border-gray-200 p-3 dark:border-gray-700">
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="flex-1 min-w-0 text-sm font-medium text-gray-900 dark:text-gray-100">
                      {t('lineCategories.formOnly')}
                    </span>
                    <Button
                      size="sm"
                      variant="outline"
                      aria-expanded={openLineKey === `${selected.id}|`}
                      aria-label={t('lineCategories.toggleAria', { name: t('lineCategories.formOnly') })}
                      onClick={() => toggleLine(`${selected.id}|`)}
                    >
                      {t('categoryCount', { count: formOnlyCount })}
                    </Button>
                  </div>
                  {lineCategoriesPanel(selected.id, null)}
                </div>
              )}
              {selected.lines.length === 0 ? (
                <p className="mt-4 text-sm text-gray-500 dark:text-gray-400">{t('noLines')}</p>
              ) : (
                <ul className={`${TABLE_BODY_CLASS} mt-4 border border-gray-200 dark:border-gray-700 rounded-md`}>
                  {selected.lines.map((line) => (
                    <li key={line.id} className="p-3">
                      {editingLineId === line.id ? (
                        <NameRow
                          withNumber
                          label={t('lineNameLabel')}
                          submitLabel={t('save')}
                          initialName={line.name}
                          initialNumber={line.lineNumber}
                          onSubmit={(name, number) => updateLine(selected, line, name, number)}
                          onCancel={() => setEditingLineId(null)}
                        />
                      ) : (
                        <div className="flex flex-wrap items-center gap-3">
                          {line.lineNumber && (
                            <span className="text-sm font-mono text-gray-600 dark:text-gray-300">{line.lineNumber}</span>
                          )}
                          <span className="flex-1 min-w-0 break-words text-sm font-medium text-gray-900 dark:text-gray-100">
                            {line.name}
                          </span>
                          <Button
                            size="sm"
                            variant="outline"
                            aria-expanded={openLineKey === `${selected.id}|${line.id}`}
                            aria-label={t('lineCategories.toggleAria', { name: line.name })}
                            onClick={() => toggleLine(`${selected.id}|${line.id}`)}
                          >
                            {t('categoryCount', { count: line.categoryCount })}
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              setError(null);
                              setEditingLineId(line.id);
                            }}
                            aria-label={t('editAria', { name: line.name })}
                          >
                            {t('edit')}
                          </Button>
                          <Button
                            size="sm"
                            variant="danger"
                            onClick={() => askDelete({ kind: 'line', form: selected, line })}
                            aria-label={t('deleteAria', { name: line.name })}
                          >
                            {t('delete')}
                          </Button>
                        </div>
                      )}
                      {lineCategoriesPanel(selected.id, line.id)}
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </section>
      </div>

      <ConfirmDialog
        isOpen={pending !== null}
        title={t(`${pendingKey}.title`, { name: pendingName })}
        message={
          pendingUsage > 0
            ? t(`${pendingKey}.inUseMessage`, { count: pendingUsage })
            : t(`${pendingKey}.message`)
        }
        confirmLabel={t(`${pendingKey}.confirm`)}
        variant="danger"
        onConfirm={confirmDelete}
        onCancel={() => setPending(null)}
      />

      <SuggestTaxCategoriesDialog
        isOpen={showSuggest}
        onClose={() => setShowSuggest(false)}
        onApplied={load}
      />
    </div>
  );
}
