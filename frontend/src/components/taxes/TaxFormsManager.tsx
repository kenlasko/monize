'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import toast from 'react-hot-toast';
import { Button, buttonClassName } from '@/components/ui/Button';
import { CARD_CLASS } from '@/components/ui/Card';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Input } from '@/components/ui/Input';
import { MultiSelect, type MultiSelectOption } from '@/components/ui/MultiSelect';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { SuggestTaxCategoriesDialog } from '@/components/taxes/SuggestTaxCategoriesDialog';
import { TaxLineCategoryTags, type TaxLineCategoryLink } from '@/components/taxes/TaxLineCategoryTags';
import { buildCategoryLabelMap } from '@/lib/categoryUtils';
import { tagsApi } from '@/lib/tags';
import { payeesApi } from '@/lib/payees';
import { payeeOptionIcon } from '@/components/payees/withPayeeIcons';
import { buildTagOptions } from '@/lib/tag-options';
import type { Category } from '@/types/category';
import { getErrorMessage } from '@/lib/errors';
import { createLogger } from '@/lib/logger';
import { taxFormsApi } from '@/lib/tax-forms';
import type { TaxForm, TaxFormDeleteCounts, TaxFormLine } from '@/types/tax-form';
import { TABLE_BODY_CLASS } from '@/components/ui/Table';
import { TOUR_ANCHORS, tourAnchor } from '@/lib/tours/anchors';
import { useLineCategories } from './useLineCategories';
import {
  KEEP_TREATMENT,
  LineTaxTreatmentFields,
  lineTaxTreatmentChoice,
  lineTaxTreatmentOf,
  NO_TREATMENT,
} from './LineTaxTreatmentFields';
import {
  sharedTaxTreatment,
  treatmentsForCategories,
  type LineTaxTreatment,
} from '@/lib/tax-line-categories';

const logger = createLogger('TaxFormsManager');

/**
 * The forms and lines lists: one divided, bordered list from `sm` up, and on a
 * phone one bordered card per row (`LIST_CARD_CLASS`) so a row's name and its
 * buttons stack instead of squeezing into a table-width line.
 */
const LIST_CLASS = `${TABLE_BODY_CLASS} mt-4 sm:border sm:border-gray-200 sm:dark:border-gray-700 sm:rounded-md max-sm:space-y-3 max-sm:divide-y-0`;
const LIST_CARD_CLASS = 'p-3 max-sm:rounded-md max-sm:border max-sm:border-gray-200 max-sm:dark:border-gray-700';
/** A row's content: the name above its buttons on a phone, one line from `sm` up. */
const ROW_CLASS = 'flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:gap-3';
const ROW_ACTIONS_CLASS = 'flex flex-wrap items-center gap-2 sm:gap-3';

type Pending = { kind: 'form'; form: TaxForm } | { kind: 'line'; form: TaxForm; line: TaxFormLine };

/**
 * What deleting the pending form or line clears, as the confirmation shows it
 * and the delete then expects: the categories naming the form or any of its
 * lines, and the retirement plan contribution kinds on it. The form's counts
 * already include those on its lines (a line's reference carries its form,
 * and a category is counted once), so nothing is added from the lines. The
 * kind count is absent (unknown) for an acting delegate, whose list does not
 * carry it.
 */
function pendingDeleteCounts(pending: Pending | null): TaxFormDeleteCounts {
  if (!pending) return { categories: 0, retirementKinds: 0 };
  if (pending.kind === 'line') {
    return { categories: pending.line.categoryCount, retirementKinds: pending.line.retirementKindCount };
  }
  return { categories: pending.form.categoryCount, retirementKinds: pending.form.retirementKindCount };
}

/**
 * The confirmation's message key for what the delete clears. A kind count the
 * list did not carry (an acting delegate's) is unknown, so only the categories
 * are named; the server refuses the delete if a kind uses it, and the error
 * says so.
 */
function pendingMessageKey(
  counts: TaxFormDeleteCounts,
): 'message' | 'inUseMessage' | 'inUseWithRetirementKindsMessage' | 'retirementKindsOnlyMessage' {
  if (counts.retirementKinds !== undefined && counts.retirementKinds > 0) {
    return counts.categories > 0 ? 'inUseWithRetirementKindsMessage' : 'retirementKindsOnlyMessage';
  }
  return counts.categories > 0 ? 'inUseMessage' : 'message';
}

