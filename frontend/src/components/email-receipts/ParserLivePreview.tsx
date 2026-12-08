'use client';

import { useEffect, useMemo, useState } from 'react';
import { useFormatter, useTranslations } from 'next-intl';
import { EmailPreviewFrame } from '@/components/email-receipts/EmailPreviewFrame';
import { MarkedEmailLines, MarkedText } from '@/components/email-receipts/MarkedEmailLines';
import { ParserProblems } from '@/components/email-receipts/ParserProblems';
import { Select } from '@/components/ui/Select';
import { SEGMENTED_GROUP_CLASS, segmentClass } from '@/components/ui/segmented-control';
import { useDateFormat } from '@/hooks/useDateFormat';
import { useParserLiveRead } from '@/hooks/useParserLiveRead';
import { foldLine, markEmailHtml } from '@/lib/email-html-marks';
import {
  buildLineMarks,
  ITEMS_FIELD,
  SECTION_FIELD,
  senderMark,
  subjectMarks,
  type LineMark,
} from '@/lib/email-receipt-marks';
import { emailReceiptsApi } from '@/lib/email-receipts-api';
import { looksLikeHtml } from '@/lib/email-receipts-format';
import { createLogger } from '@/lib/logger';
import { parseValidationProblems } from '@/lib/receipt-parser-form';
import {
  RECEIPT_TRACE_FIELDS,
  RECEIPT_TRADE_TRACE_FIELDS,
  type EmailReceiptDetail,
  type EmailReceiptListItem,
  type ReceiptParserDefinition,
  type ReceiptTrace,
  type ReceiptTradeTrace,
} from '@/types/email-receipts';

const logger = createLogger('ParserLivePreview');

type PreviewView = 'html' | 'text';


interface ParserLivePreviewProps {
  /** The stored emails to choose from; null while they load or after they failed. */
  receipts: readonly EmailReceiptListItem[] | null;
  loadFailed: boolean;
  receiptId: string;
  onReceiptChange: (receiptId: string) => void;
  /** The definition on the form or in the JSON editor, saved or not; null when the JSON does not parse. */
  definition: ReceiptParserDefinition | null;
  payeeId: string;
  /** The field being edited, as the marks name it (`fieldForInput`); null when the focused input reads nothing. */
  focusField: string | null;
  /** A legend entry was chosen: draw that field strongly and bring it into view. */
  onFocusField: (field: string) => void;
  /** The profile's subject words and sender domains, marked in the header. */
  subjectWords: readonly string[];
  domains: readonly string[];
  /** The preview is folded away: it asks the server nothing until it is shown again. */
  paused?: boolean;
  /** The chosen email has loaded: the editor names it from this when it is older than its list. */
  onEmailLoaded?: (email: EmailReceiptListItem) => void;
}

/** The fields a legend lists, in the order the Test panel's "Matched by" lists them. */
function foundFields(trace: ReceiptTrace | ReceiptTradeTrace | undefined): string[] {
  if (trace === undefined) return [];
  if ('items' in trace) {
    const fields: string[] = RECEIPT_TRACE_FIELDS.filter((field) => trace[field]);
    if ((trace.fees ?? []).length > 0) fields.push('fees');
    if (trace.itemSection) fields.push(SECTION_FIELD);
    if (trace.items.length > 0) fields.push(ITEMS_FIELD);
    return fields;
  }
  return RECEIPT_TRADE_TRACE_FIELDS.filter((field) => trace[field]);
}

/**
 * The email a profile is written for, beside the form, with what each pattern
 * reads marked in it as the profile is typed (`useParserLiveRead`): the field
 * being edited in amber and brought into view, every other one in a cool tint.
 * The HTML view is the email as sent (`EmailPreviewFrame`); the Text view is
 * the numbered lines the profile's patterns read, of the source it reads. A
 * line of a text-source profile that the HTML does not hold is named under the
 * frame rather than guessed at.
 */