interface NameRowProps {
  label: string;
  submitLabel: string;
  initialName?: string;
  initialNumber?: string | null;
  withNumber?: boolean;
  /** Offer the category picker (a line's row); `null` while the categories are not loaded. */
  categoryOptions?: MultiSelectOption[] | null;
  initialCategoryIds?: string[];
  /** The categories behind `categoryOptions`: the treatments the selection takes. */
  categories?: readonly Category[] | null;
  /** The treatment the line's categories share, to start at; `null` keeps each one's own. */
  initialTax?: LineTaxTreatment | null;
  /** The line being edited, whose links' treatments the row shows (issue #3047); absent for a new line. */
  lineId?: string;
  onSubmit: (
    name: string,
    number: string,
    categoryIds: string[],
    tax: LineTaxTreatment | null,
  ) => Promise<boolean>;
  onCancel?: () => void;
}

/**
 * A name field (and, for a line, a number field, the categories on the line
 * and their tax treatment) with its save button: the create row and the
 * inline edit.
 */
function NameRow({
  label,
  submitLabel,
  initialName = '',
  initialNumber = '',
  withNumber = false,
  categoryOptions,
  initialCategoryIds,
  categories,
  initialTax,
  lineId,
  onSubmit,
  onCancel,
}: NameRowProps) {
  const t = useTranslations('taxes.forms');
  const tc = useTranslations('common');
  const [name, setName] = useState(initialName);
  const [number, setNumber] = useState(initialNumber ?? '');
  const [categoryIds, setCategoryIds] = useState<string[]>(initialCategoryIds ?? []);
  const [treatmentChoice, setTreatmentChoice] = useState(() => lineTaxTreatmentChoice(initialTax));
  const [percentage, setPercentage] = useState<number | undefined>(initialTax?.taxPercentage ?? undefined);
  // Until a treatment is picked here, the row shows what the selected
  // categories share (or "Keep" when they differ) and writes nothing: it
  // always describes what a save does.
  const [treatmentTouched, setTreatmentTouched] = useState(false);
  const treatmentsOf = (ids: readonly string[]) => (categories ? treatmentsForCategories(categories, ids) : []);
  const treatments = treatmentsOf(categoryIds);

  const changeCategories = (ids: string[]) => {
    setCategoryIds(ids);
    if (!treatmentTouched) {
      const shared = categories ? sharedTaxTreatment(categories, ids, lineId) : null;
      setTreatmentChoice(lineTaxTreatmentChoice(shared));
      setPercentage(shared?.taxPercentage ?? undefined);
      return;
    }
    // A picked treatment the selection no longer takes (a category of
    // another type was ticked) goes back to keeping each category's own.
    const next = treatmentsOf(ids);
    if (treatmentChoice !== NO_TREATMENT && !next.some((value) => value === treatmentChoice)) {
      const shared = categories ? sharedTaxTreatment(categories, ids, lineId) : null;
      setTreatmentChoice(lineTaxTreatmentChoice(shared));
      setPercentage(shared?.taxPercentage ?? undefined);
      setTreatmentTouched(false);
    }
  };
  const changeTreatment = (value: string) => {
    setTreatmentTouched(true);
    setTreatmentChoice(value);
  };
  const changePercentage = (value: number | undefined) => {
    setTreatmentTouched(true);
    setPercentage(value);
  };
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
    const tax = categoryIds.length > 0 && treatmentTouched ? lineTaxTreatmentOf(treatmentChoice, percentage) : null;
    const ok = await onSubmit(name.trim(), number.trim(), categoryIds, tax);
    setBusy(false);
    if (ok && !onCancel) {
      setName('');
      setNumber('');
      setCategoryIds([]);
      setTreatmentChoice(KEEP_TREATMENT);
      setPercentage(undefined);
      setTreatmentTouched(false);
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
      {categoryOptions && (
        // The categories and their treatment share one line from `sm` up,
        // each half of it, the percentage only as wide as its number.
        <div className="basis-full order-last flex flex-col gap-2 sm:flex-row sm:items-start">
          <div className="min-w-0 sm:flex-1">
            <MultiSelect
              ariaLabel={t('lineCategoriesLabel')}
              options={categoryOptions}
              value={categoryIds}
              onChange={changeCategories}
              placeholder={t('lineCategoriesPlaceholder')}
            />
          </div>
          <LineTaxTreatmentFields
            treatments={treatments}
            value={treatmentChoice}
            onChange={changeTreatment}
            percentage={percentage}
            onPercentageChange={changePercentage}
          />
        </div>
      )}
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
  const lineCategories = useLineCategories();
  const { loadCategories } = lineCategories;
  // The tags each category requires on a line (issue #3021), over the same
  // categories the line picker reads; a category saved from the panel since
  // the last load is shown as saved.
  const [savedCategories, setSavedCategories] = useState<ReadonlyMap<string, Category>>(new Map());
  const [tagOptions, setTagOptions] = useState<MultiSelectOption[]>([]);
  const [payeeOptions, setPayeeOptions] = useState<MultiSelectOption[]>([]);
  const [openLineKey, setOpenLineKey] = useState<string | null>(null);

  const load = useCallback(() => {
    const run = async () => {
      try {
        setForms(await taxFormsApi.getAll());
        setSavedCategories(new Map());
        // The forms still show when the categories fail to load; only the picker is withheld.
        const categoriesError = await loadCategories();
        if (categoriesError) setError(categoriesError);
      } catch (e) {
        setError(getErrorMessage(e, t('loadFailed')));
        logger.error(e);
      } finally {
        setIsLoading(false);
      }
    };
    return run();
  }, [t, loadCategories]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    let cancelled = false;
    tagsApi
      .getAll()
      .then((tags) => {
        // A requirement, not a tag applied to a transaction: A-Z.
        if (!cancelled) setTagOptions(buildTagOptions(tags, {}));
      })
      .catch((e) => {
        logger.error(e);
        if (!cancelled) setError(getErrorMessage(e, t('lineCategories.loadFailed')));
      });
    // The payees a link may count or leave out (issue #3044), A-Z.
    payeesApi
      .getAll()
      .then((payees) => {
        if (cancelled) return;
        setPayeeOptions(
          [...payees]
            .sort((a, b) => a.name.localeCompare(b.name))
            .map((p) => ({
              value: p.id,
              label: p.name,
              icon: payeeOptionIcon(p),
            })),
        );
      })
      .catch((e) => {
        logger.error(e);
        if (!cancelled) setError(getErrorMessage(e, t('lineCategories.loadFailed')));
      });
    return () => {
      cancelled = true;
    };
  }, [t]);

  const categories = useMemo(
    () => (lineCategories.categories ?? []).map((c) => savedCategories.get(c.id) ?? c),
    [lineCategories.categories, savedCategories],
  );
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
    setSavedCategories((current) => {
      const base = current.get(saved.id) ?? lineCategories.categories?.find((c) => c.id === saved.id);
      if (!base) return current;
      return new Map(current).set(saved.id, { ...base, taxLines: saved.taxLines });
    });
  const toggleLine = (key: string) => setOpenLineKey((open) => (open === key ? null : key));
  const lineCategoriesPanel = (formId: string, lineId: string | null) =>
    openLineKey === `${formId}|${lineId ?? ''}` && (
      <div className="mt-3 border-t border-gray-200 pt-3 dark:border-gray-700">
        <TaxLineCategoryTags
          links={linksOf(formId, lineId)}
          tagOptions={tagOptions}
          payeeOptions={payeeOptions}
          onSaved={replaceCategory}
        />
      </div>
    );

  const selected = forms.find((f) => f.id === selectedId) ?? null;

  /** One write: its failure (a 409 duplicate included) shows inline; the list reloads after a success. */
  const write = async (action: () => Promise<string | null | void>, fallback: string): Promise<boolean> => {
    setError(null);
    try {
      // A message from the action is a part that did not go through after the main write did.
      const partial = await action();
      await load();
      if (partial) setError(partial);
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

  const createLine = (
    form: TaxForm,
    name: string,
    number: string,
    categoryIds: string[],
    tax: LineTaxTreatment | null,
  ) =>
    write(async () => {
      const created = await taxFormsApi.createLine(form.id, { name, lineNumber: number || null });
      toast.success(t('toasts.lineCreated'));
      return lineCategories.assign(form.id, created.id, categoryIds, tax);
    }, t('toasts.lineCreateFailed'));

  const updateLine = async (
    form: TaxForm,
    line: TaxFormLine,
    name: string,
    number: string,
    categoryIds: string[],
    tax: LineTaxTreatment | null,
  ) => {
    const ok = await write(async () => {
      const lineNumber = number || null;
      // A category-only edit leaves the line row alone.
      if (name !== line.name || lineNumber !== line.lineNumber) {
        await taxFormsApi.updateLine(form.id, line.id, { name, lineNumber });
      }
      const partial = await lineCategories.assign(form.id, line.id, categoryIds, tax);
      toast.success(t('toasts.lineUpdated'));
      return partial;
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
    const shown = pendingDeleteCounts(target);
    if (target.kind === 'form') {
      await write(async () => {
        await taxFormsApi.delete(target.form.id, shown);
        if (selectedId === target.form.id) setSelectedId(null);
        toast.success(t('toasts.formDeleted'));
      }, t('toasts.formDeleteFailed'));
    } else {
      await write(async () => {
        await taxFormsApi.deleteLine(target.form.id, target.line.id, shown);
        toast.success(t('toasts.lineDeleted'));
      }, t('toasts.lineDeleteFailed'));
    }
  };

  const formOnlyCount = selected ? linksOf(selected.id, null).length : 0;

  const pendingCounts = pendingDeleteCounts(pending);
  const pendingKey = pending?.kind === 'line' ? 'deleteLine' : 'deleteForm';
  const pendingName = pending?.kind === 'line' ? pending.line.name : (pending?.form.name ?? '');

  if (isLoading) return <LoadingSpinner text={t('loading')} />;

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Button
          variant="outline"
          className="w-full sm:w-auto"
          onClick={() => setShowSuggest(true)}
          {...tourAnchor(TOUR_ANCHORS.taxFormsSuggest)}
        >
          {t('suggest.button')}
        </Button>
        <Link href="/reports/tax-summary" className={buttonClassName('outline', 'md', 'w-full sm:w-auto')}>
          {t('taxSummaryLink')}
        </Link>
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
            <ul className={LIST_CLASS}>
              {forms.map((form) => (
                <li
                  key={form.id}
                  className={`${LIST_CARD_CLASS} ${form.id === selectedId ? 'bg-blue-50 dark:bg-blue-900/20' : ''}`}
                >
                  {renamingFormId === form.id ? (
                    <NameRow
                      label={t('formNameLabel')}
                      submitLabel={t('save')}
                      initialName={form.name}
                      onSubmit={(name) => renameForm(form, name)}
                      onCancel={() => setRenamingFormId(null)}
                    />
                  ) : (
                    <div className={ROW_CLASS}>
                      <button
                        type="button"
                        className="flex-1 min-w-0 text-left break-words text-sm font-medium text-gray-900 dark:text-gray-100"
                        aria-pressed={form.id === selectedId}
                        aria-label={t('selectAria', { name: form.name })}
                        onClick={() => setSelectedId(form.id)}
                      >
                        {form.name}
                      </button>
                      <div className={ROW_ACTIONS_CLASS}>
                        <span className="text-sm text-gray-500 dark:text-gray-400 whitespace-nowrap max-sm:mr-auto">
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
                categoryOptions={lineCategories.options}
                categories={categories}
                onSubmit={(name, number, categoryIds, tax) => createLine(selected, name, number, categoryIds, tax)}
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
                <ul className={LIST_CLASS}>
                  {selected.lines.map((line) => (
                    <li key={line.id} className={LIST_CARD_CLASS}>
                      {editingLineId === line.id ? (
                        <NameRow
                          // The selection is read once, at mount: a row opened while the
                          // categories were unavailable starts empty, so it is remounted
                          // when they arrive rather than saving that empty list over the line's.
                          key={lineCategories.options ? 'with-categories' : 'without-categories'}
                          withNumber
                          label={t('lineNameLabel')}
                          submitLabel={t('save')}
                          initialName={line.name}
                          initialNumber={line.lineNumber}
                          categoryOptions={lineCategories.options}
                          initialCategoryIds={lineCategories.idsOnLine(line.id)}
                          categories={categories}
                          lineId={line.id}
                          initialTax={sharedTaxTreatment(categories, lineCategories.idsOnLine(line.id), line.id)}
                          onSubmit={(name, number, categoryIds, tax) =>
                            updateLine(selected, line, name, number, categoryIds, tax)
                          }
                          onCancel={() => setEditingLineId(null)}
                        />
                      ) : (
                        <div className={ROW_CLASS}>
                          <div className="flex min-w-0 flex-1 items-baseline gap-3">
                            {line.lineNumber && (
                              <span className="text-sm font-mono text-gray-600 dark:text-gray-300">{line.lineNumber}</span>
                            )}
                            <span className="min-w-0 flex-1 break-words text-sm font-medium text-gray-900 dark:text-gray-100">
                              {line.name}
                            </span>
                          </div>
                          <div className={ROW_ACTIONS_CLASS}>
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
        message={t(`${pendingKey}.${pendingMessageKey(pendingCounts)}`, {
          count: pendingCounts.categories,
          // Read only by the messages that name kinds, chosen only when known.
          ...(pendingCounts.retirementKinds !== undefined && { kinds: pendingCounts.retirementKinds }),
        })}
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