export function ParserLivePreview({
  receipts,
  loadFailed,
  receiptId,
  onReceiptChange,
  definition,
  payeeId,
  focusField,
  onFocusField,
  subjectWords,
  domains,
  paused = false,
  onEmailLoaded,
}: ParserLivePreviewProps) {
  const t = useTranslations('emailReceipts.editor.preview');
  const tTest = useTranslations('emailReceipts.test');
  const tFields = useTranslations('emailReceipts.test.matchedBy.fields');
  const { formatDate } = useDateFormat();
  const format = useFormatter();
  const [loaded, setLoaded] = useState<{ id: string; detail: EmailReceiptDetail | null } | null>(null);
  const [view, setView] = useState<PreviewView>('html');
  const [scrollRequest, setScrollRequest] = useState(0);

  // The email's body and lines, kept with the id they belong to: a slow answer for an email no longer chosen is dropped.
  useEffect(() => {
    if (receiptId === '') return;
    let cancelled = false;
    emailReceiptsApi.receipts
      .get(receiptId)
      .then((detail) => {
        if (cancelled) return;
        setLoaded({ id: receiptId, detail });
        onEmailLoaded?.(detail);
      })
      .catch((error) => {
        logger.error(error);
        if (!cancelled) setLoaded({ id: receiptId, detail: null });
      });
    return () => {
      cancelled = true;
    };
    // Only a change of email loads one; the callback is the editor's and may be recreated each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [receiptId]);

  const detail = loaded !== null && loaded.id === receiptId ? loaded.detail : undefined;
  const live = useParserLiveRead(definition, receiptId, payeeId, paused);
  const trace = live.result?.trade?.trace ?? live.result?.trace;
  const marks = useMemo(() => buildLineMarks(trace), [trace]);

  // The lines the marks were read from: the reading's own source, not the form's now
  // (the JSON may not parse, or the source may have changed since that reading).
  const readsHtml = (live.result !== null ? live.source : (definition?.source ?? 'text')) === 'html';
  const sourceLines = detail ? (readsHtml ? detail.lines.html : detail.lines.text) : null;
  const html = detail ? (detail.bodyHtml ?? (looksLikeHtml(detail.bodyText) ? detail.bodyText : null)) : null;
  const shown: PreviewView = view === 'html' && html !== null ? 'html' : 'text';

  const marked = useMemo(
    () => (shown === 'html' && html !== null ? markEmailHtml(html, sourceLines ?? [], marks) : null),
    [shown, html, sourceLines, marks],
  );

  // The subject as the server reads it as line 0 (`normalizeLine`), so the trace's offsets land on it.
  const subject = detail ? foldLine(detail.subject) : '';
  const subjectLineMarks = useMemo<LineMark[]>(
    () => [...(marks.get(0) ?? []), ...subjectMarks(subject, subjectWords)],
    [marks, subject, subjectWords],
  );
  const sender = detail?.fromAddress ?? '';
  const senderMarks = useMemo(() => {
    const mark = senderMark(sender, domains);
    return mark === null ? [] : [mark];
  }, [sender, domains]);

  const legend = foundFields(trace);
  const fieldLabel = (field: string): string =>
    field === ITEMS_FIELD
      ? t('legend.items', { count: trace !== undefined && 'items' in trace ? trace.items.length : 0 })
      : field === SECTION_FIELD
        ? t('legend.section')
        : field === 'fees'
          ? t('legend.fees')
          : tFields(field);

  const options = useMemo(
    () => [
      { value: '', label: tTest('choosePlaceholder') },
      ...(receipts ?? []).map((receipt) => ({
        value: receipt.id,
        label: tTest('receiptOption', { subject: receipt.subject, sender: receipt.fromAddress, date: formatDate(receipt.effectiveDate) }),
      })),
    ],
    [receipts, tTest, formatDate],
  );

  const outcome = live.result?.outcome;
  const problems = live.failure?.refused ? parseValidationProblems(live.failure.message) : [];

  return (
    <section aria-labelledby="parser-preview-heading" className="space-y-3">
      <div>
        <h3 id="parser-preview-heading" className="text-sm font-semibold text-gray-900 dark:text-gray-100">
          {t('heading')}
        </h3>
        <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">{t('help')}</p>
      </div>

      {loadFailed && (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {tTest('loadFailed')}
        </p>
      )}
      {receipts !== null && receipts.length === 0 && <p className="text-sm text-gray-500 dark:text-gray-400">{tTest('noReceipts')}</p>}
      {receipts !== null && receipts.length > 0 && (
        <Select
          id="parser-test-receipt"
          label={tTest('receiptLabel')}
          value={receiptId}
          options={options}
          onChange={(e) => onReceiptChange(e.target.value)}
        />
      )}

      {receiptId !== '' && detail === null && (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {t('emailFailed')}
        </p>
      )}

      {detail && (
        <>
          <dl className="space-y-1 rounded-lg border border-gray-200 p-2 text-xs dark:border-gray-700">
            <div className="flex gap-2">
              <dt className="w-14 shrink-0 text-gray-500 dark:text-gray-400">{t('from')}</dt>
              <dd className="min-w-0 break-words font-mono text-gray-800 dark:text-gray-200">
                <MarkedText text={sender} marks={senderMarks} focusField={focusField} />
              </dd>
            </div>
            <div className="flex gap-2">
              <dt className="w-14 shrink-0 text-gray-500 dark:text-gray-400">{t('subject')}</dt>
              <dd className="min-w-0 break-words font-mono text-gray-800 dark:text-gray-200">
                <MarkedText text={subject} marks={subjectLineMarks} focusField={focusField} />
              </dd>
            </div>
          </dl>

          <div className="flex flex-wrap items-center gap-3">
            <div role="group" aria-label={t('viewLabel')} className={SEGMENTED_GROUP_CLASS}>
              {html !== null && (
                <button type="button" aria-pressed={shown === 'html'} onClick={() => setView('html')} className={segmentClass(shown === 'html')}>
                  {t('viewHtml')}
                </button>
              )}
              <button type="button" aria-pressed={shown === 'text'} onClick={() => setView('text')} className={segmentClass(shown === 'text')}>
                {t('viewText')}
              </button>
            </div>
            <p aria-live="polite" className="text-xs text-gray-500 dark:text-gray-400">
              {live.pending ? t('reading') : live.current ? t('upToDate') : ''}
            </p>
          </div>

          {legend.length > 0 && (
            <ul aria-label={t('legend.label')} className="flex flex-wrap gap-1.5">
              {legend.map((field) => (
                <li key={field}>
                  <button
                    type="button"
                    aria-pressed={focusField === field}
                    onClick={() => {
                      onFocusField(field);
                      setScrollRequest((n) => n + 1);
                    }}
                    className={`rounded-full border px-2 py-0.5 text-xs transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                      focusField === field
                        ? 'border-amber-500 bg-amber-100 text-amber-900 dark:bg-amber-900/50 dark:text-amber-100'
                        : 'border-blue-200 bg-blue-50 text-blue-900 hover:bg-blue-100 dark:border-blue-800 dark:bg-blue-950/50 dark:text-blue-100'
                    }`}
                  >
                    {fieldLabel(field)}
                  </button>
                </li>
              ))}
            </ul>
          )}

          {live.failure && (
            <div role="alert" className="space-y-2">
              <p className="text-sm text-amber-800 dark:text-amber-200">
                {live.result === null
                  ? t(live.failure.refused ? 'refusedFirst' : 'failedFirst')
                  : t(live.failure.refused ? 'refused' : 'failed')}
              </p>
              {!live.failure.refused && live.failure.message !== '' && (
                <p className="text-xs text-amber-800 dark:text-amber-200">{live.failure.message}</p>
              )}
              {problems.length > 0 && <ParserProblems problems={problems} />}
            </div>
          )}
          {outcome !== undefined && outcome !== 'read' && (
            <p role="note" className="rounded-lg border border-amber-300 bg-amber-50 p-2 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-200">
              {tTest(`outcome.${outcome}`)}
            </p>
          )}

          <div className={live.current || live.result === null ? undefined : 'opacity-60'}>
            {shown === 'html' && marked !== null ? (
              <EmailPreviewFrame html={marked.html} title={t('frameTitle')} focusField={focusField} scrollRequest={scrollRequest} />
            ) : sourceLines === null ? (
              <p className="text-sm text-gray-500 dark:text-gray-400">{t('noHtmlLines')}</p>
            ) : (
              <MarkedEmailLines lines={sourceLines} marks={marks} focusField={focusField} scrollRequest={scrollRequest} />
            )}
          </div>
          {shown === 'html' && marked !== null && marked.missing.length > 0 && (
            <p className="text-xs text-gray-500 dark:text-gray-400">
              {t('missingLines', {
                count: marked.missing.length,
                // The list is the reader's language's, not a comma written here.
                lines: format.list(marked.missing.map(String), { type: 'conjunction' }),
              })}
            </p>
          )}
        </>
      )}
    </section>
  );
}
